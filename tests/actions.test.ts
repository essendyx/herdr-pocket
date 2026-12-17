import { test, expect } from "bun:test";
import { Actions, ActionError, footerMode, codexMode, cleanName } from "../server/actions.ts";
import type { Snapshot } from "../server/model.ts";

const bash = await Bun.file(import.meta.dir + "/fixtures/screens/screen-bash.txt").text();
const idle = await Bun.file(import.meta.dir + "/fixtures/screens/screen-idle.txt").text();

function fake(screen: () => string, extra: Record<string, (p: any) => any> = {}) {
  const calls: { m: string; p: any }[] = [];
  const fn = async (m: string, p: any) => {
    calls.push({ m, p });
    if (extra[m]) return extra[m](p);
    if (m === "agent.read" || m === "pane.read") return { read: { text: screen() } };
    return {};
  };
  return { calls, fn };
}
const snap = (status: string): Snapshot => ({
  ok: true, spaces: [], shells: [],
  agents: [{ id: "w1:p1", ws: "w1", tab: "w1:t1", project: "x", cwd: "/home/alex/src/x", title: "t", status: status as any, sessionId: "sid-1", since: 0, kind: "claude" }],
});

test("answer mit passendem Hash sendet die Option", async () => {
  const { calls, fn } = fake(() => bash);
  const a = new Actions(fn as any, () => snap("blocked"));
  const { parseDialog } = await import("../server/prompt.ts");
  await a.answer("w1:p1", parseDialog(bash)!.hash, 2);
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["2"] } });
});

test("answer mit veraltetem Hash: 409 und nichts gesendet", async () => {
  const { calls, fn } = fake(() => bash);
  const a = new Actions(fn as any, () => snap("blocked"));
  const e: any = await a.answer("w1:p1", "0000000000000000", 1).catch(e => e);
  expect(e).toBeInstanceOf(ActionError);
  expect(e.status).toBe(409);
  expect(calls.some(c => c.m === "pane.send_keys")).toBe(false);
});

test("answer ohne Dialog: 409", async () => {
  const { fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("idle")).answer("w1:p1", "abc", 1).catch(e => e);
  expect(e.status).toBe(409);
});

test("sendKeys lehnt unbekannte Tasten ab", async () => {
  const { calls, fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("idle")).sendKeys("w1:p1", ["rm"]).catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.length).toBe(0);
});

test("setConfig bei working: 409", async () => {
  const { fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("working")).setConfig("w1:p1", { mode: "auto" }).catch(e => e);
  expect(e.status).toBe(409);
});

test("footerMode erkennt die vier Modi", () => {
  expect(footerMode("  ⏸ manual mode on · ? for shortcuts")).toBe("default");
  expect(footerMode("  ⏵⏵ accept edits on (shift+tab to cycle)")).toBe("acceptEdits");
  expect(footerMode("  ⏸ plan mode on (shift+tab to cycle)")).toBe("plan");
  expect(footerMode("  ⏵⏵ auto mode on (shift+tab to cycle)")).toBe("auto");
});

test("setConfig mode drückt shift+tab bis der Fuß passt", async () => {
  const seq = ["⏸ manual mode on", "⏵⏵ accept edits on", "⏸ plan mode on", "⏵⏵ auto mode on"];
  let i = 0;
  const { calls, fn } = fake(() => seq[i % 4], { "pane.send_keys": () => { i++; return {}; } });
  await new Actions(fn as any, () => snap("idle"), 0).setConfig("w1:p1", { mode: "plan" });
  expect(calls.filter(c => c.m === "pane.send_keys").length).toBe(2);
});

test("startAgent legt Tab an und startet claude mit Name und Argumenten", async () => {
  const { calls, fn } = fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }),
  });
  const pane = await new Actions(fn as any, () => snap("idle")).startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "sonnet", effort: "high" });
  expect(pane).toBe("w1:p9");
  const iTab = calls.findIndex(c => c.m === "tab.create");
  const start = calls.find(c => c.m === "agent.start")!;
  expect(iTab).toBeLessThan(calls.indexOf(start));
  expect(start.p.pane_id).toBe("w1:p9");
  expect(typeof start.p.name).toBe("string");
  expect(start.p.args).toEqual(["--permission-mode", "auto", "--model", "sonnet", "--effort", "high"]);
});

test("Start wird wiederholt, solange die Shell noch nicht bereit ist", async () => {
  const { HerdrError } = await import("../server/herdr.ts");
  let n = 0;
  const { calls, fn } = fake(() => idle, {
    "agent.start": () => { if (++n < 3) throw new HerdrError("invalid_request", "agent target pane w1:p1 is not an available shell"); return {}; },
  });
  await new Actions(fn as any, () => snap("idle"), 0).claudeHere("w1:p1", { mode: "auto" });
  expect(calls.filter(c => c.m === "agent.start").length).toBe(3);
});

test("startAgent mit shell legt nur den Tab an, ohne claude", async () => {
  const { calls, fn } = fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }),
  });
  const pane = await new Actions(fn as any, () => snap("idle")).startAgent({ ws: "w1", cwd: "/home/alex/src/x", shell: true } as any);
  expect(pane).toBe("w1:p9");
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
});

test("sendKeys lehnt Ziffern ab (Freigaben nur über answer)", async () => {
  const { fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("idle")).sendKeys("w1:p1", ["1"]).catch(e => e);
  expect(e.status).toBe(400);
});

test("answer mit esc bricht den Dialog nach Hash-Prüfung ab", async () => {
  const { calls, fn } = fake(() => bash);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked")).answer("w1:p1", parseDialog(bash)!.hash, "esc");
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["esc"] } });
});

test("claudeHere prüft Modus, Modell und Effort", async () => {
  const { calls, fn } = fake(() => idle);
  const e: any = await new Actions(fn as any, () => snap("idle"), 0).claudeHere("w1:p1", { mode: "bypassPermissions" as any, model: "opus", effort: "high" }).catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
});

const question = await Bun.file(import.meta.dir + "/fixtures/screens/screen-question.txt").text();

test("answerText: wählt die Freitext-Option, tippt den Text und schickt ihn ab", async () => {
  const { calls, fn } = fake(() => question);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked"), 0).answerText("w1:p1", parseDialog(question)!.hash, "lieber lila");
  const sent = calls.filter(c => c.m === "pane.send_keys" || c.m === "pane.send_input");
  expect(sent).toEqual([
    { m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["4"] } },
    { m: "pane.send_input", p: { pane_id: "w1:p1", text: "lieber lila", keys: ["enter"] } },
  ]);
});

test("answerText bei einer Freigabe ohne Freitext: 400, nichts gesendet", async () => {
  const { calls, fn } = fake(() => bash);
  const { parseDialog } = await import("../server/prompt.ts");
  const e: any = await new Actions(fn as any, () => snap("blocked"), 0).answerText("w1:p1", parseDialog(bash)!.hash, "x").catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.some(c => c.m === "pane.send_keys" || c.m === "pane.send_input")).toBe(false);
});

const tipScreen = await Bun.file(import.meta.dir + "/fixtures/screens/screen-tip.txt").text();

test("tipKey sendet die Ziffer nur, wenn der Tipp mit dieser Taste auf dem Bildschirm steht", async () => {
  const { calls, fn } = fake(() => tipScreen);
  await new Actions(fn as any, () => snap("idle"), 0).tipKey("w1:p1", "2");
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["2"] } });
  const e: any = await new Actions(fn as any, () => snap("idle"), 0).tipKey("w1:p1", "7").catch(e => e);
  expect(e.status).toBe(400);
});

test("tipKey 'Understood': kein Enter hinterher", async () => {
  const explained = await Bun.file(import.meta.dir + "/fixtures/screens/screen-tip-explained.txt").text();
  const { calls, fn } = fake(() => explained);
  await new Actions(fn as any, () => snap("idle"), 0).tipKey("w1:p1", "1");
  expect(calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys[0])).toEqual(["1"]);
});

test("tipKey ohne Tipp oder bei offener Freigabe: 409, nichts gesendet", async () => {
  for (const [scr, st] of [[idle, "idle"], [bash + "\n" + tipScreen, "blocked"]] as const) {
    const { calls, fn } = fake(() => scr);
    const e: any = await new Actions(fn as any, () => snap(st), 0).tipKey("w1:p1", "1").catch(e => e);
    expect(e.status).toBe(409);
    expect(calls.some(c => c.m === "pane.send_keys")).toBe(false);
  }
});

