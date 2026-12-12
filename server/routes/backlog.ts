// Aufgaben-Backlog der Oberfläche: Einträge lesen, anlegen, ändern, sortieren, löschen und zurückholen.
// Läuft hinter Anmeldung und CSRF-Prüfung wie jede andere /api-Route (main.ts).
import { Backlog, BacklogError } from "../backlog.ts";
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";

export function backlogRoutes(d: { backlog: Backlog }): Route {
  const { backlog } = d;
  return async (req, url) => {
    const p = url.pathname;
    if (p !== "/api/backlog" && !p.startsWith("/api/backlog/")) return null;
    const body = async (): Promise<any> => { try { const b = await req.json(); return b && typeof b === "object" ? b : {}; } catch { return {}; } };
    try {
      if (req.method === "GET" && p === "/api/backlog") return json({ items: backlog.list() });
      if (req.method === "POST" && p === "/api/backlog") { const b = await body(); return json({ item: backlog.add({ text: b.text, project: b.project, kind: b.kind }) }); }
      if (req.method === "POST" && p === "/api/backlog/order") { backlog.order((await body()).ids); return json({ items: backlog.list() }); }
      if (req.method === "POST" && p === "/api/backlog/restore") { const b = await body(); return json({ item: backlog.restore(b.item, b.index) }); }
      const m = p.match(/^\/api\/backlog\/([\w-]{1,40})$/);
      if (m && req.method === "PUT") { const b = await body(); return json({ item: backlog.update(m[1], { text: b.text, project: b.project, kind: b.kind, done: b.done, started: b.started }) }); }
      if (m && req.method === "DELETE") return json(backlog.remove(m[1]));
    } catch (e) {
      if (e instanceof BacklogError) return fail(e.status, e.message);
      throw e;
    }
    return fail(404, "Nicht gefunden");
  };
}
