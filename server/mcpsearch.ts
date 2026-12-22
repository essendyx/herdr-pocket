// Suche für den MCP-Endpunkt (Werkzeug search): Projekte (Name und Pfad), Verläufe aller Agent-Arten (auch beendete) und
// Dateiinhalte im Projektordner. Nur lesend. Nichts außerhalb des Projektordners: Verläufe zählen nur, wenn ihr Arbeitsordner
// darin liegt, Dateien sucht ripgrep nur in Ordnern, deren echter Pfad darin liegt, ohne Links zu folgen.
// Suchtext: Wörter, "Wortgruppen in Anführungszeichen"; alle müssen in derselben Nachricht bzw. Datei vorkommen,
// Groß/klein egal, wörtlich (keine Regex).
import { join, basename, relative } from "path";
import { existsSync, realpathSync, statSync } from "fs";
import { Database } from "bun:sqlite";
import { spawnGroup, armTimeout, killGroup, runCmd } from "./proc.ts";
import { lineText } from "./search.ts";
import { parseCodex } from "./agentlogs.ts";
import { parseAgy, agySummaries } from "./agy.ts";

export type SearchScope = "all" | "projects" | "chats" | "files";
export const SEARCH_SCOPES: SearchScope[] = ["all", "projects", "chats", "files"];
export type SearchOpts = {
  terms: string[]; scope: SearchScope;
  project?: string;        // genauer Projektname
  kinds?: string[];        // Agent-Arten (intern: claude, codex, agy, opencode)
  session?: string;        // nur dieser Verlauf (Agent-Filter)
  since?: number; until?: number;   // ms; Verläufe nach Zeit der Nachricht, Dateien nach Änderungszeit
  exts?: string[];         // Dateiendungen ohne Punkt
};
export type ChatMatch = { role: "user" | "assistant"; at?: number; snippet: string };
export type FileMatch = { line: number; text: string; before?: string; after?: string };
export type SearchHit =
  | { type: "project"; score: number; name: string; path: string; agents: number }
  | { type: "chat"; score: number; project: string; kind: string; session: string; cwd: string; agent?: string; last: number; count: number; matches: ChatMatch[] }
  | { type: "file"; score: number; project: string; path: string; size: number; mtime: number; count: number; matches: FileMatch[] };
export type SearchResult = { hits: SearchHit[]; notes: string[] };
export type SearchEnv = {
  root: string;                                  // Projektordner (echter Pfad)
  projects(): { name: string; path: string; abs: string; agents: number }[];
  projectOf(cwd: string): string;                // Projekt zu einem Arbeitsordner, "" außerhalb des Projektordners
  running(): { id: string; session?: string }[]; // laufende Agents mit ihrer Sitzung
  claudeDir: string; codexDir: string; agyDir: string; opencodeDb: string;
  maxFileMb?(): number;                          // größte durchsuchte Datei in MB (Einstellung, siehe SEARCH_FILE_MB)
  rg?: string;
};

export class SearchArgError extends Error {}

