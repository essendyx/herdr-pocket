// Eigene herdr-Integration für Gemini: Hook-Skript (bin/gemini-herdr-hook.mjs) und Eintragen in ~/.gemini/settings.json.
// Das Zusammenspiel mit herdr 0.9.5 ist von Hand geprüft (freigeben, ablehnen, Werkzeug und Nachdenken abbrechen).
import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createServer } from "net";
import { setGeminiHooks, geminiHooksState, HOOK_EVENTS, HOOK_NAME, hookCommand } from "../server/gemini.ts";
// @ts-ignore: reines JavaScript
import { plan } from "../bin/gemini-herdr-hook.mjs";

const SCRIPT = join(import.meta.dir, "..", "bin", "gemini-herdr-hook.mjs");
const ENV = { HERDR_ENV: "1", HERDR_SOCKET_PATH: "/x.sock", HERDR_PANE_ID: "w1:p2" };
const SID = "b14e5724-f714-491c-84ac-2963fdb803df";
let T: string, G: string;
beforeEach(() => { T = mkdtempSync(join(tmpdir(), "gh-")); G = join(T, ".gemini"); });
afterEach(() => rmSync(T, { recursive: true, force: true }));

const kinds = (msgs: any[]) => msgs.map(m => m.method.replace("pane.", "") + (m.params.state ? ":" + m.params.state : ""));

test("Meldungen je Ereignis: Zustand, danach Hoheit zurück an die Bildschirmerkennung", () => {
  expect(kinds(plan({ hook_event_name: "BeforeAgent", session_id: SID }, ENV))).toEqual(["report_agent:working", "clear_agent_authority"]);
  expect(kinds(plan({ hook_event_name: "Notification", notification_type: "ToolPermission" }, ENV))).toEqual(["report_agent:blocked", "clear_agent_authority"]);
  expect(kinds(plan({ hook_event_name: "AfterTool", tool_response: { returnDisplay: "ok" } }, ENV))).toEqual(["report_agent:working", "clear_agent_authority"]);
  expect(kinds(plan({ hook_event_name: "AfterTool", tool_response: { llmContent: "x", returnDisplay: "Command cancelled by user." } }, ENV))).toEqual(["report_agent:idle", "clear_agent_authority"]);
  expect(kinds(plan({ hook_event_name: "AfterAgent" }, ENV))).toEqual(["report_agent:idle", "clear_agent_authority"]);
  expect(kinds(plan({ hook_event_name: "SessionEnd" }, ENV))).toEqual(["report_agent:idle", "clear_agent_authority"]);
  // Sitzung nur melden, keine Hoheit übernehmen
  const s = plan({ hook_event_name: "SessionStart", session_id: SID.toUpperCase(), transcript_path: "/h/.gemini/tmp/p/chats/s.jsonl", source: "startup" }, ENV);
  expect(kinds(s)).toEqual(["report_agent_session"]);
  expect(s[0].params).toMatchObject({ pane_id: "w1:p2", source: "herdr:gemini", agent: "gemini", agent_session_id: SID, agent_session_path: "/h/.gemini/tmp/p/chats/s.jsonl", session_start_source: "startup" });
  // Andere Benachrichtigungen, unbekannte Ereignisse, ungültige Kennung
  expect(plan({ hook_event_name: "Notification", notification_type: "Other" }, ENV)).toEqual([]);
  expect(plan({ hook_event_name: "BeforeModel" }, ENV)).toEqual([]);
  expect(plan({ hook_event_name: "SessionStart", session_id: "../../x" }, ENV)).toEqual([]);
});

test("Nur in einem herdr-Fenster; Reihenfolge steigt, Kennungen der Anfragen eindeutig", () => {
  expect(plan({ hook_event_name: "BeforeAgent" }, {})).toEqual([]);
  expect(plan({ hook_event_name: "BeforeAgent" }, { ...ENV, HERDR_ENV: "" })).toEqual([]);
  const m = plan({ hook_event_name: "AfterAgent", session_id: SID }, ENV);
  expect(m[1].params.seq).toBeGreaterThan(m[0].params.seq);
  expect(m[0].params.agent_session_id).toBe(SID);
  expect(m[0].id).not.toBe(m[1].id);
  const later = plan({ hook_event_name: "BeforeAgent" }, ENV);
  expect(later[0].params.seq).toBeGreaterThan(m[1].params.seq);
});

