// Fehler zu einem Chat melden: Beschreibung, ganzer Verlauf, Metadaten, Screenshots und Ansicht als Paket.
// Eingereicht wird über den Einreichungsdienst (herdr-pocket-inbox, Client in inbox.ts): der legt daraus ein Issue und
// einen Branch mit allen Dateien im privaten Repo an und antwortet nur mit einer Nummer. Lokal liegt das Paket immer
// auch unter <Zustandsordner>/reports/<id>/ (vor dem Senden geschrieben, Rückfall und Quelle für "Erneut senden").
// Geschwärzt werden nur Geheimnisse (Schlüssel, Tokens, Passwörter): Pfade, Namen und Adressen braucht, wer den Fehler behebt.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { randomBytes } from "crypto";
import { sende, titelSauber, type InboxSchluessel } from "./inbox.ts";
export { titelSauber };
import type { FeedItem } from "./transcript.ts";
import { redactSecrets } from "./bugreport.ts";
import { mark, v, type Marked } from "./spans.ts";

export class ChatReportError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export const SEVERITIES = { low: "Gering", mid: "Mittel", high: "Hoch", block: "Blockiert" } as const;
export type Severity = keyof typeof SEVERITIES;
export const severityOf = (v: unknown): Severity => (typeof v === "string" && v in SEVERITIES ? v as Severity : "mid");

export type Shot = { name: string; type: string; data: Uint8Array };
export type AgentMeta = {
  id: string; kind: string; project: string; title: string; status: string; cwd: string; home?: string; workDir?: string;
  sessionId: string | null; model?: string | null; effort?: string | null; mode?: string | null; ctx?: number;
  branch?: string; commit?: string; dirty?: boolean;
};
export type ClientMeta = { ua?: string; screen?: string; viewport?: string; theme?: string; lang?: string; standalone?: boolean; online?: boolean; tz?: string; url?: string; at?: string };
export type ReportInput = {
  title: string; text: string; severity: Severity;
  agent: AgentMeta; feed: FeedItem[]; truncated: boolean;
  raw?: { name: string; text: string };       // Rohverlauf der Agent-Sitzung (JSONL), falls vorhanden
  diag: string;                               // Diagnose des Servers (App, System, Versionen, letzte Serverfehler)
  client: ClientMeta; errors: string[];       // Fehler, die die Seite zuletzt gesehen hat
  shots: Shot[]; view?: string;               // Screenshots und eingefrorene Ansicht des Chats (HTML)
};
export type Bundle = { id: string; title: string; severity: Severity; files: Map<string, Uint8Array>; summary: string };

const MAX_SHOTS = 6, MAX_SHOT = 5 * 1024 * 1024, MAX_VIEW = 4 * 1024 * 1024, MAX_RAW = 8 * 1024 * 1024;
const enc = new TextEncoder();

export function newId(now = new Date()): string {
  return now.toISOString().slice(0, 10) + "-" + randomBytes(3).toString("hex");
}

// Bilder vom Gerät: nur PNG, JPEG und WebP, erkannt an den ersten Bytes (nicht am angegebenen Typ)
export function readShots(list: unknown): Shot[] {
  if (!Array.isArray(list)) return [];
  if (list.length > MAX_SHOTS) throw new ChatReportError(400, "Höchstens 6 Bilder pro Meldung");
  return list.map((x: any, i) => {
    const data = new Uint8Array(Buffer.from(String(x?.data || "").replace(/^data:[^,]*,/, ""), "base64"));
    if (!data.length) throw new ChatReportError(400, "Ein Bild ist leer");
    if (data.length > MAX_SHOT) throw new ChatReportError(400, "Ein Bild ist zu groß");
    const type = imageType(data);
    if (!type) throw new ChatReportError(400, "Nur PNG, JPEG oder WebP als Bild");
    return { name: String(i + 1) + "." + type, type, data };
  });
}
export function imageType(b: Uint8Array): "png" | "jpg" | "webp" | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

// Eingefrorene Ansicht: Skripte, Ereignis-Attribute und eingebettete Rahmen raus, sie soll nur zeigen
export function cleanView(html: unknown): string | undefined {
  if (typeof html !== "string" || !html.trim()) return undefined;
  if (html.length > MAX_VIEW) throw new ChatReportError(400, "Die Ansicht ist zu groß");
  return html.replace(/<script[\s\S]*?<\/script\s*>/gi, "").replace(/<\/?(iframe|object|embed|base)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/javascript:/gi, "");
}

