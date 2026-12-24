// Prompt-Verlauf: Speicher, Seiten, Filter, Abgleich mit den Verläufen der Agents und deren Übernahme
import { test, expect, afterAll, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync, appendFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openPromptLog, previewOf, PromptLog, PROMPT_GROUPS, PROMPT_SRC, recorded, recordPrompt, usePromptLog } from "../server/promptlog.ts";
import { claudePrompt, PromptImport } from "../server/promptimport.ts";
import { promptRoutes } from "../server/routes/prompts.ts";

const dir = mkdtempSync(join(tmpdir(), "promptlog-"));
afterEach(() => usePromptLog(null));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const user = (text: string, vars?: any) => [{ k: "user" as const, text, vars }];

test("Eintrag mit Text, Variablen, Status; Datei nur für den Dienst lesbar, übersteht einen Neustart", () => {
  const d = join(dir, "a"); mkdirSync(d);
  let log = openPromptLog(d);
  const done = log.start({ src: "optimize", kind: "claude", model: "haiku", project: "p", ask: "mach  das", parts: [{ k: "system", text: "Regeln" }, ...user("Nachricht: mach das", [{ n: "nachricht", a: 11, b: 19 }])] });
  const err = log.start({ src: "chat", parts: user("weg") }), open = log.start({ src: "chat", parts: user("offen") });
  expect(log.page().items.map(e => e.state)).toEqual(["run", "run", "run"]);
  done(); err(new Error("kein Netz"));
  expect(statSync(join(d, "prompts.db")).mode & 0o777).toBe(0o600);
  log.close(); log = openPromptLog(d);
  const [c, b, a] = log.page().items;
  expect(a).toMatchObject({ src: "optimize", state: "ok", preview: "mach das", len: 25, vars: 1, project: "p", model: "haiku", auto: false });
  expect(b).toMatchObject({ state: "err", err: "kein Netz" });
  // Beim Beenden offen: ob eine Antwort kam, weiß niemand
  expect(c.state).toBe("lost");
  expect(log.get(a.id)!.parts).toEqual([{ k: "system", text: "Regeln" }, { k: "user", text: "Nachricht: mach das", vars: [{ n: "nachricht", a: 11, b: 19 }] }]);
  expect(log.get(999)).toBeNull();
  void open; log.close();
});

test("Seiten: jeder Eintrag genau einmal, auch bei gleicher Zeit und wenn währenddessen Neues kommt", () => {
  const log = new PromptLog(":memory:");
  for (let i = 0; i < 500; i++) log.add({ src: "chat", at: 1000 + Math.floor(i / 7), parts: user("n" + i) });
  const ids: number[] = []; let before: string | null = "";
  do { const p = log.page({ before: before || undefined, limit: 60 }); ids.push(...p.items.map(e => e.id)); before = p.next; log.add({ src: "chat", at: 9999, parts: user("neu") }); } while (before);
  expect(ids).toEqual(Array.from({ length: 500 }, (_, i) => 500 - i));
  log.close();
});

test("Viele und sehr lange Prompts: die Liste liest nur kurze Zeilen und bleibt schnell", () => {
  const log = new PromptLog(":memory:"), long = "Zeile mit Text\n".repeat(20_000);
  for (let i = 0; i < 3000; i++) log.add({ src: "chat", at: i, parts: user(i % 50 ? "kurz " + i : long) });
  const t = performance.now(), p = log.page({ group: "me", before: "1500:99999" }), ms = performance.now() - t;
  expect(p.items).toHaveLength(50);
  expect(JSON.stringify(p).length).toBeLessThan(40_000);
  expect(ms).toBeLessThan(100);
  expect(log.get(1)!.parts[0].text).toBe(long);
  expect(previewOf(long).length).toBeLessThanOrEqual(280);
  log.close();
});

test("Filter: jede Herkunft steht in genau einer Gruppe, Automatisches nicht unter Von mir", () => {
  const log = new PromptLog(":memory:");
  for (const src of PROMPT_SRC) log.add({ src, parts: user(src) });
  log.add({ src: "push", auto: true, parts: user("auto") });
  const of = (g: string) => log.page({ group: g, limit: 200 }).items.map(e => e.preview);
  for (const src of PROMPT_SRC) expect(Object.keys(PROMPT_GROUPS).filter(g => !["me", "all", "auto"].includes(g) && of(g).includes(src))).toHaveLength(1);
  expect(of("auto")).toEqual(["auto"]);
  expect(of("me")).not.toContain("auto");
  expect(of("all")).toHaveLength(PROMPT_SRC.length + 1);
  log.close();
});

