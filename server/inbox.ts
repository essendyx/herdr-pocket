// Client für den Einreichungsdienst (herdr-pocket-inbox): Die App signiert Meldungen mit einem eigenen Ed25519-Schlüssel
// und schickt sie vom Server aus an die Inbox (der Browser spricht nie selbst mit ihr, nur die Prüfseite /pruefen läuft
// als iframe). Protokoll: POST /v1/einreichung, Kopfzeilen x-inbox-key (roher öffentlicher Schlüssel, base64url ohne
// Auffüllung), x-inbox-ts (Millisekunden), x-inbox-sig (Signatur über "herdr-inbox-v1\n<ts>\n<sha256hex(rumpf)>").
import { existsSync, readFileSync, writeFileSync, linkSync, unlinkSync } from "fs";
import { join } from "path";

export const INBOX_STANDARD = "https://inbox.dennis-buerger.de";

export type InboxArt = "chat" | "idee" | "meldung";
export type InboxSchluessel = { key: string; sign(msg: Uint8Array): Promise<string> };
// fehler: eigener deutscher Text, Schlüssel in web/lang-en.js; Zahlen und Text des Dienstes stehen in werte (Platzhalter
// {n}, {grund}), damit die Oberfläche ihn mit T(fehler, werte) übersetzen kann. captcha: Prüfung neu bestätigen.
export type InboxErgebnis = { ok: true; nummer: string }
  | { ok: false; status: number; fehler: string; werte?: Record<string, string>; captcha?: true; nochmal: boolean };

// Zeitlimit je Sendung: 20 s plus 1 s je angefangene 256 KiB Rumpf, höchstens 95 s (Cloudflare bricht nach 100 s ab)
export function sendeZeit(bytes: number): number {
  return Math.min(95_000, 20_000 + Math.ceil(bytes / (256 * 1024)) * 1000);
}

// HERDR_APP_INBOX_URL: nicht gesetzt = Standard, leer = aus, sonst nur eine https-Origin (http nur für localhost und
// 127.0.0.1, für Tests), ohne Pfad. Gibt die Origin ohne Schrägstrich am Ende zurück, "" = Inbox aus.
export function inboxOrigin(raw: string | undefined): string {
  if (raw === undefined) return INBOX_STANDARD;
  const s = raw.trim();
  if (!s) return "";
  const fehler = () => new Error("HERDR_APP_INBOX_URL ist ungültig, z. B. https://inbox.example.com (https, ohne Pfad), leer schaltet die Inbox ab");
  let u: URL;
  try { u = new URL(s); } catch { throw fehler(); }
  const lokal = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (!(u.protocol === "https:" || (u.protocol === "http:" && lokal))) throw fehler();
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash || u.username || u.password) throw fehler();
  return u.origin;
}

const b64u = (b: Uint8Array | ArrayBuffer) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");

// Schlüsselpaar der Installation: beim ersten Mal erzeugt, danach aus <state>/inbox-key.json (0600, privater Teil als
// JWK). Eine kaputte Datei wird nie still ersetzt, sonst bekäme die Installation unbemerkt eine neue Kennung.
// Gleichzeitige Aufrufe teilen sich ein Versprechen je Ordner; die Datei entsteht exklusiv (link schlägt bei Existenz
// fehl), so gewinnt bei zwei Prozessen genau ein Schlüssel und der Verlierer liest ihn ein.
const SCHLUESSEL = new Map<string, Promise<InboxSchluessel>>();
export function schluessel(stateDir: string): Promise<InboxSchluessel> {
  let p = SCHLUESSEL.get(stateDir);
  if (!p) {
    p = laden(stateDir);
    SCHLUESSEL.set(stateDir, p);
    p.catch(() => SCHLUESSEL.delete(stateDir));
  }
  return p;
}

async function ausDatei(datei: string): Promise<InboxSchluessel> {
  let jwk: JsonWebKey, priv: CryptoKey;
  try {
    jwk = JSON.parse(readFileSync(datei, "utf8")) as JsonWebKey;
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.d !== "string" || typeof jwk.x !== "string") throw 0;
    if (Buffer.from(jwk.x, "base64url").length !== 32) throw 0;
    priv = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["sign"]);
  } catch {
    throw new Error(`Schlüsseldatei ${datei} ist unbrauchbar. Prüfen oder löschen, dann entsteht eine neue Kennung`);
  }
  return { key: jwk.x as string, sign: async msg => b64u(await crypto.subtle.sign("Ed25519", priv, msg as BufferSource)) };
}

async function laden(stateDir: string): Promise<InboxSchluessel> {
  const datei = join(stateDir, "inbox-key.json");
  if (existsSync(datei)) return ausDatei(datei);
  const paar = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", paar.privateKey);
  const tmp = datei + ".tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 8);
  writeFileSync(tmp, JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, d: jwk.d }), { mode: 0o600 });
  try {
    linkSync(tmp, datei);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    return ausDatei(datei);
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
  return { key: jwk.x as string, sign: async msg => b64u(await crypto.subtle.sign("Ed25519", paar.privateKey, msg as BufferSource)) };
}