function startFake() {
  return fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }),
    "agent.start": () => ({}),
  });
}

test("startAgent mit Codex: herdr-Art codex, keine Claude-Optionen", async () => {
  const { calls, fn } = startFake();
  await new Actions(fn as any, () => snap("idle"), 0).startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "codex" } as any);
  const s = calls.find(c => c.m === "agent.start")!;
  expect(s.p.kind).toBe("codex");
  expect(s.p.args).toEqual([]);
});

test("startAgent mit Codex, Modell und Effort: -m und model_reasoning_effort", async () => {
  const { calls, fn } = startFake();
  await new Actions(fn as any, () => snap("idle"), 0).startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "codex", model: "gpt-6.2-sol", effort: "xhigh", mode: "auto" } as any);
  const s = calls.find(c => c.m === "agent.start")!;
  expect(s.p.kind).toBe("codex");
  expect(s.p.args).toEqual(["-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="xhigh"']);
});

test("startAgent mit Codex und unsauberem Modellnamen: 400, nichts gestartet", async () => {
  const { calls, fn } = startFake();
  const e: any = await new Actions(fn as any, () => snap("idle"), 0).startAgent({ ws: "w1", cwd: "/x", agent: "codex", model: "--dangerously-bypass" } as any).catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.length).toBe(0);
});

test("startAgent mit lokaler KI: herdr-Art opencode", async () => {
  const { calls, fn } = startFake();
  await new Actions(fn as any, () => snap("idle"), 0).startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "opencode" } as any);
  expect(calls.find(c => c.m === "agent.start")!.p.kind).toBe("opencode");
});

test("startAgent mit unbekannter Art: 400", async () => {
  const { fn } = startFake();
  const e: any = await new Actions(fn as any, () => snap("idle"), 0).startAgent({ cwd: "/x", agent: "bash" } as any).catch(e => e);
  expect(e.status).toBe(400);
});

test("sendPrompt an Codex oder opencode tippt den Text ins Eingabefeld und drückt Enter", async () => {
  const { calls, fn } = fake(() => idle);
  const s = snap("idle"); s.agents[0].kind = "opencode";
  await new Actions(fn as any, () => s, 0).sendPrompt("w1:p1", "Hallo");
  // Enter getrennt: sonst schluckt opencodes Befehlsmenü das Enter bei "/exit"
  expect(calls.slice(-2)).toEqual([{ m: "pane.send_input", p: { pane_id: "w1:p1", text: "Hallo" } }, { m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["enter"] } }]);
});

test("sendPrompt an Codex/opencode: scheitert nur Enter, tippt die Wiederholung den Text nicht doppelt", async () => {
  for (const kind of ["codex", "opencode"]) {
    let failEnter = true;
    const { calls, fn } = fake(() => idle, { "pane.send_keys": () => { if (failEnter) throw new Error("timeout"); return {}; } });
    const s = snap("idle"); s.agents[0].kind = kind as any;
    const a = new Actions(fn as any, () => s, 0);
    expect(await a.sendPrompt("w1:p1", "Hallo").catch(e => e)).toBeInstanceOf(Error);
    failEnter = false;
    await a.sendPrompt("w1:p1", "Hallo");
    const sent = calls.filter(c => c.m === "pane.send_input" || c.m === "pane.send_keys");
    expect(sent.filter(c => c.m === "pane.send_input").length).toBe(1);
    expect(sent.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["enter"] } });
    // Danach wieder normal: neuer Text wird getippt
    await a.sendPrompt("w1:p1", "Weiter");
    expect(calls.filter(c => c.m === "pane.send_input").map(c => c.p.text)).toEqual(["Hallo", "Weiter"]);
  }
});

test("sendPrompt an Codex: scheitert schon das Tippen, tippt die Wiederholung neu", async () => {
  let failInput = true;
  const { calls, fn } = fake(() => idle, { "pane.send_input": () => { if (failInput) throw new Error("timeout"); return {}; } });
  const s = snap("idle"); s.agents[0].kind = "codex";
  const a = new Actions(fn as any, () => s, 0);
  expect(await a.sendPrompt("w1:p1", "Hallo").catch(e => e)).toBeInstanceOf(Error);
  failInput = false;
  await a.sendPrompt("w1:p1", "Hallo");
  expect(calls.filter(c => c.m === "pane.send_input").length).toBe(2);
  expect(calls.filter(c => c.m === "pane.send_keys").length).toBe(1);
});

test("sendPrompt an Claude bleibt bei agent.prompt", async () => {
  const { calls, fn } = fake(() => idle);
  const s = snap("idle"); s.agents[0].kind = "claude";
  await new Actions(fn as any, () => s, 0).sendPrompt("w1:p1", "Hallo");
  expect(calls.at(-1)).toEqual({ m: "agent.prompt", p: { target: "w1:p1", text: "Hallo" } });
});

test("endAgent bei opencode schickt /exit über das Eingabefeld", async () => {
  const { calls, fn } = fake(() => idle, { "pane.get": () => ({ pane: { agent: null } }), "pane.close": () => ({}) });
  const s = snap("idle"); s.agents[0].kind = "opencode";
  await new Actions(fn as any, () => s, 0).endAgent("w1:p1", false);
  expect(calls.find(c => c.m === "pane.send_input")!.p).toEqual({ pane_id: "w1:p1", text: "/exit" });
  expect(calls.some(c => c.m === "agent.prompt")).toBe(false);
});

test("Ordner-Vertrauen beantworten: mit Pfeiltasten zur Option, dann Enter", async () => {
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust.txt").text();
  const { parseDialog } = await import("../server/prompt.ts");
  const { calls, fn } = fake(() => trust);
  await new Actions(fn as any, () => snap("blocked")).answer("w1:p1", parseDialog(trust)!.hash, 2);
  expect(calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys)).toEqual([["down", "enter"]]);
});

test("Ordner-Vertrauen automatisch: wählt 'Yes, I trust this folder', andere Dialoge bleiben unberührt", async () => {
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust.txt").text();
  const t = fake(() => trust);
  expect(await new Actions(t.fn as any, () => snap("blocked")).autoTrust("w1:p1")).toBe(true);
  expect(t.calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys)).toEqual([["down", "enter"]]);
  const perm = await Bun.file(import.meta.dir + "/fixtures/screens/screen-bash.txt").text();
  const p = fake(() => perm);
  expect(await new Actions(p.fn as any, () => snap("blocked")).autoTrust("w1:p1")).toBe(false);
  expect(p.calls.filter(c => c.m === "pane.send_keys").length).toBe(0);
});

test("MCP-Anmeldung: eingefügte Adresse wird getippt und abgeschickt, auch wenn der Agent 'arbeitet'", async () => {
  const auth = await Bun.file(import.meta.dir + "/fixtures/screens/screen-mcp-auth.txt").text();
  const { calls, fn } = fake(() => auth);
  await new Actions(fn as any, () => snap("working")).authPaste("w1:p1", " http://localhost:53561/callback?code=1&state=2 \n");
  expect(calls.filter(c => c.m === "pane.send_input").map(c => c.p)).toEqual([{ pane_id: "w1:p1", text: "http://localhost:53561/callback?code=1&state=2", keys: ["enter"] }]);
});

test("MCP-Anmeldung: ohne Anmeldebildschirm wird nichts getippt", async () => {
  const { calls, fn } = fake(() => idle);
  await expect(new Actions(fn as any, () => snap("working")).authPaste("w1:p1", "http://x")).rejects.toBeInstanceOf(ActionError);
  expect(calls.some(c => c.m === "pane.send_input")).toBe(false);
});

const usage = await Bun.file(import.meta.dir + "/fixtures/screens/screen-usage.txt").text();
const mcpAuth = await Bun.file(import.meta.dir + "/fixtures/screens/screen-mcp-auth.txt").text();

test("sendPrompt: offenes Menü, Anmeldung oder Frage im Terminal blockt, nichts wird getippt", async () => {
  for (const [screen, text] of [[usage, "Menü"], [mcpAuth, "Anmeldung"], [bash, "Frage"]] as const) {
    const { calls, fn } = fake(() => screen);
    const s = snap("idle"); s.agents[0].kind = "claude";
    const e: any = await new Actions(fn as any, () => s, 0).sendPrompt("w1:p1", "Hallo").catch(e => e);
    expect(e).toBeInstanceOf(ActionError);
    expect(e.status).toBe(409);
    expect(e.message).toContain(text);
    expect(calls.some(c => c.m === "agent.prompt" || c.m === "pane.send_input")).toBe(false);
  }
});

