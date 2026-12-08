// Fehler zu einem Chat melden: Beschreibung, ganzer Verlauf, Metadaten, Screenshots und Ansicht als Paket.
// Ziel ist ein privates GitHub-Repo (HERDR_APP_CHAT_REPORT_REPO): ein Issue mit Überblick und ein Branch report/<id>
// mit allen Dateien unter reports/<id>/, den ein Agent mit "git fetch" holt. Lokal liegt das Paket immer auch unter
// <Zustandsordner>/reports/<id>/ (Rückfall ohne gh, und zum Nachsehen auf dem Server).
// Geschwärzt werden nur Geheimnisse (Schlüssel, Tokens, Passwörter): Pfade, Namen und Adressen braucht, wer den Fehler behebt.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { randomBytes } from "crypto";
import type { Exec } from "./git.ts";
import type { FeedItem } from "./transcript.ts";
import { redactSecrets } from "./bugreport.ts";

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
    return { name: String(i + 1).padStart(2, "0") + "." + type, type, data };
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

const KIND_NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", agy: "Antigravity", opencode: "opencode" };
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
  if (title.length < 4) throw new ChatReportError(400, "Bitte einen kurzen Titel angeben");
  if (r.text.trim().length < 10) throw new ChatReportError(400, "Bitte beschreiben, was passiert ist");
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

export const branchOf = (id: string) => "report/" + id;
export const dirOf = (id: string) => "reports/" + id;

// Text des Issues: Beschreibung, Metadaten, Screenshots (aus dem Branch, nur für Leute mit Zugriff sichtbar), Weg zum Paket
export function issueText(b: Bundle, repo: string): string {
  const br = branchOf(b.id), dir = dirOf(b.id);
  const shots = [...b.files.keys()].filter(p => p.startsWith("screenshots/"));
  const raw = (p: string) => "https://github.com/" + repo + "/blob/" + br + "/" + dir + "/" + p + "?raw=true";
  let s = b.summary + "\n" +
    (shots.length ? "## Screenshots\n\n" + shots.map(p => "![" + p + "](" + raw(p) + ")").join("\n") + "\n\n" : "") +
    "## Paket\n\n[Alle Dateien](https://github.com/" + repo + "/tree/" + br + "/" + dir + ") im Branch `" + br + "`:\n\n" +
    "```\ngit fetch https://github.com/" + repo + " " + br + " && git checkout FETCH_HEAD -- " + dir + "\n```\n\n" +
    [...b.files.entries()].map(([p, d]) => "- `" + p + "` (" + size(d.length) + ")").join("\n") + "\n\n_Gemeldet aus der App, Bericht " + b.id + "._\n";
  // GitHub nimmt höchstens 65536 Zeichen: zuerst die Verlaufsvorschau kürzen
  if (s.length > 60_000) s = s.replace(/<details><summary>Letzte Einträge im Verlauf<\/summary>[\s\S]*?<\/details>\n/, "");
  return s.slice(0, 60_000);
}
export const size = (n: number) => n < 1024 ? n + " B" : n < 1024 * 1024 ? (n / 1024).toFixed(1) + " KB" : (n / 1024 / 1024).toFixed(1) + " MB";

export function saveLocal(stateDir: string, b: Bundle): string {
  const dir = join(stateDir, "reports", b.id);
  for (const [p, d] of b.files) { const f = join(dir, p); mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); writeFileSync(f, d, { mode: 0o600 }); }
  return dir;
}

