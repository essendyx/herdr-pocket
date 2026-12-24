import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { EveryOff, EVERY_OFF_DIR, oldEveryPromptCommand, oldEveryPromptJsonCommand, saveEveryPrompt, loadEveryPrompt, everyPromptView, everyPromptCommand, everyPromptJsonCommand, syncEveryPrompt, applyEveryPrompt, EVERY_PATHS, EVERY_PROMPT_FILE, EVERY_PROMPT_JSON } from "../server/everyprompt.ts";

const ALL = ["claude", "codex", "agy", "opencode"];
const dirs = () => { const s = mkdtempSync(join(tmpdir(), "every-s-")), h = mkdtempSync(join(tmpdir(), "every-h-")); return { s, h }; };
const rd = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const hookOf = (cmd: string) => ({ hooks: [{ type: "command", command: cmd, timeout: 5 }] });
const run = async (cmd: string, pane = "") => { const p = Bun.spawn(["sh", "-c", cmd], { stdout: "pipe", env: { PATH: "/usr/bin:/bin", ...(pane ? { HERDR_PANE_ID: pane } : {}) } }); const out = await new Response(p.stdout).text(); return { out, code: await p.exited }; };

test("Speichern: Text (600) und Einträge bei allen eingeschalteten Agents, fremde Einträge bleiben", () => {
  const { s, h } = dirs();
  mkdirSync(join(h, ".claude"));
  const fremd = { matcher: "", hooks: [{ type: "command", command: "echo fremd" }] };
  writeFileSync(join(h, ".claude", "settings.json"), JSON.stringify({ model: "opus", hooks: { UserPromptSubmit: [fremd], Stop: [fremd] } }));
  mkdirSync(join(h, ".codex"));
  writeFileSync(join(h, ".codex", "hooks.json"), JSON.stringify({ hooks: { SessionStart: [fremd] } }));
  mkdirSync(join(h, ".gemini", "config"), { recursive: true });
  writeFileSync(EVERY_PATHS.agy(h), JSON.stringify({ herdr: { PreInvocation: [{ command: "x", type: "command" }] } }));
  const r = saveEveryPrompt(h, s, ALL, { text: "  Immer mit Knöpfen enden.\r\n " });
  expect(r).toEqual({ text: "Immer mit Knöpfen enden.", on: true, errors: [] });
  expect(readFileSync(join(s, EVERY_PROMPT_FILE), "utf8")).toBe("Immer mit Knöpfen enden.\n");
  expect(statSync(join(s, EVERY_PROMPT_FILE)).mode & 0o777).toBe(0o600);
  expect(rd(join(s, EVERY_PROMPT_JSON))).toEqual({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "Immer mit Knöpfen enden." } });
  const c = rd(join(h, ".claude", "settings.json"));
  expect(c.model).toBe("opus");
  expect(c.hooks.Stop).toEqual([fremd]);
  expect(c.hooks.UserPromptSubmit).toEqual([fremd, hookOf(everyPromptCommand(s))]);
  expect(rd(join(h, ".codex", "hooks.json"))).toEqual({ hooks: { SessionStart: [fremd], UserPromptSubmit: [hookOf(everyPromptCommand(s))] } });
  const a = rd(EVERY_PATHS.agy(h));
  expect(a.herdr).toBeDefined();
  expect(Object.values(a).some((g: any) => g.UserPromptSubmit?.[0]?.command === everyPromptJsonCommand(s))).toBe(true);
  expect(readFileSync(EVERY_PATHS.opencode(h, s), "utf8")).toContain(JSON.stringify(join(s, EVERY_PROMPT_FILE)));
  expect(everyPromptView(h, s, ALL)).toEqual({ text: "Immer mit Knöpfen enden.", on: true, agents: { claude: true, codex: true, agy: true, opencode: true }, errors: [], max: 8000 });
  // Zweites Speichern: nichts doppelt
  saveEveryPrompt(h, s, ALL, { text: "Neu" });
  expect(rd(join(h, ".claude", "settings.json")).hooks.UserPromptSubmit.length).toBe(2);
  expect(rd(join(h, ".codex", "hooks.json")).hooks.UserPromptSubmit.length).toBe(1);
  expect(loadEveryPrompt(s)).toBe("Neu");
});

