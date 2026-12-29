// Web Push: VAPID-Schlüssel, Abos und Regeln, wann eine Nachricht rausgeht.
import { tr, type Lang } from "./i18n.ts";
import webpush from "web-push";
import { readJson, writeJson, STATE_DIR, type Settings } from "./store.ts";
import type { Status } from "./model.ts";
import { mark, v, type Marked, type Span } from "./spans.ts";

// status: neuer Zustand des Agents; waiting: so viele Agents warten gerade (Zähler am App-Symbol, Service Worker)
// hash/actions: offene Freigabe, die der Service Worker per Knopf direkt beantworten kann (action "opt:<Nummer>")
// budget: Kostendeckel erreicht (Zeitpunkt), Knöpfe "budget:more" und "budget:raise" (waechter.ts)
// view: beim Antippen diese Ansicht öffnen statt eines Agents
// tag: eigene Kennung der Mitteilung (sonst das Fenster), damit sie eine andere desselben Agents nicht ersetzt
export type PushAction = { action: string; title: string };
export type Payload = { title: string; body: string; pane: string; status?: Status; waiting?: number; hash?: string; actions?: PushAction[]; tag?: string; view?: "dayreport" | "prwatch" | "whatsapp"; budget?: number };
type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };
type Sender = (sub: Sub, data: string) => Promise<unknown>;

// Ruhezeit in vollen Stunden, Ortszeit des Servers; Standard 22:00 bis 7:00, über Mitternacht erlaubt
export const QUIET_FROM = 22, QUIET_TO = 7;
const hourOr = (v: unknown, d: number) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 23 ? (v as number) : d);
export function quietHours(s: Pick<Settings, "quietFrom" | "quietTo">): { from: number; to: number } {
  return { from: hourOr(s.quietFrom, QUIET_FROM), to: hourOr(s.quietTo, QUIET_TO) };
}
// Gleicher Beginn und Ende heißt: keine Ruhezeit
export function inQuiet(s: Pick<Settings, "quiet" | "quietFrom" | "quietTo">, now: Date): boolean {
  if (!s.quiet) return false;
  const { from, to } = quietHours(s), h = now.getHours();
  if (from === to) return false;
  return from < to ? h >= from && h < to : h >= from || h < to;
}

// In der Ruhezeit nur noch Freigaben (mit quietAll auch die nicht)
// muted: Agent stummgeschaltet, dann nur noch Freigaben; projectMuted: Projekt stummgeschaltet, dann gar nichts
export function shouldNotify(to: Status, s: Settings, now: Date, muted = false, projectMuted = false): boolean {
  if (projectMuted) return false;
  if (to === "blocked") return !!s.notify.blocked && !(s.quietAll && inQuiet(s, now));
  if (muted || (to !== "done" && to !== "working")) return false;
  if (!s.notify[to]) return false;
  return !inQuiet(s, now);
}

// Entprellen: eine Mitteilung geht erst raus, wenn der Zustand eine Weile steht (Freigaben kurz, sonst länger).
// Jeder Statuswechsel des Agents verwirft die geplante. Derselbe Zustand mit demselben Schlüssel (Freigabe: Hash
// des Dialogs) kommt innerhalb von repeatMs nicht noch einmal, auch wenn der Agent dazwischen kurz weg war.
export const PUSH_DELAY: Partial<Record<Status, number>> = { blocked: 2_500, done: 8_000, working: 8_000 };
export class PushDebounce {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private last = new Map<string, { to: Status; key: string; at: number }>();
  constructor(private delays: Partial<Record<Status, number>> = PUSH_DELAY, private repeatMs = 45_000, private now = () => Date.now()) {}
  // Statuswechsel: geplante Mitteilung des Agents verwerfen
  cancel(pane: string) {
    const t = this.timers.get(pane);
    if (t) { clearTimeout(t); this.timers.delete(pane); }
  }
  pending(pane: string) { return this.timers.has(pane); }
  // fire liefert den Schlüssel der gesendeten Mitteilung oder null (nichts gesendet, z. B. Zustand schon wieder anders)
  schedule(pane: string, to: Status, fire: () => Promise<string | null> | string | null) {
    this.cancel(pane);
    const t = setTimeout(() => {
      this.timers.delete(pane);
      void Promise.resolve().then(fire).then(key => { if (key !== null) this.last.set(pane, { to, key, at: this.now() }); }).catch(e => console.error("Push:", e));
    }, this.delays[to] ?? 5_000);
    this.timers.set(pane, t);
  }
  // Gerade erst dasselbe gemeldet?
  recent(pane: string, to: Status, key: string): boolean {
    const l = this.last.get(pane);
    return !!l && l.to === to && l.key === key && this.now() - l.at < this.repeatMs;
  }
  forget(keep: Set<string>) { for (const k of [...this.last.keys()]) if (!keep.has(k)) this.last.delete(k); }
}

