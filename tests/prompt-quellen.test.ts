// Prompt-Verlauf, Ende zu Ende: jede Stelle, die etwas an ein Modell schickt, erzeugt einen Eintrag mit genau dem Text, der
// dort ankam, und mit den eingesetzten Variablen. Echter Server, nachgebildetes herdr (Agents) und ein nachgebildetes
// claude (einmalige Aufrufe), beide schreiben mit, was sie bekommen.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";
import { PROMPT_SRC } from "../server/promptlog.ts";

const SID = "11111111-2222-4333-8444-555555555555";
const t = appServer({ kinds: ["claude"], before(home) {
  const bin = join(home, ".local", "bin"); mkdirSync(bin, { recursive: true });
  writeFileSync(join(home, "claude.ts"), `
    import { appendFileSync } from "fs";
    const a = process.argv.slice(2), val = (k: string) => { const i = a.indexOf(k); return i < 0 ? "" : a[i + 1]; };
    if (!a.includes("-p")) { console.log("2.1.358"); process.exit(0); }
    const system = val("--system-prompt"), note = (user: string) => appendFileSync(${JSON.stringify(join(home, "calls.jsonl"))}, JSON.stringify({ system, user }) + "\\n");
    if (val("--input-format") === "stream-json") {
      for await (const l of console) { note(JSON.parse(l).message.content); console.log(JSON.stringify({ type: "result", result: "Alles klar." })); }
    } else {
      note(a.at(-1)!);
      console.log(val("--output-format") === "json" ? JSON.stringify({ type: "result", subtype: "success", result: "Fertig", total_cost_usd: 0 }) : "Fertig");
    }`);
  writeFileSync(join(bin, "claude"), "#!/bin/sh\nexec '" + process.execPath + "' '" + join(home, "claude.ts") + "' \"$@\"\n"); chmodSync(join(bin, "claude"), 0o755);
  // Ein Agent, der schon läuft, mit Verlauf (vor dem Start der App: kommt als "Aus dem Verlauf" dazu)
  const dir = join(home, "src", "demo"), pd = join(home, ".claude", "projects", dir.replace(/[^a-zA-Z0-9]/g, "-")); mkdirSync(pd, { recursive: true }); mkdirSync(dir, { recursive: true });
  Bun.spawnSync(["git", "init", "-q", dir]); writeFileSync(join(dir, "neu.txt"), "eine neue Zeile\n");
  const at = new Date(Date.now() - 3600_000).toISOString(), l = (o: any) => JSON.stringify({ timestamp: at, cwd: dir, sessionId: SID, ...o }) + "\n";
  writeFileSync(join(pd, SID + ".jsonl"), l({ type: "user", uuid: "u1", message: { role: "user", content: "Baue die Anmeldung um" } }) + l({ type: "assistant", uuid: "a1", parentUuid: "u1", message: { id: "m1", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "Die Anmeldung ist umgebaut." }] } }));
} });
let id = "", dir = "";
beforeAll(async () => {
  dir = join(t.src, "demo");
  t.panes.push({ pane_id: "w1:p1", tab_id: "w1:t1", workspace_id: "w1", cwd: dir, agent: "claude", agent_status: "idle", screen: "", agent_session: { value: SID } });
  await t.start(); id = "w1:p1";
  for (let i = 0; i < 50 && !(await t.api("GET", "/api/state")).body.agents?.length; i++) await Bun.sleep(100);
}, 30000);
afterAll(t.stop);