// ---------- Suchtext ----------
export const MAX_TERMS = 8;
export function parseTerms(q: unknown): string[] {
  const s = String(q ?? "").trim();
  if (s.length > 200) throw new SearchArgError("query is too long (max 200 characters)");
  const out: string[] = [];
  for (const m of s.matchAll(/"([^"]+)"|(\S+)/g)) {
    const t = (m[1] ?? m[2]).replace(/\s+/g, " ").trim().toLowerCase();
    if (t.length >= 2 && !out.includes(t)) out.push(t);
  }
  if (!out.length) throw new SearchArgError("query is missing or too short (at least one word with 2 or more characters)");
  return out.slice(0, MAX_TERMS);
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
export const hasAll = (text: string, terms: string[]) => { const l = flat(text).toLowerCase(); return terms.every(t => l.includes(t)); };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Alle Wörter als ganze Wörter (nicht nur als Teil, "the" nicht in "feather")
export function wholeWords(text: string, terms: string[]): boolean {
  return terms.every(t => new RegExp("(^|[^\\p{L}\\p{N}_])" + esc(t) + "($|[^\\p{L}\\p{N}_])", "iu").test(text));
}
// Treffer im Ausschnitt mit **…** markieren
function mark(s: string, terms: string[]): string {
  const re = new RegExp("(" + [...terms].sort((a, b) => b.length - a.length).map(esc).join("|") + ")", "gi");
  return s.replace(re, "**$1**");
}
// Ausschnitt um den ersten Treffer: bevorzugt die ganze Suche als Wortgruppe, sonst das erste vorkommende Wort
export function snippetOf(text: string, terms: string[], ctx = 110): string {
  const f = flat(text), l = f.toLowerCase();
  const whole = terms.join(" ");
  let i = terms.length > 1 ? l.indexOf(whole) : -1, len = whole.length;
  if (i < 0) {
    i = -1; len = 0;
    for (const t of terms) { const j = l.indexOf(t); if (j >= 0 && (i < 0 || j < i)) { i = j; len = t.length; } }
  }
  if (i < 0) return mark(f.slice(0, ctx * 2), terms) + (f.length > ctx * 2 ? "…" : "");
  const a = Math.max(0, i - ctx), b = Math.min(f.length, i + len + ctx);
  return (a > 0 ? "…" : "") + mark(f.slice(a, b), terms) + (b < f.length ? "…" : "");
}

// 1 bei jetzt, 0 nach `days` Tagen und davor
const recency = (t: number, now: number, days: number) => t > 0 ? Math.max(0, Math.min(1, 1 - (now - t) / (days * 864e5))) : 0;
const log2 = (n: number) => Math.log2(1 + n);
// Längster Begriff zuerst: der seltenste, damit ripgrep am wenigsten Zeilen liefert
const primary = (terms: string[]) => [...terms].sort((a, b) => b.length - a.length)[0];

// ---------- ripgrep mit Grenze ----------
const RG_TIMEOUT = 20_000;
// Liest die Ausgabe im Strom und gibt jede Zeile sofort weiter. Zeilen über maxLine werden beim Lesen verworfen (sie zählen
// auch nicht für maxBytes), onLong bekommt nur ihren Anfang: sonst füllte eine einzige Riesenzeile (JSON-Dump, Log) den
// Speicher und beendete die Suche.
async function rgLines(argv: string[], maxBytes: number, onLine: (l: string) => void, maxLine = Infinity, onLong?: (head: string) => void, timeoutMs = RG_TIMEOUT): Promise<{ truncated: boolean; failed: boolean; missing?: boolean; bytes: number }> {
  let p: ReturnType<typeof spawnGroup>;
  try { p = spawnGroup(argv, { stderr: "ignore" }); } catch { return { truncated: false, failed: true, missing: true, bytes: 0 }; }
  let timedOut = false;
  const disarm = armTimeout(p, timeoutMs, 3000, () => { timedOut = true; });
  let truncated = false, bytes = 0, any = false;
  // Angefangene Zeile in Stücken, erst am Zeilenende zusammengesetzt (nicht je Block neu durchsucht)
  let parts: string[] = [], len = 0, skip = false;
  const add = (s: string) => {
    if (skip || !s) return;
    parts.push(s); len += s.length; bytes += s.length;
    if (len <= maxLine) return;
    onLong?.(parts.join("").slice(0, 8192));
    bytes -= len; parts = []; skip = true;
  };
  const end = () => { any = true; if (!skip) onLine(parts.join("")); parts = []; len = 0; skip = false; };
  const dec = new TextDecoder();
  try {
    for await (const chunk of p.stdout as any as AsyncIterable<Uint8Array>) {
      const s = dec.decode(chunk, { stream: true });
      let from = 0;
      for (let nl = s.indexOf("\n"); nl >= 0; nl = s.indexOf("\n", from)) { add(s.slice(from, nl)); end(); from = nl + 1; }
      add(s.slice(from));
      if (bytes > maxBytes) { truncated = true; killGroup(p); break; }
    }
    if (parts.length && !truncated) end();
  } catch { truncated = true; killGroup(p); } finally { disarm(); }
  const code = await p.exited;
  return { truncated: truncated || timedOut, failed: !truncated && !timedOut && code > 1 && !any, bytes };
}