test("startAgent: Startauftrag landet in der Warteschlange, wenn das Terminal blockt (z. B. Ordner-Vertrauen)", async () => {
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust.txt").text();
  const { fn } = fake(() => trust, { "tab.create": () => ({ tab: { tab_id: "w1:t9" } }), "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }) });
  const sn = snap("blocked"); sn.agents[0].id = "w1:p9"; sn.agents[0].kind = "claude";
  const a = new Actions(fn as any, () => sn, 0);
  const pending: [string, string][] = [];
  a.onPending = (p, t) => pending.push([p, t]);
  const pane = await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "opus", effort: "high", prompt: "Los geht's" } as any);
  expect(pane).toBe("w1:p9");
  expect(pending).toEqual([["w1:p9", "Los geht's"]]);
});

const multi = await Bun.file(import.meta.dir + "/fixtures/screens/screen-question-multiselect.txt").text();

test("Mehrfachauswahl absenden: Cursor nach unten bis Submit, dann Enter", async () => {
  const { calls, fn } = fake(() => multi);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked"), 0).answer("w1:p1", parseDialog(multi)!.hash, "submit");
  expect(calls.filter(c => c.m === "pane.send_keys").at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["down", "down", "down", "down", "down", "enter"] } });
});

test("Absenden bei Einfachauswahl: 400, nichts gesendet", async () => {
  const { calls, fn } = fake(() => question);
  const { parseDialog } = await import("../server/prompt.ts");
  const e: any = await new Actions(fn as any, () => snap("blocked"), 0).answer("w1:p1", parseDialog(question)!.hash, "submit").catch(e => e);
  expect(e.status).toBe(400);
  expect(calls.some(c => c.m === "pane.send_keys")).toBe(false);
});

test("answerText bei Mehrfachauswahl: Cursor zur Freitext-Zeile, Text tippen, kein Enter", async () => {
  const { calls, fn } = fake(() => multi);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked"), 0).answerText("w1:p1", parseDialog(multi)!.hash, "Lila");
  const sent = calls.filter(c => c.m === "pane.send_keys" || c.m === "pane.send_input");
  expect(sent).toEqual([
    { m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["down", "down", "down", "down"] } },
    { m: "pane.send_input", p: { pane_id: "w1:p1", text: "Lila", keys: [] } },
  ]);
});

test("Hochgescrollte Frage: erst Strg+Ende schicken, sonst verschluckt Claude die erste Taste", async () => {
  const behind = await Bun.file(import.meta.dir + "/fixtures/screens/screen-question-multiselect-behind.txt").text();
  const { calls, fn } = fake(() => behind);
  const { parseDialog } = await import("../server/prompt.ts");
  await new Actions(fn as any, () => snap("blocked"), 0).answer("w1:p1", parseDialog(behind)!.hash, 2);
  const sent = calls.filter(c => c.m === "pane.send_keys" || c.m === "pane.send_input");
  expect(sent).toEqual([
    { m: "pane.send_input", p: { pane_id: "w1:p1", text: "\x1b[1;5F", keys: [] } },
    { m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["2"] } },
  ]);
});

test("sendPrompt merkt sich den Text (für eine von einem Hook verworfene Nachricht)", async () => {
  const { fn } = fake(() => idle);
  const a = new Actions(fn as any, () => snap("idle"));
  await a.sendPrompt("w1:p1", "Hallo Welt");
  expect(a.lastSent.get("w1:p1")?.text).toBe("Hallo Welt");
  expect(Math.abs(Date.now() - a.lastSent.get("w1:p1")!.at)).toBeLessThan(2000);
});

test("resume: neuer Tab im alten Space, Modell, Effort und Modus wie vorher", async () => {
  const { calls, fn } = fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }),
  });
  const s = { ...snap("idle"), spaces: [{ id: "w1", label: "Main", number: 1 }] };
  const pane = await new Actions(fn as any, () => s, 0).resume({ cwd: "/x", sessionId: "sid-9", pane: null, ws: "w1" }, { model: "claude-opus-5-5", effort: "high", mode: "auto" });
  expect(pane).toBe("w1:p9");
  expect(calls.find(c => c.m === "tab.create")!.p).toEqual({ cwd: "/x", workspace_id: "w1", focus: false });
  expect(calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--resume", "sid-9", "--permission-mode", "auto", "--model", "opus", "--effort", "high"]);
});

test("resume: alter Space ist weg, dann neuer Space mit dem Projektnamen; Unbekanntes bleibt weg", async () => {
  const { calls, fn } = fake(() => idle, {
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w7:t1" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w7:p1", tab_id: "w7:t1" }] }),
  });
  const pane = await new Actions(fn as any, () => snap("idle"), 0).resume({ cwd: "/home/alex/src/x", sessionId: "sid-9", pane: null, ws: "wGone" }, { model: "irgendwas", effort: "sehr", mode: null });
  expect(pane).toBe("w7:p1");
  expect(calls.find(c => c.m === "workspace.create")!.p).toEqual({ cwd: "/home/alex/src/x", label: "x", focus: false });
  expect(calls.some(c => c.m === "tab.create")).toBe(false);
  expect(calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--resume", "sid-9"]);
});

test("resume: Space weg, aber gleichnamiger da, dann dorthin; sonst neuer Space mit altem Namen", async () => {
  const mk = () => fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w2:t9" } }),
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w2:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w2:p9", tab_id: "w2:t9" }] }),
  });
  const a = mk();
  const s = { ...snap("idle"), spaces: [{ id: "w2", label: "Kunden", number: 1 }] };
  await new Actions(a.fn as any, () => s, 0).resume({ cwd: "/x", sessionId: "sid", pane: null, ws: "wGone", wsLabel: "Kunden" });
  expect(a.calls.find(c => c.m === "tab.create")!.p.workspace_id).toBe("w2");
  const b = mk();
  await new Actions(b.fn as any, () => snap("idle"), 0).resume({ cwd: "/x", sessionId: "sid", pane: null, ws: "wGone", wsLabel: "Kunden" });
  expect(b.calls.find(c => c.m === "workspace.create")!.p.label).toBe("Kunden");
});

test("resume: alte Space-ID gibt es, aber mit anderem Namen, dann nicht dorthin", async () => {
  const { calls, fn } = fake(() => idle, {
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w7:t1" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w7:p1", tab_id: "w7:t1" }] }),
  });
  const s = { ...snap("idle"), spaces: [{ id: "w2", label: "Fremd", number: 1 }] };
  await new Actions(fn as any, () => s, 0).resume({ cwd: "/x", sessionId: "sid", pane: null, ws: "w2", wsLabel: "Kunden" });
  expect(calls.some(c => c.m === "tab.create")).toBe(false);
  expect(calls.find(c => c.m === "workspace.create")!.p.label).toBe("Kunden");
});

test("restartAgent: ruhiger Agent geht per /exit und startet mit --resume und den alten Einstellungen", async () => {
  let alive = true;
  const { calls, fn } = fake(() => idle, {
    "pane.get": () => ({ pane: { agent: alive ? "claude" : null } }),
    "agent.prompt": (p: any) => { if (p.text === "/exit") alive = false; return {}; },
    "pane.send_keys": () => ({}),
  });
  const kills: string[] = [];
  const a = new Actions(fn as any, () => snap("idle"), 0, (_p, sig) => { kills.push(sig); return 1; });
  await a.restartAgent("w1:p1", { model: "claude-opus-5-5", effort: "high", mode: "plan" });
  const start = calls.find(c => c.m === "agent.start")!;
  expect(start.p.pane_id).toBe("w1:p1");
  expect(start.p.args.slice(0, 2)).toEqual(["--resume", "sid-1"]);
  expect(start.p.args).toContain("opus");
  expect(start.p.args).toContain("high");
  expect(kills).toEqual([]);
});

