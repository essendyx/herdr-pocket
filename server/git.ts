// Git-Stand eines Agent-Ordners: Branch, Ahead/Behind, geänderte Dateien, letzte Commits, PR mit CI-Status.
// Befehle laufen ohne Shell (Argumentliste) mit Zeitlimit, Pfade aus Anfragen nur, wenn git sie selbst gemeldet hat.
import { lruSet } from "./bounded.ts";

export type Exec = (cmd: string[], opts?: { cwd?: string; timeoutMs?: number; env?: Record<string, string> }) => Promise<{ code: number; out: string; err: string }>;
export class GitError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export type GitFile = { path: string; from?: string; x: string; y: string; kind: "neu" | "geändert" | "gelöscht" | "umbenannt" | "konflikt" | "unverfolgt"; staged: boolean };
export type GitStatus = { branch: string | null; upstream: string | null; ahead: number; behind: number; files: GitFile[] };
export type Commit = { hash: string; subject: string; at: number; author: string; pushed: boolean };
export type Check = { name: string; state: "ok" | "fail" | "run" | "skip" };
export type PullRequest = { number: number; title: string; url: string; state: string; draft: boolean; checks: Check[] };
export type GitInfo = { repo: true; root: string; status: GitStatus; commits: Commit[]; pr: PullRequest | null; gh: boolean } | { repo: false };

const MAX_FILES = 200;

function kindOf(x: string, y: string): GitFile["kind"] {
  const c = x + y;
  if (c === "??") return "unverfolgt";
  if (/U/.test(c) || c === "AA" || c === "DD") return "konflikt";
  if (/R|C/.test(c)) return "umbenannt";
  if (/D/.test(c)) return "gelöscht";
  if (x === "A") return "neu";
  return "geändert";
}

// git status --porcelain=v2 --branch -z: Kopfzeilen "# branch.*", Einträge 1/2/u/?, Felder mit NUL getrennt
export function parseStatus(out: string): GitStatus {
  const s: GitStatus = { branch: null, upstream: null, ahead: 0, behind: 0, files: [] };
  const parts = out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p) continue;
    if (p.startsWith("# branch.head ")) { const b = p.slice(14); s.branch = b === "(detached)" ? null : b; continue; }
    if (p.startsWith("# branch.upstream ")) { s.upstream = p.slice(18); continue; }
    if (p.startsWith("# branch.ab ")) { const m = p.match(/\+(\d+) -(\d+)/); if (m) { s.ahead = +m[1]; s.behind = +m[2]; } continue; }
    if (p.startsWith("# ")) continue;
    if (s.files.length >= MAX_FILES) continue;
    if (p.startsWith("? ")) { s.files.push({ path: p.slice(2), x: "?", y: "?", kind: "unverfolgt", staged: false }); continue; }
    const f = p.split(" ");
    if (p.startsWith("1 ")) {
      const [x, y] = f[1].split("");
      s.files.push({ path: f.slice(8).join(" "), x, y, kind: kindOf(x, y), staged: x !== "." });
    } else if (p.startsWith("2 ")) {
      // Umbenannt: der alte Pfad folgt als eigenes Feld
      const [x, y] = f[1].split("");
      s.files.push({ path: f.slice(9).join(" "), from: parts[++i], x, y, kind: "umbenannt", staged: x !== "." });
    } else if (p.startsWith("u ")) {
      const [x, y] = f[1].split("");
      s.files.push({ path: f.slice(10).join(" "), x, y, kind: "konflikt", staged: false });
    }
  }
  return s;
}

// git log mit Feldtrenner \x1f, Datensätze mit \x1e
export function parseLog(out: string, ahead: number): Commit[] {
  return out.split("\x1e").map(r => r.replace(/^\n/, "")).filter(Boolean).map((r, i) => {
    const [hash, at, author, subject] = r.split("\x1f");
    return { hash: (hash || "").slice(0, 9), subject: (subject || "").trim(), at: Number(at) * 1000 || 0, author: author || "", pushed: i >= ahead };
  });
}

export const CHECK_STATE = (c: any): Check["state"] => {
  const v = String(c?.conclusion || c?.state || c?.status || "").toUpperCase();
  if (/SUCCESS|NEUTRAL/.test(v)) return "ok";
  if (/SKIPPED|CANCELLED|STALE/.test(v)) return "skip";
  if (/FAIL|ERROR|TIMED_OUT|ACTION_REQUIRED/.test(v)) return "fail";
  return "run";
};
export function parsePr(out: string): PullRequest | null {
  let o: any;
  try { o = JSON.parse(out); } catch { return null; }
  if (!o || typeof o.number !== "number") return null;
  const checks: Check[] = (Array.isArray(o.statusCheckRollup) ? o.statusCheckRollup : []).map((c: any) => ({ name: String(c?.name || c?.context || "Check"), state: CHECK_STATE(c) }));
  return { number: o.number, title: String(o.title || ""), url: String(o.url || ""), state: String(o.state || ""), draft: !!o.isDraft, checks };
}

