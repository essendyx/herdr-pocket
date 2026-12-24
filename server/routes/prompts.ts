// Prompt-Verlauf (promptlog.ts): Liste seitenweise, ein Prompt mit ganzem Text und Variablen
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";
import { PROMPT_GROUPS, type PromptLog } from "../promptlog.ts";

export function promptRoutes(d: { log: () => PromptLog | null; importing: () => boolean }): Route {
  return async (req, url) => {
    const p = url.pathname;
    if (p !== "/api/prompts" && !p.startsWith("/api/prompts/")) return null;
    if (req.method !== "GET") return fail(405, "Nicht erlaubt");
    const log = d.log(); if (!log) return fail(503, "Der Prompt-Verlauf lässt sich gerade nicht öffnen");
    if (p === "/api/prompts") {
      const group = url.searchParams.get("group") || "all";
      if (!Object.hasOwn(PROMPT_GROUPS, group)) return fail(400, "Unbekannter Filter");
      return json({ ...log.page({ group, before: url.searchParams.get("before") || "", limit: Number(url.searchParams.get("limit")) || undefined }), since: log.since, importing: d.importing() });
    }
    const id = /^\/api\/prompts\/(\d{1,15})$/.exec(p);
    const e = id && log.get(Number(id[1]));
    return e ? json(e) : fail(404, "Diesen Prompt gibt es nicht");
  };
}
