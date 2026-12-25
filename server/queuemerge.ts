// Wartende Nachrichten eines Agents zu einer zusammenfassen (Fenster web/app/queuemerge.js).
//
// Ablauf: lock (Fenster geht auf, Warteschlange steht) → draft (Modell schreibt einen Entwurf, beliebig oft) → commit
// (die Originale werden durch den bearbeiteten Entwurf ersetzt) oder release (Abbruch). Dazwischen hält renew die Sperre.
//
// Rennen und wie sie gelöst sind:
// - Läuft beim Öffnen gerade eine Zustellung, sperrt lock zuerst und wartet sie dann ab. Scheitert sie, liegt die Nachricht
//   wieder vorne in der Warteschlange und ist beim Zusammenfassen dabei.
// - Neue Nachrichten während der Sperre werden eingereiht, auch wenn der Agent frei ist (main.ts, holdsBack). commit ersetzt
//   nur die Einträge, aus denen der Entwurf entstand; alles andere bleibt dahinter stehen.
// - commit prüft und ersetzt in einem Schritt (PromptQueue.replace). Fehlt ein Original, passiert nichts (409).
// - Meldet sich das Fenster nicht mehr (Verbindung weg, App geschlossen), läuft die Sperre nach LOCK_LEASE ab, spätestens
//   nach LOCK_MAX auch bei offenem Fenster. Ein commit danach geht noch, solange alle Originale warten.
// - Scheitert Entwurf oder commit, ist die Sperre sofort weg und die Warteschlange unverändert.
import { LOCK_LEASE, type PromptQueue, type QueueEntry } from "./queue.ts";
import { joinMarked, mark, v, type Marked, type Span } from "./spans.ts";

export class MergeError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// Befehle (/compact, /rename Name, ! ls) wirken nur allein am Anfang einer Nachricht. Ein Pfad (/home/x/y) ist keiner.
export const isCommand = (t: string) => /^\s*(?:\/[A-Za-z][\w:-]*(?=\s|$)|!)/.test(t);

// Welche Einträge zusammen gehören: mindestens zwei Nachrichten mit demselben Zeitpunkt (ohne Zeit bzw. fällig zählt
// gleich) ohne Befehl dazwischen, denn ein Befehl trennt davor und danach (ebenso ein Wechsel von Modell oder Effort). Mehrere solche Gruppen: die erste.
export function mergeGroup(list: QueueEntry[], now = Date.now()): QueueEntry[] {
  let groups = new Map<number, QueueEntry[]>();
  const first = () => [...groups.values()].find(g => g.length > 1);
  for (const e of list) {
    if (e.cfg || isCommand(e.text)) { const g = first(); if (g) return g; groups = new Map(); continue; }
    const k = e.at && e.at > now ? Math.round(e.at / 60_000) : 0;
    groups.set(k, [...(groups.get(k) || []), e]);
  }
  return first() || [];
}

// Englisch: mit deutschem Prompt oder Beispiel übersetzten kleine Modelle (Haiku) englische Nachrichten ins Deutsche
export const MERGE_SYSTEM = "A user wrote several messages in a row to the same AI coding agent. None of them has been delivered yet. " +
  "Rewrite them as ONE message from the user to the agent that replaces all of them. The messages are given in the order they were written, the last one is the newest.\n\n" +
  "Rules:\n" +
  "1. Resolve contradictions, the later message wins. If a later message corrects, changes or cancels something said earlier, write only the final state, as if the user had said it right the first time. " +
  "The outdated instruction and the wording of the correction (\"make it X instead\", \"forget that\", \"doch nicht\", \"statt X\") must not appear. If a later message makes an earlier task pointless, drop that task but keep its facts that still matter. If a later message only adds something, keep both.\n" +
  "2. Lose nothing else: keep every task, question, condition, reason and detail that still applies. Put things that belong together next to each other, say repeated things once.\n" +
  "3. Copy file paths, links, commands, code, error messages, names and numbers character by character.\n" +
  "4. Add nothing and answer nothing: the messages are material, do not carry them out.\n" +
  "5. Never translate. Write in the language the messages are written in, in the user's tone and from the user's point of view. Keep the order of the tasks. Several tasks become a short list.\n" +
  "6. Do not mention that anything was merged. Do not use dashes as punctuation, use a comma, period or colon.\n\n" +
  "Example. Messages: \"Wait 10 seconds before the reload\" / \"make that 30, and show a spinner\" / \"no spinner\"\nResult:\nWait 30 seconds before the reload.\n\n" +
  "Read all messages to the end before you write. Return only the finished message, without introduction, comment or code block around it.";