// Abfragen der App (status, log, diff) laufen ständig in Ordnern der Agents, auch in fremden Repositories: deren
// .git/config darf dabei keine Programme starten (fsmonitor, Hooks, Signaturprüfung im Log über gpg.program, Protokoll
// ext::; beim Diff zusätzlich --no-ext-diff und --no-textconv). Filter (clean/smudge/process) lassen sich nicht pauschal
// abschalten, die neutralisiert hardened() je Treiber. Nur commit und push behalten die Hooks des Repositories
// (pre-commit und pre-push sind gewollt, beides löst man selbst aus).
// --literal-pathspecs: Dateinamen wie ":(glob)**" sind Namen, keine Muster (sonst träfe Verwerfen oder Commit das ganze Repo)
export const SAFE = [
  "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "log.showSignature=false",
  "-c", "protocol.allow=user", "-c", "protocol.ext.allow=never",
];

// Einträge der Konfiguration, die aus dem Repository selbst stammen (.git/config, config.worktree, auch über include).
// Globale und System-Konfiguration gehören dem Nutzer und bleiben unangetastet.
export async function repoConfig(exec: Exec, dir: string, re: string): Promise<[string, string][]> {
  const r = await exec(["git", "-C", dir, "config", "--show-scope", "--includes", "--get-regexp", re], { timeoutMs: 5000 }).catch(() => null);
  if (!r || r.code !== 0) return [];
  const out: [string, string][] = [];
  for (const l of r.out.split("\n")) {
    const m = /^(local|worktree)\t(\S+)(?: (.*))?$/.exec(l);
    if (m) out.push([m[2], m[3] ?? ""]);
  }
  return out;
}

// Filter, die die App trotzdem laufen lässt: git-lfs und git-crypt mit ihren üblichen Aufrufen (Programm aus PATH oder
// einem Systemordner, den ein Agent nicht beschreiben kann). Ohne sie stünden Zeiger bzw. verschlüsselte Inhalte im Ordner.
const TRUSTED_FILTER = /^"?(?:\/usr\/bin\/|\/usr\/local\/bin\/|\/opt\/homebrew\/bin\/)?git-(?:lfs|crypt)"?(?: (?:clean|smudge|filter-process|--|%f|--key-name=[\w.-]+))*$/;

// SAFE plus Neutralisierung der Filter, die das Repository selbst definiert: clean, smudge und process leer,
// required aus. Ein Treibername, den -c nicht eindeutig setzen kann, bricht ab, statt den Filter laufen zu lassen.
export async function hardened(exec: Exec, dir: string): Promise<string[]> {
  const drivers = new Set<string>();
  for (const [k, v] of await repoConfig(exec, dir, "^filter\\.")) {
    const m = /^filter\.(.+)\.(clean|smudge|process)$/.exec(k);
    if (m && v && !TRUSTED_FILTER.test(v)) drivers.add(m[1]);
  }
  const extra: string[] = [];
  for (const d of drivers) {
    if (d.includes("=")) throw new GitError(409, "Das Repository definiert einen Filter mit ungültigem Namen, die App fasst es nicht an");
    for (const f of ["clean", "smudge", "process"]) extra.push("-c", "filter." + d + "." + f + "=");
    extra.push("-c", "filter." + d + ".required=false");
  }
  return [...SAFE, ...extra];
}

// Dieselben Härtungen für Programme, die git selbst starten (gh pr view ruft git im Repository auf): die -c-Optionen als
// GIT_CONFIG_COUNT/GIT_CONFIG_KEY_n/GIT_CONFIG_VALUE_n, --literal-pathspecs als GIT_LITERAL_PATHSPECS. Diese Einträge
// gelten wie -c vor der Konfiguration des Repositories.
export function gitEnv(args: string[]): Record<string, string> {
  const env: Record<string, string> = {};
  let n = 0;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--literal-pathspecs") { env.GIT_LITERAL_PATHSPECS = "1"; continue; }
    if (args[i] !== "-c" || i + 1 >= args.length) continue;
    const kv = args[++i], eq = kv.indexOf("=");
    if (eq <= 0) continue;
    env["GIT_CONFIG_KEY_" + n] = kv.slice(0, eq);
    env["GIT_CONFIG_VALUE_" + n] = kv.slice(eq + 1);
    n++;
  }
  env.GIT_CONFIG_COUNT = String(n);
  return env;
}

// Fetch nur über https, ssh oder ein lokales Repository und nur, wenn das Repository keine eigenen Programme für die
// Verbindung festlegt (sshCommand, askPass, Proxy, Credential-Helper, Remote-Helper, upload-pack). Die URL kommt aus
// git remote get-url, also schon mit insteadOf umgeschrieben. Abgelehnt heißt: kein Fetch, der letzte Stand gilt.
const FETCH_URL = /^(?:https:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:(?!:)|\/|file:\/\/\/)/;
const FETCH_RISKY = /^(?:core\.(?:sshcommand|askpass|gitproxy)|credential\..*|remote\..*\.(?:vcs|uploadpack))$/;
export async function fetchAllowed(exec: Exec, dir: string, remote = "origin"): Promise<boolean> {
  const u = await exec(["git", "-C", dir, ...SAFE, "remote", "get-url", "--", remote], { timeoutMs: 5000 }).catch(() => null);
  if (!u || u.code !== 0) return false;
  const url = u.out.trim();
  if (!url || /\s/.test(url) || !FETCH_URL.test(url)) return false;
  return !(await repoConfig(exec, dir, ".")).some(([k]) => FETCH_RISKY.test(k));
}

