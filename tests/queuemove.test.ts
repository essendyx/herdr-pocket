// Wartende Nachricht an einen neuen Chat übergeben, Ende zu Ende: echter Server, nachgebildetes herdr (helpers/app.ts)
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const t = appServer({ kinds: ["claude", "codex", "opencode"] });
const A = "w1:p1", IMG = "/home/alex/bilder/a.png";
// Je Test ein anderer Text: dieselbe Nachricht kurz hintereinander verwirft der Server als doppelt (doppelt.ts)
let src: any, MSG = "", OTHER = "", nr = 0;
const state = async () => (await t.api("GET", "/api/state")).body;
const queue = async () => (await state()).agents.find((a: any) => a.id === A).queue as any[];
const until = async (fn: () => Promise<any>) => { for (let i = 0; i < 100; i++) { const r = await fn(); if (r) return r; await Bun.sleep(100); } throw new Error("Zeit abgelaufen\n" + t.log().slice(-1500)); };
const status = async (s: string) => { src.agent_status = s; await until(async () => (await state()).agents.find((a: any) => a.id === A)?.status === s); };
const move = (id: string, kind = "claude", extra: any = {}) => t.api("POST", "/api/agents/" + A + "/queue/" + id + "/newchat", { agent: kind, project: "frei", prompt: MSG, ...(kind === "claude" ? { mode: "auto", model: "opus", effort: "high" } : {}), ...extra });
const push = async (text: string, vars?: any) => { await t.api("POST", "/api/agents/" + A + "/prompt", { text, vars }); return (await queue()).at(-1).id as string; };

beforeAll(async () => {
  for (const p of ["demo", "frei"]) mkdirSync(join(t.src, p), { recursive: true });
  src = { pane_id: A, tab_id: "w1:t1", workspace_id: "w1", cwd: join(t.src, "demo"), agent: "claude", agent_status: "working", screen: "" };
  t.panes.push(src);
  await t.start(); await status("working");
  // Ordner "frei" für Claude als vertraut
  t.trust(join(t.src, "frei"));
}, 30000);
afterAll(t.stop);
beforeEach(async () => { nr++; MSG = "Schau " + IMG + " an\nund /home/alex/uploads/plan" + nr + ".pdf"; OTHER = "Danach Tests " + nr; t.fail.clear(); t.gate.clear(); t.prompts.length = 0; t.lost.length = 0; t.panes.splice(1); await status("working"); for (const e of await queue()) await t.api("DELETE", "/api/agents/" + A + "/queue/" + e.id); });

// Codex und opencode bekommen Nachrichten getippt statt per agent.prompt, sobald der Poller den neuen Agent kennt. Echte Agents
// brauchen zum Starten länger als einen Durchlauf des Pollers, das nachgebildete herdr bekommt dafür eine Pause.
const typed = (kind: string) => { if (kind !== "claude") { t.gate.set("agent.get", Bun.sleep(2000)); t.fail.set("agent.prompt", "not an active named agent"); } };

for (const kind of ["claude", "codex", "opencode"]) test("Übergabe an " + kind + ": vollständiger Text samt Anhängen genau einmal im neuen Chat, der Rest bleibt", async () => {
  const id = await push(MSG, [{ n: "bild 1", a: 6, b: 6 + IMG.length }]), other = await push(OTHER);
  typed(kind);
  const r = await move(id, kind);
  expect(r.status).toBe(200);
  expect(t.prompts).toEqual([{ cwd: join(t.src, "frei"), text: MSG }]);
  expect(t.panes.find(p => p.pane_id === r.body.pane)!.agent).toBe(kind);
  expect((await queue()).map(e => e.id)).toEqual([other]);
  expect(src.agent_status).toBe("working");
  // Verlauf: die eingesetzten Werte bleiben markiert
  const e = (await t.api("GET", "/api/prompts?limit=5&group=all")).body.items.find((x: any) => x.src === "start" && x.pane === r.body.pane);
  const full = (await t.api("GET", "/api/prompts/" + e.id)).body.parts.find((p: any) => p.vars?.length);
  expect(full.vars.map((v: any) => full.text.slice(v.a, v.b))).toEqual([IMG]);
  // Ein zweiter Versuch mit demselben Eintrag startet nichts mehr
  const n = t.panes.length;
  expect((await move(id, kind)).status).toBe(404);
  expect(t.panes.length).toBe(n);
}, 30000);

