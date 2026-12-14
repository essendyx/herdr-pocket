import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Nachgebaute App: prüft Token, merkt sich die Mitteilungen
const got: any[] = [];
let srv: ReturnType<typeof Bun.serve>;
const dir = mkdtempSync(join(tmpdir(), "mcp-"));
beforeAll(() => {
  writeFileSync(join(dir, "agent-token"), "t".repeat(43) + "\n");
  srv = Bun.serve({ port: 0, async fetch(req) {
    if (req.headers.get("x-herdr-agent-token") !== "t".repeat(43)) return Response.json({ error: "Nicht angemeldet" }, { status: 401 });
    const u = new URL(req.url);
    if (u.pathname === "/api/agent/notify") { got.push(await req.json()); return Response.json({ ok: true, devices: 2 }); }
    if (u.pathname === "/api/agent/backlog") { const b: any = await req.json(); got.push(b); return Response.json({ ok: true, id: "b1", project: b.project || "app" }); }
    if (u.pathname === "/api/agent/end") { const b: any = await req.json(); got.push(b); return Response.json({ ok: true, project: "app" }); }
    if (u.pathname === "/api/agent/agents") return Response.json({ agents: [{ project: "app", kind: "claude", status: "working", cwd: "/p/app" }] });
    return Response.json({ error: "x" }, { status: 404 });
  } });
  process.env.HERDR_APP_URL = "http://127.0.0.1:" + srv.port;
  process.env.HERDR_APP_STATE = dir;
});
afterAll(() => srv.stop(true));

test("MCP: initialize und tools/list", async () => {
  const { handle } = await import("../bin/herdr-mcp.ts");
  const i = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  expect(i.result.serverInfo.name).toBe("herdr");
  const l = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  expect(l.result.tools.map((t: any) => t.name)).toEqual(["notify_user", "list_agents", "end_session", "add_backlog_item"]);
  expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  expect((await handle({ jsonrpc: "2.0", id: 3, method: "unbekannt" })).error.code).toBe(-32601);
});

test("MCP: notify_user schickt die Mitteilung samt Ordner an die App", async () => {
  const { handle } = await import("../bin/herdr-mcp.ts");
  const r = await handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "notify_user", arguments: { message: "Deploy fertig" } } });
  expect(r.result.isError).toBeFalsy();
  expect(r.result.content[0].text).toContain("2 device");
  expect(got.at(-1)).toMatchObject({ message: "Deploy fertig", cwd: process.cwd() });
});

test("MCP: add_backlog_item legt die Aufgabe samt Ordner im Backlog ab", async () => {
  const { handle } = await import("../bin/herdr-mcp.ts");
  const r = await handle({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "add_backlog_item", arguments: { text: "Später: Tests für den Export" } } });
  expect(r.result.isError).toBeFalsy();
  expect(r.result.content[0].text).toBe("Added to the backlog for project app.");
  expect(got.at(-1)).toMatchObject({ text: "Später: Tests für den Export", cwd: process.cwd() });
});

test("MCP: list_agents liefert eine lesbare Liste, falsches Token ergibt einen Fehler statt Absturz", async () => {
  const { handle } = await import("../bin/herdr-mcp.ts");
  const r = await handle({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "list_agents", arguments: {} } });
  expect(r.result.content[0].text).toBe("app (claude, working) in /p/app");
  writeFileSync(join(dir, "agent-token"), "falsch");
  const e = await handle({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "list_agents", arguments: {} } });
  expect(e.result.isError).toBe(true);
  expect(e.result.content[0].text).toContain("Nicht angemeldet");
});

test("MCP: end_session schickt Fazit, eigenes Fenster und Ordner an die App", async () => {
  const { handle } = await import("../bin/herdr-mcp.ts");
  const old = process.env.HERDR_PANE_ID;
  process.env.HERDR_PANE_ID = "w3:p7";
  writeFileSync(join(dir, "agent-token"), "t".repeat(43) + "\n");
  try {
    const r = await handle({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "end_session", arguments: { summary: "Export gebaut, PR #12 gemergt" } } });
    expect(r.result.isError).toBeFalsy();
    expect(r.result.content[0].text).toContain("closes this agent (app)");
    expect(got.at(-1)).toMatchObject({ summary: "Export gebaut, PR #12 gemergt", pane: "w3:p7", cwd: process.cwd() });
  } finally { if (old === undefined) delete process.env.HERDR_PANE_ID; else process.env.HERDR_PANE_ID = old; }
});
