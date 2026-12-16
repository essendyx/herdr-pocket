// Vorhaben der Leitagents für die Oberfläche: offene Vorhaben lesen, Plan entscheiden, alles stoppen, Limit je Vorhaben.
// Läuft hinter Anmeldung und CSRF-Prüfung wie jede andere /api-Route (main.ts).
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";
import { LeadError, LEAD_LIMITS, awaiting, isLive, type Mission } from "../lead.ts";

export type PublicMission = { id: string; lead: string; project: string; goal: string; state: string; awaiting: boolean; cost: number | null;
  tasks: { id: string; project: string; kind: string; task: string; title?: string; model?: string; effort?: string; mode?: string; branch?: string; autonomous?: boolean; state: string; agent?: string; status?: string }[] };
export type MissionsDeps = {
  list(): { limit: number; limits: number[]; missions: PublicMission[] };
  // shown: IDs der vorgeschlagenen Teilaufgaben, die die Karte zeigte (lead.ts checkShown); fehlt bei älteren Oberflächen
  decide(id: string, approve: string[], note: string, shown?: string[]): Promise<void>;
  stop(id: string): Promise<void>;
  setLimit(n: number): void;
};

const NOTE_MAX = 2000;

// Vorhaben für die Oberfläche; statusOf: Zustand des Fensters, solange darin noch derselbe Agent läuft (Ordner wie beim Start,
// sonst undefined). Agent und Zustand nur bei laufenden Teilaufgaben: die Fenster-ID einer beendeten kann neu vergeben sein.
export function publicMission(m: Mission, statusOf: (pane: string, cwd: string | undefined) => string | undefined): PublicMission {
  return { id: m.id, lead: m.lead, project: m.project, goal: m.goal, state: m.state, awaiting: awaiting(m), cost: null,
    tasks: m.tasks.map(t => {
      const pane = isLive(t) ? t.pane : undefined;
      const status = pane ? statusOf(pane, t.cwd) : undefined;
      return { id: t.id, project: t.project, kind: t.kind, task: t.task,
        ...(t.title ? { title: t.title } : {}), ...(t.model ? { model: t.model } : {}), ...(t.effort ? { effort: t.effort } : {}), ...(t.mode ? { mode: t.mode } : {}),
        ...(t.branch ? { branch: t.branch } : {}), ...(t.autonomous ? { autonomous: true } : {}),
        state: t.state, ...(pane ? { agent: pane } : {}), ...(status ? { status } : {}) };
    }) };
}

export function missionsRoutes(d: MissionsDeps): Route {
  return async (req, url) => {
    const p = url.pathname;
    if (p !== "/api/missions" && !p.startsWith("/api/missions/")) return null;
    const body = async (): Promise<any> => { try { const b = await req.json(); return b && typeof b === "object" ? b : {}; } catch { return {}; } };
    try {
      if (req.method === "GET" && p === "/api/missions") return json(d.list());
      if (req.method === "PUT" && p === "/api/missions/limit") {
        const n = (await body()).limit;
        if (typeof n !== "number" || !LEAD_LIMITS.includes(n)) return fail(400, "Limit muss 3, 5 oder 10 sein");
        d.setLimit(n);
        return json({ limit: n });
      }
      const m = p.match(/^\/api\/missions\/([\w-]{1,40})\/(decide|stop)$/);
      if (m && req.method === "POST" && m[2] === "decide") {
        const b = await body();
        if (!Array.isArray(b.approve) || !b.approve.every((x: unknown) => typeof x === "string")) return fail(400, "Auswahl muss eine Liste von Teilaufgaben sein");
        if (b.note !== undefined && typeof b.note !== "string") return fail(400, "Hinweis muss Text sein");
        if (b.shown !== undefined && (!Array.isArray(b.shown) || !b.shown.every((x: unknown) => typeof x === "string"))) return fail(400, "Angezeigte Teilaufgaben müssen eine Liste sein");
        const note = String(b.note ?? "").trim().slice(0, NOTE_MAX);
        if (b.shown === undefined) await d.decide(m[1], b.approve, note); else await d.decide(m[1], b.approve, note, b.shown);
        return json({ ok: true });
      }
      if (m && req.method === "POST" && m[2] === "stop") { await d.stop(m[1]); return json({ ok: true }); }
    } catch (e) {
      if (e instanceof LeadError) return fail(e.status, e.message);
      throw e;
    }
    return fail(404, "Nicht gefunden");
  };
}