test("Start scheitert: Nachricht bleibt mit Fehler, geht nicht in den alten Chat, zweiter Versuch klappt", async () => {
  const id = await push(MSG), other = await push(OTHER);
  t.fail.set("agent.start", "kein Platz");
  const r = await move(id);
  expect(r.status).toBe(424);
  expect(r.body.error).toContain("kein Platz");
  const q = await queue();
  expect(q.map(e => [e.id, e.text])).toEqual([[id, MSG], [other, OTHER]]);
  expect(q[0].err).toContain("kein Platz");
  expect(q[0].moving).toBeUndefined();
  expect(t.panes).toHaveLength(1);
  // Der alte Agent wird fertig: nur die andere Nachricht geht an ihn
  await status("idle");
  await until(async () => t.prompts.length);
  expect(t.prompts.map(p => p.text)).toEqual([OTHER]);
  t.fail.clear();
  expect((await move(id)).status).toBe(200);
  expect(t.prompts.map(p => p.text)).toEqual([OTHER, MSG]);
  expect(await queue()).toEqual([]);
}, 30000);

for (const [kind, call] of [["claude", "agent.prompt"], ["codex", "pane.send_keys"], ["opencode", "pane.send_keys"]]) test("Agent läuft, aber die Nachricht kommt nicht an (" + kind + "): neuer Chat wieder zu, Nachricht bleibt", async () => {
  const id = await push(MSG);
  typed(kind); t.fail.set(call, "keine Antwort");
  const r = await move(id, kind);
  expect(r.status).toBe(424);
  expect(t.panes).toHaveLength(1);
  expect((await queue()).map(e => [e.id, !!e.err])).toEqual([[id, true]]);
  expect(t.prompts).toEqual([]);
}, 30000);

test("Während der Übergabe: Eintrag gesperrt, kein doppelter Start, der alte Chat bekommt ihn nicht", async () => {
  const id = await push(MSG);
  let open!: () => void; t.gate.set("agent.start", new Promise<void>(r => { open = r; }));
  const first = move(id);
  await until(async () => (await queue())[0]?.moving);
  expect((await move(id)).status).toBe(409);
  expect((await t.api("DELETE", "/api/agents/" + A + "/queue/" + id)).status).toBe(404);
  expect((await t.api("POST", "/api/agents/" + A + "/queue/" + id + "/send")).status).toBe(404);
  await status("idle"); await Bun.sleep(1500);
  expect(t.prompts).toEqual([]);
  open();
  expect((await first).status).toBe(200);
  expect(t.prompts).toEqual([{ cwd: join(t.src, "frei"), text: MSG }]);
  expect(await queue()).toEqual([]);
}, 30000);

test("Neuer Agent fragt erst nach dem Ordner-Vertrauen: die Nachricht wartet dort, nicht mehr im alten Chat", async () => {
  mkdirSync(join(t.src, "fremd", ".git"), { recursive: true });
  const id = await push(MSG);
  const r = await move(id, "claude", { project: "fremd" });
  expect(r.status).toBe(200);
  expect(await queue()).toEqual([]);
  const a = await until(async () => (await state()).agents.find((x: any) => x.id === r.body.pane));
  expect(a.queue.map((e: any) => e.text)).toEqual([MSG]);
  expect(t.prompts).toEqual([]);
}, 30000);

test("Ungültig: leerer Text, Shell, Warteschlange wird zusammengefasst. Nichts startet, nichts ändert sich", async () => {
  const id = await push(MSG); await push("zwei");
  expect((await move(id, "claude", { prompt: "  " })).status).toBe(400);
  expect((await move(id, "claude", { shell: true })).status).toBe(400);
  const l = await t.api("POST", "/api/agents/" + A + "/queue-merge/lock", {});
  expect((await move(id)).status).toBe(409);
  await t.api("POST", "/api/agents/" + A + "/queue-merge/release", { token: l.body.token });
  expect((await queue()).map(e => [e.text, e.err])).toEqual([[MSG, undefined], ["zwei", undefined]]);
  expect(t.panes).toHaveLength(1);
}, 30000);