const calls = (): { system: string; user: string }[] => existsSync(join(t.home, "calls.jsonl")) ? readFileSync(join(t.home, "calls.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];
async function entries(group = "all") {
  const list = (await t.api("GET", "/api/prompts?limit=200&group=" + group)).body.items as any[];
  return Promise.all(list.map(async e => (await t.api("GET", "/api/prompts/" + e.id)).body));
}
const vars = (e: any) => Object.fromEntries(e.parts.flatMap((p: any) => (p.vars || []).map((s: any) => [s.n, p.text.slice(s.a, s.b)])));
async function newest(src: string) {
  for (let i = 0; i < 50; i++) { const e = (await entries()).find(x => x.src === src); if (e && e.state !== "run") return e; await Bun.sleep(100); }
  throw new Error("Kein Eintrag: " + src + "\n" + t.log().slice(-1500));
}
const agentText = (e: any) => e.parts.find((p: any) => p.k === "user").text;

test("Chat: Text, Anhang als Variable, Projekt; ohne vorangestellte Leerzeichen verschoben", async () => {
  const text = "  Schau /tmp/a.png an\n";
  expect((await t.api("POST", "/api/agents/" + id + "/prompt", { text, vars: [{ n: "bild 1", a: 8, b: 18 }] })).status).toBe(200);
  const e = await newest("chat");
  expect(e).toMatchObject({ project: "demo", kind: "claude", pane: id, session: SID, state: "ok", auto: false });
  expect(vars(e)).toEqual({ "bild 1": "/tmp/a.png" });
  expect(t.prompts.at(-1)!.text).toBe(agentText(e));
});

test("Warteschlange: ein Eintrag erst beim Zustellen, mit den Variablen von damals", async () => {
  const p = t.panes[0]; p.agent_status = "working";
  for (let i = 0; i < 60 && (await t.api("GET", "/api/state")).body.agents[0].status !== "working"; i++) await Bun.sleep(100);
  const n = (await entries()).length;
  expect((await t.api("POST", "/api/agents/" + id + "/prompt", { text: "Danach /tmp/b.txt lesen", vars: [{ n: "datei 1", a: 7, b: 17 }] })).body.queued).toBe(true);
  expect(await entries()).toHaveLength(n);
  p.agent_status = "idle";
  let e: any; for (let i = 0; i < 100 && !e; i++) { await Bun.sleep(100); e = (await entries()).find(x => x.preview.startsWith("Danach")); }
  expect(e.src).toBe("chat");
  expect(vars(e)).toEqual({ "datei 1": "/tmp/b.txt" });
}, 20000);

test("Optimieren: Anleitung und Nachricht wie beim Modell, Nachricht, Verlauf und Ordner als Variablen", async () => {
  expect((await t.api("POST", "/api/optimize", { prompt: "mach schöner", agent: id, cwd: dir })).body).toEqual({ prompt: "Fertig" });
  const e = await newest("optimize");
  expect(e.preview).toBe("mach schöner");
  expect(vars(e)).toMatchObject({ nachricht: "<<<\nmach schöner\n>>>", ordner: dir });
  expect(vars(e).verlauf).toContain("Baue die Anmeldung um");
  expect((await t.api("POST", "/api/jobs/optimize", { prompt: "Wetter holen", name: "Wetter", cwd: dir })).status).toBe(200);
  expect(vars(await newest("optimize"))).toMatchObject({ aufgabe: "<<<\nWetter holen\n>>>", name: "Wetter" });
}, 20000);

test("Statusprüfung, KI-Name, Test der KI, Zusammenfassung per Fernsteuerung", async () => {
  expect((await t.api("POST", "/api/agents/" + id + "/status", {})).body.text).toBe("Fertig");
  expect(vars(await newest("status")).verlauf).toContain("Die Anmeldung ist umgebaut");
  expect((await t.api("POST", "/api/agents/" + id + "/rename-ai", {})).body.name).toBe("Fertig");
  expect(vars(await newest("name")).beginn).toContain("Baue die Anmeldung um");
  expect((await t.api("POST", "/api/settings/ai/test", {})).body.ok).toBe(true);
  await newest("test");
  await t.mcp("agent_summary", { agent: id });
  expect(vars(await newest("brief"))).toMatchObject({ projekt: "demo", auftrag: "Baue die Anmeldung um" });
}, 30000);

test("Gespräch: jede Runde, die erste mit Systemprompt; Weitergabe an den Agent", async () => {
  await t.api("POST", "/api/talk/" + id, { event: "start" });
  const a = await newest("talk");
  expect(a.auto).toBe(true);
  expect(a.parts.map((p: any) => p.k)).toEqual(["system", "user"]);
  expect(vars(a)).toMatchObject({ projekt: "demo" });
  await t.api("POST", "/api/talk/" + id, { text: "Und nun?" });
  let b: any; for (let i = 0; i < 50 && b?.preview !== "Und nun?"; i++) { await Bun.sleep(50); b = await newest("talk"); }
  expect(b).toMatchObject({ preview: "Und nun?", auto: false });
  await t.api("POST", "/api/talk/" + id + "/forward", { text: "Räum die Tests auf" });
  expect(agentText(await newest("talk"))).toBe("Räum die Tests auf");
  await t.api("POST", "/api/talkall", { text: "Was läuft?" });
  for (let i = 0; i < 50; i++) { if ((await entries("talk")).some(e => e.preview === "Was läuft?")) return; await Bun.sleep(50); }
  throw new Error("Gespräch über alle Agents fehlt");
}, 30000);

test("Zweitmeinung: der ganze Diff ist als Variable erkennbar", async () => {
  const r = await t.api("POST", "/api/agents/" + id + "/zweitmeinung", { reviewer: "claude", scope: "uncommitted" });
  expect(r.status).toBe(200);
  const e = await newest("review");
  expect(e).toMatchObject({ project: "demo", kind: "claude" });
  expect(vars(e)).toMatchObject({ ordner: dir });
  expect(vars(e).diff).toContain("+eine neue Zeile");
}, 20000);

test("Auftrag: Lauf mit Name, Aufgabe und Zeitpunkt als Variablen", async () => {
  const j = await t.api("POST", "/api/jobs", { name: "Bericht", prompt: "Schreibe einen Bericht", cwd: dir, model: "haiku", effort: "low", cron: "0 5 1 1 *", enabled: false, telegram: false, push: false });
  expect(j.status).toBe(200);
  expect((await t.api("POST", "/api/jobs/" + j.body.id + "/run", {})).status).toBe(200);
  const e = await newest("job");
  expect(e).toMatchObject({ title: "Bericht", auto: false, state: "ok" });
  expect(vars(e)).toMatchObject({ aufgabe: "Schreibe einen Bericht" });
}, 20000);

test("Neuer Agent und Fernsteuerung: Auftrag, Zusatz für Autonom und Leitung markiert", async () => {
  await t.api("POST", "/api/agents", { agent: "claude", newProject: "leit", project: "leit", mode: "auto", prompt: " Plane das Vorhaben ", lead: true });
  const s = await newest("start");
  expect(agentText(s).startsWith("Plane das Vorhaben")).toBe(true);
  expect("Plane das Vorhaben" + vars(s)["zusatz leitung"]).toBe(agentText(s));
  await t.mcp("send_message", { agent: id, text: "Hallo von fern" });
  expect(agentText(await newest("mcp"))).toBe("Hallo von fern");
  await t.mcp("set_autonomous", { agent: id, on: true });
  await newest("autonom");
}, 40000);

test("Befehle der App (/rename, /exit) sind keine Prompts, Altes kommt aus dem Verlauf dazu", async () => {
  for (let i = 0; i < 80 && !(await entries()).some(e => e.src === "old"); i++) await Bun.sleep(100);
  const all = await entries();
  expect(all.filter(e => e.src === "old").map(agentText)).toEqual(["Baue die Anmeldung um"]);
  expect(all.filter(e => /^\/(rename|exit|clear)/.test(e.preview))).toEqual([]);
}, 20000);

test("Nichts fehlt und nichts weicht ab: alles, was bei Agents und claude ankam, steht Zeichen für Zeichen im Verlauf", async () => {
  const all = await entries(), texts = new Set(all.map(agentText));
  const missing = [...t.prompts.map(p => p.text).filter(x => !/^\/(rename|exit|clear)/.test(x)), ...calls().map(c => c.user)].filter(x => !texts.has(x));
  expect(missing).toEqual([]);
  expect(calls().length).toBeGreaterThan(8);
  const sys = new Set(all.flatMap(e => e.parts.filter((p: any) => p.k === "system").map((p: any) => p.text)));
  expect(calls().filter(c => c.system && !sys.has(c.system)).map(c => c.system.slice(0, 80))).toEqual([]);
});

// ---------- Quelltext: neue Sendestellen dürfen nicht am Verlauf vorbeigehen ----------
const root = join(import.meta.dir, ".."), read = (f: string) => readFileSync(join(root, f), "utf8");
const server = ["server", "server/routes"].flatMap(d => readdirSync(join(root, d)).filter(f => f.endsWith(".ts")).map(f => d + "/" + f));

test("Jeder Aufruf von sendPrompt und jede Zeile in der Warteschlange nennt die Herkunft", () => {
  const bad: string[] = [];
  for (const f of server) read(f).split("\n").forEach((l, i) => {
    if (/^\s*(\/\/|async sendPrompt|sendPrompt\()/.test(l)) return;
    for (const m of l.matchAll(/(?:\bsendPrompt|\bqueue\.push(?=\([\w.\[\]]+, ))\((.*)/g)) if (!/src: |\bmeta\b|metaAt\(|metaOf\(/.test(m[1])) bad.push(f + ":" + (i + 1) + " " + l.trim());
  });
  expect(bad).toEqual([]);
});

test("Jeder einmalige KI-Aufruf wird protokolliert", () => {
  // Datei -> Zahl der Aufrufe von claude -p darin. Wer einen dazubaut, protokolliert ihn (recordPrompt, recorded, log) und zählt ihn hier mit
  const found = Object.fromEntries(server.map(f => [f, (read(f).match(/"claude", "-p"/g) || []).length]).filter(x => x[1]));
  expect(found).toEqual({ "server/ai.ts": 1, "server/brief.ts": 1, "server/jobs.ts": 2, "server/main.ts": 2, "server/talk.ts": 1, "server/zweitmeinung.ts": 1 });
  const bad: string[] = [];
  for (const f of server) for (const m of read(f).matchAll(/\b(?:aiComplete|ask)\((?:[^;\n]*?)\{ system[:,][^\n]*/g)) if (!/\blog\b/.test(m[0])) bad.push(f + " " + m[0].slice(0, 120));
  expect(bad).toEqual([]);
});

test("Oberfläche: jede Herkunft hat einen Namen, jede Variable einen englischen", () => {
  const ui = read("web/app/prompts.js"), block = ui.slice(ui.indexOf("const SRC = {"), ui.indexOf("const GROUPS"));
  for (const s of PROMPT_SRC) expect(block).toMatch(new RegExp("\\b" + s + ": \\["));
  const l = read("web/lang-en.js"), en = JSON.parse(l.slice(l.indexOf("{"), l.lastIndexOf("}") + 1));
  const names = new Set<string>();
  for (const f of server) for (const m of read(f).matchAll(/\bv\("([^"]+)"|\{ n: "([^"]+)", x/g)) names.add((m[1] || m[2]).trim());
  for (const f of readdirSync(join(root, "web/app"))) for (const m of read("web/app/" + f).matchAll(/\{ n: "([^"]+)", x/g)) names.add(m[1]);
  expect(names.size).toBeGreaterThan(30);
  expect([...names].filter(n => !(n in en))).toEqual([]);
});