// Fragen, die herdr nicht als "wartet" meldet (Claude Code 2.1.346 meldet "fertig", Codex nach dem Plan): die App sieht selbst
// auf dem Bildschirm nach. Erscheint eine, gilt der Agent als wartend und bekommt eine Mitteilung wie bei einer Freigabe.
// Teilfragen (neuer Hash, Frage weiter offen) melden nicht erneut. quietUntil: nach dem Start schon offene nicht melden.
export class HiddenQuestions {
  private open = new Map<string, string>();
  constructor(private quietUntil = 0, private now = () => Date.now()) {}
  // true = Frage gerade erschienen, melden
  update(pane: string, herdrBlocked: boolean, hash: string | null): boolean {
    if (herdrBlocked || !hash) { this.open.delete(pane); return false; }
    const had = this.open.has(pane);
    this.open.set(pane, hash);
    return !had && this.now() >= this.quietUntil;
  }
  has(pane: string) { return this.open.has(pane); }
  keepOnly(panes: string[]) {
    const keep = new Set(panes);
    for (const k of [...this.open.keys()]) if (!keep.has(k)) this.open.delete(k);
  }
  // Status wie ihn die App zeigt
  status<A extends { id: string; status: Status }>(a: A): Status {
    return a.status !== "blocked" && this.open.has(a.id) ? "blocked" : a.status;
  }
}

// Status eines Agents für App, Mitteilungen und MCP. maybe: lookForQuestion meinte, eine Frage könnte offen sein (offenes Werkzeug
// im Verlauf, Codex fertig). Das allein heißt nicht "wartet": viele fertige Agents haben ein offenes Werkzeug oder Codex als Art.
// Wartend nur, wenn herdr "wartet" meldet oder die Frage wirklich auf dem Bildschirm steht (HiddenQuestions).
export function shownStatus<A extends { id: string; status: Status }>(a: A, maybe: boolean, q: HiddenQuestions): Status {
  return maybe ? q.status(a) : a.status;
}

export class PushHub {
  private subs: Sub[];
  constructor(private dir = STATE_DIR, private send: Sender = (sub, data) => webpush.sendNotification(sub, data, { TTL: 3600 })) {
    this.subs = readJson<Sub[]>("push-subs.json", [], dir);
  }
  count() { return this.subs.length; }
  subscribe(sub: Sub) {
    if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) throw new Error("Ungültiges Abo");
    this.subs = this.subs.filter(s => s.endpoint !== sub.endpoint).concat([{ endpoint: sub.endpoint, keys: sub.keys }]);
    writeJson("push-subs.json", this.subs, this.dir);
  }
  async notifyAll(p: Payload) {
    const data = JSON.stringify(p);
    const gone: string[] = [];
    await Promise.all(this.subs.map(s => this.send(s, data).catch((e: any) => {
      if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.endpoint);
      else console.error("Push fehlgeschlagen:", e?.statusCode || e?.message);
    })));
    if (gone.length) {
      this.subs = this.subs.filter(s => !gone.includes(s.endpoint));
      writeJson("push-subs.json", this.subs, this.dir);
    }
  }
}

const PUSH_TEXT: Record<string, string> = { blocked: "wartet auf dich", done: "ist fertig", working: "arbeitet" };
// Titel: Projekt und Status. Freigaben bringen Agent-Titel und Frage über blockedPayload. Nur bei "fertig" und mit Einstellung notify.detail ein Text: der KI-Einzeiler
// (summary), ohne ihn der Anfang der letzten Antwort (reply). Freigaben bleiben immer bei "Freigabe nötig".
export function pushPayload(a: { id: string; project: string }, to: Status, lang: Lang = "de", detail = false, reply = "", summary = ""): Payload {
  const p: Payload = { title: `${a.project} ${tr(PUSH_TEXT[to] || to, lang)}`, body: to === "blocked" ? tr("Freigabe nötig", lang) : "", pane: a.id, status: to };
  if (to === "done" && detail && summary) p.body = summary;
  else if (to === "done" && detail && reply) { const t = plainReply(reply); p.body = t.length > 160 ? t.slice(0, 159) + "…" : t; }
  return p;
}

