// WhatsApp, Speicher: SQLite in <Zustandsordner>/whatsapp/ (Ordner 700, Dateien 600). Sitzungsschlüssel, Chats, Nachrichten,
// Entwürfe, Passkeys und Zähler der Sendegrenzen. Nichts davon gehört in Logs, in die Sicherung der App oder ins Repository.
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync } from "fs";
import { randomBytes } from "crypto";
import { join } from "path";

export type ChatRow = { id: string; jid: string; grp: number; name: string; last_ts: number; archived: number; direct: number; notify: number };
export type MsgRow = { chat: string; id: string; ts: number; me: number; sender: string; type: string; text: string; quoted: string; deleted: number; edited: number };
export type DraftState = "pending" | "sending" | "sent" | "failed" | "discarded" | "expired";
export type DraftRow = { id: string; chat: string; text: string; reply_to: string; state: DraftState; created: number; updated: number; error: string };
export type Lid = { lid: string; pn: string };

const RAND = "abcdefghijkmnpqrstuvwxyz23456789";
export const newId = (prefix: string, n = 12) => prefix + [...randomBytes(n)].map(b => RAND[b % RAND.length]).join("");

export const isGroup = (jid: string) => jid.endsWith("@g.us");
const isLid = (jid: string) => jid.endsWith("@lid");
const isPn = (jid: string) => jid.endsWith("@s.whatsapp.net");
// Nur Einzelchats und Gruppen: Status, Kanäle, Rundsendungen und Bots bleiben draußen
export const usable = (jid: string) => isGroup(jid) || isLid(jid) || isPn(jid);
// Ohne Gerätenummer: 15550001:12@s.whatsapp.net ist derselbe Mensch wie 15550001@s.whatsapp.net
export const bare = (jid: string | null | undefined) => String(jid || "").replace(/[:_]\d+(?=@)/, "").replace(/@c\.us$/, "@s.whatsapp.net");
export const phoneOf = (jid: string) => (isPn(jid) ? "+" + jid.slice(0, jid.indexOf("@")) : "");

// Ein Name, der selbst eine Telefonnummer ist, geht nur mit den letzten Ziffern hinaus
const hideNumber = (n: string) => /^~?\+?[\d\s().\/-]{7,}$/.test(n) && n.replace(/\D/g, "").length >= 7 ? "…" + n.replace(/\D/g, "").slice(-3) : n;

