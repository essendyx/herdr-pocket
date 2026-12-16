// Merge eines PRs für merge_pr (server/mcpmerge.ts): Prüfung vor dem Merge, Methode, Release-Hinweis, Ablauf über gh
import { test, expect } from "bun:test";
import { mergeBlock, pickMethod, releaseHint, mergePr, ghErr, MergeError } from "../server/mcpmerge.ts";
import type { Exec } from "../server/git.ts";

const GREEN = [{ name: "Tests", conclusion: "SUCCESS", status: "COMPLETED" }, { name: "CI grün", conclusion: "SUCCESS", status: "COMPLETED" }];
const pr = (over: any = {}) => ({ number: 7, title: "Export", url: "https://github.com/a/b/pull/7", state: "OPEN", isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN",
  statusCheckRollup: GREEN, reviewDecision: "", autoMergeRequest: null, headRefName: "feat/x", headRefOid: "abc123", baseRefName: "main", labels: [], mergeCommit: null, mergedAt: null, ...over });

test("mergeBlock: nur grün, sauber und ohne Konflikte geht durch", () => {
  expect(mergeBlock(pr())).toBeNull();
  expect(mergeBlock(pr({ mergeStateStatus: "HAS_HOOKS" }))).toBeNull();
  expect(mergeBlock(pr({ state: "CLOSED" }))!.reason).toContain("closed without merge");
  expect(mergeBlock(pr({ isDraft: true }))!.reason).toContain("draft");
  expect(mergeBlock(pr({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }))!.reason).toContain("Merge conflicts with main");
  expect(mergeBlock(pr({ statusCheckRollup: [] }))!.reason).toContain("No CI checks");
  const red = mergeBlock(pr({ statusCheckRollup: [...GREEN, { name: "Docker", conclusion: "FAILURE" }], mergeStateStatus: "UNSTABLE" }))!;
  expect(red.reason).toContain("CI failed (Docker)");
  expect(red.failed).toEqual(["Docker"]);
  expect(mergeBlock(pr({ statusCheckRollup: [...GREEN, { name: "Docker", status: "IN_PROGRESS" }] }))!.reason).toContain("still running (1 of 3");
  expect(mergeBlock(pr({ statusCheckRollup: [{ name: "x", conclusion: "SKIPPED" }] }))!.reason).toContain("skipped");
  expect(mergeBlock(pr({ reviewDecision: "REVIEW_REQUIRED" }))!.reason).toContain("approving review");
  expect(mergeBlock(pr({ reviewDecision: "CHANGES_REQUESTED" }))!.reason).toContain("requested changes");
  expect(mergeBlock(pr({ mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }))!.reason).toContain("still checking");
  expect(mergeBlock(pr({ mergeStateStatus: "BEHIND" }))!.reason).toContain("behind main");
  // Grün, aber von Regeln blockiert (etwa ein Pflicht-Check, der noch gar nicht gestartet ist): nicht mergen, auch kein Umgehen
  expect(mergeBlock(pr({ mergeStateStatus: "BLOCKED" }))!.reason).toContain("Blocked by the branch rules");
});

test("pickMethod: Wunsch, Auto-Merge des PRs, squash, sonst was erlaubt ist", () => {
  const all = { squash: true, merge: true, rebase: true };
  expect(pickMethod(all, null)).toBe("squash");
  expect(pickMethod(all, "MERGE")).toBe("merge");
  expect(pickMethod(all, "REBASE", "squash")).toBe("squash");
  expect(pickMethod({ squash: false, merge: true, rebase: true }, null)).toBe("merge");
  expect(pickMethod({ squash: false, merge: false, rebase: true }, "SQUASH")).toBe("rebase");
  expect(() => pickMethod({ squash: true, merge: false, rebase: false }, null, "merge")).toThrow(MergeError);
  expect(() => pickMethod({ squash: false, merge: false, rebase: false }, null)).toThrow("no merge method");
});

test("releaseHint: Workflow Release und Versionsstufe aus den Labels", () => {
  expect(releaseHint(["CI", "Image", "Release"], [], "v1.4.0")).toMatchObject({ workflow: "Release", bump: "patch", latest: "v1.4.0" });
  expect(releaseHint(["CI", "Release"], ["release:minor"], null).bump).toBe("minor");
  expect(releaseHint(["CI", "Release"], ["release:minor", "release:major"], null).hint).toContain("new major version");
  expect(releaseHint(["CI"], ["release:minor"], null)).toMatchObject({ workflow: null, bump: null });
});

// gh-Attrappe: Antworten je Befehl, Aufrufe werden mitgeschrieben
function fakeGh(views: any[], o: { merge?: { code: number; err?: string }; repo?: any; workflows?: any[]; releases?: any[] } = {}) {
  const calls: string[][] = [];
  const exec: Exec = async cmd => {
    calls.push(cmd);
    const a = cmd.slice(1);
    if (a[0] === "pr" && a[1] === "view") { const v = views.length > 1 ? views.shift() : views[0]; return { code: 0, out: JSON.stringify(v), err: "" }; }
    if (a[0] === "pr" && a[1] === "merge") return { code: o.merge?.code ?? 0, out: "", err: o.merge?.err ?? "" };
    if (a[0] === "repo") return { code: 0, out: JSON.stringify(o.repo ?? { squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: true }), err: "" };
    if (a[0] === "workflow") return { code: 0, out: JSON.stringify(o.workflows ?? [{ name: "CI", state: "active" }, { name: "Release", state: "active" }]), err: "" };
    if (a[0] === "release") return { code: 0, out: JSON.stringify(o.releases ?? [{ tagName: "v2.0.1" }]), err: "" };
    return { code: 1, out: "", err: "unbekannt" };
  };
  return { exec, calls };
}
const REF = { repo: "a/b", number: 7 };
const nowait = async () => {};

