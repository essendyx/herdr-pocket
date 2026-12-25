// Neuer Agent in einem eigenen git worktree: Ordner neben dem Projekt im Projektordner (<projekt>-<branch>),
// damit er wie jedes Projekt in der Liste erscheint und parallel laufende Agents sich nicht in die Quere kommen.
import { existsSync, lstatSync, realpathSync, mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, copyFileSync, constants } from "fs";
import { tmpdir } from "os";
import { basename, dirname, join } from "path";
import { SAFE, hardened, gitEnv, fetchAllowed, type Exec } from "./git.ts";

export class WorktreeError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const ENV = { GIT_TERMINAL_PROMPT: "0" };
// git worktree remove liest den Zustand des Worktrees (Status, also Filter): Härtung wie bei status. Lässt sich der Filter
// nicht neutralisieren, ist das Entfernen hier ein Aufräumen ohne Rückfrage: dann bleibt es bei SAFE plus --force,
// git liest dabei keine Dateiinhalte.
async function treeSafe(exec: Exec, dir: string): Promise<string[]> {
  try { return await hardened(exec, dir); } catch { return SAFE; }
}

// Startpunkt für neue Branches und Vergleichsstand der Gesichert-Prüfung: der Hauptzweig von origin, nie der gerade
// ausgecheckte Feature-Branch. Ohne Remote main, dann master, zuletzt HEAD.
export async function baseRef(exec: Exec, root: string): Promise<string> {
  const git = (...a: string[]) => exec(["git", "-C", root, ...SAFE, ...a], { timeoutMs: 30_000, env: ENV });
  const hasOrigin = (await git("remote", "get-url", "origin")).code === 0;
  if (hasOrigin) {
    // Fehler (offline) egal, dann gilt der letzte bekannte Stand; ebenso, wenn fetchAllowed den Fetch ablehnt
    if (await fetchAllowed(exec, root)) await git("fetch", "-q", "origin");
    let h = await git("rev-parse", "--abbrev-ref", "origin/HEAD");
    if (h.code !== 0) { await git("remote", "set-head", "origin", "--auto"); h = await git("rev-parse", "--abbrev-ref", "origin/HEAD"); }
    const ref = h.out.trim();
    if (h.code === 0 && ref && ref !== "origin/HEAD") return ref;
  }
  for (const b of ["main", "master"]) if ((await git("show-ref", "--verify", "--quiet", "refs/heads/" + b)).code === 0) return b;
  return "HEAD";
}

export async function addWorktree(exec: Exec, repoDir: string, projectsRoot: string, branch: string): Promise<{ name: string; dir: string; branch: string; created: boolean }> {
  const b = String(branch || "").trim();
  if (!b || b.length > 100 || b.startsWith("-") || !/^[A-Za-z0-9._/-]+$/.test(b)) throw new WorktreeError(400, "Branch-Name ungültig");
  const ok = await exec(["git", "check-ref-format", "--branch", b], { timeoutMs: 5000, env: ENV });
  if (ok.code !== 0) throw new WorktreeError(400, "Branch-Name ungültig");
  const top = await exec(["git", "-C", repoDir, ...SAFE, "rev-parse", "--show-toplevel"], { timeoutMs: 5000, env: ENV });
  if (top.code !== 0) throw new WorktreeError(400, "Der Projektordner ist kein Git-Repository");
  let root: string;
  try { root = realpathSync(top.out.trim()); } catch { throw new WorktreeError(400, "Der Projektordner ist kein Git-Repository"); }
  const slug = b.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  const name = basename(repoDir) + "-" + slug;
  const dir = join(projectsRoot, name);
  if (existsSync(dir)) throw new WorktreeError(409, "Den Ordner " + name + " gibt es schon");
  const has = await exec(["git", "-C", root, ...SAFE, "show-ref", "--verify", "--quiet", "refs/heads/" + b], { timeoutMs: 5000, env: ENV });
  // Nur auf origin (z. B. ein PR-Branch): lokal mit Tracking anlegen statt still einen neuen Branch von HEAD
  const remote = has.code !== 0 && (await exec(["git", "-C", root, ...SAFE, "show-ref", "--verify", "--quiet", "refs/remotes/origin/" + b], { timeoutMs: 5000, env: ENV })).code === 0;
  const created = has.code !== 0 && !remote;
  const base = created ? await baseRef(exec, root) : "";
  const args = remote ? ["worktree", "add", "-q", "--track", "-b", b, dir, "origin/" + b] : created ? ["worktree", "add", "-q", "--no-track", "-b", b, dir, base] : ["worktree", "add", "-q", dir, b];
  // Auschecken startet smudge-Filter: die des Repositories neutralisiert (hardened)
  let S: string[];
  try { S = await hardened(exec, root); } catch (e: any) { throw new WorktreeError(409, String(e?.message || e)); }
  const r = await exec(["git", "-C", root, ...S, ...args], { timeoutMs: 120_000, env: ENV });
  if (r.code !== 0) throw new WorktreeError(r.err.includes("already") ? 409 : 500, "Worktree ließ sich nicht anlegen: " + r.err.trim().split("\n").slice(-2).join(" ").slice(0, 300));
  return { name, dir, branch: b, created };
}

