import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseOcModels, parseOcModes, ocFooter, ocCache, refreshOcCache, OC_MODES } from "../server/opencode.ts";
import { opencodeCatalog, pick } from "../server/models.ts";
import { readOpencode, parseCodex, codexShell } from "../server/agentlogs.ts";
import { opencodeRunArgs } from "../server/ai.ts";
import { Actions } from "../server/actions.ts";
import type { Snapshot } from "../server/model.ts";

// Bildschirme und Ausgaben aus opencode 1.19.5 (eigene Instanz mit Test-Anbieter, nicht die Sitzungen des Nutzers)
const F = import.meta.dir + "/fixtures/";
const scr = (n: string) => Bun.file(F + "screens/" + n).text();
const modelsOut = await Bun.file(F + "opencode/models-verbose.txt").text();
const agentsOut = await Bun.file(F + "opencode/agent-list.txt").text();
const L = (o: any) => JSON.stringify(o);

test("opencode models --verbose: Modelle mit Namen, Anbieter und Varianten", () => {
  expect(parseOcModels(modelsOut)).toEqual([
    { id: "mock/m1", name: "Mock Eins", provider: "mock", variants: ["low", "high"] },
    { id: "mock/m2", name: "Mock Zwei", provider: "mock", variants: [] },
  ]);
  // Ohne --verbose nur IDs; Unsinn und Optionen fallen weg
  expect(parseOcModels("opencode/big-pickle\n--x/y\nkein modell\n").map(m => m.id)).toEqual(["opencode/big-pickle"]);
});

test("opencode agent list: nur wählbare Modi, ohne Subagents und interne Agents", () => {
  expect(parseOcModes(agentsOut)).toEqual([{ id: "build", name: "Build" }, { id: "plan", name: "Plan" }]);
});

test("Eingabezeile: Modus, Variante und Modell, auch mit Seitenleiste; nichts im Shell-Modus", async () => {
  expect(ocFooter(await scr("oc-home-low.txt"))).toEqual({ mode: "build", variant: "low", model: "Mock Eins Mock" });
  expect(ocFooter(await scr("oc-session-build.txt"))).toEqual({ mode: "build", variant: null, model: "Mock Eins Mock" });
  expect(ocFooter(await scr("oc-session-low.txt"))).toEqual({ mode: "build", variant: "low", model: "Mock Eins Mock" });
  expect(ocFooter(await scr("oc-session-plan-low.txt"))).toEqual({ mode: "plan", variant: "low", model: "Mock Eins Mock" });
  expect(ocFooter(await scr("oc-shellmode.txt"))).toBeNull();
  // Freigabe-Dialog ersetzt die Eingabezeile
  expect(ocFooter(await Bun.file(F + "dialogs/oc-approve.txt").text())).toBeNull();
});

test("Zwischenspeicher: refresh schreibt Modelle und Modi, Katalog hat Effort-Stufen und Modi", async () => {
  const st = mkdtempSync(join(tmpdir(), "oc-st-"));
  expect(ocCache(st)).toEqual({ models: [], modes: OC_MODES });
  const cmds: string[] = [];
  const run = async (cmd: string[]) => { cmds.push(cmd.join(" ")); return { code: 0, out: cmd[1] === "models" ? modelsOut : agentsOut }; };
  expect(await refreshOcCache(st, run)).toBe(true);
  expect(cmds).toEqual(["opencode models --verbose", "opencode agent list"]);
  expect(await refreshOcCache(st, run)).toBe(false);
  // Fehlschlag: alter Stand bleibt
  expect(await refreshOcCache(st, async () => ({ code: 1, out: "" }))).toBe(false);
  expect(ocCache(st).models.length).toBe(2);
  const h = mkdtempSync(join(tmpdir(), "oc-h-"));
  mkdirSync(join(h, ".config/opencode"), { recursive: true });
  writeFileSync(join(h, ".config/opencode/opencode.json"), L({ model: "mock/m1", provider: { mock: { name: "Mock", models: { m1: { name: "Mock Eins" }, m3: { name: "Nur Konfig", variants: { max: {} } } } } } }));
  const cat = opencodeCatalog(h, "", st);
  expect(cat.model).toBe("mock/m1");
  expect(cat.modes).toEqual([{ id: "build", name: "Build" }, { id: "plan", name: "Plan" }]);
  expect(cat.models.map(m => [m.id, m.desc, m.efforts.join(",")])).toEqual([["mock/m1", "Mock", "default,low,high"], ["mock/m2", "Mock", ""], ["mock/m3", "Mock", "default,max"]]);
  expect(pick(cat, { model: "mock/m1" }, true)).toEqual({ model: "mock/m1", effort: "default" });
  expect(pick(cat, { model: "mock/m1", effort: "max" }, true)).toBe("Unbekannter Effort für dieses Modell");
  expect(pick(cat, { model: "mock/m2" }, true)).toEqual({ model: "mock/m2", effort: undefined });
});

