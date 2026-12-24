// Zusatz bei jeder Nachricht je Chat ausschalten, Ende zu Ende: echter Server, nachgebildetes herdr. Der Hook, den die App bei
// Claude einträgt, läuft wie im Alltag mit HERDR_PANE_ID.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const t = appServer({ kinds: ["claude"], before(home) { writeFileSync(join(home, "state", "every-prompt.md"), "Immer kurz antworten.\n"); } });
beforeAll(async () => {
  mkdirSync(join(t.src, "demo"), { recursive: true });
  for (const n of [1, 2]) t.panes.push({ pane_id: "w1:p" + n, tab_id: "w1:t" + n, workspace_id: "w1", cwd: join(t.src, "demo"), agent: "claude", agent_status: "idle", screen: "" });
  await t.start();
}, 30000);
afterAll(t.stop);

const every = async () => Object.fromEntries((await t.api("GET", "/api/state")).body.agents.map((a: any) => [a.id, a.every]));
async function bis(want: any) { let v: any; for (let i = 0; i < 60; i++) { v = await every(); if (Bun.deepEquals(v, want)) break; await Bun.sleep(100); } expect(v).toEqual(want); }
const hook = (pane: string) => {
  const c = JSON.parse(readFileSync(join(t.home, ".claude", "settings.json"), "utf8")).hooks.UserPromptSubmit[0].hooks[0].command;
  return Bun.spawnSync(["sh", "-c", c], { env: { PATH: "/usr/bin:/bin", HERDR_PANE_ID: pane } }).stdout.toString().trim();
};
async function teile(text: string): Promise<string[]> {
  await t.api("POST", "/api/agents/w1%3Ap1/prompt", { text });
  for (let i = 0; i < 50; i++) {
    const e = (await t.api("GET", "/api/prompts?limit=20&group=all")).body.items.find((x: any) => x.preview === text);
    if (e) return (await t.api("GET", "/api/prompts/" + e.id)).body.parts.map((p: any) => p.k);
    await Bun.sleep(100);
  }
  throw new Error("Kein Eintrag: " + text);
}

test("Standard an; aus gilt sofort und nur in diesem Chat, auch im Prompt-Verlauf; wieder an", async () => {
  await bis({ "w1:p1": true, "w1:p2": true });
  expect(await teile("Erste")).toEqual(["user", "every"]);
  expect((await t.api("PUT", "/api/agents/w1%3Ap1/every", { on: false })).body).toEqual({ ok: true, on: false });
  await bis({ "w1:p1": false, "w1:p2": true });
  expect([hook("w1:p1"), hook("w1:p2")]).toEqual(["", "Immer kurz antworten."]);
  expect(await teile("Zweite")).toEqual(["user"]);
  await t.api("PUT", "/api/agents/w1%3Ap1/every", { on: true });
  await bis({ "w1:p1": true, "w1:p2": true });
  expect(hook("w1:p1")).toBe("Immer kurz antworten.");
}, 30000);

test("Insgesamt aus: kein Knopf mehr; ungültige Anfragen", async () => {
  expect((await t.api("PUT", "/api/agents/w1%3Ap1/every", { on: "ja" })).status).toBe(400);
  expect((await t.api("PUT", "/api/agents/w9%3Ap9/every", { on: false })).status).toBe(404);
  await t.api("PUT", "/api/settings/every-prompt", { on: false });
  await bis({ "w1:p1": undefined, "w1:p2": undefined });
}, 30000);
