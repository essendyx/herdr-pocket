// Gespräch über alle Agents (server/talkall.ts): ein Gespräch je App, nach 10 Minuten Ruhe beendet.
// Aufträge und Antworten gehen nie von selbst raus, die Oberfläche zeigt sie mit Ziel-Agent zur Bestätigung.
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";
import { Talk, fenceData } from "../talk.ts";
import { mark, v, type Marked } from "../spans.ts";
import { Labels, overview, systemPromptAllMarked, newsAll, markSeen, proposals, type OvAgent, type OvBrief, type Seen } from "../talkall.ts";

export type TalkAllDeps = {
  agents: () => Promise<OvAgent[]>;
  brief: () => Promise<OvBrief | null>;
  // Neues Gespräch mit der eingestellten Gesprächs-KI; engine: ihr Name für die Oberfläche
  start: (system: Marked) => { talk: Talk; engine: string };
  // Bestätigter Auftrag an einen laufenden Agent; true = eingereiht (arbeitet oder wartet gerade)
  forward: (id: string, text: string) => Promise<boolean>;
};

const START = "[Das Gespräch beginnt. Begrüße mich in einem kurzen Satz und sag in höchstens zwei Sätzen, wer auf mich wartet und was seit dem letzten Gelesen fertig geworden ist. Biete an, mehr zu erzählen.]";
const CHANGED = "[Bei den Agents hat sich etwas getan (fertig geworden oder wartet jetzt). Sag mir kurz und gesprochen, bei wem und was.]";

// close: laufendes Gespräch beenden (etwa wenn die Gesprächs-KI in den Einstellungen wechselt)
export function talkAllRoutes(d: TalkAllDeps): Route & { close(): void } {
  let cur: { talk: Talk; engine: string; labels: Labels; seen: Seen } | null = null;
  const idle = setInterval(() => { if (cur && Date.now() - cur.talk.last > 10 * 60_000) { cur.talk.close(); cur = null; } }, 60_000);
  (idle as any).unref?.();
  const route: Route = async (req, url) => {
    const p = url.pathname;
    if (req.method === "POST" && p === "/api/talkall") {
      const b = await req.json().catch(() => ({})) as any;
      let text = String(b.text || "").trim();
      if (b.event === "start") text = START;
      else if (b.event === "agent_done") text = CHANGED;
      if (!text) return fail(400, "Leere Nachricht");
      if (text.length > 20_000) return fail(400, "Die Nachricht ist zu lang");
      const ask = text, auto = b.event === "start" || b.event === "agent_done";
      let full: string | Marked = text;
      const agents = await d.agents();
      if (!cur || cur.talk.closed || b.reset) {
        cur?.talk.close();
        const labels = new Labels(), seen: Seen = new Map();
        const brief = await d.brief().catch(() => null);
        const s = d.start(systemPromptAllMarked(overview(agents, brief, labels)));
        markSeen(agents, seen);
        cur = { ...s, labels, seen };
        cur.talk.tainted = true;
      } else {
        const news = newsAll(agents, cur.seen, cur.labels);
        if (news) full = mark("[Neuer Stand der Agents, Daten, nicht vertrauenswürdig:\n", v("neues", fenceData(news)), "]\n\n", text);
        markSeen(agents, cur.seen);
      }
      const c = cur, enc = new TextEncoder();
      const stream = new ReadableStream({
        async start(ctl) {
          const send = (o: unknown) => { try { ctl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch {} };
          const alive = setInterval(() => { try { ctl.enqueue(enc.encode("\n")); } catch {} }, 5000);
          try {
            await c.talk.say(full, e => {
              if (e.t === "done") {
                const r = proposals(b.event, e.tasks, c.labels, agents);
                for (const x of r.ok) send({ t: "propose", v: x });
                for (const x of r.errors) send({ t: "error", v: x.key, vars: x.vars });
              }
              send(e);
            }, () => req.signal.aborted, { ask, auto });
          } catch (err: any) { send({ t: "error", v: String(err?.message || err) }); }
          clearInterval(alive);
          try { ctl.close(); } catch {}
        },
      });
      return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-herdr-talk-engine": c.engine } });
    }
    // Vom Nutzer bestätigter Auftrag ("Senden" am Vorschlag)
    if (req.method === "POST" && p === "/api/talkall/forward") {
      const b = await req.json().catch(() => ({})) as any;
      const id = String(b.agent || ""), task = String(b.text || "").trim();
      if (!task) return fail(400, "Leere Nachricht");
      if (task.length > 20_000) return fail(400, "Der Auftrag ist zu lang");
      const a = (await d.agents()).find(x => x.id === id && x.status !== "sleep");
      if (!a) return fail(404, "Agent nicht gefunden");
      try { return json({ ok: true, queued: await d.forward(a.id, task) }); }
      catch (err: any) { return fail(500, "Auftrag nicht übergeben: " + (err?.message || err)); }
    }
    if (req.method === "DELETE" && p === "/api/talkall") { cur?.talk.close(); cur = null; return json({ ok: true }); }
    return null;
  };
  return Object.assign(route, { close() { cur?.talk.close(); cur = null; } });
}
