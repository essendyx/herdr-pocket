// Einstellungen des nächtlichen Aufräumens: lesen, ändern, Probelauf von Hand (siehe nightclean.ts)
import { parseCfg, CfgError, type CleanCfg, type NightClean, type NightState } from "../nightclean.ts";
import { type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type NightRouteDeps = { night: NightClean; cfg: () => CleanCfg; saveCfg: (c: CleanCfg) => void; state: () => NightState; gh: () => boolean; ok: () => boolean };
const PATH = "/api/settings/worktree-cleanup";

export function nightRoutes(d: NightRouteDeps): Route {
  const view = () => json({ ...d.cfg(), gh: d.gh(), running: d.night.running(), last: d.state().last });
  return async (req, url) => {
    if (url.pathname === PATH + "/run") {
      if (req.method !== "POST") return fail(405, "Methode nicht erlaubt");
      if (!d.gh()) return fail(409, "Keine GitHub-Verbindung eingerichtet");
      if (!d.ok()) return fail(503, "herdr nicht erreichbar");
      if (d.night.running()) return fail(409, "Aufräumen läuft schon");
      void d.night.manual().catch(e => console.error("Nächtliches Aufräumen:", e?.message || e));
      return view();
    }
    if (url.pathname !== PATH) return null;
    if (req.method === "GET") return view();
    if (req.method !== "PUT") return fail(405, "Methode nicht erlaubt");
    try { d.saveCfg(parseCfg(await req.json().catch(() => ({})), d.cfg())); }
    catch (e) { if (e instanceof CfgError) return fail(400, e.message); throw e; }
    d.night.saved();
    return view();
  };
}
