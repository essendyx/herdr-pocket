// PR- und Merge-Status für die Fernsteuerung (MCP-Werkzeug pr_status): offene Pull Requests mit CI, Konflikten und
// Auto-Merge, kürzlich gemergte mit dem Release, in dem sie stecken, und die letzten Läufe je Workflow auf dem
// Hauptbranch (CI, Image, Release: was davon schon durch ist). Alles über gh, nur lesend, je Repository eine Minute
// zwischengespeichert. Nur Repositories auf github.com; der Name kommt aus der Adresse von origin.
import { SAFE, gitEnv, CHECK_STATE, type Exec } from "./git.ts";
import { mapLimit } from "./overview.ts";
import { lruSet } from "./bounded.ts";

const ENV = { GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" };

export type PrRepo = { project: string; dir: string };
export type Ci = "ok" | "fail" | "run" | "none";
export type OpenPr = {
  number: number; title: string; url: string; branch: string; base: string; draft: boolean;
  ci: Ci; failed: string[]; running: number; mergeable: "yes" | "conflict" | "unknown"; merge_state: string;
  auto_merge: string | null; labels: string[]; updated_at: string; next: string;
};
export type MergedPr = { number: number; title: string; url: string; branch: string; merged_at: string; released_in: string | null };
export type Release = { tag: string; published_at: string };
export type MainRun = { workflow: string; state: Ci; at: string; url: string; commit: string };
export type RepoStatus = {
  project: string; repo: string; open: OpenPr[]; merged: MergedPr[];
  latest_release?: Release | null; main?: { branch: string; runs: MainRun[] }; error?: string;
};

// owner/repo aus der Adresse von origin (https, ssh, git@), nur github.com
export function ghSlug(url: string): string | null {
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::\d+)?\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? m[1] + "/" + m[2] : null;
}

const checkName = (c: any) => String(c?.name || c?.context || "check");
// Nächster Schritt in Worten, damit das Modell es ohne Deutung vorlesen kann
export function nextStep(p: Pick<OpenPr, "draft" | "ci" | "failed" | "mergeable" | "merge_state" | "auto_merge">): string {
  if (p.draft) return "draft: not ready for review";
  if (p.mergeable === "conflict") return "merge conflicts with the base branch: rebase needed";
  if (p.ci === "fail") return "CI failed (" + p.failed.slice(0, 5).join(", ") + "): needs a fix";
  if (p.merge_state === "BEHIND") return p.auto_merge ? "behind the base branch; auto-merge waits for an update" : "behind the base branch: update or rebase";
  if (p.ci === "run") return p.auto_merge ? "CI running; merges automatically when green" : "CI running; auto-merge is off";
  if (p.auto_merge) return p.merge_state === "BLOCKED" ? "auto-merge on, waits for required checks or reviews" : "auto-merge on, merges shortly";
  return p.merge_state === "CLEAN" ? "ready to merge, auto-merge is off" : "auto-merge is off";
}

export function parseOpen(out: string): OpenPr[] {
  const a = JSON.parse(out);
  if (!Array.isArray(a)) return [];
  return a.filter(p => p && typeof p.number === "number").map(p => {
    const checks = Array.isArray(p.statusCheckRollup) ? p.statusCheckRollup : [];
    const states = checks.map((c: any) => ({ name: checkName(c), s: CHECK_STATE(c) }));
    const failed = states.filter((x: any) => x.s === "fail").map((x: any) => x.name);
    const running = states.filter((x: any) => x.s === "run").length;
    const ci: Ci = !states.length ? "none" : failed.length ? "fail" : running ? "run" : "ok";
    const mg = String(p.mergeable || "").toUpperCase();
    const o = {
      number: p.number, title: String(p.title || ""), url: String(p.url || ""), branch: String(p.headRefName || ""), base: String(p.baseRefName || ""),
      draft: !!p.isDraft, ci, failed, running, mergeable: (mg === "MERGEABLE" ? "yes" : mg === "CONFLICTING" ? "conflict" : "unknown") as OpenPr["mergeable"],
      merge_state: String(p.mergeStateStatus || "UNKNOWN").toUpperCase(),
      auto_merge: p.autoMergeRequest ? String(p.autoMergeRequest.mergeMethod || "on").toLowerCase() : null,
      labels: (Array.isArray(p.labels) ? p.labels : []).map((l: any) => String(l?.name || "")).filter(Boolean),
      updated_at: String(p.updatedAt || ""), next: "",
    };
    o.next = nextStep(o);
    return o;
  });
}