test("restartAgent: arbeitender Agent bekommt Strg+C, hängt er weiter, SIGTERM und SIGKILL", async () => {
  let alive = true;
  const { calls, fn } = fake(() => idle, { "pane.get": () => ({ pane: { agent: alive ? "claude" : null } }) });
  const kills: string[] = [];
  const a = new Actions(fn as any, () => snap("working"), 0, (_p, sig) => { kills.push(sig); if (sig === "SIGKILL") alive = false; return 1; });
  await a.restartAgent("w1:p1", {}, true);
  expect(calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys[0])).toEqual(["ctrl+c", "ctrl+c"]);
  expect(calls.some(c => c.m === "agent.prompt")).toBe(false);
  expect(kills).toEqual(["SIGTERM", "SIGKILL"]);
  expect(calls.find(c => c.m === "agent.start")!.p.args).not.toContain("--resume");
});

test("restartAgent: lässt sich Claude gar nicht beenden, gibt es einen Fehler und keinen Start", async () => {
  const { calls, fn } = fake(() => idle, { "pane.get": () => ({ pane: { agent: "claude" } }) });
  const e: any = await new Actions(fn as any, () => snap("working"), 0, () => 1).restartAgent("w1:p1").catch(e => e);
  expect(e).toBeInstanceOf(ActionError);
  expect(e.status).toBe(504);
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
});

// Codex: Modell und Effort im laufenden Agent wechseln heißt beenden und "codex resume <sitzung> -m … -c …"
const codexSnap = (status: string): Snapshot => ({ ...snap(status), agents: snap(status).agents.map(a => ({ ...a, kind: "codex" })) });
function codexExitFake() {
  let alive = true;
  return fake(() => idle, {
    "pane.get": () => ({ pane: { agent: alive ? "codex" : null } }),
    "agent.prompt": (p: any) => { if (p.text === "/exit") alive = false; return {}; },
    "pane.send_input": (p: any) => { if (String(p.text).includes("/exit")) alive = false; return {}; },
    "pane.send_keys": () => ({}),
  });
}

