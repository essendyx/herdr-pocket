// Web-Oberfläche: Blatt "Alle MCP-Server der Agents" (web/app/mcpagents.js). Server-Attrappe in helpers/web.ts
import { test, expect, afterEach } from "bun:test";
import { eventually, openSettings, calls, fake, useWebServer } from "./helpers/web.ts";

useWebServer();
afterEach(() => { fake.MCPAGENTS = null; });
const E = (o: any) => ({ kind: "claude", scope: "global", source: "user", type: "remote", target: "https://a.example/mcp", file: "", secret: false, enabled: true, switchable: true, ...o });

test("Blatt: je Agent-Art, schalten, Projekt wählen, Status prüfen", async () => {
  fake.MCPAGENTS = { kinds: ["claude", "codex"], projectNames: ["shop", "blog"], projects: [{ name: "shop", entries: [E({ name: "docs", scope: "project" })] }], entries: [
    E({ name: "docs" }), E({ name: "<b>x</b>", enabled: false, offBy: "global" }), E({ name: "herdr", source: "herdr", switchable: false }),
  ] };
  const w = await openSettings();
  const d = w.document;
  await eventually(() => expect(d.querySelector("[data-mcpagents]")).not.toBeNull());
  (d.querySelector("[data-mcpagents]") as any).click();
  await eventually(() => expect(d.querySelectorAll("#maBody .ma-kind li").length).toBe(3));
  expect([...d.querySelectorAll("#maBody h3")].map((h: any) => h.textContent)).toEqual(["Claude Code", "Codex", "Projekte mit Abweichungen"]);
  expect(d.querySelector("#maBody li b b")).toBeNull();
  const sw = [...d.querySelectorAll("[data-ma-sw]")] as any[];
  expect(sw.map(b => b.getAttribute("aria-checked"))).toEqual(["true", "false", "true"]);
  expect(sw.map(b => b.hasAttribute("disabled"))).toEqual([false, false, true]);
  calls.length = 0;
  sw[0].click();
  await eventually(() => expect(calls.find(c => c.p === "/api/mcp-servers/agents/switch")?.body).toEqual({ name: "docs", kind: "claude", enabled: false }));
  // Projekt mit Abweichung öffnen: dort geschaltet wird nur im Projekt
  await eventually(() => expect(d.querySelector('[data-ma-proj="shop"]')).not.toBeNull());
  (d.querySelector('[data-ma-proj="shop"]') as any).click();
  await eventually(() => expect(calls.some(c => c.p === "/api/mcp-servers/agents?project=shop")).toBe(true));
  await eventually(() => expect((d.getElementById("maProject") as any).value).toBe("shop"));
  calls.length = 0;
  (d.querySelectorAll("[data-ma-sw]")[1] as any).click();
  await eventually(() => expect(calls.find(c => c.p === "/api/mcp-servers/agents/switch")?.body).toEqual({ name: "<b>x</b>", kind: "claude", enabled: true, project: "shop" }));
  fake.MCPAGENTS.entries = [E({ name: "docs", status: "needs_auth" }), E({ name: "wiki", source: "app", status: "connected", tools: 4 })];
  (d.querySelector("[data-ma-check]") as any).click();
  await eventually(() => expect(calls.some(c => c.p === "/api/mcp-servers/agents?project=shop&check=1")).toBe(true));
  await eventually(() => expect(d.getElementById("maBody")!.textContent).toContain("Anmeldung nötig"));
  expect(d.getElementById("maBody")!.textContent).toContain("ok, 4 Werkzeuge");
  await w.happyDOM.abort(); w.close();
});
