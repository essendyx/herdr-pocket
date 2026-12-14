// usage (server/mcpusage.ts): Antwort je Agent, Projekt oder insgesamt; Codex nur Token, Hinweise zu dem, was fehlt
import { test, expect } from "bun:test";
import { usageResult } from "../server/mcpusage.ts";
import type { UsageReport } from "../server/costs.ts";

const T = (inp: number, cost: number, msgs = 1) => ({ in: inp, out: 100, cr: 1000, cw: 10, cost, msgs });
const REPORT: UsageReport = {
  total: T(5000, 3.456, 3), first: Date.parse("2026-12-10T08:00:00Z"), last: Date.parse("2026-12-14T08:00:00Z"),
  byModel: [{ model: "claude-opus-5-5", ...T(4000, 3.4, 2) }, { model: "claude-haiku-5-5", ...T(1000, 0.056) }],
  byProject: [{ project: "shop", ...T(4000, 3.4, 2) }, { project: "api", ...T(1000, 0.056) }],
  bySession: [{ session: "s1", project: "shop", last: Date.parse("2026-12-14T08:00:00Z"), sub: 0.5, ...T(4000, 3.4, 2) }, { session: "s0", project: "api", last: 0, sub: 0, ...T(1000, 0.056) }],
};
const EMPTY: UsageReport = { total: { in: 0, out: 0, cr: 0, cw: 0, cost: 0, msgs: 0 }, first: 0, last: 0, byModel: [], byProject: [], bySession: [] };
const RUNNING = [{ id: "w1:p1", project: "shop", kind: "claude", session: "s1" }, { id: "w1:p2", project: "blog", kind: "codex", session: "c1" }];
const CX = { in: 300, out: 50, cr: 700, reasoning: 20, model: "gpt-6.2-sol", first: Date.parse("2026-12-14T09:00:00Z"), last: Date.parse("2026-12-14T10:00:00Z"), events: 4 };

test("Insgesamt: Claude je Modell, Projekt und Sitzung (laufend oder beendet), Codex dazu, Summe der Token", () => {
  const since = Date.parse("2026-12-07T00:00:00Z");
  const r = usageResult({ since }, REPORT, [{ agent: RUNNING[1], tokens: CX }], RUNNING);
  expect(r.scope).toEqual({ agent: undefined, project: "all", since: "2026-12-07T00:00:00.000Z", until: "now" });
  expect(r.total).toEqual({ tokens: 6110 + 1050, cost_usd: 3.46 });
  expect(r.claude).toMatchObject({ input_tokens: 5000, output_tokens: 100, cache_read_tokens: 1000, cache_write_tokens: 10, total_tokens: 6110, cost_usd: 3.46, messages: 3 });
  expect(r.claude.by_model.map((m: any) => [m.model, m.cost_usd])).toEqual([["claude-opus-5-5", 3.4], ["claude-haiku-5-5", 0.06]]);
  expect(r.claude.by_project).toEqual([{ project: "shop", cost_usd: 3.4, total_tokens: 5110 }, { project: "api", cost_usd: 0.06, total_tokens: 2110 }]);
  expect(r.claude.top_sessions[0]).toMatchObject({ session: "s1", agent: "w1:p1", state: "running", subagents_cost_usd: 0.5 });
  expect(r.claude.top_sessions[1]).toMatchObject({ session: "s0", agent: undefined, state: "ended", last_at: undefined });
  expect(r.codex).toMatchObject({ input_tokens: 300, output_tokens: 50, cache_read_tokens: 700, total_tokens: 1050 });
  expect(r.codex.agents[0]).toMatchObject({ agent: "w1:p2", project: "blog", model: "gpt-6.2-sol", reasoning_tokens: 20 });
  expect(r.notes.join(" ")).toContain("API list prices");
  expect(r.notes.join(" ")).toContain("only sessions of running Codex agents");
  expect(r.notes.join(" ")).toContain("Antigravity and opencode are not counted");
  expect(r.hint).toBeUndefined();
});

test("Ein Agent: ohne Listen nach Projekt und Sitzung; Codex-Agent; Antigravity; nichts gefunden", () => {
  const a = usageResult({ agent: RUNNING[0] }, REPORT, [], RUNNING);
  expect(a.scope).toEqual({ agent: "w1:p1", project: "shop", since: "start of the session", until: "now" });
  expect(a.claude.by_project).toBeUndefined();
  expect(a.claude.top_sessions).toBeUndefined();
  expect(a.notes).toHaveLength(1);
  const c = usageResult({ agent: RUNNING[1] }, EMPTY, [{ agent: RUNNING[1], tokens: CX }], RUNNING);
  expect(c.claude).toBeUndefined();
  expect(c.codex.total_tokens).toBe(1050);
  expect(c.total).toEqual({ tokens: 1050, cost_usd: 0 });
  expect(c.notes.join(" ")).toContain("Codex: tokens only, no prices.");
  const g = usageResult({ agent: { id: "w3:p1", project: "x", kind: "agy", session: "g1" } }, EMPTY, [], RUNNING);
  expect(g.notes.join(" ")).toContain("Antigravity reports no token usage here.");
  expect(g.hint).toContain("No token usage found");
  // Codex-Sitzung ohne Zählerstand im Zeitraum zählt nicht
  const none = usageResult({ project: "blog" }, EMPTY, [{ agent: RUNNING[1], tokens: { ...CX, events: 0 } }], RUNNING);
  expect(none.codex).toBeUndefined();
  expect(none.scope.project).toBe("blog");
  expect(none.hint).toBeTruthy();
});
