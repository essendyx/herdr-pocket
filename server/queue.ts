// Nachrichten, die warten, bis der Agent seinen Zug beendet hat. Einträge haben stabile IDs.
import { readFileSync } from "fs";
import { writeAtomic } from "./atomic.ts";
import type { Status } from "./model.ts";
import { cleanSpans, type Span } from "./spans.ts";
import { PROMPT_SRC, type PromptSrc } from "./promptlog.ts";

// at: frühester Zeitpunkt (ms), z. B. wenn das Limit zurückgesetzt wird
// cwd: fester Ordner (home) des Agents beim Einreihen; geht nur an einen Agent mit demselben (Pane-IDs werden neu vergeben)
// err: die Übergabe an einen neuen Chat ist gescheitert. Der Eintrag bleibt stehen, bis der Nutzer entscheidet, und wird nicht von
// selbst zugestellt: er gehört nicht in diesen Chat, und nach einem Abbruch mittendrin soll er nicht doppelt laufen.
// src, vars, auto: für den Prompt-Verlauf (promptlog.ts), eingetragen wird beim Zustellen. "none": Befehl der App, kein Prompt
// cfg: keine Nachricht, sondern ein Wechsel von Modell und/oder Effort (queuedeliver.ts), text ist dann leer. In der Datei fehlt
// text bei diesen Einträgen: ältere Versionen lassen sie so beim Laden weg, statt eine leere Nachricht zu schicken.
// err bei cfg: die Umstellung ist gescheitert, der Eintrag hält alles dahinter auf
export type CfgWish = { model?: string; effort?: string };
export type QueueEntry = { id: string; text: string; at?: number; cwd?: string; err?: string; src?: PromptSrc | "none"; vars?: Span[]; auto?: boolean; cfg?: CfgWish };
const loadCfg = (c: any): CfgWish | undefined => {
  const o: CfgWish = { ...(typeof c?.model === "string" && c.model ? { model: c.model } : {}), ...(typeof c?.effort === "string" && c.effort ? { effort: c.effort } : {}) };
  return o.model || o.effort ? o : undefined;
};
export type SendMeta = { src?: PromptSrc | null; vars?: Span[]; auto?: boolean };
const keep = (m: SendMeta): Partial<QueueEntry> => ({ ...(m.src !== undefined ? { src: m.src ?? "none" } : {}), ...(m.vars?.length ? { vars: m.vars } : {}), ...(m.auto ? { auto: true } : {}) });
// Ältere Einträge ohne Herkunft kamen fast immer aus dem Chat
export const metaOf = (e: QueueEntry): SendMeta => ({ src: e.src === "none" ? null : e.src ?? "chat", vars: e.vars, auto: e.auto });
const loadMeta = (e: any): Partial<QueueEntry> => keep({ src: e.src === "none" ? null : PROMPT_SRC.includes(e.src) ? e.src : undefined, vars: cleanSpans(e.vars, e.text), auto: e.auto === true });

// Derselbe Agent: derselbe feste Ordner der Pane (home), nur ein abschließender Schrägstrich zählt nicht
function sameDir(a: string, b: string): boolean {
  const n = (x: string) => x.length > 1 ? x.replace(/\/+$/, "") : x;
  return n(a) === n(b);
}

// Sperre einer Warteschlange, solange jemand ihre Nachrichten zusammenfasst (queuemerge.ts). Nur im Speicher: nach einem
// Neustart ist sie weg. Sie läuft von selbst ab, wenn das Fenster sie nicht verlängert, und hält nie länger als LOCK_MAX.
type Lock = { token: string; since: number; until: number; lease: number };
export const LOCK_LEASE = 90_000, LOCK_MAX = 15 * 60_000;

