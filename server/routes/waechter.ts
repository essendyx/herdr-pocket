// Budget je Agent: setzen, entfernen, nach dem Erreichen weitermachen (siehe waechter.ts)
import type { Agent } from "../model.ts";
import { Waechter, BudgetError } from "../waechter.ts";
import { matchRoute, type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type BudgetDeps = { agentOf: (pane: string) => Agent | undefined; waechter: Waechter; cost: (a: Agent) => Promise<number | null> };

export function budgetRoutes(d: BudgetDeps): Route {
  return async (req, url) => {
    const r = matchRoute(url.pathname, /^\/api\/agents\/([^/]+)\/budget(\/continue)?$/);
    if (!r) return null;
    const a = d.agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    try {
      if (!r[2] && req.method === "PUT") {
        let b: any = {};
        try { b = await req.json(); } catch {}
        const cost = a.kind === "claude" ? (await d.cost(a).catch(() => null)) ?? 0 : 0;
        return json({ budget: d.waechter.set(a, b, cost) });
      }
      if (!r[2] && req.method === "DELETE") { d.waechter.remove(a); return json({ budget: null }); }
      if (r[2] && req.method === "POST") {
        let b: any = {};
        try { b = (await req.json()) || {}; } catch {}
        return json({ budget: await d.waechter.resume(a, { usd: b.usd ?? undefined, hit: b.hit ?? undefined }) });
      }
    } catch (e) {
      if (e instanceof BudgetError) return fail(400, e.message);
      throw e;
    }
    return fail(405, "Methode nicht erlaubt");
  };
}
