// Gemini CLI (Google): Verläufe, Sitzungszuordnung, Suche und Modellliste an einer Stelle.
// Verlauf: JSONL unter ~/.gemini/tmp/<projekt>/chats/session-<zeit>-<sitzung, erste 8 Zeichen>.jsonl
//   Zeile 1: Kopf {sessionId, projectHash, startTime, lastUpdated, kind}
//   danach Nachrichten {id, timestamp, type: user|gemini|info|error|warning, content, toolCalls?, tokens?, model?};
//   eine Nachricht kann mehrfach stehen (Werkzeugstatus scheduled → success), die letzte Fassung gilt.
//   {"$set": {...}} ändert nur den Kopf.
// Den Projektordner (<projekt>) ordnet ~/.gemini/projects.json zu ({projects: {"/pfad": "name"}}).
// Sitzungskennung: herdr erkennt Gemini nur am Bildschirm und meldet keine Sitzung. Die App startet Gemini darum mit
// "--session-id <uuid>" bzw. "--resume <uuid>" und liest die Kennung aus der Befehlszeile des Prozesses (/proc).
import { homedir } from "os";
import { join } from "path";
import { readFileSync, readdirSync, statSync, writeFileSync, renameSync, mkdirSync, openSync, readSync, closeSync } from "fs";
import { splitAnswers, stamp, type FeedItem, type PlanStep, type SessionInfo } from "./transcript.ts";
import { snippet, type SessionHits } from "./search.ts";
import { runCmd } from "./proc.ts";

const MAX_FEED = 600;
const MAX_DIFF_LINES = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const geminiHome = () => process.env.GEMINI_CLI_HOME || homedir();
export const geminiDir = (home = geminiHome()) => join(home, ".gemini");

const oneLine = (s: unknown, n = 120) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
function readJson(p: string): any { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } }

function blank(): SessionInfo {
  return { last: 0, pending: [], feed: [], plan: [], subs: 0, ctx: 0, model: null, effort: null, cfgAt: 0, mode: null, changes: [], browserAt: 0, openTool: null, dropped: null, workDir: "" };
}

// Unified-Diff (wie in agentlogs.ts): Kopfzeilen weg, ab dem ersten @@
function diffItem(file: string, unified: string): FeedItem | null {
  const all = String(unified || "").replace(/\n$/, "").split("\n");
  const start = all.findIndex(l => l.startsWith("@@"));
  if (start < 0) return null;
  const lines = all.slice(start).filter(l => !l.startsWith("\\ No newline"));
  return {
    t: "diff", f: file,
    add: lines.filter(l => l.startsWith("+")).length,
    del: lines.filter(l => l.startsWith("-")).length,
    lines: lines.slice(0, MAX_DIFF_LINES),
    ...(lines.length > MAX_DIFF_LINES ? { more: lines.length - MAX_DIFF_LINES } : {}),
  };
}

// ---------- Verlauf lesen ----------
// Werkzeuge von Gemini in den Namen, die der Feed auch bei Claude zeigt
const TOOL_NAME: Record<string, string> = {
  run_shell_command: "Bash", read_file: "Read", read_many_files: "Read", write_file: "Write", replace: "Edit", edit: "Edit",
  glob: "Glob", search_file_content: "Grep", grep_search: "Grep", grep: "Grep", list_directory: "List", ls: "List",
  web_fetch: "WebFetch", google_web_search: "WebSearch", save_memory: "Memory", write_todos: "TodoWrite",
};
const PLAN_STATE: Record<string, PlanStep[1]> = { completed: "done", done: "done", in_progress: "run", running: "run", active: "run" };
const OPEN = new Set(["scheduled", "validating", "executing", "awaiting_approval"]);
const FAILED = new Set(["error", "cancelled", "canceled"]);

// Eingebettete Kontextblöcke sind keine Nachrichten des Nutzers
const systemish = (t: string) => /^\s*<(session_context|system-reminder|environment_context)\b/.test(t);
const partsText = (content: unknown): string =>
  Array.isArray(content) ? content.filter((p: any) => p && typeof p.text === "string").map((p: any) => p.text).join("\n")
    : typeof content === "string" ? content : "";