// Gemergte PRs ab since; released_in: das erste Release, das danach erschien (ohne Releases null)
export function parseMerged(out: string, since: number, releases: Release[]): MergedPr[] {
  const a = JSON.parse(out);
  if (!Array.isArray(a)) return [];
  const rel = [...releases].sort((x, y) => Date.parse(x.published_at) - Date.parse(y.published_at));
  return a.filter(p => p && typeof p.number === "number" && Date.parse(p.mergedAt) >= since).map(p => {
    const at = Date.parse(p.mergedAt);
    const r = rel.find(x => Date.parse(x.published_at) >= at);
    return { number: p.number, title: String(p.title || ""), url: String(p.url || ""), branch: String(p.headRefName || ""), merged_at: String(p.mergedAt), released_in: r ? r.tag : null };
  });
}

export function parseReleases(out: string): Release[] {
  const a = JSON.parse(out);
  if (!Array.isArray(a)) return [];
  return a.filter(r => r && r.tagName && r.publishedAt && !r.isDraft && !r.isPrerelease).map(r => ({ tag: String(r.tagName), published_at: String(r.publishedAt) }));
}

// Letzter Lauf je Workflow auf dem Hauptbranch, neueste zuerst
export function parseRuns(out: string): MainRun[] {
  const a = JSON.parse(out);
  if (!Array.isArray(a)) return [];
  const seen = new Set<string>(), res: MainRun[] = [];
  const sorted = a.filter(r => r && r.workflowName).sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt));
  for (const r of sorted) {
    const w = String(r.workflowName);
    if (seen.has(w)) continue;
    // Übersprungene Läufe (z. B. Meldungen ohne Anlass) sagen nichts über den Stand
    if (String(r.status).toLowerCase() === "completed" && /skipped/i.test(String(r.conclusion))) continue;
    seen.add(w);
    const s = String(r.status).toLowerCase() === "completed" ? CHECK_STATE({ conclusion: r.conclusion }) : "run";
    res.push({ workflow: w, state: s === "skip" ? "none" : s, at: String(r.createdAt || ""), url: String(r.url || ""), commit: String(r.headSha || "").slice(0, 7) });
  }
  return res;
}

export type PrStatusOpts = { since: number; details: boolean };
const cache = new Map<string, { at: number; v: RepoStatus }>();
// Nach einem Merge (merge_pr) soll pr_status gleich den neuen Stand zeigen
export function clearPrCache(repo?: string) { for (const k of [...cache.keys()]) if (!repo || k.startsWith(repo + "|")) cache.delete(k); }

