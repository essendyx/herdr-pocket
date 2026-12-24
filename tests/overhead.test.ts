// Kosten von Zusatz und MCP-Servern: geschätzte Token je Text mal dem Preis, zu dem er in jeder Anfrage abgerechnet wurde
import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { CostIndex } from "../server/costs.ts";
import { ContextParts, estTokens } from "../server/overhead.ts";
import { ratesOf, priceOf } from "../server/cost.ts";

const NOW = new Date(2026, 11, 25, 15, 0).getTime(), M = 1e6;
let n = 0;
const row = (o: any) => JSON.stringify({ timestamp: new Date(NOW - 3600_000 + n++ * 1000).toISOString(), cwd: "/h/src/app", ...o });
// Opus 5.6: Schreiben in den Cache (1 Stunde) 8 $, Lesen 0,20 $, Ausgabe 20 $ je Million Token
const usage = (cr: number, cw: number, out = 0) => ({ input_tokens: 0, output_tokens: out, cache_read_input_tokens: cr, cache_creation_input_tokens: cw, cache_creation: { ephemeral_1h_input_tokens: cw, ephemeral_5m_input_tokens: 0 } });
const reply = (id: string, cr: number, cw: number, content: any[] = [], model = "claude-opus-5-6") => row({ type: "assistant", message: { id, model, usage: usage(cr, cw), content } });
const att = (attachment: any) => row({ type: "attachment", attachment });
const TEXT = "Beende jede Antwort mit Knöpfen, auch ohne Frage. ".repeat(20);
const hook = (content = TEXT) => att({ type: "hook_success", hookEvent: "UserPromptSubmit", command: "cat '/h/.config/herdr-app/every-prompt.md' 2>/dev/null || true", content });
const T = estTokens(TEXT) + 30;
const W = 8 / M, R = 0.2 / M;

async function report(files: Record<string, string[]>) {
  const root = mkdtempSync(join(tmpdir(), "herdr-overhead-"));
  try {
    mkdirSync(join(root, "-h-src-app"));
    for (const [f, l] of Object.entries(files)) writeFileSync(join(root, "-h-src-app", f + ".jsonl"), l.join("\n") + "\n");
    const c = new CostIndex(root, 0); await c.refresh();
    return c.report(7, NOW);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("Preise für Opus 5.6 und Sonnet 5.6; eine Anfrage mischt die Cache-Preise wie abgerechnet", () => {
  expect(priceOf("claude-opus-5-6")).toEqual({ in: 4, out: 20, cr: 0.2 });
  expect(priceOf("claude-sonnet-5-6")).toEqual({ in: 2, out: 10, cr: 0.1 });
  expect(ratesOf("claude-opus-5-6", usage(0, 100))!.cw * M).toBeCloseTo(8, 6);
  expect(ratesOf("claude-opus-5-6", { cache_creation_input_tokens: 5 })!.cw * M).toBeCloseTo(5, 6);
});

test("Token aus der Textlänge: Englisch, Deutsch und JSON unterschiedlich dicht", () => {
  const en = "Use the tool to read the state of a page and then write to it for the user. ".repeat(20);
  expect(estTokens(en)).toBe(Math.ceil(en.length / 2.55));
  expect(estTokens(TEXT)).toBe(Math.ceil(TEXT.length / 2.03));
  expect(estTokens('{"a":1}')).toBe(Math.ceil(7 / 1.84));
  expect(estTokens("")).toBe(0);
});

test("Zusatz: einmal zum Schreibpreis, danach bei jeder Anfrage zum Lesepreis, bei abgelaufenem Cache wieder voll", async () => {
  const r = await report({ s1: [
    hook(), reply("a", 0, 10_000),
    reply("b", 10_000, 500),
    hook(), reply("c", 10_500, 900),        // der zweite kommt dazu, der erste wird gelesen
    reply("d", 0, 12_000),                  // Cache abgelaufen: beide neu geschrieben
  ] });
  expect(r.extra.every.sends).toBe(2);
  expect(r.extra.every.answer).toBe(0);
  expect(r.extra.every.cost).toBeCloseTo(T * (W + R) + T * (R + W) + 2 * T * W, 9);
});

test("Komprimierung nimmt ihn aus dem Kontext; fremde Hooks und leere Ausgaben zählen nicht", async () => {
  const r = await report({ s1: [
    hook(), reply("a", 0, 10_000),
    row({ type: "system", subtype: "compact_boundary" }),
    att({ type: "hook_success", hookEvent: "UserPromptSubmit", command: "cat /anderes.md", content: TEXT }), hook(""),
    reply("b", 5_000, 5_000),
  ] });
  expect(r.extra.every).toEqual({ cost: r.extra.every.cost, answer: 0, sends: 1 });
  expect(r.extra.every.cost).toBeCloseTo(T * W, 9);
});

test("Antwortknöpfe: verlangt der Zusatz sie, zählen ihre Ausgabe und das spätere Mitlesen dazu", async () => {
  const knopf = '```antworten\n[{"label": "Ja", "text": "Ja, mach das."}]\n```', t = Math.ceil(knopf.length / 1.94);
  const text = [{ type: "text", text: "Fertig.\n\n" + knopf }];
  const ohne = await report({ s1: [hook(), reply("a", 0, 10_000, text)] });
  expect(ohne.extra.every.answer).toBe(0);
  const mit = await report({ s1: [hook(TEXT + "```antworten"), reply("a", 0, 10_000, text), reply("b", 10_000, 500)] });
  expect(mit.extra.every.answer).toBeCloseTo(t * 20 / M + t * W, 9);
  expect(mit.extra.every.cost).toBeGreaterThan(mit.extra.every.answer);
});

test("MCP-Server: Anleitung, Namen, Definitionen und nachgeladene Werkzeuge je Server, Ergebnisse getrennt", async () => {
  const guide = "## claude.ai Gmail\nThis is the server for mail.", schema = { name: "mcp__shop__buy", description: "Buy", input_schema: {} };
  const def = { name: "mcp__claude_ai_Gmail__send", description: "Send a mail", input_schema: { type: "object" } }, result = "Ergebnis ".repeat(300);
  const r = await report({ s1: [
    att({ type: "mcp_instructions_delta", addedNames: ["claude.ai Gmail"], addedBlocks: [guide] }),
    att({ type: "deferred_tools_delta", addedLines: ["WebSearch", "mcp__claude_ai_Gmail__send", "mcp__versteckt__x"], wireHiddenNames: ["mcp__versteckt__x"] }),
    att({ type: "deferred_tools_record", entries: [def] }),
    att({ type: "prompt_snapshot", tools: [{ name: "Bash", schema: {} }, { name: "mcp__shop__buy", schema }] }),
    reply("a", 3_000, 7_000, [{ type: "tool_use", id: "t1", name: "ToolSearch", input: {} }]),
    row({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "tool_reference", tool_name: def.name }] }] } }),
    reply("b", 10_000, 500, [{ type: "tool_use", id: "t2", name: def.name, input: {} }]),
    row({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: result }] } }),
    reply("c", 10_500, 900),
  ] });
  const m = r.extra.mcp, gmail = m.servers.find(s => s.name === "claude.ai Gmail")!, shop = m.servers.find(s => s.name === "shop")!;
  expect(m.servers.length).toBe(2);
  const start = estTokens(guide) + Math.ceil(("mcp__claude_ai_Gmail__send".length + 1) / 2.1), d = estTokens(JSON.stringify(def));
  expect(gmail.fix).toBeCloseTo(start * (W + 2 * R) + d * (W + R), 9);
  expect(gmail.use).toBeCloseTo(estTokens(result) * W, 9);
  // Definitionen stehen ganz vorn und kommen darum schon bei der ersten Anfrage aus dem Cache
  expect(shop.fix).toBeCloseTo(estTokens(JSON.stringify(schema)) * 3 * R, 9);
  expect(m.fix).toBeCloseTo(gmail.fix + shop.fix, 9);
});

