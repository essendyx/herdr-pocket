// Telegram-Gruppe von PR-Wächter und Tagesrückblick Ende zu Ende: echter Server, nachgebildetes gh und Telegram
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const PR = "/api/settings/pr-watch", DAY = "/api/settings/day-report", TG = "/api/settings/telegram";
const SID = "11111111-2222-4333-8444-777777777777";
// Vor 5 Uhr beschreibt der Tagesrückblick den Vortag
const at = new Date(); if (at.getHours() < 5) { at.setDate(at.getDate() - 1); at.setHours(12); }
const t = appServer({ kinds: ["codex"], preload: join(import.meta.dir, "helpers/telegram-fake.ts"), before(home) {
  const st = (f: string, v: unknown) => writeFileSync(join(home, "state", f), typeof v === "string" ? v : JSON.stringify(v));
  st("features.json", { kinds: ["codex"], telegram: true, mail: false, gh: true, browser: false, agentTips: false });
  st("settings.json", { quiet: false });
  st("telegram.key", "123456789:" + "a".repeat(35));
  st("telegram.json", { chat: "-100", groups: [{ id: "-100", title: "Allgemein" }, { id: "-200", title: "PRs" }, { id: "-300", title: "Abends" }, { id: "-400", title: "Leer" }] });
  st("pr-watch-state.json", { seen: { "me/shop#3": { reason: "conflict", since: 1 } } });
  const bin = join(home, ".local", "bin"), out = join(home, "prs.json");
  mkdirSync(bin, { recursive: true });
  writeFileSync(out, JSON.stringify({ data: { search: { pageInfo: { hasNextPage: false }, nodes: [{ number: 3, title: "Kasse", url: "https://github.com/me/shop/pull/3", isDraft: false, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY", labels: { nodes: [] }, commits: { nodes: [] }, repository: { nameWithOwner: "me/shop", autoMergeAllowed: true } }] } } }));
  writeFileSync(join(bin, "gh"), '#!/bin/sh\n[ "$1 $2" = "api graphql" ] && cat "' + out + '"\nexit 0\n'); chmodSync(join(bin, "gh"), 0o755);
  const dir = join(home, "src", "demo"), pd = join(home, ".claude", "projects", dir.replace(/[^a-zA-Z0-9]/g, "-")), log = join(pd, SID + ".jsonl");
  mkdirSync(dir, { recursive: true }); mkdirSync(pd, { recursive: true });
  const l = (o: any) => JSON.stringify({ timestamp: at.toISOString(), cwd: dir, sessionId: SID, ...o }) + "\n";
  writeFileSync(log, l({ type: "user", uuid: "u1", message: { role: "user", content: "Baue die Anmeldung um" } }) + l({ type: "assistant", uuid: "a1", parentUuid: "u1", message: { id: "m1", role: "assistant", model: "claude-opus-5-6", content: [{ type: "text", text: "Fertig." }], usage: { input_tokens: 1000, output_tokens: 1000 } } }));
  utimesSync(log, at, at);
} });
const sent = () => { const f = join(t.home, "telegram.jsonl"); return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").map(x => JSON.parse(x)) : []; };
const wait = async (ok: () => unknown, ms = 45000) => { for (const end = Date.now() + ms; Date.now() < end && !ok();) await Bun.sleep(100); };
beforeAll(async () => {
  t.panes.push({ pane_id: "w1:p1", tab_id: "w1:t1", workspace_id: "w1", cwd: join(t.src, "demo"), agent: "claude", agent_status: "idle", screen: "", agent_session: { value: SID } });
  await t.start();
  for (let i = 0; i < 50 && !(await t.api("GET", "/api/state")).body.agents?.length; i++) await Bun.sleep(100);
}, 30000);
afterAll(t.stop);

test("Tagesrückblick geht in die gewählte Gruppe", async () => {
  expect((await t.api("GET", DAY)).body).toMatchObject({ tgChat: "", tg: { on: true, def: "-100" } });
  expect((await t.api("PUT", DAY, { channels: ["telegram"], tgChat: "-300" })).body.tgChat).toBe("-300");
  await t.api("POST", DAY + "/run", {});
  await wait(() => sent().length, 15000);
  expect(sent().map(x => x.chat_id)).toEqual(["-300"]);
}, 30000);

test("PR-Wächter: Gruppe wählen, bleibt gespeichert, Meldung geht dorthin, Gruppe und Telegram sind geschützt", async () => {
  expect((await t.api("PUT", PR, { tgChat: "kaputt" })).status).toBe(400);
  expect((await t.api("PUT", PR, { on: true, channels: ["telegram"], tgChat: "-200" })).body).toMatchObject({ tgChat: "-200", tg: { on: true, def: "-100" } });
  expect(JSON.parse(readFileSync(join(t.state, "pr-watch.json"), "utf8")).tgChat).toBe("-200");
  await wait(() => sent().some(x => /Kasse/.test(x.text)));
  expect(sent().filter(x => /Kasse/.test(x.text)).map(x => x.chat_id)).toEqual(["-200"]);
  // In Benutzung: weder die Gruppe entfernen noch Telegram ausschalten
  expect((await t.api("DELETE", TG + "/groups/-200")).status).toBe(409);
  expect((await t.api("DELETE", TG + "/groups/-400")).status).toBe(200);
  expect((await t.api("PUT", "/api/settings/features", { telegram: false })).status).toBe(409);
  // Kanal aus: die Gruppe darf weg, die gemerkte Wahl fällt auf die Standardgruppe zurück
  expect((await t.api("PUT", PR, { channels: ["push"] })).status).toBe(200);
  expect((await t.api("DELETE", TG + "/groups/-200")).status).toBe(200);
  expect((await t.api("GET", PR)).body.tgChat).toBe("");
}, 60000);

test("Speicherplatz-Warnung: Testnachricht geht in die gewählte Gruppe, Gruppe und Telegram sind geschützt", async () => {
  const DISK = "/api/settings/disk-alert", n = sent().length;
  await t.api("PUT", DAY, { channels: ["push"] });
  expect((await t.api("PUT", DISK, { channels: ["telegram"], tgChat: "-300" })).body).toMatchObject({ on: true, pct: 90, tgChat: "-300" });
  expect((await t.api("POST", DISK + "/test", {})).body.last).toMatchObject({ test: true, sent: [{ channel: "telegram" }] });
  expect(sent().slice(n).map(x => x.chat_id)).toEqual(["-300"]);
  expect((await t.api("DELETE", TG + "/groups/-300")).status).toBe(409);
  expect((await t.api("PUT", "/api/settings/features", { telegram: false })).status).toBe(409);
  expect((await t.api("PUT", DISK, { channels: ["push"], tgChat: "" })).status).toBe(200);
}, 30000);

test("Standardgruppe: rückt nur nach, wenn die neue genannt ist; Bot-Token löschen lässt die Gruppen stehen", async () => {
  await t.api("PUT", DAY, { channels: ["push"] });
  expect((await t.api("DELETE", TG + "/groups/-100")).status).toBe(409);
  expect((await t.api("DELETE", TG + "/groups/-100", { next: "-999" })).status).toBe(400);
  await t.api("PUT", TG, { chat: "-100" });
  const r = await t.api("DELETE", TG + "/groups/-100", { next: "-300" });
  expect(r.body).toMatchObject({ chat: "-300", groups: [{ id: "-300" }] });
  const c = await t.api("PUT", TG, { clearKey: true });
  expect(c.body).toMatchObject({ chat: "-300", keyHint: null });
  expect(existsSync(join(t.state, "telegram.key"))).toBe(false);
}, 30000);

test("Allgemeine Einstellungen: nur Genanntes ändert sich, ein zweites Gerät überschreibt nichts", async () => {
  const S = "/api/settings", put = (b: any) => t.api("PUT", S, b);
  await put({ notify: { working: true }, quiet: true, quietFrom: 21, name: "Alfred", costCap: "5", optFavs: ["claude|opus"], mount: "H:\\" });
  await put({ notify: { done: false } });
  const s = (await put({ theme: "dark" })).body;
  expect(s).toMatchObject({ notify: { blocked: true, done: false, working: true }, quiet: true, quietFrom: 21, name: "Alfred", costCap: 5, optFavs: ["claude|opus"], theme: "dark", mount: "H:" });
  expect((await t.api("GET", S)).body).toEqual(s);
  // Modellvorgaben je Bereich, null nimmt eine weg
  const pick = { engine: "openai", model: "probe" };
  expect((await t.api("PUT", "/api/settings/ai", { provider: "openai", baseUrl: "http://127.0.0.1:9/v1", model: "probe" })).status).toBe(200);
  await put({ modelDefaults: { optimize: pick } });
  expect((await put({ modelDefaults: { global: pick } })).body.modelDefaults).toEqual({ optimize: pick, global: pick });
  expect((await put({ modelDefaults: { optimize: null } })).body.modelDefaults).toEqual({ global: pick });
}, 30000);