// Stand eines Repositories: offene und gemergte PRs; Releases und Läufe auf dem Hauptbranch nur mit details oder wenn
// seit since etwas gemergt wurde (zwei Aufrufe mehr)
export async function repoStatus(exec: Exec, r: PrRepo, o: PrStatusOpts, now = Date.now()): Promise<RepoStatus | null> {
  const git = (...a: string[]) => exec(["git", "-C", r.dir, ...SAFE, ...a], { timeoutMs: 5000, env: ENV });
  const url = await git("remote", "get-url", "origin");
  const slug = url.code === 0 ? ghSlug(url.out) : null;
  if (!slug) return null;
  const key = slug + "|" + o.details + "|" + Math.floor(o.since / 60_000);
  const c = cache.get(key);
  if (c && now - c.at < 60_000) return { ...c.v, project: r.project };
  const gh = async (args: string[]) => {
    const x = await exec(["gh", ...args, "-R", slug], { cwd: r.dir, timeoutMs: 20_000, env: { ...ENV, ...gitEnv(SAFE) } }).catch((e: any) => ({ code: 127, out: "", err: String(e?.message || e) }));
    if (x.code !== 0) throw new Error((x.code === 127 ? "gh missing" : x.err.trim().split("\n").filter(Boolean).pop() || "gh: exit " + x.code).slice(0, 200));
    return x.out;
  };
  const v: RepoStatus = { project: r.project, repo: slug, open: [], merged: [] };
  try {
    const [open, merged] = await Promise.all([
      gh(["pr", "list", "--state", "open", "--limit", "30", "--json", "number,title,url,isDraft,headRefName,baseRefName,mergeable,mergeStateStatus,autoMergeRequest,statusCheckRollup,labels,updatedAt"]),
      gh(["pr", "list", "--state", "merged", "--limit", "20", "--json", "number,title,url,headRefName,mergedAt"]),
    ]);
    v.open = parseOpen(open);
    v.merged = parseMerged(merged, o.since, []);
    // Releases und Läufe auf dem Hauptbranch nur, wo etwas gemergt wurde (oder bei einem einzelnen Projekt)
    if (o.details || v.merged.length) {
      const head = await git("rev-parse", "--abbrev-ref", "origin/HEAD");
      const branch = head.code === 0 && head.out.trim().startsWith("origin/") ? head.out.trim().slice(7) : "main";
      const [rels, runs] = await Promise.all([
        gh(["release", "list", "--limit", "10", "--exclude-drafts", "--json", "tagName,publishedAt,isDraft,isPrerelease"]).catch(() => "[]"),
        gh(["run", "list", "--branch", branch, "--limit", "20", "--json", "workflowName,status,conclusion,createdAt,url,headSha"]).catch(() => "[]"),
      ]);
      const releases = parseReleases(rels);
      v.merged = parseMerged(merged, o.since, releases);
      v.latest_release = releases.sort((x, y) => Date.parse(y.published_at) - Date.parse(x.published_at))[0] || null;
      v.main = { branch, runs: parseRuns(runs) };
    }
  } catch (e: any) { v.error = String(e?.message || e); }
  if (!v.error) lruSet(cache, key, { at: now, v }, 100);
  return v;
}

// Mehrere Repositories, gleiche (Worktrees eines Repos) nur einmal, höchstens 4 zugleich
export async function prStatus(exec: Exec, repos: PrRepo[], o: PrStatusOpts, now = Date.now()): Promise<RepoStatus[]> {
  const res = await mapLimit(repos, 4, r => repoStatus(exec, r, o, now).catch(() => null));
  const seen = new Set<string>(), out: RepoStatus[] = [];
  for (const x of res) { if (x && !seen.has(x.repo)) { seen.add(x.repo); out.push(x); } }
  return out;
}

// Kurzfassung über alles für die Antwort: was offen ist, was rot ist, was Konflikte hat, was wartet
export function prSummary(rs: RepoStatus[]) {
  const open = rs.flatMap(r => r.open.map(p => ({ repo: r.repo, p })));
  const tag = (x: { repo: string; p: OpenPr }) => x.repo + "#" + x.p.number;
  return {
    open: open.length,
    ci_failed: open.filter(x => x.p.ci === "fail").map(tag),
    conflicts: open.filter(x => x.p.mergeable === "conflict").map(tag),
    ci_running: open.filter(x => x.p.ci === "run").map(tag),
    auto_merge_on: open.filter(x => x.p.auto_merge).map(tag),
    auto_merge_off: open.filter(x => !x.p.auto_merge && !x.p.draft).map(tag),
    merged: rs.reduce((n, r) => n + r.merged.length, 0),
    merged_not_released: rs.flatMap(r => r.latest_release ? r.merged.filter(m => !m.released_in).map(m => r.repo + "#" + m.number) : []),
  };
}
