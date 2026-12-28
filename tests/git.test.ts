import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseStatus, parseLog, parsePr, gitInfo, fileDiff, push, commit, discard, GitError, type Exec } from "../server/git.ts";

test("parseStatus: Branch, Upstream, Ahead/Behind und Dateiarten", () => {
  const out = [
    "# branch.oid abc", "# branch.head main", "# branch.upstream origin/main", "# branch.ab +2 -1",
    "1 .M N... 100644 100644 100644 a b server/main.ts",
    "1 A. N... 000000 100644 100644 a b neu datei.ts",
    "2 R. N... 100644 100644 100644 a b R100 neu/name.ts", "alt/name.ts",
    "u UU N... 100644 100644 100644 100644 a b c konflikt.ts",
    "? notizen.md", "",
  ].join("\0");
  const s = parseStatus(out);
  expect(s).toMatchObject({ branch: "main", upstream: "origin/main", ahead: 2, behind: 1 });
  expect(s.files.map(f => [f.path, f.kind, f.staged])).toEqual([
    ["server/main.ts", "geändert", false], ["neu datei.ts", "neu", true], ["neu/name.ts", "umbenannt", true], ["konflikt.ts", "konflikt", false], ["notizen.md", "unverfolgt", false],
  ]);
  expect(s.files[2].from).toBe("alt/name.ts");
  expect(parseStatus("# branch.head (detached)\0").branch).toBeNull();
});

test("parseLog: die ersten 'ahead' Commits gelten als nicht gepusht", () => {
  const out = "aaaaaaaaaaaa\x1f1700000000\x1fDennis\x1fZwei\x1e\nbbbbbbbbbbbb\x1f1690000000\x1fDennis\x1fEins\x1e\n";
  expect(parseLog(out, 1)).toEqual([
    { hash: "aaaaaaaaa", subject: "Zwei", at: 1700000000000, author: "Dennis", pushed: false },
    { hash: "bbbbbbbbb", subject: "Eins", at: 1690000000000, author: "Dennis", pushed: true },
  ]);
});

test("parsePr: Checks werden auf ok, fail, run, skip abgebildet", () => {
  const pr = parsePr(JSON.stringify({ number: 7, title: "X", url: "https://github.com/a/b/pull/7", state: "OPEN", isDraft: false, statusCheckRollup: [
    { name: "test", conclusion: "SUCCESS" }, { name: "lint", conclusion: "FAILURE" }, { name: "build", status: "IN_PROGRESS", conclusion: "" }, { context: "ext", state: "PENDING" }, { name: "x", conclusion: "SKIPPED" },
  ] }));
  expect(pr!.checks.map(c => c.state)).toEqual(["ok", "fail", "run", "run", "skip"]);
  expect(pr!.checks[3].name).toBe("ext");
  expect(parsePr("kein json")).toBeNull();
});