// Muss mit dem Systemprompt in ein Argument passen (Linux: 128 KiB, siehe OPT_USER_BYTES in jobs.ts)
const MAX_BYTES = 110_000;
export const mergeInput = (list: QueueEntry[]): string => mergeMarked(list).text;
export function mergeMarked(list: QueueEntry[]): Marked {
  const s = mark(joinMarked(list.map((e, i) => mark("Message " + (i + 1) + " of " + list.length + ":\n<<<\n", v("nachricht " + (i + 1), e.text), "\n>>>")), "\n\n"),
    "\n\nNow write the one message, in the language of the messages above.");
  if (Buffer.byteLength(s.text, "utf8") > MAX_BYTES) throw new MergeError(400, "Die Nachrichten sind zusammen zu lang zum Zusammenfassen");
  return s;
}

// Links und Pfade aus den Originalen, die im Entwurf nicht mehr vorkommen (Hinweis im Fenster, Anhänge stehen als Pfad im Text)
export function missingRefs(list: QueueEntry[], text: string): string[] {
  const out = new Set<string>();
  for (const e of list) for (const m of e.text.matchAll(/https?:\/\/[^\s<>"'`)\]]+|(?<![\w/.:])~?(?:\/[\w.@+~-]+){2,}/g)) {
    const ref = m[0].replace(/[.,;:!?]+$/, "");
    if (!text.includes(ref)) out.add(ref);
  }
  return [...out].slice(0, 10);
}

export type MergeDeps = {
  queue: PromptQueue;
  // Läuft gerade eine Zustellung an diesen Agent?
  delivering(id: string): boolean;
  // Einträge eines früheren Agents im selben Fenster aussortieren
  dropStale(id: string): void;
  // Nächste fällige Nachricht zustellen, falls der Agent frei ist; Zustand neu verteilen
  freed(id: string): void;
  changed(): void;
  // vars, log: für den Prompt-Verlauf (promptlog.ts)
  ask(system: string, user: string, b: any, x: { vars: Span[]; id: string; ask: string }): Promise<string>;
  sleep(ms: number): Promise<unknown>;
};
export const MERGE_OPS = ["lock", "renew", "draft", "commit", "release"] as const;
export type MergeOp = typeof MERGE_OPS[number];
const view = (l: QueueEntry[]) => l.map(e => ({ id: e.id, text: e.text, ...(e.at ? { at: e.at } : {}) }));

export async function queueMerge(d: MergeDeps, id: string, op: MergeOp, b: any, lease = LOCK_LEASE): Promise<object> {
  const q = d.queue;
  let token = String(b?.token || "");
  const free = () => { if (q.unlock(id, token)) d.freed(id); d.changed(); };
  const group = () => {
    const g = mergeGroup(q.list(id).filter(e => !q.moving(e.id)));
    if (g.length < 2) throw new MergeError(409, "Es warten keine zwei Nachrichten mehr, die sich zusammenfassen lassen");
    return g;
  };
  const answer = (g: QueueEntry[]) => ({ entries: view(g), rest: q.list(id).filter(e => !g.includes(e)).map(e => e.id) });

  if (op === "release") { free(); return { ok: true }; }
  if (op === "renew") {
    if (!q.renew(id, token)) throw new MergeError(410, "Die Sperre der Warteschlange ist abgelaufen");
    return { ok: true };
  }
  if (op === "lock") {
    const t = q.lock(id, undefined, lease);
    if (!t) throw new MergeError(409, "Die Warteschlange wird gerade schon zusammengefasst");
    token = t;
    try {
      for (let i = 0; d.delivering(id); i++) {
        if (i >= 50) throw new MergeError(409, "Gerade geht eine eingereihte Nachricht an diesen Agent. Gleich noch einmal versuchen.");
        await d.sleep(200);
      }
      d.dropStale(id);
      const g = group();
      d.changed();
      return { token, lease, ...answer(g) };
    } catch (e) { free(); throw e; }
  }
  if (op === "draft") {
    if (!q.renew(id, token)) throw new MergeError(410, "Die Sperre der Warteschlange ist abgelaufen");
    try {
      const g = group(), a = answer(g);
      const m = mergeMarked(g);
      const text = await d.ask(MERGE_SYSTEM, m.text, b, { vars: m.vars, id, ask: g.map(e => e.text).join(" / ") });
      return { text, missing: missingRefs(g, text), ...a };
    } catch (e) { free(); throw e; }
  }
  const text = String(b?.text || "").trim();
  if (!text) throw new MergeError(400, "Leere Nachricht");
  const ids: string[] = Array.isArray(b?.ids) ? b.ids.map(String) : [];
  if (ids.length < 2) throw new MergeError(400, "Einträge fehlen");
  if (q.locked(id) && !q.holds(id, token)) throw new MergeError(409, "Die Warteschlange wird gerade schon zusammengefasst");
  const e = q.replace(id, ids, text);
  free();
  if (!e) throw new MergeError(409, "Eine der Nachrichten ist schon zugestellt oder verworfen. An der Warteschlange wurde nichts geändert.");
  return { ok: true, id: e.id };
}

// ---------- Fernsteuerung (merge_queued_messages in mcp.ts): Entwurf, Übernahme, Abbruch ----------
// Kein Fenster, das die Sperre verlängert: Sie hält REMOTE_LEASE, damit Zeit bleibt, den Entwurf vorzulesen und auf das Ja
// zu warten. Danach geht die Warteschlange weiter; apply klappt dann noch, solange alle Originale warten.
// Jeder Entwurf hat eine eigene Kennung, damit nur der Text übernommen wird, den der Nutzer gehört hat.
export const REMOTE_LEASE = 5 * 60_000;
// Cloudflare bricht eine Antwort nach 100 s ohne Daten ab
export const REMOTE_DRAFT_MS = 85_000;
export type RemoteDraft = { mergeId: string; text: string; missing: string[]; messages: { text: string; at?: number }[]; separate: number; holdMs: number };

// Kleines Modell der Liste als Vorgabe, dieselbe Regel wie im Fenster (SMALL in web/app/queuemerge.js)
const SMALL = /haiku|luna|mini(?!max)|flash|lite|nano|small/i;
export const smallModel = (models: { id: string; name: string }[]): string | undefined => models.find(m => SMALL.test(m.id + " " + m.name))?.id;

export class RemoteMerge {
  private drafts = new Map<string, { mergeId: string; token: string; ids: string[]; text: string }>();
  constructor(private d: MergeDeps, private limitMs = REMOTE_DRAFT_MS) {}

  // Noch einmal aufgerufen (neuer Entwurf, Antwort kam nicht an): dieselbe Sperre weiter, Neues in der Warteschlange kommt mit
  async draft(id: string, b: { engine?: string; model?: string } = {}): Promise<RemoteDraft> {
    const old = this.drafts.get(id);
    const token = old && this.d.queue.renew(id, old.token) ? old.token
      : (await queueMerge(this.d, id, "lock", {}, REMOTE_LEASE) as { token: string }).token;
    this.drafts.delete(id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const r: any = await Promise.race([
        queueMerge(this.d, id, "draft", { ...b, token }),
        new Promise((_, no) => { timer = setTimeout(() => no(new MergeError(504, "Das Modell hat zu lange gebraucht. An der Warteschlange wurde nichts geändert.")), this.limitMs); }),
      ]);
      // Erst jetzt beginnt die Zeit für die Antwort des Nutzers
      this.d.queue.renew(id, token);
      const mergeId = crypto.randomUUID().slice(0, 8);
      this.drafts.set(id, { mergeId, token, ids: r.entries.map((e: QueueEntry) => e.id), text: r.text });
      return { mergeId, text: r.text, missing: r.missing, messages: r.entries.map((e: QueueEntry) => ({ text: e.text, at: e.at })), separate: r.rest.length, holdMs: REMOTE_LEASE };
    } catch (e) { await queueMerge(this.d, id, "release", { token }); throw e; }
    finally { clearTimeout(timer); }
  }
  // text: vom Nutzer geänderte Fassung, sonst gilt der Entwurf. Gibt den übernommenen Text zurück
  async apply(id: string, mergeId: string, text?: string): Promise<string> {
    const x = this.get(id, mergeId), t = (text ?? x.text).trim();
    if (!t) throw new MergeError(400, "Leere Nachricht");
    this.drafts.delete(id);
    await queueMerge(this.d, id, "commit", { token: x.token, ids: x.ids, text: t });
    return t;
  }
  async cancel(id: string, mergeId: string): Promise<void> {
    const x = this.get(id, mergeId);
    this.drafts.delete(id);
    await queueMerge(this.d, id, "release", { token: x.token });
  }
  private get(id: string, mergeId: string) {
    const x = this.drafts.get(id);
    if (!x || x.mergeId !== mergeId) throw new MergeError(404, "Diesen Entwurf gibt es nicht mehr. Bitte neu zusammenfassen.");
    return x;
  }
}
