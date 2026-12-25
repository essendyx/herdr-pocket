// Nächtliches Aufräumen Ende zu Ende: echter Server, nachgebildetes herdr (helpers/app.ts), echtes git und ein falsches gh
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const P = "/api/settings/worktree-cleanup", OLD = "2026-01-05T12:00:00Z";
const t = appServer({ kinds: ["claude"], before: home => {
  const git = (cwd: string, ...a: string[]) => {
    const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd, env: { PATH: "/usr/bin:/bin", HOME: home, GIT_AUTHOR_DATE: OLD, GIT_COMMITTER_DATE: OLD } });
    if (r.exitCode !== 0) throw new Error(a.join(" ") + ": " + r.stderr);
    return r.stdout.toString().trim();
  };
  const repo = join(home, "src", "demo"), origin = join(home, "origin.git");
  mkdirSync(repo, { recursive: true });
  git(home, "init", "-q", "--bare", "-b", "main", origin); git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "Start"); git(repo, "remote", "add", "origin", origin); git(repo, "push", "-q", "origin", "main");
  const heads: Record<string, string> = {};
  for (const b of ["alt", "belegt"]) {
    git(repo, "worktree", "add", "-q", "-b", b, join(repo, ".claude", "worktrees", b));
    git(join(repo, ".claude", "worktrees", b), "commit", "-q", "--allow-empty", "-m", b);
    heads[b] = git(repo, "rev-parse", b);
  }
  const bin = join(home, ".local", "bin"), gh = join(bin, "gh");
  mkdirSync(bin, { recursive: true });
  writeFileSync(gh, "#!/bin/sh\ncase \"$1 $2 $4\" in\n\"repo view \"*) echo '{\"defaultBranchRef\":{\"name\":\"main\"}}';;\n" +
    Object.entries(heads).map(([b, h], i) => '"pr list ' + b + '") echo ' + "'" + JSON.stringify([{ number: i + 1, state: "MERGED", headRefOid: h, closedAt: OLD, isCrossRepository: false }]) + "';;").join("\n") + "\n*) echo '[]';;\nesac\n");
  chmodSync(gh, 0o755);
  const f = join(home, "state", "features.json"); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), gh: true }));
} });
const wt = (b: string) => join(t.src, "demo", ".claude", "worktrees", b);
beforeAll(async () => {
  t.panes.push({ pane_id: "w1:p1", tab_id: "w1:t1", workspace_id: "w1", cwd: wt("belegt"), agent: "claude", agent_status: "working", screen: "" });
  await t.start();
}, 30000);
afterAll(t.stop);

test("Probelauf nennt den alten Worktree, nicht den mit laufendem Agent, und löscht nichts", async () => {
  expect((await t.api("PUT", P, { minDays: 1, time: "04:00" })).body).toMatchObject({ on: true, dry: true, minDays: 1, time: "04:00", gh: true });
  expect((await t.api("PUT", P, { minDays: 0 })).status).toBe(400);
  expect((await t.api("POST", P + "/run")).status).toBe(200);
  let v: any;
  for (let i = 0; i < 100; i++) { v = (await t.api("GET", P)).body; if (!v.running && v.last) break; await Bun.sleep(100); }
  expect(v.last.errors).toEqual([]);
  expect(v.last.gone.map((x: any) => x.branch)).toEqual(["alt"]);
  expect(v.last.dry).toBe(true);
  for (const b of ["alt", "belegt"]) expect(existsSync(wt(b))).toBe(true);
}, 30000);