test("opencode run (Aufträge, Hintergrund-KI): Effort als --variant, Standard ohne", () => {
  expect(opencodeRunArgs("hi", "mock/m1", "high")).toEqual(["opencode", "run", "--format", "json", "-m", "mock/m1", "--variant", "high", "--", "hi"]);
  expect(opencodeRunArgs("hi", "mock/m1", "default")).toEqual(["opencode", "run", "--format", "json", "-m", "mock/m1", "--", "hi"]);
});

// So legt opencode 1.19.5 einen "!"-Befehl ab (aufgenommen in einer eigenen Instanz)
test("opencode: !-Befehle als Befehl mit Ausgabe im Chat, Modus und Effort aus der Sitzung", () => {
  const p = join(mkdtempSync(join(tmpdir(), "oc-")), "opencode.db");
  const d = new Database(p);
  d.run("create table session (id text primary key, directory text, agent text, model text)");
  d.run("create table message (id text primary key, session_id text, time_created integer, time_updated integer, data text)");
  d.run("create table part (id text primary key, message_id text, session_id text, time_created integer, time_updated integer, data text)");
  d.run("insert into session values ('ses_1', '/w/p', 'plan', ?)", [L({ id: "m1", providerID: "mock", variant: "high" })]);
  const msg = (id: string, t: number, data: any) => d.run("insert into message values (?, 'ses_1', ?, ?, ?)", [id, t, t, L(data)]);
  const part = (id: string, m: string, t: number, data: any) => d.run("insert into part values (?, ?, 'ses_1', ?, ?, ?)", [id, m, t, t, L(data)]);
  msg("m1", 1000, { role: "user", agent: "build", model: { providerID: "mock", modelID: "m1" } });
  part("p1", "m1", 1000, { type: "text", text: "The following tool was executed by the user", synthetic: true });
  msg("m2", 1001, { parentID: "m1", role: "assistant", mode: "build", agent: "build", modelID: "m1", providerID: "mock" });
  part("p2", "m2", 1001, { type: "tool", tool: "bash", state: { status: "completed", time: { start: 1001, end: 1500 }, input: { command: "echo hallo-welt && ls" }, title: "", metadata: { output: "hallo-welt\n" }, output: "hallo-welt\n" } });
  msg("m3", 2000, { role: "user" });
  part("p3", "m3", 2000, { type: "text", text: "Sag hallo" });
  msg("m4", 2001, { parentID: "m3", role: "assistant", agent: "build", modelID: "m1", providerID: "mock" });
  part("p4", "m4", 2001, { type: "tool", tool: "bash", state: { status: "completed", input: { command: "ls" } } });
  part("p5", "m4", 2002, { type: "text", text: "Hallo." });
  msg("m5", 3000, { role: "user" });
  part("p6", "m5", 3000, { type: "text", text: "The following tool was executed by the user", synthetic: true });
  msg("m6", 3001, { parentID: "m5", role: "assistant", agent: "build", modelID: "m1", providerID: "mock" });
  part("p7", "m6", 3001, { type: "tool", tool: "bash", state: { status: "running", time: { start: 3001 }, input: { command: "sleep 9" } } });
  d.close();
  const i = readOpencode("ses_1", "", p)!;
  expect(i.feed).toEqual([
    { t: "bash", cmd: "echo hallo-welt && ls", at: 1001, out: "hallo-welt" },
    { t: "user", v: "Sag hallo", at: 2000 },
    { t: "tool", k: "Bash", a: "ls", s: "ok" },
    { t: "text", v: "Hallo.", at: 2001 },
    { t: "bash", cmd: "sleep 9", at: 3001 },
  ]);
  expect([i.mode, i.model, i.effort]).toEqual(["plan", "mock/m1", "high"]);
});