export class PromptQueue {
  private q: Record<string, QueueEntry[]> = {};
  private locks = new Map<string, Lock>();
  // Einträge (IDs), die gerade an einen neuen Chat gehen. Nur im Speicher: nach einem Neustart läuft keine Übergabe mehr
  private moves = new Set<string>();
  // Von außen angehalten (Kostendeckel erreicht, main.ts): wie eine Sperre, aber ohne Ablauf
  paused: (pane: string) => boolean = () => false;
  constructor(private file: string) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      for (const [k, v] of Object.entries(raw || {})) {
        if (Array.isArray(v)) this.q[k] = v.filter((e: any) => e && (typeof e.text === "string" || loadCfg(e.cfg))).map((e: any) => ({ id: String(e.id || crypto.randomUUID()), text: typeof e.text === "string" ? e.text : "", ...(loadCfg(e.cfg) ? { cfg: loadCfg(e.cfg) } : {}), ...(typeof e.at === "number" && e.at > 0 ? { at: e.at } : {}), ...(typeof e.cwd === "string" && e.cwd ? { cwd: e.cwd } : {}), ...(typeof e.err === "string" && e.err ? { err: e.err } : {}), ...loadMeta(e) }));
      }
    } catch { this.q = {}; }
  }
  private save() {
    for (const k of Object.keys(this.q)) if (!this.q[k].length) delete this.q[k];
    writeAtomic(this.file, JSON.stringify(this.q, (_k, v) => v?.cfg ? { ...v, text: undefined } : v), 0o600, true);
  }
  list(pane: string): QueueEntry[] { return [...(this.q[pane] || [])]; }
  push(pane: string, text: string, at?: number, cwd?: string, meta: SendMeta = {}): QueueEntry {
    const e: QueueEntry = { id: crypto.randomUUID(), text, ...(at && at > 0 ? { at } : {}), ...(cwd ? { cwd } : {}), ...keep(meta) };
    (this.q[pane] ||= []).push(e);
    this.save();
    return e;
  }
  // Wechsel von Modell oder Effort einreihen. Steht am Ende schon einer, ergänzt der neue ihn (ein Neustart statt zwei); einen
  // gescheiterten ersetzt die neue Wahl, er gilt damit wieder als offen
  pushCfg(pane: string, cfg: CfgWish, cwd?: string): QueueEntry {
    const l = (this.q[pane] ||= []), last = l[l.length - 1];
    const e: QueueEntry = { id: last?.cfg ? last.id : crypto.randomUUID(), text: "", cfg: { ...last?.cfg, ...cfg }, ...(cwd ? { cwd } : {}) };
    if (last?.cfg) l[l.length - 1] = e; else l.push(e);
    this.save();
    return e;
  }
  // Gescheiterte Umstellung noch einmal versuchen, an ihrem Platz
  retryCfg(pane: string, id: string): boolean {
    const l = this.q[pane] || [], i = l.findIndex(e => e.id === id && e.cfg);
    if (i < 0) return false;
    const { err, ...e } = l[i];
    l[i] = e;
    this.save();
    return true;
  }
  take(pane: string, id: string): QueueEntry | null {
    const l = this.q[pane] || [];
    const i = l.findIndex(e => e.id === id && !this.moves.has(e.id));
    if (i < 0) return null;
    const [e] = l.splice(i, 1);
    this.save();
    return e;
  }
  // ---------- Übergabe an einen neuen Chat: der Eintrag bleibt an seinem Platz, bis sie geklappt hat. So lange fasst ihn
  // nichts anderes an (Zustellung, Jetzt senden, Verwerfen, Zusammenfassen), die übrigen Einträge laufen weiter. ----------
  moving(id: string): boolean { return this.moves.has(id); }
  // null: Eintrag fehlt oder ist schon unterwegs
  moveStart(pane: string, id: string): QueueEntry | null {
    const e = (this.q[pane] || []).find(x => x.id === id);
    if (!e || e.cfg || this.moves.has(id)) return null;
    this.moves.add(id);
    return e;
  }
  // Ohne err: übergeben, Eintrag weg. Mit err: er bleibt, wo er stand
  moveEnd(pane: string, id: string, err?: string) {
    if (!this.moves.delete(id)) return;
    const l = this.q[pane] || [], i = l.findIndex(e => e.id === id);
    if (i < 0) return;
    if (err === undefined) l.splice(i, 1); else l[i] = { ...l[i], err: err || "Fehler" };
    this.save();
  }
  drop(pane: string, id: string): boolean { return this.take(pane, id) !== null; }
  // ---------- Sperre: onStatus und due liefern so lange nichts, push und restore gehen weiter ----------
  locked(pane: string, now = Date.now()): boolean { const l = this.locks.get(pane); return !!l && now < l.until; }
  holds(pane: string, token: string, now = Date.now()): boolean { return this.locked(pane, now) && this.locks.get(pane)!.token === token; }
  // null: schon gesperrt
  lock(pane: string, now = Date.now(), lease = LOCK_LEASE): string | null {
    if (this.locked(pane, now)) return null;
    const token = crypto.randomUUID();
    this.locks.set(pane, { token, since: now, until: now + lease, lease });
    return token;
  }
  renew(pane: string, token: string, now = Date.now()): boolean {
    if (!this.holds(pane, token, now)) return false;
    const l = this.locks.get(pane)!;
    l.until = Math.min(now + l.lease, l.since + LOCK_MAX);
    return true;
  }
  unlock(pane: string, token: string): boolean {
    if (this.locks.get(pane)?.token !== token) return false;
    return this.locks.delete(pane);
  }
  // Abgelaufene Sperren austragen; gibt die betroffenen Agents zurück, damit main.ts Wartendes zustellt
  expire(now = Date.now()): string[] {
    const out = [...this.locks.keys()].filter(p => !this.locked(p, now));
    for (const p of out) this.locks.delete(p);
    return out;
  }
  // Mehrere Einträge in einem Schritt durch einen ersetzen, an der Stelle des ersten. Fehlt auch nur einer (zugestellt,
  // verworfen), bleibt alles, wie es ist (null). Alle anderen Einträge behalten ihren Platz.
  replace(pane: string, ids: string[], text: string, now = Date.now()): QueueEntry | null {
    const l = this.q[pane] || [], set = new Set(ids), old = l.filter(e => set.has(e.id));
    if (!set.size || old.length !== set.size || old.some(e => this.moves.has(e.id))) return null;
    const at = Math.max(0, ...old.map(e => e.at || 0)), cwd = old.find(e => e.cwd)?.cwd, src = old.find(e => e.src)?.src;
    const e: QueueEntry = { id: crypto.randomUUID(), text, ...(at > now ? { at } : {}), ...(cwd ? { cwd } : {}), ...(src ? { src } : {}) };
    this.q[pane] = l.flatMap(x => x === old[0] ? [e] : set.has(x.id) ? [] : [x]);
    this.save();
    return e;
  }
  // Darf von selbst zugestellt werden: nicht gerade auf dem Weg in einen neuen Chat und dort nicht gescheitert
  private free(e: QueueEntry): boolean { return !e.err && !this.moves.has(e.id); }
  // Einträge bis zu einer gescheiterten Umstellung: was dahinter steht, soll nicht mit dem alten Modell laufen
  private open(pane: string): QueueEntry[] {
    const l = this.q[pane] || [], i = l.findIndex(e => e.cfg && e.err);
    return i < 0 ? l : l.slice(0, i);
  }
  // Nicht zugestellte Nachricht wieder vorne einreihen
  restore(pane: string, e: QueueEntry) { (this.q[pane] ||= []).unshift(e); this.save(); }
  // Agents, deren Nachricht beim Statuswechsel nicht zugestellt werden konnte (z. B. Menü offen) und die seitdem
  // mindestens quietMs untätig sind: für einen neuen Versuch (main.ts)
  due(agents: { id: string; status: Status; since: number }[], now = Date.now(), quietMs = 20_000): string[] {
    // Zeitversetzte Einträge: ab ihrem Zeitpunkt gilt der Agent sofort als fällig, er ist ja schon untätig
    return agents.filter(a => {
      if ((a.status !== "idle" && a.status !== "done") || this.locked(a.id, now) || this.paused(a.id)) return false;
      const l = this.open(a.id).filter(e => (!e.at || e.at <= now) && this.free(e));
      return l.length > 0 && (now - a.since >= quietMs || l.some(e => e.at));
    }).map(a => a.id);
  }
  // Einträge, die einem anderen Ordner gehören als der Agent jetzt unter dieser Pane: herausnehmen (zum Melden)
  stale(pane: string, cwd?: string): QueueEntry[] {
    if (!cwd) return [];
    const l = this.q[pane] || [];
    const out = l.filter(e => e.cwd && !sameDir(e.cwd, cwd) && !this.moves.has(e.id));
    if (out.length) { this.q[pane] = l.filter(e => !out.includes(e)); this.save(); }
    return out;
  }
  onStatus(pane: string, to: Status, now = Date.now(), cwd?: string): QueueEntry | null {
    if ((to !== "idle" && to !== "done") || this.locked(pane, now) || this.paused(pane)) return null;
    const l = this.q[pane];
    if (!l?.length) return null;
    const i = this.open(pane).findIndex(e => this.free(e) && (!e.at || e.at <= now) && (!cwd || !e.cwd || sameDir(e.cwd, cwd)));
    if (i < 0) return null;
    const [e] = l.splice(i, 1);
    this.save();
    return e;
  }
}