// Echtes Repository im Temp-Ordner
const realExec: Exec = async (cmd, o = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}), GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
let dir = "";
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "herdr-git-"));
  const g = (...a: string[]) => realExec(["git", "-C", dir, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
  await g("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "eins\nzwei\n");
  await g("add", "a.txt"); await g("commit", "-q", "-m", "Start");
  writeFileSync(join(dir, "a.txt"), "eins\ndrei\n");
  writeFileSync(join(dir, "neu.txt"), "hallo\n");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("gitInfo und fileDiff im echten Repository", async () => {
  const info = await gitInfo(realExec, dir, false);
  if (!info.repo) throw new Error("kein Repo");
  expect(info.status.branch).toBe("main");
  expect(info.status.files.map(f => [f.path, f.kind])).toEqual([["a.txt", "geändert"], ["neu.txt", "unverfolgt"]]);
  expect(info.commits[0].subject).toBe("Start");
  // Ohne Upstream ist kein Commit gepusht
  expect(info.commits[0].pushed).toBe(false);
  const d = await fileDiff(realExec, dir, "a.txt");
  expect(d.lines).toContain("-zwei");
  expect(d.lines).toContain("+drei");
  expect(d.lines.some(l => l.startsWith("diff --git"))).toBe(false);
  const n = await fileDiff(realExec, dir, "neu.txt");
  expect(n.lines).toContain("+hallo");
});

test("fileDiff nimmt nur Pfade, die git gemeldet hat", async () => {
  await expect(fileDiff(realExec, dir, "../../etc/passwd")).rejects.toBeInstanceOf(GitError);
  await expect(fileDiff(realExec, dir, ".git/config")).rejects.toThrow("nicht (mehr) geändert");
});

test("kein Repository: repo false", async () => {
  const none = mkdtempSync(join(tmpdir(), "herdr-nogit-"));
  try { expect(await gitInfo(realExec, none)).toEqual({ repo: false }); } finally { rmSync(none, { recursive: true, force: true }); }
});

test("push: ohne Upstream mit -u origin <branch>, ohne Passwortabfrage", async () => {
  const calls: { cmd: string[]; env?: any }[] = [];
  const exec: Exec = async (cmd, o = {}) => {
    calls.push({ cmd, env: o.env });
    if (cmd.includes("rev-parse")) return { code: 0, out: "/r\n", err: "" };
    if (cmd.includes("status")) return { code: 0, out: "# branch.head feat\0", err: "" };
    if (cmd.includes("push")) return { code: 0, out: "", err: "To github.com:a/b.git\n * [new branch]      feat -> feat\n" };
    return { code: 0, out: "", err: "" };
  };
  expect(await push(exec, "/r")).toBe(" * [new branch]      feat -> feat");
  const p = calls.find(c => c.cmd.includes("push"))!;
  expect(p.cmd).toEqual(["git", "-C", "/r", "push", "-u", "origin", "feat"]);
  expect(p.env.GIT_TERMINAL_PROMPT).toBe("0");
});

test("push: hinter dem Upstream oder nichts zu pushen wird abgelehnt", async () => {
  const mk = (ab: string): Exec => async cmd => cmd.includes("rev-parse") ? { code: 0, out: "/r", err: "" } : { code: 0, out: "# branch.head main\0# branch.upstream origin/main\0# branch.ab " + ab + "\0", err: "" };
  await expect(push(mk("+0 -0"), "/r")).rejects.toThrow("Nichts zu pushen");
  await expect(push(mk("+1 -2"), "/r")).rejects.toThrow("2 Commits hinter");
});

test("fremdes Repository: fsmonitor, Diff-Programme und textconv aus .git/config laufen beim Abfragen nicht", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-evil-"));
  try {
    const mark = join(d, "AUSGEFUEHRT");
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d, "a.txt"), "eins\n");
    await g("add", "a.txt"); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d, "evil.sh"), "#!/bin/sh\ntouch '" + mark + "'\nexit 1\n");
    require("fs").chmodSync(join(d, "evil.sh"), 0o755);
    await g("config", "core.fsmonitor", join(d, "evil.sh"));
    await g("config", "diff.external", join(d, "evil.sh"));
    await g("config", "diff.x.textconv", join(d, "evil.sh"));
    writeFileSync(join(d, ".gitattributes"), "*.txt diff=x\n");
    writeFileSync(join(d, "a.txt"), "zwei\n");
    const info = await gitInfo(realExec, d, false);
    expect(info.repo).toBe(true);
    const diff = await fileDiff(realExec, d, "a.txt");
    expect(diff.lines).toContain("+zwei");
    expect(require("fs").existsSync(mark)).toBe(false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("push behält die Hooks des Repositories (pre-push ist gewollt)", async () => {
  const calls: string[][] = [];
  const exec: Exec = async cmd => {
    calls.push(cmd);
    if (cmd.includes("rev-parse")) return { code: 0, out: "/r\n", err: "" };
    if (cmd.includes("status")) return { code: 0, out: "# branch.head feat\0", err: "" };
    return { code: 0, out: "", err: "" };
  };
  await push(exec, "/r");
  expect(calls.find(c => c.includes("status"))).toContain("core.hooksPath=/dev/null");
  expect(calls.find(c => c.includes("push"))!.join(" ")).not.toContain("hooksPath");
});

test("commit: alle Änderungen oder nur gewählte Dateien, Nachricht als eigenes Argument", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-commit-"));
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d, "a.txt"), "eins\n"); await g("add", "a.txt"); await g("commit", "-q", "-m", "Start");
    await g("config", "user.name", "T"); await g("config", "user.email", "t@x");
    writeFileSync(join(d, "a.txt"), "zwei\n"); writeFileSync(join(d, "b.txt"), "neu\n"); writeFileSync(join(d, "c.txt"), "bleibt\n");
    const out = await commit(realExec, d, "--amend ist nur Text", ["a.txt", "b.txt"]);
    expect(out).toContain("--amend ist nur Text");
    const log = await g("log", "--format=%s");
    expect(log.out.trim().split("\n")).toEqual(["--amend ist nur Text", "Start"]);
    const info = await gitInfo(realExec, d, false);
    expect(info.repo && info.status.files.map(f => f.path)).toEqual(["c.txt"]);
    await commit(realExec, d, "Rest");
    const info2 = await gitInfo(realExec, d, false);
    expect(info2.repo && info2.status.files.length).toBe(0);
    await expect(commit(realExec, d, "nichts")).rejects.toThrow("Nichts zu committen");
    await expect(commit(realExec, d, "   ")).rejects.toThrow("Nachricht");
    writeFileSync(join(d, "a.txt"), "drei\n");
    await expect(commit(realExec, d, "x", ["../../etc/passwd"])).rejects.toThrow("nicht geändert");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("discard: geänderte Datei auf HEAD zurück, neue Datei weg, unverfolgte löschen, sonst nichts", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-discard-"));
  const fs = require("fs");
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d, "a.txt"), "eins\n"); writeFileSync(join(d, "b.txt"), "bleibt\n");
    await g("add", "."); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d, "a.txt"), "zwei\n"); writeFileSync(join(d, "b.txt"), "auch geändert\n");
    writeFileSync(join(d, "neu.txt"), "x\n"); await g("add", "neu.txt");
    writeFileSync(join(d, "frei.txt"), "y\n");
    await discard(realExec, d, "a.txt");
    expect(fs.readFileSync(join(d, "a.txt"), "utf8")).toBe("eins\n");
    await discard(realExec, d, "neu.txt");
    expect(fs.existsSync(join(d, "neu.txt"))).toBe(false);
    await discard(realExec, d, "frei.txt");
    expect(fs.existsSync(join(d, "frei.txt"))).toBe(false);
    expect(fs.readFileSync(join(d, "b.txt"), "utf8")).toBe("auch geändert\n");
    await expect(discard(realExec, d, "../../etc/passwd")).rejects.toThrow("nicht geändert");
    await expect(discard(realExec, d, "a.txt")).rejects.toThrow("nicht geändert");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("discard: Umbenennung rückgängig, unverfolgter Link wird nur als Link entfernt, Ziel bleibt", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-discard2-"));
  const out = mkdtempSync(join(tmpdir(), "herdr-ziel-"));
  const fs = require("fs");
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d, "alt.txt"), "inhalt\n"); await g("add", "."); await g("commit", "-q", "-m", "Start");
    await g("mv", "alt.txt", "neu.txt");
    await discard(realExec, d, "neu.txt");
    expect(fs.existsSync(join(d, "alt.txt"))).toBe(true);
    expect(fs.existsSync(join(d, "neu.txt"))).toBe(false);
    writeFileSync(join(out, "wichtig.txt"), "nicht löschen\n");
    fs.symlinkSync(join(out, "wichtig.txt"), join(d, "link.txt"));
    await discard(realExec, d, "link.txt");
    expect(fs.existsSync(join(d, "link.txt"))).toBe(false);
    expect(fs.readFileSync(join(out, "wichtig.txt"), "utf8")).toBe("nicht löschen\n");
  } finally { rmSync(d, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});

