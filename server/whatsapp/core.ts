// WhatsApp, Kern: Regeln und Abfragen, ohne Netz (die Verbindung kommt als Wire dazu, in Tests eine Attrappe).
// Hier und nicht im Prompt steht, was gesendet werden darf:
//   - Entwurf eines Agents: raus nur mit Passkey-Freigabe des Nutzers für genau diesen Text an genau diesen Chat.
//   - Direktversand: nur in Einzelchats, die der Nutzer mit Passkey freigeschaltet hat. Kein Schalter für alle Chats.
//   - App-Meldungen (Aufträge, Tagesrückblick, Warnungen): nur an Gruppen und Chats, die der Nutzer dafür mit Passkey freigeschaltet
//     hat, und nur von der App selbst (app()). Kein Werkzeug der Agents und kein Aufruf aus dem Browser führt dorthin.
//   - Immer ein Empfänger, nur bestehende Chats, feste Grenzen. Eingehende Nachrichten lösen nie etwas aus.
import { createHash } from "crypto";
import { WaError } from "./errors.ts";
import { WaPasskeys, type Action, type Assertion, type Registration } from "./passkeys.ts";
import { bare, newId, phoneOf, usable, WaStore, type ChatRow, type DraftRow, type Lid, type MsgRow } from "./store.ts";

export type InMsg = { jid: string; alt?: string; id: string; ts: number; me: boolean; sender?: string; senderAlt?: string; notify?: string; type: string; text: string; quoted?: string; mentions?: string[] };
export type InChat = { jid: string; alt?: string; name?: string; ts?: number; archived?: boolean };
export type InContact = { jid: string; alt?: string; name?: string; notify?: string };
// off: nicht verbunden, pairing: QR-Code wartet, connecting, open. reason: Kennung, warum zu (Text macht die Oberfläche)
export type WireState = { state: "off" | "connecting" | "pairing" | "open"; qr?: string; reason?: string; me?: string };
export interface Wire {
  start(): void;          // verbinden, ohne Kopplung mit QR-Code
  stop(): void;           // trennen, Kopplung bleibt
  logout(): Promise<boolean>; // beim Handy abmelden, false: ging nicht hinaus
  send(jid: string, text: string, quoted?: { id: string; me: boolean; sender: string; text: string }): Promise<{ id: string; ts: number }>;
}

type Via = "draft" | "direct" | "app";
export const LIMITS = { perDay: 200, directPerDay: 30, directPerHour: 5, appPerDay: 100, appPerHour: 20, appParts: 5, text: 4000, openDrafts: 50, draftDays: 7, keepDays: 180, sameText: 2 };
// Ziele der App-Meldungen für die Einstellungen der App. def: Standardziel, sys: auch allgemeine Meldungen der App dorthin
export type WaTargets = { list: { id: string; title: string }[]; def: string; sys: boolean };
const DAY = 86_400_000, HOUR = 3_600_000;
const clampInt = (v: unknown, d: number, max: number) => Math.max(1, Math.min(max, Math.floor(Number(v)) || d));
const like = (q: string) => "%" + q.replace(/[\\%_]/g, c => "\\" + c) + "%";
const CHANGED = "Der Chat hat sich geändert, bitte neu laden";
const iso = (ts: number) => new Date(ts).toISOString();

export class WaCore {
  passkeys: WaPasskeys;
  wire: Wire | null = null;
  state: WireState = { state: "off" };
  constructor(public store: WaStore, o: { origin: string; now?: () => number; emit?: (e: { type: string }) => void }) {
    this.now = o.now || (() => Date.now());
    this.emit = o.emit || (() => {});
    this.passkeys = new WaPasskeys(store, o.origin, this.now);
    if (store.relink) this.state = { state: "off", reason: "loggedOut" };
    // Abgebrochen mitten im Senden: nie von selbst wiederholen, der Nutzer sieht am Handy nach
    store.db.query("UPDATE drafts SET state='failed', error='unklar' WHERE state='sending'").run();
  }
  private now: () => number;
  private emit: (e: { type: string }) => void;