// Offene Freigabe oder Frage, wie actions.dialog sie liefert (Ausschnitt)
export type PushDialog = { hash: string; kind: string; title: string; question: string; detail: string; options: string[]; freeText: number | null; multi?: boolean; input?: boolean };
const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);
// Antwort-Knöpfe: Browser zeigen meist nur zwei. Bei Freigaben mit mehr Optionen die erste und die letzte (Ja, Nein),
// bei Fragen mit mehr als zwei Optionen keine (sonst fehlt eine Wahl), ebenso bei Mehrfachauswahl und getippten Antworten.
export function pushActions(d: PushDialog | null): PushAction[] {
  if (!d || d.multi || d.input) return [];
  const opts = d.options.map((label, i) => ({ n: i + 1, label })).filter(o => o.n !== d.freeText && o.label.trim());
  const pick = opts.length <= 2 ? opts : d.kind === "question" ? [] : [opts[0], opts[opts.length - 1]];
  return pick.map(o => ({ action: "opt:" + o.n, title: clip(plainReply(o.label), 40) }));
}
// Freigabe: Projekt im Titel, im Text Agent-Titel und Frage; ask (Einstellung notify.ask) aus heißt nur "Freigabe nötig".
// buttons (notify.buttons): Antwort-Knöpfe, aber nur wenn Befehl und Frage ganz in der Mitteilung stehen, sonst könnte
// das Entscheidende hinter dem "…" stehen und jemand gibt blind frei.
export const ASK_DETAIL_MAX = 140, ASK_BODY_MAX = 240;
export function blockedPayload(a: { id: string; project: string; title?: string }, d: PushDialog | null, lang: Lang = "de", ask = true, buttons = true): Payload {
  const p = pushPayload(a, "blocked", lang);
  if (!ask) return p;
  const agent = plainReply(a.title || "");
  const detail = plainReply(d?.detail || "");
  const q = d ? [plainReply(d.title || ""), clip(detail, ASK_DETAIL_MAX), plainReply(d.question || "")].filter(Boolean) : [];
  const text = [agent && agent !== a.project ? agent : "", ...q].filter(Boolean).join("\n");
  if (!q.length) { if (agent) p.body = clip(agent, 120) + "\n" + tr("Freigabe nötig", lang); return p; }
  p.body = clip(text, ASK_BODY_MAX);
  const whole = detail.length <= ASK_DETAIL_MAX && text.length <= ASK_BODY_MAX;
  const actions = buttons && whole ? pushActions(d) : [];
  if (d && actions.length) { p.hash = d.hash; p.actions = actions; }
  return p;
}

// Von einem Plugin angehaltene Nachricht (cache-tax bei kaltem Cache): Projekt im Titel, im Text Agent-Titel und was los ist
export function heldPayload(a: { id: string; project: string; title?: string }, what: string, lang: Lang = "de"): Payload {
  const p = pushPayload(a, "blocked", lang);
  const agent = plainReply(a.title || "");
  p.body = clip([agent && agent !== a.project ? agent : "", tr(what, lang)].filter(Boolean).join("\n"), ASK_BODY_MAX);
  return p;
}

// Plan eines Leitagents wartet auf deine Freigabe: Projekt im Titel, im Text Ziel (gekürzt) und Zahl der Teilaufgaben. Keine
// Knöpfe, entschieden wird in der Karte im Chat; Antippen öffnet den Leitagent. Übersetzt werden nur die festen Teile, nie das Ziel.
// Zustand blocked wie bei einer Freigabe: der Service Worker meldet einen neuen Vorschlag erneut (renotify); die Zahl am
// App-Symbol (waiting) setzt main.ts dazu.
export const PLAN_GOAL_MAX = 120;
export function planPayload(a: { id: string; project: string; title: string }, goal: string, count: number, lang: Lang): { title: string; body: string; pane: string; tag: string; status: "blocked" } {
  const n = tr(count === 1 ? "{n} Teilaufgabe" : "{n} Teilaufgaben", lang).replace("{n}", String(count));
  return { title: a.project, body: tr("Plan wartet auf Freigabe", lang) + ": " + clip(plainReply(goal), PLAN_GOAL_MAX) + " (" + n + ")", pane: a.id, tag: "plan:" + a.id, status: "blocked" };
}