// Kurzlebige Fehler der Seite: höchstens 50, je Zeile 1000 Zeichen
export function readErrors(list: unknown): string[] {
  return Array.isArray(list) ? list.slice(-50).map(x => String(x ?? "").slice(0, 1000)) : [];
}

const stripCtl = (t: string) => String(t).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
const fence = (s: string) => { const n = Math.max(3, ...[...s.matchAll(/`{3,}/g)].map(m => m[0].length + 1)); return "`".repeat(n); };
const at = (x: { at?: number }) => (x.at ? " (" + new Date(x.at).toISOString().replace("T", " ").slice(0, 19) + " UTC)" : "");

// Verlauf als Markdown, ausführlicher als "Verlauf kopieren": Befehle mit Ausgabe, Diffs vollständig, Nummer je Eintrag
export function feedMarkdown(feed: FeedItem[], who: string): string {
  const out: string[] = [];
  feed.forEach((x, i) => {
    const n = "#" + (i + 1) + " ";
    if (x.t === "user") out.push("### " + n + "Nutzer" + at(x), "", x.v.trim(), "");
    else if (x.t === "text") out.push("### " + n + who + at(x), "", x.v.trim(), "");
    else if (x.t === "tool") out.push("- " + n + "Werkzeug `" + x.k + "` (" + x.s + "): " + x.a.replace(/\s+/g, " ").slice(0, 2000), "");
    else if (x.t === "compact") out.push("- " + n + "Verlauf zusammengefasst (" + x.trigger + ")", "");
    else if (x.t === "diff") { const body = x.lines.join("\n"); const f = fence(body); out.push("- " + n + "Änderung `" + x.f + "` (+" + x.add + " -" + x.del + (x.more ? ", gekürzt" : "") + ")", "", f + "diff", body, f, ""); }
    else if (x.t === "bash") { const o = [x.out, x.err ? "stderr:\n" + x.err : ""].filter(Boolean).join("\n"); const f = fence(o + x.cmd); out.push("- " + n + "Befehl" + at(x) + ": `" + x.cmd.replace(/`/g, "'") + "`", ...(o ? ["", f, o, f] : []), ""); }
  });
  return out.join("\n");
}

const KIND_NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "opencode" };
export const kindName = (k: string) => KIND_NAMES[k] || k;

function metaRows(r: ReportInput): [string, string][] {
  const a = r.agent, c = r.client;
  const rows: [string, string | undefined | null | false][] = [
    ["Schwere", SEVERITIES[r.severity]],
    ["Agent", kindName(a.kind) + (a.model ? ", " + a.model : "") + (a.effort ? ", Effort " + a.effort : "") + (a.mode ? ", Modus " + a.mode : "")],
    ["Status", a.status],
    ["Projekt", a.project + (a.title && a.title !== a.project ? ": " + a.title : "")],
    ["Ordner", a.cwd && "`" + a.cwd + "`"],
    ["Arbeitsordner", a.workDir && a.workDir !== a.cwd && "`" + a.workDir + "`"],
    ["Git", a.branch && "`" + a.branch + "`" + (a.commit ? " @ `" + a.commit + "`" : "") + (a.dirty ? ", nicht committete Änderungen" : "")],
    ["Sitzung", a.sessionId && "`" + a.sessionId + "`"],
    ["Kontext", a.ctx ? a.ctx + " % belegt" : ""],
    ["Verlauf", r.feed.length + " Einträge" + (r.truncated ? ", ältere fehlen" : "")],
    ["Gerät", [c.ua, c.screen && "Bildschirm " + c.screen, c.viewport && "Fenster " + c.viewport, c.standalone ? "installierte App" : "", c.theme && "Theme " + c.theme, c.lang && "Sprache " + c.lang].filter(Boolean).join(", ")],
    ["Zeit", (c.at || new Date().toISOString()) + (c.tz ? " (" + c.tz + ")" : "")],
  ];
  return rows.filter((x): x is [string, string] => !!x[1]).map(([k, v]) => [k, String(v).replace(/\|/g, "\\|").replace(/\n/g, " ")]);
}

// Alle Dateien des Pakets; alles Textliche ist schon geschwärzt
export function buildBundle(r: ReportInput, id = newId()): Bundle {
  const title = redactSecrets(r.title.trim()).slice(0, 200);
  if (title.length < 4 || titelSauber(title).length < 4) throw new ChatReportError(400, "Bitte einen kurzen Titel angeben");
  if (r.text.length > 20_000) throw new ChatReportError(400, "Die Beschreibung ist zu lang");
  const text = redactSecrets(r.text.trim());
  const who = kindName(r.agent.kind);
  const chat = redactSecrets(stripCtl(feedMarkdown(r.feed, who)));
  const rows = metaRows(r);
  const files = new Map<string, Uint8Array>();
  const put = (p: string, s: string | Uint8Array) => files.set(p, typeof s === "string" ? enc.encode(s) : s);
  const shots = r.shots.map(s => "screenshots/" + s.name);
  put("README.md", "# " + title + "\n\n" + text + "\n\n| | |\n|---|---|\n" + rows.map(([k, v]) => "| " + k + " | " + v + " |").join("\n") + "\n\n" +
    "## Dateien\n\n" +
    "- `chat.md`: ganzer Verlauf, lesbar, mit Nummern je Eintrag\n" +
    "- `feed.json`: derselbe Verlauf als Daten, so wie die App ihn zeigt\n" +
    (r.raw ? "- `" + r.raw.name + "`: Rohverlauf der Agent-Sitzung\n" : "") +
    "- `meta.json`: Agent, Gerät, Schwere, Zeit\n" +
    "- `diagnose.txt`: App-Stand, System, Versionen, letzte Serverfehler\n" +
    (r.errors.length ? "- `client-fehler.txt`: Fehler, die die Seite zuletzt gesehen hat\n" : "") +
    (r.view ? "- `ansicht.html`: eingefrorene Ansicht des Chats im Browser öffnen\n" : "") +
    shots.map(s => "- `" + s + "`\n").join(""));
  put("chat.md", "# Verlauf: " + r.agent.project + "\n\n" + (r.truncated ? "_Ältere Einträge fehlen._\n\n" : "") + chat);
  put("feed.json", redactSecrets(JSON.stringify(r.feed, null, 1)));
  if (r.raw) put(r.raw.name, redactSecrets(r.raw.text.length > MAX_RAW ? r.raw.text.slice(-MAX_RAW) : r.raw.text));
  put("meta.json", redactSecrets(JSON.stringify({ id, title, severity: r.severity, agent: r.agent, client: r.client, feedItems: r.feed.length, truncated: r.truncated, created: new Date().toISOString() }, null, 2)));
  put("diagnose.txt", redactSecrets(r.diag));
  if (r.errors.length) put("client-fehler.txt", redactSecrets(r.errors.join("\n")));
  if (r.view) put("ansicht.html", redactSecrets(r.view));
  for (const s of r.shots) put("screenshots/" + s.name, s.data);
  const last = chatTail(chat, 6000);
  const summary = text + "\n\n| | |\n|---|---|\n" + rows.map(([k, v]) => "| " + k + " | " + v + " |").join("\n") + "\n" +
    (last ? "\n<details><summary>Letzte Einträge im Verlauf</summary>\n\n" + last + "\n\n</details>\n" : "");
  return { id, title, severity: r.severity, files, summary };
}

// Ende des Verlaufs, an einer Eintragsgrenze abgeschnitten
export function chatTail(md: string, max: number): string {
  if (md.length <= max) return md.trim();
  const cut = md.slice(-max), i = cut.search(/\n(?=### #|- #)/);
  return "…\n" + (i >= 0 ? cut.slice(i + 1) : cut).trim();
}

export const size = (n: number) => n < 1024 ? n + " B" : n < 1024 * 1024 ? (n / 1024).toFixed(1) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB";

// Lokale Kopie: alle Dateien des Pakets, dazu .einreichung.json mit Titel, Schwere, Zusammenfassung und später der
// Nummer der Inbox (wird nicht mitgesendet, dient nur "Erneut senden")
const EINREICHUNG = ".einreichung.json";
export function saveLocal(stateDir: string, b: Bundle): string {
  const dir = join(stateDir, "reports", b.id);
  for (const [p, d] of b.files) { const f = join(dir, p); mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); writeFileSync(f, d, { mode: 0o600 }); }
  writeFileSync(join(dir, EINREICHUNG), JSON.stringify({ id: b.id, title: b.title, severity: b.severity, summary: b.summary }), { mode: 0o600 });
  return dir;
}

const REPORT_ID = /^\d{4}-\d{2}-\d{2}-[0-9a-f]{6}$/;
const readJsonFile = (f: string): any => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

// Lokal liegendes Paket wieder einlesen (für "Erneut senden", auch nach Neustart). Nur echte Berichtsnummern, nur
// normale Dateien direkt im Ordner und unter screenshots/.
export function ladeLocal(stateDir: string, id: string): { b: Bundle; local: string; nummer?: string } | null {
  if (!REPORT_ID.test(id)) return null;
  const dir = join(stateDir, "reports", id);
  if (!existsSync(dir) || !lstatSync(dir).isDirectory()) return null;
  const files = new Map<string, Uint8Array>();
  const lies = (rel: string) => {
    for (const n of readdirSync(join(dir, rel)).sort()) {
      if (n.startsWith(".") || files.size >= 32) continue;
      const p = rel ? rel + "/" + n : n, st = lstatSync(join(dir, p));
      if (st.isFile()) files.set(p, new Uint8Array(readFileSync(join(dir, p))));
      else if (!rel && n === "screenshots" && st.isDirectory()) lies("screenshots");
    }
  };
  lies("");
  const e = readJsonFile(join(dir, EINREICHUNG)) || {}, meta = e.title ? {} : readJsonFile(join(dir, "meta.json")) || {};
  const title = String(e.title || meta.title || "Fehlerbericht " + id);
  const b: Bundle = { id, title, severity: severityOf(e.severity || meta.severity), files, summary: typeof e.summary === "string" ? e.summary : "" };
  return { b, local: dir, ...(typeof e.nummer === "string" && e.nummer ? { nummer: e.nummer } : {}) };
}
function merkeNummer(dir: string, b: Bundle, nummer: string) {
  const e = readJsonFile(join(dir, EINREICHUNG)) || { id: b.id, title: b.title, severity: b.severity, summary: b.summary };
  try { writeFileSync(join(dir, EINREICHUNG), JSON.stringify({ ...e, nummer }), { mode: 0o600 }); } catch (x) { console.error("Fehlerbericht: Nummer nicht gespeichert:", (x as Error).message); }
}

// ---------- Inhalt für die Inbox (Art chat) ----------
// Muss die Prüfung des Dienstes bestehen (herdr-pocket-inbox, src/module/chat.ts): nur diese Pfade, je Datei eine
// Grenze, nichts Leeres, Rumpf höchstens 64 MiB. Was zu groß ist, wird gekürzt (Text: das Ende bleibt) oder
// weggelassen; vollständig bleibt es in der lokalen Kopie.
export type ChatInhalt = { titel: string; schwere: Severity; zusammenfassung: string; dateien: { pfad: string; b64: string }[] };
const INBOX_FEST = new Set(["README.md", "chat.md", "feed.json", "meta.json", "diagnose.txt", "client-fehler.txt", "ansicht.html"]);
const INBOX_ROH = new Set(["transkript.jsonl", "transkript.txt"]);
const INBOX_BILD = /^screenshots\/[1-6]\.(png|jpg|webp)$/;
const MiB = 1024 * 1024;
// base64 aller Dateien samt Zusammenfassung. Klein genug, dass die Sendung auch bei langsamer Leitung im Zeitlimit
// (höchstens 95 s, inbox.ts sendeZeit) durchgeht; der Dienst nähme bis 64 MiB.
const MAX_GESAMT = 20 * MiB;
const MIN_REST = 256 * 1024;   // kürzer lohnt ein Text nicht, dann bleibt er nur lokal
const GEKUERZT = enc.encode("[… Anfang gekürzt, vollständig in der lokalen Kopie auf dem Server]\n");

const grenze = (p: string) => INBOX_BILD.test(p) ? 5 * MiB : p === "ansicht.html" ? 4 * MiB : INBOX_ROH.has(p) ? 8 * MiB : 4 * MiB;
// Pfad im Paket zu Pfad für die Inbox; ältere Pakete hatten andere Namen für Rohverlauf und Bilder
function inboxPfad(p: string): string | null {
  // gemini-sitzung.jsonl: Pakete aus der Zeit, als die App noch die Gemini CLI kannte
  if (p === "codex-sitzung.jsonl" || p === "gemini-sitzung.jsonl" || p === "antigravity-sitzung.jsonl") return "transkript.jsonl";
  const alt = /^screenshots\/0([1-6])\.(png|jpg|webp)$/.exec(p);
  if (alt) return "screenshots/" + alt[1] + "." + alt[2];
  return INBOX_FEST.has(p) || INBOX_ROH.has(p) || INBOX_BILD.test(p) ? p : null;
}
// Text auf max Bytes: das Ende behalten, an einer Zeilengrenze beginnen, Hinweis davor
function textEnde(d: Uint8Array, max: number): Uint8Array {
  let start = d.length - (max - GEKUERZT.length);
  const nl = d.indexOf(10, start);
  if (nl >= 0 && nl - start < 64 * 1024) start = nl + 1;
  while (start < d.length && (d[start] & 0xc0) === 0x80) start++;
  const out = new Uint8Array(GEKUERZT.length + d.length - start);
  out.set(GEKUERZT); out.set(d.subarray(start), GEKUERZT.length);
  return out;
}
// feed.json: ältere Einträge weglassen, bis es passt
function feedPassend(d: Uint8Array, max: number): Uint8Array | null {
  let list: unknown[];
  try { list = JSON.parse(new TextDecoder().decode(d)); } catch { return null; }
  if (!Array.isArray(list)) return null;
  let keep = Math.floor(list.length * Math.min(1, max / d.length) * 0.95);
  for (let i = 0; i < 40 && keep > 0; i++) {
    const out = enc.encode(JSON.stringify(list.slice(-keep), null, 1));
    if (out.length <= max) return out;
    keep = Math.floor(keep * 0.9);
  }
  return null;
}
function passend(p: string, d: Uint8Array): Uint8Array | null {
  if (!d.length) return null;
  const max = grenze(p);
  if (d.length <= max) return d;
  if (p === "feed.json") return feedPassend(d, max);
  if (p.endsWith(".md") || p.endsWith(".txt") || p.endsWith(".jsonl")) return textEnde(d, max);
  return null;   // Bilder, Ansicht, meta.json lassen sich nicht sinnvoll kürzen
}
const b64Laenge = (n: number) => Math.ceil(n / 3) * 4;

// Was von jeder Datei des Pakets an die Inbox geht: Pfad dort und Inhalt (gekürzt oder unverändert) oder nichts
type Plan = { dateien: Map<string, Uint8Array>; status: Map<string, "gekürzt" | "nur lokal"> };
function plane(b: Bundle, zusammenfassung: string): Plan {
  const dateien = new Map<string, Uint8Array>(), herkunft = new Map<string, string>(), status: Plan["status"] = new Map();
  for (const [p0, d0] of b.files) {
    const p = inboxPfad(p0);
    const weg = !p || dateien.has(p) || (INBOX_ROH.has(p) && [...dateien.keys()].some(k => INBOX_ROH.has(k)))
      || (INBOX_BILD.test(p) && imageType(d0) !== p.slice(p.lastIndexOf(".") + 1));
    const d = weg ? null : passend(p!, d0);
    if (!d) { status.set(p0, "nur lokal"); continue; }
    dateien.set(p!, d); herkunft.set(p!, p0);
    if (d !== d0) status.set(p0, "gekürzt");
  }
  // Gesamtgröße: zuerst das Entbehrlichste. Ansicht und Bilder fallen ganz weg, Texte (Rohverlauf, Verlauf, chat.md)
  // werden erst so weit gekürzt, dass es passt, und nur weggelassen, wenn davon zu wenig bliebe.
  const gesamt = () => zusammenfassung.length + [...dateien.values()].reduce((n, d) => n + b64Laenge(d.length), 0);
  const reihenfolge = ["ansicht.html", "transkript.jsonl", "transkript.txt", "feed.json", "chat.md", ...[6, 5, 4, 3, 2, 1].flatMap(n => ["png", "jpg", "webp"].map(t => "screenshots/" + n + "." + t))];
  for (const p of reihenfolge) {
    const ueber = gesamt() - MAX_GESAMT;
    if (ueber <= 0) break;
    const d = dateien.get(p);
    if (!d) continue;
    const p0 = herkunft.get(p)!, roh = b.files.get(p0)!;
    // Bytes, die noch Platz haben (base64 rechnet 4 Zeichen je 3 Bytes), etwas Luft für Rundung
    const platz = Math.floor((b64Laenge(d.length) - ueber) / 4) * 3 - 4;
    const kurz = platz >= MIN_REST && (INBOX_ROH.has(p) || p === "chat.md") ? textEnde(roh, platz)
      : platz >= MIN_REST && p === "feed.json" ? feedPassend(roh, platz) : null;
    if (kurz && kurz.length <= platz) { dateien.set(p, kurz); status.set(p0, "gekürzt"); }
    else { dateien.delete(p); status.set(p0, "nur lokal"); }
  }
  return { dateien, status };
}

export function inhaltAus(b: Bundle): ChatInhalt {
  // Höchstens 200 UTF-16-Einheiten (so zählt der Dienst), kein halbes Ersatzzeichenpaar am Ende
  const titel0 = titelSauber(b.title).slice(0, 200).replace(/[\ud800-\udbff]$/, "").trim();
  const titel = titel0.length >= 4 ? titel0 : "Fehlerbericht " + b.id;
  const zusammenfassung = b.summary.slice(0, 60_000);
  const { dateien } = plane(b, zusammenfassung);
  // Nach Pfad sortiert: aus dem Speicher und von der Platte entsteht derselbe Inhalt
  return { titel, schwere: b.severity, zusammenfassung, dateien: [...dateien].sort(([a], [c]) => (a < c ? -1 : a > c ? 1 : 0)).map(([pfad, d]) => ({ pfad, b64: Buffer.from(d).toString("base64") })) };
}

// Dateiliste für die Vorschau: Größe im Paket, dazu, was nicht so an die Inbox geht
export function dateiListe(b: Bundle): { path: string; size: string; mark?: "gekürzt" | "nur lokal" }[] {
  const { status } = plane(b, b.summary.slice(0, 60_000));
  return [...b.files].map(([path, d]) => { const mark = status.get(path); return { path, size: size(d.length), ...(mark ? { mark } : {}) }; });
}

// ---------- Einreichen ----------
export type EinreichenDeps = {
  fetch: typeof fetch; inbox: string; stateDir: string;   // inbox: Origin des Dienstes, "" = aus
  schluessel: () => Promise<InboxSchluessel>;
  inst: () => { version: string; name?: string };          // nie kontakt: der Chat-Bericht fragt nicht danach
};
export type ChatAntwort = { id: string; local: string; nummer: string }
  | { id: string; local: string; gesendet: false; fehler: string; werte?: Record<string, string>; captcha?: true; aus?: true };

// Paket an die Inbox. Das Turnstile-Token gilt nur einmal: kein Wiederholversuch hier (kam die erste Anfrage doch an,
// wäre es verbraucht), die Oberfläche holt nach jedem Versuch eine neue Prüfung und bietet "Erneut senden" an.
export async function einreichen(d: EinreichenDeps, b: Bundle, local: string, turnstile: string): Promise<ChatAntwort> {
  const nicht = (fehler: string, mehr: { captcha?: true; aus?: true; werte?: Record<string, string> } = {}): ChatAntwort => ({ id: b.id, local, gesendet: false, fehler, ...mehr });
  if (!d.inbox) return nicht("Einreichen ist abgeschaltet", { aus: true });
  if (!turnstile) return nicht("Bitte erst die Prüfung lösen", { captcha: true });
  let k: InboxSchluessel;
  try { k = await d.schluessel(); } catch (e) { return nicht((e as Error).message || String(e)); }
  const inhalt = inhaltAus(b), inst = d.inst();
  const r = await sende(d.fetch, d.inbox, k, "chat", turnstile, inst, inhalt);
  if (r.ok) { merkeNummer(local, b, r.nummer); return { id: b.id, local, nummer: r.nummer }; }
  console.error("Fehlerbericht " + b.id + " nicht eingereicht: " + r.status + " " + r.fehler);
  return nicht(r.fehler, { ...(r.werte ? { werte: r.werte } : {}), ...(r.captcha ? { captcha: true as const } : {}) });
}

// "Erneut senden": das lokal liegende Paket; schon eingereicht heißt nur die Nummer nennen. null = nicht gefunden.
export async function nochmalEinreichen(d: EinreichenDeps, id: string, turnstile: string): Promise<ChatAntwort | null> {
  const l = ladeLocal(d.stateDir, id);
  if (!l) return null;
  if (l.nummer) return { id, local: l.local, nummer: l.nummer };
  return einreichen(d, l.b, l.local, turnstile);
}

// Vorbereitete Pakete zwischen Vorschau und Absenden: gesendet wird genau, was die Vorschau gezeigt hat
export class Pending {
  private m = new Map<string, { b: Bundle; at: number }>();
  constructor(private ttlMs = 30 * 60_000, private max = 5) {}
  put(b: Bundle, now = Date.now()): void {
    for (const [k, v] of this.m) if (now - v.at > this.ttlMs) this.m.delete(k);
    while (this.m.size >= this.max) this.m.delete(this.m.keys().next().value!);
    this.m.set(b.id, { b, at: now });
  }
  take(id: string, now = Date.now()): Bundle | null {
    const v = this.m.get(id); this.m.delete(id);
    return v && now - v.at <= this.ttlMs ? v.b : null;
  }
}

// ---------- Beschreibung mit der KI verbessern ----------
export const OPTIMIZE_REPORT_SYSTEM = "Du formulierst einen Fehlerbericht für Entwickler. Du bekommst die Beschreibung des Nutzers und als Kontext " +
  "Angaben zum Agenten und das Ende des Chatverlaufs, in dem der Fehler auftrat. Schreib einen klaren, sachlichen Bericht in der Sprache der Beschreibung. " +
  "Erste Zeile: \"Titel: \" und ein kurzer, genauer Titel (höchstens 80 Zeichen). Dann eine Leerzeile, dann der Bericht in Markdown mit diesen Abschnitten: " +
  "## Zusammenfassung, ## Schritte zum Nachstellen (nummeriert), ## Erwartet, ## Tatsächlich, ## Betroffen (Bereich der App oder des Agenten), ## Vermutung. " +
  "Stütz dich nur auf Beschreibung und Kontext, erfinde nichts. Was sich nicht ableiten lässt, schreibst du als \"unbekannt\". " +
  "Konkrete Angaben (Fehlermeldungen, Dateien, Befehle, Nummern von Einträgen wie #12) übernimmst du wörtlich. " +
  "Keine Gedankenstriche, stattdessen Komma, Punkt oder Doppelpunkt. Gib nur Titelzeile und Bericht zurück, ohne Einleitung und ohne Codeblock drumherum.";

export const optimizeInput = (title: string, text: string, a: AgentMeta, feed: FeedItem[]): string => optimizeInputMarked(title, text, a, feed).text;
export function optimizeInputMarked(title: string, text: string, a: AgentMeta, feed: FeedItem[]): Marked {
  const ctx = chatTail(redactSecrets(stripCtl(feedMarkdown(feed, kindName(a.kind)))), 12_000);
  return mark("Agent: ", v("agent", kindName(a.kind)), ...(a.model ? [" (", v("modell", a.model), ")"] : []), ", Status ", v("status", a.status), ", Projekt ", v("projekt", a.project), "\n\n",
    "Ende des Chatverlaufs:\n<<<\n", v("verlauf", ctx), "\n>>>\n\nTitel des Nutzers: ", v("titel", title.trim() || "(keiner)"), "\n\nBeschreibung des Nutzers:\n<<<\n", v("beschreibung", text.trim()), "\n>>>");
}
export function parseOptimized(out: string, fallbackTitle: string): { title: string; text: string } {
  const s = out.trim().replace(/^```\w*\n([\s\S]*?)\n```$/, "$1").trim();
  const m = s.match(/^\s*(?:\*\*)?Titel:?(?:\*\*)?\s*(.+)\n+([\s\S]*)$/i);
  if (!m) return { title: fallbackTitle, text: s };
  return { title: m[1].replace(/\*\*/g, "").trim().slice(0, 200), text: m[2].trim() };
}