  // ---------- Was von WhatsApp kommt ----------
  onState(s: WireState) { if (s.state === "open") this.store.relink = false; this.state = s; this.emit({ type: "state" }); }
  onLids(l: Lid[]) { for (const m of l) this.store.addLid(m); }
  onContacts(l: InContact[]) { for (const c of l) { const j = this.store.canon(c.jid, c.alt); if (usable(j)) this.store.setContact(j, c); } }
  onChats(l: InChat[]) {
    let renamed = false;
    for (const c of l) {
      const j = this.store.canon(c.jid, c.alt); if (!usable(j)) continue;
      // Änderungen an unbekannten Chats legen keinen an: sonst stünden leere in der Liste
      const was = this.store.byJid(j);
      if (c.ts || c.name || was) this.store.ensureChat(j, c);
      if (was?.notify && c.name && c.name !== was.name) renamed = true;
    }
    if (renamed) this.emit({ type: "targets" });
  }
  onMessages(l: InMsg[]) {
    const oldest = this.now() - LIMITS.keepDays * DAY;
    this.store.db.transaction(() => {
      for (const m of l) {
        const j = this.store.canon(m.jid, m.alt);
        if (!usable(j) || !m.id || !m.type || !(m.ts > oldest)) continue;
        const sender = m.me ? "" : this.store.canon(m.sender || m.jid, m.senderAlt || (m.sender ? "" : m.alt));
        if (sender && m.notify) this.store.setContact(sender, { notify: m.notify });
        const c = this.store.ensureChat(j);
        this.store.addMsg({ chat: c.id, id: m.id, ts: Math.min(m.ts, this.now() + 60_000), me: m.me ? 1 : 0, sender, type: m.type, text: this.store.nameMentions(m.text, m.mentions || []).slice(0, 20_000), quoted: m.quoted || "", deleted: 0, edited: 0 });
      }
    })();
  }
  // Bearbeiten und Löschen nur durch den, von dem die Nachricht kam: die Kennung darin ist sonst frei wählbar. Löscht ein
  // Gruppen-Admin fremde Nachrichten, bleiben sie deshalb hier stehen.
  onEdit(e: { jid: string; alt?: string; id: string; me: boolean; sender?: string; senderAlt?: string; mentions?: string[]; text?: string; deleted?: boolean }) {
    const c = this.store.byJid(this.store.canon(e.jid, e.alt)); if (!c) return;
    const m = this.store.msg(c.id, e.id); if (!m || !!m.me !== e.me) return;
    if (!m.me && c.grp && (!e.sender || this.store.canon(m.sender) !== this.store.canon(e.sender, e.senderAlt))) return;
    if (e.deleted) this.store.db.query("UPDATE msgs SET deleted=1, text='' WHERE chat=? AND id=?").run(c.id, e.id);
    else if (e.text) this.store.db.query("UPDATE msgs SET edited=1, text=? WHERE chat=? AND id=? AND deleted=0").run(this.store.nameMentions(e.text, e.mentions || []).slice(0, 20_000), c.id, e.id);
  }
  // Vom Handy abgemeldet: Verlauf und Schlüssel sind damit hier auch weg
  onLoggedOut() { if (this.store.linked) this.store.relink = true; this.store.wipe(); }
  ownText(jid: string, id: string): string | undefined {
    const c = this.store.byJid(this.store.canon(jid)), m = c && this.store.msg(c.id, id);
    return m && m.me && !m.deleted ? m.text : undefined;
  }
  prune() {
    const t = this.now();
    this.store.prune(t - LIMITS.keepDays * DAY, t - 30 * DAY);
    this.store.db.query("UPDATE drafts SET state='expired', updated=? WHERE state='pending' AND created<?").run(t, t - LIMITS.draftDays * DAY);
  }

