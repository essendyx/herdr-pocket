// Web Push: VAPID-Schlüssel, Abos und Regeln, wann eine Nachricht rausgeht.
import { tr, type Lang } from "./i18n.ts";
import webpush from "web-push";
import { readJson, writeJson, STATE_DIR, type Settings } from "./store.ts";
import type { Status } from "./model.ts";

// status: neuer Zustand des Agents; waiting: so viele Agents warten gerade (Zähler am App-Symbol, Service Worker)
export type Payload = { title: string; body: string; pane: string; status?: Status; waiting?: number };
type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };
type Sender = (sub: Sub, data: string) => Promise<unknown>;

// Ruhezeit 22:00 bis 7:00: dann nur noch Freigaben
// muted: Agent stummgeschaltet, dann nur noch Freigaben
export function shouldNotify(to: Status, s: Settings, now: Date, muted = false): boolean {
  if (to === "blocked") return !!s.notify.blocked;
  if (muted || (to !== "done" && to !== "working")) return false;
  if (!s.notify[to]) return false;
  const h = now.getHours();
  return !(s.quiet && (h >= 22 || h < 7));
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
// Projekt und Status, nie Sitzungstitel. Nur bei "fertig" und mit Einstellung notify.detail ein Text: der KI-Einzeiler
// (summary), ohne ihn der Anfang der letzten Antwort (reply). Freigaben bleiben immer bei "Freigabe nötig".
export function pushPayload(a: { id: string; project: string }, to: Status, lang: Lang = "de", detail = false, reply = "", summary = ""): Payload {
  const p: Payload = { title: `${a.project} ${tr(PUSH_TEXT[to] || to, lang)}`, body: to === "blocked" ? tr("Freigabe nötig", lang) : "", pane: a.id, status: to };
  if (to === "done" && detail && summary) p.body = summary;
  else if (to === "done" && detail && reply) { const t = plainReply(reply); p.body = t.length > 160 ? t.slice(0, 159) + "…" : t; }
  return p;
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
export function oneLinerPrompt(project: string, ask: string, reply: string, lang: Lang = "de"): string {
  const cut = (s: string, n: number) => (s.length > n ? "…" + s.slice(-n) : s);
  return "Ein KI-Coding-Agent im Projekt \"" + project + "\" ist gerade fertig geworden.\n" +
    (ask ? "<auftrag>\n" + cut(plainReply(ask), 1500) + "\n</auftrag>\n" : "") +
    "<antwort>\n" + cut(plainReply(reply), 4000) + "\n</antwort>\n\n" +
    "Schreibe EINE kurze Zeile (höchstens 90 Zeichen) für eine Handy-Mitteilung: was konkret gemacht wurde oder herauskam. " +
    "Sprache: die des Chats, also die, in der Auftrag und Antwort geschrieben sind (im Zweifel die der Antwort), nicht die Sprache dieser Anweisung. " +
    "Ist sie nicht erkennbar, schreibe " + (lang === "en" ? "auf Englisch" : "auf Deutsch") + ". " +
    "Stellt der Agent eine Frage oder wartet auf eine Entscheidung, beginne mit \"Frage: \" (auf Englisch \"Question: \", sonst das Wort für Frage in der Sprache des Chats) und nenne die Frage knapp. " +
    "Nur die Zeile, ohne Einleitung, ohne Anführungszeichen, ohne Markdown, ohne Gedankenstriche.";
}
// Antwort der KI säubern: erste Zeile, Gedankenstriche zu Komma, Anführungszeichen weg, hart gekürzt
export function cleanOneLiner(s: string): string {
  let t = plainReply((s || "").trim().split("\n").find(l => l.trim()) || "").replace(/\s*[–—]\s*/g, ", ").replace(/^["'„“»«]+|["'„“»«]+$/g, "").trim();
  if (t.length > ONELINER_MAX) t = t.slice(0, ONELINER_MAX - 1).trimEnd() + "…";
  return t;
}
// run: fragt die KI; scheitert sie oder dauert zu lange, kommt "" zurück und die Mitteilung nimmt den Antwortanfang
export async function oneLiner(run: (prompt: string) => Promise<string>, project: string, ask: string, reply: string, lang: Lang = "de", timeoutMs = 25_000): Promise<string> {
  if (!reply.trim()) return "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = await Promise.race([run(oneLinerPrompt(project, ask, reply, lang)), new Promise<string>(r => { timer = setTimeout(() => r(""), timeoutMs); })]);
    return cleanOneLiner(out);
  } catch { return ""; } finally { clearTimeout(timer); }
}
