// Antigravity CLI ("agy", Google): Verläufe, Suche, Modelle, Konto und Arbeitsordner an einer Stelle.
// Nachfolger der Gemini CLI für private Google-Konten (die Gemini CLI lehnt diese seit Ende 2026 ab).
// Ablage unter ~/.gemini/antigravity-cli:
//   brain/<unterhaltung>/.system_generated/logs/transcript_full.jsonl  Verlauf, eine Zeile je Schritt:
//     {step_index, source: USER_EXPLICIT|MODEL, type: USER_INPUT|PLANNER_RESPONSE|GENERIC, status, created_at,
//      content?, tool_calls?: [{name, args}], thinking?, model?, input_tokens?, cache_read_tokens?, output_tokens?}
//     Werkzeugaufrufe stehen in PLANNER_RESPONSE, ihre Ergebnisse folgen der Reihe nach als GENERIC-Schritte.
//   conversation_summaries.db  SQLite: je Unterhaltung Titel, Vorschau, workspace_uris (Arbeitsordner)
//   antigravity-oauth-token    Anmeldung (mit id_token_email)
// Sitzung: herdrs eigene Integration (herdr integration install antigravity-cli) meldet die Unterhaltung an herdr.
import { homedir } from "os";
import { join } from "path";
import { readFileSync, statSync, writeFileSync, renameSync, existsSync } from "fs";
import { Database } from "bun:sqlite";
import { splitAnswers, stamp, type FeedItem, type PlanStep, type SessionInfo } from "./transcript.ts";
import { snippet, type SessionHits } from "./search.ts";
import { runCmd } from "./proc.ts";

// Genug für das Nachladen älterer Einträge im Chat (bis FEED_MAX in feedcache.ts)
const MAX_FEED = 6000;
const MAX_DIFF_LINES = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const agyDir = (home = homedir()) => join(home, ".gemini", "antigravity-cli");

const oneLine = (s: unknown, n = 120) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
function readJson(p: string): any { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } }
function blank(): SessionInfo {
  return { last: 0, pending: [], feed: [], plan: [], subs: 0, ctx: 0, ctxTok: 0, ctxWin: 0, model: null, effort: null, cfgAt: 0, mode: null, changes: [], browserAt: 0, openTool: null, dropped: null, workDir: "" };
}

// ---------- Verlauf lesen ----------
const TOOL_NAME: Record<string, string> = {
  run_command: "Bash", read_file: "Read", view_file: "Read", edit_file: "Edit", replace_file_content: "Edit", multi_edit: "Edit",
  write_file: "Write", write_to_file: "Write", create_file: "Write", grep_search: "Grep", grep: "Grep", find_by_name: "Glob", glob: "Glob",
  list_dir: "List", list_directory: "List", read_url_content: "WebFetch", web_fetch: "WebFetch", search_web: "WebSearch", web_search: "WebSearch",
  ask_question: "Frage", update_steps: "TodoWrite",
};
const EDITS = new Set(["edit_file", "replace_file_content", "multi_edit", "write_file", "write_to_file", "create_file"]);
const PLAN_STATE: Record<string, PlanStep[1]> = { done: "done", completed: "done", complete: "done", in_progress: "run", running: "run", active: "run" };

// Deine Nachricht steht in <USER_REQUEST>; Metadaten und Einstellungsänderungen gehören nicht dazu
export function userText(content: unknown): string {
  const s = String(content ?? "");
  const m = s.match(/<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/);
  return (m ? m[1] : s.replace(/<([A-Z_]+)>[\s\S]*?<\/\1>/g, "")).trim();
}
const fileArg = (a: any) => String(a?.Path ?? a?.path ?? a?.TargetFile ?? a?.AbsolutePath ?? a?.file_path ?? a?.FilePath ?? "");

// Änderung aus den Argumenten (Antigravity schreibt keinen Diff mit): Ersetzen als -/+ Zeilen, Neuanlage als +
function editDiff(name: string, args: any, file: string): FeedItem | null {
  const pairs: [string, string][] = [];
  if (typeof args?.Target === "string" && typeof args?.Replacement === "string") pairs.push([args.Target, args.Replacement]);
  for (const c of Array.isArray(args?.ReplacementChunks) ? args.ReplacementChunks : Array.isArray(args?.edits) ? args.edits : [])
    if (c && typeof (c.TargetContent ?? c.Target ?? c.old_string) === "string") pairs.push([c.TargetContent ?? c.Target ?? c.old_string, c.ReplacementContent ?? c.Replacement ?? c.new_string ?? ""]);
  const created = args?.CodeContent ?? args?.Content ?? args?.content;
  if (!pairs.length && typeof created === "string" && /write|create/.test(name)) pairs.push(["", created]);
  if (!pairs.length) return null;
  const lines: string[] = [];
  for (const [a, b] of pairs) {
    const del = a ? a.replace(/\n$/, "").split("\n") : [], add = b ? b.replace(/\n$/, "").split("\n") : [];
    lines.push(`@@ -${del.length ? 1 : 0},${del.length} +${add.length ? 1 : 0},${add.length} @@`, ...del.map(l => "-" + l), ...add.map(l => "+" + l));
  }
  return {
    t: "diff", f: file,
    add: lines.filter(l => l.startsWith("+")).length, del: lines.filter(l => l.startsWith("-")).length,
    lines: lines.slice(0, MAX_DIFF_LINES), ...(lines.length > MAX_DIFF_LINES ? { more: lines.length - MAX_DIFF_LINES } : {}),
  };
}

