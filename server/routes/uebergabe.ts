// Übergabe in der Oberfläche: offene Punkte ansehen, als erledigt melden oder wieder öffnen. Der Schalter steckt in /api/settings.
// Läuft hinter Anmeldung und CSRF-Prüfung wie jede andere /api-Route (main.ts).
import { Handover, HandoverError } from "../uebergabe.ts";
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";

export function handoverRoutes(d: { handover: Handover }): Route {
  return async (req, url) => {
    if (req.method === "GET" && url.pathname === "/api/handover") return json(d.handover.view());
    const m = url.pathname.match(/^\/api\/handover\/([0-9a-f]{12})$/);
    if (!m || req.method !== "PUT") return null;
    const b: any = await req.json().catch(() => null);
    if (typeof b?.done !== "boolean") return fail(400, "done muss true oder false sein");
    try { d.handover.setDone(m[1], b.done); return json(d.handover.view()); }
    catch (e) { if (e instanceof HandoverError) return fail(e.status, e.message); throw e; }
  };
}
