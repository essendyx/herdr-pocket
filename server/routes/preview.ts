// Vorschau der Dev-Server: Einmal-Link für den eigenen Vorschau-Host, Cookie beim Schließen löschen
import { PreviewGate } from "../previewhost.ts";
import { previewCookie } from "../preview.ts";
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type PreviewDeps = { previewOrigin: string; origin: string; gate: PreviewGate };

export function previewRoutes(d: PreviewDeps): Route {
  const { previewOrigin: PREVIEW_ORIGIN, origin: ORIGIN, gate: PV_GATE } = d;
  return async (req, url) => {
    const p = url.pathname;
    // Vorschau auf eigenem Host: Einmal-Link, mit dem sich der iframe dort anmeldet
    if (req.method === "POST" && p === "/api/preview/ticket") {
      if (!PREVIEW_ORIGIN) return fail(404, "Keine eigene Vorschau-Adresse eingerichtet");
      const port = Number((await req.json().catch(() => ({}))).port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return fail(400, "Port fehlt");
      return json({ url: PREVIEW_ORIGIN + "/__herdr/auth?t=" + encodeURIComponent(PV_GATE.ticket()) + "&to=" + encodeURIComponent("/preview/" + port + "/") });
    }
    // Vorschau schließen: Cookie für absolute Pfade des Dev-Servers löschen
    if (req.method === "DELETE" && p === "/api/preview") return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", "set-cookie": previewCookie(null, ORIGIN.startsWith("https:")) } });
    return null;
  };
}
