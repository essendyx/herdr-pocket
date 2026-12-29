// Webhooks Ende zu Ende: echter Server, nachgebildetes herdr, simulierte Meldungen von Uptime Kuma
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

const t = appServer({ before(home) { mkdirSync(join(home, "src", "infra"), { recursive: true }); } });
beforeAll(async () => { await t.start(); }, 30000);
afterAll(async () => { await t.stop(); });

const kuma = (status: number, id = 5) => ({ heartbeat: { monitorID: id, status, msg: status ? "200 OK" : "timeout" }, monitor: { id, name: "Shop " + id, type: "http", url: "http://10.0.0.5/", basic_auth_pass: "KUMA-GEHEIM" }, msg: "x" });
// Wie Kuma: kein Origin, keine Anmeldung, fremder Host
const post = (url: string, body: any, headers: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const until = async (f: () => boolean | Promise<boolean>) => { for (let i = 0; i < 150; i++) { if (await f()) return; await Bun.sleep(100); } throw new Error("Zeit um\n" + t.log()); };
const H = "/api/webhooks";
let id = "", token = "", url = "";

test("Anlegen zeigt die Adresse einmal, gespeichert ist nur der Hash", async () => {
  const r = await t.api("POST", H, { name: "Kuma", project: "infra", engine: "claude", delay: 0, costLimit: 2 });
  expect(r.status).toBe(200);
  ({ id, token } = r.body.created); url = t.url() + "/api/hook/" + id;
  expect(r.body.created.url).toEndWith("/api/hook/" + id + "/" + token);
  const l = await t.api("GET", H);
  expect(l.body.hooks).toMatchObject([{ id, name: "Kuma", rights: "report", protection: "hook", mode: "auto" }]);
  expect(JSON.stringify(l.body)).not.toContain(token); expect(l.body.hooks[0].hash).toBeUndefined();
  expect(l.body).toMatchObject({ standard: "claude" }); expect(l.body.hooks[0]).toMatchObject({ gone: "", now: { engine: "claude" } });
  expect((await t.api("PUT", H + "/" + id, { model: "gibtsnicht" })).status).toBe(400);
  const f = join(t.state, "webhooks.json"); expect(readFileSync(f, "utf8")).not.toContain(token); expect(statSync(f).mode & 0o777).toBe(0o600);
});

test("Eingang: falsches Token, Format und Größe", async () => {
  const wrong = await post(url + "/" + "x".repeat(43), kuma(0)), none = await post(t.url() + "/api/hook/000000000000/" + token, kuma(0));
  expect([wrong.status, none.status, await wrong.text()]).toEqual([404, 404, await none.text()]);
  expect([(await post(url, kuma(0))).status, (await fetch(url + "/" + token)).status]).toEqual([404, 404]);
  expect((await post(url + "/" + token, "x", { "content-type": "text/plain" })).status).toBe(415);
  expect((await post(url + "/" + token, "{")).status).toBe(400);
  expect((await post(url + "/" + token, { msg: "x".repeat(70_000) })).status).toBe(413);
  expect((await post(url, { heartbeat: null, monitor: null, msg: "Testing" }, { authorization: "Bearer " + token })).status).toBe(202);
  expect((await post(url, { heartbeat: null, monitor: null, msg: "Testing" }, { "x-webhook-token": token })).status).toBe(202);
  expect(t.starts.length).toBe(0);
});

test("Verwaltung nur über die App (CSRF-Prüfung)", async () => {
  expect((await fetch(t.url() + H + "/" + id, { method: "DELETE", headers: { origin: "https://evil.example.org" } })).status).toBe(403);
});

test("Ausfall startet den Agent mit Wächter, Wiederkehr geht als Nachricht an ihn", async () => {
  t.trust(join(t.src, "infra"));
  expect((await post(url + "/" + token, kuma(0))).status).toBe(202);
  await until(() => t.prompts.some(p => p.text.includes("Shop 5")));
  await until(async () => (await t.api("GET", H)).body.log.some((e: any) => e.kind === "agent"));
  expect(t.starts.length).toBe(1);
  const a = t.starts[0], f = a.args[a.args.indexOf("--settings") + 1], s = JSON.parse(readFileSync(f, "utf8"));
  expect([a.kind, a.cwd, a.args.filter(x => x === "--settings").length]).toEqual(["claude", join(t.src, "infra"), 1]);
  const hook = s.hooks.PreToolUse[0].hooks[0];
  expect(hook).toMatchObject({ onFailure: "block", command: join(t.home, ".local/bin/herdr-webhook-guard") });
  // Der eingetragene Hook läuft wirklich
  const p = Bun.spawn([hook.command, ...hook.args], { stdin: "pipe", stdout: "pipe" }); p.stdin.write(JSON.stringify({ tool_name: "Bash", tool_input: { command: "rm x" } })); p.stdin.end();
  expect(await new Response(p.stdout).text()).toContain('"deny"');
  const text = t.prompts.find(p => p.text.includes("timeout"))!.text;
  expect(text).toContain("<<<"); expect(text).not.toContain("KUMA-GEHEIM");

  const n = t.prompts.length;
  expect((await post(url + "/" + token, kuma(1))).status).toBe(202);
  await until(() => t.prompts.length > n);
  expect(t.prompts.at(-1)).toMatchObject({ cwd: join(t.src, "infra") });
  expect(t.prompts.at(-1)!.text).toMatch(/wieder erreichbar|reachable again/);
  expect(t.starts.length).toBe(1);
  // Vorschau und geänderter Prompt: gilt ab der nächsten Meldung, die Adresse bleibt
  expect((await t.api("POST", H + "/preview", { kind: "kuma", engine: "claude", instruction: "Sieh nach {{service}}" })).body.text).toContain("Sieh nach ⟦Shop⟧");
  expect((await t.api("PUT", H + "/" + id, { instruction: "Geänderter Prompt für {{dienst}}" })).status).toBe(200);
  const m = t.prompts.length;
  expect((await post(url + "/" + token, kuma(0))).status).toBe(202);
  await until(() => t.prompts.length > m);
  expect(t.prompts.at(-1)!.text).toContain("Geänderter Prompt für ⟦Shop 5⟧");
  const e = (await t.api("GET", H)).body.log.find((x: any) => x.kind === "agent");
  expect(e).toMatchObject({ dir: join(t.src, "infra"), level: "report", protection: "hook" });
  expect((await t.api("POST", H + "/runs/" + e.run + "/lift", {})).body.log.find((x: any) => x.kind === "agent").level).toBe("ask");
}, 30000);

test("Neues Token macht das alte ungültig, Pause und Löschen", async () => {
  const r = await t.api("POST", H + "/" + id + "/token", {});
  expect((await post(url + "/" + token, kuma(1))).status).toBe(404);
  const old = token; token = r.body.created.token;
  expect((await t.api("PUT", H + "/" + id, { on: false })).body.hooks[0].on).toBe(false);
  expect(await (await post(url + "/" + token, kuma(0, 9))).json()).toEqual({ ok: true, result: "ignored" });
  expect((await t.api("DELETE", H + "/" + id)).body.hooks).toEqual([]);
  expect((await post(url + "/" + token, kuma(0))).status).toBe(404);
  for (const x of [old, token, "KUMA-GEHEIM"]) { expect(t.log()).not.toContain(x); expect(readFileSync(join(t.state, "webhook-state.json"), "utf8")).not.toContain(x); }
});
