import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { mcpServerRoutes } from "../server/routes/mcpservers.ts";
import { loadServers, readSecretHeaders } from "../server/mcpservers.ts";
import { startTestServer, type TestServer } from "./helpers/mcptestserver.ts";
import type { Run } from "../server/browserctl.ts";

let state = "", home = "", srv: TestServer | null = null;
const L = "/l/herdr-mcp-bridge";
beforeEach(() => { state = mkdtempSync(join(tmpdir(), "mr-s-")); home = mkdtempSync(join(tmpdir(), "mr-h-")); });
afterEach(() => { srv?.stop(); srv = null; });
const noRun: Run = async () => ({ code: 1, out: "" });
const mk = (kinds: any[] = ["opencode"]) => mcpServerRoutes({ stateDir: state, home, run: noRun, launcher: () => L, kinds: () => kinds, selfUrls: () => ["https://app.example.org"], appPort: 7683 });
const call = async (api: any, method: string, path: string, body?: any) => {
  const r = await api(new Request("http://x" + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json" } }), new URL("http://x" + path));
  return { status: r?.status, j: r ? await r.json() : null };
};
const oc = () => JSON.parse(readFileSync(join(home, ".config/opencode/opencode.json"), "utf8"));

test("anlegen: Liste, Geheimnis, Eintrag bei eingeschalteten Agents, Antwort ohne Token", async () => {
  const api = mk();
  const r = await call(api, "POST", "/api/mcp-servers", { name: "obsidian", type: "remote", url: "http://192.0.2.1/mcp", token: "geheim", agents: { opencode: true } });
  expect(r.status).toBe(200);
  expect(JSON.stringify(r.j)).not.toContain("geheim");
  expect(loadServers(state)[0]).toMatchObject({ name: "obsidian", managed: { opencode: true } });
  expect(readSecretHeaders(state, "obsidian")).toEqual({ Authorization: "Bearer geheim" });
  expect(oc().mcp.obsidian.command).toEqual([L, "obsidian"]);
  const g = await call(api, "GET", "/api/mcp-servers");
  expect(g.j.servers[0]).toMatchObject({ name: "obsidian", hasSecret: true, state: { opencode: "eingetragen" } });
  expect(g.j.kinds).toEqual(["opencode"]);
});

test("ändern: leeres Token behält, null löscht; Agent aus entfernt den Eintrag", async () => {
  const api = mk();
  await call(api, "POST", "/api/mcp-servers", { name: "obsidian", type: "remote", url: "http://192.0.2.1/mcp", token: "geheim", agents: { opencode: true } });
  await call(api, "PUT", "/api/mcp-servers/obsidian", { name: "obsidian", type: "remote", url: "http://192.0.2.2/mcp", token: "", agents: { opencode: true } });
  expect(readSecretHeaders(state, "obsidian")).toEqual({ Authorization: "Bearer geheim" });
  await call(api, "PUT", "/api/mcp-servers/obsidian", { name: "obsidian", type: "remote", url: "http://192.0.2.2/mcp", token: null, agents: { opencode: false } });
  expect(readSecretHeaders(state, "obsidian")).toEqual({});
  expect(oc().mcp.obsidian).toBeUndefined();
});

test("löschen entfernt Eintrag und Geheimnis", async () => {
  const api = mk();
  await call(api, "POST", "/api/mcp-servers", { name: "obsidian", type: "remote", url: "http://192.0.2.1/mcp", token: "geheim", agents: { opencode: true } });
  expect((await call(api, "DELETE", "/api/mcp-servers/obsidian")).status).toBe(200);
  expect(loadServers(state)).toEqual([]);
  expect(oc().mcp.obsidian).toBeUndefined();
  expect(existsSync(join(state, "mcp-secrets", "obsidian"))).toBe(false);
});

test("Selbstbezug und unbekannter Server", async () => {
  const api = mk();
  expect((await call(api, "POST", "/api/mcp-servers", { name: "x", type: "remote", url: "https://app.example.org/mcp", agents: {} })).status).toBe(400);
  expect((await call(api, "DELETE", "/api/mcp-servers/gibtsnicht")).status).toBe(404);
});

test("Prüfen: erreichbar mit Anzahl Werkzeuge, sonst Fehlertext", async () => {
  srv = startTestServer({ token: "t1" });
  const api = mk([]);
  await call(api, "POST", "/api/mcp-servers", { name: "t", type: "remote", url: srv.url, token: "t1", agents: {} });
  expect((await call(api, "POST", "/api/mcp-servers/t/check")).j.health).toMatchObject({ ok: true, tools: 2 });
  await call(api, "PUT", "/api/mcp-servers/t", { name: "t", type: "remote", url: srv.url, token: "falsch", agents: {} });
  const h = (await call(api, "POST", "/api/mcp-servers/t/check")).j.health;
  expect(h.ok).toBe(false);
  expect(h.error).toContain("401");
});

test("Übernahme aus Claude Code: Vorschlag in GET, Import legt Server an", async () => {
  const hf = join(home, "hdr"); writeFileSync(hf, "Authorization: Bearer abc\n");
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ mcpServers: {
    obsidian: { type: "stdio", command: "uv", args: ["--url", "http://192.0.2.12/mcp", "--header-file", hf] },
    rea: { type: "stdio", command: "rea", args: ["mcp"] } } }));
  const api = mk();
  expect((await call(api, "GET", "/api/mcp-servers")).j.importable.sort()).toEqual(["obsidian", "rea"]);
  await call(api, "POST", "/api/mcp-servers/import", { names: ["obsidian"] });
  expect(loadServers(state).map(s => s.name)).toEqual(["obsidian"]);
  expect(existsSync(join(state, "mcp-secrets", "rea"))).toBe(false);
  expect(oc().mcp.obsidian.command).toEqual([L, "obsidian"]);
  expect((await call(api, "GET", "/api/mcp-servers")).j.importable).toEqual(["rea"]);
});