  // ---------- Aufrufe der Agents: lesen, entwerfen, direkt senden (nur freigeschaltete Chats) ----------
  // Telefonnummern stehen nie in den Antworten, Chats haben eigene Kennungen
  async agent(op: string, a: any): Promise<any> {
    a = a && typeof a === "object" ? a : {};
    if (op === "status") return { state: this.state.state, open_drafts: this.pending().length, sent_today: this.sentToday("draft"), limit_per_day: LIMITS.perDay, sent_direct_today: this.sentToday("direct"), limit_direct_per_day: LIMITS.directPerDay };
    if (op === "chats") {
      const q = String(a.query || "").trim().toLowerCase(), n = clampInt(a.limit, 30, 100);
      const rows = (this.store.db.query("SELECT * FROM chats WHERE last_ts>0 ORDER BY last_ts DESC").all() as ChatRow[]).filter(c => (a.archived === true || !c.archived) && (!q || this.store.nameOf(c).toLowerCase().includes(q)));
      return { chats: rows.slice(0, n).map(c => ({ ...this.chatOut(c), last_message: this.lastOf(c) })), more: rows.length > n };
    }
    if (op === "read") {
      const c = this.needChat(a.chat), n = clampInt(a.limit, 40, 200), before = a.before ? this.store.msg(c.id, String(a.before)) : null;
      if (a.before && !before) throw new WaError(404, "Die Nachricht in before gibt es nicht");
      const rows = this.store.db.query("SELECT * FROM msgs WHERE chat=? AND (ts<? OR (ts=? AND id<?)) ORDER BY ts DESC, id DESC LIMIT ?").all(c.id, before?.ts ?? 9e15, before?.ts ?? -1, before?.id ?? "", n) as MsgRow[];
      return { chat: this.chatOut(c), messages: rows.reverse().map(m => this.msgOut(m)) };
    }
    if (op === "search") {
      const q = String(a.query || "").trim(); if (q.length < 2) throw new WaError(400, "Suchtext fehlt oder ist zu kurz");
      const c = a.chat ? this.needChat(a.chat) : null, n = clampInt(a.limit, 30, 100);
      const rows = this.store.db.query("SELECT * FROM msgs WHERE deleted=0 AND text LIKE ? ESCAPE '\\' AND (?='' OR chat=?) ORDER BY ts DESC LIMIT ?").all(like(q), c?.id || "", c?.id || "", n) as MsgRow[];
      return { hits: rows.map(m => ({ chat: this.chatOut(this.store.chat(m.chat)!), message: this.msgOut(m) })) };
    }
    if (op === "unanswered") {
      const since = this.now() - clampInt(a.days, 14, 180) * DAY, groups = a.include_groups === true;
      const out: any[] = [];
      for (const c of this.store.db.query("SELECT * FROM chats WHERE last_ts>? AND archived=0 AND (grp=0 OR ?) ORDER BY last_ts DESC").all(since, groups ? 1 : 0) as ChatRow[]) {
        const own = (this.store.db.query("SELECT max(ts) t FROM msgs WHERE chat=? AND me=1").get(c.id) as any)?.t || 0;
        const rows = this.store.db.query("SELECT * FROM msgs WHERE chat=? AND me=0 AND deleted=0 AND ts>? AND ts>? ORDER BY ts DESC LIMIT 5").all(c.id, own, since) as MsgRow[];
        if (rows.length) out.push({ chat: this.chatOut(c), waiting_since: iso(rows[rows.length - 1].ts), messages: rows.reverse().map(m => this.msgOut(m)) });
        if (out.length >= 50) break;
      }
      return { unanswered: out };
    }
    if (op === "draft") {
      const c = this.needChat(a.chat), text = this.cleanText(a.text), reply = this.replyTo(c, a.reply_to);
      if (this.pending().length >= LIMITS.openDrafts) throw new WaError(429, "Zu viele offene Entwürfe, der Nutzer muss erst welche senden oder verwerfen");
      const t = this.now(), id = newId("d_");
      this.store.db.query("INSERT INTO drafts(id,chat,text,reply_to,state,created,updated) VALUES(?,?,?,?,'pending',?,?)").run(id, c.id, text, reply, t, t);
      this.emit({ type: "draft" });
      return { draft: id, state: "pending" };
    }
    if (op === "drafts") return { drafts: (this.store.db.query("SELECT * FROM drafts ORDER BY created DESC LIMIT 50").all() as DraftRow[]).map(d => ({ id: d.id, chat: this.chatName(d.chat), text: d.text, state: d.state, created: iso(d.created) })) };
    if (op === "discard") return this.discard(a.draft);
    if (op === "send_direct") {
      const c = this.needChat(a.chat), text = this.cleanText(a.text), reply = this.replyTo(c, a.reply_to);
      if (!c.direct || c.grp) throw new WaError(403, "Direktversand ist für diesen Chat nicht freigeschaltet. Lege einen Entwurf an, der Nutzer gibt ihn in der App frei.");
      const hour = (this.store.db.query("SELECT count(*) n FROM sends WHERE chat=? AND via='direct' AND ts>?").get(c.id, this.now() - HOUR) as any).n;
      if (hour >= LIMITS.directPerHour) throw new WaError(429, "Grenze für Direktversand in diesem Chat erreicht, bitte später oder als Entwurf");
      await this.deliver(c, text, reply, "direct");
      this.emit({ type: "direct" });
      return { sent: true, chat: this.store.nameOf(c) };
    }
    throw new WaError(404, "Nicht gefunden");
  }

