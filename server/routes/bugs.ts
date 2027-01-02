// Offene Fehlermeldungen: Liste, neu laden, Agent starten (siehe bugs.ts). Nur angemeldet, wenn das Repo der Meldungen gesetzt ist
import { BugError, type Bugs } from "../bugs.ts";
import { type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export function bugRoutes(bugs: Bugs): Route {
  return async (req, url) => {
    const p = url.pathname;
    if (p === "/api/bugs" && req.method === "GET") return json(bugs.view());
    if (p === "/api/bugs/refresh" && req.method === "POST") { await bugs.refresh(); return json(bugs.view()); }
    const m = p.match(/^\/api\/bugs\/(\d{1,9})\/start$/);
    if (!m || req.method !== "POST") return null;
    try { return json(await bugs.start(+m[1])); }
    catch (e) { if (e instanceof BugError) return fail(e.status, e.message); throw e; }
  };
}