test("setConfig bei Codex: beendet und setzt die Sitzung mit neuem Modell und Effort fort", async () => {
  const { calls, fn } = codexExitFake();
  await new Actions(fn as any, () => codexSnap("idle"), 0).setConfig("w1:p1", { model: "gpt-6.2-sol", effort: "high" });
  const start = calls.find(c => c.m === "agent.start")!;
  expect(start.p.kind).toBe("codex");
  expect(start.p.args).toEqual(["resume", "sid-1", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="high"']);
});

test("setConfig bei Codex: unbekannter Modus und unsauberes Modell gehen nicht", async () => {
  const { calls, fn } = codexExitFake();
  const a = new Actions(fn as any, () => codexSnap("idle"), 0);
  expect((await a.setConfig("w1:p1", { mode: "acceptEdits" }).catch(e => e)).status).toBe(400);
  expect((await a.setConfig("w1:p1", { model: "-c x" }).catch(e => e)).status).toBe(400);
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
});

test("restartAgent und resume bei Codex behalten Modell und Effort", async () => {
  const r = codexExitFake();
  await new Actions(r.fn as any, () => codexSnap("idle"), 0, () => 1).restartAgent("w1:p1", { model: "gpt-6-luna", effort: "low" });
  expect(r.calls.find(c => c.m === "agent.start")!.p.args).toEqual(["resume", "sid-1", "-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"']);
  const w = startFake();
  await new Actions(w.fn as any, () => snap("idle"), 0).resume({ cwd: "/x", sessionId: "sid-9", kind: "codex", pane: "w1:p3", ws: "w1" }, { model: "gpt-6-luna", effort: "medium" });
  expect(w.calls.find(c => c.m === "agent.start")!.p.args).toEqual(["resume", "sid-9", "-m", "gpt-6-luna", "-c", 'model_reasoning_effort="medium"']);
});

test("agentHere: Codex und opencode in der Shell, mit herdr-Art und passenden Argumenten", async () => {
  const { calls, fn } = startFake();
  const a = new Actions(fn as any, () => snap("idle"), 0);
  a.catalogs = () => [{ engine: "opencode", name: "opencode", model: "litellm/qwen", hint: "", models: [{ id: "litellm/qwen", name: "qwen", desc: "", efforts: [], effort: null }] }];
  await a.agentHere("w1:p5", "codex", { model: "gpt-6-luna", effort: "medium" });
  await a.agentHere("w1:p5", "opencode", {});
  const st = calls.filter(c => c.m === "agent.start");
  expect(st.map(c => c.p.kind)).toEqual(["codex", "opencode"]);
  expect(st[0].p.args).toEqual(["-m", "gpt-6-luna", "-c", 'model_reasoning_effort="medium"']);
  expect(st[1].p.args).toEqual(["-m", "litellm/qwen"]);
  // Claudes Modell bei opencode: klarer Fehler statt stillem Start mit falschem Modell
  expect((await a.agentHere("w1:p5", "opencode", { model: "opus" }).catch(e => e)).status).toBe(400);
  expect((await a.agentHere("w1:p5", "bash", {}).catch(e => e)).status).toBe(400);
  expect((await a.agentHere("w1:p5", "codex", { model: "-x" }).catch(e => e)).status).toBe(400);
});

// opencode wie Codex: Modell aus dem Katalog, Wechsel setzt die Sitzung fort, Fortsetzen behält das Modell
const ocSnap = (status: string): Snapshot => ({ ...snap(status), agents: snap(status).agents.map(a => ({ ...a, kind: "opencode" })) });
const ocCat = () => [{ engine: "opencode" as const, name: "opencode", model: "litellm/qwen", hint: "", models: [
  { id: "litellm/qwen", name: "qwen", desc: "", efforts: [], effort: null }, { id: "ollama/llama", name: "llama", desc: "", efforts: [], effort: null }] }];
function ocExitFake() {
  let alive = true;
  return fake(() => idle, {
    "pane.get": () => ({ pane: { agent: alive ? "opencode" : null } }),
    "agent.prompt": (p: any) => { if (p.text === "/exit") alive = false; return {}; },
    "pane.send_input": (p: any) => { if (String(p.text).includes("/exit")) alive = false; return {}; },
    "pane.send_keys": () => ({}),
  });
}

test("setConfig bei opencode: Modell aus dem Katalog, Sitzung mit --session und -m fortgesetzt; Unbekanntes 400", async () => {
  const { calls, fn } = ocExitFake();
  const a = new Actions(fn as any, () => ocSnap("idle"), 0);
  a.catalogs = ocCat;
  expect((await a.setConfig("w1:p1", { model: "opus" }).catch(e => e)).status).toBe(400);
  expect((await a.setConfig("w1:p1", { mode: "auto" }).catch(e => e)).status).toBe(400);
  await a.setConfig("w1:p1", { model: "ollama/llama" });
  expect(calls.find(c => c.m === "agent.start")!.p).toMatchObject({ kind: "opencode", args: ["--session", "sid-1", "-m", "ollama/llama"] });
});

test("startAgent: jede Engine bekommt ihre Argumente aus dem Katalog, Claudes Modell bei Codex ist ein Fehler", async () => {
  const w = startFake();
  const a = new Actions(w.fn as any, () => snap("idle"), 0);
  a.catalogs = () => [...ocCat(), { engine: "codex", name: "Codex", model: "gpt-6-luna", hint: "", models: [{ id: "gpt-6-luna", name: "Luna", desc: "", efforts: ["low", "medium"], effort: "medium" }] }];
  await a.startAgent({ ws: "w1", cwd: "/x", agent: "opencode" } as any);
  await a.startAgent({ ws: "w1", cwd: "/x", agent: "codex", effort: "low" } as any);
  const st = w.calls.filter(c => c.m === "agent.start").map(c => c.p.args);
  expect(st).toEqual([["-m", "litellm/qwen"], ["-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"']]);
  expect((await a.startAgent({ ws: "w1", cwd: "/x", agent: "codex", model: "opus" } as any).catch(e => e)).status).toBe(400);
  expect((await a.startAgent({ ws: "w1", cwd: "/x", agent: "codex", effort: "max" } as any).catch(e => e)).status).toBe(400);
});

test("resume und restart bei opencode: gültiges Modell bleibt, veraltetes fällt weg statt zu scheitern", async () => {
  const w = startFake();
  const a = new Actions(w.fn as any, () => snap("idle"), 0);
  a.catalogs = ocCat;
  await a.resume({ cwd: "/x", sessionId: "sid-9", kind: "opencode", pane: "w1:p3", ws: "w1" }, { model: "ollama/llama" });
  await a.resume({ cwd: "/x", sessionId: "sid-9", kind: "opencode", pane: "w1:p3", ws: "w1" }, { model: "gibts/nicht" });
  expect(w.calls.filter(c => c.m === "agent.start").map(c => c.p.args)).toEqual([["--session", "sid-9", "-m", "ollama/llama"], ["--session", "sid-9"]]);
  const r = ocExitFake();
  const b = new Actions(r.fn as any, () => ocSnap("idle"), 0, () => 1);
  b.catalogs = ocCat;
  await b.restartAgent("w1:p1", { model: "litellm/qwen" });
  expect(r.calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--session", "sid-1", "-m", "litellm/qwen"]);
});

test("restartAgent: hängender Codex wird hart beendet (Prozesse nach Art gesucht)", async () => {
  let alive = true;
  const { fn } = fake(() => idle, { "pane.get": () => ({ pane: { agent: alive ? "codex" : null } }) });
  const kills: string[] = [];
  const a = new Actions(fn as any, () => codexSnap("working"), 0, (_p, sig, kind) => { kills.push(sig + ":" + kind); alive = false; return 1; });
  await a.restartAgent("w1:p1", {}, true);
  expect(kills).toEqual(["SIGTERM:codex"]);
});

test("sendPrompt an Codex: zwei gleichzeitige Nachrichten vermischen sich nicht", async () => {
  const { calls, fn } = fake(() => idle, { "pane.send_input": async () => { await Bun.sleep(20); return {}; } });
  const a = new Actions(fn as any, () => codexSnap("idle"), 0);
  await Promise.all([a.sendPrompt("w1:p1", "A"), a.sendPrompt("w1:p1", "B")]);
  expect(calls.filter(c => c.m === "pane.send_input" || c.m === "pane.send_keys").map(c => c.p.text ?? c.p.keys[0])).toEqual(["A", "enter", "B", "enter"]);
});

test("startAgent ohne Space, wenn es in herdr keinen gibt: legt einen mit dem Projektnamen an statt zu scheitern", async () => {
  const { calls, fn } = fake(() => idle, {
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w7:t1" } }),
    "tab.create": () => { throw new Error("herdr: no active workspace"); },
    "pane.list": () => ({ panes: [{ pane_id: "w7:p1", tab_id: "w7:t1" }] }),
  });
  const pane = await new Actions(fn as any, () => snap("idle")).startAgent({ cwd: "/home/alex/src/x", shell: true } as any);
  expect(pane).toBe("w7:p1");
  expect(calls.find(c => c.m === "workspace.create")!.p).toMatchObject({ cwd: "/home/alex/src/x", label: "x" });
  expect(calls.some(c => c.m === "tab.create")).toBe(false);
});

// Die App kennt nur Projekte und Agents. Spaces legt sie im Hintergrund an: einer je Projekt, mit dem Projektnamen.
test("startAgent ohne Space: in den Space mit dem Projektnamen, sonst neuer mit diesem Namen", async () => {
  const mk = () => fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w2:t9" } }),
    "workspace.create": () => ({ workspace: { workspace_id: "w7" }, tab: { tab_id: "w2:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w2:p9", tab_id: "w2:t9" }] }),
  });
  const cfg = { cwd: "/home/alex/src/shop", mode: "default" as any, model: "opus", effort: "high" };
  const a = mk();
  const s = { ...snap("idle"), spaces: [{ id: "w1", label: "Main", number: 1 }, { id: "w2", label: "shop", number: 2 }] };
  await new Actions(a.fn as any, () => s, 0).startAgent(cfg);
  expect(a.calls.find(c => c.m === "tab.create")!.p).toEqual({ cwd: "/home/alex/src/shop", workspace_id: "w2", focus: false });
  expect(a.calls.some(c => c.m === "workspace.create")).toBe(false);
  const b = mk();
  await new Actions(b.fn as any, () => ({ ...s, spaces: [{ id: "w1", label: "Main", number: 1 }] }), 0).startAgent(cfg);
  expect(b.calls.find(c => c.m === "workspace.create")!.p).toEqual({ cwd: "/home/alex/src/shop", label: "shop", focus: false });
  expect(b.calls.some(c => c.m === "tab.create")).toBe(false);
});

test("closeProject: schließt alle Fenster im Ordner (Agents und Shells) und danach leere Spaces", async () => {
  let open = ["w2:p1", "w2:p2", "w3:p1", "w1:p5"];
  const { calls, fn } = fake(() => idle, {
    "pane.close": (p: any) => { open = open.filter(x => x !== p.pane_id); return {}; },
    "pane.list": () => ({ panes: open.map(id => ({ pane_id: id, workspace_id: id.split(":")[0] })) }),
    "workspace.close": () => ({}),
  });
  const s: any = {
    ok: true, spaces: [{ id: "w1", label: "Main" }, { id: "w2", label: "shop" }, { id: "w3", label: "Kunden" }],
    agents: [
      { id: "w2:p1", ws: "w2", project: "shop", cwd: "/src/shop", home: "/src/shop", status: "idle", sessionId: null },
      { id: "w3:p1", ws: "w3", project: "shop", cwd: "/src/shop/build", home: "/src/shop", status: "working", sessionId: null },
      { id: "w1:p5", ws: "w1", project: "blog", cwd: "/src/blog", status: "idle", sessionId: null },
    ],
    shells: [{ id: "w2:p2", ws: "w2", cwd: "/src/shop" }],
  };
  const n = await new Actions(fn as any, () => s, 0).closeProject("/src/shop");
  expect(n).toBe(3);
  expect(calls.filter(c => c.m === "pane.close").map(c => c.p.pane_id).sort()).toEqual(["w2:p1", "w2:p2", "w3:p1"]);
  // w2 und w3 sind jetzt leer, w1 (anderes Projekt) bleibt
  expect(calls.filter(c => c.m === "workspace.close").map(c => c.p.workspace_id).sort()).toEqual(["w2", "w3"]);
});

test("Fenster schließen: ist der Space danach leer, wird er mit geschlossen", async () => {
  let open = ["w2:p1", "w1:p5"];
  const { calls, fn } = fake(() => idle, {
    "pane.close": (p: any) => { open = open.filter(x => x !== p.pane_id); return {}; },
    "pane.list": () => ({ panes: open.map(id => ({ pane_id: id, workspace_id: id.split(":")[0] })) }),
  });
  const s: any = { ok: true, spaces: [], agents: [{ id: "w2:p1", ws: "w2", cwd: "/src/shop", status: "idle" }, { id: "w1:p5", ws: "w1", cwd: "/src/blog", status: "idle" }], shells: [] };
  const a = new Actions(fn as any, () => s, 0);
  await a.closePane("w2:p1");
  expect(calls.find(c => c.m === "workspace.close")?.p).toEqual({ workspace_id: "w2" });
  calls.length = 0; open = ["w1:p5", "w1:p6"];
  await a.closePane("w1:p5");
  expect(calls.some(c => c.m === "workspace.close")).toBe(false);
});

// Vor jedem Start von Claude (neu, hier im Fenster, fortsetzen) die Ersteinrichtung vorbelegen, bei Codex nicht
test("Vor dem Start von Claude läuft die Vorbelegung, bei Codex nicht", async () => {
  const { fn } = startFake();
  const a = new Actions(fn as any, () => snap("idle"), 0);
  let n = 0;
  a.beforeClaude = () => { n++; };
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "sonnet", effort: "high" } as any);
  expect(n).toBe(1);
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "codex" } as any);
  expect(n).toBe(1);
  await a.claudeHere("w1:p1", { mode: "auto" });
  expect(n).toBe(2);
  // Fehler in der Vorbelegung verhindern den Start nicht
  a.beforeClaude = () => { throw new Error("kaputt"); };
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "sonnet", effort: "high" } as any);
});