test("recordPrompt: Fehler beim Protokollieren halten keinen Prompt auf, recorded reicht Ergebnis und Fehler durch", async () => {
  expect(await recorded({ src: "chat", parts: user("ohne Log") }, async () => 1)).toBe(1);
  const log = new PromptLog(":memory:"); let n = 0;
  usePromptLog(log, () => n++);
  expect(await recorded({ src: "talk", parts: user("a") }, async () => 2)).toBe(2);
  await expect(recorded({ src: "talk", parts: user("b") }, async () => { throw new Error("aus"); })).rejects.toThrow("aus");
  expect(log.page().items.map(e => [e.state, e.err])).toEqual([["err", "aus"], ["ok", ""]]);
  expect(n).toBe(4);
  log.close();
  const old = console.error; console.error = () => {};
  try { recordPrompt({ src: "chat", parts: user("zu") })(); expect(await recorded({ src: "chat", parts: user("zu") }, async () => 3)).toBe(3); } finally { console.error = old; }
});

test("Zusatz bei jeder Nachricht: eigener Teil, nur wo der Agent ihn bekommt", () => {
  const log = new PromptLog(":memory:");
  usePromptLog(log, () => {}, (kind, text) => kind === "codex" || text.startsWith("/") ? "" : "Antworte kurz");
  recordPrompt({ src: "chat", kind: "claude", agent: true, parts: user("hallo") })();
  recordPrompt({ src: "chat", kind: "codex", agent: true, parts: user("hallo") })();
  recordPrompt({ src: "optimize", kind: "claude", parts: user("hallo") })();
  recordPrompt({ src: "optimize", kind: "opencode", parts: user("hallo") })();
  expect(log.page().items.reverse().map(e => log.get(e.id)!.parts.map(p => p.k).join())).toEqual(["user,every", "user", "user", "user,every"]);
  log.close();
});

// ---------- Übernahme ----------
const T0 = Date.parse("2026-12-01T10:00:00Z"), iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const line = (o: any) => JSON.stringify(o) + "\n";
const u = (min: number, content: any, more: any = {}) => line({ type: "user", timestamp: iso(min), cwd: "/home/alex/src/demo", sessionId: "s1", message: { role: "user", content }, ...more });

test("Claude-Verlauf: nur Nachrichten des Nutzers, Bilder mit Pfad, eigene Befehle, keine Werkzeuge", () => {
  expect(claudePrompt(u(0, "Hallo"))).toMatchObject({ text: "Hallo", script: false, cwd: "/home/alex/src/demo" });
  expect(claudePrompt(u(0, "x", { entrypoint: "sdk-cli" }))).toMatchObject({ script: true });
  expect(claudePrompt(u(0, "<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>PR 5</command-args>"))).toMatchObject({ text: "/review PR 5" });
  for (const x of [u(0, [{ type: "tool_result", content: "x" }]), u(0, "x", { isSidechain: true }), u(0, "x", { isCompactSummary: true }), u(0, "x", { origin: { kind: "task-notification" } }), u(0, "x", { isMeta: true }), "kaputt"]) expect(claudePrompt(x)).toBeNull();
});

test("Übernahme: Altes einmal, Eigenes nicht doppelt, Fortsetzung ab der gemerkten Stelle, Frisches wartet", async () => {
  const base = join(dir, "claude"), f = join(base, "-home-alex-src-demo", "s1.jsonl"); mkdirSync(join(base, "-home-alex-src-demo"), { recursive: true });
  let now = T0 + 100 * 60_000;
  const log = new PromptLog(":memory:", () => T0 + 50 * 60_000);
  log.add({ src: "chat", kind: "claude", at: T0 + 60 * 60_000, parts: user("Über die App\nin zwei Zeilen", [{ n: "x", a: 0, b: 4 }]) });
  writeFileSync(f, u(0, "Alt") + u(1, "Mit [Image #1] Bild") + u(1, "[Image: source: /tmp/a.png]", { isMeta: true }) + u(2, "Ohne [Image #7] Pfad") + u(61, "Über die App in zwei Zeilen") + u(70, "Direkt im Terminal"));
  const imp = new PromptImport({ log, projectOf: c => c.split("/").pop()!, claudeDir: base, now: () => now, pause: async () => {} });
  expect(await imp.run()).toBe(4);
  const got = () => log.page({ limit: 200 }).items.map(e => [e.src, e.preview, e.partial]);
  expect(got()).toEqual([["direct", "Direkt im Terminal", false], ["chat", "Über die App in zwei Zeilen", false], ["old", "Ohne [Image #7] Pfad", true], ["old", "Mit /tmp/a.png Bild", false], ["old", "Alt", false]]);
  expect(log.page().items[0]).toMatchObject({ project: "demo", session: "s1", vars: 0 });
  expect(await imp.run()).toBe(0);
  // Verzweigte Sitzung wiederholt alte Zeilen
  writeFileSync(join(base, "-home-alex-src-demo", "s2.jsonl"), u(0, "Alt"));
  expect(await imp.run()).toBe(0);
  // Dieselbe Nachricht ein zweites Mal, diesmal nicht über die App
  appendFileSync(f, u(80, "Über die App in zwei Zeilen") + u(100, "Gerade eben"));
  expect(await imp.run()).toBe(1);
  now += 60_000;
  expect(await imp.run()).toBe(1);
  expect(got()[0]).toEqual(["direct", "Gerade eben", false]);
  log.close();
});

