// Schnittstelle für die Agents (MCP-Server herdr): Mitteilung an den Nutzer, Liste der anderen Agents, Folgeaufgabe in den Backlog
import type { Poller } from "../poller.ts";
import type { Settings } from "../store.ts";
import { Activity, LABEL } from "../activity.ts";
import { PushHub } from "../push.ts";
import { NotifyLimit } from "../agentapi.ts";
import { Backlog, BacklogError, cleanProject, cleanText } from "../backlog.ts";
import { json, fail } from "../http.ts";
import { LeadError } from "../lead.ts";
import { ActionError } from "../actions.ts";
import { leadResultText } from "../mcpprompts.ts";
import { HandoverError, type Handover } from "../uebergabe.ts";

// Aufrufer des Leitagents: das Fenster, das ruft
export type LeadCaller = { id: string; project: string; cwd: string; home?: string };
// Was der Leitagent über die Schnittstelle darf (umgesetzt in main.ts)
export type LeadApi = {
  projects(c: LeadCaller): { name: string; path: string; git: boolean; agents: number }[];
  status(c: LeadCaller): { lead: boolean; limit: number; mission: null | { id: string; goal: string; state: string; tasks: { id: string; project: string; kind: string; state: string; agent?: string; status?: string }[] } };
  propose(c: LeadCaller, goal: string, tasks: any[]): Promise<{ mission: string; tasks: { id: string; project: string; kind: string }[] }>;
  start(c: LeadCaller, task: string, context: string): Promise<{ agent: string; task: string; project: string; worktree?: string; warnings?: string[] }>;
  message(c: LeadCaller, agent: string, text: string): Promise<"sent" | "queued">;
  result(c: LeadCaller, agent: string): Promise<{ task: string; status: string; lines: string[]; pr?: string; question?: string }>;
  stop(c: LeadCaller, agent: string): Promise<void>;
  finish(c: LeadCaller, summary: string): Promise<void>;
};

// backlog: Liste für add_backlog_item, backlogLimit wie limit bei notify_user, projectOf: Projektordner zu einem Arbeitsordner
export type AgentApiDeps = { poller: Poller; settings: () => Settings; pushHub: PushHub; activity: Activity; limit: NotifyLimit;
  backlog?: Backlog; backlogLimit?: NotifyLimit; projectOf?: (cwd: string) => string;
  // end_session: den Agent nach seinem laufenden Schritt beenden (archiviert) und das Fazit melden
  end?: (pane: string, summary: string) => void;
  // lead: Schnittstelle des Leitagents, leadLimit begrenzt plan, start, message, stop und finish
  lead?: LeadApi; leadLimit?: NotifyLimit;
  // handover: offene Punkte früherer Agents im Projekt lesen und erledigt melden
  handover?: Handover };

// Die acht Routen des Leitagents: limited zählt gegen leadLimit, run ruft die LeadApi mit gekürzten Texten
const cut = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
// ohne Kürzung: zu lange Angaben soll das Kernmodul mit 400 ablehnen, damit der Leitagent es erfährt
const plain = (v: unknown) => String(v ?? "").trim();
const LEAD_ROUTES: Record<string, { limited: boolean; run: (l: LeadApi, c: LeadCaller, b: any) => unknown }> = {
  projects: { limited: false, run: (l, c) => ({ projects: l.projects(c) }) },
  status: { limited: false, run: (l, c) => l.status(c) },
  plan: { limited: true, run: (l, c, b) => l.propose(c, plain(b.goal), b.tasks) },
  start: { limited: true, run: (l, c, b) => l.start(c, plain(b.task), cut(b.context, 4000)) },
  message: { limited: true, run: async (l, c, b) => ({ result: await l.message(c, plain(b.agent), cut(b.text, 8000)) }) },
  // Fertiger Text fürs Werkzeug, fremde Teile eingezäunt (leadResultText)
  result: { limited: false, run: async (l, c, b) => { const r = await l.result(c, plain(b.agent)); return { ...r, text: leadResultText(r) }; } },
  stop: { limited: true, run: async (l, c, b) => { await l.stop(c, plain(b.agent)); return { ok: true }; } },
  finish: { limited: true, run: async (l, c, b) => { await l.finish(c, cut(b.summary, 600)); return { ok: true }; } },
};

// Fenster des Agents, der ruft: HERDR_PANE_ID, wenn es zum Ordner passt, sonst der einzige Agent in diesem Ordner
export function callerOf<A extends { id: string; cwd: string; home?: string }>(agents: A[], pane: string, cwd: string): A | null {
  const inside = (a: A) => !!cwd && [a.home, a.cwd].some(d => !!d && (cwd === d || cwd.startsWith(d.replace(/\/+$/, "") + "/")));
  if (pane) { const a = agents.find(x => x.id === pane); return a && inside(a) ? a : null; }
  const hits = agents.filter(x => x.home === cwd || x.cwd === cwd);
  return hits.length === 1 ? hits[0] : null;
}

