// Übernehmen von MCP-Servern mit eigener Anmeldung (OAuth beim Agent): die App nimmt die Anmeldung nicht mit, also erst fragen
import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { mcpServerRoutes } from "../server/routes/mcpservers.ts";
import { needsSignIn, savedLogin } from "../server/mcpsignin.ts";
import { loadServers } from "../server/mcpservers.ts";
import { startTestServer, type TestServer } from "./helpers/mcptestserver.ts";
import type { Run } from "../server/browserctl.ts";

let state = "", home = "", srv: TestServer | null = null, ran: string[] = [];
const L = "/l/herdr-mcp-bridge";
const DOWN = "http://127.0.0.1:9/mcp";   // niemand hört zu
beforeEach(() => { state = mkdtempSync(join(tmpdir(), "si-s-")); home = mkdtempSync(join(tmpdir(), "si-h-")); ran = []; });
afterEach(() => { srv?.stop(); srv = null; });
const claudeJson = () => join(home, ".claude.json");
const entries = () => JSON.parse(readFileSync(claudeJson(), "utf8")).mcpServers;
const claudeHas = (mcpServers: any) => writeFileSync(claudeJson(), JSON.stringify({ mcpServers }));
// claude mcp add, remove und get auf der Datei nachgebildet
const run: Run = async cmd => {
  ran.push(cmd.join(" "));
  if (cmd[0] !== "claude") return { code: 1, out: "" };
  const j = JSON.parse(readFileSync(claudeJson(), "utf8")), name = cmd[2] === "get" ? cmd[3] : cmd[5];
  if (cmd[2] === "remove") delete j.mcpServers[name];
  if (cmd[2] === "add") j.mcpServers[name] = { type: "stdio", command: cmd[cmd.indexOf("--") + 1], args: cmd.slice(cmd.indexOf("--") + 2) };
  writeFileSync(claudeJson(), JSON.stringify(j));
  return { code: 0, out: cmd[2] === "get" ? JSON.stringify(j.mcpServers[name] || "") : "" };
};
const login = (url: string, extra: any = { accessToken: "geheim" }) => {
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", ".credentials.json"), JSON.stringify({ mcpOAuth: { "x|1": { serverName: "x", serverUrl: url, ...extra } } }));
};
const mk = (kinds: any[] = ["claude", "opencode"]) => mcpServerRoutes({ stateDir: state, home, run, launcher: () => L, kinds: () => kinds, selfUrls: () => [], appPort: 7683 });
const post = async (api: any, path: string, body: any) => {
  const u = "http://x/api/mcp-servers" + path;
  return (await api(new Request(u, { method: "POST", body: JSON.stringify(body) }), new URL(u))).json();
};

test("Import: Server mit Anmeldung bleibt unverändert beim Agent, die übrigen kommen in die App", async () => {
  srv = startTestServer({ token: "nur-mit-anmeldung" });
  const higgs = { type: "http", url: srv.url };
  claudeHas({ higgsfield: higgs, rea: { type: "stdio", command: "rea", args: ["mcp"] } });
  const r = await post(mk(), "/import", { names: ["higgsfield", "rea"] });
  expect(r).toEqual({ imported: ["rea"], signIn: ["higgsfield"] });
  expect(entries().higgsfield).toEqual(higgs);
  expect(ran.some(c => c.includes("higgsfield"))).toBe(false);
  expect(loadServers(state).map(s => s.name)).toEqual(["rea"]);
  expect(JSON.parse(readFileSync(join(home, ".config/opencode/opencode.json"), "utf8")).mcp.higgsfield).toBeUndefined();
  expect(existsSync(join(state, "mcp-secrets", "higgsfield"))).toBe(false);
});

test("Import: mit force ausdrücklich doch übernehmen", async () => {
  srv = startTestServer({ token: "nur-mit-anmeldung" });
  claudeHas({ higgsfield: { type: "http", url: srv.url } });
  expect(await post(mk(), "/import", { names: ["higgsfield"], force: true })).toEqual({ imported: ["higgsfield"], signIn: [] });
  expect(entries().higgsfield.command).toBe(L);
});

test("Import: Server mit festem Token in den Kopfzeilen läuft wie bisher durch", async () => {
  srv = startTestServer({ token: "t1" });
  claudeHas({ obsidian: { type: "http", url: srv.url, headers: { Authorization: "Bearer t1" } } });
  login(srv.url);   // alte Anmeldung stört nicht, der Token reicht
  expect(await post(mk(), "/import", { names: ["obsidian"] })).toEqual({ imported: ["obsidian"], signIn: [] });
});

test("Import: Server nicht erreichbar, aber eine gespeicherte Anmeldung gibt es: lieber fragen", async () => {
  claudeHas({ higgsfield: { type: "http", url: DOWN }, offen: { type: "http", url: DOWN + "2" } });
  login(DOWN);
  expect(await post(mk(), "/import", { names: ["higgsfield", "offen"] })).toEqual({ imported: ["offen"], signIn: ["higgsfield"] });
});

test("Einzeln übernehmen: Eintrag des Agents bleibt, bis der Nutzer zustimmt, für jede Agent-Art", async () => {
  srv = startTestServer({ token: "nur-mit-anmeldung" });
  const own = { type: "http", url: srv.url }, f = join(home, ".config/opencode/opencode.json");
  claudeHas({ higgsfield: own });
  mkdirSync(join(home, ".config/opencode"), { recursive: true });
  const raw = JSON.stringify({ mcp: { higgsfield: { type: "remote", url: srv.url } } });
  writeFileSync(f, raw);
  const api = mk();
  await post(api, "", { name: "higgsfield", type: "remote", url: srv.url, agents: { claude: true, opencode: true } });
  for (const kind of ["claude", "opencode"]) {
    const r = await post(api, "/higgsfield/takeover", { kind });
    expect(r.signIn).toBe(true);
    expect(r.state).toBe("belegt");
  }
  expect(entries().higgsfield).toEqual(own);
  expect(readFileSync(f, "utf8")).toBe(raw);
  const r = await post(api, "/higgsfield/takeover", { kind: "claude", force: true });
  expect(r.state).toBe("eingetragen");
  expect(r.signIn).toBeUndefined();
  expect(entries().higgsfield.command).toBe(L);
});

test("needsSignIn: lokale Server nie, offene nicht, hängende Server halten nicht auf", async () => {
  expect(await needsSignIn(home, { type: "local", command: "rea" }, {})).toBe(false);
  srv = startTestServer({});
  expect(await needsSignIn(home, { type: "remote", url: srv.url }, {})).toBe(false);
  const hang = (() => new Promise(() => {})) as any;
  const t = Date.now();
  expect(await needsSignIn(home, { type: "remote", url: DOWN }, {}, { fetchFn: hang, ms: 100 })).toBe(false);
  expect(Date.now() - t).toBeLessThan(2000);
});

test("savedLogin: nur dieselbe Adresse mit Schlüssel zählt, kaputte Datei stört nicht", () => {
  expect(savedLogin(home, DOWN)).toBe(false);
  login(DOWN);
  expect(savedLogin(home, DOWN)).toBe(true);
  expect(savedLogin(home, DOWN + "/")).toBe(true);
  expect(savedLogin(home, "https://example.org/mcp")).toBe(false);
  login(DOWN, { clientId: "nur registriert", accessToken: "" });
  expect(savedLogin(home, DOWN)).toBe(false);
  writeFileSync(join(home, ".claude", ".credentials.json"), "{kaputt");
  expect(savedLogin(home, DOWN)).toBe(false);
});
