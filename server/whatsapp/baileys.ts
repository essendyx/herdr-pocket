// WhatsApp, Verbindung über Baileys (verknüpftes Gerät wie WhatsApp Web). Übersetzt dessen Ereignisse in die einfachen Formen
// aus core.ts. Medien werden nie geladen, Gelesen-Haken und "online" nie gesetzt, Link-Vorschauen nie abgerufen.
import { Browsers, BufferJSON, DisconnectReason, fetchLatestWaWebVersion, initAuthCreds, makeCacheableSignalKeyStore, makeWASocket, normalizeMessageContent, proto, type WAMessage } from "baileys";
import { randomBytes } from "crypto";
import { WaError } from "./errors.ts";
import type { InChat, InContact, InMsg, WaCore, Wire } from "./core.ts";
import { usable, type WaStore } from "./store.ts";

// Baileys schreibt Nummern, Kennungen und Schlüssel ins Protokoll: ganz aus
const quiet: any = { level: "silent", child: () => quiet, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
const ms = (t: any) => { const n = Number(t ?? 0); return n > 1e12 ? n : n * 1000; };

// Anmeldedaten und Schlüssel in der eigenen Datenbank statt in vielen Dateien
export function authState(store: WaStore) {
  const db = store.db;
  const read = (type: string, id: string) => { const r = db.query("SELECT v FROM auth WHERE type=? AND id=?").get(type, id) as any; return r ? JSON.parse(r.v, BufferJSON.reviver) : null; };
  const put = (type: string, id: string, v: unknown) => v === null || v === undefined ? db.query("DELETE FROM auth WHERE type=? AND id=?").run(type, id)
    : db.query("INSERT OR REPLACE INTO auth(type,id,v) VALUES(?,?,?)").run(type, id, JSON.stringify(v, BufferJSON.replacer));
  const creds = read("creds", "") || initAuthCreds();
  return {
    creds,
    save: () => { put("creds", "", creds); },
    keys: {
      get: (type: string, ids: string[]) => {
        const out: any = {};
        for (const id of ids) { let v = read(type, id); if (v && type === "app-state-sync-key") v = proto.Message.AppStateSyncKeyData.fromObject(v); if (v) out[id] = v; }
        return out;
      },
      set: (data: any) => { db.transaction(() => { for (const type in data) for (const id in data[type]) put(type, id, data[type][id]); })(); },
      clear: () => { db.query("DELETE FROM auth WHERE type<>'creds'").run(); },
      async *listIds(type: string) { for (const r of db.query("SELECT id FROM auth WHERE type=?").all(type) as any[]) yield r.id as string; },
    },
  };
}
export const paired = (store: WaStore) => !!authState(store).creds.me?.id;

// Art und Text einer Nachricht; null für alles, was kein Gesprächsinhalt ist (Reaktionen, Schlüssel, Systemmeldungen)
export function contentOf(message: any): { type: string; text: string; quoted?: string; mentions?: string[] } | null {
  const c = contentRaw(message); if (!c) return null;
  const m: any = normalizeMessageContent(message) || {}, ids = Object.values(m).flatMap((x: any) => x?.contextInfo?.mentionedJid || []);
  return ids.length ? { ...c, mentions: ids } : c;
}
function contentRaw(message: any): { type: string; text: string; quoted?: string } | null {
  const m: any = normalizeMessageContent(message || undefined); if (!m) return null;
  const ctx = (x: any) => x?.contextInfo?.stanzaId || undefined;
  if (typeof m.conversation === "string" && m.conversation) return { type: "text", text: m.conversation };
  if (m.extendedTextMessage) return { type: "text", text: m.extendedTextMessage.text || "", quoted: ctx(m.extendedTextMessage) };
  const media: [string, string, (x: any) => string][] = [
    ["imageMessage", "image", x => x.caption], ["videoMessage", "video", x => x.caption], ["ptvMessage", "video", () => ""],
    ["documentMessage", "document", x => [x.fileName, x.caption].filter((v, i, a) => v && a.indexOf(v) === i).join("\n")],
    ["audioMessage", "audio", () => ""], ["stickerMessage", "sticker", () => ""],
    ["locationMessage", "location", x => [x.name, x.address].filter(Boolean).join(", ")], ["liveLocationMessage", "location", x => x.caption],
    ["contactMessage", "contact", x => x.displayName], ["contactsArrayMessage", "contact", x => x.displayName],
    ["pollCreationMessage", "poll", x => x.name], ["pollCreationMessageV2", "poll", x => x.name], ["pollCreationMessageV3", "poll", x => x.name],
    ["eventMessage", "event", x => x.name],
  ];
  for (const [k, type, text] of media) if (m[k]) return { type, text: String(text(m[k]) || ""), quoted: ctx(m[k]) };
  return null;
}
export function mapMessage(w: WAMessage): InMsg | null {
  const k = w.key, c = contentOf(w.message);
  if (!c || !k?.id || !k.remoteJid) return null;
  return { jid: k.remoteJid, alt: k.remoteJidAlt, id: k.id, ts: ms(w.messageTimestamp), me: !!k.fromMe, sender: k.participant || w.participant || undefined, senderAlt: k.participantAlt, notify: w.pushName || undefined, ...c };
}
const mapContact = (c: any): InContact => ({ jid: c.id, alt: c.phoneNumber, name: c.name && c.name !== c.username ? c.name : undefined, notify: c.notify || c.verifiedName || c.username });
const mapChat = (c: any): InChat => ({ jid: c.id, alt: c.pnJid, name: c.name || undefined, ts: c.conversationTimestamp ? ms(c.conversationTimestamp) : undefined, archived: typeof c.archived === "boolean" ? c.archived : undefined });
const lidsOf = (l: any[]) => l.flatMap(c => { const lid = c.lid || (String(c.id).endsWith("@lid") ? c.id : ""), pn = c.phoneNumber || (String(c.id).endsWith("@s.whatsapp.net") ? c.id : ""); return lid && pn ? [{ lid, pn }] : []; });

export class BaileysWire implements Wire {
  private sock: ReturnType<typeof makeWASocket> | null = null;
  private gen = 0;            // jede neue Verbindung und jedes Stoppen macht Ereignisse der alten ungültig
  private tries = 0;
  private sawQr = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private acks = new Map<string, (error: string) => void>();
  constructor(private core: WaCore, private store: WaStore) {}

  start() { this.stopSock(); this.tries = 0; this.sawQr = false; void this.open(); }
  stop() { this.stopSock(); this.core.onState({ state: "off" }); }
  private stopSock() {
    this.gen++; if (this.timer) clearTimeout(this.timer); this.timer = null;
    const s = this.sock; this.sock = null;
    try { s?.end(undefined); } catch {}
  }
  // Nur bei offener Verbindung kommt die Abmeldung wirklich an
  async logout() {
    if (!this.sock || this.core.state.state !== "open") return false;
    return await Promise.race([this.sock.logout().then(() => true), new Promise<boolean>(r => setTimeout(() => r(false), 10_000))]);
  }

  private async open() {
    const gen = ++this.gen, auth = authState(this.store), core = this.core;
    core.onState({ state: "connecting" });
    // Die mitgelieferte Version veraltet; ohne Netz fällt der Aufruf selbst auf sie zurück
    const { version } = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) } as any);
    if (gen !== this.gen) return;
    const sock = this.sock = makeWASocket({
      version, auth: { creds: auth.creds, keys: makeCacheableSignalKeyStore(auth.keys as any, quiet) }, logger: quiet,
      browser: Browsers.ubuntu("Chrome"), markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
      shouldIgnoreJid: (j: string) => !usable(String(j).replace(/[:_]\d+(?=@)/, "")),
      getMessage: async (k: any) => { const t = core.ownText(k.remoteJid || "", k.id || ""); return t ? { conversation: t } : undefined; },
    });
    // Fehler beim Verarbeiten einer Nachricht dürfen die Verbindung nicht beenden
    const on = (ev: any, fn: (d: any) => void) => sock.ev.on(ev, (d: any) => { if (gen === this.gen) try { fn(d); } catch {} });
    on("creds.update", u => { Object.assign(auth.creds, u); auth.save(); });
    on("lid-mapping.update", m => core.onLids([m]));
    on("messaging-history.set", h => {
      core.onLids([...(h.lidPnMappings || []), ...lidsOf(h.contacts || [])]);
      core.onContacts((h.contacts || []).map(mapContact)); core.onChats((h.chats || []).map(mapChat)); this.messages(h.messages || []);
    });
    on("messages.upsert", d => this.messages(d.messages || []));
    on("messages.update", l => { for (const { key, update } of l) {
      const at = { jid: key.remoteJid || "", alt: key.remoteJidAlt, id: key.id || "", me: !!key.fromMe, sender: key.participant || undefined, senderAlt: key.participantAlt };
      if (update.message === null) core.onEdit({ ...at, deleted: true });
      else { const ed = update.message?.editedMessage?.message, c = ed && contentOf(ed); if (c) core.onEdit({ ...at, text: c.text, mentions: c.mentions }); }
    } });
    for (const ev of ["contacts.upsert", "contacts.update"]) on(ev, l => { core.onLids(lidsOf(l)); core.onContacts(l.filter((c: any) => c.id).map(mapContact)); });
    for (const ev of ["chats.upsert", "chats.update"]) on(ev, l => core.onChats(l.filter((c: any) => c.id).map(mapChat)));
    for (const ev of ["groups.upsert", "groups.update"]) on(ev, l => core.onChats(l.filter((g: any) => g.id && g.subject).map((g: any) => ({ jid: g.id, name: g.subject }))));
    // Antwort des Servers auf eine eigene Nachricht; sendMessage selbst kehrt schon nach dem Abschicken zurück
    sock.ws.on("CB:ack,class:message", (n: any) => this.acks.get(n?.attrs?.id)?.(String(n.attrs.error || "")));
    on("connection.update", u => {
      if (u.qr) { this.sawQr = true; core.onState({ state: "pairing", qr: u.qr }); }
      if (u.connection === "open") {
        this.tries = 0; core.onState({ state: "open", me: auth.creds.me?.id });
        sock.groupFetchAllParticipating().then((g: any) => { if (gen === this.gen) core.onChats(Object.values(g).map((x: any) => ({ jid: x.id, name: x.subject }))); }, () => {});
      }
      if (u.connection === "close") this.closed(Number((u.lastDisconnect?.error as any)?.output?.statusCode) || 0, !!auth.creds.me?.id);
    });
  }
  private messages(l: WAMessage[]) { this.core.onMessages(l.map(mapMessage).filter((m): m is InMsg => !!m)); }
  private closed(code: number, linked: boolean) {
    this.stopSock();
    if (code === DisconnectReason.loggedOut) { this.core.onLoggedOut(); return this.core.onState({ state: "off", reason: linked ? "loggedOut" : "qrTimeout" }); }
    if (code === DisconnectReason.connectionReplaced) return this.core.onState({ state: "off", reason: "replaced" });
    if (code === DisconnectReason.forbidden) return this.core.onState({ state: "off", reason: "forbidden" });
    if (code !== DisconnectReason.restartRequired && !linked) return this.core.onState({ state: "off", reason: this.sawQr ? "qrTimeout" : "network" });
    // Nach dem Koppeln verlangt WhatsApp sofort eine neue Verbindung, sonst immer länger warten (höchstens 5 Minuten)
    const wait = code === DisconnectReason.restartRequired && this.tries === 0 ? 0 : Math.min(300_000, 2_000 * 2 ** this.tries);
    this.tries++;
    this.core.onState({ state: "connecting" });
    this.timer = setTimeout(() => void this.open(), wait);
  }
  async send(jid: string, text: string, q?: { id: string; me: boolean; sender: string; text: string }) {
    if (!this.sock) throw new Error("zu");
    const quoted: any = q ? { key: { remoteJid: jid, id: q.id, fromMe: q.me, participant: q.sender || undefined }, message: { conversation: q.text } } : undefined;
    const messageId = "3EB0" + randomBytes(9).toString("hex").toUpperCase();
    const ack = new Promise<string>((ok, no) => { this.acks.set(messageId, ok); setTimeout(() => no(new Error("ohne Bestätigung")), 45_000); });
    ack.catch(() => {});
    try {
      const r = await this.sock.sendMessage(jid, { text, linkPreview: null } as any, { messageId, ...(quoted ? { quoted } : {}) });
      if (await ack) throw new WaError(424, "WhatsApp hat die Nachricht abgelehnt, sie ging nicht raus. Bitte am Handy nachsehen, ob das Konto eingeschränkt ist.");
      return { id: r?.key?.id || messageId, ts: ms(r?.messageTimestamp) || Date.now() };
    } finally { this.acks.delete(messageId); }
  }
}
