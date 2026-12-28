// Projekt-Übersicht: alle Git-Repositories im Projektordner mit Branch, Änderungen, Ahead/Behind, letztem Commit und ihren
// Worktrees (sauber, gepusht, gemergt, belegt). Dazu offene PRs mit CI-Status über gh (langsam, darum getrennt und gecacht)
// und das Aufräumen verwaister Worktrees mit derselben Prüfung wie das automatische Aufräumen (worktree.ts).
// Alle git-Aufrufe ohne Shell, mit SAFE bzw. hardened(); nur Ordner im Projektordner werden angefasst.
import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { SAFE, hardened, gitEnv, parseStatus, CHECK_STATE, type Exec, type Check } from "./git.ts";
import { checkSaved, removeWorktree, forgetWorktree } from "./worktree.ts";
import { lruSet } from "./bounded.ts";

const ENV = { GIT_TERMINAL_PROMPT: "0" };

export type WtRaw = { path: string; head: string; branch: string | null; bare: boolean; locked: boolean; prunable: boolean };
export type WtView = {
  dir: string; branch: string | null; main: boolean; app: boolean; inRoot: boolean; missing: boolean; locked: boolean;
  dirty: number | null; upstream: string | null; ahead: number; behind: number; pushed: boolean; merged: boolean | null;
  agents: string[]; orphan: boolean; why: string | null;
};
export type ProjView = {
  name: string; dir: string; branch: string | null; dirty: number | null; upstream: string | null; ahead: number; behind: number;
  last: number | null; base: string | null; agents: string[]; worktrees: WtView[]; error?: string;
};
export type PrView = { number: number; title: string; url: string; draft: boolean; branch: string; ci: "ok" | "fail" | "run" | "none"; fork?: true };
export type PrResult = { prs: PrView[] } | { error: string } | { none: true };

