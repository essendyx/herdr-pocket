// Kommentare zum offenen PR eines Agents: abrufen (zwischengespeichert), als erledigt markieren, Bots ausblenden
import type { Agent } from "../model.ts";
import { homeOf } from "../model.ts";
import type { Features } from "../features.ts";
import type { PrComments } from "../prcomments.ts";
import { matchRoute, type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type PrcDeps = { agentOf: (pane: string) => Agent | undefined; prc: PrComments; features: () => Features;
  dirOf: (a: Agent) => Promise<string>; changed: () => void };

export function prcRoutes(d: PrcDeps): Route {
  return async (req, url) => {
    const p = url.pathname;
    if (p === "/api/prcomments/settings" && req.method === "PUT") {
      const b: any = await req.json().catch(() => ({}));
      if (typeof b.hideBots !== "boolean") return fail(400, "hideBots fehlt");
      d.prc.setHideBots(b.hideBots); d.changed();
      return json({ hideBots: d.prc.hideBots });
    }
    const r = matchRoute(p, /^\/api\/agents\/([^/]+)\/git\/prcomments(\/done)?$/);
    if (!r) return null;
    const a = d.agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    if (!d.features().gh) return fail(409, "Keine GitHub-Verbindung eingerichtet");
    const dir = await d.dirOf(a);
    const agent = { id: a.id, home: homeOf(a) || a.cwd };
    if (req.method === "GET" && !r[2]) {
      const before = d.prc.count(a);
      const e = await d.prc.load(dir, { fresh: url.searchParams.get("fresh") === "1", agent });
      if (d.prc.count(a) !== before) d.changed();
      return json(d.prc.view(e));
    }
    if (req.method === "POST" && r[2]) {
      const b: any = await req.json().catch(() => ({}));
      const ids = Array.isArray(b.ids) ? b.ids.filter((x: unknown) => typeof x === "string").slice(0, 500) : [];
      if (!ids.length) return fail(400, "Keine Kommentare gewählt");
      const e = d.prc.entryOf(dir);
      if (!e || !e.pr) return fail(409, "Kein offener Pull Request");
      const n = d.prc.markDone(e, ids);
      d.changed();
      return json({ ok: true, done: n, ...d.prc.view(e) });
    }
    return fail(405, "Methode nicht erlaubt");
  };
}