  // ---------- Aufrufe der App selbst: Meldungen an freigeschaltete Ziele ----------
  private targetRows() { return this.store.db.query("SELECT * FROM chats WHERE notify=1 ORDER BY grp DESC, name, id").all() as ChatRow[]; }
  targets(): WaTargets {
    const list = this.targetRows().map(c => ({ id: c.id, title: this.store.nameOf(c) })), def = this.store.meta("notify_def");
    return { list, def: list.some(t => t.id === def) ? def : list[0]?.id || "", sys: this.store.meta("notify_sys") === "1" };
  }
  private needTarget(id: unknown): ChatRow {
    const c = typeof id === "string" ? this.store.chat(id) : null;
    if (!c?.notify) throw new WaError(409, "Dieses WhatsApp-Ziel ist nicht mehr freigeschaltet, bitte in den Einstellungen neu wählen");
    return c;
  }
  async app(op: string, a: any): Promise<any> {
    a = a && typeof a === "object" ? a : {};
    // Leeres chat heißt Standardziel. Lange Meldungen kommen schon geteilt an
    if (op === "notify") {
      const id = a.chat || this.targets().def;
      if (!id) throw new WaError(409, "WhatsApp ist nicht eingerichtet");
      const c = this.needTarget(id), parts = (Array.isArray(a.parts) ? a.parts : []).map((t: unknown) => this.cleanText(t));
      if (!parts.length) throw new WaError(400, "Der Text fehlt");
      if (parts.length > LIMITS.appParts) throw new WaError(400, "Der Text ist zu lang");
      const hour = (this.store.db.query("SELECT count(*) n FROM sends WHERE chat=? AND via='app' AND ts>?").get(c.id, this.now() - HOUR) as any).n;
      if (hour + parts.length > LIMITS.appPerHour) throw new WaError(429, "Grenze für App-Meldungen in diesem Chat erreicht (" + LIMITS.appPerHour + " je Stunde)");
      if (this.sentToday("app") + parts.length > LIMITS.appPerDay) throw new WaError(429, "Tagesgrenze erreicht (" + LIMITS.appPerDay + " Nachrichten in 24 Stunden)");
      for (const t of parts) await this.deliver(c, t, "", "app");
      return { sent: true };
    }
    if (op === "target-default") this.store.setMeta("notify_def", this.needTarget(a.chat).id);
    else if (op === "target-remove") {
      const c = this.needTarget(a.chat);
      if (a.next) this.store.setMeta("notify_def", this.needTarget(a.next).id);
      this.store.db.query("UPDATE chats SET notify=0 WHERE id=?").run(c.id);
    } else if (op === "sys") this.store.setMeta("notify_sys", a.on === true ? "1" : "");
    else throw new WaError(404, "Nicht gefunden");
    this.emit({ type: "targets" });
    return { ok: true };
  }

