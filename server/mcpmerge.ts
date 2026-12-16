// Merge eines offenen Pull Requests für die Fernsteuerung (MCP-Werkzeug merge_pr). Gemergt wird nur, wenn GitHub den PR
// als sauber meldet (mergeStateStatus CLEAN oder HAS_HOOKS), keine Konflikte bestehen und jeder Check grün ist (mindestens
// einer, keiner läuft, keiner rot); sonst kommt eine Begründung zurück. Nie mit --admin: Regeln des Repositorys gelten immer.
// --match-head-commit sorgt dafür, dass genau der geprüfte Stand gemergt wird. Methode: wie das Auto-Merge des PRs, sonst
// squash (wie die Agents ihr Auto-Merge setzen), sonst die erste, die das Repository erlaubt.
import { CHECK_STATE, type Exec } from "./git.ts";
import type { PrRef } from "./mcpafter.ts";

const ENV = { GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" };

export type MergeMethod = "squash" | "merge" | "rebase";
export const MERGE_METHODS: MergeMethod[] = ["squash", "merge", "rebase"];
export type Allowed = { squash: boolean; merge: boolean; rebase: boolean };
export type ReleaseHint = { workflow: string | null; bump: "patch" | "minor" | "major" | null; latest: string | null; hint: string };
export type MergeResult = {
  merged: boolean; repo: string; number: number; title?: string; url?: string; base?: string; branch?: string;
  already_merged?: boolean; method?: MergeMethod; commit?: string | null; merged_at?: string | null;
  reason?: string; failed_checks?: string[]; release?: ReleaseHint;
};

export class MergeError extends Error {}

// Letzte Fehlerzeile von gh; neuere Versionen hängen einen Hinweis an (ab "hint:", eingerückt), der gehört nicht dazu
export function ghErr(err: string): string {
  const lines = err.split("\n");
  const cut = lines.findIndex(l => /^hint:/i.test(l.trim()));
  return (cut >= 0 ? lines.slice(0, cut) : lines).map(l => l.trim()).filter(Boolean).pop() || "";
}

// Warum (noch) nicht gemergt werden darf; null: alles grün und sauber
export function mergeBlock(v: any): { reason: string; failed?: string[] } | null {
  const state = String(v?.state || "").toUpperCase();
  if (state === "CLOSED") return { reason: "The pull request is closed without merge." };
  if (state !== "OPEN") return { reason: "The pull request is not open (state " + (state || "unknown") + ")." };
  if (v.isDraft) return { reason: "The pull request is a draft; mark it ready for review first." };
  const mg = String(v.mergeable || "").toUpperCase(), ms = String(v.mergeStateStatus || "").toUpperCase();
  const base = String(v.baseRefName || "the base branch");
  if (mg === "CONFLICTING" || ms === "DIRTY") return { reason: `Merge conflicts with ${base}: the branch needs a rebase first (rebase_agent can tell its agent).` };
  const checks = (Array.isArray(v.statusCheckRollup) ? v.statusCheckRollup : []).map((c: any) => ({ name: String(c?.name || c?.context || "check"), s: CHECK_STATE(c) }));
  const failed = checks.filter((c: any) => c.s === "fail").map((c: any) => c.name);
  const running = checks.filter((c: any) => c.s === "run").length;
  if (!checks.length) return { reason: "No CI checks on this pull request; merge_pr only merges when the CI is green." };
  if (failed.length) return { reason: "CI failed (" + failed.slice(0, 8).join(", ") + "): it needs a fix first.", failed };
  if (running) return { reason: `CI is still running (${running} of ${checks.length} checks); try again when it is done, or let auto-merge do it.` };
  if (!checks.some((c: any) => c.s === "ok")) return { reason: "All CI checks were skipped or cancelled; nothing is green." };
  const rd = String(v.reviewDecision || "").toUpperCase();
  if (rd === "CHANGES_REQUESTED") return { reason: "A review requested changes." };
  if (rd === "REVIEW_REQUIRED") return { reason: "An approving review is required first." };
  if (mg !== "MERGEABLE" || ms === "UNKNOWN" || !ms) return { reason: "GitHub is still checking whether the pull request can be merged; try again in a minute." };
  if (ms === "BEHIND") return { reason: `The branch is behind ${base} and the rules require it to be up to date: update or rebase it first.` };
  if (ms === "BLOCKED") return { reason: "Blocked by the branch rules (a required check or review is still missing)." };
  if (ms !== "CLEAN" && ms !== "HAS_HOOKS") return { reason: "GitHub does not report the pull request as ready to merge (state " + ms + ")." };
  return null;
}

// Methode: gewünscht (muss erlaubt sein), sonst die des Auto-Merge, sonst squash, sonst merge, sonst rebase
export function pickMethod(allowed: Allowed, auto: string | null, want?: MergeMethod): MergeMethod {
  if (want) {
    if (!allowed[want]) throw new MergeError(`The repository does not allow ${want} merges; allowed: ${MERGE_METHODS.filter(m => allowed[m]).join(", ") || "none"}.`);
    return want;
  }
  const a = String(auto || "").toLowerCase() as MergeMethod;
  if (MERGE_METHODS.includes(a) && allowed[a]) return a;
  const m = MERGE_METHODS.find(x => allowed[x]);
  if (!m) throw new MergeError("The repository allows no merge method.");
  return m;
}

// Was nach dem Merge passiert: Workflow Release vorhanden? Versionsstufe aus den Labels release:minor/major (sonst patch)
export function releaseHint(workflows: string[], labels: string[], latest: string | null): ReleaseHint {
  const wf = workflows.find(w => /release/i.test(w)) || null;
  const bump = !wf ? null : labels.includes("release:major") ? "major" : labels.includes("release:minor") ? "minor" : "patch";
  const hint = wf
    ? `The workflow ${wf} usually publishes a new ${bump} version after the merge${latest ? " (latest release " + latest + ")" : ""}; pr_status shows when it is live.`
    : "No release workflow found in this repository; pr_status shows the runs on the main branch.";
  return { workflow: wf, bump, latest, hint };
}

const FIELDS = "number,title,url,state,isDraft,mergeable,mergeStateStatus,statusCheckRollup,reviewDecision,autoMergeRequest,headRefName,headRefOid,baseRefName,labels,mergeCommit,mergedAt";

export async function mergePr(exec: Exec, p: PrRef, o: { method?: MergeMethod } = {}, wait = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<MergeResult> {
  const gh = async (args: string[], must = true, r = true) => {
    const x = await exec(["gh", ...args, ...(r ? ["-R", p.repo] : [])], { timeoutMs: 30_000, env: ENV }).catch((e: any) => ({ code: 127, out: "", err: String(e?.message || e) }));
    if (x.code !== 0 && must) throw new MergeError((x.code === 127 ? "gh missing" : ghErr(x.err) || "gh: exit " + x.code).slice(0, 300));
    return x;
  };
  const view = async () => { const x = await gh(["pr", "view", String(p.number), "--json", FIELDS]); try { return JSON.parse(x.out); } catch { throw new MergeError("Unreadable answer from gh"); } };
  const v = await view();
  const head: MergeResult = { merged: false, repo: p.repo, number: p.number, title: String(v.title || ""), url: String(v.url || ""), base: String(v.baseRefName || ""), branch: String(v.headRefName || "") };
  const labels = (Array.isArray(v.labels) ? v.labels : []).map((l: any) => String(l?.name || "")).filter(Boolean);
  const release = async () => {
    const [wf, rel] = await Promise.all([gh(["workflow", "list", "--json", "name,state"], false), gh(["release", "list", "--limit", "1", "--exclude-drafts", "--json", "tagName"], false)]);
    const arr = (s: string) => { try { const a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch { return []; } };
    const names = arr(wf.code === 0 ? wf.out : "[]").filter((w: any) => String(w?.state || "active") === "active").map((w: any) => String(w?.name || ""));
    const latest = arr(rel.code === 0 ? rel.out : "[]")[0]?.tagName ?? null;
    return releaseHint(names, labels, latest ? String(latest) : null);
  };
  if (String(v.state).toUpperCase() === "MERGED") {
    return { ...head, merged: true, already_merged: true, commit: v.mergeCommit?.oid ?? null, merged_at: v.mergedAt ?? null, release: await release() };
  }
  const block = mergeBlock(v);
  if (block) return { ...head, reason: block.reason, failed_checks: block.failed };
  let allowed: Allowed = { squash: true, merge: true, rebase: true };
  const rv = await gh(["repo", "view", p.repo, "--json", "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed"], false, false);
  if (rv.code === 0) { try { const r = JSON.parse(rv.out); allowed = { squash: !!r.squashMergeAllowed, merge: !!r.mergeCommitAllowed, rebase: !!r.rebaseMergeAllowed }; } catch {} }
  const method = pickMethod(allowed, v.autoMergeRequest?.mergeMethod ?? null, o.method);
  const args = ["pr", "merge", String(p.number), "--" + method];
  if (v.headRefOid) args.push("--match-head-commit", String(v.headRefOid));
  const m = await gh(args, false);
  if (m.code !== 0) return { ...head, method, reason: "GitHub refused the merge: " + (ghErr(m.err) || "exit " + m.code).slice(0, 300) };
  // Der Merge-Commit steht manchmal erst einen Moment später in der Antwort
  let after = await view().catch(() => null);
  if (!after || String(after.state).toUpperCase() !== "MERGED" || !after.mergeCommit?.oid) { await wait(2000); after = await view().catch(() => after); }
  if (!after || String(after.state).toUpperCase() !== "MERGED") return { ...head, method, reason: "gh reported success, but GitHub does not show the pull request as merged yet (a merge queue?); check with pr_status." };
  return { ...head, merged: true, method, commit: after.mergeCommit?.oid ?? null, merged_at: after.mergedAt ?? null, release: await release() };
}