export class WaStore {
  db: Database;
  constructor(dir: string) {
    const file = dir === ":memory:" ? dir : join(dir, "whatsapp.db");
    if (dir !== ":memory:") { mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700); }
    this.db = new Database(file, { create: true });
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;");
    if (file !== ":memory:") for (const s of ["", "-wal", "-shm"]) if (existsSync(file + s)) chmodSync(file + s, 0o600);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS auth(type TEXT, id TEXT, v TEXT, PRIMARY KEY(type,id));
      CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, jid TEXT UNIQUE, grp INT, name TEXT DEFAULT '', last_ts INT DEFAULT 0, archived INT DEFAULT 0, direct INT DEFAULT 0, notify INT DEFAULT 0);
      CREATE TABLE IF NOT EXISTS contacts(jid TEXT PRIMARY KEY, name TEXT DEFAULT '', notify TEXT DEFAULT '');
      CREATE TABLE IF NOT EXISTS lids(lid TEXT PRIMARY KEY, pn TEXT);
      CREATE TABLE IF NOT EXISTS msgs(chat TEXT, id TEXT, ts INT, me INT, sender TEXT, type TEXT, text TEXT, quoted TEXT DEFAULT '', deleted INT DEFAULT 0, edited INT DEFAULT 0, PRIMARY KEY(chat,id));
      CREATE INDEX IF NOT EXISTS msgs_ts ON msgs(chat, ts);
      CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, chat TEXT, text TEXT, reply_to TEXT DEFAULT '', state TEXT, created INT, updated INT, error TEXT DEFAULT '');
      CREATE TABLE IF NOT EXISTS sends(ts INT, chat TEXT, hash TEXT, via TEXT);
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY, key TEXT, alg INT, name TEXT, created INT, used INT, count INT);
    `);
    // Seit es Ziele für App-Meldungen gibt; ältere Versionen stört die Spalte nicht
    if (!(this.db.query("PRAGMA table_info(chats)").all() as any[]).some(c => c.name === "notify")) this.db.exec("ALTER TABLE chats ADD COLUMN notify INT DEFAULT 0");
  }
  close() { this.db.close(); }

  // Gekoppelt? Und: ging eine Kopplung verloren, ohne dass der Nutzer getrennt hat (übersteht Neustarts, für die Überwachung)
  get linked(): boolean { const r = this.db.query("SELECT v FROM auth WHERE type='creds'").get() as any; try { return !!JSON.parse(r.v).me?.id; } catch { return false; } }
  get relink(): boolean { return !!this.db.query("SELECT 1 FROM meta WHERE k='relink'").get(); }
  set relink(on: boolean) { this.db.query(on ? "INSERT OR REPLACE INTO meta(k,v) VALUES('relink','1')" : "DELETE FROM meta WHERE k='relink'").run(); }

  meta(k: string): string { return (this.db.query("SELECT v FROM meta WHERE k=?").get(k) as any)?.v || ""; }
  setMeta(k: string, v: string) { this.db.query("INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)").run(k, v); }

  // ---------- Adressen: LID (anonyme Kennung) und Telefonnummer meinen denselben Chat ----------
  canon(jid: string, alt = ""): string {
    const a = bare(jid), b = bare(alt);
    if (!isLid(a)) return a;
    if (isPn(b)) { this.addLid({ lid: a, pn: b }); return b; }
    return (this.db.query("SELECT pn FROM lids WHERE lid=?").get(a) as any)?.pn || a;
  }
  addLid(m: Lid) {
    const lid = bare(m.lid), pn = bare(m.pn);
    if (!isLid(lid) || !isPn(pn)) return;
    // Eine einmal bekannte Zuordnung bleibt: sonst könnte eine gefälschte Meldung einen Chat auf eine andere Nummer umlenken
    if (this.db.query("INSERT OR IGNORE INTO lids(lid,pn) VALUES(?,?)").run(lid, pn).changes) this.mergeChat(lid, pn);
  }
  private mergeChat(lid: string, pn: string) {
    const from = this.byJid(lid); if (!from) return;
    const to = this.byJid(pn);
    // Freischaltungen (Direktversand, App-Meldungen) wandern nie mit: sie galten für die Adresse, die der Nutzer gesehen hat
    if (!to) { this.db.query("UPDATE chats SET jid=?, direct=0, notify=0 WHERE id=?").run(pn, from.id); return; }
    this.db.transaction(() => {
      this.db.query("UPDATE OR IGNORE msgs SET chat=? WHERE chat=?").run(to.id, from.id);
      this.db.query("DELETE FROM msgs WHERE chat=?").run(from.id);
      this.db.query("UPDATE drafts SET chat=? WHERE chat=?").run(to.id, from.id);
      this.db.query("UPDATE sends SET chat=? WHERE chat=?").run(to.id, from.id);
      this.db.query("UPDATE chats SET last_ts=max(last_ts,?), name=CASE WHEN name='' THEN ? ELSE name END WHERE id=?").run(from.last_ts, from.name, to.id);
      this.db.query("DELETE FROM chats WHERE id=?").run(from.id);
    })();
  }

  // ---------- Chats und Namen ----------
  byJid(jid: string): ChatRow | null { return this.db.query("SELECT * FROM chats WHERE jid=?").get(jid) as any; }
  chat(id: string): ChatRow | null { return this.db.query("SELECT * FROM chats WHERE id=?").get(String(id || "")) as any; }
  ensureChat(jid: string, o: { name?: string; ts?: number; archived?: boolean } = {}): ChatRow {
    let c = this.byJid(jid);
    if (!c) { this.db.query("INSERT INTO chats(id,jid,grp) VALUES(?,?,?)").run(newId("c_"), jid, isGroup(jid) ? 1 : 0); c = this.byJid(jid)!; }
    if (o.name) this.db.query("UPDATE chats SET name=? WHERE id=?").run(o.name.slice(0, 200), c.id);
    if (o.ts) this.db.query("UPDATE chats SET last_ts=max(last_ts,?) WHERE id=?").run(o.ts, c.id);
    if (o.archived !== undefined) this.db.query("UPDATE chats SET archived=? WHERE id=?").run(o.archived ? 1 : 0, c.id);
    return this.byJid(jid)!;
  }
  // name: im Adressbuch gespeichert, notify: vom Gegenüber selbst gewählt
  setContact(jid: string, o: { name?: string; notify?: string }) {
    this.db.query("INSERT OR IGNORE INTO contacts(jid) VALUES(?)").run(jid);
    if (o.name) this.db.query("UPDATE contacts SET name=? WHERE jid=?").run(o.name.slice(0, 200), jid);
    if (o.notify) this.db.query("UPDATE contacts SET notify=? WHERE jid=?").run(o.notify.slice(0, 200), jid);
  }
  // ~ davor: Name hat sich das Gegenüber selbst gegeben, also nicht verlässlich. Ohne Namen nur die letzten Ziffern.
  personName(jid: string): string { return hideNumber(this.rawName(jid)); }
  private rawName(jid: string): string {
    const c = this.db.query("SELECT name,notify FROM contacts WHERE jid=?").get(jid) as any;
    if (c?.name) return c.name;
    if (c?.notify) return "~" + c.notify;
    return isPn(jid) ? "…" + jid.slice(0, jid.indexOf("@")).slice(-3) : "?";
  }
  nameOf(c: ChatRow): string { return c.grp ? c.name || "?" : this.personName(c.jid) === "?" && c.name ? hideNumber("~" + c.name) : this.personName(c.jid); }
  // Erwähnungen stehen als @Nummer oder @LID im Text: durch den Namen ersetzen, sonst sähen Agents die Nummer
  nameMentions(text: string, jids: string[]): string {
    for (const j of jids) { const n = bare(j).split("@")[0]; if (/^\d{5,}$/.test(n)) text = text.replaceAll("@" + n, () => "@" + this.personName(this.canon(j))); }
    return text;
  }

  // ---------- Nachrichten ----------
  addMsg(m: MsgRow): boolean {
    const r = this.db.query("INSERT OR IGNORE INTO msgs(chat,id,ts,me,sender,type,text,quoted) VALUES(?,?,?,?,?,?,?,?)").run(m.chat, m.id, m.ts, m.me, m.sender, m.type, m.text, m.quoted);
    if (r.changes) this.db.query("UPDATE chats SET last_ts=max(last_ts,?) WHERE id=?").run(m.ts, m.chat);
    return r.changes > 0;
  }
  msg(chat: string, id: string): MsgRow | null { return this.db.query("SELECT * FROM msgs WHERE chat=? AND id=?").get(chat, id) as any; }
  // Trennen: alles außer den Passkeys und den Zählern der Sendegrenzen (sonst setzte Neukoppeln das Tageslimit zurück)
  wipe() {
    this.db.transaction(() => { for (const t of ["auth", "chats", "contacts", "lids", "msgs", "drafts"]) this.db.exec("DELETE FROM " + t); })();
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
  }
  prune(before: number, sendsBefore: number) {
    this.db.query("DELETE FROM msgs WHERE ts<?").run(before);
    this.db.query("DELETE FROM sends WHERE ts<?").run(sendsBefore);
    this.db.query("DELETE FROM drafts WHERE updated<? AND state NOT IN ('pending','sending')").run(sendsBefore);
  }
}