// ---------- Projekte ----------
function projectHits(env: SearchEnv, o: SearchOpts): SearchHit[] {
  const out: SearchHit[] = [];
  const whole = o.terms.join(" ");
  for (const p of env.projects()) {
    if (o.project && p.name.toLowerCase() !== o.project.toLowerCase()) continue;
    const name = p.name.toLowerCase();
    if (!hasAll(p.name + " " + p.path, o.terms)) continue;
    let score = 40;
    if (name === whole) score += 60;
    else if (o.terms.every(t => name.includes(t))) score += name.startsWith(o.terms[0]) ? 45 : 35;
    score += Math.min(10, p.agents * 5);
    out.push({ type: "project", score, name: p.name, path: p.path, agents: p.agents });
  }
  return out;
}

// ---------- Verläufe ----------
type ChatMsg = { kind: string; session: string; cwd: string; role: "user" | "assistant"; at: number; text: string };
const CHAT_BYTES = 40 * 1024 * 1024, CHAT_FILES = 80, CHAT_FILE_MAX = 64 * 1024 * 1024;

// Claude Code: rg liefert die Zeilen der Sitzungsdateien (ohne Subagents), gezählt werden nur deine Nachrichten und die Antworten.
// Werkzeugaufrufe, ihre Ergebnisse, Anhänge und API-Mitschnitte stehen je in einer eigenen, oft riesigen Zeile: zwei weitere
// rg behalten nur Nachrichten (user, assistant) ohne diese Teile, sonst füllen sie die Grenze.
// Suchtext und Ordner gehen als eigene Argumente an sh, nie in den Befehlstext.
const KEEP = ['"type":"user"', '"type":"assistant"'];
const DROP = ['"type":"tool_result"', '"type":"tool_use"', '"type":"attachment"', '"type":"api-request-blob"', '"type":"queue-operation"'];
const shq = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
export function claudeArgv(rg: string, term: string, dir: string): string[] {
  const script = '"$0" -i -F --no-heading --with-filename --no-line-number --no-messages --max-depth 2 -g "*.jsonl" --max-columns 60000 -- "$1" "$2"'
    + ' | "$0" -F ' + KEEP.map(k => "-e " + shq(k)).join(" ")
    + ' | "$0" -v -F ' + DROP.map(k => "-e " + shq(k)).join(" ");
  return ["sh", "-c", script, rg, term, dir];
}
async function claudeMsgs(env: SearchEnv, term: string, notes: string[]): Promise<ChatMsg[]> {
  if (!existsSync(env.claudeDir)) return [];
  const lines: string[] = [];
  const r = await rgLines(claudeArgv(env.rg || "rg", term, env.claudeDir), CHAT_BYTES, l => { lines.push(l); });
  if (r.failed) notes.push("Claude chats could not be searched (ripgrep failed)");
  if (r.truncated) notes.push("Claude chat search stopped at its size limit, results are incomplete; add words or filters");
  const out: ChatMsg[] = [];
  for (const l of lines) {
    const k = l.indexOf(".jsonl:");
    if (k < 0) continue;
    let o: any; try { o = JSON.parse(l.slice(k + 7)); } catch { continue; }
    const lt = lineText(o);
    if (!lt || !o.cwd) continue;
    out.push({ kind: "claude", session: basename(l.slice(0, k + 6), ".jsonl"), cwd: String(o.cwd), role: lt.role === "du" ? "user" : "assistant", at: Date.parse(o.timestamp) || 0, text: lt.text });
  }
  return out;
}

