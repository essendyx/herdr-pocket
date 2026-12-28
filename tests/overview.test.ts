// Projekt-Übersicht (server/overview.ts): Repositories, Worktrees, verwaist, Aufräumen, PRs über gh
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync, realpathSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseWorktrees, orphanOf, listRepos, overview, cleanup, prsOf, parsePrList, ciOf, mapLimit, type CleanupDeps } from "../server/overview.ts";
import type { Exec } from "../server/git.ts";

const realExec: Exec = async (cmd, o = {}) => {
  if (cmd[0] === "gh") return { code: 1, out: "", err: "kein gh im Test" };
  const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}), GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};

async function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "herdr-ov-")));
  const origin = join(root, ".origin.git");
  const repo = join(root, "app");
  mkdirSync(repo);
  const g = (dir: string, ...a: string[]) => realExec(["git", "-C", dir, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
  await realExec(["git", "init", "-q", "--bare", "-b", "main", origin]);
  await g(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "eins\n"); await g(repo, "add", "."); await g(repo, "commit", "-q", "-m", "Start");
  await g(repo, "remote", "add", "origin", origin);
  await g(repo, "push", "-q", "-u", "origin", "main");
  await g(repo, "remote", "set-head", "origin", "main");
  mkdirSync(join(root, "ohne-git"));
  return { root, repo, g };
}

const deps = (root: string, o: Partial<CleanupDeps> = {}): CleanupDeps => ({
  exec: realExec, root: () => root, roots: () => [root], canon: p => p, agents: () => [], app: () => false,
  busy: () => [], removed: () => {}, ...o,
});

test("parseWorktrees: Hauptordner, Branch, detached, gesperrt, prunable", () => {
  const w = parseWorktrees("worktree /s/app\nHEAD aaa\nbranch refs/heads/main\n\nworktree /s/app-x\nHEAD bbb\ndetached\nlocked grund\n\nworktree /tmp/weg\nHEAD ccc\nbranch refs/heads/feat/y\nprunable gitdir file points to non-existent location\n");
  expect(w.map(x => [x.path, x.branch, x.locked, x.prunable])).toEqual([["/s/app", "main", false, false], ["/s/app-x", null, true, false], ["/tmp/weg", "feat/y", false, true]]);
});

test("orphanOf: nur sauber, gepusht oder gemergt, ohne Agent und im Projektordner", () => {
  const base = { dir: "/s/a-x", branch: "x", main: false, app: false, inRoot: true, missing: false, locked: false, dirty: 0, upstream: "origin/x", ahead: 0, behind: 0, pushed: true, merged: false, agents: [] as string[] };
  expect(orphanOf(base).orphan).toBe(true);
  expect(orphanOf({ ...base, pushed: false, merged: true }).orphan).toBe(true);
  expect(orphanOf({ ...base, pushed: false }).why).toBe("Nicht gepusht");
  expect(orphanOf({ ...base, dirty: 2 }).why).toBe("Geänderte Dateien");
  expect(orphanOf({ ...base, agents: ["w1:p1"] }).why).toBe("Agent läuft darin");
  expect(orphanOf({ ...base, inRoot: false }).orphan).toBe(false);
  expect(orphanOf({ ...base, main: true }).orphan).toBe(false);
  expect(orphanOf({ ...base, locked: true }).orphan).toBe(false);
  expect(orphanOf({ ...base, dirty: null }).orphan).toBe(false);
  expect(orphanOf({ ...base, missing: true, dirty: null }).orphan).toBe(true);
});

test("mapLimit: Reihenfolge bleibt, nie mehr als n zugleich", async () => {
  let now = 0, max = 0;
  const r = await mapLimit([5, 1, 3, 2, 4], 2, async x => { now++; max = Math.max(max, now); await Bun.sleep(x); now--; return x * 10; });
  expect(r).toEqual([50, 10, 30, 20, 40]);
  expect(max).toBe(2);
});

test("ciOf und parsePrList", () => {
  expect(ciOf([])).toBe("none");
  expect(ciOf(["ok", "skip"])).toBe("ok");
  expect(ciOf(["ok", "run"])).toBe("run");
  expect(ciOf(["run", "fail"])).toBe("fail");
  const p = parsePrList(JSON.stringify([{ number: 7, title: "T", url: "https://x/7", isDraft: true, headRefName: "feat", statusCheckRollup: [{ conclusion: "FAILURE" }] }, { title: "kaputt" }]));
  expect(p).toEqual([{ number: 7, title: "T", url: "https://x/7", draft: true, branch: "feat", ci: "fail" }]);
  // PR aus einem Fork: sein Branch kann heißen wie ein eigener und gehört nicht dazu
  expect(parsePrList(JSON.stringify([{ number: 8, headRefName: "main", isCrossRepository: true }]))[0]).toMatchObject({ branch: "main", fork: true });
});

test("overview: Repos, Worktrees mit sauber, gepusht, gemergt, Agent, verwaist; Worktree-Ordner nicht als eigenes Projekt", async () => {
  const { root, repo, g } = await setup();
  try {
    // gemergt (keine eigenen Commits), sauber: verwaist
    await g(repo, "worktree", "add", "-q", "-b", "feat/fertig", join(root, "app-feat-fertig"));
    // eigener Commit, nicht gepusht
    const wip = join(root, "app-wip");
    await g(repo, "worktree", "add", "-q", "-b", "wip", wip);
    writeFileSync(join(wip, "b.txt"), "x\n"); await g(wip, "add", "."); await g(wip, "commit", "-q", "-m", "WIP");
    // geändert
    const dirty = join(root, "app-dirty");
    await g(repo, "worktree", "add", "-q", "-b", "dirty", dirty);
    writeFileSync(join(dirty, "a.txt"), "anders\n");
    // Agent darin
    await g(repo, "worktree", "add", "-q", "-b", "belegt", join(root, "app-belegt"));
    // außerhalb des Projektordners
    const out = realpathSync(mkdtempSync(join(tmpdir(), "herdr-ov-aussen-")));
    await g(repo, "worktree", "add", "-q", "-b", "aussen", join(out, "wt"));
    expect(listRepos(root)).toEqual(["app"]);
    const r = await overview(deps(root, { agents: () => [{ id: "w1:p1", path: join(root, "app-belegt", "src") }, { id: "w1:p2", path: repo }] }));
    expect(r.projects.length).toBe(1);
    const p = r.projects[0];
    expect(p.name).toBe("app");
    expect(p.branch).toBe("main");
    expect(p.dirty).toBe(0);
    expect(p.upstream).toBe("origin/main");
    expect(p.last).toBeGreaterThan(0);
    expect(p.agents).toEqual(["w1:p2"]);
    const by = (b: string) => p.worktrees.find(w => w.branch === b)!;
    expect(p.worktrees[0].main).toBe(true);
    expect(by("feat/fertig")).toMatchObject({ dirty: 0, merged: true, orphan: true });
    expect(by("wip")).toMatchObject({ merged: false, pushed: false, orphan: false, why: "Nicht gepusht" });
    expect(by("dirty")).toMatchObject({ dirty: 1, orphan: false, why: "Geänderte Dateien" });
    expect(by("belegt")).toMatchObject({ agents: ["w1:p1"], orphan: false });
    expect(by("aussen")).toMatchObject({ inRoot: false, orphan: false });
    rmSync(out, { recursive: true, force: true });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("cleanup: entfernt nur Verwaistes, löscht gemergte Branches, schont Ungepushtes, Geändertes, Belegtes; fehlender Ordner wird ausgetragen", async () => {
  const { root, repo, g } = await setup();
  try {
    const fertig = join(root, "app-fertig"), wip = join(root, "app-wip"), dirty = join(root, "app-dirty"), belegt = join(root, "app-belegt"), weg = join(root, "app-weg");
    await g(repo, "worktree", "add", "-q", "-b", "fertig", fertig);
    await g(repo, "worktree", "add", "-q", "-b", "wip", wip);
    writeFileSync(join(wip, "b.txt"), "x\n"); await g(wip, "add", "."); await g(wip, "commit", "-q", "-m", "WIP");
    await g(repo, "worktree", "add", "-q", "-b", "dirty", dirty);
    writeFileSync(join(dirty, "neu.txt"), "x\n");
    await g(repo, "worktree", "add", "-q", "-b", "belegt", belegt);
    await g(repo, "worktree", "add", "-q", "-b", "weg", weg);
    rmSync(weg, { recursive: true, force: true });
    const removed: string[] = [];
    const d = deps(root, { busy: () => [join(belegt, "x")], removed: x => removed.push(x) });
    const items = [fertig, wip, dirty, belegt, weg, repo].map(dir => ({ project: "app", dir }));
    const res = await cleanup(d, [...items, { project: "../etc", dir: "/etc" }, { project: "app", dir: "/tmp/fremd" }]);
    const of = (dir: string) => res.find(x => x.dir === dir)!;
    expect(of(fertig)).toMatchObject({ ok: true, pruned: false });
    expect(existsSync(fertig)).toBe(false);
    expect((await g(repo, "show-ref", "--verify", "--quiet", "refs/heads/fertig")).code).not.toBe(0);
    expect(of(wip)).toMatchObject({ ok: false, error: "1 Commit nicht gepusht" });
    expect(existsSync(wip)).toBe(true);
    expect(of(dirty).ok).toBe(false);
    expect(existsSync(join(dirty, "neu.txt"))).toBe(true);
    expect(of(belegt)).toMatchObject({ ok: false, error: "Agent läuft darin" });
    expect(of(weg)).toMatchObject({ ok: true, pruned: true });
    expect(of(repo)).toMatchObject({ ok: false, error: "Der Hauptordner bleibt" });
    expect(res.find(x => x.dir === "/etc")).toMatchObject({ ok: false, error: "Projekt ungültig" });
    expect(res.find(x => x.dir === "/tmp/fremd")).toMatchObject({ ok: false, error: "Worktree nicht gefunden" });
    expect(removed.sort()).toEqual([fertig, weg].sort());
    // Gemergter Branch bleibt, wenn er der Hauptzweig ist; herdr nicht erreichbar: nichts tun
    const off = await cleanup(deps(root, { busy: () => null }), [{ project: "app", dir: wip }]);
    expect(off[0]).toMatchObject({ ok: false, error: "herdr nicht erreichbar" });
    const wl = await g(repo, "worktree", "list", "--porcelain");
    expect(wl.out).not.toContain("app-weg");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("cleanup: Worktree außerhalb des Projektordners bleibt", async () => {
  const { root, repo, g } = await setup();
  const out = realpathSync(mkdtempSync(join(tmpdir(), "herdr-ov-aussen-")));
  try {
    await g(repo, "worktree", "add", "-q", "-b", "aussen", join(out, "wt"));
    const res = await cleanup(deps(root), [{ project: "app", dir: join(out, "wt") }]);
    expect(res[0]).toMatchObject({ ok: false, error: "Ordner liegt nicht im Projektordner" });
    expect(existsSync(join(out, "wt"))).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); }
});

test("prsOf: ohne Remote keine Abfrage, Fehler von gh je Projekt, Cache eine Minute", async () => {
  const { root, repo } = await setup();
  const plain = join(root, "lokal"); mkdirSync(plain);
  await realExec(["git", "-C", plain, "init", "-q"]);
  try {
    expect(await prsOf(realExec, plain, true)).toEqual({ none: true });
    let n = 0;
    const ex: Exec = async (cmd, o) => {
      if (cmd[0] !== "gh") return realExec(cmd, o);
      n++;
      return n === 1 ? { code: 1, out: "", err: "HTTP 401\nnicht angemeldet" } : { code: 0, out: JSON.stringify([{ number: 3, title: "PR", url: "u", headRefName: "b", statusCheckRollup: [{ status: "IN_PROGRESS" }] }]), err: "" };
    };
    expect(await prsOf(ex, repo, true, 1000)).toEqual({ error: "nicht angemeldet" });
    expect(await prsOf(ex, repo, false, 30_000)).toEqual({ error: "nicht angemeldet" });
    expect(n).toBe(1);
    const r = await prsOf(ex, repo, false, 70_000);
    expect(r).toEqual({ prs: [{ number: 3, title: "PR", url: "u", draft: false, branch: "b", ci: "run" }] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
