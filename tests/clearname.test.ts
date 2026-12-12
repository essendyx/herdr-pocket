import { test, expect } from "bun:test";
import { clearRename, needsRenameAfterClear } from "../server/clearname.ts";

// Aufbau wie in echten Verläufen von Claude Code 2.1.346 nach "/rename festname" und "/clear"
const title = (t: string) => ({ type: "custom-title", customTitle: t, sessionId: "s" });
const fromClear = { type: "derived-from", v: 1, sessionId: "s", sessions: [{ type: "claude_code_session", id: "alt", via: "clear" }] };
const clearCmd = [
  { type: "user", message: { role: "user", content: "<local-command-caveat>The command below was run directly in Claude Code.</local-command-caveat>" } },
  { type: "user", message: { role: "user", content: "<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>" } },
];
const prompt = (t: string) => ({ type: "user", message: { role: "user", content: [{ type: "text", text: "<system-reminder>\nKontext\n</system-reminder>\n" }, { type: "text", text: t }] } });
const reply = { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Antwort" }] } };
const jl = (...xs: any[]) => xs.map(x => JSON.stringify(x)).join("\n") + "\n";

test("nach /clear mit geerbtem Namen und erster Antwort: neu benennen", () => {
  expect(needsRenameAfterClear(jl(title("festname"), fromClear, ...clearCmd, prompt("Was ist ein Regenbogen?"), title("festname"), reply, title("festname")))).toBe(true);
});

test("vor der ersten Antwort noch nicht", () => {
  expect(needsRenameAfterClear(jl(title("festname"), fromClear, ...clearCmd))).toBe(false);
  expect(needsRenameAfterClear(jl(title("festname"), fromClear, ...clearCmd, prompt("Hallo"), title("festname")))).toBe(false);
});

test("schon neu benannt (anderer Name als der geerbte): kein zweites Mal", () => {
  expect(needsRenameAfterClear(jl(title("festname"), fromClear, ...clearCmd, prompt("Regenbogen?"), reply, title("erklaerung-regenbogen")))).toBe(false);
});

test("Nutzer hat nach /clear selbst /rename aufgerufen: Name bleibt", () => {
  const own = { type: "user", message: { role: "user", content: [{ type: "text", text: "<command-name>/rename</command-name>\n<command-message>rename</command-message>\n<command-args>festname</command-args>\n" }, { type: "text", text: "Weiter" }] } };
  expect(needsRenameAfterClear(jl(title("festname"), fromClear, ...clearCmd, own, reply))).toBe(false);
});

test("ohne festen Namen oder ohne /clear: nichts tun", () => {
  expect(needsRenameAfterClear(jl(fromClear, ...clearCmd, prompt("Hallo"), reply, { type: "ai-title", aiTitle: "Gruß" }))).toBe(false);
  expect(needsRenameAfterClear(jl(title("festname"), prompt("Hallo"), reply))).toBe(false);
  const branch = { ...fromClear, sessions: [{ type: "claude_code_session", id: "alt", via: "branch" }] };
  expect(needsRenameAfterClear(jl(title("x (Branch)"), branch, prompt("Hallo"), reply))).toBe(false);
});

test("Werkzeugergebnisse und Nebenstränge zählen nicht als erste Nachricht", () => {
  const tool = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } };
  const side = { ...reply, isSidechain: true };
  expect(needsRenameAfterClear(jl(title("festname"), fromClear, ...clearCmd, tool, side, reply))).toBe(false);
});

test("kaputte Zeilen stören nicht", () => {
  expect(needsRenameAfterClear("{kaputt\n" + jl(title("a"), fromClear, prompt("x"), reply))).toBe(true);
});

test("clearRename: später nachsehen nur, solange der geerbte Name noch auf die erste Antwort wartet", () => {
  expect(clearRename(jl(title("festname"), fromClear, ...clearCmd))).toBe("later");
  expect(clearRename(jl(title("festname"), fromClear, ...clearCmd, prompt("x"), reply))).toBe("now");
  expect(clearRename(jl(title("festname"), prompt("x"), reply))).toBe("never");
});
