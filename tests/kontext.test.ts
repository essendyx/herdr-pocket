import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseTranscript } from "../server/transcript.ts";
import { ctxPercent, claudeWindow, isLongModel, opencodeWindow } from "../server/ctxwin.ts";

const L = (o: any) => JSON.stringify(o);
const usage = (n: number) => ({ input_tokens: 10, cache_read_input_tokens: n - 10, cache_creation_input_tokens: 0, output_tokens: 5 });
const asst = (uuid: string, parent: string | null, n: number, text = "ok") => L({ type: "assistant", uuid, parentUuid: parent, timestamp: "2026-12-12T10:00:00.000Z", message: { model: "claude-opus-5-5", role: "assistant", content: [{ type: "text", text }], usage: usage(n) } });
const user = (uuid: string, parent: string | null, text: string) => L({ type: "user", uuid, parentUuid: parent, timestamp: "2026-12-12T10:00:00.000Z", message: { role: "user", content: text } });

test("ctxPercent: zentral, ohne Fenster 0, gekappt bei 100", () => {
  expect(ctxPercent(50_000, 200_000)).toBe(25);
  expect(ctxPercent(50_000, 0)).toBe(0);
  expect(ctxPercent(0, 200_000)).toBe(0);
  expect(ctxPercent(300_000, 200_000)).toBe(100);
});

test("Claude: Fenster 200k, 1M bei [1m]-Modell oder wenn die Sitzung schon größer war", () => {
  expect(isLongModel("claude-opus-5-5[1m]")).toBe(true);
  expect(isLongModel("Opus 5.5 (1M context)")).toBe(true);
  expect(isLongModel("claude-opus-5-5")).toBe(false);
  expect(claudeWindow(false, 150_000)).toBe(200_000);
  expect(claudeWindow(true, 0)).toBe(1_000_000);
  expect(claudeWindow(false, 250_000)).toBe(1_000_000);

  const s = parseTranscript([user("u1", null, "Hallo"), asst("a1", "u1", 170_000)].join("\n"));
  expect(s.ctxTok).toBe(170_000);
  expect(s.ctxWin).toBe(200_000);
  expect(s.ctx).toBe(85);

  const big = parseTranscript([L({ type: "attachment", uuid: "m0", attachment: { type: "model", identity: { modelId: "claude-opus-5-5[1m]", marketingName: "Opus 5.5 (1M context)" } } }), user("u1", "m0", "Hallo"), asst("a1", "u1", 170_000)].join("\n"));
  expect(big.ctxWin).toBe(1_000_000);
  expect(big.ctx).toBe(17);
});

test("Claude: nach der Kompaktierung fällt der Wert sofort", () => {
  const s = parseTranscript([
    user("u1", null, "Hallo"), asst("a1", "u1", 190_000),
    L({ type: "system", subtype: "compact_boundary", uuid: "c1", parentUuid: null, compactMetadata: { trigger: "manual", preTokens: 190_000, postTokens: 12_000 } }),
  ].join("\n"));
  expect(s.ctxTok).toBe(12_000);
  expect(s.ctx).toBe(6);
});

test("Zurückgespult: neue Nachricht an früherer Stelle blendet den alten Zweig aus", () => {
  const base = [user("u1", null, "Erste"), asst("a1", "u1", 1000, "Eins"), user("u2", "a1", "Zweite"), asst("a2", "u2", 2000, "Zwei"), user("u3", "a2", "Dritte"), asst("a3", "u3", 3000, "Drei")];
  // Ohne Rücksprung bleibt alles
  expect(parseTranscript(base.join("\n")).feed.map((x: any) => x.v)).toEqual(["Erste", "Eins", "Zweite", "Zwei", "Dritte", "Drei"]);
  // Rücksprung vor "Zweite": neue Nachricht hängt an a1
  const s = parseTranscript([...base, user("u4", "a1", "Zweite, neu"), asst("a4", "u4", 1500, "Neu")].join("\n"));
  expect(s.feed.map((x: any) => x.v)).toEqual(["Erste", "Eins", "Zweite, neu", "Neu"]);
  expect(s.ctxTok).toBe(1500);
});

test("Zwischenzeilen ohne eigene Nachricht schneiden nichts ab", () => {
  // Die neue Nachricht hängt an a1, dazwischen liegt aber nur eine Antwort ohne eigene Nachricht
  const s = parseTranscript([user("u1", null, "Erste"), asst("a1", "u1", 1000, "Eins"), asst("a1b", "a1", 1000, "Nachtrag"), user("u2", "a1", "Zweite")].join("\n"));
  expect(s.feed.map((x: any) => x.v)).toEqual(["Erste", "Eins", "Nachtrag", "Zweite"]);
});

test("opencode: Fenster aus opencode.json, sonst aus dem Modellkatalog", () => {
  const home = mkdtempSync(join(tmpdir(), "ocw-"));
  mkdirSync(join(home, ".config", "opencode"), { recursive: true });
  writeFileSync(join(home, ".config", "opencode", "opencode.json"), L({ model: "lokal/qwen", provider: { lokal: { models: { qwen: { limit: { context: 65536 } } } } } }));
  const cache = join(home, "models.json");
  writeFileSync(cache, L({ anthropic: { models: { "claude-x": { limit: { context: 200000 } } } } }));
  expect(opencodeWindow("lokal/qwen", home, cache)).toBe(65536);
  expect(opencodeWindow("anthropic/claude-x", home, cache)).toBe(200000);
  expect(opencodeWindow("weg/unbekannt", home, cache)).toBe(0);
  expect(opencodeWindow(null, home, cache)).toBe(0);
});
