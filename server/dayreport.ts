// Tagesrückblick: am Tagesende (Uhrzeit wählbar) eine Zusammenfassung, was jeder Agent an dem Tag gemacht hat: Projekt,
// Aufgabe, Ergebnis, Offenes, Kosten. Kommt als Push, per Telegram, WhatsApp oder E-Mail (auch mehrere), standardmäßig aus.
// Reines Modul: Agents, Kosten, KI und Versand kommen von außen (main.ts). Der letzte Rückblick bleibt in der App lesbar.
import type { Lang } from "./i18n.ts";
import { addDays, dayKey, startOfDay } from "./costs.ts";
import { mapLimit } from "./brief.ts";
import { cut, noDashes, oneLine, prLink, sentences, summaryContext, type SumMsg, type SummaryInput } from "./mcpsummary.ts";
import { joinMarked, type Marked, type Span } from "./spans.ts";
import { TG_CHAT_RE } from "./integ.ts";
import { WA_CHAT_RE } from "./waid.ts";

// ---------- Einstellungen (day-report.json) ----------
export type Channel = "push" | "telegram" | "whatsapp" | "email";
export const CHANNELS: readonly Channel[] = ["push", "telegram", "whatsapp", "email"];
// Fehler beim Einschalten eines Kanals, der noch nicht eingerichtet ist
export const NOT_READY: Record<Channel, string> = { push: "Kein Gerät für Push angemeldet", telegram: "Telegram ist nicht eingerichtet", whatsapp: "WhatsApp ist nicht eingerichtet", email: "Kein Mailserver eingerichtet" };
// email: Empfänger, mit Komma getrennt; leer = Absenderadresse des Mailservers (Mail an sich selbst)
// tgChat: Telegram-Gruppe, leer = Standardgruppe (wie bei Aufträgen). waChat: ebenso für WhatsApp, Kennung des Chats aus server/whatsapp
export type DayReportSettings = { on: boolean; time: string; channels: Channel[]; email: string; tgChat: string; waChat: string };
export const DEFAULT_DAY_REPORT: DayReportSettings = { on: false, time: "21:00", channels: ["push"], email: "", tgChat: "", waChat: "" };
export class DayReportError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ADDR = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
export const addresses = (s: string) => s.split(/[\s,;]+/).filter(Boolean);
const pickChannels = (v: unknown): Channel[] => (Array.isArray(v) ? CHANNELS.filter(c => v.includes(c)) : []);
// Kanäle und Empfänger prüft auch der PR-Wächter so (prwatch.ts): clean für gelesene Dateien, merge für Anfragen der App
export const cleanChannels = (v: unknown): Channel[] => (Array.isArray(v) ? pickChannels(v) : [...DEFAULT_DAY_REPORT.channels]);
export const cleanEmail = (v: unknown): string => (typeof v === "string" && addresses(v).every(a => ADDR.test(a)) ? addresses(v).join(", ") : "");
export const cleanTgChat = (v: unknown): string => (typeof v === "string" && TG_CHAT_RE.test(v) ? v : "");
export function mergeTgChat(v: unknown): string {
  const s = String(v ?? "").trim();
  if (s && !TG_CHAT_RE.test(s)) throw new DayReportError(400, "Telegram-Gruppe ist ungültig");
  return s;
}
export const cleanWaChat = (v: unknown): string => (typeof v === "string" && WA_CHAT_RE.test(v) ? v : "");
export function mergeWaChat(v: unknown): string {
  const s = String(v ?? "").trim();
  if (s && !WA_CHAT_RE.test(s)) throw new DayReportError(400, "WhatsApp-Gruppe ist ungültig");
  return s;
}
export function mergeChannels(v: unknown): Channel[] {
  if (!Array.isArray(v) || v.some((c: unknown) => !CHANNELS.includes(c as Channel))) throw new DayReportError(400, "Unbekannter Kanal");
  return pickChannels(v);
}
export function mergeEmail(v: unknown): string {
  const list = addresses(String(v ?? ""));
  if (list.length > 10 || list.some(a => a.length > 254 || !ADDR.test(a))) throw new DayReportError(400, "E-Mail-Adresse ist ungültig");
  return list.join(", ");
}