// Dateien mit Treffer, neueste zuerst; ältere als `since` können keine passende Nachricht haben
async function newestFiles(env: SearchEnv, argv: string[], o: SearchOpts): Promise<{ f: string; t: number }[]> {
  const r = await runCmd([env.rg || "rg", ...argv], { timeoutMs: RG_TIMEOUT });
  return r.out.split("\n").filter(Boolean)
    .map(f => { try { const s = statSync(f); return s.size <= CHAT_FILE_MAX ? { f, t: s.mtimeMs } : null; } catch { return null; } })
    .filter((x): x is { f: string; t: number } => !!x && !(o.since && x.t < o.since))
    .sort((a, b) => b.t - a.t).slice(0, CHAT_FILES);
}

function feedMsgs(feed: any[], base: Omit<ChatMsg, "role" | "at" | "text">, last: number): ChatMsg[] {
  const out: ChatMsg[] = [];
  for (const it of feed) if ((it.t === "user" || it.t === "text") && it.v) out.push({ ...base, role: it.t === "user" ? "user" : "assistant", at: it.at || last, text: String(it.v) });
  return out;
}

async function codexMsgs(env: SearchEnv, term: string, o: SearchOpts): Promise<ChatMsg[]> {
  const root = join(env.codexDir, "sessions");
  if (!existsSync(root)) return [];
  const out: ChatMsg[] = [];
  for (const { f, t } of await newestFiles(env, ["-i", "-F", "-l", "--no-messages", "-g", "rollout-*.jsonl", "--", term, root], o)) {
    const sid = f.match(/rollout-.*?-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/)?.[1];
    if (!sid) continue;
    let text = ""; try { text = await Bun.file(f).text(); } catch { continue; }
    const cwd = text.slice(0, 20000).match(/"type":"session_meta".*?"cwd":"((?:[^"\\]|\\.)*)"/)?.[1] || "";
    if (!cwd) continue;
    const info = parseCodex(text, cwd);
    out.push(...feedMsgs(info.feed, { kind: "codex", session: sid, cwd }, info.last || t));
  }
  return out;
}

async function agyMsgs(env: SearchEnv, term: string, o: SearchOpts): Promise<ChatMsg[]> {
  const brain = join(env.agyDir, "brain");
  if (!existsSync(brain)) return [];
  const sums = agySummaries(env.agyDir);
  const out: ChatMsg[] = [];
  for (const { f, t } of await newestFiles(env, ["-i", "-F", "-l", "--hidden", "--no-messages", "-g", "transcript_full.jsonl", "--", term, brain], o)) {
    const sid = f.slice(brain.length + 1).split("/")[0];
    const cwd = sums.get(sid)?.cwd || "";
    if (!cwd) continue;
    let text = ""; try { text = await Bun.file(f).text(); } catch { continue; }
    const info = parseAgy(text, cwd);
    out.push(...feedMsgs(info.feed, { kind: "agy", session: sid, cwd }, info.last || t));
  }
  return out;
}

// opencode: Textteile per LIKE (Groß/klein egal nur bei ASCII), eigener Lesezugriff
function opencodeMsgs(env: SearchEnv, term: string, o: SearchOpts): ChatMsg[] {
  if (!existsSync(env.opencodeDb)) return [];
  let d: Database | null = null;
  try {
    d = new Database(env.opencodeDb, { readonly: true });
    const like = "%" + term.replace(/[\\%_]/g, c => "\\" + c) + "%";
    const rows = d.query(`select p.session_id sid, p.data pdata, m.data mdata, s.directory dir, p.time_created at from part p
      join message m on m.id = p.message_id join session s on s.id = p.session_id
      where p.data like ?1 escape '\\' and p.time_created >= ?2 order by p.time_created desc limit 2000`).all(like, o.since || 0) as any[];
    const out: ChatMsg[] = [];
    for (const r of rows) {
      let pd: any, md: any; try { pd = JSON.parse(r.pdata); md = JSON.parse(r.mdata); } catch { continue; }
      if (pd.type !== "text" || pd.synthetic || pd.ignored || !r.dir) continue;
      out.push({ kind: "opencode", session: String(r.sid), cwd: String(r.dir), role: md.role === "user" ? "user" : "assistant", at: Number(r.at) || 0, text: String(pd.text || "") });
    }
    return out;
  } catch { return []; } finally { try { d?.close(); } catch {} }
}