// Klassische Oberfläche: --settings kommt vor jedem Start von Claude dazu (neu, fortsetzen), bei Codex nicht
test("Zusatzargumente für Claude stehen vorn, auch beim Fortsetzen, bei Codex nicht", async () => {
  const { fn, calls } = startFake();
  const a = new Actions(fn as any, () => snap("idle"), 0);
  a.claudeArgs = () => ["--settings", "/s/claude-tui.json"];
  const starts = () => calls.filter((c: any) => c.m === "agent.start").map((c: any) => c.p.args);
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "sonnet", effort: "high" } as any);
  await a.resume({ cwd: "/home/alex/src/x", sessionId: "abc", pane: "w1:p1", ws: "w1" });
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", agent: "codex" } as any);
  const [neu, fort, codex] = starts();
  expect(neu.slice(0, 2)).toEqual(["--settings", "/s/claude-tui.json"]);
  expect(fort).toEqual(["--settings", "/s/claude-tui.json", "--resume", "abc"]);
  expect(codex).not.toContain("--settings");
  // Fehler beim Anlegen der Datei verhindern den Start nicht
  a.claudeArgs = () => { throw new Error("kaputt"); };
  await a.claudeHere("w1:p1", { mode: "auto" });
  expect(starts().at(-1)).toEqual(["--permission-mode", "auto"]);
});

// Codex-Fußzeile, wie Codex 0.168 sie zeigt
const CX_DEFAULT = "› Ask Codex to do anything\n\n  GPT-6.2-Sol default · ~/src/x\n  ← for agents · ? for shortcuts            ⚠ 1 warning · f2 to view\n";
const CX_PLAN = "› Ask Codex to do anything\n\n  GPT-6.2-Sol medium · ~/src/x            Plan mode (shift+tab to cycle)\n  ← for agents · ? for shortcuts\n";
test("codexMode mit echten Bildschirmen von Codex 0.174 (Plan mode in der unteren Zeile, auch schmal)", async () => {
  const f = (n: string) => Bun.file(import.meta.dir + "/fixtures/screens/" + n).text();
  expect(codexMode(await f("screen-codex-default.txt"))).toBe("default");
  expect(codexMode(await f("screen-codex-plan.txt"))).toBe("plan");
  expect(codexMode(await f("screen-codex-plan-narrow.txt"))).toBe("plan");
  expect(codexMode("  ← for agents · ? for shortcuts            Plan mode (shift+tab to cycle)\n")).toBe("plan");
});

test("codexMode liest Standard und Plan aus der Fußzeile, ohne Fußzeile null", () => {
  expect(codexMode(CX_DEFAULT)).toBe("default");
  expect(codexMode(CX_PLAN)).toBe("plan");
  expect(codexMode("› /rename\n  GPT-6.2-Sol medium · ~/src/x · Name          Plan mode\n")).toBe("plan");
  // "Plan mode" weiter oben im Verlauf zählt nicht
  expect(codexMode("Ich wechsle in den Plan mode\n" + "x\n".repeat(6) + CX_DEFAULT)).toBe("default");
  expect(codexMode("  Name thread\n› Typ\n  enter submit · esc back\n")).toBe(null);
});

test("setConfig bei Codex: Modus per Shift+Tab, bis die Fußzeile passt", async () => {
  let plan = false;
  const { calls, fn } = fake(() => plan ? CX_PLAN : CX_DEFAULT, { "pane.send_keys": (p: any) => { if (p.keys[0] === "shift+tab") plan = !plan; return {}; } });
  const a = new Actions(fn as any, () => codexSnap("idle"), 0);
  await a.setConfig("w1:p1", { mode: "plan" });
  expect(plan).toBe(true);
  await a.setConfig("w1:p1", { mode: "plan" });
  expect(calls.filter(c => c.m === "pane.send_keys").length).toBe(1);
  await a.setConfig("w1:p1", { mode: "default" });
  expect(plan).toBe(false);
  expect(calls.some(c => c.m === "agent.start")).toBe(false);
  expect((await new Actions(fn as any, () => codexSnap("working"), 0).setConfig("w1:p1", { mode: "plan" }).catch(e => e)).status).toBe(409);
});

test("setConfig bei Codex: übergeht Codex Shift+Tab (arbeitet noch), genau ein Druck und klare Meldung", async () => {
  const { calls, fn } = fake(() => CX_DEFAULT);
  const e = await new Actions(fn as any, () => codexSnap("idle"), 0).setConfig("w1:p1", { mode: "plan" }).catch(e => e);
  expect(e.status).toBe(409);
  expect(e.message).toContain("Arbeitet er noch");
  expect(calls.filter(c => c.m === "pane.send_keys").length).toBe(1);
});

test("setConfig bei Codex: langsames Neuzeichnen führt nicht zum Zurückschalten", async () => {
  let plan = false, reads = 0, pending = 0;
  const { calls, fn } = fake(() => { reads++; if (pending && reads >= pending) { plan = !plan; pending = 0; } return plan ? CX_PLAN : CX_DEFAULT; },
    { "pane.send_keys": () => { pending = reads + 4; return {}; } });
  await new Actions(fn as any, () => codexSnap("idle"), 0).setConfig("w1:p1", { mode: "plan" });
  expect(plan).toBe(true);
  expect(calls.filter(c => c.m === "pane.send_keys").length).toBe(1);
});

test("setConfig bei Codex: ohne erkennbare Fußzeile keine Tasten", async () => {
  const { calls, fn } = fake(() => "  Name thread\n  enter submit · esc back\n");
  expect((await new Actions(fn as any, () => codexSnap("idle"), 0).setConfig("w1:p1", { mode: "plan" }).catch(e => e)).status).toBe(409);
  expect(calls.some(c => c.m === "pane.send_keys")).toBe(false);
});

test("rename schickt /rename mit bereinigtem Namen, nur bei Agents mit /rename und nicht beim Arbeiten", async () => {
  expect(cleanName("  Neuer\n Name\u0007 ")).toBe("Neuer Name");
  expect(cleanName("x".repeat(100)).length).toBe(80);
  const c = fake(() => idle);
  await new Actions(c.fn as any, () => codexSnap("idle"), 0).rename("w1:p1", "Mein\nThema");
  expect(c.calls.find(x => x.m === "pane.send_input")!.p.text).toBe("/rename Mein Thema");
  const k = fake(() => idle);
  await new Actions(k.fn as any, () => snap("idle"), 0).rename("w1:p1", "Claude-Name");
  expect(k.calls.find(x => x.m === "agent.prompt")!.p.text).toBe("/rename Claude-Name");
  const a = new Actions(k.fn as any, () => snap("idle"), 0);
  expect((await a.rename("w1:p1", " \n ").catch(e => e)).status).toBe(400);
  expect((await new Actions(k.fn as any, () => snap("working"), 0).rename("w1:p1", "x").catch(e => e)).status).toBe(409);
  const sh: Snapshot = { ...snap("idle"), agents: snap("idle").agents.map(x => ({ ...x, kind: "bash" })) };
  expect((await new Actions(k.fn as any, () => sh, 0).rename("w1:p1", "x").catch(e => e)).status).toBe(400);
});

test("startAgent mit Name: erst /rename, dann die erste Nachricht; bei opencode kein Name", async () => {
  const p9 = (kind: string): Snapshot => ({ ...snap("idle"), agents: [{ ...snap("idle").agents[0], id: "w1:p9", kind }] });
  const cx = startFake();
  await new Actions(cx.fn as any, () => p9("codex"), 0).startAgent({ ws: "w1", cwd: "/x", agent: "codex", name: " Login\nbauen ", prompt: "Los" } as any);
  expect(cx.calls.filter(c => c.m === "pane.send_input").map(c => c.p.text)).toEqual(["/rename Login bauen", "Los"]);
  const cl = startFake();
  await new Actions(cl.fn as any, () => p9("claude"), 0).startAgent({ ws: "w1", cwd: "/x", mode: "auto", model: "sonnet", effort: "high", name: "Nur Name" });
  expect(cl.calls.filter(c => c.m === "agent.prompt").map(c => c.p.text)).toEqual(["/rename Nur Name"]);
  const oc = startFake();
  await new Actions(oc.fn as any, () => p9("opencode"), 0).startAgent({ ws: "w1", cwd: "/x", agent: "opencode", name: "Egal" } as any);
  expect(oc.calls.some(c => c.m === "pane.send_input" || c.m === "agent.prompt")).toBe(false);
});

test("startAgent mit Name bei blockiertem Terminal: Name und Nachricht der Reihe nach in die Warteschlange", async () => {
  const p9: Snapshot = { ...snap("blocked"), agents: [{ ...snap("blocked").agents[0], id: "w1:p9", kind: "codex" }] };
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust.txt").text();
  const { fn } = fake(() => trust, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }), "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }), "agent.start": () => ({}),
  });
  const a = new Actions(fn as any, () => p9, 0);
  const queued: string[] = [];
  a.onPending = (_p, t) => { queued.push(t); };
  await a.startAgent({ ws: "w1", cwd: "/x", agent: "codex", name: "Thema", prompt: "Los" } as any);
  expect(queued).toEqual(["/rename Thema", "Los"]);
});

