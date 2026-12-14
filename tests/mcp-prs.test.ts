// PR- und Merge-Status für pr_status (server/mcpprs.ts): Auswertung der gh-Antworten, Release-Zuordnung, Läufe auf main
import { test, expect } from "bun:test";
import { ghSlug, parseOpen, parseMerged, parseReleases, parseRuns, nextStep, prStatus, prSummary } from "../server/mcpprs.ts";
import type { Exec } from "../server/git.ts";

test("ghSlug: https, ssh und git@, nur github.com", () => {
  expect(ghSlug("https://github.com/essendyx/herdr-pocket.git\n")).toBe("essendyx/herdr-pocket");
  expect(ghSlug("https://token@github.com/a/b")).toBe("a/b");
  expect(ghSlug("git@github.com:a/b.c.git")).toBe("a/b.c");
  expect(ghSlug("ssh://git@github.com/a/b")).toBe("a/b");
  expect(ghSlug("https://gitlab.com/a/b.git")).toBeNull();
  expect(ghSlug("https://github.com.evil.io/a/b")).toBeNull();
});

const OPEN = JSON.stringify([
  { number: 1, title: "Grün", url: "u1", headRefName: "f1", baseRefName: "main", isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED",
    autoMergeRequest: { mergeMethod: "SQUASH" }, labels: [{ name: "release:minor" }], statusCheckRollup: [{ name: "CI grün", conclusion: "SUCCESS", status: "COMPLETED" }], updatedAt: "2026-12-14T10:00:00Z" },
  { number: 2, title: "Rot", url: "u2", headRefName: "f2", baseRefName: "main", mergeable: "MERGEABLE", mergeStateStatus: "UNSTABLE",
    statusCheckRollup: [{ name: "Tests", conclusion: "FAILURE", status: "COMPLETED" }, { name: "Docker", status: "IN_PROGRESS", conclusion: "" }] },
  { number: 3, title: "Konflikt", url: "u3", headRefName: "f3", baseRefName: "main", mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", autoMergeRequest: { mergeMethod: "SQUASH" }, statusCheckRollup: [] },
  { number: 4, title: "Läuft", url: "u4", headRefName: "f4", baseRefName: "main", mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN", statusCheckRollup: [{ name: "Tests", status: "QUEUED" }] },
]);

test("parseOpen: CI, Konflikte, Auto-Merge und nächster Schritt", () => {
  const ps = parseOpen(OPEN);
  expect(ps.map(p => p.ci)).toEqual(["ok", "fail", "none", "run"]);
  expect(ps[0]).toMatchObject({ auto_merge: "squash", labels: ["release:minor"], mergeable: "yes", next: "auto-merge on, waits for required checks or reviews" });
  expect(ps[1]).toMatchObject({ failed: ["Tests"], running: 1, auto_merge: null });
  expect(ps[1].next).toContain("CI failed (Tests)");
  expect(ps[2].mergeable).toBe("conflict");
  expect(ps[2].next).toContain("rebase needed");
  expect(ps[3].next).toBe("CI running; auto-merge is off");
  expect(nextStep({ draft: true, ci: "ok", failed: [], mergeable: "yes", merge_state: "DRAFT", auto_merge: null })).toContain("draft");
  expect(nextStep({ draft: false, ci: "ok", failed: [], mergeable: "yes", merge_state: "CLEAN", auto_merge: null })).toBe("ready to merge, auto-merge is off");
  expect(nextStep({ draft: false, ci: "ok", failed: [], mergeable: "yes", merge_state: "BEHIND", auto_merge: null })).toContain("behind");
});

test("parseMerged: nur ab since, Release ist das erste danach", () => {
  const rel = parseReleases(JSON.stringify([
    { tagName: "v2", publishedAt: "2026-12-14T12:00:00Z" }, { tagName: "v1", publishedAt: "2026-12-13T12:00:00Z" },
    { tagName: "v3-rc", publishedAt: "2026-12-14T13:00:00Z", isPrerelease: true },
  ]));
  expect(rel.map(r => r.tag)).toEqual(["v2", "v1"]);
  const m = parseMerged(JSON.stringify([
    { number: 9, title: "neu", url: "u9", headRefName: "a", mergedAt: "2026-12-14T12:30:00Z" },
    { number: 8, title: "drin", url: "u8", headRefName: "b", mergedAt: "2026-12-14T11:00:00Z" },
    { number: 7, title: "alt", url: "u7", headRefName: "c", mergedAt: "2026-12-10T11:00:00Z" },
  ]), Date.parse("2026-12-13T00:00:00Z"), rel);
  expect(m.map(x => [x.number, x.released_in])).toEqual([[9, null], [8, "v2"]]);
});

test("parseRuns: letzter Lauf je Workflow, übersprungene zählen nicht", () => {
  const r = parseRuns(JSON.stringify([
    { workflowName: "Meldungen", status: "completed", conclusion: "skipped", createdAt: "2026-12-14T12:05:00Z" },
    { workflowName: "Release", status: "completed", conclusion: "success", createdAt: "2026-12-14T12:04:00Z", headSha: "abcdef123", url: "r" },
    { workflowName: "Image", status: "in_progress", conclusion: "", createdAt: "2026-12-14T12:03:00Z" },
    { workflowName: "Release", status: "completed", conclusion: "failure", createdAt: "2026-12-14T11:00:00Z" },
    { workflowName: "Meldungen", status: "completed", conclusion: "success", createdAt: "2026-12-14T10:00:00Z" },
  ]));
  expect(r.map(x => [x.workflow, x.state])).toEqual([["Release", "ok"], ["Image", "run"], ["Meldungen", "ok"]]);
  expect(r[0].commit).toBe("abcdef1");
});

test("prStatus: gh je Repository, gleiche Repos einmal, Fehler je Repo, Kurzfassung", async () => {
  const calls: string[][] = [];
  const exec: Exec = async (cmd) => {
    calls.push(cmd);
    const dir = cmd[2];
    if (cmd[0] === "git" && cmd.includes("get-url")) return dir === "/p/lokal" ? { code: 2, out: "", err: "no remote" } : { code: 0, out: dir === "/p/kaputt" ? "git@github.com:a/kaputt.git" : "https://github.com/a/app.git", err: "" };
    if (cmd[0] === "git" && cmd.includes("origin/HEAD")) return { code: 0, out: "origin/main\n", err: "" };
    const repo = cmd[cmd.indexOf("-R") + 1];
    if (repo === "a/kaputt") return { code: 1, out: "", err: "HTTP 404" };
    if (cmd[1] === "pr" && cmd.includes("open")) return { code: 0, out: OPEN, err: "" };
    if (cmd[1] === "pr" && cmd.includes("merged")) return { code: 0, out: JSON.stringify([{ number: 5, title: "x", url: "u", headRefName: "h", mergedAt: "2026-12-14T09:00:00Z" }]), err: "" };
    if (cmd[1] === "release") return { code: 0, out: JSON.stringify([{ tagName: "v1", publishedAt: "2026-12-14T08:00:00Z" }]), err: "" };
    if (cmd[1] === "run") return { code: 0, out: "[]", err: "" };
    return { code: 1, out: "", err: "?" };
  };
  const rs = await prStatus(exec, [{ project: "app", dir: "/p/app" }, { project: "app-wt", dir: "/p/app-wt" }, { project: "lokal", dir: "/p/lokal" }, { project: "kaputt", dir: "/p/kaputt" }],
    { since: Date.parse("2026-12-14T00:00:00Z"), details: true }, Date.parse("2026-12-14T12:00:00Z"));
  expect(rs.map(r => r.repo)).toEqual(["a/app", "a/kaputt"]);
  expect(rs[1].error).toBe("HTTP 404");
  expect(rs[0].merged[0]).toMatchObject({ number: 5, released_in: null });
  expect(rs[0].latest_release?.tag).toBe("v1");
  expect(rs[0].main?.branch).toBe("main");
  const s = prSummary(rs);
  expect(s).toMatchObject({ open: 4, ci_failed: ["a/app#2"], conflicts: ["a/app#3"], ci_running: ["a/app#4"], merged: 1, merged_not_released: ["a/app#5"] });
  expect(s.auto_merge_off).toEqual(["a/app#2", "a/app#4"]);
  // Nie ein Befehl über die Shell, gh immer mit -R
  expect(calls.filter(c => c[0] === "gh").every(c => c.includes("-R"))).toBe(true);
});