test("Nur eingeschaltete Agents; Abschalten eines Agents nimmt seinen Eintrag heraus", () => {
  const { s, h } = dirs();
  saveEveryPrompt(h, s, ["claude", "opencode"], { text: "x" });
  expect(everyPromptView(h, s, ALL).agents).toEqual({ claude: true, codex: false, agy: false, opencode: true });
  expect(existsSync(EVERY_PATHS.codex(h))).toBe(false);
  applyEveryPrompt(h, s, ["claude"], true);
  expect(existsSync(EVERY_PATHS.opencode(h, s))).toBe(false);
  expect(everyPromptView(h, s, ["claude"]).agents).toEqual({ claude: true });
});

test("Leer nimmt alles heraus, ohne leere Reste", () => {
  const { s, h } = dirs();
  saveEveryPrompt(h, s, ALL, { text: "x" });
  saveEveryPrompt(h, s, ALL, { text: "   " });
  for (const f of [EVERY_PROMPT_FILE, EVERY_PROMPT_JSON]) expect(existsSync(join(s, f))).toBe(false);
  expect(rd(join(h, ".claude", "settings.json")).hooks).toBeUndefined();
  expect(rd(EVERY_PATHS.codex(h)).hooks).toBeUndefined();
  expect(rd(EVERY_PATHS.agy(h))).toEqual({});
  expect(existsSync(EVERY_PATHS.opencode(h, s))).toBe(false);
  expect(everyPromptView(h, s, ALL).text).toBe("");
});

test("Die Hooks geben den Text aus und schweigen ohne Datei", async () => {
  const { s, h } = dirs();
  saveEveryPrompt(h, s, ALL, { text: "Hallo 'Welt'" });
  expect(await run(everyPromptCommand(s))).toEqual({ out: "Hallo 'Welt'\n", code: 0 });
  expect(JSON.parse((await run(everyPromptJsonCommand(s))).out).hookSpecificOutput.additionalContext).toBe("Hallo 'Welt'");
  saveEveryPrompt(h, s, ALL, { text: "" });
  expect(await run(everyPromptCommand(s))).toEqual({ out: "", code: 0 });
  expect(await run(everyPromptJsonCommand(s))).toEqual({ out: "", code: 0 });
});

test("opencode-Plugin hängt den Text an den Systemprompt", async () => {
  const { s, h } = dirs();
  saveEveryPrompt(h, s, ["opencode"], { text: "Systemzusatz" });
  const mod = await import(EVERY_PATHS.opencode(h, s));
  const hooks = await (Object.values(mod)[0] as any)();
  const out = { system: ["basis"] };
  await hooks["experimental.chat.system.transform"]({}, out);
  expect(out.system).toEqual(["basis", "Systemzusatz"]);
});

test("Fehler: kein Text, zu lang; kaputte Datei eines Agents bleibt unangetastet, die anderen bekommen ihn trotzdem", () => {
  const { s, h } = dirs();
  expect(() => saveEveryPrompt(h, s, ALL, { text: 5 })).toThrow("Text fehlt");
  expect(() => saveEveryPrompt(h, s, ALL, { text: "x".repeat(8001) })).toThrow("länger als 8000");
  mkdirSync(join(h, ".claude"));
  writeFileSync(join(h, ".claude", "settings.json"), "{kaputt");
  const r = saveEveryPrompt(h, s, ALL, { text: "x" });
  expect(r.errors.length).toBe(1);
  expect(r.errors[0]).toStartWith("claude: ");
  expect(readFileSync(join(h, ".claude", "settings.json"), "utf8")).toBe("{kaputt");
  expect(everyPromptView(h, s, ALL).agents).toEqual({ claude: false, codex: true, agy: true, opencode: true });
});

