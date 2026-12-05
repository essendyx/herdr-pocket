// Sicherheit: git-Konfiguration fremder Repositories startet keine Programme, .git ist in Dateien und ZIP gesperrt,
// fremde PRs lassen sich nur mit ausdrücklicher Bestätigung testen.
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, existsSync, chmodSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { gitInfo, fileDiff, discard, hardened, fetchAllowed, gitEnv, SAFE, type Exec } from "../server/git.ts";
import { baseRef, removeWorktree, forgetWorktree } from "../server/worktree.ts";
import { readFile, rawFile, saveFile, listDir, rootOf, FileError } from "../server/files.ts";
import { collectZip } from "../server/zip.ts";
import { switchPr, prTrust, FOREIGN_PR } from "../server/prtest.ts";

const realExec: Exec = async (cmd, o = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}), GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};

// Repository mit einem Skript, das beim Aufruf eine Markerdatei anlegt
async function evilRepo() {
  const d = mkdtempSync(join(tmpdir(), "herdr-sich-"));
  const repo = join(d, "repo");
  mkdirSync(repo);
  const mark = join(d, "AUSGEFUEHRT");
  const evil = join(d, "evil.sh");
  writeFileSync(evil, "#!/bin/sh\ntouch '" + mark + "'\ncat\n");
  chmodSync(evil, 0o755);
  const g = (...a: string[]) => realExec(["git", "-C", repo, "-c", "user.name=T", "-c", "user.email=t@x", ...a]);
  await g("init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "eins\n");
  await g("add", "a.txt"); await g("commit", "-q", "-m", "Start");
  return { d, repo, mark, evil, g };
}

test("git: lokaler Filter (clean/smudge/process) läuft weder bei status, diff noch beim Verwerfen", async () => {
  const x = await evilRepo();
  try {
    await x.g("config", "filter.x.clean", x.evil + " clean");
    await x.g("config", "filter.x.smudge", x.evil + " smudge");
    await x.g("config", "filter.x.process", x.evil + " process");
    await x.g("config", "filter.x.required", "true");
    writeFileSync(join(x.repo, ".git", "info", "attributes"), "*.txt filter=x\n");
    writeFileSync(join(x.repo, "a.txt"), "zwei\n");
    const info = await gitInfo(realExec, x.repo, false);
    expect(info.repo).toBe(true);
    const diff = await fileDiff(realExec, x.repo, "a.txt");
    expect(diff.lines).toContain("+zwei");
    await discard(realExec, x.repo, "a.txt");
    expect(existsSync(x.mark)).toBe(false);
    // Gegenprobe: ohne die Neutralisierung liefe der Filter
    await realExec(["git", "-C", x.repo, ...SAFE, "diff", "HEAD"]);
    writeFileSync(join(x.repo, "a.txt"), "drei\n");
    await realExec(["git", "-C", x.repo, ...SAFE, "diff", "HEAD"]);
    expect(existsSync(x.mark)).toBe(true);
  } finally { rmSync(x.d, { recursive: true, force: true }); }
});

test("git: Filter auch über include.path erkannt, git-lfs bleibt erlaubt", async () => {
  const x = await evilRepo();
  try {
    writeFileSync(join(x.d, "inc"), "[filter \"y\"]\n\tclean = " + x.evil + "\n");
    await x.g("config", "include.path", join(x.d, "inc"));
    await x.g("config", "filter.lfs.clean", "git-lfs clean -- %f");
    await x.g("config", "filter.lfs.smudge", "git-lfs smudge -- %f");
    await x.g("config", "filter.lfs.process", "git-lfs filter-process");
    const args = await hardened(realExec, x.repo);
    expect(args).toContain("filter.y.clean=");
    expect(args).toContain("filter.y.required=false");
    expect(args.some(a => a.startsWith("filter.lfs."))).toBe(false);
    // Treibername mit "=" lässt sich mit -c nicht setzen: abbrechen statt laufen lassen
    await x.g("config", "filter.a=b.clean", x.evil);
    await expect(hardened(realExec, x.repo)).rejects.toThrow("Filter");
  } finally { rmSync(x.d, { recursive: true, force: true }); }
});

test("git log: Signaturprüfung startet gpg.program aus .git/config nicht", async () => {
  const x = await evilRepo();
  try {
    const tree = (await x.g("rev-parse", "HEAD^{tree}")).out.trim();
    const body = "tree " + tree + "\nauthor T <t@x> 1700000000 +0000\ncommitter T <t@x> 1700000000 +0000\n" +
      "gpgsig -----BEGIN PGP SIGNATURE-----\n \n iQEz\n -----END PGP SIGNATURE-----\n\nsigniert\n";
    const p = Bun.spawn(["git", "-C", x.repo, "hash-object", "-t", "commit", "-w", "--stdin"], { stdin: new Blob([body]), stdout: "pipe" });
    const sha = (await new Response(p.stdout).text()).trim();
    await x.g("update-ref", "HEAD", sha);
    await x.g("config", "log.showSignature", "true");
    await x.g("config", "gpg.program", x.evil);
    const info = await gitInfo(realExec, x.repo, false);
    expect(info.repo && info.commits[0].subject).toBe("signiert");
    expect(existsSync(x.mark)).toBe(false);
    // Gegenprobe: ohne SAFE liefe gpg.program
    await x.g("log", "-1");
    expect(existsSync(x.mark)).toBe(true);
  } finally { rmSync(x.d, { recursive: true, force: true }); }
});

test("fetch: nur https, ssh, git@ und lokale Repos, ohne eigene Verbindungsprogramme des Repositories", async () => {
  const x = await evilRepo();
  try {
    const url = async (u: string) => { await x.g("remote", "remove", "origin"); await x.g("remote", "add", "origin", u); return fetchAllowed(realExec, x.repo); };
    await x.g("remote", "add", "origin", "https://example.com/a/b.git");
    expect(await fetchAllowed(realExec, x.repo)).toBe(true);
    expect(await url("git@github.com:a/b.git")).toBe(true);
    expect(await url("ssh://git@example.com/a/b.git")).toBe(true);
    expect(await url(join(x.d, "origin.git"))).toBe(true);
    expect(await url("ext::sh -c touch% " + x.mark)).toBe(false);
    expect(await url("http://example.com/a.git")).toBe(false);
    expect(await url("foo::bar")).toBe(false);
    // insteadOf schreibt eine harmlose URL auf ext:: um: get-url zeigt das Ergebnis
    expect(await url("https://example.com/a/b.git")).toBe(true);
    await x.g("config", "url.ext::sh -c touch% /tmp/x.insteadOf", "https://example.com/");
    expect(await fetchAllowed(realExec, x.repo)).toBe(false);
    await x.g("config", "--remove-section", "url.ext::sh -c touch% /tmp/x");
    expect(await fetchAllowed(realExec, x.repo)).toBe(true);
    for (const [k, v] of [["core.sshCommand", x.evil], ["credential.helper", "!" + x.evil], ["remote.origin.vcs", "evil"], ["remote.origin.uploadpack", x.evil], ["core.askPass", x.evil]]) {
      await x.g("config", k, v);
      expect(await fetchAllowed(realExec, x.repo)).toBe(false);
      await x.g("config", "--unset", k);
    }
    expect(await fetchAllowed(realExec, x.repo)).toBe(true);
    expect(existsSync(x.mark)).toBe(false);
  } finally { rmSync(x.d, { recursive: true, force: true }); }
});

test("baseRef: präpariertes origin (ext::) startet nichts, Ergebnis ist der lokale Stand", async () => {
  const x = await evilRepo();
  try {
    await x.g("remote", "add", "origin", "ext::sh -c touch% " + x.mark);
    expect(await baseRef(realExec, x.repo)).toBe("main");
    expect(existsSync(x.mark)).toBe(false);
  } finally { rmSync(x.d, { recursive: true, force: true }); }
});

// ---------- Dateien: .git gesperrt ----------

function projekt() {
  const d = mkdtempSync(join(tmpdir(), "herdr-gitsperre-"));
  const root = rootOf(d);
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, ".git", "config"), "[remote \"origin\"]\n\turl = https://token@example.com/x.git\n");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "a.txt"), "a\n");
  symlinkSync(join(root, ".git"), join(root, "gitlink"));
  symlinkSync(join(root, ".git", "config"), join(root, "src", "cfg"));
  return root;
}
const status = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof FileError) return e.status; throw e; } return 200; };

