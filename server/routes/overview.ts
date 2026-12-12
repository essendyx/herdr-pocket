// Projekt-Übersicht: Grunddaten sofort, PRs von GitHub getrennt (langsam), Aufräumen verwaister Worktrees
import { overview, allPrs, cleanup, CleanupError, type CleanupDeps } from "../overview.ts";
import { type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export function overviewRoutes(d: CleanupDeps & { gh: () => boolean }): Route {
  return async (req, url) => {
    const p = url.pathname;
    if (!p.startsWith("/api/overview")) return null;
    if (req.method === "GET" && p === "/api/overview") return json(await overview(d));
    if (req.method === "GET" && p === "/api/overview/prs") {
      if (!d.gh()) return json({ gh: false, projects: {} });
      return json({ gh: true, projects: await allPrs(d, url.searchParams.get("fresh") === "1") });
    }
    if (req.method === "POST" && p === "/api/overview/cleanup") {
      const b = await req.json().catch(() => ({}));
      const items = Array.isArray(b?.items) ? b.items.filter((x: any) => x && typeof x.project === "string" && typeof x.dir === "string").slice(0, 50) : [];
      if (!items.length) return fail(400, "Nichts zum Aufräumen gewählt");
      try { return json({ results: await cleanup(d, items.map((x: any) => ({ project: x.project, dir: x.dir }))) }); }
      catch (e) { if (e instanceof CleanupError) return fail(e.status, e.message); throw e; }
    }
    return fail(404, "Nicht gefunden");
  };
}