test("Skript als Hook: schickt die Meldungen an den Socket, antwortet Gemini mit {}", async () => {
  const sock = join(T, "h.sock");
  const got: any[] = [];
  const srv = createServer(c => c.on("data", d => { for (const l of String(d).split("\n").filter(Boolean)) { got.push(JSON.parse(l)); c.write(JSON.stringify({ id: "x", result: { type: "ok" } }) + "\n"); } }));
  await new Promise<void>(r => srv.listen(sock, r));
  try {
    const p = Bun.spawn(["node", SCRIPT], { stdin: "pipe", stdout: "pipe", env: { ...process.env, ...ENV, HERDR_SOCKET_PATH: sock } });
    p.stdin.write(JSON.stringify({ hook_event_name: "Notification", notification_type: "ToolPermission", session_id: SID })); p.stdin.end();
    expect((await new Response(p.stdout).text()).trim()).toBe("{}");
    expect(await p.exited).toBe(0);
    expect(got.map(m => m.method)).toEqual(["pane.report_agent", "pane.clear_agent_authority"]);
    expect(got[0].params.state).toBe("blocked");
  } finally { srv.close(); }
});

test("Skript hält Gemini nie auf: ohne herdr, ohne Socket, mit Unsinn als Eingabe", async () => {
  for (const [env, input] of [[{}, "{}"], [{ ...ENV, HERDR_SOCKET_PATH: join(T, "fehlt.sock") }, JSON.stringify({ hook_event_name: "AfterAgent" })], [ENV, "kein json"]] as const) {
    const t0 = Date.now();
    const p = Bun.spawn(["node", SCRIPT], { stdin: "pipe", stdout: "pipe", env: { PATH: process.env.PATH!, ...env } });
    p.stdin.write(input); p.stdin.end();
    expect((await new Response(p.stdout).text()).trim()).toBe("{}");
    expect(await p.exited).toBe(0);
    expect(Date.now() - t0).toBeLessThan(2500);
  }
});

test("Eintragen: alle Ereignisse, fremde Hooks und Einstellungen bleiben, zweimal ändert nichts, Ausschalten entfernt nur unsere", () => {
  mkdirSync(G);
  const own = { matcher: "run_shell_command", hooks: [{ name: "mein-hook", type: "command", command: "echo hi" }] };
  writeFileSync(join(G, "settings.json"), JSON.stringify({ security: { auth: { selectedType: "oauth-personal" } }, hooks: { BeforeTool: [own], AfterAgent: [own] } }));
  expect(geminiHooksState(SCRIPT, G)).toBe("aus");
  expect(setGeminiHooks(true, SCRIPT, G)).toBe("an");
  const j = JSON.parse(readFileSync(join(G, "settings.json"), "utf8"));
  expect(j.security.auth.selectedType).toBe("oauth-personal");
  expect(Object.keys(j.hooks).sort()).toEqual([...new Set([...HOOK_EVENTS, "BeforeTool"])].sort());
  expect(j.hooks.BeforeTool).toEqual([own]);
  expect(j.hooks.AfterAgent[0]).toEqual(own);
  expect(j.hooks.AfterAgent[1].hooks[0]).toEqual({ name: HOOK_NAME, type: "command", command: hookCommand(SCRIPT), timeout: 5000 });
  expect(geminiHooksState(SCRIPT, G)).toBe("an");
  expect(existsSync(join(G, "settings.json.bak-herdr-pocket"))).toBe(true);
  expect(setGeminiHooks(true, SCRIPT, G)).toBe("unverändert");
  // Anderer Pfad (z. B. App verschoben): ersetzt, nicht doppelt
  expect(setGeminiHooks(true, "/neu/hook.mjs", G)).toBe("an");
  expect(JSON.parse(readFileSync(join(G, "settings.json"), "utf8")).hooks.SessionStart).toHaveLength(1);
  expect(geminiHooksState(SCRIPT, G)).toBe("aus");
  expect(setGeminiHooks(false, "/neu/hook.mjs", G)).toBe("aus");
  expect(JSON.parse(readFileSync(join(G, "settings.json"), "utf8")).hooks).toEqual({ BeforeTool: [own], AfterAgent: [own] });
});

test("Eintragen: ohne Datei legt an (0600), aus ohne Datei tut nichts, kaputtes JSON bleibt unangetastet", () => {
  expect(setGeminiHooks(false, SCRIPT, G)).toBe("unverändert");
  expect(existsSync(G)).toBe(false);
  expect(setGeminiHooks(true, SCRIPT, G)).toBe("an");
  expect(Bun.file(join(G, "settings.json")).size).toBeGreaterThan(0);
  const { statSync } = require("fs");
  expect(statSync(join(G, "settings.json")).mode & 0o777).toBe(0o600);
  writeFileSync(join(G, "settings.json"), "{ // Kommentar\n}");
  expect(() => setGeminiHooks(true, SCRIPT, G)).toThrow("kein gültiges JSON");
  expect(readFileSync(join(G, "settings.json"), "utf8")).toBe("{ // Kommentar\n}");
  expect(hookCommand("/a b/it's.mjs")).toBe("node '/a b/it'\\''s.mjs'");
});