test("Codex mit vollem Zugriff (Einstellung): neue und fortgesetzte Sitzungen mit --sandbox danger-full-access, Claude unberührt", async () => {
  const w = startFake();
  const a = new Actions(w.fn as any, () => snap("idle"), 0);
  a.codexFullAccess = () => true;
  await a.startAgent({ ws: "w1", cwd: "/x", agent: "codex" } as any);
  expect(w.calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--sandbox", "danger-full-access"]);
  const r = startFake();
  const b = new Actions(r.fn as any, () => snap("idle"), 0);
  b.codexFullAccess = () => true;
  await b.resume({ cwd: "/x", sessionId: "sid-9", kind: "codex", pane: "w1:p3", ws: "w1" }, { model: "gpt-6-luna" });
  expect(r.calls.find(c => c.m === "agent.start")!.p.args).toEqual(["resume", "sid-9", "--sandbox", "danger-full-access", "-m", "gpt-6-luna"]);
  const c = startFake();
  const d = new Actions(c.fn as any, () => snap("idle"), 0);
  d.codexFullAccess = () => true;
  await d.resume({ cwd: "/x", sessionId: "sid-9", kind: "claude", pane: "w1:p3", ws: "w1" });
  expect(c.calls.find(x => x.m === "agent.start")!.p.args).toEqual(["--resume", "sid-9"]);
});

// Start per App oder Fernsteuerung: herdr meldet den neuen Agent erst nach einigen Sekunden als eingabebereit
// (agent.get: interactive_ready). Vorher lehnt agent.prompt mit "not an active named agent" ab.
function startFake(o: { readyAfter?: number; startFails?: boolean; promptFails?: string } = {}) {
  let gets = 0, ready = false;
  const { HerdrError } = require("../server/herdr.ts");
  const r = fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9", workspace_id: "w1" }] }),
    "agent.start": () => { if (o.startFails) throw new HerdrError("invalid_request", "kaputt"); return {}; },
    "agent.get": () => { ready = ++gets > (o.readyAfter ?? 3); return { agent: ready ? { agent_status: "idle", interactive_ready: true } : { agent_status: "unknown" } }; },
    "agent.prompt": (p: any) => {
      if (!ready) throw new HerdrError("invalid_request", `agent ${p.target} is not an active named agent`);
      if (o.promptFails) throw new HerdrError("internal", o.promptFails);
      return {};
    },
  });
  const sn = snap("idle"); sn.agents[0].id = "w1:p9";
  return { ...r, a: new Actions(r.fn as any, () => sn, 0), gets: () => gets };
}

test("startAgent mit Name und Auftrag wartet auf interactive_ready, nicht auf den Status im Snapshot", async () => {
  const { a, calls, gets } = startFake({ readyAfter: 3 });
  const pane = await a.startAgent({ ws: "w1", cwd: "/home/alex/src/x", mode: "auto", model: "opus", effort: "high", prompt: "Los", name: "Doku" });
  expect(pane).toBe("w1:p9");
  expect(gets()).toBeGreaterThanOrEqual(4);
  const prompts = calls.filter(c => c.m === "agent.prompt").map(c => c.p.text);
  expect(prompts).toEqual(["/rename Doku", "Los"]);
  expect(calls.some(c => c.m === "pane.close")).toBe(false);
});

test("startAgent ohne Auftrag, aber mit waitReady: kehrt erst zurück, wenn der Agent bereit ist", async () => {
  const { a, gets } = startFake({ readyAfter: 5 });
  await a.startAgent({ ws: "w1", cwd: "/x", mode: "auto", model: "opus", effort: "high", waitReady: true });
  expect(gets()).toBe(6);
  const plain = startFake({ readyAfter: 5 });
  await plain.a.startAgent({ ws: "w1", cwd: "/x", mode: "auto", model: "opus", effort: "high" });
  expect(plain.gets()).toBe(0);
});

test("sendPrompt: noch nicht bereit, dann warten und einmal wiederholen", async () => {
  const { a, calls } = startFake({ readyAfter: 2 });
  await a.sendPrompt("w1:p9", "Zweite Aufgabe");
  const prompts = calls.filter(c => c.m === "agent.prompt");
  expect(prompts.length).toBe(2);
  expect(prompts[1].p.text).toBe("Zweite Aufgabe");
});

test("startAgent: Start in herdr scheitert, Tab wird geschlossen, Meldung nennt den Schritt", async () => {
  const { a, calls } = startFake({ startFails: true });
  const e: any = await a.startAgent({ ws: "w1", cwd: "/x", mode: "auto", model: "opus", effort: "high", prompt: "Los" }).catch(e => e);
  expect(e.message).toBe("Agent im Tab starten: herdr: kaputt (angelegter Tab wieder geschlossen)");
  expect(e.step).toBe("Agent im Tab starten");
  expect(e.kept).toBe(false);
  expect(calls.find(c => c.m === "pane.close")!.p.pane_id).toBe("w1:p9");
});

test("startAgent: nie bereit, nach der Wartezeit aufgeräumt", async () => {
  const { a, calls } = startFake({ readyAfter: 1000 });
  const e: any = await a.startAgent({ ws: "w1", cwd: "/x", mode: "auto", model: "opus", effort: "high", prompt: "Los" }).catch(e => e);
  expect(e.status).toBe(504);
  expect(e.message).toContain("Warten, bis der Agent bereit ist");
  expect(calls.some(c => c.m === "pane.close")).toBe(true);
  expect(calls.some(c => c.m === "agent.prompt")).toBe(false);
});

test("startAgent: erste Nachricht scheitert, der Agent bleibt und die Meldung nennt seine ID", async () => {
  const { a, calls } = startFake({ readyAfter: 1, promptFails: "socket weg" });
  const e: any = await a.startAgent({ ws: "w1", cwd: "/x", mode: "auto", model: "opus", effort: "high", prompt: "Los" }).catch(e => e);
  expect(e.message).toBe("Erste Nachricht senden: herdr: socket weg (der Agent läuft trotzdem, ID w1:p9)");
  expect(e.pane).toBe("w1:p9");
  expect(e.kept).toBe(true);
  expect(calls.some(c => c.m === "pane.close")).toBe(false);
});

test("startAgent: Name scheitert, mit onWarn nur ein Hinweis und der Auftrag geht trotzdem raus", async () => {
  const { HerdrError } = await import("../server/herdr.ts");
  const mk = () => fake(() => idle, {
    "tab.create": () => ({ tab: { tab_id: "w1:t9" } }),
    "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9", workspace_id: "w1" }] }),
    "agent.get": () => ({ agent: { agent_status: "idle", interactive_ready: true } }),
    "agent.prompt": (p: any) => { if (p.text.startsWith("/rename")) throw new HerdrError("invalid_request", "rename kaputt"); return {}; },
  });
  const sn = snap("idle"); sn.agents[0].id = "w1:p9";
  const r = mk(), warn: string[] = [];
  const pane = await new Actions(r.fn as any, () => sn, 0).startAgent({ ws: "w1", cwd: "/x", mode: "auto", model: "opus", effort: "high", name: "Test", prompt: "Los", onWarn: w => warn.push(w) });
  expect(pane).toBe("w1:p9");
  expect(warn).toEqual(["Namen setzen: herdr: rename kaputt"]);
  expect(r.calls.filter(c => c.m === "agent.prompt").map(c => c.p.text)).toEqual(["/rename Test", "Los"]);
  // Ohne onWarn (App): Fehler mit Schritt und ID, der Agent bleibt
  const r2 = mk();
  const e: any = await new Actions(r2.fn as any, () => sn, 0).startAgent({ ws: "w1", cwd: "/x", mode: "auto", model: "opus", effort: "high", name: "Test", prompt: "Los" }).catch(e => e);
  expect(e.message).toBe("Namen setzen: herdr: rename kaputt (der Agent läuft trotzdem, ID w1:p9)");
  expect(r2.calls.some(c => c.m === "pane.close")).toBe(false);
});