// Gelesene Datei: Unbekanntes und Kaputtes fällt auf die Vorgabe zurück
export function cleanDayReport(raw: any): DayReportSettings {
  const d = DEFAULT_DAY_REPORT;
  return {
    on: raw?.on === true,
    time: typeof raw?.time === "string" && TIME.test(raw.time) ? raw.time : d.time,
    channels: cleanChannels(raw?.channels),
    email: cleanEmail(raw?.email), tgChat: cleanTgChat(raw?.tgChat), waChat: cleanWaChat(raw?.waChat),
  };
}
// Anfrage der App: nur genannte Felder ändern, Ungültiges ablehnen
export function mergeDayReport(prev: DayReportSettings, b: any): DayReportSettings {
  const next = { ...prev };
  if (typeof b?.on === "boolean") next.on = b.on;
  if (b?.time !== undefined) {
    if (typeof b.time !== "string" || !TIME.test(b.time)) throw new DayReportError(400, "Uhrzeit ist ungültig");
    next.time = b.time;
  }
  if (b?.channels !== undefined) next.channels = mergeChannels(b.channels);
  if (b?.email !== undefined) next.email = mergeEmail(b.email);
  if (b?.tgChat !== undefined) next.tgChat = mergeTgChat(b.tgChat);
  if (b?.waChat !== undefined) next.waChat = mergeWaChat(b.waChat);
  if (next.on && !next.channels.length) throw new DayReportError(400, "Mindestens einen Kanal wählen");
  return next;
}

// ---------- Zeitplan (Ortszeit des Servers) ----------
// Eine Uhrzeit vor 5 Uhr meint das Ende des Vortags. Verpasst (App aus, Update): bis zu 6 Stunden später nachholen.
export const NIGHT_HOUR = 5, LATE_MS = 6 * 3_600_000;
export function lastSlot(time: string, now: number): number {
  const [h, m] = time.split(":").map(Number);
  const at = (t: number) => { const d = new Date(t); d.setHours(h, m, 0, 0); return d.getTime(); };
  const today = at(now);
  return today <= now ? today : at(addDays(now, -1));
}
// Beginn des Tages, den ein Rückblick zu dieser Zeit beschreibt
export const reportDay = (at: number) => (new Date(at).getHours() < NIGHT_HOUR ? addDays(at, -1) : startOfDay(at));
// Fälliger Zeitpunkt oder null; handled: bis dahin ist alles erledigt
export function dueSlot(s: DayReportSettings, handled: number, now: number): number | null {
  if (!s.on) return null;
  const slot = lastSlot(s.time, now);
  return handled < slot && now - slot < LATE_MS ? slot : null;
}

// ---------- Inhalt ----------
export type DaySource = {
  session: string | null; project: string; kind: string; title: string;
  status: string;            // working, blocked, done, idle oder ended
  last: number;              // letzte Aktivität
  msgs: () => Promise<SumMsg[]>;
};
export type DayEntry = {
  project: string; kind: string; title: string; status: string;
  task: string; result: string; open: string; pr?: string;
  cost?: number; tokens?: number;    // Kosten nur bei Claude, sonst höchstens Token (Codex)
};
export type DayReport = { day: string; at: number; agents: DayEntry[]; cost: number };
export type DayCosts = { total: number; bySession: Map<string, number>; tokens: (session: string) => Promise<number | null> };
export type DayAsk = (s: DaySource, system: string, user: string, vars?: Span[]) => Promise<string>;

// Nur die Nachrichten des Tages; begann der Auftrag früher, steht die letzte Nachricht des Nutzers davor.
// Ohne Zeitangaben (manche Agents) zählt der ganze Verlauf. Leer: an dem Tag ist nichts passiert.
export function dayMsgs(msgs: SumMsg[], from: number, to: number): SumMsg[] {
  const at = (m: SumMsg) => (m.at ? Date.parse(m.at) : NaN);
  if (!msgs.some(m => Number.isFinite(at(m)))) return msgs;
  const day = msgs.filter(m => at(m) >= from && at(m) < to);
  if (!day.length || day[0].role === "user") return day;
  const before = msgs.slice(0, msgs.indexOf(day[0])).filter(m => m.role === "user" && m.text.trim()).at(-1);
  return before ? [before, ...day] : day;
}

