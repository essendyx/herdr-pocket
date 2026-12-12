// Schnittstelle für die Agents (MCP-Server herdr): Mitteilung an den Nutzer, Liste der anderen Agents, Folgeaufgabe in den Backlog
import type { Poller } from "../poller.ts";
import type { Settings } from "../store.ts";
import { Activity, LABEL } from "../activity.ts";
import { PushHub } from "../push.ts";
import { NotifyLimit } from "../agentapi.ts";
import { Backlog, BacklogError, cleanProject, cleanText } from "../backlog.ts";
import { json, fail } from "../http.ts";

// backlog: Liste für add_backlog_item, backlogLimit wie limit bei notify_user, projectOf: Projektordner zu einem Arbeitsordner
export type AgentApiDeps = { poller: Poller; settings: () => Settings; pushHub: PushHub; activity: Activity; limit: NotifyLimit;
  backlog?: Backlog; backlogLimit?: NotifyLimit; projectOf?: (cwd: string) => string };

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
    return fail(404, "Nicht gefunden");
  };
}