// Paket als Branch ins Repo, über die Git-Daten-API (gh api): Blobs, Baum auf dem Standard-Branch, Commit, Ref
export async function pushBundle(exec: Exec, gh: string, repo: string, b: Bundle): Promise<string> {
  const tmp = mkdtempSync(join(tmpdir(), "herdr-report-"));
  let n = 0;
  const api = async (path: string, body?: unknown): Promise<any> => {
    const args = [gh, "api", "repos/" + repo + "/" + path];
    if (body !== undefined) { const f = join(tmp, "b" + n++ + ".json"); writeFileSync(f, JSON.stringify(body), { mode: 0o600 }); args.push("-X", "POST", "--input", f); }
    const r = await exec(args, { timeoutMs: 120_000 });
    if (r.code !== 0) throw new ChatReportError(502, "GitHub hat das Paket nicht angenommen: " + (r.err || r.out).trim().slice(0, 300));
    try { return JSON.parse(r.out); } catch { throw new ChatReportError(502, "Unerwartete Antwort von GitHub"); }
  };
  try {
    const info = await exec([gh, "api", "repos/" + repo, "--jq", ".default_branch"], { timeoutMs: 30_000 });
    if (info.code !== 0) throw new ChatReportError(502, "Repo für Fehlerberichte nicht erreichbar: " + (info.err || info.out).trim().slice(0, 200));
    const base = await api("git/ref/heads/" + (info.out.trim() || "main"));
    const parent = base.object.sha;
    const commit0 = await api("git/commits/" + parent);
    const tree: any[] = [];
    for (const [p, d] of b.files) {
      const blob = await api("git/blobs", { content: Buffer.from(d).toString("base64"), encoding: "base64" });
      tree.push({ path: dirOf(b.id) + "/" + p, mode: "100644", type: "blob", sha: blob.sha });
    }
    const t = await api("git/trees", { base_tree: commit0.tree.sha, tree });
    const c = await api("git/commits", { message: "Fehlerbericht " + b.id + ": " + b.title, tree: t.sha, parents: [parent] });
    await api("git/refs", { ref: "refs/heads/" + branchOf(b.id), sha: c.sha });
    return c.sha;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

export async function createIssue(exec: Exec, gh: string, repo: string, b: Bundle): Promise<string> {
  const tmp = mkdtempSync(join(tmpdir(), "herdr-report-"));
  try {
    const f = join(tmp, "body.md"); writeFileSync(f, issueText(b, repo), { mode: 0o600 });
    const args = [gh, "issue", "create", "-R", repo, "--title", b.title, "--body-file", f];
    let r = await exec([...args, "--label", "bug"], { timeoutMs: 60_000 });
    if (r.code !== 0 && /label/i.test(r.err + r.out)) r = await exec(args, { timeoutMs: 60_000 });
    if (r.code !== 0) throw new ChatReportError(502, "GitHub hat die Meldung nicht angenommen: " + (r.err || r.out).trim().slice(0, 300));
    return (r.out.match(/https:\/\/github\.com\/\S+\/issues\/\d+/) || [r.out.trim()])[0];
  } finally { rmSync(tmp, { recursive: true, force: true }); }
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

export function optimizeInput(title: string, text: string, a: AgentMeta, feed: FeedItem[]): string {
  const ctx = chatTail(redactSecrets(stripCtl(feedMarkdown(feed, kindName(a.kind)))), 12_000);
  return "Agent: " + kindName(a.kind) + (a.model ? " (" + a.model + ")" : "") + ", Status " + a.status + ", Projekt " + a.project + "\n\n" +
    "Ende des Chatverlaufs:\n<<<\n" + ctx + "\n>>>\n\nTitel des Nutzers: " + (title.trim() || "(keiner)") + "\n\nBeschreibung des Nutzers:\n<<<\n" + text.trim() + "\n>>>";
}
export function parseOptimized(out: string, fallbackTitle: string): { title: string; text: string } {
  const s = out.trim().replace(/^```\w*\n([\s\S]*?)\n```$/, "$1").trim();
  const m = s.match(/^\s*(?:\*\*)?Titel:?(?:\*\*)?\s*(.+)\n+([\s\S]*)$/i);
  if (!m) return { title: fallbackTitle, text: s };
  return { title: m[1].replace(/\*\*/g, "").trim().slice(0, 200), text: m[2].trim() };
}