  // ---------- Aufrufe des Nutzers aus der App ----------
  async user(op: string, a: any): Promise<any> {
    a = a && typeof a === "object" ? a : {};
    if (op === "view") {
      return { state: this.state.state, reason: this.state.reason, qr: this.state.qr, me: this.state.me ? phoneOf(bare(this.state.me)) : "", passkeys: this.passkeys.list(), passkeyPossible: this.passkeys.possible,
        chats: (this.store.db.query("SELECT count(*) n FROM chats").get() as any).n, messages: (this.store.db.query("SELECT count(*) n FROM msgs").get() as any).n,
        sentToday: this.sentToday("draft"), directToday: this.sentToday("direct"), appToday: this.sentToday("app"), limits: LIMITS, direct: (this.store.db.query("SELECT * FROM chats WHERE direct=1").all() as ChatRow[]).map(c => this.chatUser(c)),
        targets: this.targetRows().map(c => this.chatUser(c)), targetDef: this.targets().def, sys: this.targets().sys,
        drafts: this.pending().map(d => this.draftOut(d)) };
    }
    if (op === "chats") {
      const q = String(a.query || "").trim().toLowerCase();
      // groups: auch Gruppen (für App-Meldungen), selbst wenn dort noch nichts geschrieben wurde. Ohne Namen wären sie nicht zu erkennen
      const sql = "SELECT * FROM chats WHERE (grp=0 AND last_ts>0)" + (a.groups === true ? " OR (grp=1 AND name<>'')" : "") + " ORDER BY last_ts DESC";
      return { chats: (this.store.db.query(sql).all() as ChatRow[]).map(c => this.chatUser(c)).filter(c => !q || (c.name + " " + c.phone).toLowerCase().includes(q)).slice(0, 30) };
    }
    if (op === "discard") return this.discard(a.draft);
    // Sperren geht immer, auch ohne Passkey (Gerät verloren): es erlaubt nichts
    if (op === "lock") { this.store.db.query("UPDATE chats SET direct=0 WHERE id=?").run(this.needChat(a.chat).id); return { ok: true }; }
    // Freigabe in zwei Schritten: Handlung vorlegen (ask), Signatur dazu einlösen (confirm)
    if (op === "ask") return this.passkeys.ask(this.actionOf(a));
    if (op === "confirm") return this.run(await this.passkeys.confirm(a as Assertion));
    if (op === "register-options") return this.passkeys.registerOptions(false);
    if (op === "register") { this.passkeys.register(a as Registration); this.emit({ type: "passkey" }); return { ok: true }; }
    if (op === "unlink") {
      const phone = await (this.wire?.logout() ?? Promise.resolve(false)).catch(() => false);
      this.wire?.stop(); this.store.wipe(); this.store.relink = false; this.onState({ state: "off" });
      return { ok: true, phone };
    }
    // Neuer QR-Code; eine bestehende Verbindung bleibt unberührt
    if (op === "pair") { if (this.state.state !== "open") { this.wire?.stop(); this.wire?.start(); } return { ok: true }; }
    throw new WaError(404, "Nicht gefunden");
  }
  // Kennzeichen für Empfänger und Zitat, so wie sie gerade in der Datenbank stehen
  private stamp(c: ChatRow, d?: DraftRow): string {
    const q = d?.reply_to ? this.store.msg(c.id, d.reply_to) : null;
    return createHash("sha256").update(JSON.stringify([c.jid, d?.id || "", q ? [q.text, q.deleted, q.sender] : null])).digest("base64url").slice(0, 22);
  }
  private actionOf(a: any): Action {
    if (a.kind === "send") {
      const d = this.sendable(a.draft), c = this.needChat(d.chat);
      // stamp: was die App gerade zeigt (Empfänger und Zitat). Hat es sich geändert, neu ansehen lassen
      if (a.stamp !== this.stamp(c, d)) throw new WaError(409, CHANGED);
      return { kind: "send", draft: d.id, text: this.cleanText(a.text ?? d.text), stamp: a.stamp };
    }
    if (a.kind === "direct" || a.kind === "notify") {
      const c = this.needChat(a.chat);
      if (c.grp && a.kind === "direct") throw new WaError(400, "Direktversand gibt es nur in Einzelchats");
      if (a.stamp !== this.stamp(c)) throw new WaError(409, CHANGED);
      return { kind: a.kind, chat: c.id, stamp: a.stamp };
    }
    if (a.kind === "pk-add") return { kind: "pk-add" };
    if (a.kind === "pk-del") return { kind: "pk-del", id: String(a.id || "") };
    throw new WaError(400, "Unbekannte Handlung");
  }
  private async run(a: Action): Promise<any> {
    if (a.kind === "pk-add") return { register: this.passkeys.registerOptions(true) };
    if (a.kind === "pk-del") { this.passkeys.remove(a.id); this.emit({ type: "targets" }); return { ok: true }; }
    if (a.kind === "direct" || a.kind === "notify") {
      const c = this.needChat(a.chat); if (this.stamp(c) !== a.stamp) throw new WaError(409, CHANGED);
      this.store.db.query("UPDATE chats SET " + a.kind + "=1 WHERE id=?").run(c.id);
      if (a.kind === "notify") this.emit({ type: "targets" });
      return { ok: true };
    }
    const d = this.sendable(a.draft), c = this.needChat(d.chat);
    if (this.stamp(c, d) !== a.stamp) throw new WaError(409, CHANGED);
    this.checkSend(c, a.text, "draft");
    // Erst sperren, dann senden: ein zweiter Aufruf findet keinen offenen Entwurf mehr
    if (!this.store.db.query("UPDATE drafts SET state='sending', text=?, updated=? WHERE id=? AND state IN ('pending','failed')").run(a.text, this.now(), d.id).changes) throw new WaError(409, "Dieser Entwurf ist nicht mehr offen");
    try { await this.deliver(c, a.text, d.reply_to, "draft"); }
    catch (e) { this.store.db.query("UPDATE drafts SET state='failed', error='unklar', updated=? WHERE id=?").run(this.now(), d.id); throw e; }
    this.store.db.query("UPDATE drafts SET state='sent', error='', updated=? WHERE id=?").run(this.now(), d.id);
    return { sent: true };
  }

