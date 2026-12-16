// Budget-Warnung je Agent: welchen Anteil des Wochenlimits eine einzelne Sitzung verbraucht, und eine Push-Nachricht,
// sobald er die Schwelle aus den Einstellungen erreicht (Vorgabe 5 %), während der Agent noch läuft. Je Sitzung und
// Schwelle nur einmal.
//
// Das Abo meldet den Verbrauch nur fürs ganze Konto (usage.ts: Prozent des Wochenfensters, ganze Zahlen). Der Anteil einer
// Sitzung ist deshalb geschätzt: Steigt der Wochenwert, wird der Anstieg auf die Sitzungen derselben Agent-Art verteilt,
// die seit dem letzten Anstieg gearbeitet haben. Gewicht bei Claude: Kosten zu API-Listenpreisen seit dem letzten Anstieg
// (cost.ts, samt Subagents); bei Codex, das keine Preise kennt: Arbeitszeit im Zustand "arbeitet". Hat keine Sitzung
// der App gearbeitet (Verbrauch etwa aus dem Browser), zählt der Anstieg für niemanden. Neues Wochenfenster oder anderes
// Konto: die Anteile beginnen wieder bei 0, gewarnte Schwellen bleiben gemerkt.
// Gespeichert in week-share.json im Zustandsordner (neue Datei, ältere Versionen lesen sie nicht).
import type { Agent } from "./model.ts";
import type { Usage } from "./usage.ts";
import { readJson, writeJson, STATE_DIR } from "./store.ts";
import { tr, type Lang } from "./i18n.ts";
import type { Payload } from "./push.ts";

export const WEEK_WARN_OPTS = [0, 2, 5, 10, 20];
export const DEFAULT_WEEK_WARN = 5;
export const weekWarnOf = (s: { weekWarn?: unknown }): number => {
  const n = Number(s.weekWarn);
  return s.weekWarn != null && WEEK_WARN_OPTS.includes(n) ? n : DEFAULT_WEEK_WARN;
};

export type Unit = "cost" | "time";
// key: Sitzung; last: letzter Messwert (Kosten); pend: Gewicht seit dem letzten Anstieg; share: geschätzter Anteil in Prozent
export type ShareSess = { key: string; kind: string; pane: string; project: string; share: number; last: number | null; pend: number; warned: number[]; seenAt: number };
export type ShareKind = { pct: number; resetsAt: number; acct: string };
export type ShareState = { kinds: Record<string, ShareKind>; sess: ShareSess[] };
// Ein Agent einer Art in diesem Schritt; measure: Gesamtkosten der Sitzung (nur bei unit cost), null = unbekannt
export type Worker = { key: string; pane: string; project: string; working: boolean; measure: number | null };

export const SAME_WINDOW_MS = 10 * 60_000;   // Codex meldet den Zeitpunkt des Zurücksetzens mit ein paar Sekunden Abweichung
export const SHARE_TTL = 8 * 86_400_000;
const MAX_GAP_MS = 120_000;                  // Lücke (Rechner schlief, App neu gestartet): höchstens 2 Minuten Arbeitszeit

export const emptyShare = (): ShareState => ({ kinds: {}, sess: [] });

// Ein Schritt für eine Agent-Art: Gewichte sammeln, einen Anstieg des Wochenwerts verteilen
export function shareStep(st: ShareState, kind: string, unit: Unit, u: Usage | null, acct: string, workers: Worker[], dtMs: number, now: number): void {
  const mine = () => st.sess.filter(s => s.kind === kind);
  for (const w of workers) {
    let s = st.sess.find(x => x.key === w.key);
    if (!s) { s = { key: w.key, kind, pane: w.pane, project: w.project, share: 0, last: null, pend: 0, warned: [], seenAt: now }; st.sess.push(s); }
    s.pane = w.pane; s.project = w.project; s.seenAt = now;
    if (unit === "cost") {
      if (w.measure == null) continue;
      if (s.last != null && w.measure > s.last) s.pend += w.measure - s.last;
      if (s.last == null || w.measure > s.last) s.last = w.measure;
    } else if (w.working && dtMs > 0) s.pend += Math.min(dtMs, MAX_GAP_MS) / 60_000;
  }
  const week = u?.week;
  if (!week) return;
  const k = st.kinds[kind];
  const newWindow = !k || Math.abs(k.resetsAt - week.resetsAt) >= SAME_WINDOW_MS || k.acct !== acct;
  if (newWindow || week.pct < k.pct) {
    // Neuer Ausgangsstand: was bisher gesammelt wurde, gehört zu keinem bekannten Anstieg
    for (const s of mine()) { s.pend = 0; if (newWindow) s.share = 0; }
    st.kinds[kind] = { pct: week.pct, resetsAt: week.resetsAt, acct };
    return;
  }
  if (week.pct === k.pct) return;
  const delta = week.pct - k.pct, total = mine().reduce((n, s) => n + s.pend, 0);
  if (total > 0) for (const s of mine()) { s.share += delta * s.pend / total; s.pend = 0; }
  k.pct = week.pct;
}

// Fällige Warnungen: laufende Sitzungen, deren Anteil die Schwelle erreicht und die dafür noch nicht gewarnt wurden
export function dueWarnings(st: ShareState, threshold: number, running: Set<string>): ShareSess[] {
  if (!(threshold > 0)) return [];
  return st.sess.filter(s => running.has(s.key) && s.share >= threshold && !s.warned.includes(threshold));
}

export function prune(st: ShareState, now: number): void {
  st.sess = st.sess.filter(s => now - s.seenAt < SHARE_TTL);
}

