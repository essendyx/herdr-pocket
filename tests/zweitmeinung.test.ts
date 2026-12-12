import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { runCmd } from "../server/proc.ts";
import { parseReview, anchor, diffIndex, defaultReviewer, reviewerArgs, reviewerText, collectDiff, relFile, reviewPrompt, SecondOpinions, zweitmeinungRoutes, jobView, type ZmRun } from "../server/zweitmeinung.ts";
import type { Exec } from "../server/git.ts";

const exec: Exec = async (cmd, o = {}) => { const r = await runCmd(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}) } as any, timeoutMs: o.timeoutMs }); return { code: r.code, out: r.out, err: r.err }; };
const git = (dir: string, ...a: string[]) => exec(["git", "-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a]);

async function repo() {
  const d = mkdtempSync(join(tmpdir(), "zm-test-"));
  await git(d, "init", "-q", "-b", "main");
  writeFileSync(join(d, "a.ts"), "const a = 1;\nconst b = 2;\nexport { a, b };\n");
  await git(d, "add", "-A"); await git(d, "commit", "-q", "-m", "start");
  return d;
}

test("Prüfer: andere Art bevorzugt, Claude und Codex prüfen sich gegenseitig, sonst dieselbe", () => {
  expect(defaultReviewer("claude", ["claude", "codex"])).toBe("codex");
  expect(defaultReviewer("codex", ["claude", "codex"])).toBe("claude");
  expect(defaultReviewer("opencode", ["opencode", "agy"])).toBe("agy");
  expect(defaultReviewer("claude", ["claude"])).toBe("claude");
  expect(defaultReviewer("claude", [])).toBeNull();
});

test("Prüfer laufen nur lesend", () => {
  const c = reviewerArgs("claude", "P", "/r").cmd;
  expect(c[c.indexOf("--tools") + 1]).toBe("Read,Grep,Glob");
  expect(c[c.indexOf("--disallowedTools") + 1]).toContain("Bash");
  expect(c).not.toContain("bypassPermissions");
  expect(c.slice(-2)).toEqual(["--", "P"]);
  const x = reviewerArgs("codex", "P", "/r", {}, "/tmp/o").cmd;
  expect(x[x.indexOf("--sandbox") + 1]).toBe("read-only");
  expect(x[x.indexOf("-C") + 1]).toBe("/r");
  const g = reviewerArgs("agy", "P", "/r").cmd;
  expect(g).toContain("plan"); expect(g).not.toContain("--dangerously-skip-permissions");
  const o = reviewerArgs("opencode", "P", "/r");
  expect(o.cmd[o.cmd.indexOf("--agent") + 1]).toBe("plan");
  expect(JSON.parse(o.env!.OPENCODE_PERMISSION)).toMatchObject({ edit: "deny", bash: "deny", webfetch: "deny" });
  expect(() => reviewerArgs("sh", "P", "/r")).toThrow();
});

test("Antwort auslesen: JSON im Codeblock, Liste, Schwere, Fallback als ein Kommentar", () => {
  const a = parseReview('Hier mein Review:\n```json\n{"summary":"Passt fast.","comments":[{"file":"b/src/x.ts","line":3,"severity":"critical","comment":"Null nicht geprüft"},{"file":"y.ts","line":null,"severity":"nit","comment":"Datei als Ganzes"},{"file":"z.ts","comment":""}]}\n```');
  expect(a.raw).toBe(false);
  expect(a.summary).toBe("Passt fast.");
  expect(a.items).toEqual([{ file: "src/x.ts", line: 3, severity: "high", comment: "Null nicht geprüft" }, { file: "y.ts", line: null, severity: "low", comment: "Datei als Ganzes" }]);
  const b = parseReview('[{"path":"/repo/q.ts","line":"7","message":"x"}]', "/repo");
  expect(b.items[0]).toEqual({ file: "q.ts", line: 7, severity: "medium", comment: "x" });
  const c = parseReview("Ich habe nichts gefunden, sieht gut aus.");
  expect(c.raw).toBe(true);
  expect(c.items).toEqual([{ file: "", line: null, severity: "medium", comment: "Ich habe nichts gefunden, sieht gut aus." }]);
  expect(parseReview('{"summary":"ok","comments":[]}').items).toEqual([]);
  expect(relFile("./a/b.ts")).toBe("a/b.ts");
});

test("Kommentare an Diff-Zeilen verankern (neuer Stand, + und Kontext)", () => {
  const diff = "diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1,3 +1,3 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n export { a, b };\n";
  const idx = diffIndex(diff);
  expect(idx.get("a.ts")!.get(2)).toEqual({ k: "+", text: "const b = 3;" });
  expect(idx.get("a.ts")!.get(3)).toEqual({ k: " ", text: "export { a, b };" });
  const r = anchor([{ file: "a.ts", line: 2, severity: "high", comment: "x" }, { file: "a.ts", line: 40, severity: "low", comment: "y" }], diff);
  expect(r[0]).toMatchObject({ k: "+", text: "const b = 3;" });
  expect(r[1].k).toBeUndefined();
});

test("Diff sammeln: nicht committet samt neuer Dateien, und alles seit dem Abzweig von main", async () => {
  const d = await repo();
  try {
    await expect(collectDiff(exec, d, "uncommitted")).rejects.toThrow("Keine Änderungen zum Prüfen");
    await git(d, "checkout", "-q", "-b", "feat");
    writeFileSync(join(d, "a.ts"), "const a = 1;\nconst b = 3;\nexport { a, b };\n");
    await git(d, "commit", "-q", "-am", "b");
    writeFileSync(join(d, "neu.ts"), "export const n = 1;\n");
    const u = await collectDiff(exec, d, "uncommitted");
    expect(u.files).toEqual(["neu.ts"]);
    expect(u.diff).toContain("+export const n = 1;");
    expect(u.diff).not.toContain("const b = 3");
    const b = await collectDiff(exec, d, "branch");
    expect(b.base).toBe("main");
    expect(b.files.sort()).toEqual(["a.ts", "neu.ts"]);
    expect(b.diff).toContain("+const b = 3;");
    expect(reviewPrompt(b, "branch", "en")).toContain("since this branch diverged from main");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("Lauf: Codex-Antwort wird gelesen, verankert und gespeichert; Fertig meldet onDone", async () => {
  const d = await repo(), st = mkdtempSync(join(tmpdir(), "zm-st-"));
  try {
    writeFileSync(join(d, "a.ts"), "const a = 1;\nconst b = 3;\nexport { a, b };\n");
    let seen: string[] = [];
    const run: ZmRun = async (cmd, o) => {
      seen = cmd;
      expect(o.cwd).toBe((await exec(["git", "-C", d, "rev-parse", "--show-toplevel"])).out.trim());
      writeFileSync(cmd[cmd.indexOf("-o") + 1], '{"summary":"Eine Sache.","comments":[{"file":"a.ts","line":2,"severity":"high","comment":"Warum 3?"}]}');
      return { code: 0, out: "", err: "" };
    };
    const ended: any[] = [];
    const zm = new SecondOpinions({ exec, run, stateDir: st, lang: () => "de", gh: () => false, modelOf: () => ({}), onDone: j => ended.push(j) });
    zm.start({ pane: "w1:p1", home: d, dir: d, reviewer: "codex", scope: "uncommitted", avail: ["claude", "codex"] });
    expect(() => zm.start({ pane: "w1:p1", home: d, dir: d, reviewer: "codex", scope: "uncommitted", avail: ["codex"] })).toThrow("läuft schon");
    for (let i = 0; i < 100 && !ended.length; i++) await Bun.sleep(20);
    const j = zm.get("w1:p1")!;
    expect(j.state).toBe("done");
    expect(seen[0]).toBe("codex");
    expect(j.items[0]).toMatchObject({ file: "a.ts", line: 2, severity: "high", k: "+", text: "const b = 3;" });
    expect(jobView(j)!.summary).toBe("Eine Sache.");
    expect(JSON.parse(readFileSync(join(st, "zweitmeinung.json"), "utf8"))[0].id).toBe(j.id);
    // Nach einem Neustart ist das Ergebnis noch da
    expect(new SecondOpinions({ exec, run, stateDir: st, lang: () => "de", gh: () => false, modelOf: () => ({}) }).get("w1:p1")!.id).toBe(j.id);
    expect(() => zm.start({ pane: "w1:p2", home: d, dir: d, reviewer: "agy", scope: "uncommitted", avail: ["codex"] })).toThrow("nicht eingerichtet");
  } finally { rmSync(d, { recursive: true, force: true }); rmSync(st, { recursive: true, force: true }); }
});

test("Abbrechen beendet den Prüfer, Zustand cancelled ohne Push", async () => {
  const d = await repo(), st = mkdtempSync(join(tmpdir(), "zm-st-"));
  try {
    writeFileSync(join(d, "x.txt"), "neu\n");
    const run: ZmRun = (cmd, o) => runCmd(["sleep", "20"], { cwd: o.cwd, timeoutMs: o.timeoutMs, signal: o.signal, graceMs: 200 });
    const ended: any[] = [];
    const zm = new SecondOpinions({ exec, run, stateDir: st, lang: () => "de", gh: () => false, modelOf: () => ({}), onDone: j => ended.push(j) });
    zm.start({ pane: "p", home: d, dir: d, reviewer: "claude", scope: "uncommitted", avail: ["claude"] });
    for (let i = 0; i < 100 && zm.get("p")!.phase !== "review"; i++) await Bun.sleep(20);
    const t0 = Date.now();
    expect(zm.cancel("p")).toBe(true);
    for (let i = 0; i < 200 && zm.get("p")!.state === "running"; i++) await Bun.sleep(20);
    expect(zm.get("p")!.state).toBe("cancelled");
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(ended).toEqual([]);
    expect(zm.cancel("p")).toBe(false);
  } finally { rmSync(d, { recursive: true, force: true }); rmSync(st, { recursive: true, force: true }); }
});

test("Antworttext je Prüfer", () => {
  expect(reviewerText("claude", '{"type":"result","result":"{\\"summary\\":\\"x\\"}"}')).toBe('{"summary":"x"}');
  expect(reviewerText("claude", '{"is_error":true,"result":"kaputt"}')).toBe("");
  expect(reviewerText("agy", '{"status":"SUCCESS","response":"hallo"}')).toBe("hallo");
});

test("Routen: Stand mit Vorauswahl, Start mit Prüfung, Abbrechen; fremder Agent 404", async () => {
  const st = mkdtempSync(join(tmpdir(), "zm-st-"));
  try {
    const zm = new SecondOpinions({ exec, run: async () => ({ code: 0, out: "", err: "" }), stateDir: st, lang: () => "de", gh: () => false, modelOf: () => ({}) });
    const route = zweitmeinungRoutes({ zm, agentOf: id => id === "w1:p1" ? { id, kind: "claude", home: st, cwd: st } : undefined, homeOf: a => a.home, dirOf: async a => a.home, avail: () => ["claude", "codex"] });
    const call = (m: string, p: string, body?: any) => route(new Request("http://x" + p, { method: m, body: body ? JSON.stringify(body) : undefined }), new URL("http://x" + p));
    expect(await call("GET", "/api/agents/w1:p1/git")).toBeNull();
    const g = await (await call("GET", "/api/agents/w1%3Ap1/zweitmeinung"))!.json();
    expect(g).toEqual({ avail: ["claude", "codex"], preferred: "codex", job: null });
    expect(zm.watched("w1:p1")).toBe(true);
    expect((await call("GET", "/api/agents/w9:p9/zweitmeinung"))!.status).toBe(404);
    expect((await call("POST", "/api/agents/w1:p1/zweitmeinung", { reviewer: "sh", scope: "uncommitted" }))!.status).toBe(400);
    expect((await call("POST", "/api/agents/w1:p1/zweitmeinung", { reviewer: "codex", scope: "alles" }))!.status).toBe(400);
    expect(await (await call("DELETE", "/api/agents/w1:p1/zweitmeinung"))!.json()).toEqual({ ok: false });
  } finally { rmSync(st, { recursive: true, force: true }); }
});
