// Token- und Kostenverbrauch für das MCP-Werkzeug usage: je Agent, Projekt oder insgesamt, in einem Zeitraum.
// Claude: alle Sitzungen samt Subagents aus dem Kosten-Index (costs.ts), Kosten zu API-Listenpreisen.
// Codex: nur Token, und nur die Sitzungen laufender Agents (ihre Verlaufsdatei). Antigravity und opencode melden hier nichts.
import type { UsageReport, Tokens } from "./costs.ts";
import type { CodexTokens } from "./cost.ts";

export type UsageAgent = { id: string; project: string; kind: string; session?: string };
export type UsageScope = { agent?: UsageAgent; project?: string; since?: number; until?: number };
export type CodexPart = { agent: UsageAgent; tokens: CodexTokens };

const usd = (x: number) => Math.round(x * 100) / 100;
const iso = (t?: number) => (t ? new Date(t).toISOString() : undefined);
function tok(t: Tokens) {
  return {
    input_tokens: t.in, output_tokens: t.out, cache_read_tokens: t.cr, cache_write_tokens: t.cw,
    total_tokens: t.in + t.out + t.cr + t.cw, cost_usd: usd(t.cost), messages: t.msgs,
  };
}
function codexTok(c: CodexTokens) {
  return { input_tokens: c.in, output_tokens: c.out, cache_read_tokens: c.cr, reasoning_tokens: c.reasoning || undefined, total_tokens: c.in + c.out + c.cr };
}

export function usageResult(scope: UsageScope, claude: UsageReport, codex: CodexPart[], running: UsageAgent[]): any {
  const agentOf = (session: string) => running.find(a => a.session === session);
  const cx = codex.filter(c => c.tokens.events > 0);
  const cxSum = cx.reduce((s, c) => ({ in: s.in + c.tokens.in, out: s.out + c.tokens.out, cr: s.cr + c.tokens.cr }), { in: 0, out: 0, cr: 0 });
  const t = claude.total;
  const notes = [
    "cost_usd is what the Claude work would cost at Anthropic API list prices; with a Claude subscription it is not billed (subscription limits: get_usage).",
  ];
  if (!scope.agent || scope.agent.kind === "codex") notes.push("Codex: tokens only, no prices" + (scope.agent ? "." : ", and only sessions of running Codex agents."));
  if (!scope.agent) notes.push("Antigravity and opencode are not counted.");
  else if (scope.agent.kind !== "claude" && scope.agent.kind !== "codex") notes.push(`${scope.agent.kind === "agy" ? "Antigravity" : scope.agent.kind} reports no token usage here.`);
  if (scope.agent && !scope.agent.session) notes.push("The agent has no chat yet.");
  const out: any = {
    scope: {
      agent: scope.agent?.id, project: scope.agent?.project ?? scope.project ?? "all",
      since: iso(scope.since) ?? (scope.agent ? "start of the session" : undefined), until: iso(scope.until) ?? "now",
    },
    total: {
      tokens: t.in + t.out + t.cr + t.cw + cxSum.in + cxSum.out + cxSum.cr,
      cost_usd: usd(t.cost),
    },
  };
  if (t.msgs) {
    out.claude = { ...tok(t), first_at: iso(claude.first), last_at: iso(claude.last) };
    out.claude.by_model = claude.byModel.slice(0, 8).map(m => ({ model: m.model, ...tok(m) }));
    if (!scope.agent && !scope.project) out.claude.by_project = claude.byProject.slice(0, 12).map(p => ({ project: p.project, cost_usd: usd(p.cost), total_tokens: p.in + p.out + p.cr + p.cw }));
    if (!scope.agent) out.claude.top_sessions = claude.bySession.slice(0, 10).map(s => {
      const a = agentOf(s.session);
      return { session: s.session, project: s.project, agent: a?.id, state: a ? "running" : "ended", cost_usd: usd(s.cost), subagents_cost_usd: s.sub ? usd(s.sub) : undefined, total_tokens: s.in + s.out + s.cr + s.cw, last_at: iso(s.last) };
    });
  }
  if (cx.length) {
    out.codex = { input_tokens: cxSum.in, output_tokens: cxSum.out, cache_read_tokens: cxSum.cr, total_tokens: cxSum.in + cxSum.out + cxSum.cr };
    out.codex.agents = cx.map(c => ({ agent: c.agent.id, project: c.agent.project, model: c.tokens.model || undefined, ...codexTok(c.tokens), first_at: iso(c.tokens.first), last_at: iso(c.tokens.last) }));
  }
  if (!t.msgs && !cx.length) out.hint = "No token usage found for this scope and period. Try a longer period (since 30d) or another scope.";
  out.notes = notes;
  return out;
}
