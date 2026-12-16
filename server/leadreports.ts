// Berichte über Teilagents an ihren Leitagent: je Leitagent gesammelt, der erste Bericht startet die Uhr, nach 30 s geht
// alles in einer Nachricht raus. Je Teilaufgabe zählt der letzte Bericht. Zustellen und Fazit kommen von außen (main.ts).
import type { LeadStore, Report } from "./lead.ts";
import type { ReportItem } from "./mcpprompts.ts";
import { openMission } from "./lead.ts";

type Timers = { set: (f: () => void, ms: number) => unknown; clear: (t: unknown) => void };
// Zeitgeber, die den Prozess nicht am Leben halten
const DEFAULT_TIMERS: Timers = { set: (f, ms) => { const t: any = setTimeout(f, ms); t?.unref?.(); return t; }, clear: t => clearTimeout(t as any) };

export class ReportBuffer {
  private open = new Map<string, { leadCwd: string; reports: Report[]; timer: unknown }>();
  constructor(private send: (lead: string, leadCwd: string, reports: Report[]) => void, private delay = 30_000, private timers: Timers = DEFAULT_TIMERS) {}
  add(r: Report) {
    let e = this.open.get(r.lead);
    // Anderer Ordner: die Fenster-ID gehört inzwischen einem anderen Leitagent, der alte Puffer ist hinfällig
    if (e && e.leadCwd !== r.leadCwd) { this.drop(r.lead); e = undefined; }
    if (!e) {
      e = { leadCwd: r.leadCwd, reports: [], timer: this.timers.set(() => this.flush(r.lead), this.delay) };
      this.open.set(r.lead, e);
    }
    e.reports = [...e.reports.filter(x => !(x.mission === r.mission && x.task.id === r.task.id)), r];
  }
  flush(lead: string) {
    const e = this.open.get(lead);
    if (!e) return;
    this.open.delete(lead); this.timers.clear(e.timer);
    if (e.reports.length) this.send(lead, e.leadCwd, e.reports);
  }
  drop(lead: string) {
    const e = this.open.get(lead);
    if (e) { this.timers.clear(e.timer); this.open.delete(lead); }
  }
  pending(lead: string): number { return this.open.get(lead)?.reports.length ?? 0; }
}

// Was beim Zustellen noch gilt: nur offene Vorhaben, eine wieder arbeitende Teilaufgabe fällt raus (ihr Bericht kommt beim
// nächsten Ende neu). open: Teilagents des offenen Vorhabens, die noch laufen.
export function freshReports(s: LeadStore, lead: string, rs: Report[]): { reports: Report[]; open: number } {
  const reports: Report[] = [];
  for (const r of rs) {
    const m = s.missions.find(x => x.id === r.mission);
    const t = m?.tasks.find(x => x.id === r.task.id);
    if (!m || m.state !== "open" || !t) continue;
    // Nur der aktuelle Bericht der Teilaufgabe zählt (Kennung at), und nur, solange er nicht zugestellt ist
    if (t.reportedAt !== r.at || t.delivered === r.at) continue;
    if (r.to === "ended" ? t.state === "ended" : t.reported === r.to) reports.push({ ...r, task: t });
  }
  const m = openMission(s, lead);
  return { reports, open: m ? m.tasks.filter(t => t.state === "running").length : 0 };
}

// Einträge des Berichts bauen. child: der laufende Teilagent zum Bericht (fehlt bei beendeten oder fremden Fenstern, dann gilt
// das gespeicherte Fazit aus end_session),
// waiting: er wartet trotz "fertig" auf dich (offene Frage). Scheitert Fazit oder Frage, steht der Teilagent trotzdem drin.
export type ReportDeps = {
  child(r: Report): { id: string; waiting: boolean } | undefined;
  summary(id: string): Promise<{ lines: string[]; pr_url?: string }>;
  question(id: string): Promise<string | undefined>;
};
export function reportItems(rs: Report[], d: ReportDeps): Promise<ReportItem[]> {
  return Promise.all(rs.map(async r => {
    const child = r.to === "ended" ? undefined : d.child(r);
    const to = r.to === "done" && child?.waiting ? "blocked" : r.to;
    const s = child ? await d.summary(child.id).catch(() => null) : null;
    const q = to === "blocked" && child ? await d.question(child.id).catch(() => undefined) : undefined;
    // Ohne laufenden Teilagent (beendet, Fenster weg) zählt das Fazit, das er end_session mitgab
    const kept = r.task.summary ? r.task.summary.split("\n") : [];
    return { task: r.task, to, lines: s?.lines ?? kept, ...(s?.pr_url ? { pr: s.pr_url } : {}), ...(q ? { question: q } : {}) };
  }));
}

// Mehrere Agents nacheinander beenden; ein Fehler hält die übrigen nicht auf. Gibt die gescheiterten mit Grund zurück.
export async function endAll<T>(items: T[], end: (x: T) => Promise<unknown>): Promise<{ item: T; error: string }[]> {
  const failed: { item: T; error: string }[] = [];
  for (const x of items) {
    try { await end(x); } catch (e: any) { failed.push({ item: x, error: String(e?.message || e) }); }
  }
  return failed;
}