const pctText = (x: number, lang: Lang) => { const v = x >= 10 ? String(Math.round(x)) : (Math.round(x * 10) / 10).toString(); return lang === "de" ? v.replace(".", ",") : v; };
export function sharePayload(s: ShareSess, total: number, threshold: number, lang: Lang): Payload {
  const title = tr("{name}: {n} % des Wochenlimits", lang).replace("{name}", s.project).replace("{n}", String(threshold));
  const body = tr(s.kind === "codex" ? "Diese Sitzung hat etwa {x} % des Codex-Wochenlimits verbraucht (insgesamt {y} %)." : "Diese Sitzung hat etwa {x} % des Claude-Wochenlimits verbraucht (insgesamt {y} %).", lang)
    .replace("{x}", pctText(s.share, lang)).replace("{y}", String(total));
  return { title, body, pane: s.pane };
}

export function loadShare(dir = STATE_DIR): ShareState {
  const raw = readJson<any>("week-share.json", null, dir);
  const st = emptyShare();
  if (!raw || typeof raw !== "object") return st;
  if (raw.kinds && typeof raw.kinds === "object") for (const [k, v] of Object.entries<any>(raw.kinds))
    if (v && Number.isFinite(v.pct) && Number.isFinite(v.resetsAt)) st.kinds[k] = { pct: v.pct, resetsAt: v.resetsAt, acct: String(v.acct ?? "") };
  if (Array.isArray(raw.sess)) st.sess = raw.sess.filter((s: any) => s && typeof s.key === "string" && typeof s.kind === "string" && Number.isFinite(s.share) && Number.isFinite(s.seenAt))
    .map((s: any) => ({ key: s.key, kind: s.kind, pane: String(s.pane ?? ""), project: String(s.project ?? ""), share: s.share, last: Number.isFinite(s.last) ? s.last : null,
      pend: Number.isFinite(s.pend) ? s.pend : 0, warned: Array.isArray(s.warned) ? s.warned.filter((n: any) => Number.isFinite(n)) : [], seenAt: s.seenAt }));
  return st;
}

// ---------- Ablauf ----------
export type WeekShareDeps = {
  agents: () => Agent[];
  usage: (kind: string) => Usage | null;
  acct: (kind: string) => string;
  cost: (a: Agent) => Promise<number | null>;
  threshold: () => number;
  quiet: (a: Agent) => boolean;
  notify: (p: Payload) => Promise<unknown>;
  lang: () => Lang;
  log?: (a: Agent, text: string) => void;
  dir?: string;
};
export const SHARE_KINDS: Record<string, Unit> = { claude: "cost", codex: "time" };

export class WeekShare {
  st: ShareState;
  private last = 0;
  private savedAt = 0;
  private busy = false;
  private dirty = false;
  private wasWorking = new Set<string>();
  constructor(private d: WeekShareDeps) { this.st = loadShare(d.dir); }

  private save(now: number) { this.savedAt = now; try { writeJson("week-share.json", this.st, this.d.dir); } catch (e) { console.error("Wochenanteil speichern:", e); } }
  // Geschätzter Anteil einer Sitzung in Prozent (für die Oberfläche), null ohne Angabe
  shareOf(sessionId: string | null | undefined): number | null {
    const s = sessionId ? this.st.sess.find(x => x.key === sessionId) : null;
    return s ? Math.round(s.share * 10) / 10 : null;
  }

  async tick(now = Date.now()) {
    if (this.busy) return;
    this.busy = true;
    try { await this.run(now); } finally { this.busy = false; }
  }
  private async run(now: number) {
    const dt = this.last ? now - this.last : 0;
    this.last = now;
    const agents = this.d.agents().filter(a => a.sessionId && SHARE_KINDS[a.kind || "claude"]);
    const before = JSON.stringify(this.st);
    const working = new Set<string>();
    for (const [kind, unit] of Object.entries(SHARE_KINDS)) {
      const list = agents.filter(a => (a.kind || "claude") === kind);
      const u = this.d.usage(kind);
      const workers: Worker[] = [];
      for (const a of list) {
        const w = a.status === "working";
        if (w) working.add(a.id);
        // Kosten nur von Agents, die arbeiten oder eben noch gearbeitet haben (der Rest ändert sich nicht)
        const measure = unit === "cost" && (w || this.wasWorking.has(a.id)) ? await this.d.cost(a).catch(() => null) : null;
        workers.push({ key: a.sessionId!, pane: a.id, project: a.project, working: w, measure });
      }
      try { shareStep(this.st, kind, unit, u, this.d.acct(kind), workers, dt, now); } catch (e) { console.error("Wochenanteil:", e); }
    }
    this.wasWorking = working;
    const t = this.d.threshold();
    const running = new Map(agents.map(a => [a.sessionId!, a] as const));
    let warned = false;
    for (const s of dueWarnings(this.st, t, new Set(running.keys()))) {
      const a = running.get(s.key)!;
      // Ruhezeit oder stumm: später nachholen, solange die Sitzung läuft
      if (this.d.quiet(a)) continue;
      s.warned.push(t); warned = true;
      const total = this.d.usage(s.kind)?.week?.pct ?? 0;
      const p = sharePayload(s, total, t, this.d.lang());
      this.d.log?.(a, p.title);
      await this.d.notify(p);
    }
    prune(this.st, now);
    const changed = JSON.stringify(this.st) !== before;
    // Kostenstände ändern sich bei jeder Arbeit: höchstens jede Minute schreiben, Warnungen sofort
    this.dirty ||= changed;
    if (warned || (this.dirty && now - this.savedAt > 60_000)) { this.dirty = false; this.save(now); }
  }
}