// Fehler im Ergebnis eines Werkzeugs: Befehl mit Exit-Code ungleich 0, abgelehnt, Fehlerstatus
function failed(step: any): boolean {
  if (/ERROR|FAILED|CANCEL/i.test(String(step?.status || ""))) return true;
  const c = String(step?.content ?? "");
  return /Command exited with code [1-9]\d*/.test(c) || /\b(denied|rejected|cancell?ed) by (the )?user\b/i.test(c);
}

export function agySteps(text: string): any[] {
  const steps: any[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line); if (o && typeof o === "object") steps.push(o); } catch {}
  }
  return steps;
}

export function parseAgy(text: string, cwd = ""): SessionInfo {
  const info = blank();
  const feed: FeedItem[] = [];
  const rel = (f: string) => { f = f.replace(/^file:\/\//, ""); return cwd && f.startsWith(cwd + "/") ? f.slice(cwd.length + 1) : f; };
  // Werkzeuge, deren Ergebnis noch aussteht (Reihenfolge wie aufgerufen)
  const open: { i: number; name: string; args: any; file: string }[] = [];
  for (const s of agySteps(text)) {
    const at = Date.parse(s.created_at || "") || 0;
    if (at) info.last = Math.max(info.last, at);
    if (s.type === "USER_INPUT") {
      const t = userText(s.content);
      if (t) feed.push({ t: "user", v: t, ...stamp(at) });
      open.length = 0;
      continue;
    }
    if (s.type === "PLANNER_RESPONSE") {
      if (typeof s.model === "string" && s.model) info.model = s.model;
      // Fenstergröße nennt der Verlauf nicht: nur die Token merken, ohne Fenster zeigt die App keinen Füllstand
      if (Number(s.input_tokens)) info.ctxTok = Number(s.input_tokens) + (Number(s.cache_read_tokens) || 0);
      const txt = typeof s.content === "string" ? s.content : "";
      if (txt.trim()) { const sa = splitAnswers(txt); if (sa.v.trim() || sa.opts) feed.push({ t: "text", ...sa, ...stamp(at) }); }
      for (const c of Array.isArray(s.tool_calls) ? s.tool_calls : []) {
        const name = String(c?.name || ""), args = c?.args && typeof c.args === "object" ? c.args : {};
        if (name === "update_steps") {
          if (Array.isArray(args.steps)) info.plan = args.steps.filter((x: any) => x && (x.title || x.description))
            .map((x: any) => [oneLine(x.title ?? x.description, 200), PLAN_STATE[String(x.status || "").toLowerCase()] || "todo"] as PlanStep);
          open.push({ i: -1, name, args, file: "" });
          continue;
        }
        // MCP-Werkzeuge des Browsers in der Schreibweise von Claude Code, damit die App sie erkennt
        const br = /^mcp_browser_(browser_\w+)$/.exec(name) || /^browser_\w+$/.test(name) && [name, name];
        const k = br ? "mcp__browser__" + br[1] : TOOL_NAME[name] || name || "Werkzeug";
        if (br) info.browserAt = Math.max(info.browserAt, at);
        const fp = fileArg(args);
        const a = name === "run_command" ? oneLine(args.CommandLine ?? args.command)
          : name === "ask_question" ? oneLine(args.questions?.[0]?.question)
            : fp ? oneLine(rel(fp))
              : oneLine(args.Query ?? args.query ?? args.Url ?? args.url ?? args.Pattern ?? args.pattern ?? args.toolSummary ?? "");
        open.push({ i: feed.length, name, args, file: fp });
        feed.push({ t: "tool", k, a, s: "run" });
      }
      continue;
    }
    if (s.type === "GENERIC" && open.length) {
      const o = open.shift()!;
      if (o.i < 0) continue;
      const bad = failed(s);
      (feed[o.i] as any).s = bad ? "err" : "ok";
      if (!bad && EDITS.has(o.name)) {
        const d = editDiff(o.name, o.args, rel(o.file));
        if (d) { feed.splice(o.i + 1, 0, d); info.changes.push(d); for (const x of open) if (x.i > o.i) x.i++; }
      }
    }
  }
  // Offen ist nur ein Werkzeug am Ende (wartet auf Freigabe oder läuft); ältere ohne Ergebnis gelten als erledigt
  const last = [...feed].reverse().find(f => f.t === "tool" || f.t === "text" || f.t === "user") as any;
  for (const f of feed as any[]) if (f.t === "tool" && f.s === "run" && f !== last) f.s = "ok";
  info.openTool = last?.t === "tool" && last.s === "run" ? last.k : null;
  info.feed = feed.slice(-MAX_FEED);
  return info;
}

// ---------- Dateien ----------
const logDir = (sid: string, dir: string) => join(dir, "brain", sid, ".system_generated", "logs");
export function agyPath(sessionId: string, dir = agyDir()): string | null {
  if (!UUID.test(sessionId)) return null;
  for (const f of ["transcript_full.jsonl", "transcript.jsonl"]) {
    const p = join(logDir(sessionId, dir), f);
    if (existsSync(p)) return p;
  }
  return null;
}
const cache = new Map<string, { key: string; info: SessionInfo | null }>();
export async function readAgy(sessionId: string, cwd = "", dir = agyDir()): Promise<SessionInfo | null> {
  const p = agyPath(sessionId, dir); if (!p) return null;
  let st; try { st = statSync(p); } catch { return null; }
  const key = st.size + ":" + st.mtimeMs + ":" + cwd;
  const c = cache.get(p);
  if (c && c.key === key) return c.info;
  let info: SessionInfo | null = null;
  try { info = parseAgy(await Bun.file(p).text(), cwd); } catch {}
  cache.set(p, { key, info });
  while (cache.size > 8) cache.delete(cache.keys().next().value!);
  return info;
}
export function agyMtime(sessionId: string, dir = agyDir()): number {
  const p = agyPath(sessionId, dir); if (!p) return 0;
  try { return statSync(p).mtimeMs; } catch { return 0; }
}
export const agySessionExists = (sessionId: string, dir = agyDir()) => !!agyPath(sessionId, dir);

// Arbeitsordner und Titel je Unterhaltung aus conversation_summaries.db (nur lesend; Antigravity schreibt parallel)
export type AgySummary = { id: string; cwd: string; title: string; last: number };
export function agySummaries(dir = agyDir()): Map<string, AgySummary> {
  const out = new Map<string, AgySummary>();
  const f = join(dir, "conversation_summaries.db");
  if (!existsSync(f)) return out;
  let db: Database | null = null;
  try {
    db = new Database(f, { readonly: true });
    for (const r of db.query("select conversation_id as id, title, preview, workspace_uris as ws, last_modified_time as t from conversation_summaries where nesting_depth = 0").all() as any[]) {
      let cwd = "";
      try { const w = JSON.parse(r.ws); if (Array.isArray(w) && typeof w[0] === "string") cwd = decodeURIComponent(w[0].replace(/^file:\/\//, "")); } catch {}
      out.set(String(r.id), { id: String(r.id), cwd, title: oneLine(r.title || r.preview, 80), last: Date.parse(String(r.t).replace(" ", "T").replace(/(\.\d{3})\d*/, "$1").replace(/\+00:00$/, "Z")) || 0 });
    }
  } catch {} finally { try { db?.close(); } catch {} }
  return out;
}

// ---------- Suche ----------
const SEARCH_FILES = 60, SEARCH_HITS = 3;
export async function searchAgy(q: string, dir = agyDir(), rg = "rg"): Promise<SessionHits[]> {
  const brain = join(dir, "brain");
  if (!existsSync(brain)) return [];
  const r = await runCmd([rg, "-i", "-F", "-l", "--hidden", "-g", "transcript_full.jsonl", "--", q, brain], { timeoutMs: 20_000 });
  const files = r.out.split("\n").filter(Boolean)
    .map(f => { try { return { f, t: statSync(f).mtimeMs }; } catch { return null; } }).filter((x): x is { f: string; t: number } => !!x)
    .sort((a, b) => b.t - a.t).slice(0, SEARCH_FILES);
  const sums = agySummaries(dir);
  const out: SessionHits[] = [];
  for (const { f, t } of files) {
    const sid = f.slice(brain.length + 1).split("/")[0];
    const cwd = sums.get(sid)?.cwd || "";
    if (!UUID.test(sid) || !cwd) continue;
    let text = ""; try { text = await Bun.file(f).text(); } catch { continue; }
    const info = parseAgy(text, cwd);
    const hits: SessionHits["hits"] = [];
    for (let k = info.feed.length - 1; k >= 0 && hits.length < SEARCH_HITS; k--) {
      const it: any = info.feed[k];
      if (it.t !== "user" && it.t !== "text") continue;
      const sn = snippet(String(it.v || ""), q);
      if (sn) hits.push({ role: it.t === "user" ? "du" : "claude", at: info.last || t, snippet: sn });
    }
    if (hits.length) out.push({ sessionId: sid, kind: "agy", cwd, project: cwd.split("/").filter(Boolean).pop() || "?", last: info.last || t, hits });
  }
  return out;
}

// ---------- Modelle ----------
// "agy models" listet je Modell und Effort eine Zeile: "<id>\t<Anzeige>", z. B.
//   gemini-4-hydrogen-high	Gemini 4 Hydrogen (High)
// Die App macht daraus ein Modell mit Effort-Stufen (Start mit --model <basis> --effort <stufe>).
export type AgyModel = { id: string; name: string; desc: string; efforts: string[]; effort: string };
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
const DESC: Record<string, string> = {
  "gemini-4-carbon": "Stärkstes Modell, für lange und schwierige Aufgaben",
  "gemini-4-neon": "Sehr stark und schnell, für die meiste Arbeit",
  "gemini-4-hydrogen": "Schnell, für die tägliche Arbeit",
};
export const AGY_FALLBACK: AgyModel[] = [
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", desc: DESC["gemini-4-hydrogen"], efforts: ["low", "medium", "high", "xhigh"], effort: "high" },
];
export function parseAgyModels(out: string): AgyModel[] {
  const by = new Map<string, AgyModel>();
  for (const line of out.split("\n")) {
    const [id0, disp = ""] = line.split("\t").map(s => s.trim());
    if (!id0 || !SAFE_ID.test(id0) || !line.includes("\t")) continue;
    const m = new RegExp("^(.+?)-(" + EFFORTS.join("|") + ")$").exec(id0);
    const base = m ? m[1] : id0, eff = m ? m[2] : "";
    const name = disp.replace(/\s*\((Low|Medium|High|XHigh|Max)\)\s*$/i, "").trim() || base;
    const cur = by.get(base) || { id: base, name, desc: DESC[base] || "", efforts: [], effort: "" };
    if (eff && !cur.efforts.includes(eff)) cur.efforts.push(eff);
    by.set(base, cur);
  }
  const res = [...by.values()];
  for (const m of res) {
    m.efforts.sort((a, b) => EFFORTS.indexOf(a) - EFFORTS.indexOf(b));
    m.effort = m.efforts.includes("high") ? "high" : m.efforts[m.efforts.length - 1] || "";
  }
  // Stärkste zuerst: Carbon, Neon, Hydrogen, dann der Rest wie geliefert
  const rank = (id: string) => { const i = ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"].indexOf(id); return i < 0 ? 9 : i; };
  return res.sort((a, b) => rank(a.id) - rank(b.id));
}
const cacheFile = (stateDir: string) => join(stateDir, "agy-models.json");
export function agyModels(stateDir: string): AgyModel[] {
  const j = readJson(cacheFile(stateDir));
  const list = Array.isArray(j?.models) ? j.models.filter((m: any) => m && SAFE_ID.test(String(m.id)) && Array.isArray(m.efforts)) : [];
  return list.length ? list : AGY_FALLBACK;
}
export async function refreshAgyModels(stateDir: string, run: (cmd: string[]) => Promise<{ code: number; out: string }>): Promise<boolean> {
  const r = await run(["agy", "models"]).catch(() => null);
  if (!r || r.code !== 0) return false;
  const models = parseAgyModels(r.out);
  if (!models.length) return false;
  const f = cacheFile(stateDir);
  writeFileSync(f + ".tmp", JSON.stringify({ at: Date.now(), models }) + "\n", { mode: 0o600 }); renameSync(f + ".tmp", f);
  return true;
}
// Modell-ID mit Effort-Endung in Basis und Stufe zerlegen (Anzeige im laufenden Agent)
export function splitAgyModel(id: string): { model: string; effort: string | null } {
  const m = new RegExp("^(.+?)-(" + EFFORTS.join("|") + ")$").exec(id || "");
  return m ? { model: m[1], effort: m[2] } : { model: id, effort: null };
}

// ---------- Konto ----------
export function agyAccount(dir = agyDir()): { loggedIn: boolean; account: string | null } {
  const j = readJson(join(dir, "antigravity-oauth-token"));
  if (!j || typeof j !== "object" || !j.token) return { loggedIn: false, account: null };
  const e = typeof j.id_token_email === "string" && /^[^\s@]+@[^\s@]+$/.test(j.id_token_email) ? j.id_token_email : null;
  return { loggedIn: true, account: e };
}
