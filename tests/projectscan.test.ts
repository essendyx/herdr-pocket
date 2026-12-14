// Ordnung in der Projektliste (server/projectscan.ts): Worktrees beim Hauptprojekt, Archiv, Zuordnung von __TEMP__-Chats
import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { scanProjects, mainRepoOf, branchOf, projectView, cleanNames, setName, cleanAssign, setAssign, validSession, TEMP_PROJECT } from "../server/projectscan.ts";

const git = (cwd: string, ...a: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...a], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
};
// ~/src mit Hauptrepo, zwei Worktrees direkt daneben, Sammelordner voller Worktrees, <projekt>-wt ohne Git, Submodul-Attrappe
function tree() {
  const root = mkdtempSync(join(tmpdir(), "herdr-scan-"));
  const app = join(root, "app");
  mkdirSync(app); git(app, "init", "-q"); writeFileSync(join(app, "a.txt"), "x"); git(app, "add", "."); git(app, "commit", "-qm", "init");
  git(app, "worktree", "add", "-q", "-b", "feat/live", join(root, "app-live"));
  git(app, "worktree", "add", "-q", "-b", "fav", join(root, "app-favoriten"));
  mkdirSync(join(root, "BB-wt"));
  git(app, "worktree", "add", "-q", "-b", "uc/emoji", join(root, "BB-wt", "emoji"));
  git(app, "worktree", "add", "-q", "-b", "uc/race", join(root, "BB-wt", "race"));
  const tool = join(root, "tool"); mkdirSync(tool); git(tool, "init", "-q");
  mkdirSync(join(root, "tool-wt", "pydist"), { recursive: true });
  mkdirSync(join(root, "Steuer 2025"));
  mkdirSync(join(root, TEMP_PROJECT));
  mkdirSync(join(root, ".versteckt"));
  return root;
}

test("Worktrees per .git-Datei, Sammelordner und <projekt>-wt landen beim Hauptprojekt, mit Branch", () => {
  const root = tree();
  const by = Object.fromEntries(scanProjects(root).map(e => [e.name, e]));
  expect(Object.keys(by).sort()).toEqual(["BB-wt", "Steuer 2025", "__TEMP__", "app", "app-favoriten", "app-live", "tool", "tool-wt"].sort());
  expect(by["app"]).toEqual({ name: "app", git: true });
  expect(by["app-live"]).toEqual({ name: "app-live", git: true, main: "app", branch: "feat/live", via: "worktree" });
  expect(by["app-favoriten"].main).toBe("app");
  expect(by["BB-wt"]).toEqual({ name: "BB-wt", git: false, main: "app", via: "container" });
  expect(by["tool-wt"]).toEqual({ name: "tool-wt", git: false, main: "tool", via: "name" });
  expect(by["Steuer 2025"].main).toBeUndefined();
  expect(mainRepoOf(join(root, "BB-wt", "race"))).toBe(join(root, "app"));
  expect(branchOf(join(root, "BB-wt", "race"))).toBe("uc/race");
  expect(mainRepoOf(join(root, "app"))).toBeNull();
});

test("Scan liest nur: die Projektordner bleiben unverändert", () => {
  const root = tree();
  const before = readdirSync(root).sort().join("|") + readFileSync(join(root, "app-live", ".git"), "utf8");
  scanProjects(root); scanProjects(root);
  expect(readdirSync(root).sort().join("|") + readFileSync(join(root, "app-live", ".git"), "utf8")).toBe(before);
});

test("relativer gitdir-Pfad, Submodul und fremdes Repository außerhalb gelten nicht als Worktree eines Projekts", () => {
  const root = tree();
  // Worktree mit relativen Pfaden (git worktree --relative-paths): gitdir ../app/.git/worktrees/rel
  mkdirSync(join(root, "app", ".git", "worktrees", "rel"), { recursive: true });
  writeFileSync(join(root, "app", ".git", "worktrees", "rel", "commondir"), "../..\n");
  writeFileSync(join(root, "app", ".git", "worktrees", "rel", "HEAD"), "ref: refs/heads/rel\n");
  mkdirSync(join(root, "app-rel")); writeFileSync(join(root, "app-rel", ".git"), "gitdir: ../app/.git/worktrees/rel\n");
  // Submodul: .git-Datei, Git-Ordner unter .git/modules, kein commondir
  mkdirSync(join(root, "app", ".git", "modules", "sub"), { recursive: true });
  mkdirSync(join(root, "sub")); writeFileSync(join(root, "sub", ".git"), "gitdir: " + join(root, "app", ".git", "modules", "sub") + "\n");
  // Worktree eines Repositories außerhalb des Projektordners
  const other = mkdtempSync(join(tmpdir(), "herdr-other-"));
  git(other, "init", "-q"); writeFileSync(join(other, "b"), "y"); git(other, "add", "."); git(other, "commit", "-qm", "i");
  git(other, "worktree", "add", "-q", "-b", "x", join(root, "fremd"));
  const by = Object.fromEntries(scanProjects(root).map(e => [e.name, e]));
  expect(by["app-rel"]).toMatchObject({ main: "app", branch: "rel" });
  expect(by["sub"].main).toBeUndefined();
  expect(by["fremd"].main).toBeUndefined();
});

test("Ansicht: Hauptprojekte ohne archivierte, Archiv getrennt, Worktrees mit Archiv-Vermerk, ausgeblendete fehlen ganz", () => {
  const root = tree();
  const v = projectView(scanProjects(root), ["tool", "Steuer 2025"], n => n === "app-favoriten");
  expect(v.projects).toEqual(["__TEMP__", "app"]);
  expect(v.archived).toEqual(["Steuer 2025", "tool"]);
  expect(v.worktrees).toEqual([
    { name: "app-live", main: "app", branch: "feat/live" },
    { name: "BB-wt", main: "app" },
    { name: "tool-wt", main: "tool", archived: true },
  ].sort((x, y) => x.name.localeCompare(y.name, "de")));
  expect(v.repos).toContain("app-live");
  expect(v.repos).not.toContain("app-favoriten");
});

test("Archiv-Liste: an, aus, keine doppelten, nur Ordnernamen", () => {
  let l = setName([], "a", true);
  l = setName(l, "a", true);
  l = setName(l, "b", true);
  expect(l).toEqual(["a", "b"]);
  expect(setName(l, "a", false)).toEqual(["b"]);
  expect(cleanNames(["x", "x", "../y", ".z", 5, "", "ok name"])).toEqual(["x", "ok name"]);
  expect(cleanNames(null)).toEqual([]);
});

test("Zuordnung __TEMP__-Chat zu Projekt: setzen, ändern, aufheben, Unsinn fliegt beim Lesen raus", () => {
  let m = setAssign({}, "abc-123", "app");
  m = setAssign(m, "abc-123", "tool");
  expect(m).toEqual({ "abc-123": "tool" });
  expect(setAssign(m, "abc-123", null)).toEqual({});
  expect(cleanAssign({ "s1": "app", "s 2": "app", "s3": "../x", "s4": TEMP_PROJECT, "s5": 7 })).toEqual({ s1: "app" });
  expect(cleanAssign([])).toEqual({});
  expect(validSession("019a-b_c.d:e")).toBe(true);
  expect(validSession("../x")).toBe(false);
});
