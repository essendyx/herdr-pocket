// PR-Wächter Ende zu Ende: echter Server mit falschem gh
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const P = "/api/settings/pr-watch";
const node = (repo: string) => ({ number: 3, title: "Kasse", url: "https://github.com/" + repo + "/pull/3", isDraft: false, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", labels: { nodes: [] }, commits: { nodes: [] }, repository: { nameWithOwner: repo, autoMergeAllowed: true } });
let home1 = "";
const t = appServer({ kinds: ["codex"], before(home) {
  home1 = home;
  const bin = join(home, ".local", "bin"), gh = join(bin, "gh"), out = join(home, "prs.json");
  mkdirSync(bin, { recursive: true });
  writeFileSync(out, JSON.stringify({ data: { search: { pageInfo: { hasNextPage: false }, nodes: [node("me/shop"), node("me/app")] } } }));
  const run = (id: number, wf: number, name: string) => ({ id, wf, name, path: ".github/workflows/" + name + ".yml", event: "push", status: "completed", conclusion: "failure", sha: "abcdef1", url: "https://github.com/me/shop/actions/runs/" + id });
  const put = (n: string, x: unknown) => { const f = join(home, n); writeFileSync(f, JSON.stringify(x)); return 'cat "' + f + '";;\n'; };
  // Alt (10) ist gelöscht: der Workflow steht nicht mehr in der Liste
  writeFileSync(gh, '#!/bin/sh\ncase "$*" in\n*viewer*) ' + put("repos.json", { data: { viewer: { repositories: { pageInfo: { hasNextPage: false }, nodes: [{ nameWithOwner: "me/shop", defaultBranchRef: { name: "main", target: { oid: "abcdef1" } } }] } } } }) +
    '*graphql*) cat "' + out + '";;\n*actions/runs*) ' + put("runs.json", [run(5, 9, "CI"), run(6, 10, "Alt")]) + "*actions/workflows*) " + put("wf.json", [9]) + "esac\nexit 0\n"); chmodSync(gh, 0o755);
  const f = join(home, "state", "features.json"); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), gh: true }));
} });
beforeAll(async () => { await t.start(); }, 30000);
afterAll(t.stop);

test("aus als Vorgabe, Jetzt prüfen zeigt den Konflikt, ausgelassene Repos fehlen", async () => {
  expect((await t.api("GET", P)).body).toMatchObject({ on: false, channels: ["push"], skip: [], gh: true, last: null });
  expect((await t.api("PUT", P, { channels: ["telegram"] })).status).toBe(409);
  expect((await t.api("PUT", P, { skip: "kaputt" })).status).toBe(400);
  expect((await t.api("PUT", P, { skip: "me/app" })).body.skip).toEqual(["me/app"]);
  expect((await t.api("POST", P + "/run", {})).status).toBe(200);
  let v: any;
  for (let i = 0; i < 100; i++) { v = (await t.api("GET", P)).body; if (!v.running && v.last) break; await Bun.sleep(100); }
  expect(v.last).toMatchObject({ checked: 1, error: "", mainError: "", hanging: [{ repo: "me/shop", number: 3, reason: "conflict" }, { repo: "me/shop", main: "main", title: "CI", reason: "ci-failed", text: "CI failed" }] });
  expect(v.last.hanging).toHaveLength(2);
  expect(v.log.map((e: any) => [e.kind, e.number, e.text])).toEqual([["found", 9, "Stuck: CI failed"], ["found", 3, "Stuck: Merge conflict"]]);
  expect((await t.api("PUT", P, { main: false })).body.main).toBe(false); expect((await t.api("GET", P)).body.main).toBe(false);
  expect((await t.api("PUT", P, { on: true, skip: "" })).body).toMatchObject({ on: true, skip: [] });
}, 30000);

test("Verlauf übersteht einen Neustart der App", async () => {
  const f = readFileSync(join(home1, "state", "pr-watch-state.json"), "utf8");
  const n = appServer({ kinds: ["codex"], before(home) { writeFileSync(join(home, "state", "pr-watch-state.json"), f); } });
  try { await n.start(); const log = (await n.api("GET", P)).body.log; expect(log).toHaveLength(2); expect(log[0]).toMatchObject({ kind: "found", repo: "me/shop" }); } finally { await n.stop(); }
}, 30000);