// Eine Einreichung senden. Jede Sendung bekommt frische Zeit und Signatur (der Dienst lehnt Wiederholungen mit 409 ab)
// und braucht ein frisches Turnstile-Token (einmal verwendbar). nochmal: erneut versuchen lohnt sich (Netz, 5xx, 429).
export async function sende(
  f: typeof fetch, url: string, k: InboxSchluessel, art: InboxArt, turnstile: string,
  inst: { version: string; name?: string; kontakt?: string }, inhalt: unknown,
): Promise<InboxErgebnis> {
  const rumpf = new TextEncoder().encode(JSON.stringify({ art, turnstile, inst, inhalt }));
  const ts = String(Date.now());
  const hash = Buffer.from(await crypto.subtle.digest("SHA-256", rumpf)).toString("hex");
  const sig = await k.sign(new TextEncoder().encode(`herdr-inbox-v1\n${ts}\n${hash}`));
  let r: Response;
  try {
    r = await f(new URL("/v1/einreichung", url).toString(), {
      method: "POST",
      headers: { "content-type": "application/json", "x-inbox-key": k.key, "x-inbox-ts": ts, "x-inbox-sig": sig },
      body: rumpf,
      redirect: "error",
      signal: AbortSignal.timeout(sendeZeit(rumpf.length)),
    });
  } catch {
    return { ok: false, status: 0, fehler: NICHT_ERREICHBAR, nochmal: true };
  }
  let j: { nummer?: unknown; fehler?: unknown; nach?: unknown } = {};
  try { j = await r.json() as typeof j; } catch {}
  if (r.status === 202) {
    if (typeof j.nummer === "string" && j.nummer) return { ok: true, nummer: j.nummer };
    return { ok: false, status: 202, fehler: "Unerwartete Antwort der Inbox", nochmal: false };
  }
  const nochmal = r.status === 429 || r.status >= 500;
  const fremd = typeof j.fehler === "string" ? j.fehler.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200) : "";
  const nein = (fehler: string, mehr: { werte?: Record<string, string>; captcha?: true } = {}): InboxErgebnis => ({ ok: false, status: r.status, fehler, ...mehr, nochmal });
  if (r.status === 403) return /Prüfung|Turnstile|Captcha/i.test(fremd) ? nein("Die Prüfung ist abgelaufen oder fehlgeschlagen. Bitte neu bestätigen.", { captcha: true }) : nein("Einreichung abgelehnt.");
  if (r.status === 401) return nein("Signatur ungültig, bitte die Uhrzeit des Servers prüfen.");
  if (r.status === 409) return nein("Schon eingereicht.");
  if (r.status === 413) return nein("Zu groß für den Dienst.");
  if (r.status === 429) {
    // Retry-After in Sekunden, sonst nach aus dem Rumpf
    const kopf = Number(r.headers.get("retry-after")), sek = kopf > 0 ? kopf : typeof j.nach === "number" && j.nach > 0 ? j.nach : 0;
    return sek ? nein("Zu viele Einreichungen, bitte in {n} Minuten erneut versuchen.", { werte: { n: String(Math.ceil(sek / 60)) } })
      : nein("Zu viele Einreichungen, bitte später erneut versuchen.");
  }
  if (r.status >= 500 || r.status === 408) return nein(NICHT_ERREICHBAR);
  return fremd ? nein("Vom Dienst abgelehnt: {grund}", { werte: { grund: fremd } }) : nein("Vom Dienst abgelehnt.");
}
const NICHT_ERREICHBAR = "Dienst gerade nicht erreichbar, bitte später erneut senden.";

// Version für inst.version: der Dienst nimmt nur Semver (v1.2.3, auch mit -… oder +…). Läuft kein Release (Entwicklung,
// PR-Test), steht 0.0.0 mit dem Commit dahinter.
const SEMVER = /^v?\d+\.\d+\.\d+([-+][\w.]+)?$/;
export function instVersion(release: string | null | undefined, commit: string): string {
  if (release && release.length <= 40 && SEMVER.test(release)) return release;
  const c = /^[0-9a-f]{7,}/i.exec(commit || "");
  return "0.0.0+" + (c ? c[0].slice(0, 7).toLowerCase() : "unbekannt");
}

// Wie titelSauber des Dienstes (herdr-pocket-inbox, src/entschaerfen.ts): ANSI-Folgen, Steuer- und Richtungszeichen
// raus, Leerraum zu einem Leerzeichen. Bleiben weniger als 4 Zeichen, lehnt der Dienst den Titel ab.
export function titelSauber(s: string): string {
  return String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u0085\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ").trim();
}
