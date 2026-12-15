// Web-Oberfläche: Einstellungen, MCP-Server für die Agents. Server-Attrappe in helpers/web.ts
import { test, expect, afterEach } from "bun:test";
import { openSettings, calls, fake, useWebServer } from "./helpers/web.ts";

useWebServer();

afterEach(() => { fake.MCPS = null; });
const tick = (ms = 80) => new Promise(r => setTimeout(r, ms));
const MCPS = { kinds: ["claude", "codex"], importable: ["rea"], servers: [
  { name: "obsidian", type: "remote", url: "http://192.0.2.12:8110/obsidian/mcp", agents: { claude: true, codex: true }, managed: { claude: true }, hasSecret: true,
    state: { claude: "eingetragen", codex: "belegt" }, health: { ok: true, tools: 9, at: 1 } },
  { name: "paperless", type: "remote", url: "http://192.0.2.12:8110/paperless/mcp", agents: { claude: true }, managed: {}, hasSecret: false,
    state: { claude: "fehlt", codex: "fehlt" }, health: { ok: false, error: "HTTP 401", at: 1 } },
] };

test("MCP-Server: Liste mit Zustand je Agent, Übernehmen, Hinweis zum Neustart", async () => {
  fake.MCPS = MCPS;
  const w = await openSettings(); await tick();
  const d = w.document;
  const g = d.getElementById("mcpsGroup")!;
  expect(g.textContent).toContain("obsidian");
  expect(g.textContent).toContain("9 Werkzeuge");
  expect(g.textContent).toContain("nicht erreichbar: HTTP 401");
  expect(g.textContent).toContain("Name belegt");
  expect(g.textContent).toContain("Laufende Agents sehen Änderungen erst beim nächsten Start");
  expect(g.textContent).toContain("In Claude Code gefunden");
  expect(g.textContent).not.toContain("geheim");
  calls.length = 0;
  (d.querySelector('[data-mcps-take="obsidian"][data-kind="codex"]') as any).click(); await tick();
  expect(calls.find(c => c.p === "/api/mcp-servers/obsidian/takeover")!.body).toEqual({ kind: "codex" });
  calls.length = 0;
  (d.querySelector("[data-mcps-import]") as any).click(); await tick();
  expect(calls.find(c => c.p === "/api/mcp-servers/import")!.body).toEqual({ names: ["rea"] });
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: neu anlegen ohne Token schickt kein Token, Schalter je Agent, Löschen erst beim zweiten Tippen", async () => {
  fake.MCPS = MCPS;
  const w = await openSettings(); await tick();
  const d = w.document;
  (d.querySelector("[data-mcps-new]") as any).click(); await tick(20);
  (d.getElementById("mcpsName") as any).value = "neu";
  (d.getElementById("mcpsUrl") as any).value = "http://192.0.2.5/mcp";
  calls.length = 0;
  (d.querySelector("[data-mcps-save]") as any).click(); await tick();
  const post = calls.find(c => c.m === "POST" && c.p === "/api/mcp-servers")!.body;
  expect(post).toEqual({ name: "neu", type: "remote", url: "http://192.0.2.5/mcp", agents: { claude: true, codex: true } });
  calls.length = 0;
  (d.querySelector('[data-mcps-agent="paperless"][data-kind="codex"]') as any).click(); await tick();
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/paperless")!.body).toEqual({ name: "paperless", type: "remote", url: "http://192.0.2.12:8110/paperless/mcp", agents: { claude: true, codex: true } });
  calls.length = 0;
  (d.querySelector('[data-mcps-del="paperless"]') as any).click(); await tick(20);
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  expect(d.querySelector('[data-mcps-del="paperless"]')!.textContent).toContain("Wirklich");
  (d.querySelector('[data-mcps-del="paperless"]') as any).click(); await tick();
  expect(calls.some(c => c.m === "DELETE" && c.p === "/api/mcp-servers/paperless")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

const LOCAL = { kinds: ["claude", "codex"], importable: [], servers: [
  { name: "rea", type: "local", command: "rea", args: ["mcp", "--titel mit leer"], env: { A: "***" }, secretEnv: ["K"], agents: { claude: true }, managed: { claude: true }, hasSecret: true, state: { claude: "eingetragen", codex: "fehlt" } },
  { name: "obsidian", type: "remote", url: "http://192.0.2.12/mcp", agents: { claude: true }, managed: {}, hasSecret: true, state: { claude: "fehlt", codex: "fehlt" } },
] };

test("Fix: lokaler Server, Argumente je Zeile, Variablen nur wenn ausgefüllt, Schalter ohne env", async () => {
  fake.MCPS = LOCAL;
  const w = await openSettings(); await tick();
  const d = w.document;
  (d.querySelector('[data-mcps-edit="rea"]') as any).click(); await tick(20);
  expect((d.getElementById("mcpsArgs") as any).value).toBe("mcp\n--titel mit leer");
  (d.getElementById("mcpsSecret") as any).value = "K=neu";
  calls.length = 0;
  (d.querySelector("[data-mcps-save]") as any).click(); await tick();
  const b = calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/rea")!.body;
  expect(b.args).toEqual(["mcp", "--titel mit leer"]);
  expect(b.env).toBeUndefined();
  expect(b.secretEnv).toEqual(["K"]);
  expect(b.secretEnvValues).toEqual({ K: "neu" });
  calls.length = 0;
  (d.querySelector('[data-mcps-agent="rea"][data-kind="codex"]') as any).click(); await tick();
  const t = calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/rea")!.body;
  expect(t.env).toBeUndefined();
  expect(t.secretEnv).toBeUndefined();
  await w.happyDOM.abort(); w.close();
});

test("Fix: Token löschen und Einträge einer Agent-Art entfernen (zweimal tippen)", async () => {
  fake.MCPS = LOCAL;
  const w = await openSettings(); await tick();
  const d = w.document;
  (d.querySelector('[data-mcps-edit="obsidian"]') as any).click(); await tick(20);
  calls.length = 0;
  (d.querySelector("[data-mcps-tokdel]") as any).click(); await tick();
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/obsidian")!.body.token).toBeNull();
  calls.length = 0;
  (d.querySelector('[data-mcps-rmkind="codex"]') as any).click(); await tick(20);
  expect(calls.some(c => c.p === "/api/mcp-servers/remove-kind")).toBe(false);
  (d.querySelector('[data-mcps-rmkind="codex"]') as any).click(); await tick();
  expect(calls.find(c => c.p === "/api/mcp-servers/remove-kind")!.body).toEqual({ kind: "codex" });
  await w.happyDOM.abort(); w.close();
});