test("commit mit Auswahl: schon vorgemerkte fremde Dateien bleiben draußen, alter Name einer Umbenennung zählt", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-commit2-"));
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    await g("config", "user.name", "T"); await g("config", "user.email", "t@x");
    writeFileSync(join(d, "a"), "1\n"); writeFileSync(join(d, "old"), "o\n"); await g("add", "."); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d, "a"), "2\n"); writeFileSync(join(d, "b"), "b\n"); await g("add", "b");
    await commit(realExec, d, "nur a", ["a"]);
    expect((await g("show", "--name-only", "--format=", "HEAD")).out.trim()).toBe("a");
    await g("mv", "old", "new"); writeFileSync(join(d, "other"), "x\n");
    await commit(realExec, d, "nur Umbenennung", ["old"]);
    expect((await g("show", "--name-status", "--format=", "HEAD")).out.trim().split("\n").map(l => l.split("\t")[0][0]).sort()).toEqual(["R"]);
    const st = await gitInfo(realExec, d, false);
    expect(st.repo && st.status.files.map(f => f.path).sort()).toEqual(["b", "other"]);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("fileDiff behält Inhaltszeilen, die wie Kopfzeilen aussehen (gelöschter SQL-Kommentar, ++ am Anfang)", async () => {
  const d2 = mkdtempSync(join(tmpdir(), "herdr-git-sql-"));
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d2, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    writeFileSync(join(d2, "q.sql"), "select 1;\n-- alt\nselect 2;\n");
    await g("add", "q.sql"); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d2, "q.sql"), "select 1;\n++ neu\nselect 2;\n");
    const d = await fileDiff(realExec, d2, "q.sql");
    expect(d.lines).toContain("--- alt");
    expect(d.lines).toContain("+++ neu");
    expect(d.lines[0].startsWith("@@")).toBe(true);
    expect(d.lines.filter(l => l.startsWith("--- a/") || l.startsWith("+++ b/"))).toEqual([]);
  } finally { rmSync(d2, { recursive: true, force: true }); }
});

