// Neuer Agent in einem eigenen git worktree: Ordner neben dem Projekt im Projektordner (<projekt>-<branch>),
// damit er wie jedes Projekt in der Liste erscheint und parallel laufende Agents sich nicht in die Quere kommen.
import { existsSync, realpathSync, mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, copyFileSync, constants } from "fs";
import { tmpdir } from "os";
import { basename, dirname, join } from "path";
import { SAFE, type Exec } from "./git.ts";

export class WorktreeError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const ENV = { GIT_TERMINAL_PROMPT: "0" };

// Startpunkt für neue Branches und Vergleichsstand der Gesichert-Prüfung: der Hauptzweig von origin, nie der gerade
// ausgecheckte Feature-Branch. Ohne Remote main, dann master, zuletzt HEAD.
export async function baseRef(exec: Exec, root: string): Promise<string> {
  const git = (...a: string[]) => exec(["git", "-C", root, ...SAFE, ...a], { timeoutMs: 30_000, env: ENV });
  const hasOrigin = (await git("remote", "get-url", "origin")).code === 0;
  if (hasOrigin) {
    await git("fetch", "-q", "origin"); // Fehler (offline) egal, dann gilt der letzte bekannte Stand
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
  const r = await exec(["git", "-C", root, ...SAFE, ...args], { timeoutMs: 120_000, env: ENV });
  if (r.code !== 0) throw new WorktreeError(r.err.includes("already") ? 409 : 500, "Worktree ließ sich nicht anlegen: " + r.err.trim().split("\n").slice(-2).join(" ").slice(0, 300));
  return { name, dir, branch: b, created };
}

// Start des Agents gescheitert: den eben angelegten Worktree wieder entfernen, einen dafür neu angelegten Branch auch
export async function dropWorktree(exec: Exec, repoDir: string, w: { dir: string; branch: string; created: boolean }): Promise<void> {
  await exec(["git", "-C", repoDir, ...SAFE, "worktree", "remove", "--force", w.dir], { timeoutMs: 30_000, env: ENV });
  if (w.created) await exec(["git", "-C", repoDir, ...SAFE, "branch", "-D", "--", w.branch], { timeoutMs: 5000, env: ENV });
}

// Lokale, von git ignorierte Dateien (.env*, plus Muster aus .worktreeinclude) als Kopie in den neuen Worktree.
// Nur Ignoriertes (nie Getracktes), nur Kopien (kein Symlink), nie etwas Vorhandenes überschreiben.
export async function copyIncluded(exec: Exec, mainDir: string, wtDir: string): Promise<string[]> {
  const git = (...a: string[]) => exec(["git", "-C", mainDir, ...SAFE, ...a], { timeoutMs: 30_000, env: ENV });
  const tmp = mkdtempSync(join(tmpdir(), "herdr-wti-"));
  const done: string[] = [];
  try {
    let patterns = "/.env*\n";
    try { patterns += readFileSync(join(mainDir, ".worktreeinclude"), "utf8") + "\n"; } catch {}
    const pf = join(tmp, "muster");
    writeFileSync(pf, patterns);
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

// Ist im Worktree nichts verloren, wenn er verschwindet? Jeder Fehler heißt "nicht gesichert", nie löschen im Zweifel.
export async function checkSaved(exec: Exec, dir: string, branch: string): Promise<Saved> {
  const git = (...a: string[]) => exec(["git", "-C", dir, ...SAFE, ...a], { timeoutMs: 30_000, env: ENV });
  const no = (ownCommits: number, reason: string): Saved => ({ saved: false, ownCommits, reason });
  try {
    const st = await git("status", "--porcelain", "--untracked-files=all");
    if (st.code !== 0) return no(0, "Prüfung fehlgeschlagen");
    const n = st.out.split("\n").filter(Boolean).length;
    if (n > 0) return no(0, n === 1 ? "1 Datei geändert" : n + " Dateien geändert");
    await git("fetch", "--prune", "-q", "origin"); // Fehler egal, ein gelöschter Remote-Branch soll aber auffallen
    const base = await baseRef(exec, dir);
    // "HEAD" ist nur als Startpunkt für neue Branches gültig; als Vergleichsstand zählte HEAD..HEAD immer 0 und alles wäre "gesichert"
    if (base === "HEAD") return no(-1, "Prüfung fehlgeschlagen");
    const cnt = await git("rev-list", "--count", base + "..HEAD");
    const own = parseInt(cnt.out.trim(), 10);
    if (cnt.code !== 0 || !Number.isFinite(own)) return no(0, "Prüfung fehlgeschlagen");
    if (own === 0) return { saved: true, ownCommits: 0, reason: null };
    // Inhaltlich schon im Hauptzweig (z. B. Rebase oder Cherry-Pick)? Dann hat cherry kein "+"
    const ch = await git("cherry", base, "HEAD");
    if (ch.code === 0 && !ch.out.split("\n").some(l => l.startsWith("+"))) return { saved: true, ownCommits: own, reason: null };
    const up = await git("rev-list", "--count", "@{u}..HEAD");
    if (up.code === 0 && up.out.trim() === "0") return { saved: true, ownCommits: own, reason: null };
    // Squash-Merge: der Branch ist weg, aber ein gemergter PR hatte genau diesen Stand
    const head = (await git("rev-parse", "HEAD")).out.trim();
    const gh = await exec(["gh", "pr", "list", "--head", branch, "--state", "merged", "--json", "headRefOid", "--limit", "5"], { cwd: dir, timeoutMs: 30_000, env: ENV });
    if (gh.code === 0 && head) {
      try {
        const prs = JSON.parse(gh.out);
        if (Array.isArray(prs) && prs.some((p: any) => p && p.headRefOid === head)) return { saved: true, ownCommits: own, reason: null };
      } catch {}
    }
    return no(own, own === 1 ? "1 Commit nicht gepusht" : own + " Commits nicht gepusht");
  } catch { return no(0, "Prüfung fehlgeschlagen"); }
}

// Fertigen Worktree entfernen (ohne --force, git lehnt bei Änderungen ab). Den Branch nur, wenn wir ihn angelegt haben
// und er nichts Eigenes trägt.
export async function removeWorktree(exec: Exec, mainDir: string, w: { dir: string; branch: string; created: boolean }, ownCommits: number): Promise<void> {
  const r = await exec(["git", "-C", mainDir, ...SAFE, "worktree", "remove", w.dir], { timeoutMs: 30_000, env: ENV });
  if (r.code !== 0) throw new WorktreeError(500, "Worktree ließ sich nicht entfernen: " + r.err.trim().split("\n").slice(-2).join(" ").slice(0, 300));
  if (w.created && ownCommits === 0) await exec(["git", "-C", mainDir, ...SAFE, "branch", "-D", "--", w.branch], { timeoutMs: 5000, env: ENV });
}
