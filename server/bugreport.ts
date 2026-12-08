// Fehler melden oder Idee vorschlagen: Titel, Beschreibung und optional Diagnosedaten über den Einreichungsdienst (Inbox)
// an ein privates Repo des Projekts (Art "meldung" bzw. "idee"). Zurück kommt nur eine Nummer.
// Vor dem Senden wird alles Persönliche geschwärzt, und der Nutzer sieht vorher genau den Text.
import { createHmac, timingSafeEqual } from "crypto";
import { sende, titelSauber, type InboxSchluessel } from "./inbox.ts";

export type Kind = "bug" | "idea";
export type Report = { title: string; text: string; diag?: string; kind?: Kind; kontakt?: string };
// via: "inbox" = über den Einreichungsdienst, "local" = Einreichen abgeschaltet (HERDR_APP_INBOX_URL leer)
export type Prepared = { kind: Kind; title: string; text: string; diag?: string; kontakt?: string; via: "inbox" | "local" };
export const kindOf = (v: unknown): Kind => (v === "idea" ? "idea" : "bug");
export class ReportError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const ESC = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Schlüssel, Tokens, Adressen und persönliche Pfade durch Platzhalter ersetzen.
// hosts: weitere Hostnamen (Adresse der App, Vorschau-Host, Cloudflare-Team-Domain), names: Ordnernamen der Projekte
export type RedactCtx = { home?: string; user?: string; host?: string; hosts?: string[]; names?: string[] };
// Geheimnisse: Schlüssel, Tokens, Passwörter, Zugangsdaten in Adressen. Gilt für jede Meldung, auch im privaten Repo.
const SECRET_RULES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "<privater-schlüssel>"],
  [/\bsk-ant-[\w-]{10,}/g, "<schlüssel>"],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, "<schlüssel>"],
  [/\bgsk_[A-Za-z0-9]{10,}/g, "<schlüssel>"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, "<schlüssel>"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "<schlüssel>"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "<schlüssel>"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "<schlüssel>"],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, "<schlüssel>"],
    // Telegram-Bot-Token auch mitten in Adressen (…/bot123456:AA…/sendMessage), daher kein \b davor
  [/(?<!\d)\d{6,12}:[A-Za-z0-9_-]{30,}/g, "<telegram-token>"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "<jwt>"],
  [/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, "$1 <geheim>"],
    // Variablen wie CLOUDFLARE_API_TOKEN=… oder DB_PASSWORD=…: \b greift nach "_" nicht, daher eigene Regel
  [/\b((?:[A-Za-z0-9]+_)+(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)(?:_[A-Za-z0-9]+)*["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi, "$1<geheim>"],
  [/\b((?:api[_-]?key|secret|token|password|passwort|pwd|auth)["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, "$1<geheim>"],
  [/(https?:\/\/)[^\s/:@]+:[^\s/@]+@/g, "$1<zugang>@"],
];
export const redactSecrets = (t: string): string => SECRET_RULES.reduce((s, [re, rep]) => s.replace(re, rep), String(t));
// Persönliches für öffentliche Meldungen: Adressen, IPs, lange Kennungen
const PERSONAL_RULES: [RegExp, string][] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<e-mail>"],
  [/\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>"],
  [/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, "<ip>"],
  [/\b[0-9a-f]{41,}\b/gi, "<hex>"],   // 40 Zeichen bleiben: Commit-Kennungen
];
export function redact(t: string, ctx: RedactCtx = {}): string {
  let s = redactSecrets(t);
  for (const [re, rep] of PERSONAL_RULES) s = s.replace(re, rep);
  if (ctx.home && ctx.home.length > 1) s = s.replace(new RegExp(ESC(ctx.home), "g"), "~");
  s = s.replace(/\/home\/[^/\s]+/g, "/home/<user>").replace(/\/Users\/[^/\s]+/g, "/Users/<user>");
  if (ctx.user && ctx.user.length > 2) s = s.replace(new RegExp("\\b" + ESC(ctx.user) + "\\b", "gi"), "<user>");
  if (ctx.host && ctx.host.length > 2 && ctx.host !== "localhost") s = s.replace(new RegExp("\\b" + ESC(ctx.host) + "\\b", "gi"), "<host>");
  // Längere zuerst: aus "preview-herdr.example.com" darf nicht "preview-<host>" werden, nur weil "herdr.example.com" auch drinsteht
  const words = (list: string[] | undefined) => [...new Set((list || []).map(x => String(x || "").trim()).filter(x => x.length > 2 && x !== "localhost"))].sort((a, b) => b.length - a.length);
  // Nur ganze Wörter (kein Buchstabe davor oder danach), aber auch in "name-agent-1" oder "preview-host"
  for (const h of words(ctx.hosts)) s = s.replace(new RegExp("(?<![\\p{L}\\p{N}_])" + ESC(h) + "(?![\\p{L}\\p{N}_])", "giu"), "<host>");
  for (const n of words(ctx.names)) s = s.replace(new RegExp("(?<![\\p{L}\\p{N}_])" + ESC(n) + "(?![\\p{L}\\p{N}_])", "giu"), "<projekt>");
  return s;
}

// Grenzen wie im Dienst (herdr-pocket-inbox, src/module/idee.ts): Text 10 bis 20000, Diagnose bis 12000, Titel 4 bis 200
const MAX_TEXT = 20_000, MAX_DIAG = 12_000, MAX_TITEL = 200, MAX_KONTAKT = 200;
// Steuerzeichen, Zeilentrenner und Richtungsumschalter: der Dienst lehnt sie in inst ab
const STEUER = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
// Höchstens n UTF-16-Einheiten (so zählt der Dienst), kein halbes Ersatzzeichenpaar am Ende
const kappe = (s: string, n: number) => s.slice(0, n).replace(/[\ud800-\udbff]$/, "");

export function prepare(r: Report, ctx: RedactCtx, inbox: boolean): Prepared {
  const title = kappe(titelSauber(redact(String(r.title || ""), ctx)), MAX_TITEL).trim();
  if (title.length < 4) throw new ReportError(400, "Bitte einen kurzen Titel angeben");
  const kind = kindOf(r.kind);
  // Nach dem Schwärzen prüfen: Platzhalter wie <e-mail> sind länger als manches Original, "~" kürzer als der Heimordner
  const text = redact(String(r.text || "").trim(), ctx).trim();
  if (text.length < 10) throw new ReportError(400, kind === "idea" ? "Bitte beschreiben, was du dir wünschst" : "Bitte beschreiben, was passiert ist");
  if (text.length > MAX_TEXT) throw new ReportError(400, "Die Beschreibung ist zu lang");
  const diag = r.diag ? redact(r.diag, ctx).slice(-MAX_DIAG).replace(/^[\udc00-\udfff]/, "").trim() : "";
  const kontakt = kappe(String(r.kontakt || "").replace(STEUER, " ").replace(/\s+/g, " ").trim(), MAX_KONTAKT).trim();
  return { kind, title, text, ...(diag ? { diag } : {}), ...(kontakt ? { kontakt } : {}), via: inbox ? "inbox" : "local" };
}

// Inhalt für die Inbox: genau Titel, Text und Diagnose der Vorschau
export function inhaltVon(p: Prepared): { titel: string; text: string; diag?: string } {
  return { titel: p.title, text: p.text, ...(p.diag ? { diag: p.diag } : {}) };
}

// Vorschau und Absenden: gesendet wird genau der Text der Vorschau. Der Server versiegelt ihn (HMAC mit einem Schlüssel,
// den nur er kennt), der Client schickt Text und Siegel zurück. So weicht nichts ab (Diagnose neu erzeugt, Uhrzeit,
// Protokoll), und der Client kann keinen ungeschwärzten oder beliebigen Text unterschieben.
type Sealed = Omit<Prepared, "via">;
export function sealReport(key: Uint8Array, p: Sealed): string {
  return createHmac("sha256", key).update(JSON.stringify([p.kind, p.title, p.text, p.diag || "", p.kontakt || ""])).digest("base64url");
}
export function unsealReport(key: Uint8Array, b: { kind?: unknown; title?: unknown; text?: unknown; diag?: unknown; kontakt?: unknown; sig?: unknown }, inbox: boolean): Prepared {
  if (typeof b.title !== "string" || typeof b.text !== "string" || typeof b.sig !== "string") throw new ReportError(400, "Bitte zuerst die Vorschau ansehen");
  const diag = typeof b.diag === "string" ? b.diag : "", kontakt = typeof b.kontakt === "string" ? b.kontakt : "";
  const p: Sealed = { kind: kindOf(b.kind), title: b.title, text: b.text, ...(diag ? { diag } : {}), ...(kontakt ? { kontakt } : {}) };
  const want = Buffer.from(sealReport(key, p)), got = Buffer.from(b.sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new ReportError(409, "Die Meldung passt nicht zur Vorschau, bitte Vorschau neu laden");
  return { ...p, via: inbox ? "inbox" : "local" };
}

export type MeldungDeps = {
  fetch: typeof fetch; inbox: string;   // inbox: Origin des Dienstes, "" = aus
  schluessel: () => Promise<InboxSchluessel>;
  inst: () => { version: string; name?: string };
};
export type MeldungAntwort = { nummer: string } | { gesendet: false; fehler: string; werte?: Record<string, string>; captcha?: true; aus?: true };

// An die Inbox, Art "meldung" bzw. "idee". Das Turnstile-Token gilt nur einmal: kein Wiederholversuch hier, die
// Oberfläche holt nach jedem Versuch eine neue Prüfung. Kontakt nur, wenn der Nutzer einen angegeben hat.
export async function meldungEinreichen(d: MeldungDeps, p: Prepared, turnstile: string): Promise<MeldungAntwort> {
  const nicht = (fehler: string, mehr: { captcha?: true; aus?: true; werte?: Record<string, string> } = {}): MeldungAntwort => ({ gesendet: false, fehler, ...mehr });
  if (!d.inbox) return nicht("Einreichen ist abgeschaltet", { aus: true });
  if (!turnstile) return nicht("Bitte erst die Prüfung lösen", { captcha: true });
  let k: InboxSchluessel;
  try { k = await d.schluessel(); } catch (e) { return nicht((e as Error).message || String(e)); }
  const inst = { ...d.inst(), ...(p.kontakt ? { kontakt: p.kontakt } : {}) };
  const r = await sende(d.fetch, d.inbox, k, p.kind === "idea" ? "idee" : "meldung", turnstile, inst, inhaltVon(p));
  if (r.ok) return { nummer: r.nummer };
  console.error((p.kind === "idea" ? "Idee" : "Meldung") + " nicht eingereicht: " + r.status + " " + r.fehler);
  return nicht(r.fehler, { ...(r.werte ? { werte: r.werte } : {}), ...(r.captcha ? { captcha: true as const } : {}) });
}
