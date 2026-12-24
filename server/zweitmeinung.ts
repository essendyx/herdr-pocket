// Zweitmeinung: ein anderer Agent (headless, nur lesend) prüft die Änderungen eines Agents und liefert Review-Kommentare
// an Datei:Zeile. Die Oberfläche (web/app/zweitmeinung.js) übernimmt sie in das Review mit Zeilenkommentaren (git.js),
// dort lassen sie sich einzeln verwerfen und wie gewohnt an den Agent senden.
// Prüfer: claude -p nur mit Lese-Werkzeugen, codex exec in der read-only Sandbox, agy im Modus plan mit Sandbox,
// opencode mit dem Agent plan und verbotenem Schreiben, Shell und Netz. Läuft im Ordner des Agents (bzw. seinem Worktree).
import { readFileSync, rmSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import { basename, join } from "path";
import { writeAtomic } from "./atomic.ts";
import { SAFE, hardened, gitEnv, type Exec } from "./git.ts";
import { codexExecArgs, parseAgyRun, parseOpencodeRun } from "./ai.ts";
import { engineArgs } from "./models.ts";
import { matchRoute, type Route } from "./route.ts";
import { json, fail } from "./http.ts";
import { joinMarked, mark, v, type Marked } from "./spans.ts";
import { recordPrompt } from "./promptlog.ts";

export class ZmError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export const ZM_KINDS = ["claude", "codex", "agy", "opencode"];
export type Scope = "uncommitted" | "branch";
export type Severity = "high" | "medium" | "low";
export type ZmItem = { file: string; line: number | null; severity: Severity; comment: string; k?: "+" | " "; text?: string };
export type ZmJob = {
  id: string; pane: string; home: string; dir: string; reviewer: string; scope: Scope; base: string;
  state: "running" | "done" | "error" | "cancelled"; phase: string; at: number; ended?: number; timeoutMs: number;
  files: number; truncated: boolean; summary: string; items: ZmItem[]; error?: string; raw?: boolean;
};
// Prozess mit Abbruch (proc.ts runCmd mit signal)
export type ZmRun = (cmd: string[], o: { cwd: string; timeoutMs: number; signal: AbortSignal; env?: Record<string, string> }) => Promise<{ code: number; out: string; err: string; timedOut?: boolean }>;

const NAME: Record<string, string> = { claude: "Claude", codex: "Codex", agy: "Antigravity", opencode: "opencode" };
export const reviewerName = (k: string) => NAME[k] || k;
const MAX_DIFF = 90_000;           // passt sicher in ein einzelnes Argument (Linux: 128 KiB je Argument)
const MAX_ITEMS = 60;
const MAX_UNTRACKED = 40;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

// Vorausgewählter Prüfer: eine andere Art als der Agent (Claude prüft Codex und umgekehrt), sonst dieselbe
export function defaultReviewer(kind: string, avail: string[]): string | null {
  if (!avail.length) return null;
  const pref: Record<string, string[]> = { claude: ["codex", "agy", "opencode"], codex: ["claude", "agy", "opencode"], agy: ["claude", "codex", "opencode"], opencode: ["claude", "codex", "agy"] };
  return (pref[kind] || ["claude", "codex", "agy", "opencode"]).find(k => avail.includes(k)) || (avail.includes(kind) ? kind : avail[0]);
}

// ---------- Diff sammeln ----------
const DIFF_OPTS = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M"];
async function ok(exec: Exec, args: string[], timeoutMs = 10_000) { const r = await exec(args, { timeoutMs }).catch(() => null); return r && r.code === 0 ? r.out.trim() : null; }

// Basis für "alles seit dem Abzweig": Ziel des PRs (gh), sonst Standardbranch von origin, sonst main oder master
async function baseRef(exec: Exec, root: string, S: string[], gh: boolean): Promise<string | null> {
  const has = async (ref: string) => !!(await ok(exec, ["git", "-C", root, ...S, "rev-parse", "--verify", "--quiet", ref + "^{commit}"]));
  if (gh) {
    const r = await exec(["gh", "pr", "view", "--json", "baseRefName"], { cwd: root, timeoutMs: 15_000, env: { GIT_TERMINAL_PROMPT: "0", ...gitEnv(S) } }).catch(() => null);
    let name = ""; try { name = String(JSON.parse(r && r.code === 0 ? r.out : "{}").baseRefName || ""); } catch {}
    if (name && /^[\w./-]+$/.test(name) && !name.startsWith("-")) {
      if (await has("origin/" + name)) return "origin/" + name;
      if (await has(name)) return name;
    }
  }
  const head = await ok(exec, ["git", "-C", root, ...S, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (head && await has(head)) return head;
  for (const c of ["origin/main", "origin/master", "main", "master"]) if (await has(c)) return c;
  return null;
}

export type Collected = { root: string; base: string; diff: string; files: string[]; truncated: boolean };
export async function collectDiff(exec: Exec, dir: string, scope: Scope, gh = false): Promise<Collected> {
  const root = await ok(exec, ["git", "-C", dir, ...SAFE, "rev-parse", "--show-toplevel"], 5000);
  if (!root) throw new ZmError(409, "Kein Git-Repository");
  const S = await hardened(exec, root);
  const headOk = !!(await ok(exec, ["git", "-C", root, ...S, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"]));
  let from = headOk ? "HEAD" : EMPTY_TREE, base = headOk ? "HEAD" : "";
  if (scope === "branch") {
    const ref = headOk ? await baseRef(exec, root, S, gh) : null;
    if (!ref) throw new ZmError(409, "Kein Abzweig gefunden (main oder Basis des PR)");
    const mb = await ok(exec, ["git", "-C", root, ...S, "merge-base", "HEAD", ref]);
    if (!mb) throw new ZmError(409, "Kein gemeinsamer Stand mit der Basis");
    from = mb; base = ref;
  }
  const d = await exec(["git", "-C", root, ...S, ...DIFF_OPTS, from, "--"], { timeoutMs: 30_000 });
  if (d.code !== 0) throw new ZmError(500, "git diff ging nicht: " + d.err.trim().slice(0, 200));
  const names = await exec(["git", "-C", root, ...S, "diff", "--name-only", "-z", from, "--"], { timeoutMs: 15_000 });
  const files = names.code === 0 ? names.out.split("\0").filter(Boolean) : [];
  let diff = d.out;
  // Neue, noch nicht verfolgte Dateien gehören zu den Änderungen
  const un = await exec(["git", "-C", root, ...S, "ls-files", "--others", "--exclude-standard", "-z"], { timeoutMs: 15_000 });
  const untracked = un.code === 0 ? un.out.split("\0").filter(Boolean) : [];
  for (const f of untracked.slice(0, MAX_UNTRACKED)) {
    files.push(f);
    if (diff.length > MAX_DIFF) continue;
    const r = await exec(["git", "-C", root, ...S, ...DIFF_OPTS, "--no-index", "--", "/dev/null", f], { timeoutMs: 10_000 }).catch(() => null);
    if (r && r.code <= 1) diff += (diff && !diff.endsWith("\n") ? "\n" : "") + r.out;
  }
  if (!diff.trim()) throw new ZmError(409, "Keine Änderungen zum Prüfen");
  const truncated = diff.length > MAX_DIFF || untracked.length > MAX_UNTRACKED;
  if (diff.length > MAX_DIFF) diff = diff.slice(0, diff.lastIndexOf("\n", MAX_DIFF) > 0 ? diff.lastIndexOf("\n", MAX_DIFF) : MAX_DIFF);
  return { root, base, diff, files: [...new Set(files)], truncated };
}

// ---------- Auftrag an den Prüfer ----------
export const reviewPrompt = (c: Collected, scope: Scope, lang: "de" | "en" = "de"): string => reviewMarked(c, scope, lang).text;
export function reviewMarked(c: Collected, scope: Scope, lang: "de" | "en" = "de"): Marked {
  const what = scope === "branch" ? mark("all changes since this branch diverged from ", v("basis", c.base), " (committed and uncommitted)") : "the uncommitted changes in the working tree";
  return joinMarked([
    mark("You are a second reviewer. Another coding agent made ", what, " in the repository at ", v("ordner", c.root), "."),
    "Review the diff below like a careful senior engineer reviewing a pull request. Report only real problems: bugs, wrong logic, unhandled edge cases, security issues, data loss, race conditions, broken error handling, missing or wrong tests for changed behaviour. No style nits, no praise, no restating what the code does, no speculative refactorings.",
    "You may read files in the repository for context. Do not modify anything, do not run commands that change state, do not use the network.",
    c.truncated ? mark("Note: the diff was truncated because it is large. Changed files: ", v("dateien", c.files.slice(0, 200).join(", "))) : "",
    "Answer with exactly one JSON object and nothing else, in this form:",
    '{"summary": "one or two sentences: overall assessment", "comments": [{"file": "path relative to the repository root", "line": 123, "severity": "high|medium|low", "comment": "what is wrong and how to fix it"}]}',
    "line is the line number in the new version of the file (the + side of the diff), or null if the comment is about the file as a whole. An empty comments list is fine when there is nothing real to report.",
    "Write summary and comments " + (lang === "en" ? "in English" : "in German") + ". Do not use dashes as punctuation (no en dash or em dash).",
    "",
    "DIFF:",
    mark(v("diff", c.diff)),
  ].filter(x => x !== ""), "\n");
}

// Befehl je Prüfer. outFile: Antwort von codex (-o)
export function reviewerArgs(kind: string, prompt: string, dir: string, m: { model?: string; effort?: string } = {}, outFile = ""): { cmd: string[]; env?: Record<string, string> } {
  if (kind === "claude") {
    const ro = "Read,Grep,Glob";
    return { cmd: ["claude", "-p", ...engineArgs("claude", m), "--no-session-persistence", "--tools", ro, "--allowedTools", ro,
      "--disallowedTools", "Bash,Edit,Write,MultiEdit,NotebookEdit,WebFetch,WebSearch,Task", "--permission-mode", "default",
      "--setting-sources", "", "--strict-mcp-config", "--output-format", "json", "--", prompt] };
  }
  if (kind === "codex") return { cmd: codexExecArgs(prompt, outFile, { write: false, cwd: dir, model: m.model, effort: m.effort }) };
  if (kind === "agy") return { cmd: ["agy", "--output-format", "json", ...engineArgs("agy", m), "--mode", "plan", "--sandbox", "--print=" + prompt] };
  if (kind === "opencode") return { cmd: ["opencode", "run", "--format", "json", "--agent", "plan", ...engineArgs("opencode", m), "--", prompt],
    env: { OPENCODE_PERMISSION: JSON.stringify({ edit: "deny", bash: "deny", webfetch: "deny", websearch: "deny" }) } };
  throw new ZmError(400, "Diesen Prüfer gibt es nicht");
}

// Antworttext aus der Ausgabe des Prüfers
export function reviewerText(kind: string, out: string, outFile = ""): string {
  if (kind === "claude") {
    const line = out.trim().split("\n").reverse().find(l => l.startsWith("{"));
    try { const o = JSON.parse(line || ""); return o.is_error ? "" : String(o.result ?? ""); } catch { return ""; }
  }
  if (kind === "codex") { try { return readFileSync(outFile, "utf8").trim(); } catch { return ""; } }
  if (kind === "agy") return parseAgyRun(out).text;
  if (kind === "opencode") return parseOpencodeRun(out).text;
  return "";
}

// ---------- Antwort auslesen ----------
const SEV: Record<string, Severity> = { high: "high", critical: "high", blocker: "high", major: "high", error: "high", hoch: "high", kritisch: "high",
  medium: "medium", moderate: "medium", warning: "medium", mittel: "medium", low: "low", minor: "low", nit: "low", info: "low", niedrig: "low", gering: "low" };
const sevOf = (v: unknown): Severity => SEV[String(v || "").toLowerCase().trim()] || "medium";

function jsonCandidates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n\s*```/g)) out.push(m[1]);
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a >= 0 && b > a) out.push(text.slice(a, b + 1));
  const c = text.indexOf("["), e = text.lastIndexOf("]");
  if (c >= 0 && e > c) out.push(text.slice(c, e + 1));
  return out;
}
// Pfad relativ zum Repository: a/ und b/ aus Diffs, ./ und der absolute Ordner fallen weg
export function relFile(f: unknown, root = ""): string {
  let s = String(f ?? "").trim().replace(/^`|`$/g, "");
  if (root && s.startsWith(root.replace(/\/$/, "") + "/")) s = s.slice(root.replace(/\/$/, "").length + 1);
  return s.replace(/^(?:[ab]\/)(?=[^/])/, "").replace(/^\.\//, "").slice(0, 500);
}
// Robust: JSON aus Codeblock oder Klammern; Liste oder Objekt mit comments; Fallback: ganzer Text als ein Kommentar
export function parseReview(text: string, root = ""): { summary: string; items: ZmItem[]; raw: boolean } {
  const t = String(text || "").trim();
  for (const cand of jsonCandidates(t)) {
    let j: any; try { j = JSON.parse(cand); } catch { continue; }
    const list = Array.isArray(j) ? j : Array.isArray(j?.comments) ? j.comments : Array.isArray(j?.issues) ? j.issues : Array.isArray(j?.findings) ? j.findings : null;
    if (!list && typeof j?.summary !== "string") continue;
    const items: ZmItem[] = (list || []).filter((x: any) => x && typeof x === "object").map((x: any) => {
      const n = Number(x.line ?? x.lineNumber ?? x.start_line);
      return { file: relFile(x.file ?? x.path ?? x.filename, root), line: Number.isInteger(n) && n > 0 ? n : null, severity: sevOf(x.severity ?? x.level ?? x.priority),
        comment: String(x.comment ?? x.message ?? x.text ?? x.body ?? "").trim().slice(0, 4000) };
    }).filter((x: ZmItem) => x.comment).slice(0, MAX_ITEMS);
    return { summary: String(j?.summary ?? j?.overall ?? j?.assessment ?? "").trim().slice(0, 2000), items, raw: false };
  }
  return { summary: "", items: t ? [{ file: "", line: null, severity: "medium", comment: t.slice(0, 4000) }] : [], raw: true };
}

// Diff-Zeile zu Datei und Zeilennummer (neuer Stand): Art ("+" neu, " " unverändert) und Inhalt, damit die Oberfläche den
// Kommentar unter genau dieser Zeile zeigt (wie ein von Hand gesetzter Zeilenkommentar)
export function diffIndex(diff: string): Map<string, Map<number, { k: "+" | " "; text: string }>> {
  const idx = new Map<string, Map<number, { k: "+" | " "; text: string }>>();
  let file: Map<number, { k: "+" | " "; text: string }> | null = null, n = 0, inHunk = false;
  for (const l of diff.split("\n")) {
    if (l.startsWith("diff --git ")) { file = null; inHunk = false; continue; }
    if (!inHunk && l.startsWith("+++ ")) {
      const p = l.slice(4).replace(/\t.*$/, "");
      if (p === "/dev/null") { file = null; continue; }
      const name = p.replace(/^b\//, "");
      file = idx.get(name) || new Map(); idx.set(name, file); continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { n = Number(h[1]); inHunk = true; continue; }
    if (!inHunk || !file) continue;
    if (l.startsWith("+")) { file.set(n, { k: "+", text: l.slice(1) }); n++; }
    else if (l.startsWith(" ")) { file.set(n, { k: " ", text: l.slice(1) }); n++; }
    else if (l.startsWith("-") || l.startsWith("\\")) continue;
    else inHunk = false;
  }
  return idx;
}
export function anchor(items: ZmItem[], diff: string): ZmItem[] {
  const idx = diffIndex(diff);
  return items.map(x => {
    const hit = x.line ? idx.get(x.file)?.get(x.line) : undefined;
    return hit ? { ...x, k: hit.k, text: hit.text.slice(0, 500) } : x;
  });
}

// ---------- Läufe ----------
export type ZmDeps = {
  exec: Exec; run: ZmRun; stateDir: string; lang: () => "de" | "en"; gh: () => boolean;
  modelOf: (kind: string) => { model?: string; effort?: string };
  onChange?: (j: ZmJob) => void; onDone?: (j: ZmJob) => void; timeoutMs?: number;
};
const KEEP = 7 * 86_400_000;
export class SecondOpinions {
  private jobs = new Map<string, ZmJob>();
  private ctl = new Map<string, AbortController>();
  private polled = new Map<string, number>();
  constructor(private d: ZmDeps) {
    try {
      const j = JSON.parse(readFileSync(join(d.stateDir, "zweitmeinung.json"), "utf8"));
      for (const x of Array.isArray(j) ? j : []) if (x && typeof x.pane === "string" && x.state !== "running" && Date.now() - (Number(x.at) || 0) < KEEP) this.jobs.set(x.pane, x);
    } catch {}
  }
  private save() {
    const list = [...this.jobs.values()].filter(j => j.state !== "running" && Date.now() - j.at < KEEP);
    try { writeAtomic(join(this.d.stateDir, "zweitmeinung.json"), JSON.stringify(list), 0o600, true); } catch (e) { console.error("Zweitmeinung speichern:", e); }
  }
  get(pane: string) { return this.jobs.get(pane) || null; }
  // Die Oberfläche fragt den Stand ab, solange der Agent offen ist: daran erkennt der Server, ob der Chat gerade offen ist
  touch(pane: string) { this.polled.set(pane, Date.now()); }
  watched(pane: string, now = Date.now()) { return now - (this.polled.get(pane) || 0) < 15_000; }
  cancel(pane: string): boolean {
    const j = this.jobs.get(pane), c = this.ctl.get(pane);
    if (!j || j.state !== "running" || !c) return false;
    c.abort(); return true;
  }
  start(o: { pane: string; home: string; dir: string; reviewer: string; scope: Scope; avail: string[] }): ZmJob {
    const cur = this.jobs.get(o.pane);
    if (cur && cur.state === "running") throw new ZmError(409, "Die Zweitmeinung läuft schon");
    if (!o.avail.includes(o.reviewer)) throw new ZmError(400, "Dieser Prüfer ist hier nicht eingerichtet");
    if (o.scope !== "uncommitted" && o.scope !== "branch") throw new ZmError(400, "Unbekannter Umfang");
    const j: ZmJob = { id: crypto.randomUUID().slice(0, 12), pane: o.pane, home: o.home, dir: o.dir, reviewer: o.reviewer, scope: o.scope, base: "",
      state: "running", phase: "diff", at: Date.now(), timeoutMs: this.d.timeoutMs ?? 15 * 60_000, files: 0, truncated: false, summary: "", items: [] };
    const c = new AbortController();
    this.jobs.set(o.pane, j); this.ctl.set(o.pane, c);
    void this.work(j, c.signal).finally(() => { if (this.ctl.get(o.pane) === c) this.ctl.delete(o.pane); });
    return j;
  }
  private changed(j: ZmJob) { try { this.d.onChange?.(j); } catch {} }
  private async work(j: ZmJob, signal: AbortSignal) {
    let tmp = "", sent: ReturnType<typeof recordPrompt> | null = null;
    try {
      const c = await collectDiff(this.d.exec, j.dir, j.scope, this.d.gh());
      if (signal.aborted) throw new ZmError(499, "abgebrochen");
      j.base = c.base; j.files = c.files.length; j.truncated = c.truncated; j.phase = "review"; this.changed(j);
      tmp = mkdtempSync(join(tmpdir(), "herdr-zm-"));
      const outFile = join(tmp, "last.txt");
      const p = reviewMarked(c, j.scope, this.d.lang()), mo = this.d.modelOf(j.reviewer);
      const { cmd, env } = reviewerArgs(j.reviewer, p.text, c.root, mo, outFile);
      sent = recordPrompt({ src: "review", kind: j.reviewer, model: mo.model, pane: j.pane, project: basename(j.home), parts: [{ k: "user", text: p.text, vars: p.vars }] });
      const r = await this.d.run(cmd, { cwd: c.root, timeoutMs: j.timeoutMs, signal, env });
      if (signal.aborted) throw new ZmError(499, "abgebrochen");
      if (r.timedOut) throw new ZmError(504, "Zeitlimit erreicht");
      const text = reviewerText(j.reviewer, r.out, outFile);
      if (!text.trim()) throw new ZmError(502, (r.err || "").trim().split("\n").slice(-3).join(" ").slice(0, 300) || reviewerName(j.reviewer) + " hat nicht geantwortet");
      const r2 = parseReview(text, c.root);
      j.summary = r2.summary; j.items = anchor(r2.items, c.diff); j.raw = r2.raw; j.state = "done";
      sent();
    } catch (e: any) {
      sent?.(signal.aborted ? "Abgebrochen" : e);
      if (signal.aborted) { j.state = "cancelled"; j.error = ""; }
      else { j.state = "error"; j.error = String(e?.message || e).slice(0, 400); }
    } finally {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    }
    j.ended = Date.now(); j.phase = "";
    this.save(); this.changed(j);
    if (j.state === "done" || j.state === "error") { try { this.d.onDone?.(j); } catch (e) { console.error("Zweitmeinung:", e); } }
  }
}

// Für die Oberfläche: ohne Arbeitsordner auf dem Server (bleibt intern), mit Namen des Prüfers
export const jobView = (j: ZmJob | null, now = Date.now()) => j && { id: j.id, home: j.home, reviewer: j.reviewer, name: reviewerName(j.reviewer), scope: j.scope, base: j.base,
  state: j.state, phase: j.phase, at: j.at, ended: j.ended ?? null, elapsed: (j.ended ?? now) - j.at, timeoutMs: j.timeoutMs, files: j.files, truncated: j.truncated,
  summary: j.summary, items: j.items, error: j.error || "", raw: !!j.raw };

// ---------- Routen ----------
export type ZmRouteDeps = {
  zm: SecondOpinions; agentOf: (pane: string) => { id: string; kind: string; home?: string; cwd: string } | undefined;
  homeOf: (a: any) => string | undefined; dirOf: (a: any) => Promise<string>; avail: () => string[];
};
export function zweitmeinungRoutes(d: ZmRouteDeps): Route {
  return async (req, url) => {
    const r = matchRoute(url.pathname, /^\/api\/agents\/([^/]+)\/zweitmeinung$/);
    if (!r) return null;
    const a = d.agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    try {
      if (req.method === "GET") {
        d.zm.touch(a.id);
        const avail = d.avail();
        return json({ avail, preferred: defaultReviewer(a.kind, avail), job: jobView(d.zm.get(a.id)) });
      }
      if (req.method === "POST") {
        const b: any = await req.json().catch(() => ({}));
        const home = d.homeOf(a); if (!home) return fail(409, "Der Agent hat keinen Ordner");
        d.zm.touch(a.id);
        const job = d.zm.start({ pane: a.id, home, dir: await d.dirOf(a), reviewer: String(b.reviewer || ""), scope: b.scope === "branch" ? "branch" : b.scope === "uncommitted" ? "uncommitted" : String(b.scope || "") as Scope, avail: d.avail() });
        return json({ job: jobView(job) });
      }
      if (req.method === "DELETE") return json({ ok: d.zm.cancel(a.id) });
      return fail(405, "Methode nicht erlaubt");
    } catch (e: any) {
      if (e instanceof ZmError) return fail(e.status, e.message);
      throw e;
    }
  };
}