test("Codex: !-Befehl aus der Nutzernachricht und als Befehls-Eintrag, zusammengelegt; Fehler als Fehlerausgabe", () => {
  const rec = "<user_shell_command>\n<command>\nls -la\n</command>\n<result>\nExit code: 0\nDuration: 0.0123 seconds\nOutput:\na.txt\nb.txt\n</result>\n</user_shell_command>";
  expect(codexShell(rec, 5)).toEqual({ t: "bash", cmd: "ls -la", at: 5, out: "a.txt\nb.txt" });
  expect(codexShell("<user_shell_command>\n<command>\nfalse\n</command>\n<result>\nExit code: 1\nDuration: 0 seconds\nOutput:\n</result>\n</user_shell_command>", 0))
    .toEqual({ t: "bash", cmd: "false", at: 0, out: "", err: "Exit code: 1" });
  expect(codexShell("ls bitte", 0)).toBeNull();
  const ts = "2026-12-03T10:00:00.000Z", at = Date.parse(ts);
  const ev = (item: any) => L({ timestamp: ts, type: "event_msg", payload: { type: "item_completed", item } });
  // Neuere Codex-Versionen: Befehls-Eintrag mit Quelle userShell und die Nutzernachricht mit dem Ergebnis
  const neu = parseCodex([
    ev({ type: "CommandExecution", source: "userShell", command: "ls -la", aggregated_output: "a.txt\n", exit_code: 0 }),
    ev({ type: "UserMessage", content: [{ type: "text", text: rec }] }),
    ev({ type: "CommandExecution", command: "git status", exit_code: 0 }),
  ].join("\n"));
  expect(neu.feed).toEqual([{ t: "bash", cmd: "ls -la", at, out: "a.txt" }, { t: "tool", k: "Bash", a: "git status", s: "ok" }]);
  // Ältere Versionen: nur die Nutzernachricht in response_item
  const alt = parseCodex(L({ timestamp: ts, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: rec }] } }));
  expect(alt.feed).toEqual([{ t: "bash", cmd: "ls -la", at, out: "a.txt\nb.txt" }]);
});