export function dayPrompt(i: SummaryInput): Marked {
  return joinMarked([
    summaryContext(i), "",
    `Summarize this agent's day in ${i.lang === "en" ? "English" : "German"}. Answer with exactly these lines, one plain sentence of at most 25 words each:`,
    "TASK: what it was asked to do",
    "RESULT: what was achieved",
    "OPEN: what is unfinished or needs the user; leave this line out if nothing is open",
    "Do not mention the agent itself. No markdown, no dashes as punctuation, no introduction, no links.",
  ], "\n");
}
type Points = Pick<DayEntry, "task" | "result" | "open">;
// Antwort der KI; ohne Ergebniszeile ist sie unbrauchbar
export function parsePoints(s: string): Points | null {
  const get = (k: string) => cut(noDashes(oneLine(new RegExp("^[\\s*-]*" + k + "[\\s*]*:(.*)$", "im").exec(s)?.[1] || "")), 300);
  const p = { task: get("TASK"), result: get("RESULT"), open: get("OPEN") };
  if (/^(none|nothing|nichts|keine?|n\/a|-)\W*$/i.test(p.open)) p.open = "";
  return p.result ? p : null;
}
// Ohne KI: erste Nachricht des Nutzers und Anfang der letzten Antwort
export function extractPoints(msgs: SumMsg[]): Points {
  const ask = msgs.find(m => m.role === "user" && m.text.trim())?.text || "";
  const reply = msgs.filter(m => m.role === "assistant" && m.text.trim()).at(-1)?.text || "";
  return { task: noDashes(cut(oneLine(ask), 160)), result: noDashes(cut(sentences(oneLine(reply), 2), 260)), open: "" };
}

export const MAX_AI = 40;   // so viele Agents fasst die KI höchstens zusammen, der Rest kommt als Auszug
export async function buildDayReport(o: { sources: DaySource[]; from: number; to: number; now: number; lang: Lang; costs: DayCosts; ask: DayAsk | null }): Promise<DayReport> {
  const en = o.lang === "en";
  // Dieselbe Sitzung nur einmal (laufende stehen vorn), neueste Aktivität zuerst
  const seen = new Set<string>(), list: DaySource[] = [];
  for (const s of o.sources) {
    if (s.last < o.from || (s.session && seen.has(s.session))) continue;
    if (s.session) seen.add(s.session);
    list.push(s);
  }
  list.sort((a, b) => b.last - a.last);
  let asked = 0;
  const entries = await mapLimit(list, 3, async (s): Promise<DayEntry | null> => {
    const msgs = dayMsgs(await s.msgs().catch(() => []), o.from, o.to);
    if (!msgs.some(m => m.text.trim())) return null;
    let p: Points | null = null;
    if (o.ask && asked < MAX_AI) {
      asked++;
      const q = dayPrompt({ session: s.session || "", project: s.project, title: s.title, kind: s.kind, status: s.status, msgs, lang: o.lang });
      p = await o.ask(s, "You summarize the work of coding agents briefly and plainly.", q.text, q.vars).then(parsePoints).catch(() => null);
    }
    p ??= extractPoints(msgs);
    if (!p.open && s.status === "blocked") p.open = en ? "Waits for your answer." : "Wartet auf deine Antwort.";
    if (!p.open && s.status === "working") p.open = en ? "Still working." : "Arbeitet noch.";
    const cost = s.session ? o.costs.bySession.get(s.session) : undefined;
    const tokens = cost === undefined && s.session && s.kind === "codex" ? await o.costs.tokens(s.session).catch(() => null) : null;
    const pr = prLink(msgs);
    return { project: s.project, kind: s.kind, title: s.title, status: s.status, ...p, ...(pr ? { pr } : {}), ...(cost !== undefined ? { cost } : {}), ...(tokens ? { tokens } : {}) };
  });
  return { day: dayKey(o.from), at: o.now, agents: entries.filter((e): e is DayEntry => !!e), cost: o.costs.total };
}