// Zeilen in Nachrichten: gleiche id ersetzt die frühere Fassung, Reihenfolge des ersten Auftretens
export function geminiMessages(text: string): { head: any; msgs: any[] } {
  let head: any = null;
  const order: string[] = [], byId = new Map<string, any>();
  const t = text.trimStart();
  // Ältere Gemini-Versionen: eine JSON-Datei mit messages
  if (t.startsWith("{") && !t.split("\n", 1)[0].trim().endsWith("}")) {
    try { const o = JSON.parse(text); return { head: o, msgs: Array.isArray(o?.messages) ? o.messages : [] }; } catch {}
  }
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    let o: any; try { o = JSON.parse(l); } catch { continue; }
    if (!o || typeof o !== "object") continue;
    if (o.$set) { if (head) Object.assign(head, o.$set); continue; }
    if (!head && o.sessionId && !o.type) { head = o; continue; }
    if (Array.isArray(o.messages) && o.sessionId) { head = o; for (const m of o.messages) if (m?.id) { if (!byId.has(m.id)) order.push(m.id); byId.set(m.id, m); } continue; }
    const id = String(o.id || "");
    if (!id || !o.type) continue;
    if (!byId.has(id)) order.push(id);
    byId.set(id, o);
  }
  return { head, msgs: order.map(id => byId.get(id)) };
}

export function parseGemini(text: string, cwd = ""): SessionInfo {
  const { head, msgs } = geminiMessages(text);
  const info = blank();
  const feed: FeedItem[] = [];
  const at0 = Date.parse(head?.lastUpdated || head?.startTime || "") || 0;
  if (at0) info.last = at0;
  const rel = (f: string) => (cwd && f.startsWith(cwd + "/") ? f.slice(cwd.length + 1) : f);
  for (const m of msgs) {
    const at = Date.parse(m.timestamp || "") || 0;
    if (at) info.last = Math.max(info.last, at);
    if (m.type === "user") {
      const t = partsText(m.content).trim();
      if (t && !systemish(t)) feed.push({ t: "user", v: t, ...stamp(at) });
      continue;
    }
    if (m.type !== "gemini") continue;
    if (typeof m.model === "string" && m.model) info.model = m.model;
    if (m.tokens && Number(m.tokens.input)) info.ctx = Number(m.tokens.input) + (Number(m.tokens.cached) || 0);
    const txt = partsText(m.content);
    if (txt.trim()) { const sa = splitAnswers(txt); if (sa.v.trim() || sa.opts) feed.push({ t: "text", ...sa, ...stamp(at) }); }
    for (const c of Array.isArray(m.toolCalls) ? m.toolCalls : []) {
      const name = String(c?.name || ""), args = c?.args || {}, st = String(c?.status || "");
      // MCP-Werkzeuge heißen bei Gemini mcp_<dienst>_<werkzeug>; der Browser bekommt die Schreibweise von Claude Code,
      // damit die App ihn erkennt ("bedient gerade den Browser")
      const br = name.startsWith("mcp_browser_browser_") ? "mcp__browser__" + name.slice(12) : null;
      if (br) info.browserAt = Math.max(info.browserAt, Date.parse(c?.timestamp || "") || at);
      const k = br || TOOL_NAME[name] || String(c?.displayName || name || "Werkzeug");
      // Aufgabenliste: in den Plan, nicht als Werkzeug in den Verlauf (wie TodoWrite bei Claude)
      if (name === "write_todos") {
        if (Array.isArray(args.todos)) info.plan = args.todos.filter((x: any) => x && (x.description || x.content))
          .map((x: any) => [oneLine(x.description ?? x.content, 200), PLAN_STATE[String(x.status || "").toLowerCase()] || "todo"] as PlanStep);
        continue;
      }
      const fp = String(args.file_path || args.absolute_path || args.path || args.dir_path || "");
      const a = name === "run_shell_command" ? oneLine(args.command)
        : fp ? oneLine(rel(fp))
          : oneLine(args.pattern ?? args.query ?? args.url ?? args.prompt ?? args.description ?? (Object.keys(args).length ? JSON.stringify(args) : ""));
      const s: "ok" | "err" | "run" = OPEN.has(st) ? "run" : FAILED.has(st) ? "err" : "ok";
      feed.push({ t: "tool", k, a, s });
      if (OPEN.has(st)) info.openTool = k;
      const d = c?.resultDisplay;
      if (s === "ok" && d && typeof d === "object" && typeof d.fileDiff === "string") {
        const di = diffItem(rel(String(d.filePath || fp || d.fileName || "")), d.fileDiff);
        if (di) { feed.push(di); info.changes.push(di); }
      }
    }
  }
  // Offenes Werkzeug nur, wenn es das letzte ist (sonst hängt ein abgebrochener Aufruf ewig)
  const lastTool = [...feed].reverse().find(f => f.t === "tool") as any;
  if (!lastTool || lastTool.s !== "run") info.openTool = null;
  info.feed = feed.slice(-MAX_FEED);
  return info;
}