const CHAT_SHOWN = 3;
async function chatHits(env: SearchEnv, o: SearchOpts, notes: string[], now: number): Promise<SearchHit[]> {
  const term = primary(o.terms);
  const want = (k: string) => !o.kinds || o.kinds.includes(k);
  const msgs = (await Promise.all([
    want("claude") ? claudeMsgs(env, term, notes) : [],
    want("codex") ? codexMsgs(env, term, o).catch(() => []) : [],
    want("agy") ? agyMsgs(env, term, o).catch(() => []) : [],
    want("opencode") ? opencodeMsgs(env, term, o) : [],
  ])).flat();
  const run = new Map(env.running().filter(a => a.session).map(a => [a.session!, a.id]));
  const proj = new Map<string, string>();
  const projectOf = (cwd: string) => { let p = proj.get(cwd); if (p === undefined) { p = env.projectOf(cwd); proj.set(cwd, p); } return p; };
  const by = new Map<string, { kind: string; session: string; cwd: string; project: string; msgs: ChatMsg[] }>();
  const seen = new Set<string>();
  for (const m of msgs) {
    if (o.session && m.session !== o.session) continue;
    if ((o.since || o.until) && !m.at) continue;
    if (o.since && m.at < o.since) continue;
    if (o.until && m.at > o.until) continue;
    if (!hasAll(m.text, o.terms)) continue;
    const project = projectOf(m.cwd);
    if (!project) continue;     // Arbeitsordner außerhalb des Projektordners
    if (o.project && project.toLowerCase() !== o.project.toLowerCase()) continue;
    const key = m.kind + ":" + m.session;
    const dup = key + ":" + m.at + ":" + m.role + ":" + m.text.length;
    if (seen.has(dup)) continue;
    seen.add(dup);
    let g = by.get(key);
    if (!g) { g = { kind: m.kind, session: m.session, cwd: m.cwd, project, msgs: [] }; by.set(key, g); }
    g.msgs.push(m);
  }
  const whole = o.terms.join(" ");
  const out: SearchHit[] = [];
  for (const g of by.values()) {
    g.msgs.sort((a, b) => b.at - a.at);
    const last = g.msgs[0].at;
    const phrase = o.terms.length > 1 && g.msgs.some(m => flat(m.text).toLowerCase().includes(whole));
    const words = g.msgs.some(m => wholeWords(m.text, o.terms));
    const agent = run.get(g.session);
    const score = 30 + 8 * log2(g.msgs.length) + (phrase ? 10 : 0) + (words ? 8 : 0) + 20 * recency(last, now, 30) + (agent ? 5 : 0);
    out.push({ type: "chat", score, project: g.project, kind: g.kind, session: g.session, cwd: g.cwd, agent, last, count: g.msgs.length,
      matches: g.msgs.slice(0, CHAT_SHOWN).map(m => ({ role: m.role, at: m.at || undefined, snippet: snippetOf(m.text, o.terms) })) });
  }
  return out;
}

