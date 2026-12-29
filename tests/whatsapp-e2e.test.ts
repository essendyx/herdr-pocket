// WhatsApp Ende zu Ende im echten Server: Vorgabe aus, einschalten, Agent-Schnittstelle nur mit Token. Ohne Kopplung geht nichts ins Netz.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

let home1 = "";
const t = appServer({ kinds: ["claude"], before(home) { home1 = home; } });
beforeAll(async () => { await t.start(); }, 30000);
afterAll(t.stop);

test("Einschalten startet den Prozess, Agents dürfen lesen, aber nichts freigeben, Ausschalten beendet ihn", async () => {
  expect((await t.api("GET", "/api/whatsapp")).body).toEqual({ on: false });
  expect((await t.api("GET", "/api/health/whatsapp")).body).toEqual({ ok: true, status: "OK", state: "disabled" });
  expect((await t.api("PUT", "/api/whatsapp", { on: true })).body).toEqual({ on: true });
  expect((await t.api("GET", "/api/whatsapp")).body).toMatchObject({ on: true, state: "off", drafts: [] });
  expect(JSON.parse(readFileSync(join(home1, "state", "features.json"), "utf8")).whatsapp).toBe(true);
  expect((await t.api("GET", "/api/health/whatsapp"))).toEqual({ status: 200, body: { ok: true, status: "OK", state: "not paired" } });
  const base = t.url();
  const agent = async (op: string, token?: string) => { const r = await fetch(base + "/api/agent/whatsapp/" + op, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-herdr-agent-token": token } : {}) }, body: "{}" }); return { status: r.status, body: await r.json() as any }; };
  const token = readFileSync(join(home1, "state", "agent-token"), "utf8").trim();
  expect((await agent("status")).status).toBe(401);
  expect((await agent("status", token)).body).toMatchObject({ state: "off" });
  for (const op of ["ask", "confirm", "register", "register-options", "view", "unlink"]) expect((await agent(op, token)).status).toBe(404);
  await t.api("PUT", "/api/whatsapp", { on: false });
  expect((await agent("status", token)).status).toBe(409);
}, 20000);