// ---------- Dateien finden ----------
// Projektordner → Name unter ~/.gemini/tmp (projects.json), bei jeder Änderung neu gelesen
let projCache: { mtime: number; map: Record<string, string> } | null = null;
export function geminiProjects(dir = geminiDir()): Record<string, string> {
  const f = join(dir, "projects.json");
  let mtime = 0; try { mtime = statSync(f).mtimeMs; } catch { return {}; }
  if (projCache && projCache.mtime === mtime) return projCache.map;
  const j = readJson(f);
  const map: Record<string, string> = {};
  for (const [k, v] of Object.entries<any>(j?.projects || {})) if (typeof v === "string" && /^[\w.-]+$/.test(v)) map[k] = v;
  projCache = { mtime, map };
  return map;
}
// Alle Verlaufsordner (für Suche und Sitzungssuche ohne bekannten Projektordner)
function chatDirs(dir = geminiDir()): string[] {
  const root = join(dir, "tmp");
  let names: string[] = []; try { names = readdirSync(root); } catch { return []; }
  return names.map(n => join(root, n, "chats")).filter(p => { try { return statSync(p).isDirectory(); } catch { return false; } });
}
const SESSION_FILE = /^session-.*-([0-9a-f]{8})\.jsonl?$/i;
function headOf(f: string): { sid: string; at: number } | null {
  try {
    const fd = openSync(f, "r"); const b = Buffer.alloc(4096); const n = readSync(fd, b, 0, b.length, 0); closeSync(fd);
    const buf = b.toString("utf8", 0, n);
    const sid = buf.match(/"sessionId"\s*:\s*"([0-9a-f-]{36})"/i)?.[1];
    const at = Date.parse(buf.match(/"startTime"\s*:\s*"([^"]+)"/)?.[1] || "");
    return sid ? { sid, at: at || 0 } : null;
  } catch { return null; }
}
const paths = new Map<string, string>();
const miss = new Map<string, number>();
export function geminiPath(sessionId: string, dir = geminiDir(), now: () => number = Date.now): string | null {
  if (!UUID.test(sessionId)) return null;
  const hit = paths.get(sessionId);
  if (hit) { try { statSync(hit); return hit; } catch { paths.delete(sessionId); } }
  const key = dir + "\0" + sessionId, m = miss.get(key);
  if (m !== undefined && now() - m < 5000) return null;
  const short = sessionId.slice(0, 8).toLowerCase();
  for (const cd of chatDirs(dir)) {
    let files: string[] = []; try { files = readdirSync(cd); } catch { continue; }
    for (const f of files) {
      const mm = f.match(SESSION_FILE);
      if (!mm || mm[1].toLowerCase() !== short) continue;
      const p = join(cd, f);
      if (headOf(p)?.sid.toLowerCase() === sessionId.toLowerCase()) { paths.set(sessionId, p); miss.delete(key); return p; }
    }
  }
  if (miss.size > 200) miss.clear();
  miss.set(key, now());
  return null;
}

// Gelesen wird je Datei nur bei Änderung (Größe, Zeit, Ordner)
const cache = new Map<string, { key: string; info: SessionInfo | null }>();
export async function readGemini(sessionId: string, cwd = "", dir = geminiDir()): Promise<SessionInfo | null> {
  const p = geminiPath(sessionId, dir); if (!p) return null;
  let st; try { st = statSync(p); } catch { return null; }
  const key = st.size + ":" + st.mtimeMs + ":" + cwd;
  const c = cache.get(p);
  if (c && c.key === key) return c.info;
  let info: SessionInfo | null = null;
  try { info = parseGemini(await Bun.file(p).text(), cwd); } catch {}
  cache.set(p, { key, info });
  while (cache.size > 8) cache.delete(cache.keys().next().value!);
  return info;
}
export function geminiMtime(sessionId: string, dir = geminiDir()): number {
  const p = geminiPath(sessionId, dir); if (!p) return 0;
  try { return statSync(p).mtimeMs; } catch { return 0; }
}
export const geminiSessionExists = (sessionId: string, dir = geminiDir()) => !!geminiPath(sessionId, dir);

