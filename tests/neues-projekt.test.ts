// Neues Projekt samt Auftrag, Ende zu Ende: echter Server mit nachgebildetem herdr (helpers/app.ts), dessen Agents nach dem
// Ordner-Vertrauen fragen wie die echten
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const t = appServer(), { src, asked, keys, prompts, lost, mcp } = t;
beforeAll(t.start, 20000);
afterAll(t.stop);

const LONG = "Baue eine kleine App.\n\n" + Array.from({ length: 60 }, (_, i) => (i + 1) + ". Punkt mit Umlauten äöü und \"Zeichen\"").join("\n");

for (const kind of ["claude", "codex"]) test("Fernsteuerung, " + kind + ": neues Projekt mit git init und Auftrag läuft ohne Rückfrage los, der Auftrag kommt vollständig an", async () => {
  const project = "neu-" + kind, dir = join(src, project);
  await mcp("create_project", { name: project, git_init: true });
  const r = await mcp("start_agent", { project, kind, prompt: LONG });
  expect(asked.filter(a => a.endsWith(dir))).toEqual([]);
  expect(r.first_message).toBe("sent");
  expect(prompts.filter(p => p.cwd === dir).map(p => p.text)).toEqual([LONG]);
}, 30000);

test("Claude ohne Angabe startet mit Opus und mittlerem Effort, Sonnet weiter mit hohem, ausdrücklicher Effort gilt", async () => {
  await mcp("create_project", { name: "effort", git_init: true });
  const start = (o: object) => mcp("start_agent", { project: "effort", kind: "claude", ...o });
  expect(await start({})).toMatchObject({ model: "opus", effort: "medium" });
  expect(await start({ model: "sonnet" })).toMatchObject({ model: "sonnet", effort: "high" });
  expect(await start({ model: "opus", effort: "high" })).toMatchObject({ model: "opus", effort: "high" });
}, 30000);

test("App: neues Projekt mit Auftrag läuft ohne Rückfrage los", async () => {
  const r = await t.api("POST", "/api/agents", { agent: "claude", newProject: "app-neu", project: "app-neu", mode: "auto", model: "opus", effort: "high", prompt: LONG });
  expect(r.status).toBe(200);
  const dir = join(src, "app-neu");
  expect(asked.filter(a => a.endsWith(dir))).toEqual([]);
  expect(prompts.filter(p => p.cwd === dir).map(p => p.text)).toEqual([LONG]);
}, 30000);

test("Bestehendes Projekt: die Abfrage bleibt, die App beantwortet sie nicht, der Auftrag wartet", async () => {
  const dir = join(src, "fremd"); mkdirSync(join(dir, ".git"), { recursive: true });
  const r = await mcp("start_agent", { project: "fremd", kind: "claude", prompt: "Hallo" });
  expect(asked).toContain("claude " + dir);
  expect(r.first_message).toBe("queued");
  await Bun.sleep(2500);
  expect(keys.filter(k => k.startsWith(dir + " "))).toEqual([]);
  expect(lost).toEqual([]);
}, 30000);