// interrupt: Stopp-Knopf und send_message mit force/cancel. Status kommt frisch aus agent.get (Folge je Abfrage)
function interruptFake(kind: string, statuses: string[], screens: { text: string; ansi?: string }[] = [{ text: "" }]) {
  let si = 0, sc = 0;
  const { calls, fn } = fake(() => "", {
    "agent.get": () => ({ agent: { agent_status: statuses[Math.min(si++, statuses.length - 1)] } }),
    "pane.read": p => {
      const s = screens[Math.min(sc, screens.length - 1)];
      if (p.format !== "ansi") sc++;
      return { read: { text: p.format === "ansi" ? s.ansi ?? s.text : s.text } };
    },
  });
  const snapshot = (): Snapshot => ({ ...snap("working"), agents: snap("working").agents.map(a => ({ ...a, kind })) });
  return { calls, a: new Actions(fn as any, snapshot, 0), keys: () => calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys) };
}
const LINE = "─".repeat(40);
const claudeBox = (text: string, ansiText = text) => ({ text: `${LINE}\n❯ ${text}\n${LINE}\n`, ansi: `${LINE}\n❯ ${ansiText}\n${LINE}\n` });

const BG_HEAD = LINE + "\n❯ \n" + LINE + "\n  ⏵⏵ auto mode on · ↓ to manage\n\n  ● main\n";
const bgRow = (t: string) => "  ◯ general-purpose  Tests                          " + t + " · ↓ 2.1k tokens\n";

test("stopBackground: Strg+X Strg+K zweimal, fertig sobald keine Hintergrund-Agents mehr laufen", async () => {
  const t = interruptFake("claude", ["working"], [{ text: BG_HEAD + bgRow("7m 10s") + bgRow("12s") }, { text: BG_HEAD + bgRow("stopped · 7m 11s") + bgRow("stopped · 13s") }]);
  expect(await t.a.stopBackground("w1:p1")).toEqual({ stopped: 2 });
  expect(t.keys()).toEqual([["ctrl+x", "ctrl+k", "ctrl+x", "ctrl+k"]]);
});

test("stopBackground: keine laufenden, nichts gedrückt; laufen weiter: 504; nicht Claude: 400", async () => {
  const none = interruptFake("claude", ["working"], [{ text: BG_HEAD + bgRow("stopped · 20s") }]);
  expect(await none.a.stopBackground("w1:p1")).toEqual({ stopped: 0 });
  expect(none.keys()).toEqual([]);
  const stuck = interruptFake("claude", ["working"], [{ text: BG_HEAD + bgRow("20s") }]);
  expect(((await stuck.a.stopBackground("w1:p1").catch(e => e)) as any).status).toBe(504);
  const cx = interruptFake("codex", ["working"]);
  expect(((await cx.a.stopBackground("w1:p1").catch(e => e)) as any).status).toBe(400);
  expect(cx.keys()).toEqual([]);
});

test("interrupt: laufen Hintergrund-Agents, bleibt herdr bei working; Hauptagent ohne Statuszeile gilt als unterbrochen", async () => {
  const t = interruptFake("claude", ["working"], [{ text: "✻ Pondering… (12s · ↓ 1k tokens)\n" + BG_HEAD + bgRow("2m") }, { text: BG_HEAD + bgRow("2m") }]);
  expect(await t.a.interrupt("w1:p1")).toEqual({ result: "interrupted", bg: 1 });
  expect(t.keys()).toEqual([["esc"]]);
});

test("interrupt: Claude bei der Arbeit bekommt ein Esc, fertig sobald herdr nicht mehr working meldet", async () => {
  const t = interruptFake("claude", ["working", "working", "done"], [claudeBox("")]);
  expect(await t.a.interrupt("w1:p1")).toEqual({ result: "interrupted" });
  expect(t.keys()).toEqual([["esc"]]);
});

test("interrupt: arbeitet nicht (mehr) oder wartet auf Antwort: kein Esc", async () => {
  for (const st of ["done", "idle"]) {
    const t = interruptFake("claude", [st]);
    expect(await t.a.interrupt("w1:p1")).toEqual({ result: "idle" });
    expect(t.keys()).toEqual([]);
  }
  const b = interruptFake("claude", ["blocked"]);
  expect(((await b.a.interrupt("w1:p1").catch(e => e)) as any).status).toBe(409);
  expect(b.keys()).toEqual([]);
});

test("interrupt: Agent verschwunden (agent.get kennt ihn nicht) gibt 404", async () => {
  const { HerdrError } = await import("../server/herdr.ts");
  const { fn } = fake(() => "", { "agent.get": () => { throw new HerdrError("agent_not_found", "agent target w1:p1 not found"); } });
  const e: any = await new Actions(fn as any, () => snap("working"), 0).interrupt("w1:p1").catch(e => e);
  expect(e.status).toBe(404);
});

test("interrupt: hört nach dem Esc nicht auf: 504 statt stillem Erfolg", async () => {
  const t = interruptFake("codex", ["working"]);
  const e: any = await t.a.interrupt("w1:p1").catch(e => e);
  expect(e.status).toBe(504);
  expect(t.keys()).toEqual([["esc"]]);
});

test("interrupt: opencode will Esc zweimal (erstes zeigt nur 'esc again to interrupt')", async () => {
  const t = interruptFake("opencode", ["working", "working", "done"], [{ text: "⬝⬝⬝  esc again to interrupt" }, { text: "" }]);
  expect(await t.a.interrupt("w1:p1")).toEqual({ result: "interrupted" });
  expect(t.keys()).toEqual([["esc"], ["esc"]]);
  // Schon nach dem ersten Esc fertig: kein zweites (Esc im Leerlauf kann Menüs öffnen)
  const one = interruptFake("opencode", ["working", "done"], [{ text: "" }]);
  expect(await one.a.interrupt("w1:p1")).toEqual({ result: "interrupted" });
  expect(one.keys()).toEqual([["esc"]]);
});

test("interrupt: Claude legt die abgebrochene Nachricht zurück ins Eingabefeld, die App leert es mit Strg+C", async () => {
  const t = interruptFake("claude", ["working", "done"], [claudeBox("Drucke die Rechnung"), claudeBox("")]);
  expect(await t.a.interrupt("w1:p1")).toEqual({ result: "interrupted", cleared: "Drucke die Rechnung" });
  expect(t.keys()).toEqual([["esc"], ["ctrl+c"]]);
});

test("interrupt: grauer Vorschlag im Eingabefeld bleibt unangetastet (kein Strg+C)", async () => {
  const t = interruptFake("claude", ["working", "done"], [claudeBox("Schreibe die Tests", "\x1b[2mSchreibe die Tests\x1b[0m")]);
  expect(await t.a.interrupt("w1:p1")).toEqual({ result: "interrupted" });
  expect(t.keys()).toEqual([["esc"]]);
});

test("interrupt: Eingabefeld lässt sich nicht leeren: 409 mit dem Text", async () => {
  const t = interruptFake("claude", ["working", "done"], [claudeBox("Drucke")]);
  const e: any = await t.a.interrupt("w1:p1").catch(e => e);
  expect(e.status).toBe(409);
  expect(e.message).toContain("Drucke");
});

test("Ordner-Vertrauen automatisch auch bei 'Yes, I trust this folder and its repository'", async () => {
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust-repo.txt").text();
  const t = fake(() => trust);
  expect(await new Actions(t.fn as any, () => snap("blocked")).autoTrust("w1:p1")).toBe(true);
  expect(t.calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys)).toEqual([["down", "enter"]]);
});

test("startAgent: Startdialog blockt, mit onWarn kommt ein Hinweis, dass der Auftrag in der Warteschlange liegt", async () => {
  const trust = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust-repo.txt").text();
  const { fn } = fake(() => trust, { "tab.create": () => ({ tab: { tab_id: "w1:t9" } }), "pane.list": () => ({ panes: [{ pane_id: "w1:p9", tab_id: "w1:t9" }] }) });
  const sn = snap("blocked"); sn.agents[0].id = "w1:p9"; sn.agents[0].kind = "claude";
  const a = new Actions(fn as any, () => sn, 0);
  const pending: string[] = [], warn: string[] = [];
  a.onPending = (_p, t) => { pending.push(t); };
  await a.startAgent({ ws: "w1", cwd: "/home/alex/src/neu-wt-r1abc", mode: "auto", model: "opus", effort: "high", prompt: "Los", onWarn: w => warn.push(w) } as any);
  expect(pending).toEqual(["Los"]);
  expect(warn).toHaveLength(1);
  expect(warn[0].startsWith("Startdialog offen")).toBe(true);
});