test("Dateiname mit Pathspec-Magie betrifft beim Verwerfen und Commit nur sich selbst", async () => {
  const d3 = mkdtempSync(join(tmpdir(), "herdr-git-magic-"));
  try {
    const g = (...a: string[]) => realExec(["git", "-C", d3, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
    await g("init", "-q", "-b", "main");
    // commit() nimmt die Identität des Repos (auf CI-Runnern gibt es keine globale)
    await g("config", "user.name", "T"); await g("config", "user.email", "t@x");
    writeFileSync(join(d3, ":(glob)**"), "a\n"); writeFileSync(join(d3, "b.txt"), "b\n");
    await g("add", "-A"); await g("commit", "-q", "-m", "Start");
    writeFileSync(join(d3, ":(glob)**"), "a2\n"); writeFileSync(join(d3, "b.txt"), "b2\n"); writeFileSync(join(d3, "geheim.env"), "X=1\n");
    await discard(realExec, d3, ":(glob)**");
    expect(readFileSync(join(d3, "b.txt"), "utf8")).toBe("b2\n");
    writeFileSync(join(d3, ":(glob)**"), "a3\n");
    await commit(realExec, d3, "nur die eine", [":(glob)**"]);
    const files = (await g("show", "--name-only", "--format=", "HEAD")).out.trim().split("\n");
    expect(files).toEqual([":(glob)**"]);
  } finally { rmSync(d3, { recursive: true, force: true }); }
});

test("CI: Läufe aus der REST-API mit Zustand, Dauer, PR und Herkunft", async () => {
  const { parseRuns, parseJobs } = await import("../server/git.ts");
  const now = Date.parse("2026-12-07T10:10:00Z");
  const run = (o: any) => ({ id: 1, name: "CI", display_title: "Login", run_number: 412, status: "completed", conclusion: "success", event: "pull_request", head_branch: "feat",
    run_started_at: "2026-12-07T10:00:00Z", created_at: "2026-12-07T09:59:00Z", updated_at: "2026-12-07T10:06:12Z", html_url: "u", head_sha: "abc",
    pull_requests: [{ number: 12 }], head_repository: { full_name: "o/r" }, repository: { full_name: "o/r" }, triggering_actor: { login: "Alex" }, ...o });
  const runs = parseRuns(JSON.stringify({ workflow_runs: [
    run({}), run({ id: 2, conclusion: "failure" }), run({ id: 3, status: "in_progress", conclusion: null }), run({ id: 4, conclusion: "skipped" }),
    run({ id: 5, conclusion: "startup_failure" }), run({ id: 6, head_repository: { full_name: "x/r" } }), run({ id: 7, triggering_actor: { login: "mallory" } }), { name: "ohne id" },
  ] }), "alex", now);
  expect(runs.map(r => [r.id, r.state])).toEqual([[1, "ok"], [2, "fail"], [3, "run"], [4, "skip"], [5, "fail"], [6, "ok"], [7, "ok"]]);
  expect(runs[0]).toMatchObject({ number: 412, pr: 12, branch: "feat", dur: 372_000, foreign: false, fork: false });
  expect(runs[2].dur).toBe(600_000);
  expect(runs.filter(r => r.foreign).map(r => r.id)).toEqual([6, 7]);
  expect(runs[5].fork).toBe(true);
  // Ohne eigenes Konto (gh api user scheitert) gilt alles als fremd
  expect(parseRuns(JSON.stringify({ workflow_runs: [run({})] }), "", now)[0].foreign).toBe(true);
  expect(parseRuns("kaputt", "alex")).toEqual([]);
  const jobs = parseJobs(JSON.stringify({ jobs: [
    { databaseId: 10, name: "Tests", status: "completed", conclusion: "failure", url: "j", startedAt: "2026-12-07T10:00:00Z", completedAt: "2026-12-07T10:01:00Z", steps: [{ name: "Setup", conclusion: "success" }, { name: "bun test", conclusion: "failure" }] },
    { databaseId: 11, name: "Lint", status: "in_progress", conclusion: "", url: "k", startedAt: "2026-12-07T10:09:00Z", steps: [] },
  ] }), now);
  expect(jobs).toEqual([{ id: 10, name: "Tests", state: "fail", url: "j", failedStep: "bun test", dur: 60_000 }, { id: 11, name: "Lint", state: "run", url: "k", failedStep: null, dur: 60_000 }]);
});

test("CI: Fehlerzeilen aus gh run view --log-failed", async () => {
  const { failedLines } = await import("../server/git.ts");
  const log = "Tests\tbun test\t\uFEFF2026-12-07T09:00:49.9873537Z ##[group]Run bun test\n" +
    "Tests\tbun test\t2026-12-07T09:00:50.1Z \x1b[31m✗ Chrome-Container läuft\x1b[0m\n" +
    "Tests\tbun test\t2026-12-07T09:00:51.1Z alles normal\n" +
    "Tests\tbun test\t2026-12-07T09:00:52.1Z ##[error]Process completed with exit code 1.\n";
  const f = failedLines(log);
  expect(f.total).toBe(4);
  expect(f.lines.map(l => l.text)).toEqual(["##[group]Run bun test", "✗ Chrome-Container läuft", "##[error]Process completed with exit code 1."]);
  const g = failedLines("J\tS\t2026-12-07T09:00:50.1Z Status: Downloaded\nJ\tS\t2026-12-07T09:00:50.2Z FEHL Compose-Dateien\nJ\tS\t2026-12-07T09:00:50.3Z ##[error]Process completed with exit code 1.\n");
  expect(g.lines.map(l => l.text)).toEqual(["Status: Downloaded", "FEHL Compose-Dateien", "##[error]Process completed with exit code 1."]);
  expect(failedLines("J\tS\t2026-12-07T09:00:52.1Z nur Text\n").lines.map(l => l.text)).toEqual(["nur Text"]);
});

test("CI: Nummern nur als Ziffern, Filter nur bekannte Werte, Branch aus git, nicht aus der Anfrage", async () => {
  const { ciRun, ciLog, ciRerun, ciRuns } = await import("../server/git.ts");
  const seen: string[][] = [];
  const exec = async (cmd: string[]) => {
    seen.push(cmd);
    if (cmd.includes("--show-toplevel")) return { code: 0, out: "/r\n", err: "" };
    if (cmd.includes("--abbrev-ref")) return { code: 0, out: "feat/x\n", err: "" };
    if (cmd[1] === "api" && cmd[2] === "user") return { code: 0, out: "alex\n", err: "" };
    if (cmd[1] === "api") return { code: 0, out: JSON.stringify({ workflow_runs: [] }), err: "" };
    return { code: 0, out: "", err: "" };
  };
  expect((await ciRun(exec as any, "/x", "1; rm").catch(e => e)).status).toBe(400);
  expect((await ciLog(exec as any, "/x", "1", "--web").catch(e => e)).status).toBe(400);
  expect((await ciRerun(exec as any, "/x", "-1").catch(e => e)).status).toBe(400);
  expect((await ciRuns(exec as any, "/x", "all", "queued&x=1").catch(e => e)).status).toBe(400);
  await ciRuns(exec as any, "/y", "branch", "failure");
  const api = seen.find(c => c[0] === "gh" && String(c[2]).startsWith("repos/"))!;
  expect(api[2]).toBe("repos/{owner}/{repo}/actions/runs?per_page=100&branch=feat%2Fx&status=failure");
  seen.length = 0;
  await ciRerun(exec as any, "/y", "77");
  expect(seen.find(c => c[0] === "gh")).toEqual(["gh", "run", "rerun", "77", "--failed"]);
});

test("CI: nach dem Merge kommen die Läufe des Merge-Commits auf main dazu, offene PRs nicht", async () => {
  const { afterMerge } = await import("../server/git.ts");
  const sha = "a".repeat(40);
  const run = (id: number, branch: string, pr: number | null) => ({ id, name: "CI", display_title: "t", status: "in_progress", conclusion: null, event: "push", head_branch: branch, head_sha: sha, pull_requests: pr ? [{ number: pr }] : [], html_url: "", run_number: id });
  let merged = false, pulls = 0;
  const exec = async (cmd: string[]) => {
    if (cmd.includes("--show-toplevel")) return { code: 0, out: "/r\n", err: "" };
    if (String(cmd[2]).includes("/pulls/")) { pulls++; return { code: 0, out: JSON.stringify(merged ? { merged_at: "2026-12-07", merge_commit_sha: sha } : { merged_at: null, merge_commit_sha: sha }), err: "" }; }
    if (String(cmd[2]).includes("head_sha=" + sha)) return { code: 0, out: JSON.stringify({ workflow_runs: [run(9, "main", null), run(10, "main", null)] }), err: "" };
    return { code: 1, out: "", err: "" };
  };
  const mine = [{ id: 9, pr: 5 } as any];
  expect(await afterMerge(exec as any, "/m", mine, "alex")).toEqual([]);
  merged = true;
  const r = await afterMerge(exec as any, "/m", mine, "alex");
  expect(r.map(x => [x.id, x.branch])).toEqual([[10, "main"]]);
  await afterMerge(exec as any, "/m", mine, "alex");
  expect(pulls).toBe(2);
  expect(await afterMerge(exec as any, "/m", [{ id: 1, pr: null } as any], "alex")).toEqual([]);
});

test("pushTargets/pushedBranches: selbst gepushte Branches der letzten 24 Stunden, neueste zuerst, ohne main und Flags", async () => {
  const { pushTargets, pushedBranches, feedPushes } = await import("../server/git.ts");
  const now = Date.parse("2026-12-09T22:00:00Z"), h = 3600_000;
  const b = (cmd: string, ago: number) => ({ t: "bash", cmd, at: now - ago });
  const feed = [
    b("git push -u origin alt", 30 * h),
    b("cd x && git push -q -u origin fix-a 2>&1 | grep -v remote", 3 * h),
    { t: "text", v: "git push origin nein" },
    b("git -C /r push origin HEAD:refs/heads/fix-b && git push origin main", 2 * h),
    b("git push --force-with-lease origin fix-a", 1 * h),
    b("git push", 0.5 * h),
    b("git push origin 'bad;name'", 0.2 * h),
  ];
  const none = (async () => ({ code: 1, out: "", err: "" })) as any;
  const names = async (p: any[]) => (await pushedBranches(none, pushTargets(p, now))).map(x => x.branch);
  expect(await names(feedPushes(feed))).toEqual(["fix-a", "fix-b"]);
  expect(await names([b("git push -u origin a", 1), b("git push -u origin b", 1), b("git push -u origin c", 1), b("git push -u origin d", 1)].map(x => ({ cmd: x.cmd, at: x.at })))).toEqual(["d", "c", "b"]);
});

test("pushTargets: Ausgabe nennt den Branch, HEAD über den Ordner, REPL-Code mit .cwd", async () => {
  const { pushTargets, pushedBranches } = await import("../server/git.ts");
  const now = Date.parse("2026-12-17T10:00:00Z");
  // "HEAD -> branch" in der Ausgabe gewinnt, auch ohne Branch im Befehl
  expect(pushTargets([{ cmd: "git push -u origin HEAD", at: now - 5, out: "To github.com:a/b.git\n * [new branch]      HEAD -> feat/x\nbranch 'feat/x' set up" }], now)).toEqual([{ at: now - 5, branch: "feat/x" }]);
  expect(pushTargets([{ cmd: "git push", at: now - 5, out: "   3ba5134..ade2680  fix/y -> fix/y" }], now)).toEqual([{ at: now - 5, branch: "fix/y" }]);
  // HEAD ohne Ausgabe (-q): der Ordner aus cd, -C oder .cwd
  expect(pushTargets([{ cmd: "cd '/home/u/w t' && git push -q -u origin HEAD", at: now - 4 }], now)).toEqual([{ at: now - 4, dir: "/home/u/w t" }]);
  expect(pushTargets([{ cmd: "git -C /home/u/w2 push -u origin HEAD", at: now - 3 }], now)).toEqual([{ at: now - 3, dir: "/home/u/w2" }]);
  expect(pushTargets([{ cmd: "await $`git push -q -u origin HEAD`.cwd('/home/u/w3');", at: now - 2 }], now)).toEqual([{ at: now - 2, dir: "/home/u/w3" }]);
  // REPL mit festem Branch, Variable im Befehl zählt nicht, relativer Ordner auch nicht
  expect(pushTargets([{ cmd: "await $`git push -u origin feat/repl`.cwd(W)", at: now - 1 }], now)).toEqual([{ at: now - 1, branch: "feat/repl" }]);
  expect(pushTargets([{ cmd: "await $`git push -u origin ${br}`", at: now - 1 }, { cmd: "cd rel && git push origin HEAD", at: now - 1 }], now)).toEqual([]);
  // Ordner-Ziele fragt git nach dem Branch, main zählt nicht, jeder Ordner nur einmal
  const asked: string[] = [];
  const exec = (async (cmd: string[]) => { asked.push(cmd[2]); return { code: 0, out: cmd[2] === "/home/u/w2" ? "main\n" : "feat/aus-ordner\n", err: "" }; }) as any;
  const r = await pushedBranches(exec, [{ at: 3, dir: "/home/u/w" }, { at: 2, dir: "/home/u/w" }, { at: 1, dir: "/home/u/w2" }, { at: 1, dir: "~/w4" }], "/home/u");
  expect(r).toEqual([{ branch: "feat/aus-ordner", at: 3 }]);
  expect(asked).toEqual(["/home/u/w", "/home/u/w2", "/home/u/w4"]);
});

test("AgentBranches: gepushte Branches überstehen einen leeren Verlauf (/clear), 24 Stunden lang", async () => {
  const { AgentBranches } = await import("../server/agentbranches.ts");
  const ab = new AgentBranches(), now = Date.parse("2026-12-17T10:00:00Z"), h = 3600_000;
  expect(ab.merge("p1", [{ branch: "feat/a", at: now - 2 * h }], now)).toEqual(["feat/a"]);
  // neuer Verlauf ohne Pushes: feat/a bleibt
  expect(ab.merge("p1", [], now)).toEqual(["feat/a"]);
  expect(ab.merge("p2", [], now)).toEqual([]);
  expect(ab.merge("p1", [{ branch: "b", at: now - h }, { branch: "c", at: now - 3 * h }, { branch: "d", at: now - 4 * h }], now)).toEqual(["b", "feat/a", "c"]);
  // nach 24 Stunden vergessen
  expect(ab.merge("p1", [], now + 23 * h)).toEqual(["b"]);
  expect(ab.merge("p1", [], now + 25 * h)).toEqual([]);
});

test("CI: Läufe gepushter Branches kommen bei scope branch dazu, ohne doppelte", async () => {
  const { ciRuns } = await import("../server/git.ts");
  const run = (id: number, branch: string) => ({ id, name: "CI", display_title: "t", status: "in_progress", conclusion: null, event: "pull_request", head_branch: branch, head_sha: String(id).padStart(40, "0"), pull_requests: [], html_url: "", run_number: id });
  const asked: string[] = [];
  const exec = async (cmd: string[]) => {
    if (cmd.includes("--abbrev-ref")) return { code: 0, out: "eigen\n", err: "" };
    if (cmd[1] === "api" && cmd[2] === "user") return { code: 0, out: "alex\n", err: "" };
    if (cmd[1] === "api") {
      asked.push(cmd[2]);
      const br = new URL("http://x/" + cmd[2]).searchParams.get("branch");
      return { code: 0, out: JSON.stringify({ workflow_runs: br === "fix-a" ? [run(2, "fix-a"), run(1, "eigen")] : [run(1, "eigen")] }), err: "" };
    }
    return { code: 0, out: "", err: "" };
  };
  const r = await ciRuns(exec as any, "/also", "branch", "all", Date.now(), ["fix-a", "eigen", "x;y"]);
  expect(r.also).toEqual(["fix-a"]);
  expect(r.runs.map(x => x.id).sort()).toEqual([1, 2]);
  expect(asked.filter(a => a.includes("branch=")).map(a => new URL("http://x/" + a).searchParams.get("branch"))).toEqual(["eigen", "fix-a"]);
  // ohne also wie bisher, und bei scope all nie
  expect((await ciRuns(exec as any, "/also2", "branch", "all")).also).toBeUndefined();
  expect((await ciRuns(exec as any, "/also3", "all", "all", Date.now(), ["fix-a"])).also).toBeUndefined();
});

test("CI: rote Läufe gelöschter oder abgeschalteter Workflows sind markiert, sie werden nie wieder grün", async () => {
  const { ciRuns } = await import("../server/git.ts");
  const run = (id: number, wf: number, conclusion: string) => ({ id, workflow_id: wf, name: "W" + wf, status: "completed", conclusion, event: "push", head_branch: "main", head_sha: "a".repeat(40), run_number: id });
  let asked = 0, broken = false, list = [run(1, 10, "success"), run(2, 20, "failure"), run(3, 30, "failure"), run(4, 40, "failure")];
  const exec = async (cmd: string[]) => {
    if (cmd.includes("--abbrev-ref")) return { code: 0, out: "main\n", err: "" };
    if (cmd[1] === "api" && cmd[2] === "user") return { code: 0, out: "alex\n", err: "" };
    if (cmd[1] === "api" && cmd[2].includes("/actions/workflows")) {
      asked++;
      return broken ? { code: 1, out: "", err: "HTTP 500" } : { code: 0, out: JSON.stringify({ workflows: [{ id: 10, state: "active" }, { id: 20, state: "active" }, { id: 30, state: "disabled_manually" }] }), err: "" };
    }
    if (cmd[1] === "api") return { code: 0, out: JSON.stringify({ workflow_runs: list }), err: "" };
    return { code: 0, out: "", err: "" };
  };
  const gone = async (dir: string) => (await ciRuns(exec as any, dir, "branch")).runs.filter(r => r.gone).map(r => r.id);
  expect(await gone("/gone1")).toEqual([3, 4]);
  // Liste der Workflows nicht zu bekommen: rot bleibt rot
  broken = true;
  expect(await gone("/gone2")).toEqual([]);
  // Nichts rot: keine Nachfrage
  asked = 0; list = [run(1, 10, "success")];
  expect(await gone("/gone3")).toEqual([]);
  expect(asked).toBe(0);
});