// ---------- Suche ----------
const SEARCH_FILES = 60, SEARCH_HITS = 3;
export async function searchGemini(q: string, dir = geminiDir(), rg = "rg"): Promise<SessionHits[]> {
  const roots = chatDirs(dir); if (!roots.length) return [];
  const r = await runCmd([rg, "-i", "-F", "-l", "-g", "session-*.json*", "--", q, ...roots], { timeoutMs: 20_000 });
  const files = r.out.split("\n").filter(Boolean)
    .map(f => { try { return { f, t: statSync(f).mtimeMs }; } catch { return null; } }).filter((x): x is { f: string; t: number } => !!x)
    .sort((a, b) => b.t - a.t).slice(0, SEARCH_FILES);
  const byName = Object.fromEntries(Object.entries(geminiProjects(dir)).map(([k, v]) => [v, k]));
  const out: SessionHits[] = [];
  for (const { f, t } of files) {
    let text = ""; try { text = await Bun.file(f).text(); } catch { continue; }
    const { head } = geminiMessages(text);
    const sid = String(head?.sessionId || "");
    if (!UUID.test(sid)) continue;
    let cwd = byName[f.split("/").slice(-3, -2)[0]] || "";
    if (!cwd) { try { cwd = readFileSync(join(f, "..", "..", ".project_root"), "utf8").trim(); } catch {} }
    if (!cwd) continue;
    const info = parseGemini(text, cwd);
    const hits: SessionHits["hits"] = [];
    for (let k = info.feed.length - 1; k >= 0 && hits.length < SEARCH_HITS; k--) {
      const it: any = info.feed[k];
      if (it.t !== "user" && it.t !== "text") continue;
      const sn = snippet(String(it.v || ""), q);
      if (sn) hits.push({ role: it.t === "user" ? "du" : "claude", at: info.last || t, snippet: sn });
    }
    if (hits.length) out.push({ sessionId: sid, kind: "gemini", cwd, project: cwd.split("/").filter(Boolean).pop() || "?", last: info.last || t, hits });
  }
  return out;
}

