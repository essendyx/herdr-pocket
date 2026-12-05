import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { addWorktree, dropWorktree, baseRef, copyIncluded, checkSaved, removeWorktree, forgetWorktree, WorktreeError } from "../server/worktree.ts";
import type { Exec } from "../server/git.ts";

const realExec: Exec = async (cmd, o = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}), GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "herdr-wt-"));
  const repo = join(root, "app");
  mkdirSync(repo);
  const g = (...a: string[]) => realExec(["git", "-C", repo, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
  await g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "eins\n"); await g("add", "."); await g("commit", "-q", "-m", "Start");
  return { root, repo, g };
}

test("addWorktree: neuer Branch als Geschwisterordner im Projektordner", async () => {
  const { root, repo, g } = await setup();
  try {
    const r = await addWorktree(realExec, repo, root, "feat/login");
    expect(r).toEqual({ name: "app-feat-login", dir: join(root, "app-feat-login"), branch: "feat/login", created: true });
    expect(existsSync(join(root, "app-feat-login", "a.txt"))).toBe(true);
    const b = await realExec(["git", "-C", r.dir, "branch", "--show-current"]);
    expect(b.out.trim()).toBe("feat/login");
    // vorhandener Branch wird ausgecheckt statt neu angelegt
    await g("branch", "alt");
    const r2 = await addWorktree(realExec, repo, root, "alt");
    expect(r2.created).toBe(false);
    // Ordner gibt es schon
    await expect(addWorktree(realExec, repo, root, "feat/login")).rejects.toBeInstanceOf(WorktreeError);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("addWorktree: ungültige Branch-Namen und Nicht-Repositories werden abgelehnt", async () => {
  const { root, repo } = await setup();
  try {
    for (const bad of ["", "-x", "--upload-pack=touch", "a..b", "a b", "../raus", "x.lock", "a~1"])
      await expect(addWorktree(realExec, repo, root, bad)).rejects.toThrow("Branch");
    const plain = join(root, "kein-repo"); mkdirSync(plain);
    await expect(addWorktree(realExec, plain, root, "feat")).rejects.toThrow("Git-Repository");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("addWorktree: Hooks des Repositories laufen nicht", async () => {
  const { root, repo } = await setup();
  try {
    const mark = join(root, "HOOK");
    writeFileSync(join(repo, ".git", "hooks", "post-checkout"), "#!/bin/sh\ntouch '" + mark + "'\n", { mode: 0o755 });
    await addWorktree(realExec, repo, root, "sicher");
    expect(existsSync(mark)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("addWorktree: Branch nur auf origin wird mit Tracking ausgecheckt, nicht neu von HEAD", async () => {
  const { root, repo, g } = await setup();
  try {
    await g("checkout", "-q", "-b", "pr-7"); writeFileSync(join(repo, "pr.txt"), "pr\n"); await g("add", "."); await g("commit", "-q", "-m", "PR"); await g("checkout", "-q", "main");
    const clone = join(root, "klon");
    await realExec(["git", "clone", "-q", repo, clone]);
    const r = await addWorktree(realExec, clone, root, "pr-7");
    expect(r.created).toBe(false);
    expect(existsSync(join(r.dir, "pr.txt"))).toBe(true);
    const up = await realExec(["git", "-C", r.dir, "rev-parse", "--abbrev-ref", "@{u}"]);
    expect(up.out.trim()).toBe("origin/pr-7");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("dropWorktree: frisch angelegten Worktree samt neuem Branch wieder entfernen, danach geht derselbe Name erneut", async () => {
  const { root, repo, g } = await setup();
  try {
    const r = await addWorktree(realExec, repo, root, "feat/x");
    await dropWorktree(realExec, repo, r);
    expect(existsSync(r.dir)).toBe(false);
    expect((await g("show-ref", "--verify", "--quiet", "refs/heads/feat/x")).code).not.toBe(0);
    await g("branch", "bleibt");
    const r2 = await addWorktree(realExec, repo, root, "bleibt");
    await dropWorktree(realExec, repo, r2);
    expect((await g("show-ref", "--verify", "--quiet", "refs/heads/bleibt")).code).toBe(0);
    expect((await addWorktree(realExec, repo, root, "feat/x")).created).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Repo mit bare origin, main gepusht, origin/HEAD gesetzt
async function withOrigin() {
  const s = await setup();
  const origin = join(s.root, "origin.git");
  await realExec(["git", "init", "-q", "--bare", "-b", "main", origin]);
  await s.g("remote", "add", "origin", origin);
  await s.g("push", "-q", "-u", "origin", "main");
  await s.g("remote", "set-head", "origin", "main");
  return { ...s, origin };
}
const gitIn = (dir: string, ...a: string[]) => realExec(["git", "-C", dir, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
const sha = async (dir: string, ref = "HEAD") => (await gitIn(dir, "rev-parse", ref)).out.trim();
// gh antwortet der Test, alles andere geht an git
const ghExec = (answer: string | null): Exec => async (cmd, o) => {
  if (cmd[0] === "gh") return answer === null ? { code: 127, out: "", err: "gh: not found" } : { code: 0, out: answer, err: "" };
  return realExec(cmd, o);
};

test("addWorktree: neuer Branch startet von origin/main, nicht vom ausgecheckten Feature-Branch", async () => {
  const { root, repo, g } = await withOrigin();
  try {
    await g("checkout", "-q", "-b", "feat/a"); writeFileSync(join(repo, "f.txt"), "f\n"); await g("add", "."); await g("commit", "-q", "-m", "Feat");
    const feat = await sha(repo);
    const r = await addWorktree(realExec, repo, root, "agent/x");
    expect(await sha(r.dir)).toBe(await sha(repo, "origin/main"));
    expect((await gitIn(r.dir, "merge-base", "--is-ancestor", feat, "HEAD")).code).not.toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("addWorktree: holt vorher den neuesten Stand", async () => {
  const { root, repo, origin } = await withOrigin();
  try {
    const klon = join(root, "klon2");
    await realExec(["git", "clone", "-q", origin, klon]);
    writeFileSync(join(klon, "neu.txt"), "neu\n"); await gitIn(klon, "add", "."); await gitIn(klon, "commit", "-q", "-m", "Neu"); await gitIn(klon, "push", "-q", "origin", "main");
    const r = await addWorktree(realExec, repo, root, "agent/y");
    expect(existsSync(join(r.dir, "neu.txt"))).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("baseRef ohne Remote", async () => {
  const { root, repo, g } = await setup();
  try {
    await g("checkout", "-q", "-b", "feat/a");
    expect(await baseRef(realExec, repo)).toBe("main");
  } finally { rmSync(root, { recursive: true, force: true }); }
  const m = mkdtempSync(join(tmpdir(), "herdr-wt-"));
  try {
    const rp = join(m, "app"); mkdirSync(rp);
    const h = (...a: string[]) => gitIn(rp, ...a);
    await h("init", "-q", "-b", "master"); writeFileSync(join(rp, "a"), "a"); await h("add", "."); await h("commit", "-q", "-m", "x");
    expect(await baseRef(realExec, rp)).toBe("master");
  } finally { rmSync(m, { recursive: true, force: true }); }
});

async function copySetup() {
  const s = await setup();
  writeFileSync(join(s.repo, ".gitignore"), ".env*\nsecrets/\nnode_modules/\n");
  await s.g("add", "."); await s.g("commit", "-q", "-m", "ignore");
  for (const f of [".env", ".env.local", "secrets/key.txt", "node_modules/x/i.js", "sub/.env"]) {
    mkdirSync(join(s.repo, f, ".."), { recursive: true }); writeFileSync(join(s.repo, f), "geheim\n");
  }
  writeFileSync(join(s.repo, ".worktreeinclude"), "secrets/\n");
  const wt = await addWorktree(realExec, s.repo, s.root, "agent/c");
  return { ...s, wt };
}

test("copyIncluded kopiert .env und Muster aus .worktreeinclude, aber nichts Getracktes", async () => {
  const { root, repo, wt } = await copySetup();
  try {
    const got = await copyIncluded(realExec, repo, wt.dir);
    expect([...got].sort()).toEqual([".env", ".env.local", "secrets/key.txt"]);
    expect(existsSync(join(wt.dir, "secrets/key.txt"))).toBe(true);
    expect(existsSync(join(wt.dir, "node_modules"))).toBe(false);
    expect(existsSync(join(wt.dir, "sub/.env"))).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("copyIncluded überschreibt nichts", async () => {
  const { root, repo, wt } = await copySetup();
  try {
    writeFileSync(join(wt.dir, ".env"), "alt");
    const got = await copyIncluded(realExec, repo, wt.dir);
    expect(got).not.toContain(".env");
    expect(readFileSync(join(wt.dir, ".env"), "utf8")).toBe("alt");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

async function savedSetup() {
  const s = await withOrigin();
  writeFileSync(join(s.repo, ".gitignore"), ".env*\nnode_modules/\ndist/\n__pycache__/\n*.pyc\ndocs/superpowers/\nsecrets/\n*.log\n");
  await s.g("add", "."); await s.g("commit", "-q", "-m", "ignore"); await s.g("push", "-q", "origin", "main");
  const wt = await addWorktree(realExec, s.repo, s.root, "agent/s");
  return { ...s, wt };
}
const commitIn = async (dir: string, n = 1) => { for (let i = 0; i < n; i++) { writeFileSync(join(dir, "c" + i + ".txt"), "c" + Math.random()); await gitIn(dir, "add", "."); await gitIn(dir, "commit", "-q", "-m", "C" + i); } };

test("checkSaved: geänderte Datei", async () => {
  const { root, wt } = await savedSetup();
  try {
    writeFileSync(join(wt.dir, "n1.txt"), "1");
    const a = await checkSaved(ghExec("[]"), wt.dir, wt.branch);
    expect(a.saved).toBe(false); expect(a.reason).toBe("1 Datei geändert");
    writeFileSync(join(wt.dir, "n2.txt"), "2"); writeFileSync(join(wt.dir, "n3.txt"), "3");
    expect((await checkSaved(ghExec("[]"), wt.dir, wt.branch)).reason).toBe("3 Dateien geändert");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const put = (dir: string, ...files: string[]) => { for (const f of files) { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), "x"); } };

test("checkSaved: nur kopierte .env und Abhängigkeits- und Build-Ordner sind gesichert", async () => {
  const { root, wt, repo } = await savedSetup();
  try {
    writeFileSync(join(repo, ".worktreeinclude"), "secrets/\n");
    put(wt.dir, ".env", "node_modules/i.js", "web/node_modules/x/i.js", "dist/app.js", "pkg/__pycache__/m.cpython-312.pyc", "pkg/m.pyc", "secrets/key.txt");
    expect(await checkSaved(ghExec("[]"), wt.dir, wt.branch)).toEqual({ saved: true, ownCommits: 0, reason: null });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: ignorierte Datei des Agents (z. B. eine Spec unter docs/superpowers/) ist nicht gesichert", async () => {
  const { root, wt } = await savedSetup();
  try {
    put(wt.dir, ".env", "node_modules/i.js", "docs/superpowers/specs/x.md");
    expect(await checkSaved(ghExec("[]"), wt.dir, wt.branch)).toEqual({ saved: false, ownCommits: 0, reason: "1 ignorierte Datei nicht gesichert" });
    // secrets/ steht hier nicht in .worktreeinclude, zählt also; dazu eine ignorierte Datei direkt im Ordner
    put(wt.dir, "secrets/key.txt", "lauf.log");
    expect((await checkSaved(ghExec("[]"), wt.dir, wt.branch)).reason).toBe("3 ignorierte Dateien nicht gesichert");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: Commit gepusht", async () => {
  const { root, wt } = await savedSetup();
  try {
    await commitIn(wt.dir); await gitIn(wt.dir, "push", "-q", "-u", "origin", wt.branch);
    const r = await checkSaved(ghExec("[]"), wt.dir, wt.branch);
    expect(r.saved).toBe(true); expect(r.ownCommits).toBe(1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: Commit nicht gepusht, gh ohne Treffer", async () => {
  const { root, wt } = await savedSetup();
  try {
    await commitIn(wt.dir);
    expect(await checkSaved(ghExec("[]"), wt.dir, wt.branch)).toEqual({ saved: false, ownCommits: 1, reason: "1 Commit nicht gepusht" });
    await commitIn(wt.dir);
    expect((await checkSaved(ghExec("[]"), wt.dir, wt.branch)).reason).toBe("2 Commits nicht gepusht");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: squash-gemergt", async () => {
  const { root, wt } = await savedSetup();
  try {
    await commitIn(wt.dir); await gitIn(wt.dir, "push", "-q", "-u", "origin", wt.branch);
    await gitIn(wt.dir, "push", "-q", "origin", "--delete", wt.branch);
    const head = await sha(wt.dir);
    const r = await checkSaved(ghExec(JSON.stringify([{ headRefOid: head }])), wt.dir, wt.branch);
    expect(r.saved).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: nach dem Merge weiter committet", async () => {
  const { root, wt } = await savedSetup();
  try {
    await commitIn(wt.dir); const alt = await sha(wt.dir); await commitIn(wt.dir);
    expect((await checkSaved(ghExec(JSON.stringify([{ headRefOid: alt }])), wt.dir, wt.branch)).saved).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: Agent wechselt den Branch, der App-Branch hat ungepushte Commits: nicht gesichert, Branch bleibt", async () => {
  const { root, repo, g, wt } = await savedSetup();
  try {
    await commitIn(wt.dir);
    await gitIn(wt.dir, "switch", "-q", "-c", "next", "origin/main");
    expect(await checkSaved(ghExec("[]"), wt.dir, wt.branch)).toEqual({ saved: false, ownCommits: 1, reason: "1 Commit nicht gepusht" });
    // Auch wenn removeWorktree mit 0 eigenen Commits gerufen wird: der Branch trägt Arbeit und bleibt
    await removeWorktree(realExec, repo, wt, 0);
    expect(existsSync(wt.dir)).toBe(false);
    expect((await g("show-ref", "--verify", "--quiet", "refs/heads/" + wt.branch)).code).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: Agent wechselt den Branch, der App-Branch ist gepusht: gesichert", async () => {
  const { root, wt } = await savedSetup();
  try {
    await commitIn(wt.dir, 2); await gitIn(wt.dir, "push", "-q", "-u", "origin", wt.branch);
    await gitIn(wt.dir, "switch", "-q", "-c", "next", "origin/main");
    expect((await checkSaved(ghExec("[]"), wt.dir, wt.branch)).saved).toBe(true);
    // Danach doch noch ein Commit auf dem App-Branch (z. B. über den Hauptordner): nicht mehr gesichert
    await gitIn(wt.dir, "switch", "-q", wt.branch); await commitIn(wt.dir); await gitIn(wt.dir, "switch", "-q", "next");
    expect((await checkSaved(ghExec("[]"), wt.dir, wt.branch)).reason).toBe("3 Commits nicht gepusht");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: squash-gemergter eigener Branch des Agents, gh fragt nach dem ausgecheckten Branch", async () => {
  const { root, wt } = await savedSetup();
  try {
    await gitIn(wt.dir, "switch", "-q", "-c", "fix-x");
    await commitIn(wt.dir); await gitIn(wt.dir, "push", "-q", "-u", "origin", "fix-x");
    await gitIn(wt.dir, "push", "-q", "origin", "--delete", "fix-x");
    const head = await sha(wt.dir);
    const asked: string[] = [];
    const ex: Exec = async (cmd, o) => {
      if (cmd[0] !== "gh") return realExec(cmd, o);
      const h = cmd[cmd.indexOf("--head") + 1]; asked.push(h);
      return { code: 0, out: h === "fix-x" ? JSON.stringify([{ headRefOid: head }]) : "[]", err: "" };
    };
    expect((await checkSaved(ex, wt.dir, wt.branch)).saved).toBe(true);
    expect(asked).toContain("fix-x");
    // Weiter committet: der gemergte Stand ist nicht mehr HEAD
    await commitIn(wt.dir);
    expect((await checkSaved(ex, wt.dir, wt.branch)).saved).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("removeWorktree: von der App angelegter Branch mit eigenen Commits bleibt trotz ownCommits 0", async () => {
  const { root, repo, g, wt } = await savedSetup();
  try {
    await commitIn(wt.dir);
    await removeWorktree(realExec, repo, wt, 0);
    expect((await g("show-ref", "--verify", "--quiet", "refs/heads/" + wt.branch)).code).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("forgetWorktree: vergisst nur den eigenen fehlenden Worktree, andere verwaiste bleiben", async () => {
  const { root, repo, g } = await setup();
  try {
    const a = await addWorktree(realExec, repo, root, "agent/a");
    const other = join(root, "fremd");
    await g("worktree", "add", "-q", "-b", "fremd", other);
    rmSync(a.dir, { recursive: true, force: true }); rmSync(other, { recursive: true, force: true });
    expect(await forgetWorktree(realExec, repo, a.dir)).toBeNull();
    const list = (await g("worktree", "list", "--porcelain")).out;
    expect(list).not.toContain(a.dir);
    expect(list).toContain(other);
    // Nichts mehr zu tun ist kein Fehler; der Branch ist wieder frei
    expect(await forgetWorktree(realExec, repo, a.dir)).toBeNull();
    expect((await addWorktree(realExec, repo, root, "agent/a")).created).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: gh fehlt", async () => {
  const { root, wt } = await savedSetup();
  try {
    await commitIn(wt.dir);
    const r = await checkSaved(ghExec(null), wt.dir, wt.branch);
    expect(r.saved).toBe(false); expect(r.reason).toBe("1 Commit nicht gepusht");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("removeWorktree: ohne eigene Commits und created löscht Ordner und Branch", async () => {
  const { root, repo, g, wt } = await savedSetup();
  try {
    await removeWorktree(realExec, repo, wt, 0);
    expect(existsSync(wt.dir)).toBe(false);
    expect((await g("show-ref", "--verify", "--quiet", "refs/heads/" + wt.branch)).code).not.toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("removeWorktree: mit gepushten Commits bleibt der Branch", async () => {
  const { root, repo, g, wt } = await savedSetup();
  try {
    await commitIn(wt.dir);
    await removeWorktree(realExec, repo, wt, 1);
    expect(existsSync(wt.dir)).toBe(false);
    expect((await g("show-ref", "--verify", "--quiet", "refs/heads/" + wt.branch)).code).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: ohne Remote und ohne main/master gilt nichts als gesichert", async () => {
  const { root, repo, g } = await setup();
  try {
    await g("branch", "-m", "trunk");
    const wt = await addWorktree(realExec, repo, root, "agent/t");
    await commitIn(wt.dir);
    const r = await checkSaved(ghExec("[]"), wt.dir, wt.branch);
    expect(r.saved).toBe(false); expect(r.reason).toBe("Prüfung fehlgeschlagen");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkSaved: Ungetracktes zählt auch bei status.showUntrackedFiles=no, Ignoriertes nicht", async () => {
  const { root, wt, repo } = await savedSetup();
  try {
    await gitIn(repo, "config", "status.showUntrackedFiles", "no");
    writeFileSync(join(wt.dir, ".env"), "x");
    expect((await checkSaved(ghExec("[]"), wt.dir, wt.branch)).saved).toBe(true);
    writeFileSync(join(wt.dir, "neu.txt"), "x");
    const r = await checkSaved(ghExec("[]"), wt.dir, wt.branch);
    expect(r.saved).toBe(false); expect(r.reason).toBe("1 Datei geändert");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("addWorktree: neuer Branch hat keinen Upstream", async () => {
  const { root, repo } = await withOrigin();
  try {
    const r = await addWorktree(realExec, repo, root, "agent/u");
    expect((await gitIn(r.dir, "rev-parse", "--abbrev-ref", "@{u}")).code).not.toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("removeWorktree: Worktree mit nur ignorierten Dateien lässt sich ohne --force entfernen", async () => {
  const { root, repo, wt } = await copySetup();
  try {
    await copyIncluded(realExec, repo, wt.dir);
    await removeWorktree(realExec, repo, wt, 0);
    expect(existsSync(wt.dir)).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
