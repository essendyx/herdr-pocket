// Freigabe-Regeln der Agents: anzeigen, einzeln löschen, von Hand hinzufügen (Logik in permrules.ts)
import { listRules, addRule, removeRule, RuleError } from "../permrules.ts";
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type PermRuleDeps = { kinds: () => string[]; projects: () => string[]; home?: string; codexHome?: string };

export function permRuleRoutes(d: PermRuleDeps): Route {
  const h = { home: d.home, codexHome: d.codexHome };
  const view = () => json({ files: listRules(d.kinds(), d.projects(), h) });
  return async (req, url) => {
    if (url.pathname !== "/api/permrules") return null;
    if (req.method === "GET") return view();
    if (req.method !== "POST" && req.method !== "DELETE") return null;
    let b: any = {};
    try { b = await req.json(); } catch {}
    try {
      if (req.method === "POST") addRule(String(b?.file || ""), b?.rule, d.kinds(), d.projects(), h);
      else removeRule(String(b?.file || ""), b?.rule, d.kinds(), d.projects(), h, typeof b?.decision === "string" ? b.decision : undefined);
    } catch (e) { if (e instanceof RuleError) return fail(e.status, e.message); throw e; }
    return view();
  };
}