test("mergePr: grün und sauber wird gemergt, genau der geprüfte Stand, mit Commit und Release-Hinweis", async () => {
  const { exec, calls } = fakeGh([pr({ labels: [{ name: "release:minor" }] }), pr({ state: "MERGED", mergeCommit: { oid: "fff999" }, mergedAt: "2026-12-16T08:00:00Z", labels: [{ name: "release:minor" }] })]);
  const r = await mergePr(exec, REF, {}, nowait);
  expect(r).toMatchObject({ merged: true, method: "squash", commit: "fff999", merged_at: "2026-12-16T08:00:00Z", title: "Export" });
  expect(r.release).toMatchObject({ workflow: "Release", bump: "minor", latest: "v2.0.1" });
  const m = calls.find(c => c[1] === "pr" && c[2] === "merge")!;
  expect(m).toEqual(["gh", "pr", "merge", "7", "--squash", "--match-head-commit", "abc123", "-R", "a/b"]);
  // Nie mit --admin, also nie an den Regeln vorbei
  expect(calls.flat()).not.toContain("--admin");
  expect(calls.find(c => c[1] === "repo")).toEqual(["gh", "repo", "view", "a/b", "--json", "squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed"]);
});

test("mergePr: Auto-Merge-Methode des PRs, Wunschmethode, schon gemergt", async () => {
  const a = fakeGh([pr({ autoMergeRequest: { mergeMethod: "REBASE" } }), pr({ state: "MERGED", mergeCommit: { oid: "1" } })]);
  expect((await mergePr(a.exec, REF, {}, nowait)).method).toBe("rebase");
  const w = fakeGh([pr(), pr({ state: "MERGED", mergeCommit: { oid: "1" } })]);
  expect((await mergePr(w.exec, REF, { method: "merge" }, nowait)).method).toBe("merge");
  const done = fakeGh([pr({ state: "MERGED", mergeCommit: { oid: "c0ffee" }, mergedAt: "2026-12-15T10:00:00Z" })]);
  const r = await mergePr(done.exec, REF, {}, nowait);
  expect(r).toMatchObject({ merged: true, already_merged: true, commit: "c0ffee" });
  expect(done.calls.some(c => c[2] === "merge")).toBe(false);
});

test("mergePr: rot, Konflikt oder Ablehnung durch GitHub: nicht gemergt, mit Begründung", async () => {
  const red = fakeGh([pr({ statusCheckRollup: [{ name: "Tests", conclusion: "FAILURE" }] })]);
  const r = await mergePr(red.exec, REF, {}, nowait);
  expect(r).toMatchObject({ merged: false, failed_checks: ["Tests"] });
  expect(r.reason).toContain("CI failed");
  expect(red.calls.some(c => c[2] === "merge")).toBe(false);
  const conflict = fakeGh([pr({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" })]);
  expect((await mergePr(conflict.exec, REF, {}, nowait)).reason).toContain("Merge conflicts");
  const refused = fakeGh([pr()], { merge: { code: 1, err: "GraphQL: Head branch was modified. Review and try the merge again." } });
  const x = await mergePr(refused.exec, REF, {}, nowait);
  expect(x).toMatchObject({ merged: false, method: "squash" });
  expect(x.reason).toContain("Head branch was modified");
  const notAllowed = fakeGh([pr()], { repo: { squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: false } });
  await expect(mergePr(notAllowed.exec, REF, { method: "merge" }, nowait)).rejects.toThrow("does not allow merge merges");
});

test("mergePr: gh meldet Erfolg, PR aber noch nicht gemergt (Merge-Queue): ehrlich nein", async () => {
  const q = fakeGh([pr(), pr(), pr()]);
  const r = await mergePr(q.exec, REF, {}, nowait);
  expect(r.merged).toBe(false);
  expect(r.reason).toContain("does not show the pull request as merged");
});

test("ghErr: letzte Fehlerzeile ohne den angehängten Hinweis neuerer gh-Versionen", () => {
  expect(ghErr("X Pull request a/b#7 is not mergeable: the base branch policy prohibits the merge.\nhint: if you need to wait\n    gh event listen --resource x\n  - See `gh event listen --help`")).toBe("X Pull request a/b#7 is not mergeable: the base branch policy prohibits the merge.");
  expect(ghErr("eins\nzwei\n")).toBe("zwei");
  expect(ghErr("")).toBe("");
});

test("mergePr: gh fehlt oder PR unlesbar: Fehler", async () => {
  const exec: Exec = async () => ({ code: 1, out: "", err: "GraphQL: Could not resolve to a PullRequest with the number of 99." });
  await expect(mergePr(exec, { repo: "a/b", number: 99 }, {}, nowait)).rejects.toThrow("Could not resolve");
});