test("Start: fehlende Einträge nachtragen; eine zweite Instanz ohne Text lässt die des Dienstes stehen", () => {
  const { s, h } = dirs();
  const andere = mkdtempSync(join(tmpdir(), "every-s2-"));
  writeFileSync(join(s, EVERY_PROMPT_FILE), "Text\n");
  syncEveryPrompt(h, s, ALL);
  expect(rd(join(s, EVERY_PROMPT_JSON)).hookSpecificOutput.additionalContext).toBe("Text");
  const soll = everyPromptView(h, s, ALL);
  expect(soll.agents).toEqual({ claude: true, codex: true, agy: true, opencode: true });
  syncEveryPrompt(h, andere, ALL);
  saveEveryPrompt(h, andere, ALL, { text: "" });
  expect(everyPromptView(h, s, ALL)).toEqual(soll);
  saveEveryPrompt(h, andere, ALL, { text: "B" });
  expect(rd(join(h, ".claude", "settings.json")).hooks.UserPromptSubmit.length).toBe(2);
  saveEveryPrompt(h, andere, ALL, { text: "" });
  expect(everyPromptView(h, s, ALL)).toEqual(soll);
});

test("Schalter: Aus nimmt alle Einträge heraus und behält den Text, An trägt sie wieder ein, Neustart hält den Zustand", () => {
  const { s, h } = dirs();
  saveEveryPrompt(h, s, ALL, { text: "Bleib da" });
  const r = saveEveryPrompt(h, s, ALL, { on: false });
  expect(r).toEqual({ text: "Bleib da", on: false, errors: [] });
  expect(loadEveryPrompt(s)).toBe("Bleib da");
  expect(everyPromptView(h, s, ALL)).toMatchObject({ text: "Bleib da", on: false, agents: { claude: false, codex: false, agy: false, opencode: false } });
  // Start und Agent-Wechsel lassen es aus
  syncEveryPrompt(h, s, ALL);
  expect(everyPromptView(h, s, ALL).agents.claude).toBe(false);
  // Text ändern bei Aus: gespeichert, aber nicht eingetragen
  saveEveryPrompt(h, s, ALL, { text: "Neu" });
  expect(everyPromptView(h, s, ALL)).toMatchObject({ text: "Neu", on: false, agents: { claude: false } });
  saveEveryPrompt(h, s, ALL, { on: true });
  expect(everyPromptView(h, s, ALL)).toMatchObject({ text: "Neu", on: true, agents: { claude: true, codex: true, agy: true, opencode: true } });
  expect(() => saveEveryPrompt(h, s, ALL, { on: "ja" })).toThrow("an oder aus");
  expect(() => saveEveryPrompt(h, s, ALL, {})).toThrow("Text fehlt");
});

test("Ältere Stände ohne Schalter-Datei gelten als an", () => {
  const { s, h } = dirs();
  writeFileSync(join(s, EVERY_PROMPT_FILE), "Alt\n");
  syncEveryPrompt(h, s, ["claude"]);
  expect(everyPromptView(h, s, ["claude"])).toMatchObject({ on: true, agents: { claude: true } });
});

