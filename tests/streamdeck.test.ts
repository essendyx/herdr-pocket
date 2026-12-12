import { test, expect } from "bun:test";
import { mkdtempSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ensureStreamdeckToken, streamdeckAuthOk, streamdeckAllowed } from "../server/streamdeck.ts";

test("ensureStreamdeckToken: einmal erzeugt, nur für den Dienst lesbar, bleibt gleich", () => {
  const d = mkdtempSync(join(tmpdir(), "deck-"));
  const t = ensureStreamdeckToken(d);
  expect(t).toMatch(/^[\w-]{40,}$/);
  expect(statSync(join(d, "streamdeck-token")).mode & 0o777).toBe(0o600);
  expect(ensureStreamdeckToken(d)).toBe(t);
});

test("streamdeckAuthOk: nur vom selben Rechner und nur mit dem richtigen Token", () => {
  const r = (h: Record<string, string>) => new Request("http://127.0.0.1/api/streamdeck/state", { headers: h });
  expect(streamdeckAuthOk(r({ "x-herdr-streamdeck-token": "abc" }), "abc", "127.0.0.1")).toBe(true);
  expect(streamdeckAuthOk(r({ "x-herdr-streamdeck-token": "abc" }), "abc", "::ffff:127.0.0.1")).toBe(true);
  expect(streamdeckAuthOk(r({ "x-herdr-streamdeck-token": "abc" }), "abc", "192.168.1.9")).toBe(false);
  expect(streamdeckAuthOk(r({ "x-herdr-streamdeck-token": "abd" }), "abc", "127.0.0.1")).toBe(false);
  expect(streamdeckAuthOk(r({}), "abc", "127.0.0.1")).toBe(false);
  expect(streamdeckAuthOk(r({ "x-herdr-streamdeck-token": "abc" }), "abc", "192.168.1.9", ["192.168.1.9"])).toBe(true);
  expect(streamdeckAuthOk(r({ "x-herdr-streamdeck-token": "abc" }), "abc", "192.168.1.8", ["192.168.1.9"])).toBe(false);
  expect(streamdeckAuthOk(r({ "x-herdr-streamdeck-token": "abc", "cf-connecting-ip": "1.2.3.4" }), "abc", "127.0.0.1")).toBe(false);
});

test("streamdeckAllowed: nur Zustand und Agent-Bedienung, keine Einstellungen oder Backups", () => {
  for (const p of ["/api/state", "/api/projects", "/api/brief", "/api/costs", "/api/snippets"]) {
    expect(streamdeckAllowed("GET", p)).toBe(true);
  }
  for (const p of [
    "/api/agents",
    "/api/agents/w8:p3/prompt",
    "/api/agents/w8:p3/answer",
    "/api/agents/w8:p3/end",
    "/api/agents/w8:p3/restart",
    "/api/panes/w8:p3/keys",
    "/api/brief/seen",
    "/api/seen"
  ]) {
    expect(streamdeckAllowed("POST", p)).toBe(true);
  }
  for (const p of ["/api/settings", "/api/update/apply", "/api/backup/export", "/api/auth/password", "/api/agents/w8/answer/extra"]) {
    expect(streamdeckAllowed("GET", p) || streamdeckAllowed("POST", p)).toBe(false);
  }
  // Falsche Methode zählt nicht
  expect(streamdeckAllowed("DELETE", "/api/agents")).toBe(false);
  expect(streamdeckAllowed("POST", "/api/state")).toBe(false);
});