// ---------- Steuerung im Terminal (Tab, Strg+T, /rename) mit nachgebautem opencode ----------
const base = await scr("oc-session-build.txt");
const FOOT = "┃  Build · Mock Eins Mock";
function ocSim(o: { variants?: string[]; modes?: string[]; stuck?: boolean } = {}) {
  const variants = [null, ...(o.variants ?? ["low", "high"])], modes = o.modes ?? ["Build", "Plan"];
  const st = { v: 0, m: 0, alive: true, input: "", dialog: false, title: "Mock Titel", menu: false };
  const calls: { m: string; p: any }[] = [];
  const screen = () => {
    const foot = "┃  " + modes[st.m] + " · Mock Eins Mock" + (variants[st.v] ? " · " + variants[st.v] : "");
    let s = base.replace(FOOT, foot);
    if (st.menu) s = "  ┃ /rename       Rename session      ┃\n" + s;
    if (st.dialog) s = "  ┃          Rename Session        esc\n  ┃          " + st.input + "\n" + s;
    return s;
  };
  const fn = async (m: string, p: any) => {
    calls.push({ m, p });
    if (m === "pane.read") return { read: { text: screen() } };
    if (m === "pane.get") return { pane: { agent: st.alive ? "opencode" : null } };
    if (m === "pane.send_input") {
      if (String(p.text).includes("/exit")) st.alive = false;
      if (st.dialog) st.input += p.text; else { st.input += p.text; st.menu = st.input === "/rename"; }
      return {};
    }
    if (m === "pane.send_keys") {
      for (const k of p.keys) {
        if (o.stuck) continue;
        if (k === "tab") st.m = (st.m + 1) % modes.length;
        if (k === "ctrl+t") st.v = (st.v + 1) % variants.length;
        if (k === "ctrl+u") st.input = "";
        if (k === "backspace") st.input = st.input.slice(0, -1);
        if (k === "enter" && st.menu) { st.menu = false; st.dialog = true; st.input = st.title; }
        else if (k === "enter" && st.dialog) { st.title = st.input; st.dialog = false; st.input = ""; }
      }
      return {};
    }
    if (m === "agent.start") { st.alive = true; return {}; }
    if (m === "tab.create") return { tab: { tab_id: "w1:t9" } };
    if (m === "pane.list") return { panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] };
    return {};
  };
  return { st, calls, fn, keys: () => calls.filter(c => c.m === "pane.send_keys").flatMap(c => c.p.keys) };
}
const ocSnap = (status = "idle", sessionId: string | null = "ses_1"): Snapshot => ({ ok: true, spaces: [{ id: "w1", label: "x", number: 1 }], shells: [],
  agents: [{ id: "w1:p1", ws: "w1", tab: "w1:t1", project: "x", cwd: "/w/x", title: "OC | Mock Titel", status: status as any, sessionId, since: 0, kind: "opencode" }] });
const ocCat = () => [{ engine: "opencode" as const, name: "opencode", model: "mock/m1", hint: "", modes: [{ id: "build", name: "Build" }, { id: "plan", name: "Plan" }],
  models: [{ id: "mock/m1", name: "Mock Eins", desc: "Mock", efforts: ["default", "low", "high"], effort: "default" }, { id: "mock/m2", name: "Mock Zwei", desc: "Mock", efforts: [], effort: null }] }];
const mk = (sim: ReturnType<typeof ocSim>, snap = ocSnap()) => { const a = new Actions(sim.fn as any, () => snap, 0, () => 1); a.catalogs = ocCat; return a; };

test("opencode Modus: Tab bis die Eingabezeile passt, ohne Neustart; Unbekanntes 400", async () => {
  const s = ocSim();
  await mk(s).setConfig("w1:p1", { mode: "plan" } as any);
  expect(s.keys()).toEqual(["tab"]);
  expect(s.calls.some(c => c.m === "agent.start")).toBe(false);
  await mk(s).setConfig("w1:p1", { mode: "plan" } as any);
  expect(s.keys()).toEqual(["tab"]);
  expect((await mk(s).setConfig("w1:p1", { mode: "auto" } as any).catch(e => e)).status).toBe(400);
  expect((await mk(ocSim(), ocSnap("working")).setConfig("w1:p1", { mode: "plan" } as any).catch(e => e)).status).toBe(409);
  // Reagiert opencode nicht (arbeitet noch), meldet die App das, statt endlos zu drücken
  expect((await mk(ocSim({ stuck: true })).setConfig("w1:p1", { mode: "plan" } as any).catch(e => e)).status).toBe(409);
});