// ---------- Darstellung ----------
const KIND: Record<string, string> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "OpenCode" };
const loc = (l: Lang) => (l === "en" ? "en-US" : "de-DE");
export const usd = (x: number, l: Lang) => {
  const n = x.toLocaleString(loc(l), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return l === "en" ? "$" + n : n + " $";
};
export function dayTitle(r: DayReport, l: Lang): string {
  const d = new Date(r.day + "T12:00:00").toLocaleDateString(loc(l), { weekday: "long", day: "numeric", month: "long" });
  return (l === "en" ? "Daily review, " : "Tagesrückblick, ") + d;
}
export function dayHead(r: DayReport, l: Lang): string {
  const en = l === "en", n = r.agents.length, wait = r.agents.filter(a => a.status === "blocked").length;
  return [n + (n === 1 ? " Agent" : " Agents"), ...(wait ? [wait + (en ? " waiting for you" : wait === 1 ? " wartet auf dich" : " warten auf dich")] : []), ...(r.cost >= 0.005 ? [usd(r.cost, l)] : [])].join(", ");
}
function costLine(a: DayEntry, l: Lang): string {
  if (a.cost !== undefined) return usd(a.cost, l);
  if (a.tokens) return a.tokens.toLocaleString(loc(l)) + (l === "en" ? " tokens" : " Token");
  return l === "en" ? "not available" : "keine Angabe";
}
// Ganzer Text: mit md für Telegram und die App (Markdown), sonst schlicht für die E-Mail
export function dayText(r: DayReport, l: Lang, md: boolean): string {
  const en = l === "en", b = (s: string) => (md ? "**" + s.replace(/\*/g, "") + "**" : s);
  const out = [b(dayTitle(r, l)), dayHead(r, l)];
  for (const a of r.agents) {
    out.push("", b(a.project) + " (" + (KIND[a.kind] || a.kind) + ")" + (a.title && a.title !== a.project ? ": " + noDashes(a.title) : ""));
    if (a.task) out.push((en ? "Task: " : "Aufgabe: ") + a.task);
    if (a.result) out.push((en ? "Result: " : "Ergebnis: ") + a.result);
    if (a.open) out.push((en ? "Open: " : "Offen: ") + a.open);
    if (a.pr) out.push("PR: " + a.pr);
    out.push((en ? "Cost: " : "Kosten: ") + costLine(a, l));
  }
  if (r.cost >= 0.005) out.push("", en ? "Cost: Claude at API list prices, not billed with a subscription." : "Kosten: Claude zu API-Listenpreisen, mit Abo nicht abgerechnet.");
  return out.join("\n");
}
// Push: kurze Zeile je Agent, höchstens max Zeichen (Mitteilungen fassen insgesamt rund 4 KB)
export function dayPush(r: DayReport, l: Lang, max = 700): { title: string; body: string } {
  const lines = [dayHead(r, l)];
  for (const [i, a] of r.agents.entries()) {
    const line = a.project + ": " + cut(a.open && a.status === "blocked" ? a.open : a.result || a.task || a.title, 110);
    if (lines.join("\n").length + line.length > max) { lines.push("+ " + (r.agents.length - i) + (l === "en" ? " more" : " weitere")); break; }
    lines.push(line);
  }
  return { title: dayTitle(r, l), body: lines.join("\n") };
}

// ---------- Ablauf ----------
export type Sent = { channel: Channel; error?: string };
// report.agents leer: an dem Tag war nichts, dann wird nichts verschickt
export type DayState = { handled: number; report?: DayReport; sent?: Sent[]; error?: string };
export type DayReporterDeps = {
  settings: () => DayReportSettings; state: DayState; save: (s: DayState) => void;
  build: (from: number, to: number, now: number) => Promise<DayReport>;
  send: Record<Channel, (r: DayReport) => Promise<void>>;
  hold?: () => boolean; now?: () => number;
};
export class DayReporter {
  state: DayState;
  running = false;
  constructor(private d: DayReporterDeps) { this.state = d.state; }
  private now() { return (this.d.now || Date.now)(); }
  private set(s: DayState) { this.state = s; this.d.save(s); }

  // Eingeschaltet oder Uhrzeit geändert: eine heute schon vergangene Uhrzeit nicht sofort nachholen
  rearm() { this.set({ ...this.state, handled: this.now() }); }

  async tick(): Promise<void> {
    if (this.running || this.d.hold?.()) return;
    const slot = dueSlot(this.d.settings(), this.state.handled, this.now());
    if (slot !== null) await this.run(slot);
  }
  // Zuerst abhaken, dann arbeiten: ein Absturz mittendrin verschickt nichts doppelt
  async run(slot = this.now()): Promise<void> {
    if (this.running) throw new DayReportError(409, "Der Tagesrückblick wird gerade erstellt");
    this.running = true;
    try {
      this.set({ ...this.state, handled: Math.max(this.state.handled, slot) });
      const from = reportDay(slot), now = this.now();
      const report = await this.d.build(from, Math.min(addDays(from, 1), now + 1), now);
      const sent: Sent[] = !report.agents.length ? [] : await Promise.all(this.d.settings().channels.map(async channel => {
        try { await this.d.send[channel](report); return { channel }; }
        catch (e: any) { return { channel, error: String(e?.message || e).slice(0, 200) }; }
      }));
      this.set({ handled: this.state.handled, report, sent });
    } catch (e: any) {
      this.set({ ...this.state, error: String(e?.message || e).slice(0, 200) });
    } finally { this.running = false; }
  }
}