  // ---------- Senden ----------
  // Freigegebene und direkt gesendete Nachrichten zählen getrennt
  private sentToday(via: Via): number { return (this.store.db.query("SELECT count(*) n FROM sends WHERE via=? AND ts>?").get(via, this.now() - DAY) as any).n; }
  private hash(text: string) { return createHash("sha256").update(text.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex"); }
  private checkSend(c: ChatRow, text: string, via: Via) {
    if (this.state.state !== "open" || !this.wire) throw new WaError(409, "WhatsApp ist gerade nicht verbunden");
    const max = { draft: LIMITS.perDay, direct: LIMITS.directPerDay, app: LIMITS.appPerDay }[via];
    if (this.sentToday(via) >= max) throw new WaError(429, "Tagesgrenze erreicht (" + max + " Nachrichten in 24 Stunden)");
    // App-Meldungen gehen nur an freigeschaltete Ziele, gleicher Text ist dort normal (Test, zwei Funktionen mit einem Ergebnis)
    if (via === "app") return;
    const same = (this.store.db.query("SELECT count(DISTINCT chat) n FROM sends WHERE hash=? AND via<>'app' AND chat<>? AND ts>?").get(this.hash(text), c.id, this.now() - DAY) as any).n;
    if (same >= LIMITS.sameText) throw new WaError(429, "Derselbe Text ging heute schon an andere Chats. Massennachrichten sendet die App nicht.");
  }
  private async deliver(c: ChatRow, text: string, replyTo: string, via: Via) {
    this.checkSend(c, text, via);
    // Vor dem Senden zählen: ein Fehler danach darf die Grenze nicht aufweichen
    this.store.db.query("INSERT INTO sends(ts,chat,hash,via) VALUES(?,?,?,?)").run(this.now(), c.id, this.hash(text), via);
    const q = replyTo ? this.store.msg(c.id, replyTo) : null;
    let r: { id: string; ts: number };
    try { r = await this.wire!.send(c.jid, text, q && !q.deleted ? { id: q.id, me: !!q.me, sender: q.sender, text: q.text } : undefined); }
    catch (e) { if (e instanceof WaError) throw e; throw new WaError(424, "WhatsApp hat das Senden nicht bestätigt. Bitte am Handy nachsehen, bevor du es noch einmal versuchst."); }
    this.store.addMsg({ chat: c.id, id: r.id, ts: r.ts, me: 1, sender: "", type: "text", text, quoted: q?.id || "", deleted: 0, edited: 0 });
  }
  private cleanText(v: unknown): string {
    const t = typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "";
    if (!t) throw new WaError(400, "Der Text fehlt");
    if (t.length > LIMITS.text) throw new WaError(400, "Der Text ist zu lang (höchstens " + LIMITS.text + " Zeichen)");
    return t;
  }
  private replyTo(c: ChatRow, id: unknown): string {
    if (!id) return "";
    const m = this.store.msg(c.id, String(id)); if (!m || m.deleted) throw new WaError(404, "Die Nachricht in reply_to gibt es in diesem Chat nicht");
    return m.id;
  }
  private needChat(id: unknown): ChatRow {
    const c = typeof id === "string" ? this.store.chat(id) : null;
    if (!c) throw new WaError(404, "Diesen Chat gibt es nicht, nimm die Kennung aus der Chatliste");
    return c;
  }

  // ---------- Entwürfe ----------
  // Fehlgeschlagene bleiben sichtbar, der Nutzer entscheidet
  private pending() { return this.store.db.query("SELECT * FROM drafts WHERE state IN ('pending','sending','failed') ORDER BY created").all() as DraftRow[]; }
  private sendable(id: unknown): DraftRow {
    const d = this.store.db.query("SELECT * FROM drafts WHERE id=? AND state IN ('pending','failed')").get(String(id || "")) as DraftRow | null;
    if (!d) throw new WaError(409, "Dieser Entwurf ist nicht mehr offen");
    return d;
  }
  private discard(id: unknown) {
    const d = this.sendable(id);
    this.store.db.query("UPDATE drafts SET state='discarded', updated=? WHERE id=?").run(this.now(), d.id);
    this.emit({ type: "drafts" });
    return { ok: true };
  }

  // ---------- Ausgabe ----------
  private chatOut(c: ChatRow) { return { id: c.id, name: this.store.nameOf(c), group: !!c.grp, last_activity: c.last_ts ? iso(c.last_ts) : undefined, ...(c.direct && !c.grp ? { direct_send: true } : {}) }; }
  private chatName(id: string) { const c = this.store.chat(id); return c ? this.store.nameOf(c) : "?"; }
  private chatUser(c: ChatRow) { return { id: c.id, name: this.store.nameOf(c), phone: phoneOf(c.jid), group: !!c.grp, direct: !!c.direct, notify: !!c.notify, stamp: this.stamp(c) }; }
  private lastOf(c: ChatRow) { const m = this.store.db.query("SELECT * FROM msgs WHERE chat=? ORDER BY ts DESC, id DESC LIMIT 1").get(c.id) as MsgRow | null; if (!m) return undefined; const o = this.msgOut(m); return { ...o, text: o.text && o.text.length > 200 ? o.text.slice(0, 199) + "…" : o.text }; }
  private msgOut(m: MsgRow) {
    return { id: m.id, at: iso(m.ts), from: m.me ? "me" : this.store.personName(m.sender), ...(m.type !== "text" ? { type: m.type } : {}), text: m.deleted ? undefined : m.text || undefined,
      ...(m.quoted ? { reply_to: m.quoted } : {}), ...(m.deleted ? { deleted: true } : {}), ...(m.edited ? { edited: true } : {}) };
  }
  private draftOut(d: DraftRow) {
    const c = this.store.chat(d.chat), q = d.reply_to ? this.store.msg(d.chat, d.reply_to) : null;
    return { id: d.id, stamp: c ? this.stamp(c, d) : "", text: d.text, state: d.state, created: d.created, chat: c ? this.chatUser(c) : null, reply: q && !q.deleted ? { from: q.me ? "" : this.store.personName(q.sender), text: q.text.slice(0, 1000) } : null };
  }
}