test("Übernahme: Claudes Markierung um Eingefügtes macht aus einem Prompt der App keinen zweiten, alte bleiben lesbar", async () => {
  const base = join(dir, "paste"), d = join(base, "-home-alex-src-demo"); mkdirSync(d, { recursive: true });
  const wrap = (t: string, id: string) => "\n\n<pasted_content id=\"" + id + "\">\n" + t + "\n</pasted_content id=\"" + id + "\">\n";
  const log = new PromptLog(":memory:", () => T0), text = "Erste Zeile\n\n1. Zweite Zeile";
  log.add({ src: "mcp", kind: "claude", at: T0 + 60_000, parts: user(text) });
  writeFileSync(join(d, "s1.jsonl"), u(-5, wrap("Alter Auftrag\nmit Zeilen", "ab12")) + u(1.1, wrap(text, "dee1")));
  await new PromptImport({ log, projectOf: () => "demo", claudeDir: base, now: () => T0 + 3600_000, pause: async () => {} }).run();
  expect(log.page().items.map(e => [e.src, e.preview])).toEqual([["mcp", "Erste Zeile 1. Zweite Zeile"], ["old", "Alter Auftrag mit Zeilen"]]);
  // Der Text selbst bleibt, wie er beim Modell ankam
  expect(log.get(log.page().items[1].id)!.parts[0].text).toContain("<pasted_content id=\"ab12\">");
  log.close();
});

test("Übernahme aus Codex und opencode", async () => {
  const cdir = join(dir, "codex"), day = join(cdir, "sessions/2026/12/01"), id = "0199a1b2-0000-7000-8000-000000000001"; mkdirSync(day, { recursive: true });
  const c = (min: number, type: string, payload: any) => line({ timestamp: iso(min), type, payload });
  writeFileSync(join(day, "rollout-2026-12-01T10-00-00-" + id + ".jsonl"), c(0, "session_meta", { id, cwd: "/home/alex/src/cx" }) + c(1, "event_msg", { type: "user_message", message: "Codex, mach das" }) + c(1, "response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Codex, mach das" }] }));
  const odb = join(dir, "opencode.db"), db = new Database(odb, { create: true });
  db.exec("create table session (id text, parent_id text, directory text, title text, time_created int, time_updated int); create table message (id text, session_id text, time_created int, data text); create table part (id text, message_id text, session_id text, time_created int, data text)");
  for (const [s, parent] of [["ses_1", null], ["ses_2", "ses_1"]] as const) {
    db.query("insert into session values (?,?,?,?,?,?)").run(s, parent, "/home/alex/src/oc", "t", T0, T0 + 1000);
    db.query("insert into message values (?,?,?,?)").run("m" + s, s, T0, JSON.stringify({ role: "user", time: { created: T0 } }));
    db.query("insert into part values (?,?,?,?,?)").run("p" + s, "m" + s, s, T0, JSON.stringify({ type: "text", text: "opencode " + s }));
  }
  db.close();
  const log = new PromptLog(":memory:");
  const imp = new PromptImport({ log, projectOf: x => x.split("/").pop()!, codexDir: cdir, opencodeDb: odb, now: () => Date.now() + 3600_000, pause: async () => {} });
  await imp.run();
  expect(log.page().items.map(e => [e.kind, e.project, e.preview, e.src]).sort()).toEqual([["codex", "cx", "Codex, mach das", "old"], ["opencode", "oc", "opencode ses_1", "old"]]);
  expect(await imp.run()).toBe(0);
  log.close();
});

test("Schnittstelle: Seite, einzelner Prompt, klare Fehler", async () => {
  const log = new PromptLog(":memory:"); let on = true;
  const id = log.add({ src: "chat", parts: user("Hallo") });
  const r = promptRoutes({ log: () => on ? log : null, importing: () => true });
  const go = async (p: string, method = "GET") => { const url = new URL("http://x" + p), res = await (r as any)(new Request(url, { method }), url); return res && { status: res.status, body: await res.json() }; };
  expect(await go("/api/prompts?group=me")).toMatchObject({ status: 200, body: { items: [{ id, preview: "Hallo" }], next: null, importing: true } });
  expect(await go("/api/prompts/" + id)).toMatchObject({ body: { parts: [{ k: "user", text: "Hallo" }] } });
  expect((await go("/api/prompts/77"))!.status).toBe(404);
  expect((await go("/api/prompts/x"))!.status).toBe(404);
  expect((await go("/api/prompts?group=constructor"))!.status).toBe(400);
  expect((await go("/api/prompts", "DELETE"))!.status).toBe(405);
  expect(await go("/api/andere")).toBeNull();
  on = false;
  expect((await go("/api/prompts"))!.status).toBe(503);
  log.close();
});