// ---------- Dateien ----------
// Größte Datei, die durchsucht wird (MB), wählbar in der App und per set_settings (remote_control.search_max_file_mb)
export const SEARCH_FILE_MB = [1, 5, 10, 20, 50];
export const SEARCH_FILE_MB_DEFAULT = 10;
export const searchFileMbOf = (raw: unknown): number => SEARCH_FILE_MB.includes(raw as number) ? raw as number : SEARCH_FILE_MB_DEFAULT;
// Nie durchsucht: Abhängigkeiten, Git, Build-Reste ohne Aussage und alles, was nach Schlüssel oder Zugangsdaten aussieht.
// Versteckte Dateien und Ordner (.env, .claude/worktrees ...) und was .gitignore ausschließt lässt ripgrep ohnehin weg,
// Binärdateien auch.
export const FILE_EXCLUDES = ["node_modules/", ".git/", "site-packages/", "__pycache__/", "venv/", "*.min.js", "*.min.css", "*.map", "*.lock", "package-lock.json", "*.lockb",
  "*.pem", "*.key", "*.p12", "*.pfx", "*.jks", "*.kdbx", "*.keystore", "id_rsa*", "id_ed25519*", "id_ecdsa*", "*.env", "*secret*", "*credential*", "*.tokens", "*token*.json"];
// FILE_BYTES: so viel Ausgabe höchstens auswerten (im Speicher bleiben nur Ausschnitte)
const FILE_BYTES = 200 * 1024 * 1024, FILE_LINES_PER_FILE = 50, FILE_SHOWN = 3, LINE_CTX = 100;
const LINE_MB = 4, LONG_SHOWN = 3;   // längere Zeilen (als JSON von ripgrep) werden übersprungen, so viele Dateien nennt der Hinweis

// Eigene Kopie: ein Ausschnitt verweist sonst intern auf die ganze Zeile und hält sie im Speicher
const own = (s: string): string => JSON.parse(JSON.stringify(s));
// Zeile kürzen, Treffer in der Mitte
function clipLine(s: string, terms: string[]): string {
  const t = s.replace(/\s+$/, "").replace(/\t/g, "  ");
  if (t.length <= LINE_CTX * 2) return mark(t.trim(), terms);
  return snippetOf(t, terms, LINE_CTX);
}
const clipCtx = (s: string | undefined) => s === undefined ? undefined : (x => x.length > 160 ? x.slice(0, 160) + "…" : x)(s.replace(/\s+$/, "").replace(/\t/g, "  ").trim()) || undefined;

// Echter Pfad muss im Projektordner liegen
export function inside(root: string, dir: string): string | null {
  let real: string; try { real = realpathSync(dir); } catch { return null; }
  return real === root || real.startsWith(root + "/") ? real : null;
}

// list: nur die Namen der Dateien mit Treffer, sonst Trefferzeilen als JSON
export function rgFileArgs(o: SearchOpts, maxFileMb = SEARCH_FILE_MB_DEFAULT, list = false): string[] {
  const a = [...(list ? ["-l"] : ["--json", "--max-count", String(FILE_LINES_PER_FILE), "-C", "1"]), "-i", "-F", "--no-messages", "--max-filesize", maxFileMb + "M"];
  // Erst die Endungen, dann die Ausschlüsse: bei ripgrep gewinnt die spätere Regel
  for (const e of o.exts || []) a.push("--iglob", "*." + e);
  for (const g of FILE_EXCLUDES) a.push("--iglob", "!" + g);
  for (const t of o.terms) a.push("-e", t);
  return a;
}

// Pfade in Gruppen für die Befehlszeile (Linux erlaubt zusammen etwa 2 MB)
export function chunkPaths(paths: string[], max = 500_000): string[][] {
  const out: string[][] = [];
  let len = Infinity;
  for (const x of paths) {
    if (len + x.length > max) { out.push([]); len = 0; }
    out[out.length - 1].push(x); len += x.length;
  }
  return out;
}