// ---------- Sitzung eines Fensters ----------
export type GeminiProc = { pid: number; pane: string; start: number; args: string[] };
let bootMs = 0;
function procStart(pid: number): number {
  try {
    if (!bootMs) bootMs = Number(readFileSync("/proc/stat", "utf8").match(/^btime (\d+)/m)?.[1] || 0) * 1000;
    const st = readFileSync("/proc/" + pid + "/stat", "utf8");
    const f = st.slice(st.lastIndexOf(")") + 2).split(" ");
    return bootMs + Number(f[19]) * 10;
  } catch { return 0; }
}
// Gemini läuft als Node-Skript (node …/bin/gemini, …/gemini-cli/bundle/gemini.js) und startet sich einmal selbst neu.
// Argumente ab dem Skript, damit "node --max-old-space-size …" nicht stört.
export function geminiArgs(cmd: string[]): string[] | null {
  const i = cmd.findIndex(x => /(^|\/)gemini(\.js)?$/.test(x) || /gemini-cli\/(bundle|dist)\/[\w.-]+\.js$/.test(x));
  if (i < 0) return null;
  if (i > 0 && !/(^|\/)(node|bun|nodejs)$/.test(cmd[0]) && !/(^|\/)gemini$/.test(cmd[0])) return null;
  return cmd.slice(i + 1).filter(Boolean);
}
export function geminiProcs(): GeminiProc[] {
  const out: GeminiProc[] = [];
  let pids: string[] = [];
  try { pids = readdirSync("/proc").filter(x => /^\d+$/.test(x)); } catch { return out; }
  for (const p of pids) {
    try {
      const args = geminiArgs(readFileSync("/proc/" + p + "/cmdline", "utf8").split("\0"));
      if (!args) continue;
      const pane = readFileSync("/proc/" + p + "/environ", "utf8").split("\0").find(e => e.startsWith("HERDR_PANE_ID="))?.slice(14);
      if (pane) out.push({ pid: Number(p), pane, start: procStart(Number(p)), args });
    } catch {}
  }
  return out;
}
// Kennung aus "--session-id <uuid>", "--resume <uuid>" (auch "-r", "--x=y")
export function sessionFromArgs(args: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const eq = a.match(/^(--session-id|--resume|-r)=(.+)$/);
    const v = eq ? eq[2] : ["--session-id", "--resume", "-r"].includes(a) ? args[i + 1] : undefined;
    if (v && UUID.test(v)) return v.toLowerCase();
  }
  return null;
}
// Ohne Kennung (von Hand gestartet): die neueste Sitzung im Projektordner, die nach dem Prozessstart begann
export function guessGeminiSession(start: number, cwd: string, taken: Set<string>, dir = geminiDir()): string | null {
  if (!start || !cwd) return null;
  const name = geminiProjects(dir)[cwd];
  if (!name) return null;
  const cd = join(dir, "tmp", name, "chats");
  let best: { sid: string; at: number } | null = null;
  let files: string[] = []; try { files = readdirSync(cd); } catch { return null; }
  for (const f of files) {
    if (!SESSION_FILE.test(f)) continue;
    const h = headOf(join(cd, f));
    if (!h || taken.has(h.sid) || h.at < start - 5000) continue;
    if (!best || h.at > best.at) best = { sid: h.sid, at: h.at };
  }
  return best?.sid ?? null;
}
const guessAt = new Map<string, { at: number; sid: string | null }>();
export function geminiSessionFallback(a: { id: string; kind: string; cwd: string; home?: string }, all: { id: string; sessionId: string | null }[], now = Date.now(), procs: () => GeminiProc[] = geminiProcs, dir = geminiDir()): string | null {
  if (a.kind !== "gemini") return null;
  const c = guessAt.get(a.id);
  if (c && now - c.at < 5000) return c.sid;
  const taken = new Set(all.filter(x => x.id !== a.id && x.sessionId).map(x => x.sessionId!));
  const mine = procs().filter(x => x.pane === a.id);
  let sid: string | null = null;
  for (const p of mine) { const s = sessionFromArgs(p.args); if (s && !taken.has(s)) { sid = s; break; } }
  if (!sid && mine.length) {
    const start = Math.min(...mine.map(p => p.start).filter(Boolean));
    sid = guessGeminiSession(start, a.home || a.cwd, taken, dir) ?? (a.home && a.home !== a.cwd ? guessGeminiSession(start, a.cwd, taken, dir) : null);
  }
  guessAt.set(a.id, { at: now, sid });
  if (guessAt.size > 500) guessAt.clear();
  return sid;
}