test("syncAll trägt bei neu eingeschalteter Agent-Art nach, ausgeschaltete Art bleibt unberührt", async () => {
  let kinds: any[] = [];
  const api = mcpServerRoutes({ stateDir: state, home, run: noRun, launcher: () => L, kinds: () => kinds, selfUrls: () => [], appPort: 7683 });
  await call(api, "POST", "/api/mcp-servers", { name: "obsidian", type: "remote", url: "http://192.0.2.1/mcp", agents: { opencode: true } });
  expect(existsSync(join(home, ".config/opencode/opencode.json"))).toBe(false);
  kinds = ["opencode"]; await api.syncAll();
  expect(oc().mcp.obsidian).toBeDefined();
  kinds = []; await api.syncAll();
  expect(oc().mcp.obsidian).toBeDefined();
  await call(api, "POST", "/api/mcp-servers/remove-kind", { kind: "opencode" });
  expect(oc().mcp.obsidian).toBeUndefined();
});

test("Fix: POST mit managed überschreibt keinen fremden Eintrag", async () => {
  mkdirSync(join(home, ".config/opencode"), { recursive: true });
  const raw = JSON.stringify({ mcp: { obsidian: { type: "local", command: ["fremd"] } } });
  writeFileSync(join(home, ".config/opencode/opencode.json"), raw);
  const r = await call(mk(), "POST", "/api/mcp-servers", { name: "obsidian", type: "remote", url: "http://192.0.2.1/mcp", agents: { opencode: true }, managed: { opencode: true } });
  expect(r.j.state.opencode).toBe("belegt");
  expect(readFileSync(join(home, ".config/opencode/opencode.json"), "utf8")).toBe(raw);
});

test("Fix: Ändern eines lokalen Servers ohne env behält env und secretEnv", async () => {
  const api = mk([]);
  await call(api, "POST", "/api/mcp-servers", { name: "rea", type: "local", command: "rea", args: ["mcp"], env: { A: "1" }, secretEnv: ["K"], agents: {} });
  await call(api, "PUT", "/api/mcp-servers/rea", { name: "rea", type: "local", command: "rea", args: ["mcp", "--x"], agents: {} });
  expect(loadServers(state)[0]).toMatchObject({ args: ["mcp", "--x"], env: { A: "1" }, secretEnv: ["K"] });
});

test("Fix: beschädigte Liste wird nicht überschrieben", async () => {
  writeFileSync(join(state, "mcp-servers.json"), "{kaputt");
  const api = mk();
  await api.syncAll();
  expect(readFileSync(join(state, "mcp-servers.json"), "utf8")).toBe("{kaputt");
  expect((await call(api, "POST", "/api/mcp-servers", { name: "x", type: "remote", url: "http://192.0.2.1/mcp", agents: {} })).status).toBe(409);
});
