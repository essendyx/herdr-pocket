// PR-Wächter Ende zu Ende: echter Server mit falschem gh
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const P = "/api/settings/pr-watch";
const node = (repo: string) => ({ number: 3, title: "Kasse", url: "https://github.com/" + repo + "/pull/3", isDraft: false, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", labels: { nodes: [] }, commits: { nodes: [] }, repository: { nameWithOwner: repo, autoMergeAllowed: true } });
const t = appServer({ kinds: ["codex"], before(home) {
  const bin = join(home, ".local", "bin"), gh = join(bin, "gh"), out = join(home, "prs.json");
  mkdirSync(bin, { recursive: true });
  writeFileSync(out, JSON.stringify({ data: { search: { pageInfo: { hasNextPage: false }, nodes: [node("me/shop"), node("me/app")] } } }));
  writeFileSync(gh, '#!/bin/sh\n[ "$1 $2" = "api graphql" ] && cat "' + out + '"\nexit 0\n'); chmodSync(gh, 0o755);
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
  expect(v.last).toMatchObject({ checked: 1, error: "", hanging: [{ repo: "me/shop", number: 3, reason: "conflict" }] });
  expect((await t.api("PUT", P, { on: true, skip: "" })).body).toMatchObject({ on: true, skip: [] });
}, 30000);