// git worktree list --porcelain: Blöcke je Worktree, durch Leerzeilen getrennt; der erste ist der Hauptordner
export function parseWorktrees(out: string): WtRaw[] {
  const res: WtRaw[] = [];
  for (const block of out.split(/\n\n+/)) {
    const lines = block.split("\n").filter(Boolean);
    const first = lines[0] || "";
    if (!first.startsWith("worktree ")) continue;
    const w: WtRaw = { path: first.slice(9), head: "", branch: null, bare: false, locked: false, prunable: false };
    for (const l of lines.slice(1)) {
      if (l.startsWith("HEAD ")) w.head = l.slice(5);
      else if (l.startsWith("branch ")) w.branch = l.slice(7).replace(/^refs\/heads\//, "");
      else if (l === "bare") w.bare = true;
      else if (l === "locked" || l.startsWith("locked ")) w.locked = true;
      else if (l === "prunable" || l.startsWith("prunable ")) w.prunable = true;
    }
    res.push(w);
  }
  return res;
}

// Ordnergrenzen beachten: "/s/app" liegt nicht in "/s/ap"
export const inside = (p: string, dir: string) => !!dir && (p === dir || p.startsWith(dir.replace(/\/+$/, "") + "/"));

// Verwaist: sauber, nichts Ungepushtes (oder gemergt), kein Agent darin, Ordner im Projektordner. Fehlt der Ordner, ist er
// es auch (bei git nur noch eingetragen). Der Hauptordner und gesperrte Worktrees nie.
export function orphanOf(w: Omit<WtView, "orphan" | "why">): { orphan: boolean; why: string | null } {
  if (w.main) return { orphan: false, why: null };
  if (!w.inRoot) return { orphan: false, why: "Außerhalb des Projektordners" };
  if (w.locked) return { orphan: false, why: "Gesperrt (git worktree lock)" };
  if (w.agents.length) return { orphan: false, why: "Agent läuft darin" };
  if (w.missing) return { orphan: true, why: null };
  if (w.dirty === null) return { orphan: false, why: "Prüfung fehlgeschlagen" };
  if (w.dirty > 0) return { orphan: false, why: "Geänderte Dateien" };
  if (!w.pushed && !w.merged) return { orphan: false, why: "Nicht gepusht" };
  return { orphan: true, why: null };
}

// Höchstens n Aufgaben zugleich, Reihenfolge der Ergebnisse bleibt
export async function mapLimit<T, R>(items: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const run = async () => { while (i < items.length) { const k = i++; out[k] = await f(items[k]); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
  return out;
}

// Hauptordner der Repositories im Projektordner. Ein Ordner mit .git-Datei, die auf .git/worktrees/ zeigt, ist ein
// verknüpfter Worktree und erscheint bei seinem Hauptprojekt; .git-Dateien anderer Art (Submodul) zählen als Projekt.
export function listRepos(root: string): string[] {
  let names: string[] = [];
  try { names = readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith(".")).map(d => d.name); } catch { return []; }
  return names.filter(n => {
    const g = join(root, n, ".git");
    try {
      const s = statSync(g);
      if (s.isDirectory()) return true;
      if (!s.isFile()) return false;
      return !/^gitdir:\s*.*\/worktrees\/[^/]+\s*$/m.test(readFileSync(g, "utf8").slice(0, 4096));
    } catch { return false; }
  }).sort((a, b) => a.localeCompare(b, "de"));
}

// Vergleichsstand für "gemergt" ohne Netz: origin/HEAD, sonst origin/main, origin/master, main, master
async function localBase(exec: Exec, dir: string): Promise<string | null> {
  const git = (...a: string[]) => exec(["git", "-C", dir, ...SAFE, ...a], { timeoutMs: 10_000, env: ENV });
  const h = await git("rev-parse", "--abbrev-ref", "origin/HEAD");
  const ref = h.out.trim();
  if (h.code === 0 && ref && ref !== "origin/HEAD") return ref;
  for (const r of ["origin/main", "origin/master", "main", "master"]) {
    if ((await git("rev-parse", "--verify", "-q", r + "^{commit}")).code === 0) return r;
  }
  return null;
}

type Status = { branch: string | null; upstream: string | null; ahead: number; behind: number; dirty: number | null };
async function statusOf(exec: Exec, dir: string): Promise<Status> {
  try {
    const S = await hardened(exec, dir);
    const st = await exec(["git", "-C", dir, ...S, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"], { timeoutMs: 15_000, env: ENV });
    if (st.code !== 0) return { branch: null, upstream: null, ahead: 0, behind: 0, dirty: null };
    const s = parseStatus(st.out);
    return { branch: s.branch, upstream: s.upstream, ahead: s.ahead, behind: s.behind, dirty: s.files.length };
  } catch { return { branch: null, upstream: null, ahead: 0, behind: 0, dirty: null }; }
}

// Alles von HEAD steckt im Vergleichsstand: direkt (rev-list) oder inhaltlich (cherry, etwa nach Rebase)
async function mergedInto(exec: Exec, dir: string, base: string | null): Promise<boolean | null> {
  if (!base) return null;
  const git = (...a: string[]) => exec(["git", "-C", dir, ...SAFE, ...a], { timeoutMs: 10_000, env: ENV });
  const c = await git("rev-list", "--count", base + "..HEAD");
  if (c.code !== 0) return null;
  if (c.out.trim() === "0") return true;
  const ch = await git("cherry", base, "HEAD");
  if (ch.code !== 0) return null;
  return !ch.out.split("\n").some(l => l.startsWith("+"));
}

export type OverviewDeps = {
  exec: Exec;
  root: () => string;            // Projektordner wie eingestellt
  roots: () => string[];         // derselbe Ordner, roh und aufgelöst (Symlink), für den Vergleich
  canon: (p: string) => string;  // Pfad unter dem Projektordner auf den echten Ordner umschreiben
  agents: () => { id: string; path: string }[]; // laufende Agents mit ihrem Ordner (aufgelöst)
  app: (dir: string) => boolean; // von der App angelegter Worktree (wtstore)
};

const underRoot = (d: OverviewDeps, p: string) => d.roots().some(r => inside(p, r));

export async function projectView(d: OverviewDeps, name: string): Promise<ProjView> {
  const dir = join(d.root(), name);
  const cdir = d.canon(dir);
  const agents = d.agents();
  const own = (p: string, others: string[]) => agents.filter(a => inside(a.path, p) && !others.some(o => o !== p && inside(o, p) && inside(a.path, o))).map(a => a.id);
  const v: ProjView = { name, dir, branch: null, dirty: null, upstream: null, ahead: 0, behind: 0, last: null, base: null, agents: [], worktrees: [] };
  const wl = await d.exec(["git", "-C", dir, ...SAFE, "worktree", "list", "--porcelain"], { timeoutMs: 10_000, env: ENV });
  if (wl.code !== 0) { v.error = wl.err.trim().split("\n").pop()?.slice(0, 200) || "git worktree list ging nicht"; return v; }
  const raw = parseWorktrees(wl.out).filter(w => !w.bare);
  const paths = raw.map(w => w.path);
  const [st, log, base] = await Promise.all([
    statusOf(d.exec, dir),
    d.exec(["git", "-C", dir, ...SAFE, "log", "-1", "--format=%ct"], { timeoutMs: 5000, env: ENV }),
    localBase(d.exec, dir),
  ]);
  Object.assign(v, { branch: st.branch, dirty: st.dirty, upstream: st.upstream, ahead: st.ahead, behind: st.behind, base });
  v.last = log.code === 0 && log.out.trim() ? Number(log.out.trim()) * 1000 : null;
  // Agents im Hauptordner, aber nicht in einem darunter liegenden Worktree
  v.agents = own(cdir, paths.map(d.canon));
  for (const [i, w] of raw.entries()) {
    const main = i === 0;
    const wdir = d.canon(w.path);
    const missing = !main && (w.prunable || !existsSync(w.path));
    const s: Status = main ? st : missing ? { branch: w.branch, upstream: null, ahead: 0, behind: 0, dirty: 0 } : await statusOf(d.exec, w.path);
    const merged = main ? true : missing ? null : await mergedInto(d.exec, w.path, base);
    const view = {
      dir: w.path, branch: w.branch ?? s.branch, main, app: d.app(wdir), inRoot: underRoot(d, wdir) || underRoot(d, w.path), missing, locked: w.locked,
      dirty: s.dirty, upstream: s.upstream, ahead: s.ahead, behind: s.behind, pushed: !!s.upstream && s.ahead === 0, merged,
      agents: main ? v.agents : own(wdir, paths.map(d.canon)),
    };
    v.worktrees.push({ ...view, ...orphanOf(view) });
  }
  return v;
}

// Grunddaten aller Projekte, ohne Netz. Höchstens 4 Projekte zugleich.
export async function overview(d: OverviewDeps): Promise<{ root: string; projects: ProjView[] }> {
  const names = listRepos(d.root());
  return { root: d.root(), projects: await mapLimit(names, 4, n => projectView(d, n).catch(e => ({ name: n, dir: join(d.root(), n), branch: null, dirty: null, upstream: null, ahead: 0, behind: 0, last: null, base: null, agents: [], worktrees: [], error: String(e?.message || e).slice(0, 200) }))) };
}

// CI-Zusammenfassung eines PRs: rot, wenn ein Check rot ist; läuft, wenn einer läuft; sonst grün (ohne Checks: none)
export function ciOf(checks: Check["state"][]): PrView["ci"] {
  if (!checks.length) return "none";
  if (checks.includes("fail")) return "fail";
  if (checks.includes("run")) return "run";
  return "ok";
}
export function parsePrList(out: string): PrView[] {
  const a = JSON.parse(out);
  if (!Array.isArray(a)) return [];
  return a.filter(p => p && typeof p.number === "number").map(p => ({
    number: p.number, title: String(p.title || ""), url: String(p.url || ""), draft: !!p.isDraft, branch: String(p.headRefName || ""), ...(p.isCrossRepository ? { fork: true as const } : {}),
    ci: ciOf((Array.isArray(p.statusCheckRollup) ? p.statusCheckRollup : []).map(CHECK_STATE)),
  }));
}

// Offene PRs je Projekt über gh, eine Minute zwischengespeichert, höchstens 3 gh-Aufrufe zugleich. Fehler je Projekt.
const prCache = new Map<string, { at: number; r: PrResult }>();
export async function prsOf(exec: Exec, dir: string, fresh = false, now = Date.now()): Promise<PrResult> {
  const c = prCache.get(dir);
  if (!fresh && c && now - c.at < 60_000) return c.r;
  let r: PrResult;
  const remote = await exec(["git", "-C", dir, ...SAFE, "remote"], { timeoutMs: 5000, env: ENV });
  if (remote.code !== 0 || !remote.out.trim()) r = { none: true };
  else {
    const g = await exec(["gh", "pr", "list", "--state", "open", "--limit", "30", "--json", "number,title,url,isDraft,headRefName,isCrossRepository,statusCheckRollup"],
      { cwd: dir, timeoutMs: 20_000, env: { ...ENV, ...gitEnv(SAFE) } }).catch((e: any) => ({ code: 127, out: "", err: String(e?.message || e) }));
    if (g.code === 0) { try { r = { prs: parsePrList(g.out) }; } catch { r = { error: "Antwort von gh unlesbar" }; } }
    else r = { error: (g.code === 127 ? "gh fehlt" : g.err.trim().split("\n").filter(Boolean).pop() || "gh: Code " + g.code).slice(0, 200) };
  }
  lruSet(prCache, dir, { at: now, r }, 200);
  return r;
}
export async function allPrs(d: OverviewDeps, fresh = false): Promise<Record<string, PrResult>> {
  const names = listRepos(d.root());
  const res = await mapLimit(names, 3, n => prsOf(d.exec, join(d.root(), n), fresh));
  return Object.fromEntries(names.map((n, i) => [n, res[i]]));
}

export class CleanupError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export type CleanupDeps = OverviewDeps & {
  busy: () => string[] | null;   // belegte Ordner (Agents, Shells, Schläfer, offene Rückgängig-Token), null: herdr nicht erreichbar
  removed: (dir: string) => void; // App-Register nachführen
};

// Branches, die das Aufräumen nie löscht: main, master, der Hauptzweig von origin und der im Hauptordner ausgecheckte
const KEEP = new Set(["main", "master"]);

// Einen Worktree aufräumen. Dieselbe Sicherung wie das automatische Aufräumen: checkSaved (nichts Geändertes, nichts
// Ungepushtes, keine verlorenen ignorierten Dateien) und removeWorktree (ohne --force; den Branch nur, wenn er ganz im
// Hauptzweig steckt). Fehlt der Ordner, trägt forgetWorktree nur diesen einen Eintrag aus (wie prune, aber gezielt).
export async function cleanupOne(d: CleanupDeps, project: string, dir: string): Promise<{ removed: true; pruned: boolean }> {
  if (!/^[^/\\]+$/.test(project) || project.startsWith(".")) throw new CleanupError(400, "Projekt ungültig");
  const mainDir = join(d.root(), project);
  if (!listRepos(d.root()).includes(project)) throw new CleanupError(404, "Projekt nicht gefunden");
  const wl = await d.exec(["git", "-C", mainDir, ...SAFE, "worktree", "list", "--porcelain"], { timeoutMs: 10_000, env: ENV });
  if (wl.code !== 0) throw new CleanupError(500, "git worktree list ging nicht");
  const raw = parseWorktrees(wl.out);
  const i = raw.findIndex(w => w.path === dir);
  if (i < 0) throw new CleanupError(404, "Worktree nicht gefunden");
  if (i === 0) throw new CleanupError(400, "Der Hauptordner bleibt");
  const w = raw[i];
  const cdir = d.canon(w.path);
  if (!underRoot(d, cdir) && !underRoot(d, w.path)) throw new CleanupError(400, "Ordner liegt nicht im Projektordner");
  if (w.locked) throw new CleanupError(409, "Gesperrt (git worktree lock)");
  const busy = () => { const b = d.busy(); if (!b) throw new CleanupError(503, "herdr nicht erreichbar"); return b.some(p => inside(p, cdir)); };
  if (busy()) throw new CleanupError(409, "Agent läuft darin");
  if (w.prunable || !existsSync(w.path)) {
    const err = await forgetWorktree(d.exec, mainDir, w.path);
    if (err) throw new CleanupError(500, err);
    d.removed(cdir);
    return { removed: true, pruned: true };
  }
  const branch = w.branch || "";
  const s = await checkSaved(d.exec, w.path, branch);
  if (!s.saved) throw new CleanupError(409, s.reason || "Prüfung fehlgeschlagen");
  // Während der Prüfung (fetch, gh) kann ein Agent dort gestartet sein
  if (busy()) throw new CleanupError(409, "Agent läuft darin");
  const mainBranch = raw[0].branch || "", base = (await localBase(d.exec, mainDir)) || "";
  const deletable = !!branch && !KEEP.has(branch) && branch !== mainBranch && branch !== base.replace(/^origin\//, "");
  try { await removeWorktree(d.exec, mainDir, { dir: w.path, branch, created: deletable }, s.ownCommits); }
  catch (e: any) { throw new CleanupError(e?.status || 500, String(e?.message || e)); }
  d.removed(cdir);
  return { removed: true, pruned: false };
}

// Mehrere nacheinander (nie zwei git-Läufe auf demselben Repository zugleich), Ergebnis je Eintrag
let running = false;
// Sperre für alles, was Worktrees löscht (Übersicht und nächtliches Aufräumen, nightclean.ts)
export async function exclusive<T>(f: () => Promise<T>): Promise<T> {
  if (running) throw new CleanupError(409, "Aufräumen läuft schon");
  running = true;
  try { return await f(); } finally { running = false; }
}
export async function cleanup(d: CleanupDeps, items: { project: string; dir: string }[]): Promise<{ project: string; dir: string; ok: boolean; error?: string; pruned?: boolean }[]> {
  return exclusive(async () => {
    const out = [];
    for (const it of items) {
      try { const r = await cleanupOne(d, it.project, it.dir); out.push({ ...it, ok: true, pruned: r.pruned }); }
      catch (e: any) { out.push({ ...it, ok: false, error: String(e?.message || e) }); }
    }
    return out;
  });
}