// Wartende Agents nach dem Wechsel von pane auf to; zählt pane genau einmal, auch wenn der Schnappschuss noch den alten Stand hat
export function waitingCount(agents: { id: string; status: string }[], pane: string, to: Status): number {
  return agents.filter(x => x.id !== pane && x.status === "blocked").length + (to === "blocked" ? 1 : 0);
}

// VAPID-Schlüssel einmal erzeugen und behalten
// subject: https-Adresse der App (oder mailto:), Pflicht für Web Push
export function setupVapid(subject: string): string {
  let k = readJson<{ publicKey: string; privateKey: string } | null>("vapid.json", null);
  if (!k) { k = webpush.generateVAPIDKeys(); writeJson("vapid.json", k); }
  webpush.setVapidDetails(subject, k.publicKey, k.privateKey);
  return k.publicKey;
}

// Markdown grob zu Klartext für eine Mitteilung: Codeblöcke weg, Links als Text, Auszeichnung und Zeilenumbrüche weg
export function plainReply(md: string): string {
  return md.replace(/```[\s\S]*?(```|$)/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_~>#|]/g, "").replace(/\s+/g, " ").trim();
}

// KI-Einzeiler für "fertig": was gemacht wurde und ob eine Frage offen ist, kurz genug für den Sperrbildschirm
export const ONELINER_MAX = 110;
export const oneLinerPrompt = (project: string, ask: string, reply: string, lang: Lang = "de"): string => oneLinerMarked(project, ask, reply, lang).text;
export function oneLinerMarked(project: string, ask: string, reply: string, lang: Lang = "de"): Marked {
  const cut = (s: string, n: number) => (s.length > n ? "…" + s.slice(-n) : s);
  return mark("Ein KI-Coding-Agent im Projekt \"", v("projekt", project), "\" ist gerade fertig geworden.\n",
    ...(ask ? ["<auftrag>\n", v("auftrag", cut(plainReply(ask), 1500)), "\n</auftrag>\n"] : []),
    "<antwort>\n", v("antwort", cut(plainReply(reply), 4000)), "\n</antwort>\n\n" +
    "Schreibe EINE kurze Zeile (höchstens 90 Zeichen) für eine Handy-Mitteilung: was konkret gemacht wurde oder herauskam. " +
    "Sprache: die des Chats, also die, in der Auftrag und Antwort geschrieben sind (im Zweifel die der Antwort), nicht die Sprache dieser Anweisung. " +
    "Ist sie nicht erkennbar, schreibe " + (lang === "en" ? "auf Englisch" : "auf Deutsch") + ". " +
    "Stellt der Agent eine Frage oder wartet auf eine Entscheidung, beginne mit \"Frage: \" (auf Englisch \"Question: \", sonst das Wort für Frage in der Sprache des Chats) und nenne die Frage knapp. " +
    "Nur die Zeile, ohne Einleitung, ohne Anführungszeichen, ohne Markdown, ohne Gedankenstriche.");
}
// Antwort der KI säubern: erste Zeile, Gedankenstriche zu Komma, Anführungszeichen weg, hart gekürzt
export function cleanOneLiner(s: string): string {
  let t = plainReply((s || "").trim().split("\n").find(l => l.trim()) || "").replace(/\s*[–—]\s*/g, ", ").replace(/^["'„“»«]+|["'„“»«]+$/g, "").trim();
  if (t.length > ONELINER_MAX) t = t.slice(0, ONELINER_MAX - 1).trimEnd() + "…";
  return t;
}
// run: fragt die KI; scheitert sie oder dauert zu lange, kommt "" zurück und die Mitteilung nimmt den Antwortanfang
export async function oneLiner(run: (prompt: string, vars: Span[]) => Promise<string>, project: string, ask: string, reply: string, lang: Lang = "de", timeoutMs = 25_000): Promise<string> {
  if (!reply.trim()) return "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const p = oneLinerMarked(project, ask, reply, lang);
    const out = await Promise.race([run(p.text, p.vars), new Promise<string>(r => { timer = setTimeout(() => r(""), timeoutMs); })]);
    return cleanOneLiner(out);
  } catch { return ""; } finally { clearTimeout(timer); }
}