export function agentApiRoutes(d: AgentApiDeps): (req: Request, url: URL) => Promise<Response> {
  const { poller, pushHub, activity, limit: agentNotifyLimit } = d;
  return async (req, url) => {
    if (req.method === "GET" && url.pathname === "/api/agent/agents")
      return json({ agents: poller.snapshot.agents.map(a => ({ id: a.id, project: a.project, status: a.status, kind: a.kind || "claude", cwd: a.cwd })) });
    if (req.method === "POST" && url.pathname === "/api/agent/notify") {
      const b: any = await req.json().catch(() => ({}));
      const message = String(b.message || "").replace(/\s+/g, " ").trim().slice(0, 300);
      if (!message) return fail(400, "message fehlt");
      if (!agentNotifyLimit.take()) return fail(429, "Zu viele Mitteilungen, bitte später");
      const cwd = String(b.cwd || "");
      const a = cwd ? poller.snapshot.agents.find(x => x.cwd === cwd) : undefined;
      const title = String(b.title || "").replace(/\s+/g, " ").trim().slice(0, 80) || (a ? a.project : d.settings().name || "herdr");
      await pushHub.notifyAll({ title, body: message, pane: a?.id || "" });
      activity.add({ s: "notify", pane: a?.id || "", project: a?.project || "", w: LABEL.notify, d: message });
      return json({ ok: true, devices: pushHub.count() });
    }
    if (req.method === "POST" && url.pathname === "/api/agent/end" && d.end) {
      const b: any = await req.json().catch(() => ({}));
      const summary = String(b?.summary || "").replace(/[ \t]+/g, " ").trim().slice(0, 600);
      if (!summary) return fail(400, "summary fehlt");
      const a = callerOf(poller.snapshot.agents, typeof b?.pane === "string" ? b.pane : "", String(b?.cwd || ""));
      if (!a) return fail(404, "Agent nicht gefunden");
      d.end(a.id, summary);
      return json({ ok: true, project: a.project });
    }
    if (req.method === "POST" && url.pathname === "/api/agent/backlog" && d.backlog) {
      const b: any = await req.json().catch(() => ({}));
      const text = cleanText(b?.text);
      if (!text.trim()) return fail(400, "text fehlt");
      if (d.backlogLimit && !d.backlogLimit.take()) return fail(429, "Zu viele Einträge, bitte später");
      const cwd = String(b?.cwd || "");
      const a = cwd ? poller.snapshot.agents.find(x => x.cwd === cwd) : undefined;
      const project = cleanProject(b?.project) || (cwd && d.projectOf ? d.projectOf(cwd) : "");
      try {
        const item = d.backlog.add({ text, project, by: a?.project || project || "Agent" });
        return json({ ok: true, id: item.id, project: item.project });
      } catch (e) { if (e instanceof BacklogError) return fail(e.status, e.message); throw e; }
    }
    // Ohne id: offene Punkte des Projekts (quick: nur die Arbeitskopie, für die Einleitung des MCP-Servers). Mit id: erledigt.
    if (req.method === "POST" && url.pathname === "/api/agent/handover" && d.handover) {
      const b: any = await req.json().catch(() => ({}));
      const project = d.projectOf ? d.projectOf(String(b?.cwd || "")) : "";
      if (!d.handover.active()) return b?.id ? fail(409, "Übergabe ist ausgeschaltet") : json({ on: false, project, points: [] });
      if (!project) return fail(404, "Projekt nicht gefunden");
      try {
        if (b?.id) return json({ ok: true, text: d.handover.setDone(String(b.id), true, project).text });
        const points = b?.quick === true ? d.handover.open(project) : await d.handover.fresh(project);
        return json({ on: true, project, points: points.map(p => ({ id: p.id, kind: p.art, text: p.text })) });
      } catch (e) { if (e instanceof HandoverError) return fail(e.status, e.message); throw e; }
    }
    const lr = req.method === "POST" && d.lead && url.pathname.startsWith("/api/agent/lead/") ? (n => Object.hasOwn(LEAD_ROUTES, n) ? LEAD_ROUTES[n] : undefined)(url.pathname.slice("/api/agent/lead/".length)) : undefined;
    if (lr && d.lead) {
      const b: any = await req.json().catch(() => null);
      if (!b || typeof b !== "object") return fail(400, "Kein JSON");
      if (url.pathname.endsWith("/plan") && !Array.isArray(b.tasks)) return fail(400, "tasks muss eine Liste sein");
      const a = callerOf(poller.snapshot.agents, typeof b.pane === "string" ? b.pane : "", String(b.cwd || ""));
      if (!a) return fail(404, "Agent nicht gefunden");
      if (lr.limited && d.leadLimit && !d.leadLimit.take()) return fail(429, "Zu viele Aufrufe, bitte später");
      try { return json(await lr.run(d.lead, { id: a.id, project: a.project, cwd: a.cwd, home: a.home }, b)); }
      catch (e) { if (e instanceof LeadError || e instanceof ActionError) return fail(e.status, e.message); throw e; }
    }
    return fail(404, "Nicht gefunden");
  };
}