// PR-Abfrage braucht Netz und dauert: je Ordner und Branch eine Minute zwischengespeichert
const prCache = new Map<string, { at: number; pr: PullRequest | null; gh: boolean }>();

export async function gitInfo(exec: Exec, cwd: string, withPr = true, now = Date.now()): Promise<GitInfo> {
  const top = await exec(["git", "-C", cwd, ...SAFE, "rev-parse", "--show-toplevel"], { timeoutMs: 5000 });
  if (top.code !== 0) return { repo: false };
  const root = top.out.trim();
  const S = await hardened(exec, cwd);
  const st = await exec(["git", "-C", cwd, ...S, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"], { timeoutMs: 15_000 });
  if (st.code !== 0) throw new GitError(500, "git status ging nicht: " + st.err.trim().slice(0, 200));
  const status = parseStatus(st.out);
  const log = await exec(["git", "-C", cwd, ...S, "log", "-8", "--format=%H%x1f%ct%x1f%an%x1f%s%x1e"], { timeoutMs: 5000 });
  const commits = log.code === 0 ? parseLog(log.out, status.upstream ? status.ahead : 99) : [];
  let pr: PullRequest | null = null, gh = false;
  if (withPr && status.branch) {
    const key = root + "\0" + status.branch;
    const c = prCache.get(key);
    if (c && now - c.at < 60_000) ({ pr, gh } = c);
    else {
      const r = await exec(["gh", "pr", "view", status.branch, "--json", "number,title,url,state,isDraft,statusCheckRollup"], { cwd: root, timeoutMs: 15_000, env: { GIT_TERMINAL_PROMPT: "0", ...gitEnv(S) } }).catch(() => ({ code: 127, out: "", err: "" }));
      gh = r.code !== 127;
      pr = r.code === 0 ? parsePr(r.out) : null;
      prCache.set(key, { at: now, pr, gh });
    }
  }
  return { repo: true, root, status, commits, pr, gh };
}

const MAX_DIFF = 400;
// Diff einer Datei, die git status gemeldet hat (sonst 404). Unverfolgte Dateien als komplett neu.
export async function fileDiff(exec: Exec, cwd: string, path: string): Promise<{ path: string; lines: string[]; more: number; binary: boolean }> {
  const info = await gitInfo(exec, cwd, false);
  if (!info.repo) throw new GitError(404, "Kein Git-Repository");
  const f = info.status.files.find(x => x.path === path);
  if (!f) throw new GitError(404, "Datei ist nicht (mehr) geändert");
  const S = await hardened(exec, info.root);
  const args = f.kind === "unverfolgt"
    ? ["git", "-C", info.root, ...S, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-index", "--", "/dev/null", path]
    : ["git", "-C", info.root, ...S, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "HEAD", "--", ...(f.from ? [f.from] : []), path];
  const r = await exec(args, { timeoutMs: 15_000 });
  // --no-index meldet 1, wenn es Unterschiede gibt
  if (r.code > 1) throw new GitError(500, "git diff ging nicht: " + r.err.trim().slice(0, 200));
  const binary = /^Binary files /m.test(r.out);
  // Kopfblöcke (von "diff --git" bis zum ersten "@@") weglassen, Inhalt der Hunks nie filtern: eine gelöschte Zeile
  // "-- Kommentar" steht dort als "--- Kommentar" und gehört dazu
  const body: string[] = [];
  let head = false;
  for (const l of r.out.split("\n")) {
    if (l.startsWith("diff --git ") || (!body.length && l.startsWith("diff "))) { head = true; continue; }
    if (l.startsWith("@@")) head = false;
    if (head && !/^Binary files /.test(l)) continue;
    body.push(l);
  }
  while (body.length && body[body.length - 1] === "") body.pop();
  return { path, lines: body.slice(0, MAX_DIFF), more: Math.max(0, body.length - MAX_DIFF), binary };
}

// Push vom Handy: nie mit Passwortabfrage, ohne Upstream mit -u auf origin
export async function push(exec: Exec, cwd: string): Promise<string> {
  const info = await gitInfo(exec, cwd, false);
  if (!info.repo) throw new GitError(404, "Kein Git-Repository");
  if (!info.status.branch) throw new GitError(409, "Kein Branch ausgecheckt (detached HEAD)");
  if (info.status.upstream && !info.status.ahead) throw new GitError(409, "Nichts zu pushen");
  if (info.status.behind) throw new GitError(409, "Der Branch ist " + info.status.behind + " Commits hinter " + info.status.upstream + ". Erst den Agent zusammenführen lassen.");
  const args = info.status.upstream ? ["git", "-C", info.root, "push"] : ["git", "-C", info.root, "push", "-u", "origin", info.status.branch];
  const r = await exec(args, { timeoutMs: 60_000, env: { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "true", SSH_ASKPASS: "true" } });
  for (const k of prCache.keys()) if (k.startsWith(info.root + "\0")) prCache.delete(k);
  if (r.code !== 0) throw new GitError(502, "Push fehlgeschlagen: " + (r.err || r.out).trim().split("\n").slice(-3).join(" ").slice(0, 300));
  return (r.err || r.out).trim().split("\n").filter(l => /->/.test(l)).join("\n") || "Gepusht";
}

// Commit vom Handy mit eigener Nachricht: alle Änderungen oder nur die gewählten (müssen in git status stehen).
// Hooks des Repositories laufen wie beim Push (pre-commit ist gewollt), die Nachricht geht als eigenes Argument.
export async function commit(exec: Exec, cwd: string, message: string, paths?: string[]): Promise<string> {
  const msg = String(message || "").replace(/\r\n/g, "\n").trim();
  if (!msg) throw new GitError(400, "Bitte eine Nachricht für den Commit angeben");
  if (msg.length > 5000) throw new GitError(400, "Die Nachricht ist zu lang (höchstens 5000 Zeichen)");
  const info = await gitInfo(exec, cwd, false);
  if (!info.repo) throw new GitError(404, "Kein Git-Repository");
  if (!info.status.files.length) throw new GitError(409, "Nichts zu committen");
  if (info.status.files.some(f => f.kind === "konflikt")) throw new GitError(409, "Es gibt noch Konflikte. Erst den Agent zusammenführen lassen.");
  let add: string[], sel: string[] = [];
  if (paths && paths.length) {
    const known = new Set(info.status.files.flatMap(f => f.from ? [f.path, f.from] : [f.path]));
    const bad = paths.find(x => !known.has(x));
    if (bad !== undefined) throw new GitError(400, "Datei ist nicht geändert: " + String(bad).slice(0, 200));
    // Umbenennung: alter oder neuer Name wählt beide Seiten
    sel = info.status.files.filter(f => paths.includes(f.path) || (f.from !== undefined && paths.includes(f.from))).flatMap(f => f.from ? [f.path, f.from] : [f.path]);
    if (!sel.length) throw new GitError(400, "Keine der gewählten Dateien ist geändert");
    // Hinzufügen ohne hardened(): der Commit danach führt die Hooks des Repositories ohnehin aus (gewollt), und leere
    // Filter würden z. B. Dateien eines eigenen Verschlüsselungsfilters im Klartext committen.
    // Hinzufügen nur unter dem aktuellen Namen (der alte einer Umbenennung existiert nicht mehr)
    add = ["git", "-C", info.root, ...SAFE, "add", "-A", "--", ...info.status.files.filter(f => sel.includes(f.path)).map(f => f.path)];
  } else add = ["git", "-C", info.root, ...SAFE, "add", "-A"];
  const a = await exec(add, { timeoutMs: 30_000 });
  if (a.code !== 0) throw new GitError(500, "git add ging nicht: " + a.err.trim().slice(0, 200));
  // Mit Auswahl nur diese Pfade (--only), auch wenn der Agent schon anderes vorgemerkt hat; das bleibt vorgemerkt
  const r = await exec(["git", "-C", info.root, "--literal-pathspecs", "commit", "-q", "-m", msg, ...(sel.length ? ["--only", "--", ...sel] : [])], { timeoutMs: 120_000, env: { GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" } });
  for (const k of prCache.keys()) if (k.startsWith(info.root + "\0")) prCache.delete(k);
  if (r.code !== 0) throw new GitError(502, "Commit fehlgeschlagen: " + (r.err || r.out).trim().split("\n").slice(-3).join(" ").slice(0, 300));
  return msg.split("\n")[0];
}

// Änderung einer Datei verwerfen (nur Dateien aus git status): verfolgte zurück auf HEAD, neu hinzugefügte und
// unverfolgte löschen. Unverfolgte nur als normale Datei innerhalb des Repositories (keine Ordner, keine Links nach draußen).
export async function discard(exec: Exec, cwd: string, path: string): Promise<void> {
  const info = await gitInfo(exec, cwd, false);
  if (!info.repo) throw new GitError(404, "Kein Git-Repository");
  const f = info.status.files.find(x => x.path === path);
  if (!f) throw new GitError(404, "Datei ist nicht geändert: " + String(path).slice(0, 200));
  if (f.kind === "konflikt") throw new GitError(409, "Konflikte bitte den Agent lösen lassen");
  const env = { GIT_TERMINAL_PROMPT: "0" };
  const S = await hardened(exec, info.root);
  let r;
  if (f.kind === "unverfolgt") {
    const { lstatSync, realpathSync, unlinkSync } = await import("fs");
    const { join, dirname, sep } = await import("path");
    const abs = join(info.root, f.path);
    const root = realpathSync(info.root);
    let st;
    try { st = lstatSync(abs); } catch { throw new GitError(404, "Datei ist nicht geändert: " + f.path); }
    if (!st.isFile() && !st.isSymbolicLink()) throw new GitError(409, "Nur einzelne Dateien lassen sich verwerfen");
    const dir = realpathSync(dirname(abs));
    if (dir !== root && !dir.startsWith(root + sep)) throw new GitError(400, "Datei liegt außerhalb des Repositories");
    unlinkSync(abs);
    return;
  }
  if (f.kind === "neu") r = await exec(["git", "-C", info.root, ...S, "rm", "-f", "-q", "--", f.path], { timeoutMs: 15_000, env });
  else r = await exec(["git", "-C", info.root, ...S, "restore", "--source=HEAD", "--staged", "--worktree", "--", ...(f.from ? [f.from] : []), f.path], { timeoutMs: 15_000, env });
  if (r.code !== 0) {
    // Umbenannt: die neue Datei gibt es in HEAD nicht, restore meldet das; dann neue Datei entfernen, alte zurückholen
    if (f.kind === "umbenannt" && f.from) {
      const a = await exec(["git", "-C", info.root, ...S, "rm", "-f", "-q", "--", f.path], { timeoutMs: 15_000, env });
      const b = await exec(["git", "-C", info.root, ...S, "restore", "--source=HEAD", "--staged", "--worktree", "--", f.from], { timeoutMs: 15_000, env });
      if (a.code === 0 && b.code === 0) return;
    }
    throw new GitError(500, "Verwerfen ging nicht: " + r.err.trim().slice(0, 200));
  }
}

// CI-Läufe (GitHub Actions) des aktuellen Branches über gh. Lauf- und Job-Nummern nur als Ziffern, der Branch kommt
// aus git status, nie aus der Anfrage. Wie bei gh pr view gelten die Härtungen für git über die Umgebung.
// Lauf wie bei GitHub Actions. foreign: aus einem Fork oder von einem anderen Konto als dem von gh ausgelöst (oder nicht
// zu klären); dann bestimmt jemand anders, was im Log steht.
export type CiRun = { id: number; name: string; title: string; number: number; state: Check["state"]; conclusion: string; event: string; branch: string;
  pr: number | null; actor: string; fork: boolean; foreign: boolean; at: number; dur: number; url: string; sha: string; wf: number;
  gone?: boolean };   // Workflow gelöscht oder abgeschaltet: der Lauf wird nie wieder grün und zählt nicht als Fehler des Branches
export type CiJob = { id: number; name: string; state: Check["state"]; url: string; failedStep: string | null; dur: number };
export type CiLog = { lines: { step: string; text: string; hit: boolean }[]; total: number };

const ID = /^\d{1,20}$/;
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;

export async function ghIn(exec: Exec, cwd: string, args: string[], timeoutMs = 20_000) {
  const top = await exec(["git", "-C", cwd, ...SAFE, "rev-parse", "--show-toplevel"], { timeoutMs: 5000 });
  if (top.code !== 0) throw new GitError(404, "Kein Git-Repository");
  const root = top.out.trim();
  const S = await hardened(exec, root);
  const r = await exec(["gh", ...args], { cwd: root, timeoutMs, env: { GIT_TERMINAL_PROMPT: "0", ...gitEnv(S) } }).catch(() => ({ code: 127, out: "", err: "" }));
  if (r.code === 127) throw new GitError(501, "GitHub-CLI (gh) fehlt");
  if (r.code !== 0) throw new GitError(502, "gh: " + (r.err.trim().split("\n").pop() || "Fehler").slice(0, 200));
  return { root, out: r.out };
}

// Zustand eines Laufs oder Jobs: fertig nach conclusion, sonst (queued, in_progress, waiting …) läuft er noch
const runState = (status: unknown, conclusion: unknown): Check["state"] =>
  String(status || "").toLowerCase() === "completed" ? (/startup_failure/i.test(String(conclusion)) ? "fail" : CHECK_STATE({ conclusion })) : "run";
const span = (a: unknown, b: unknown, now: number) => { const x = Date.parse(String(a || "")), y = b ? Date.parse(String(b)) : now; return x && y && y >= x ? y - x : 0; };

// Ein Lauf aus der REST-API (repos/{owner}/{repo}/actions/runs)
export function apiRun(o: any, me: string, now = Date.now()): CiRun | null {
  if (!o || typeof o.id !== "number") return null;
  const head = String(o.head_repository?.full_name || ""), repo = String(o.repository?.full_name || "");
  const actor = String(o.triggering_actor?.login || o.actor?.login || "");
  const fork = !head || !repo || head !== repo;
  const state = runState(o.status, o.conclusion);
  return {
    id: o.id, name: String(o.name || "Workflow"), title: String(o.display_title || ""), number: Number(o.run_number) || 0,
    state, conclusion: String(o.conclusion || o.status || ""), event: String(o.event || ""), branch: String(o.head_branch || ""),
    pr: Array.isArray(o.pull_requests) && o.pull_requests[0] && typeof o.pull_requests[0].number === "number" ? o.pull_requests[0].number : null,
    actor, fork, foreign: fork || !actor || !me || actor.toLowerCase() !== me.toLowerCase(),
    at: Date.parse(o.run_started_at || o.created_at || "") || 0, dur: span(o.run_started_at || o.created_at, state === "run" ? null : o.updated_at, now),
    url: String(o.html_url || ""), sha: String(o.head_sha || "").slice(0, 40), wf: Number(o.workflow_id) || 0,
  };
}
export function parseRuns(out: string, me: string, now = Date.now()): CiRun[] {
  let o: any; try { o = JSON.parse(out); } catch { return []; }
  const list = Array.isArray(o?.workflow_runs) ? o.workflow_runs : [];
  return list.map((r: any) => apiRun(r, me, now)).filter(Boolean) as CiRun[];
}

let ghMe: { at: number; login: string } | null = null;
async function meLogin(exec: Exec, cwd: string, now: number) {
  if (!ghMe || now - ghMe.at > 3600_000) {
    const u = await ghIn(exec, cwd, ["api", "user", "--jq", ".login"]).catch(() => null);
    ghMe = { at: now, login: u ? u.out.trim() : "" };
  }
  return ghMe.login;
}

export const CI_STATUS = new Set(["all", "failure", "in_progress"]);
// Läufe des Repositorys, neueste zuerst. scope "branch": nur der ausgecheckte Branch (aus git, nie aus der Anfrage).
// status: alle, fehlgeschlagen oder laufend. 15 s je Ordner und Filter zwischengespeichert, die Ansicht fragt oft.
// PR des Branches (aus seinen Läufen) gemerged? Dann die Läufe mit dessen Merge-Commit. Gemergte PRs ändern sich nicht
// mehr und bleiben gemerkt; offene werden mit der Laufliste (15 s) neu gefragt.
const mergeShas = new Map<string, string>();
export async function afterMerge(exec: Exec, cwd: string, runs: CiRun[], me: string, now = Date.now()): Promise<CiRun[]> {
  const pr = runs.find(r => r.pr)?.pr;
  if (!pr) return [];
  const k = cwd + "\0" + pr;
  let sha = mergeShas.get(k);
  if (!sha) {
    const { out } = await ghIn(exec, cwd, ["api", "repos/{owner}/{repo}/pulls/" + Number(pr)]);
    const o = JSON.parse(out);
    if (!o?.merged_at || !/^[0-9a-f]{40}$/.test(String(o.merge_commit_sha))) return [];
    sha = String(o.merge_commit_sha);
    lruSet(mergeShas, k, sha, 100);
  }
  const { out } = await ghIn(exec, cwd, ["api", "repos/{owner}/{repo}/actions/runs?per_page=50&head_sha=" + sha]);
  const have = new Set(runs.map(r => r.id));
  return parseRuns(out, me, now).filter(r => !have.has(r.id));
}
const BRANCH_OK = /^[A-Za-z0-9._\/-]{1,100}$/;
// Pushes eines Agents aus seinem Verlauf (transcript.ts, agentlogs.ts): Befehl samt Zeit, Ausgabe wenn bekannt.
// Gilt für alle Agents: Bash-Werkzeug, REPL-Code, Codex- und opencode-Befehle, "!"-Befehle des Nutzers.
export type Push = { cmd: string; at: number; out?: string };
export const PUSH_RE = /\bgit\s+(?:-C\s+\S+\s+)?push\b/;
// Ausgabe eines Pushes in eine Zielzeile: " * [new branch]  HEAD -> fix-a", "   1a2b3c4..5d6e7f8  fix-a -> fix-a"
const PUSH_OUT = /^\s*[-+*!=t ]?\s*(?:\[new branch\]|\[up to date\]|[0-9a-f]{7,40}\.{2,3}[0-9a-f]{7,40})\s+\S+\s+->\s+(\S+)/gm;
// Ordner, aus dem ein Push lief: "git -C pfad push", vorangehendes "cd pfad" oder im REPL ".cwd('pfad')". Nur feste Pfade.
const unq = (s: string) => s.replace(/^(['"])(.*)\1$/, "$2");
function pushDir(before: string, cOpt: string | undefined): string {
  if (cOpt) return unq(cOpt);
  const cds = [...before.matchAll(/(?:^|[;&|\n(]\s*)cd\s+('[^']+'|"[^"]+"|[^\s;&|)]+)/g)];
  if (cds.length) return unq(cds[cds.length - 1][1]);
  return "";
}
const okRef = (ref: string) => !!ref && BRANCH_OK.test(ref) && !ref.startsWith("-") && !/^(HEAD|main|master)$/.test(ref);
// Ziele der Pushes der letzten 24 Stunden, neueste zuerst: ein Branch, oder bei "HEAD" bzw. ohne Ziel der Ordner, dessen
// ausgecheckter Branch gemeint ist (löst pushedBranches auf). main/master nicht: die laufen über "nach dem Merge" mit.
export type PushTarget = { at: number; branch?: string; dir?: string };
export function pushTargets(pushes: Push[], now = Date.now()): PushTarget[] {
  const out: PushTarget[] = [];
  // Neueste zuerst; bei gleicher Zeit gilt die spätere Zeile im Verlauf
  for (const p of pushes.map((p, i) => ({ p, i })).sort((a, b) => (b.p.at - a.p.at) || (b.i - a.i)).map(x => x.p)) {
    if (!p.at || now - p.at > 24 * 3600_000 || typeof p.cmd !== "string") continue;
    // Ausgabe nennt den Ziel-Branch sicher, auch bei "HEAD" (fehlt bei "git push -q")
    const named = typeof p.out === "string" ? [...p.out.matchAll(PUSH_OUT)].map(m => m[1].replace(/^refs\/heads\//, "")).filter(okRef) : [];
    if (named.length) { for (const b of named.reverse()) out.push({ at: p.at, branch: b }); continue; }
    const found: PushTarget[] = [];
    // REPL-Code: .cwd('pfad') gilt für den Befehl davor
    const replCwd = /\.cwd\(\s*(['"])([^'"`$]+)\1\s*\)/.exec(p.cmd)?.[2] || "";
    for (const m of p.cmd.matchAll(/\bgit\s+(?:-C\s+(\S+)\s+)?push\b([^;&|\n`]*)/g)) {
      const words = m[2].trim().split(/\s+/).filter(w => w && !w.startsWith("-") && !/^[<>2]/.test(w));
      const ref = (words[1]?.split(":").pop() || "").replace(/^refs\/heads\//, "").replace(/^\+/, "");
      if (okRef(ref)) { found.push({ at: p.at, branch: ref }); continue; }
      if (ref && ref !== "HEAD") continue;   // main, master oder ein ungültiger Name
      const dir = pushDir(p.cmd.slice(0, m.index), m[1]) || replCwd;
      if (dir.startsWith("/") || dir.startsWith("~/")) found.push({ at: p.at, dir });
    }
    out.push(...found.reverse());
  }
  return out;
}
// Gepushte Branches eines Agents, neueste zuerst, höchstens drei. Arbeitet er in einem eigenen Worktree oder Branch neben
// dem Startordner, gehört deren CI trotzdem zu seiner Arbeit. Ordner-Ziele fragt git nach dem ausgecheckten Branch.
export async function pushedBranches(exec: Exec, targets: PushTarget[], home = ""): Promise<{ branch: string; at: number }[]> {
  const out: { branch: string; at: number }[] = [];
  const dirs = new Map<string, string>();
  for (const t of targets) {
    if (out.length >= 3) break;
    let b = t.branch || "";
    if (!b && t.dir) {
      const dir = t.dir.startsWith("~/") ? (home ? home.replace(/\/$/, "") + t.dir.slice(1) : "") : t.dir;
      if (!dir) continue;
      if (!dirs.has(dir)) {
        const r = await exec(["git", "-C", dir, ...SAFE, "rev-parse", "--abbrev-ref", "HEAD"], { timeoutMs: 5000 }).catch(() => ({ code: 1, out: "", err: "" }));
        dirs.set(dir, r.code === 0 ? r.out.trim() : "");
      }
      b = dirs.get(dir)!;
    }
    if (okRef(b) && !out.some(x => x.branch === b)) out.push({ branch: b, at: t.at });
  }
  return out;
}
// Wie oben, aber aus dem Feed (nur "!"-Befehle mit Zeit): für Verläufe ohne eigene Push-Liste
export const feedPushes = (feed: { t: string; cmd?: string; at?: number; out?: string }[]): Push[] =>
  feed.filter(f => f.t === "bash" && typeof f.cmd === "string" && PUSH_RE.test(f.cmd)).map(f => ({ cmd: f.cmd!, at: f.at || 0, ...(f.out ? { out: f.out } : {}) }));
// Ist der neueste Lauf eines Workflows rot, nachsehen, ob es den Workflow noch gibt (wie der PR-Wächter, prwatch.ts).
// Lässt sich das nicht klären, bleibt rot rot.
async function markGone(exec: Exec, cwd: string, runs: CiRun[]): Promise<void> {
  const seen = new Set<string>();
  const red = runs.some(r => { const k = r.branch + "\0" + r.wf; if (seen.has(k)) return false; seen.add(k); return r.wf > 0 && r.state === "fail"; });
  if (!red) return;
  const r = await ghIn(exec, cwd, ["api", "repos/{owner}/{repo}/actions/workflows?per_page=100"]).catch(() => null);
  let l: any; try { l = r && JSON.parse(r.out).workflows; } catch {}
  if (!Array.isArray(l)) return;
  const active = new Set(l.filter((w: any) => w?.state === "active").map((w: any) => w.id));
  for (const x of runs) if (x.wf && !active.has(x.wf)) x.gone = true;
}
const runCache = new Map<string, { at: number; v: { branch: string; me: string; runs: CiRun[]; also?: string[] } }>();
// also: weitere Branches des Agents (pushedBranches), nur bei scope "branch"
export async function ciRuns(exec: Exec, cwd: string, scope: "all" | "branch" = "all", status = "all", now = Date.now(), also: string[] = []): Promise<{ branch: string; me: string; runs: CiRun[]; also?: string[] }> {
  if (!CI_STATUS.has(status)) throw new GitError(400, "Ungültiger Filter");
  const st = await exec(["git", "-C", cwd, ...SAFE, "rev-parse", "--abbrev-ref", "HEAD"], { timeoutMs: 5000 });
  const branch = st.code === 0 && st.out.trim() !== "HEAD" ? st.out.trim() : "";
  if (scope === "branch" && !branch) throw new GitError(409, "Kein Branch ausgecheckt");
  const extra = scope === "branch" ? also.filter(b => b !== branch && BRANCH_OK.test(b)).slice(0, 3) : [];
  const key = cwd + "\0" + scope + "\0" + status + "\0" + branch + "\0" + extra.join(",");
  const c = runCache.get(key);
  if (c && now - c.at < 15_000) return c.v;
  const q = ["per_page=100"]; // gefiltert wird in der App, daher ein großer Ausschnitt
  if (scope === "branch") q.push("branch=" + encodeURIComponent(branch));
  if (status !== "all") q.push("status=" + status);
  const me = await meLogin(exec, cwd, now);
  const { out } = await ghIn(exec, cwd, ["api", "repos/{owner}/{repo}/actions/runs?" + q.join("&")]);
  const runs = parseRuns(out, me, now);
  // Nach dem Merge laufen auf main noch Workflows (CI, Image, Release) mit dem Merge-Commit: die gehören zur Arbeit
  // dieses Branches und kommen mit, damit die Anzeige im Chat bis zum Release reicht
  if (scope === "branch" && status === "all") runs.push(...await afterMerge(exec, cwd, runs, me, now).catch(() => []));
  // Gepushte Branches daneben (eigener Worktree): ihre Läufe samt denen nach dem Merge
  for (const b of extra) {
    const qb = ["per_page=20", "branch=" + encodeURIComponent(b), ...(status !== "all" ? ["status=" + status] : [])];
    const more = await ghIn(exec, cwd, ["api", "repos/{owner}/{repo}/actions/runs?" + qb.join("&")]).then(r => parseRuns(r.out, me, now)).catch(() => [] as CiRun[]);
    if (status === "all") more.push(...await afterMerge(exec, cwd, more, me, now).catch(() => []));
    const have = new Set(runs.map(r => r.id));
    runs.push(...more.filter(r => !have.has(r.id)));
  }
  if (scope === "branch") await markGone(exec, cwd, runs);
  const v = extra.length ? { branch, me, runs, also: extra } : { branch, me, runs };
  runCache.set(key, { at: now, v });
  if (runCache.size > 50) runCache.delete(runCache.keys().next().value!);
  return v;
}

export function parseJobs(out: string, now = Date.now()): CiJob[] {
  let o: any; try { o = JSON.parse(out); } catch { return []; }
  const jobs = Array.isArray(o?.jobs) ? o.jobs : [];
  return jobs.filter((j: any) => j && typeof j.databaseId === "number").map((j: any) => {
    const steps = Array.isArray(j.steps) ? j.steps : [];
    const bad = steps.find((s: any) => /FAIL|ERROR|TIMED_OUT/i.test(String(s?.conclusion || "")));
    const state = runState(j.status, j.conclusion);
    return { id: j.databaseId, name: String(j.name || "Job"), state, url: String(j.url || ""), failedStep: bad ? String(bad.name || "") : null, dur: span(j.startedAt, state === "run" ? null : j.completedAt, now) };
  });
}

// Ein Lauf mit Kopfdaten (samt Herkunft) und Jobs
export async function ciRun(exec: Exec, cwd: string, run: string, now = Date.now()): Promise<{ run: CiRun | null; jobs: CiJob[] }> {
  if (!ID.test(run)) throw new GitError(400, "Ungültige Lauf-Nummer");
  const me = await meLogin(exec, cwd, now);
  const [r, j] = await Promise.all([
    ghIn(exec, cwd, ["api", "repos/{owner}/{repo}/actions/runs/" + run]).catch(() => null),
    ghIn(exec, cwd, ["run", "view", run, "--json", "jobs"]),
  ]);
  let o: any = null; try { o = r ? JSON.parse(r.out) : null; } catch {}
  // Ohne Kopfdaten gilt der Lauf als fremd (apiRun ohne Repository)
  return { run: apiRun(o ?? { id: Number(run) }, me, now), jobs: parseJobs(j.out, now) };
}

// Fehlgeschlagene Jobs eines Laufs erneut starten
export async function ciRerun(exec: Exec, cwd: string, run: string): Promise<void> {
  if (!ID.test(run)) throw new GitError(400, "Ungültige Lauf-Nummer");
  await ghIn(exec, cwd, ["run", "rerun", run, "--failed"], 30_000);
  runCache.clear();
}

// Ausgabe von gh run view --log-failed: "Job<TAB>Schritt<TAB>Zeitstempel Text". Gezeigt werden die Zeilen, die nach
// Fehler aussehen, mit je zwei Zeilen davor (höchstens 80). Die Schlusszeile "Process completed with exit code" zählt
// allein nicht als Treffer. Ohne Treffer die letzten 40. Farbcodes raus, Zeilen auf 400 Zeichen gekürzt.
const HIT = /##\[error\]|\berror\b|\bfail(ed|ure)?\b|\bFEHL\b|^not ok\b|fehlgeschlagen|\bfehler\b|✗|exit code [1-9]|panic|exception|traceback|assert/i;
const GENERIC = /^##\[error\]Process completed with exit code \d+\.?$/;
export function failedLines(out: string): CiLog {
  const all = out.split("\n").map(l => {
    const p = l.split("\t");
    const rest = p.length >= 3 ? p.slice(2).join("\t") : l;
    const text = rest.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "").replace(ANSI, "").replace(/\^\[\[[0-9;]*m/g, "").trimEnd().slice(0, 400);
    return { step: p.length >= 3 ? p[1] : "", text, hit: HIT.test(text) };
  }).filter(x => x.text.trim());
  const real = all.map((x, i) => x.hit && !GENERIC.test(x.text) ? i : -1).filter(i => i >= 0);
  if (!real.length) return { lines: all.slice(-40), total: all.length };
  const keep = new Set<number>();
  for (const i of real) for (let k = Math.max(0, i - 2); k <= i; k++) keep.add(k);
  all.forEach((x, i) => { if (x.hit) keep.add(i); });
  return { lines: [...keep].sort((a, b) => a - b).map(i => all[i]).slice(-80), total: all.length };
}

export async function ciLog(exec: Exec, cwd: string, run: string, job: string): Promise<CiLog> {
  if (!ID.test(run) || !ID.test(job)) throw new GitError(400, "Ungültige Lauf-Nummer");
  return failedLines((await ghIn(exec, cwd, ["run", "view", run, "--job", job, "--log-failed"], 60_000)).out);
}
