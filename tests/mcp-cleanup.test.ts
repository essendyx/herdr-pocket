// Aufräumen erledigter Agents (server/mcpcleanup.ts): Auswahl und Gründe, automatisches Aufräumen nach Leerlauf
import { test, expect } from "bun:test";
import { pickCleanup, autoPick, autoCloseOf, type CleanCand } from "../server/mcpcleanup.ts";

const M = 60_000, NOW = 1_000 * M;
const c = (o: Partial<CleanCand>): CleanCand => ({ id: "x", project: "p", kind: "claude", title: "", status: "done", waiting: false, queued: 0, idleSince: NOW - 120 * M, ...o });
const AGENTS = [
  c({ id: "fertig", project: "shop", origin: "mcp" }),
  c({ id: "frisch", project: "shop", idleSince: NOW - 2 * M }),
  c({ id: "fragt", status: "blocked", waiting: true }),
  c({ id: "versteckt", status: "done", waiting: true }),
  c({ id: "arbeitet", status: "working" }),
  c({ id: "schlange", queued: 2 }),
  c({ id: "untaetig", status: "idle", project: "api" }),
];

test("pickCleanup: nur Fertiges, das ruhig ist; Gründe für den Rest", () => {
  const r = pickCleanup(AGENTS, { now: NOW, minIdleMs: 5 * M, includeIdle: false, onlyMcp: false });
  expect(r.close.map(a => a.id)).toEqual(["fertig"]);
  expect(Object.fromEntries(r.keep.map(k => [k.a.id, k.why]))).toEqual({
    frisch: "active 2 min ago", fragt: "waits for the user", versteckt: "waits for the user", arbeitet: "is working",
    schlange: "has 2 queued messages", untaetig: "idle, not finished (include_idle closes it too)",
  });
  expect(pickCleanup(AGENTS, { now: NOW, minIdleMs: 0, includeIdle: true, onlyMcp: false }).close.map(a => a.id)).toEqual(["fertig", "frisch", "untaetig"]);
  expect(pickCleanup(AGENTS, { now: NOW, minIdleMs: 0, includeIdle: true, onlyMcp: false, project: "API" }).close.map(a => a.id)).toEqual(["untaetig"]);
  const mcp = pickCleanup(AGENTS, { now: NOW, minIdleMs: 0, includeIdle: true, onlyMcp: true });
  expect(mcp.close.map(a => a.id)).toEqual(["fertig"]);
  expect(mcp.keep.find(k => k.a.id === "untaetig")?.why).toBe("not started via remote control");
});

test("autoPick: aus bei 0, nur fertige, Umfang mcp oder alle", () => {
  expect(autoCloseOf(undefined)).toEqual({ hours: 0, scope: "mcp" });
  expect(autoCloseOf({ hours: 5, scope: "all" })).toEqual({ hours: 0, scope: "all" });
  expect(autoCloseOf({ hours: 1, scope: "x" })).toEqual({ hours: 1, scope: "mcp" });
  expect(autoPick(AGENTS, { hours: 0, scope: "all" }, NOW)).toEqual([]);
  expect(autoPick(AGENTS, { hours: 1, scope: "mcp" }, NOW).map(a => a.id)).toEqual(["fertig"]);
  expect(autoPick(AGENTS, { hours: 1, scope: "all" }, NOW).map(a => a.id)).toEqual(["fertig"]);
  expect(autoPick(AGENTS, { hours: 3, scope: "all" }, NOW)).toEqual([]);
});
