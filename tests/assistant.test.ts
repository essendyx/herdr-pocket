// Durchleitung zum persönlichen Assistenten (server/assistant.ts), auch Ende zu Ende durch den echten Server
import { test, expect } from "bun:test";
import { join } from "path";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { assistantConfig, assistantPath, proxyAssistant } from "../server/assistant.ts";
import { loadFeatures, saveFeatures } from "../server/features.ts";

const SECRET = "s".repeat(40);
test("Einrichtung: ohne Adresse aus, sonst Adresse und Geheimnis nötig", () => {
  const read = (p: string) => { if (p === "/s") return SECRET + "\n"; if (p === "/kurz") return "abc"; if (p === "/ca") return "CERT"; throw new Error("weg"); };
  expect(assistantConfig({}, read)).toBeNull();
  expect(assistantConfig({ HERDR_APP_ASSISTANT_URL: "https://10.0.0.5:7698/", HERDR_APP_ASSISTANT_SECRET_FILE: "/s", HERDR_APP_ASSISTANT_CA_FILE: "/ca" }, read)).toEqual({ url: "https://10.0.0.5:7698", secret: SECRET, ca: "CERT" });
  for (const env of [{ HERDR_APP_ASSISTANT_URL: "https://10.0.0.5" }, { HERDR_APP_ASSISTANT_URL: "https://10.0.0.5/x", HERDR_APP_ASSISTANT_SECRET_FILE: "/s" }, { HERDR_APP_ASSISTANT_URL: "https://10.0.0.5", HERDR_APP_ASSISTANT_SECRET_FILE: "/kurz" }, { HERDR_APP_ASSISTANT_URL: "https://10.0.0.5", HERDR_APP_ASSISTANT_SECRET_FILE: "/weg" }])
    expect(() => assistantConfig(env, read)).toThrow("ASSISTANT");
});
test("Nur Verwaltung und Gespräch werden durchgereicht", () => {
  expect(assistantPath("/assistant/ws")).toBe("ws");
  expect(assistantPath("/assistant/api/devices/a")).toBe("/api/verwaltung/devices/a");
  for (const p of ["/assistant", "/assistant/", "/assistant/face.js", "/assistant/wsx", "/assistantapi/x", "/api/firmware"]) expect(assistantPath(p)).toBeNull();
});
test("Schalter: Standard aus, merkt sich die Wahl", () => {
  const dir = mkdtempSync(join(tmpdir(), "asst-"));
  const f = () => loadFeatures(dir, dir, () => null).assistant;
  expect(f()).toBe(false);
  saveFeatures(dir, { assistant: true });
  expect(f()).toBe(true);
});
test("Anfragen: Geheimnis dazu, Anmeldung der App bleibt hier, abgelehntes Geheimnis meldet die App nicht ab", async () => {
  let seen: any, status = 200;
  const up = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(r) { seen = { path: new URL(r.url).pathname + new URL(r.url).search, h: Object.fromEntries(r.headers), body: await r.text() }; return Response.json({ a: 1 }, { status, headers: { "set-cookie": "x=1" } }); } });
  try {
    const a = { url: "http://127.0.0.1:" + up.port, secret: SECRET };
    const req = () => new Request("https://app/assistant/api/defaults", { method: "PATCH", body: '{"voice":"anna"}', headers: { cookie: "herdr=geheim", authorization: "Bearer x", "cf-access-jwt-assertion": "jwt", origin: "https://app" } });
    const r = await proxyAssistant(a, req(), "/api/verwaltung/defaults", "?x=1");
    expect([r.status, await r.json(), r.headers.get("set-cookie")]).toEqual([200, { a: 1 }, null]);
    expect(seen.path).toBe("/api/verwaltung/defaults?x=1");
    expect(seen.body).toBe('{"voice":"anna"}');
    expect(seen.h["x-assistant-app"]).toBe(SECRET);
    for (const k of ["cookie", "authorization", "cf-access-jwt-assertion", "origin"]) expect(seen.h[k]).toBeUndefined();
    status = 401;
    expect((await proxyAssistant(a, req(), "/x", "")).status).toBe(502);
    status = 400;
    expect((await proxyAssistant(a, req(), "/x", "")).status).toBe(400);
  } finally { up.stop(true); }
  expect((await proxyAssistant({ url: "http://127.0.0.1:1", secret: SECRET }, new Request("https://app/x"), "/x", "")).status).toBe(502);
});
test("Durch den echten Server: ohne Schalter 404, fremde Herkunft abgelehnt, Gespräch in beide Richtungen", async () => {
  const home = mkdtempSync(join(tmpdir(), "asst-e2e-")), state = join(home, "state");
  const up = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(r, s) { if (new URL(r.url).pathname === "/ws") return s.upgrade(r) ? undefined : new Response("", { status: 400 }); return Response.json({ secret: r.headers.get("x-assistant-app") === SECRET }); },
    websocket: { message(ws, m) { ws.send(typeof m === "string" ? "echo " + m : m); } } });
  writeFileSync(join(home, "geheim"), SECRET);
  const free = Bun.serve({ port: 0, fetch: () => new Response("") }); const port = free.port!; free.stop(true);
  const base = "http://127.0.0.1:" + port;
  const app = Bun.spawn([process.execPath, join(import.meta.dir, "../server/main.ts")], { stdout: "ignore", stderr: "ignore", env: { PATH: process.env.PATH, HOME: home, PORT: String(port), HERDR_APP_STATE: state, HERDR_APP_ORIGIN: base, HERDR_APP_AUTH: "none", HERDR_APP_ASSISTANT_URL: "http://127.0.0.1:" + up.port, HERDR_APP_ASSISTANT_SECRET_FILE: join(home, "geheim") } });
  try {
    for (let i = 0; i < 100 && !(await fetch(base + "/api/health").then(r => r.ok, () => false)); i++) await Bun.sleep(100);
    const h = { origin: base, "x-herdr-app": "1", "content-type": "application/json" };
    expect((await fetch(base + "/assistant/api/state")).status).toBe(404);
    expect((await (await fetch(base + "/api/state")).json()).assistant).toBeNull();
    const f = await (await fetch(base + "/api/settings/features", { method: "PUT", headers: h, body: '{"assistant":true}' })).json();
    expect([f.features.assistant, f.avail.assistant]).toEqual([true, true]);
    expect((await (await fetch(base + "/api/state")).json()).assistant).toEqual({ url: "http://127.0.0.1:" + up.port });
    expect(await (await fetch(base + "/assistant/api/state")).json()).toEqual({ secret: true });
    expect((await fetch(base + "/assistant/api/defaults", { method: "PATCH", headers: { ...h, origin: "https://boese.example" }, body: "{}" })).status).toBe(403);
    expect((await fetch(base + "/assistant/api/defaults", { method: "PATCH", headers: { origin: base }, body: "{}" })).status).toBe(403);
    expect((await fetch(base + "/assistant/face.js")).headers.get("content-type")).toContain("javascript");
    const bad = new WebSocket(base.replace("http", "ws") + "/assistant/ws", { headers: { origin: "https://boese.example" } } as any);
    expect(await new Promise<string>(ok => { bad.onopen = () => ok("offen"); bad.onclose = bad.onerror = () => ok("zu"); })).toBe("zu");
    const ws = new WebSocket(base.replace("http", "ws") + "/assistant/ws", { headers: { origin: base } } as any); ws.binaryType = "arraybuffer";
    const got: any[] = []; ws.onmessage = e => got.push(typeof e.data === "string" ? e.data : e.data.byteLength);
    await new Promise<void>(ok => { ws.onopen = () => ok(); });
    ws.send("hallo"); ws.send(new Int16Array(320));
    for (let i = 0; i < 100 && got.length < 2; i++) await Bun.sleep(10);
    expect(got).toEqual(["echo hallo", 640]);
    ws.close();
  } finally { app.kill(); up.stop(true); }
}, 30000);