test("opencode Effort: gleiches Modell schaltet nur die Variante mit Strg+T, kein Neustart", async () => {
  const s = ocSim();
  await mk(s).setConfig("w1:p1", { model: "mock/m1", effort: "high" });
  expect(s.keys()).toEqual(["ctrl+t", "ctrl+t"]);
  expect(s.st.v).toBe(2);
  await mk(s).setConfig("w1:p1", { model: "mock/m1", effort: "default" });
  expect(s.st.v).toBe(0);
  expect(s.calls.some(c => c.m === "agent.start")).toBe(false);
  expect((await mk(s).setConfig("w1:p1", { model: "mock/m1", effort: "max" }).catch(e => e)).status).toBe(400);
});

test("opencode anderes Modell: Sitzung mit -m und dem bisherigen Modus fortgesetzt, dann die Variante", async () => {
  const s = ocSim();
  s.st.m = 1;
  await mk(s).setConfig("w1:p1", { model: "mock/m2" });
  expect(s.calls.find(c => c.m === "agent.start")!.p).toMatchObject({ kind: "opencode", args: ["--session", "ses_1", "-m", "mock/m2", "--agent", "plan"] });
  expect(s.keys().includes("ctrl+t")).toBe(false);
  expect((await mk(ocSim(), ocSnap("idle", null)).setConfig("w1:p1", { model: "mock/m2" }).catch(e => e)).status).toBe(409);
});

test("opencode in einer Shell starten: Effort danach per Strg+T", async () => {
  const s = ocSim();
  await mk(s).agentHere("w1:p1", "opencode", { effort: "low" });
  expect(s.keys()).toEqual(["ctrl+t"]);
});

test("opencode Start: Modus als --agent, Effort danach per Strg+T; unbekannter Modus 400", async () => {
  const s = ocSim();
  const a = mk(s);
  await a.startAgent({ ws: "w1", cwd: "/w/x", agent: "opencode", model: "mock/m1", effort: "low", mode: "plan" });
  expect(s.calls.find(c => c.m === "agent.start")!.p).toMatchObject({ kind: "opencode", args: ["-m", "mock/m1", "--agent", "plan"] });
  expect(s.keys()).toEqual(["ctrl+t"]);
  expect((await a.startAgent({ ws: "w1", cwd: "/w/x", agent: "opencode", mode: "--auto" }).catch(e => e)).status).toBe(400);
  // Fortsetzen behält den Modus aus dem Verlauf, ein veralteter fällt still weg
  const r = ocSim();
  await mk(r).resume({ cwd: "/w/x", sessionId: "ses_9", kind: "opencode", pane: "w1:p3", ws: "w1" }, { model: "mock/m1", mode: "plan" });
  await mk(r).resume({ cwd: "/w/x", sessionId: "ses_9", kind: "opencode", pane: "w1:p3", ws: "w1" }, { mode: "weg" });
  expect(r.calls.filter(c => c.m === "agent.start").map(c => c.p.args)).toEqual([["--session", "ses_9", "-m", "mock/m1", "--agent", "plan"], ["--session", "ses_9"]]);
});

test("opencode umbenennen: /rename, Dialog leeren, Namen tippen, Enter; ohne Menü nichts abschicken", async () => {
  const s = ocSim();
  await mk(s).rename("w1:p1", "Neuer\nName");
  expect(s.st.title).toBe("Neuer Name");
  expect(s.calls.filter(c => c.m === "pane.send_input").map(c => c.p.text)).toEqual(["/rename", "Neuer Name"]);
  expect(s.keys()).toEqual(["enter", "ctrl+u", "enter"]);
  // Text im Eingabefeld: kein Befehlsmenü, also "/rename" wieder löschen statt es als Nachricht zu senden
  const t = ocSim();
  t.st.input = "Entwurf ";
  const e: any = await mk(t).rename("w1:p1", "x").catch(e => e);
  expect(e.status).toBe(409);
  expect(t.st.input).toBe("Entwurf ");
  expect(t.keys().includes("enter")).toBe(false);
  expect((await mk(ocSim(), ocSnap("idle", null)).rename("w1:p1", "x").catch(e => e)).status).toBe(409);
});