test("Übernommene Antworten in einer zweiten Datei und mehrere Zeilen je Antwort zählen nur einmal, Neues kommt dazu", async () => {
  const root = mkdtempSync(join(tmpdir(), "herdr-overhead-")), p = join(root, "-h-src-app");
  try {
    mkdirSync(p);
    const l = [hook(), reply("a", 0, 10_000), reply("a", 0, 10_000)];
    writeFileSync(join(p, "s1.jsonl"), l.join("\n") + "\n"); writeFileSync(join(p, "s2.jsonl"), [...l, reply("b", 10_000, 100)].join("\n") + "\n");
    const c = new CostIndex(root, 0); await c.refresh();
    expect(c.report(7, NOW).extra.every.cost).toBeCloseTo(T * (W + R), 9);
    expect(c.report(7, NOW).extra.every.sends).toBe(1);
    appendFileSync(join(p, "s1.jsonl"), reply("c", 10_000, 100) + "\n"); await c.refresh();
    expect(c.report(7, NOW).extra.every.cost).toBeCloseTo(T * (W + 2 * R), 9);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("Modelle ohne Preis fallen nicht still heraus", async () => {
  const r = await report({ s1: [reply("a", 0, 10, [], "claude-opus-9"), reply("b", 0, 10, [], "claude-opus-9"), reply("c", 0, 0, [], "<synthetic>"), reply("d", 0, 10)] });
  expect(r.unpriced).toEqual([{ model: "claude-opus-9", msgs: 2 }]);
  expect(r.msgs).toBe(1);
});

test("Nur Zeilen lesen, die zählen: Ergebnisse anderer Werkzeuge bleiben außen vor", () => {
  const c = new ContextParts();
  expect(c.wants('{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t9"}]}}')).toBe(false);
  c.answer([{ type: "tool_use", id: "t9", name: "mcp__shop__buy" }], ratesOf("claude-opus-5-6", {})!);
  expect(c.wants('{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t9"}]}}')).toBe(true);
  expect(c.wants('{"type":"attachment","attachment":{"type":"poll_events"}}')).toBe(false);
  expect(c.wants(hook())).toBe(true);
});