test("Je Chat aus: Hooks und opencode-Plugin schweigen nur in diesem Fenster, sofort und bis zum Einschalten", async () => {
  const { s, h } = dirs(), off = new EveryOff(s);
  saveEveryPrompt(h, s, ALL, { text: "Zusatz" });
  off.set("w2F:pS", "sitzung-1", true);
  for (const cmd of [everyPromptCommand(s), everyPromptJsonCommand(s)]) {
    expect(await run(cmd, "w2F:pS")).toEqual({ out: "", code: 0 });
    expect((await run(cmd, "w2F:p1")).out).toContain("Zusatz");
    expect((await run(cmd)).out).toContain("Zusatz");      // im Terminal ohne herdr
  }
  const hooks = await (Object.values(await import(EVERY_PATHS.opencode(h, s)))[0] as any)(), vorher = process.env.HERDR_PANE_ID;
  const system = async (pane: string) => { process.env.HERDR_PANE_ID = pane; const o = { system: ["basis"] }; await hooks["experimental.chat.system.transform"]({}, o); return o.system; };
  try {
    expect(await system("w2F:pS")).toEqual(["basis"]);
    expect(await system("w2F:p1")).toEqual(["basis", "Zusatz"]);
  } finally { if (vorher === undefined) delete process.env.HERDR_PANE_ID; else process.env.HERDR_PANE_ID = vorher; }
  off.set("w2F:pS", "sitzung-1", false);
  expect((await run(everyPromptCommand(s), "w2F:pS")).out).toBe("Zusatz\n");
  // Der Fensterwert wird Dateiname: nichts außerhalb des Ordners
  expect(() => off.set("../x", null, true)).toThrow("Agent nicht gefunden");
});

test("Je Chat aus: übersteht Neustart der App und /clear, zieht mit der Sitzung um, ein neuer Chat im selben Fenster beginnt an", () => {
  const { s } = dirs(), datei = (p: string) => existsSync(join(s, EVERY_OFF_DIR, p));
  new EveryOff(s).set("w1:p1", null, true);
  const off = new EveryOff(s);
  expect(off.has("w1:p1")).toBe(true);
  off.sync([{ id: "w1:p1", sessionId: "a" }, { id: "w1:p2", sessionId: "x" }]);
  off.sync([{ id: "w1:p1", sessionId: "b" }, { id: "w1:p2", sessionId: "x" }]);   // /clear: neue Sitzung, gleiches Fenster
  expect([off.has("w1:p1"), off.has("w1:p2")]).toEqual([true, false]);
  off.sync([{ id: "w1:p2", sessionId: "x" }]);                                    // eingeschlafen
  expect([off.has("w1:p1"), datei("w1:p1")]).toEqual([false, false]);
  const neu = new EveryOff(s);
  neu.sync([{ id: "w1:p1", sessionId: "c" }, { id: "w1:p7", sessionId: "b" }]);   // geweckt; das alte Fenster hat ein anderer
  expect([neu.has("w1:p1"), neu.has("w1:p7"), datei("w1:p7")]).toEqual([false, true, true]);
});

test("Update: Einträge früherer Versionen werden ersetzt, nicht verdoppelt; Ausschalten nimmt sie heraus", () => {
  for (const on of [true, false]) {
    const { s, h } = dirs();
    saveEveryPrompt(h, s, ALL, { text: "x" });
    const alt = (p: string) => writeFileSync(p, readFileSync(p, "utf8").replaceAll(JSON.stringify(everyPromptCommand(s)), JSON.stringify(oldEveryPromptCommand(s))).replaceAll(JSON.stringify(everyPromptJsonCommand(s)), JSON.stringify(oldEveryPromptJsonCommand(s))));
    for (const k of ["claude", "codex", "agy"] as const) alt(EVERY_PATHS[k](h));
    writeFileSync(EVERY_PATHS.opencode(h, s), "// alt");
    expect(rd(EVERY_PATHS.claude(h)).hooks.UserPromptSubmit).toEqual([hookOf(oldEveryPromptCommand(s))]);
    if (on) syncEveryPrompt(h, s, ALL); else saveEveryPrompt(h, s, ALL, { on: false });
    for (const k of ["claude", "codex"] as const) expect(rd(EVERY_PATHS[k](h)).hooks?.UserPromptSubmit).toEqual(on ? [hookOf(everyPromptCommand(s))] : undefined);
    expect(readFileSync(EVERY_PATHS.agy(h), "utf8")).not.toContain(JSON.stringify(oldEveryPromptJsonCommand(s)));
    expect(everyPromptView(h, s, ALL).agents).toEqual({ claude: on, codex: on, agy: on, opencode: on });
    if (on) expect(readFileSync(EVERY_PATHS.opencode(h, s), "utf8")).toContain("HERDR_PANE_ID");
  }
});