// ---------- Modelle ----------
// Gemini kennt die Modelle seines Kontos ("gemini models list -o json"). Die App fragt im Hintergrund nach und merkt sich die
// Liste im Zustandsordner; bis dahin (oder ohne Anmeldung) gilt die eingebaute Liste.
export type GeminiModel = { id: string; name: string; desc: string };
// Eingebaute Liste, solange Gemini noch keine eigene geliefert hat: die Modelle, die Gemini CLI 0.72 mit einem Konto
// mit Vorschauzugang (z. B. Google AI Pro oder Ultra) anbietet. Ohne diesen Zugang stellt Gemini Vorschaumodelle selbst
// auf Auto zurück. Beschreibungen gelten auch für die Liste von Gemini (dort sind sie meist leer).
export const GEMINI_FALLBACK: GeminiModel[] = [
  { id: "auto", name: "Auto", desc: "Gemini CLI wählt je Aufgabe das passende Modell" },
  { id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro", desc: "Stärkstes Modell, für anspruchsvolle Aufgaben" },
  { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", desc: "Schnell und stark, für die meiste Arbeit" },
  { id: "gemini-3-flash-preview", name: "Gemini 3 Flash", desc: "Schnell, für Routinearbeit" },
  { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", desc: "Bewährt, auch ohne Vorschauzugang" },
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", desc: "Am schnellsten, für Kleinkram" },
];
// Nur für die Anzeige von Modellen aus Geminis Liste, die nicht in der eingebauten stehen
const KNOWN: GeminiModel[] = [
  { id: "gemini-3.1-pro-preview-customtools", name: "Gemini 3.1 Pro", desc: "Stärkstes Modell, für anspruchsvolle Aufgaben" },
  { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash", desc: "Schnell, für Routinearbeit" },
  { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash-Lite", desc: "Am schnellsten, für Kleinkram" },
  { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", desc: "Schnell, für Routinearbeit" },
];
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
const pretty = (id: string) => id === "auto" ? "Auto" : id.replace(/-(?:preview|customtools)\b/g, "").replace(/^gemini-/, "Gemini ").replace(/-/g, " ").replace(/\b(pro|flash|lite|exp)\b/g, w => w[0].toUpperCase() + w.slice(1)).replace("Flash Lite", "Flash-Lite");
export function parseGeminiModels(out: string): GeminiModel[] {
  let j: any; try { j = JSON.parse(out.slice(out.indexOf("["), out.lastIndexOf("]") + 1)); } catch { return []; }
  if (!Array.isArray(j)) return [];
  const seen = new Set<string>(), res: GeminiModel[] = [];
  for (const m of j) {
    const id = String(m?.id || m?.modelId || "");
    if (!SAFE_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const dn = String(m?.displayName || m?.name || "");
    const fb = GEMINI_FALLBACK.find(x => x.id === id) || KNOWN.find(x => x.id === id);
    res.push({ id, name: dn && dn !== id ? dn : fb?.name || pretty(id), desc: (id !== "auto" && String(m?.description || "").slice(0, 160)) || fb?.desc || "" });
  }
  return res;
}
const cacheFile = (stateDir: string) => join(stateDir, "gemini-models.json");
export function geminiModels(stateDir: string): GeminiModel[] {
  const j = readJson(cacheFile(stateDir));
  const list = Array.isArray(j?.models) ? j.models.filter((m: any) => m && SAFE_ID.test(String(m.id))).map((m: any) => ({ id: String(m.id), name: String(m.name || m.id), desc: String(m.desc || "") })) : [];
  return list.length ? list : GEMINI_FALLBACK;
}
// Liefert Gemini schon die Modelle des Kontos? Ohne Anmeldung zeigt es nur die Standardmodelle ohne Vorschauzugang,
// die eingebaute Liste ist dann besser.
export function geminiCanListModels(dir = geminiDir(), env: Record<string, string | undefined> = process.env): boolean {
  if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY || env.GOOGLE_GENAI_USE_VERTEXAI) return true;
  const t = readJson(join(dir, "settings.json"))?.security?.auth?.selectedType;
  if (t === "gemini-api-key" || t === "vertex-ai" || t === "compute-default-credentials") return true;
  return geminiAccount(dir).loggedIn;
}
// Liste von Gemini holen und merken; true = neue Liste gespeichert
export async function refreshGeminiModels(stateDir: string, run: (cmd: string[]) => Promise<{ code: number; out: string }>): Promise<boolean> {
  const r = await run(["gemini", "models", "list", "-o", "json"]).catch(() => null);
  if (!r || r.code !== 0) return false;
  const models = parseGeminiModels(r.out);
  if (!models.length) return false;
  const f = cacheFile(stateDir);
  writeFileSync(f + ".tmp", JSON.stringify({ at: Date.now(), models }) + "\n", { mode: 0o600 }); renameSync(f + ".tmp", f);
  return true;
}
// Vorgabe von Gemini selbst (~/.gemini/settings.json, model.name)
export function geminiDefaultModel(dir = geminiDir()): string | null {
  const n = readJson(join(dir, "settings.json"))?.model?.name;
  return typeof n === "string" && SAFE_ID.test(n) ? n : null;
}

// ---------- Konto ----------
// Angemeldet mit Google: oauth_creds.json mit refresh_token, die Adresse steht in google_accounts.json ("active").
export function geminiAccount(dir = geminiDir()): { loggedIn: boolean; account: string | null; method: "google" | "key" | null } {
  const creds = readJson(join(dir, "oauth_creds.json"));
  const active = readJson(join(dir, "google_accounts.json"))?.active;
  if (creds && (creds.refresh_token || creds.access_token)) return { loggedIn: true, account: typeof active === "string" ? active : null, method: "google" };
  if (process.env.GEMINI_API_KEY) return { loggedIn: true, account: null, method: "key" };
  return { loggedIn: false, account: null, method: null };
}
// Anmeldung mit Google vorwählen: sonst fragt Gemini beim ersten Start nach der Art der Anmeldung.
// Eine schon gewählte Art bleibt (z. B. API-Schlüssel oder Vertex AI).
export function preselectGoogleLogin(dir = geminiDir()): void {
  const f = join(dir, "settings.json");
  let j: any = {};
  try { j = JSON.parse(readFileSync(f, "utf8")); } catch (e: any) { if (e?.code !== "ENOENT") throw new Error("~/.gemini/settings.json ist kein gültiges JSON"); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("~/.gemini/settings.json hat ein unerwartetes Format");
  if (j.security?.auth?.selectedType) return;
  j.security = j.security && typeof j.security === "object" ? j.security : {};
  j.security.auth = j.security.auth && typeof j.security.auth === "object" ? j.security.auth : {};
  j.security.auth.selectedType = "oauth-personal";
  mkdirSync(dir, { recursive: true });
  writeFileSync(f + ".tmp", JSON.stringify(j, null, 2) + "\n", { mode: 0o600 }); renameSync(f + ".tmp", f);
}

// ---------- herdr-Integration über Gemini-Hooks ----------
// herdr 0.9.5 hat keine Integration für Gemini. Die App trägt deshalb eigene Hooks in ~/.gemini/settings.json ein
// (bin/gemini-herdr-hook.mjs), die den Zustand sofort an herdr melden. Erkennbar am Namen; fremde Hooks bleiben.
export const HOOK_NAME = "herdr-pocket";
export const HOOK_EVENTS = ["SessionStart", "BeforeAgent", "AfterTool", "Notification", "AfterAgent", "SessionEnd"] as const;
const shq = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
export const hookCommand = (script: string) => "node " + shq(script);

// Hooks setzen (on) oder entfernen; schreibt nur bei einer Änderung. Rückgabe: "an", "aus" oder "unverändert".
// Kaputtes JSON (Gemini erlaubt Kommentare) wird nie überschrieben, dann eine Fehlermeldung.
export function setGeminiHooks(on: boolean, script: string, dir = geminiDir()): "an" | "aus" | "unverändert" {
  const f = join(dir, "settings.json");
  let text = "";
  try { text = readFileSync(f, "utf8"); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
  if (!text && !on) return "unverändert";
  let j: any = {};
  if (text.trim()) { try { j = JSON.parse(text); } catch { throw new Error("~/.gemini/settings.json ist kein gültiges JSON"); } }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("~/.gemini/settings.json hat ein unerwartetes Format");
  const before = JSON.stringify(j);
  const hooks: Record<string, any> = j.hooks && typeof j.hooks === "object" && !Array.isArray(j.hooks) ? j.hooks : {};
  const ours = (h: any) => h && typeof h === "object" && h.name === HOOK_NAME;
  // Erst alle eigenen Einträge entfernen (auch bei Ereignissen, die wir nicht mehr nutzen), leere Gruppen mit
  for (const ev of Object.keys(hooks)) {
    if (!Array.isArray(hooks[ev])) continue;
    hooks[ev] = hooks[ev]
      .map((g: any) => g && typeof g === "object" && Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h: any) => !ours(h)) } : g)
      .filter((g: any) => !(g && typeof g === "object" && Array.isArray(g.hooks) && g.hooks.length === 0));
    if (!hooks[ev].length) delete hooks[ev];
  }
  if (on) for (const ev of HOOK_EVENTS) {
    hooks[ev] = [...(Array.isArray(hooks[ev]) ? hooks[ev] : []), { hooks: [{ name: HOOK_NAME, type: "command", command: hookCommand(script), timeout: 5000 }] }];
  }
  if (Object.keys(hooks).length) j.hooks = hooks; else delete j.hooks;
  if (JSON.stringify(j) === before) return "unverändert";
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (text) { try { writeFileSync(f + ".bak-herdr-pocket", text, { mode: 0o600 }); } catch {} }
  writeFileSync(f + ".tmp", JSON.stringify(j, null, 2) + "\n", { mode: 0o600 }); renameSync(f + ".tmp", f);
  return on ? "an" : "aus";
}

// Stand für Diagnose: alle Ereignisse mit unserem Hook auf dieses Skript?
export function geminiHooksState(script: string, dir = geminiDir()): "an" | "aus" | "teil" {
  let j: any;
  try { j = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")); } catch { return "aus"; }
  const cmd = hookCommand(script);
  const n = HOOK_EVENTS.filter(ev => Array.isArray(j?.hooks?.[ev]) && j.hooks[ev].some((g: any) => Array.isArray(g?.hooks) && g.hooks.some((h: any) => h?.name === HOOK_NAME && h.command === cmd))).length;
  return n === HOOK_EVENTS.length ? "an" : n ? "teil" : "aus";
}
