import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { startTestServer, type TestServer } from "./helpers/mcptestserver.ts";
import { saveServers, writeSecretHeaders, writeSecretEnv } from "../server/mcpservers.ts";

const BRIDGE = join(import.meta.dir, "..", "bin", "mcp-bridge.ts");
let state = "", cache = "", srv: TestServer | null = null;
const procs: any[] = [];
beforeEach(() => { state = mkdtempSync(join(tmpdir(), "brst-")); cache = mkdtempSync(join(tmpdir(), "brca-")); });
afterEach(() => { for (const p of procs.splice(0)) try { p.kill(); } catch {} srv?.stop(); srv = null; });

function setup(url: string, token = "geheim1") {
  saveServers(state, [{ name: "t", type: "remote", url, agents: { claude: true }, managed: {} }]);
  writeSecretHeaders(state, "t", { Authorization: "Bearer " + token });
}

// Brücke starten, Nachrichten schicken, Antworten zeilenweise lesen
function bridge(args: string[] = ["t"]) {
  const p = Bun.spawn(["bun", BRIDGE, ...args], { stdin: "pipe", stdout: "pipe", stderr: "ignore",
    env: { ...process.env, HERDR_APP_STATE: state, HERDR_MCP_BRIDGE_CACHE: cache, HERDR_MCP_BRIDGE_POLL_MS: "200" } });
  procs.push(p);
  const msgs: any[] = [];
  (async () => {
    const dec = new TextDecoder(); let buf = "";
    for await (const c of p.stdout as any) {
      buf += dec.decode(c, { stream: true });
      let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { msgs.push(JSON.parse(l)); } catch {} }
    }
  })();
  const send = (m: any) => { p.stdin.write(JSON.stringify(m) + "\n"); p.stdin.flush(); };
  const wait = async (pred: (m: any) => boolean, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const m = msgs.find(pred); if (m) return m; await Bun.sleep(20); }
    throw new Error("keine Antwort, bisher: " + JSON.stringify(msgs));
  };
  const req = async (id: number, method: string, params: any = {}) => { send({ jsonrpc: "2.0", id, method, params }); return wait(m => m.id === id); };
  return { p, msgs, send, wait, req };
}
const init = (b: ReturnType<typeof bridge>) => b.req(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })
  .then(r => { b.send({ jsonrpc: "2.0", method: "notifications/initialized" }); return r; });

test("initialize sofort, Werkzeuge aus dem Cache, auch wenn das Backend aus ist", async () => {
  setup("http://127.0.0.1:1/mcp");
  writeFileSync(join(cache, "t.json"), JSON.stringify({ tools: [{ name: "alt", inputSchema: { type: "object" } }] }));
  const b = bridge();
  const r = await init(b);
  expect(r.result.capabilities.tools.listChanged).toBe(true);
  expect((await b.req(2, "tools/list")).result.tools.map((t: any) => t.name)).toEqual(["alt"]);
});

for (const sse of [false, true]) test("Backend erreichbar (" + (sse ? "SSE" : "JSON") + "): Werkzeuge und Aufruf mit Token", async () => {
  srv = startTestServer({ sse, token: "geheim1" });
  setup(srv.url);
  const b = bridge();
  await init(b);
  await b.wait(m => m.method === "notifications/tools/list_changed");
  expect((await b.req(2, "tools/list")).result.tools.map((t: any) => t.name)).toEqual(["eins", "zwei"]);
  const c = await b.req(3, "tools/call", { name: "eins", arguments: {} });
  expect(c.result.content[0].text).toBe("ok eins");
  expect(srv.calls.find(x => x.method === "tools/call").auth).toBe("Bearer geheim1");
});

test("geänderte Werkzeugliste meldet list_changed", async () => {
  srv = startTestServer();
  setup(srv.url);
  const b = bridge();
  await init(b);
  await b.wait(m => m.method === "notifications/tools/list_changed");
  const before = b.msgs.length;
  srv.setTools(["drei"]);
  await b.wait(m => m.method === "notifications/tools/list_changed" && b.msgs.indexOf(m) >= before);
  expect((await b.req(2, "tools/list")).result.tools.map((t: any) => t.name)).toEqual(["drei"]);
});

test("Backend weg beim Aufruf: Werkzeugfehler, Brücke läuft weiter", async () => {
  setup("http://127.0.0.1:1/mcp");
  const b = bridge();
  await init(b);
  const c = await b.req(2, "tools/call", { name: "eins", arguments: {} });
  expect(c.result.isError).toBe(true);
  expect(c.result.content[0].text).toContain("nicht erreichbar");
  expect((await b.req(3, "ping")).result).toEqual({});
});

test("neues Token gilt ohne Neustart, Log ohne Token", async () => {
  srv = startTestServer({ token: "geheim1" });
  setup(srv.url);
  const b = bridge();
  await init(b);
  await b.wait(m => m.method === "notifications/tools/list_changed");
  srv.setToken("geheim2");
  writeSecretHeaders(state, "t", { Authorization: "Bearer geheim2" });
  const c = await b.req(2, "tools/call", { name: "zwei", arguments: {} });
  expect(c.result.content[0].text).toBe("ok zwei");
  expect(readFileSync(join(cache, "t.log"), "utf8")).not.toMatch(/geheim/);
});

test("--local startet den Befehl mit geheimen Variablen", async () => {
  saveServers(state, [{ name: "lok", type: "local", command: "bun", args: ["-e", "console.log(process.env.GEHEIM_X)"], secretEnv: ["GEHEIM_X"], agents: {}, managed: {} }]);
  writeSecretEnv(state, "lok", { GEHEIM_X: "wert42" });
  const p = Bun.spawn(["bun", BRIDGE, "--local", "lok"], { stdout: "pipe", env: { ...process.env, HERDR_APP_STATE: state } });
  expect((await new Response(p.stdout).text()).trim()).toBe("wert42");
  expect(await p.exited).toBe(0);
});
