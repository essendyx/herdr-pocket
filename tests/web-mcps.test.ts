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
