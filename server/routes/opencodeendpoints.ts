// API der eigenen OpenAI-kompatiblen Endpunkte für opencode (opencodeendpoints.ts). Antworten nennen nie einen Schlüssel,
// nur ob einer hinterlegt ist (hasKey).
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";
import { adopt, defaultsOf, EndpointError, foreign, ID_RE, loadEndpoints, endpointsReadable, listModels, putEndpoint, removeEndpoint, setDefaults, testModel, view } from "../opencodeendpoints.ts";

const BASE = "/api/opencode-endpoints";
// changed: nach jeder Änderung, z. B. um die Modellliste von opencode neu zu lesen
export function opencodeEndpointRoutes(d: { stateDir: string; home: string; changed?: () => void }): Route {
  return async (req, url) => {
    const p = url.pathname;
    if (p !== BASE && !p.startsWith(BASE + "/")) return null;
    const body = async () => { try { return await req.json(); } catch { return {}; } };
    const id = p.slice(BASE.length + 1);
    // Eigene Wege neben /<id>: Modelle abrufen, testen, vorhandenen Eintrag übernehmen, Standardmodelle von opencode
    const act = id.startsWith("_") ? id.slice(1) : "";
    if (id && !act && !ID_RE.test(id)) return fail(404, "Diesen Endpunkt gibt es nicht");
    try {
      if (req.method === "GET" && !id) return json({ endpoints: loadEndpoints(d.stateDir).map(e => view(d, e)), broken: !endpointsReadable(d.stateDir) || undefined, foreign: foreign(d), defaults: defaultsOf(d) });
      if (act) {
        if (act === "models" && req.method === "POST") return json({ models: await listModels(d, await body()) });
        if (act === "test" && req.method === "POST") return json(await testModel(d, await body()));
        if (act === "adopt" && req.method === "POST") { const v = adopt(d, String((await body()).id || "")); d.changed?.(); return json(v); }
        if (act === "defaults" && req.method === "PUT") { const v = setDefaults(d, await body()); d.changed?.(); return json(v); }
        return fail(404, "Nicht gefunden");
      }
      if ((req.method === "POST" && !id) || (req.method === "PUT" && id)) {
        const v = putEndpoint(d, await body(), id || undefined);
        d.changed?.();
        return json(v);
      }
      if (req.method === "DELETE" && id) { removeEndpoint(d, id); d.changed?.(); return json({ ok: true }); }
      return fail(405, "Nicht erlaubt");
    } catch (e) {
      if (e instanceof EndpointError) return fail(e.status, e.message);
      throw e;
    }
  };
}
