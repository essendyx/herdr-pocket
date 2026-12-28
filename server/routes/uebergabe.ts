// Übergabe in der Oberfläche (Seite „Offene Punkte“): ansehen, als erledigt melden, wieder öffnen und durch einen Agent prüfen
// lassen (punktecheck.ts). Der Schalter steckt in /api/settings. Läuft hinter Anmeldung und CSRF-Prüfung wie jede andere
// /api-Route (main.ts).
import { Handover, HandoverError } from "../uebergabe.ts";
import { CheckError, type PointCheck } from "../punktecheck.ts";
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";

export function handoverRoutes(d: { handover: Handover; check?: PointCheck }): Route {
  const view = () => ({ ...d.handover.view(), check: d.check?.view() ?? null });
  return async (req, url) => {
    if (req.method === "GET" && url.pathname === "/api/handover") return json(view());
    if (url.pathname === "/api/handover/check" && d.check) {
      if (req.method === "DELETE") { d.check.cancel(); return json(view()); }
      if (req.method !== "POST") return fail(405, "Methode nicht erlaubt");
      const b: any = await req.json().catch(() => null);
      try { void d.check.start(String(b?.reviewer || d.check.view().preferred || ""), typeof b?.project === "string" ? b.project : ""); return json(view()); }
      catch (e) { if (e instanceof CheckError) return fail(e.status, e.message); throw e; }
    }
    const m = url.pathname.match(/^\/api\/handover\/([0-9a-f]{12})$/);
    if (!m || req.method !== "PUT") return null;
    const b: any = await req.json().catch(() => null);
    if (typeof b?.done !== "boolean") return fail(400, "done muss true oder false sein");
    try { d.handover.setDone(m[1], b.done); d.check?.forget(m[1]); return json(view()); }
    catch (e) { if (e instanceof HandoverError) return fail(e.status, e.message); throw e; }
  };
}