async function fileHits(env: SearchEnv, o: SearchOpts, notes: string[], now: number): Promise<SearchHit[]> {
  let dir: string | null;
  if (o.project) {
    const p = env.projects().find(x => x.name.toLowerCase() === o.project!.toLowerCase());
    dir = p ? inside(env.root, p.abs) : null;
  } else dir = inside(env.root, env.root);
  if (!dir) return [];
  // lines: fertig gekürzte Treffer und Nachbarzeilen; hits: Trefferzeilen mit den Wörtern darin
  type F = { path: string; lines: Map<number, string>; hits: Map<number, string[]>; words: boolean };
  const files = new Map<string, F>(), long = new Set<string>();
  const onLine = (l: string) => {
    if (!l) return;
    let ev: any; try { ev = JSON.parse(l); } catch { return; }
    if (ev.type !== "match" && ev.type !== "context") return;
    const path = ev.data?.path?.text, text = ev.data?.lines?.text, n = ev.data?.line_number;
    if (typeof path !== "string" || typeof text !== "string" || typeof n !== "number") return;
    let f = files.get(path);
    if (!f) { f = { path, lines: new Map(), hits: new Map(), words: false }; files.set(path, f); }
    if (f.hits.has(n)) return;   // schon beim vorigen Wort gefunden
    if (ev.type === "context") { const c = clipCtx(text); if (c) f.lines.set(n, own(c)); return; }
    f.lines.set(n, own(clipLine(text, o.terms)));
    const low = text.toLowerCase(), here = o.terms.filter(t => low.includes(t));
    f.hits.set(n, here);
    if (!f.words) f.words = wholeWords(text, here);
  };
  const onLong = (head: string) => {
    const m = /^\{"type":"match","data":\{"path":\{"text":("(?:[^"\\]|\\.)*")/.exec(head);
    if (m) long.add(relative(env.root, JSON.parse(m[1])));
  };
  // Zeit und Ausgabe gelten für alle Läufe zusammen
  const rg = env.rg || "rg", mb = env.maxFileMb?.(), until = Date.now() + RG_TIMEOUT;
  let bytes = FILE_BYTES, truncated = false, failed = false;
  const run = async (args: string[], line: (l: string) => void) => {
    const left = until - Date.now();
    if (left <= 0 || bytes <= 0) { truncated = true; return null; }
    const r = await rgLines([rg, ...args], bytes, line, LINE_MB * 1024 * 1024, onLong, left);
    bytes -= r.bytes;
    if (r.truncated) truncated = true;
    return r;
  };
  if (o.terms.length === 1) failed = !!(await run([...rgFileArgs(o, mb), "--", dir], onLine))?.failed;
  else {
    // Mehrere Wörter: erst die Dateien, in denen alle vorkommen, dann daraus die Zeilen je Wort. In einem Lauf für alle
    // Wörter füllte ein häufiges die Zeilen je Datei (FILE_LINES_PER_FILE), bevor das seltene an der Reihe ist.
    // -l ohne Ausgabe und mit Fehlercode heißt nur: ein Ordner war nicht lesbar. Gescheitert ist es nur ohne ripgrep.
    const lists = await Promise.all(o.terms.map(async t => {
      const s = new Set<string>();
      if ((await run([...rgFileArgs({ ...o, terms: [t] }, mb, true), "--", dir!], l => { if (l) s.add(l); }))?.missing) failed = true;
      return s;
    }));
    const [least, ...rest] = lists.sort((a, b) => a.size - b.size);
    const both = [...least].filter(x => rest.every(s => s.has(x)));
    for (const t of o.terms) for (const c of chunkPaths(both)) await run([...rgFileArgs({ ...o, terms: [t] }, mb), "--", ...c], onLine);
  }
  if (failed) { notes.push("File search failed (ripgrep)"); return []; }
  if (truncated) notes.push("File search stopped at its size or time limit, results are incomplete; add words, a project or file_type");
  if (long.size) notes.push(`Skipped matching lines over ${LINE_MB} MB in: ` + [...long].slice(0, LONG_SHOWN).join(", ") + (long.size > LONG_SHOWN ? ` and ${long.size - LONG_SHOWN} more files` : ""));
  const out: SearchHit[] = [];
  for (const f of files.values()) {
    if (!f.hits.size) continue;
    const rel = relative(env.root, f.path);
    if (rel.startsWith("..") || rel.startsWith("/")) continue;
    let st; try { st = statSync(f.path); } catch { continue; }
    const mtime = st.mtimeMs;
    if (o.since && mtime < o.since) continue;
    if (o.until && mtime > o.until) continue;
    const project = env.projectOf(f.path) || rel.split("/")[0];
    const name = basename(rel).toLowerCase();
    const nameAll = o.terms.every(t => name.includes(t)), pathAny = o.terms.some(t => rel.toLowerCase().includes(t));
    const depth = rel.split("/").length - 2;
    const all = (n: number) => f.hits.get(n)!.length === o.terms.length;
    const nums = [...f.hits.keys()].sort((a, b) => Number(all(b)) - Number(all(a)) || a - b);
    const same = o.terms.length > 1 && all(nums[0]);
    const score = 25 + 8 * log2(nums.length) + (nameAll ? 20 : pathAny ? 8 : 0) + (same ? 12 : 0) + (f.words ? 10 : 0) + 8 * recency(mtime, now, 90) - Math.min(5, Math.max(0, depth));
    // Bevorzugt Zeilen mit allen Wörtern, dann solche, die ein noch nicht gezeigtes Wort bringen, sonst die ersten Treffer
    const seen = new Set<string>(), fresh = nums.filter(n => { const neu = f.hits.get(n)!.some(t => !seen.has(t)); for (const t of f.hits.get(n)!) seen.add(t); return neu; });
    const best = [...new Set([...fresh, ...nums])].slice(0, FILE_SHOWN).sort((a, b) => a - b);
    out.push({ type: "file", score, project, path: rel, size: st.size, mtime, count: nums.length,
      matches: best.map(n => ({ line: n, text: f.lines.get(n)!, before: f.hits.has(n - 1) ? undefined : f.lines.get(n - 1), after: f.hits.has(n + 1) ? undefined : f.lines.get(n + 1) })) });
  }
  return out;
}

// ---------- Zusammen ----------
const TYPE_ORDER = { project: 0, chat: 1, file: 2 };
const keyOf = (h: SearchHit) => h.type === "project" ? h.name : h.type === "chat" ? h.session : h.path;
export async function runSearch(env: SearchEnv, o: SearchOpts, now = Date.now()): Promise<SearchResult> {
  const notes: string[] = [];
  const timed = !!(o.since || o.until);
  const [p, c, f] = await Promise.all([
    o.scope === "all" || o.scope === "projects" ? (timed && o.scope === "all" ? [] : projectHits(env, o)) : [],
    o.scope === "all" || o.scope === "chats" ? chatHits(env, o, notes, now) : [],
    o.scope === "all" || o.scope === "files" ? fileHits(env, o, notes, now) : [],
  ]);
  const hits = [...p, ...c, ...f].sort((a, b) => b.score - a.score || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || keyOf(a).localeCompare(keyOf(b)));
  return { hits, notes };
}

// Ergebnisse eine Minute merken, damit weitere Seiten (offset) nicht neu suchen
export function makeSearcher(env: SearchEnv, ttl = 60_000, run = runSearch): (o: SearchOpts) => Promise<SearchResult> {
  const cache = new Map<string, { at: number; r: Promise<SearchResult> }>();
  return o => {
    const key = JSON.stringify([o, env.maxFileMb?.()]), now = Date.now();
    for (const [k, v] of cache) if (now - v.at > ttl) cache.delete(k);
    const hit = cache.get(key);
    if (hit) return hit.r;
    const r = run(env, o, now);
    cache.set(key, { at: now, r });
    r.catch(() => cache.delete(key));
    while (cache.size > 20) cache.delete(cache.keys().next().value!);
    return r;
  };
}