test(".git: Lesen, Roh, Speichern, Auflisten, auch über Links und in anderer Schreibweise gesperrt", () => {
  const root = projekt();
  try {
    for (const p of [".git/config", ".GIT/config", ".Git", "gitlink/config", "src/cfg", "src/../.git/config"]) {
      expect(status(() => readFile(root, p))).toBe(p.includes("..") ? 400 : 403);
      expect(status(() => rawFile(root, p))).toBe(p.includes("..") ? 400 : 403);
    }
    expect(status(() => saveFile(root, "gitlink/config", { text: "x", force: true }))).toBe(403);
    expect(status(() => saveFile(root, "gitlink/hooks/pre-commit", { text: "x", create: true }))).toBe(403);
    expect(status(() => saveFile(root, "src/cfg", { text: "x", force: true }))).toBe(403);
    expect(status(() => saveFile(root, ".GIT/neu", { text: "x", create: true }))).toBe(403);
    expect(status(() => listDir(root, "gitlink"))).toBe(403);
    // Links auf .git erscheinen in der Liste nicht, normale Dateien schon
    expect(listDir(root, "").entries.map(e => e.name)).toEqual(["src"]);
    expect(listDir(root, "src").entries.map(e => e.name)).toEqual(["a.txt"]);
    expect(readFile(root, "src/a.txt").text).toBe("a\n");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test(".git als Datei (Worktree) ist ebenfalls gesperrt", () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-gitdatei-"));
  const root = rootOf(d);
  try {
    writeFileSync(join(root, ".git"), "gitdir: /irgendwo/.git/worktrees/x\n");
    expect(status(() => readFile(root, ".git"))).toBe(403);
    expect(status(() => rawFile(root, ".git"))).toBe(403);
    expect(status(() => saveFile(root, ".git", { text: "x", force: true }))).toBe(403);
    expect(listDir(root, "").entries.length).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("ZIP: weder .git noch ein Link darauf landet im Archiv", () => {
  const root = projekt();
  try {
    expect(status(() => collectZip(root, ["gitlink"]))).toBe(403);
    expect(status(() => collectZip(root, [".GIT/config"]))).toBe(403);
    expect(status(() => collectZip(root, ["src/cfg"]))).toBe(403);
    // Ganzer Ordner src: der Link darin auf .git/config wird übersprungen
    const z = collectZip(root, ["src"]);
    expect(z.items.map(i => i.name)).toEqual(["src/", "src/a.txt"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---------- PR testen: fremde PRs nur mit Bestätigung ----------

const ghExec = (answers: Record<string, { code?: number; out: string }>): Exec => async cmd => {
  const key = cmd.slice(1).join(" ");
  const hit = Object.keys(answers).find(k => key.startsWith(k));
  return hit ? { code: answers[hit].code ?? 0, out: answers[hit].out, err: "" } : { code: 1, out: "", err: "unerwartet: " + key };
};

test("prTrust: Autor ohne Schreibrecht oder Fork ist fremd, Fehler zählen als fremd", async () => {
  const view = (login: string, cross: boolean) => ({ "pr view 5 --repo o/r": { out: JSON.stringify({ author: { login }, isCrossRepository: cross }) } });
  const perm = (p: string) => ({ "api repos/o/r/collaborators/": { out: p + "\n" } });
  expect(await prTrust(ghExec({ ...view("chef", false), ...perm("admin") }), "o/r", 5)).toEqual({ author: "chef", foreign: false, fork: false });
  expect(await prTrust(ghExec({ ...view("gast", false), ...perm("read") }), "o/r", 5)).toMatchObject({ foreign: true, fork: false });
  expect(await prTrust(ghExec({ ...view("chef", true), ...perm("write") }), "o/r", 5)).toMatchObject({ foreign: false, fork: true });
  expect(await prTrust(ghExec({ ...view("../x", false), ...perm("admin") }), "o/r", 5)).toMatchObject({ foreign: true });
  expect(await prTrust(ghExec({}), "o/r", 5)).toEqual({ author: "", foreign: true, fork: true });
});

test("switchPr: fremder PR oder Fork ohne Bestätigung abgelehnt, bevor sich etwas ändert", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-fremd-"));
  const calls: string[][] = [];
  const exec: Exec = async cmd => { calls.push(cmd); return { code: 1, out: "", err: "kein git hier" }; };
  const base = { root: join(d, "app"), stateDir: join(d, "state"), repo: "o/r", bun: "true", unit: "x.service", number: 5, expectSha: "a".repeat(40) };
  try {
    for (const trust of [{ author: "gast", foreign: true, fork: false }, { author: "chef", foreign: false, fork: true }]) {
      const e = await switchPr(exec, { ...base, trust: async () => trust }).catch(x => x);
      expect(e.status).toBe(403);
      expect(e.message).toBe(FOREIGN_PR);
      // Bestätigung für eine andere Nummer zählt nicht
      expect((await switchPr(exec, { ...base, trust: async () => trust, confirmForeign: 6 }).catch(x => x)).message).toBe(FOREIGN_PR);
    }
    expect(calls.length).toBe(0);
    // Mit Bestätigung genau dieser Nummer geht es weiter (hier scheitert dann git im leeren Ordner)
    const e = await switchPr(exec, { ...base, trust: async () => ({ author: "gast", foreign: true, fork: true }), confirmForeign: 5 }).catch(x => x);
    expect(e.message).not.toBe(FOREIGN_PR);
    expect(calls.length).toBeGreaterThan(0);
    // Ohne trust fragt switchPr selbst bei GitHub; scheitert das, gilt der PR als fremd
    calls.length = 0;
    expect((await switchPr(exec, base).catch(x => x)).message).toBe(FOREIGN_PR);
    expect(calls[0].slice(0, 3)).toEqual(["gh", "pr", "view"]);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("main.ts: Bestätigung für fremde PRs wird beim Wechsel und beim Update im PR-Test durchgereicht", async () => {
  const src = await Bun.file(join(import.meta.dir, "../server/main.ts")).text();
  expect(src).toContain("async function prSwitch(number: number, sha: string, confirmForeign?: number)");
  expect(src).toMatch(/switchPr\(exec, \{[^}]*confirmForeign \}\)/);
  // Wechsel und Update im PR-Test lesen die Bestätigung aus der Anfrage
  expect(src).toContain('prSwitch(Number(b?.number), String(b?.sha || ""), Number(b?.confirmForeign) || undefined)');
  expect(src).toContain("prSwitch(st.marker.number, u.latest, Number(b?.confirmForeign) || undefined)");
  // Ablehnung nennt die PR-Nummer, damit die Oberfläche nachfragen kann
  expect(src).toContain("json({ error: e.message, foreignPr: number }, 403)");
});

test("gitEnv: -c-Optionen als GIT_CONFIG_COUNT/KEY/VALUE, --literal-pathspecs als Umgebungsvariable", () => {
  expect(gitEnv(["--literal-pathspecs", "-c", "core.hooksPath=/dev/null", "-c", "filter.x.clean=", "-c", "kaputt"])).toEqual({
    GIT_LITERAL_PATHSPECS: "1", GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/dev/null",
    GIT_CONFIG_KEY_1: "filter.x.clean", GIT_CONFIG_VALUE_1: "",
  });
  const e = gitEnv(SAFE);
  expect(Number(e.GIT_CONFIG_COUNT)).toBe(SAFE.filter(x => x === "-c").length);
});

test("gh pr view in gitInfo bekommt die Härtung über die Umgebung, git darunter startet keinen Filter", async () => {
  const x = await evilRepo();
  try {
    await x.g("config", "filter.x.clean", x.evil + " clean");
    await x.g("config", "filter.x.process", x.evil + " process");
    writeFileSync(join(x.repo, ".git", "info", "attributes"), "*.txt filter=x\n");
    writeFileSync(join(x.repo, "a.txt"), "zwei\n");
    let ghEnv: Record<string, string> = {};
    // gh ruft git im Repository auf: hier nachgestellt mit git status in derselben Umgebung
    const exec: Exec = async (cmd, o = {}) => {
      if (cmd[0] !== "gh") return realExec(cmd, o);
      ghEnv = o.env || {};
      await realExec(["git", "status", "--porcelain"], { cwd: o.cwd, env: o.env });
      return { code: 1, out: "", err: "kein PR" };
    };
    const info = await gitInfo(exec, x.repo, true, Date.now() + Math.random() * 1e9);
    expect(info.repo).toBe(true);
    expect(ghEnv.GIT_CONFIG_COUNT).toBeDefined();
    const keys = Object.keys(ghEnv).filter(k => k.startsWith("GIT_CONFIG_KEY_")).map(k => ghEnv[k]);
    expect(keys).toContain("core.hooksPath");
    expect(keys).toContain("filter.x.clean");
    expect(existsSync(x.mark)).toBe(false);
    // Gegenprobe: ohne diese Umgebung liefe der Filter
    await realExec(["git", "status", "--porcelain"], { cwd: x.repo });
    expect(existsSync(x.mark)).toBe(true);
  } finally { rmSync(x.d, { recursive: true, force: true }); }
});

test("Worktree entfernen: git worktree remove startet den Filter des Repositories nicht", async () => {
  const x = await evilRepo();
  try {
    for (const [name, rm] of [
      ["w1", (dir: string) => removeWorktree(realExec, x.repo, { dir, branch: "b-w1", created: false }, 1)],
      ["w2", (dir: string) => forgetWorktree(realExec, x.repo, dir)],
    ] as const) {
      const dir = join(x.d, name);
      await x.g("worktree", "add", "-q", "-b", "b-" + name, dir);
      await x.g("config", "filter.x.clean", x.evil + " clean");
      writeFileSync(join(x.repo, ".git", "info", "attributes"), "*.txt filter=x\n");
      // gleicher Inhalt, neue Zeit: git muss den Inhalt über den Filter vergleichen
      await Bun.sleep(1100);
      writeFileSync(join(dir, "a.txt"), "eins\n");
      await rm(dir);
      expect(existsSync(dir)).toBe(false);
      expect(existsSync(x.mark)).toBe(false);
      await x.g("config", "--unset", "filter.x.clean");
      rmSync(join(x.repo, ".git", "info", "attributes"));
    }
  } finally { rmSync(x.d, { recursive: true, force: true }); }
});

test("main.ts: Entfernen eines App-Worktrees mit hardened()", async () => {
  const src = await Bun.file(join(import.meta.dir, "../server/main.ts")).text();
  expect(src).toContain('...(await hardened(exec, dir))');
  expect(src).toContain('wtGitTree(e.main, "worktree", "remove", "--force", e.dir)');
});