// Start des Agents gescheitert: den eben angelegten Worktree wieder entfernen, einen dafür neu angelegten Branch auch
export async function dropWorktree(exec: Exec, repoDir: string, w: { dir: string; branch: string; created: boolean }): Promise<void> {
  await exec(["git", "-C", repoDir, ...(await treeSafe(exec, repoDir)), "worktree", "remove", "--force", w.dir], { timeoutMs: 30_000, env: ENV });
  if (w.created) await exec(["git", "-C", repoDir, ...SAFE, "branch", "-D", "--", w.branch], { timeoutMs: 5000, env: ENV });
}

// Muster der Dateien, die copyIncluded aus dem Hauptordner mitnimmt: .env* und was in .worktreeinclude steht
function includePatterns(mainDir: string): string {
  let patterns = "/.env*\n";
  try { patterns += readFileSync(join(mainDir, ".worktreeinclude"), "utf8") + "\n"; } catch {}
  return patterns;
}

// Lokale, von git ignorierte Dateien (.env*, plus Muster aus .worktreeinclude) als Kopie in den neuen Worktree.
// Nur Ignoriertes (nie Getracktes), nur Kopien (kein Symlink), nie etwas Vorhandenes überschreiben.
export async function copyIncluded(exec: Exec, mainDir: string, wtDir: string): Promise<string[]> {
  const git = (...a: string[]) => exec(["git", "-C", mainDir, ...SAFE, ...a], { timeoutMs: 30_000, env: ENV });
  const tmp = mkdtempSync(join(tmpdir(), "herdr-wti-"));
  const done: string[] = [];
  try {
    const pf = join(tmp, "muster");
    writeFileSync(pf, includePatterns(mainDir));
    const ls = await git("ls-files", "-z", "--others", "--ignored", "--exclude-from=" + pf);
    if (ls.code !== 0) return [];
    const cand = ls.out.split("\0").filter(Boolean);
    // Gegenprobe (check-ignore kennt kein literal-pathspecs aus SAFE, die Pfade stammen aber von git selbst): nur was git wirklich ignoriert (Exec hat kein stdin und -z geht nur mit --stdin: Pfade als Argumente in Stücken,
    // Sonderfälle wie Zeilenumbrüche im Namen erscheinen gequotet und fallen so heraus, also nie zu viel kopiert)
    const ignored = new Set<string>();
    for (let i = 0; i < cand.length; i += 200) {
      const c = await git("--no-literal-pathspecs", "-c", "core.quotepath=false", "check-ignore", "--", ...cand.slice(i, i + 200));
      for (const p of c.out.split("\n").filter(Boolean)) ignored.add(p);
    }
    for (const rel of cand) {
      if (!ignored.has(rel)) continue;
      const dst = join(wtDir, rel);
      try {
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(join(mainDir, rel), dst, constants.COPYFILE_EXCL);
        done.push(rel);
      } catch {} // schon vorhanden oder nicht lesbar: überspringen
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return done.sort();
}

export type Saved = { saved: boolean; ownCommits: number; reason: string | null };

// Ordner, die sich aus dem Code wiederherstellen lassen (Abhängigkeiten, Build, Caches): ihr Verlust ist keine verlorene Arbeit
const REGEN = new Set(["node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".cache", "dist", "build", "target", ".next", "coverage", ".turbo", ".parcel-cache"]);
const regen = (p: string) => p.endsWith(".pyc") || p.split("/").slice(0, -1).some(x => REGEN.has(x));
const list0 = (out: string) => out.split("\0").filter(Boolean);

// Wie viele von git ignorierte Einträge im Worktree gingen beim Entfernen verloren? git worktree remove löscht sie ohne
// Rückfrage. Ausgenommen: Kopien von copyIncluded und wiederherstellbare Ordner. null heißt: Prüfung fehlgeschlagen.
async function lostIgnored(dir: string, git: (...a: string[]) => Promise<{ code: number; out: string }>): Promise<number | null> {
  // --directory fasst ganz ignorierte Ordner zu einem Eintrag zusammen (schnell auch bei node_modules)
  const ls = await git("ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory");
  if (ls.code !== 0) return null;
  // Verlinktes node_modules (üblich in Worktrees): git löscht nur den Link, das Ziel bleibt
  const link = (p: string) => { try { return REGEN.has(basename(p)) && lstatSync(join(dir, p)).isSymbolicLink(); } catch { return false; } };
  const entries = list0(ls.out).filter(e => !regen(e) && !link(e));
  if (!entries.length) return 0;
  const files: string[] = entries.filter(e => !e.endsWith("/"));
  const dirs = entries.filter(e => e.endsWith("/"));
  // Zusammengefasste Ordner Datei für Datei ansehen: darin kann ein node_modules liegen, aber auch eine Spec
  for (let i = 0; i < dirs.length; i += 200) {
    const x = await git("ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ...dirs.slice(i, i + 200));
    if (x.code !== 0) return null;
    files.push(...list0(x.out).filter(f => !regen(f)));
  }
  const common = await git("rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common.code !== 0 || !common.out.trim()) return null;
  const tmp = mkdtempSync(join(tmpdir(), "herdr-wti-"));
  const copied = new Set<string>();
  try {
    const pf = join(tmp, "muster");
    writeFileSync(pf, includePatterns(dirname(common.out.trim())));
    for (let i = 0; i < entries.length; i += 200) {
      const x = await git("ls-files", "-z", "--others", "--ignored", "--exclude-from=" + pf, "--", ...entries.slice(i, i + 200));
      if (x.code !== 0) return null;
      for (const f of list0(x.out)) copied.add(f);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  const left = files.filter(f => !copied.has(f));
  const hit = entries.filter(e => e.endsWith("/") ? left.some(f => f.startsWith(e)) : left.includes(e));
  // git nennt einen Ordner mit nur Ignoriertem zusätzlich zu den Einträgen darin: dann zählt nur der innere Eintrag
  return hit.filter(e => !hit.some(o => o !== e && o.startsWith(e))).length;
}

// Trägt der Stand rev eigene Arbeit, die nirgends sonst liegt? name ist der Branch für die Suche bei gh, upstream sein Gegenstück auf origin.
async function judge(exec: Exec, git: (...a: string[]) => Promise<{ code: number; out: string }>, dir: string, base: string, rev: string, name: string, upstream: string): Promise<{ saved: boolean; own: number } | null> {
  const cnt = await git("rev-list", "--count", base + ".." + rev);
  const own = parseInt(cnt.out.trim(), 10);
  if (cnt.code !== 0 || !Number.isFinite(own)) return null;
  if (own === 0) return { saved: true, own };
  // Inhaltlich schon im Hauptzweig (z. B. Rebase oder Cherry-Pick)? Dann hat cherry kein "+"
  const ch = await git("cherry", base, rev);
  if (ch.code === 0 && !ch.out.split("\n").some(l => l.startsWith("+"))) return { saved: true, own };
  const up = await git("rev-list", "--count", upstream + ".." + rev);
  if (up.code === 0 && up.out.trim() === "0") return { saved: true, own };
  // Squash-Merge: der Branch ist weg, aber ein gemergter PR hatte genau diesen Stand
  const tip = (await git("rev-parse", "--verify", "-q", rev + "^{commit}")).out.trim();
  if (name && tip) {
    const gh = await exec(["gh", "pr", "list", "--head", name, "--state", "merged", "--json", "headRefOid", "--limit", "5"], { cwd: dir, timeoutMs: 30_000, env: { ...ENV, ...gitEnv(SAFE) } });
    if (gh.code === 0) {
      try {
        const prs = JSON.parse(gh.out);
        if (Array.isArray(prs) && prs.some((p: any) => p && p.headRefOid === tip)) return { saved: true, own };
      } catch {}
    }
  }
  return { saved: false, own };
}

// Liegt im Ordner etwas, das nirgends sonst ist: Geändertes, Neues oder von git Ignoriertes? Grund oder null (nichts).
// Jeder Fehler ist ein Grund.
export async function dirtyReason(exec: Exec, dir: string): Promise<string | null> {
  const git = (...a: string[]) => exec(["git", "-C", dir, ...SAFE, ...a], { timeoutMs: 30_000, env: ENV });
  const fail = "Prüfung fehlgeschlagen";
  try {
    const S = await hardened(exec, dir);
    const st = await exec(["git", "-C", dir, ...S, "status", "--porcelain", "--untracked-files=all"], { timeoutMs: 30_000, env: ENV });
    if (st.code !== 0) return fail;
    const n = st.out.split("\n").filter(Boolean).length;
    if (n > 0) return n === 1 ? "1 Datei geändert" : n + " Dateien geändert";
    const ig = await lostIgnored(dir, git);
    if (ig === null) return fail;
    return ig > 0 ? (ig === 1 ? "1 ignorierte Datei nicht gesichert" : ig + " ignorierte Dateien nicht gesichert") : null;
  } catch { return fail; }
}

// Ist im Worktree nichts verloren, wenn er verschwindet? Jeder Fehler heißt "nicht gesichert", nie löschen im Zweifel.
// Bewertet werden der ausgecheckte Stand und, falls der Agent den Branch gewechselt hat, auch der App-Branch selbst.
export async function checkSaved(exec: Exec, dir: string, branch: string): Promise<Saved> {
  const git = (...a: string[]) => exec(["git", "-C", dir, ...SAFE, ...a], { timeoutMs: 30_000, env: ENV });
  const no = (ownCommits: number, reason: string): Saved => ({ saved: false, ownCommits, reason });
  const fail = no(0, "Prüfung fehlgeschlagen");
  const commits = (n: number) => no(n, n === 1 ? "1 Commit nicht gepusht" : n + " Commits nicht gepusht");
  try {
    const dirty = await dirtyReason(exec, dir);
    if (dirty) return no(0, dirty);
    // Fehler egal, ein gelöschter Remote-Branch soll aber auffallen
    if (await fetchAllowed(exec, dir)) await git("fetch", "--prune", "-q", "origin");
    const base = await baseRef(exec, dir);
    // "HEAD" ist nur als Startpunkt für neue Branches gültig; als Vergleichsstand zählte HEAD..HEAD immer 0 und alles wäre "gesichert"
    if (base === "HEAD") return no(-1, "Prüfung fehlgeschlagen");
    // Agents legen oft einen eigenen Branch an (AGENTS.md): gh nach dem ausgecheckten Branch fragen, nicht nach dem App-Branch
    const sym = await git("symbolic-ref", "--short", "-q", "HEAD");
    const cur = sym.code === 0 ? sym.out.trim() : "";
    const head = await judge(exec, git, dir, base, "HEAD", cur || branch, "@{u}");
    if (!head) return fail;
    if (!head.saved) return commits(head.own);
    // Branch gewechselt: der App-Branch kann noch eigene, ungepushte Commits tragen und würde sonst beim Aufräumen gelöscht
    if (branch && branch !== cur && (await git("show-ref", "--verify", "--quiet", "refs/heads/" + branch)).code === 0) {
      const ref = "refs/heads/" + branch;
      const rec = await judge(exec, git, dir, base, ref, branch, branch + "@{u}");
      if (!rec) return fail;
      if (!rec.saved) return commits(rec.own);
    }
    return { saved: true, ownCommits: head.own, reason: null };
  } catch { return fail; }
}

// Fertigen Worktree entfernen (ohne --force, git lehnt bei Änderungen ab). Den Branch nur, wenn wir ihn angelegt haben
// und er nichts Eigenes trägt; das wird direkt vor dem Löschen noch einmal am Branch selbst geprüft, denn HEAD im
// Worktree kann auf einem anderen Branch gestanden haben.
export async function removeWorktree(exec: Exec, mainDir: string, w: { dir: string; branch: string; created: boolean }, ownCommits: number): Promise<void> {
  let S: string[];
  try { S = await hardened(exec, mainDir); } catch (e: any) { throw new WorktreeError(409, String(e?.message || e)); }
  const r = await exec(["git", "-C", mainDir, ...S, "worktree", "remove", w.dir], { timeoutMs: 30_000, env: ENV });
  if (r.code !== 0) throw new WorktreeError(500, "Worktree ließ sich nicht entfernen: " + r.err.trim().split("\n").slice(-2).join(" ").slice(0, 300));
  if (!w.created || ownCommits !== 0) return;
  const base = await baseRef(exec, mainDir);
  if (base === "HEAD") return;
  const cnt = await exec(["git", "-C", mainDir, ...SAFE, "rev-list", "--count", base + "..refs/heads/" + w.branch], { timeoutMs: 30_000, env: ENV });
  if (cnt.code !== 0 || cnt.out.trim() !== "0") return;
  await exec(["git", "-C", mainDir, ...SAFE, "branch", "-D", "--", w.branch], { timeoutMs: 5000, env: ENV });
}

// Einen verwaisten App-Worktree bei git austragen (Ordner fehlt). Gezielt dieser eine: git worktree prune träfe auch
// fremde, etwa unter /tmp eines anderen Containers. Gibt einen Fehlertext zurück oder null.
export async function forgetWorktree(exec: Exec, mainDir: string, dir: string): Promise<string | null> {
  const r = await exec(["git", "-C", mainDir, ...(await treeSafe(exec, mainDir)), "worktree", "remove", "--force", dir], { timeoutMs: 30_000, env: ENV });
  if (r.code === 0 || /is not a working tree/.test(r.err)) return null; // nichts (mehr) zu tun
  return r.err.trim().slice(0, 300) || "git worktree remove: Code " + r.code;
}
