import { test, expect } from "bun:test";
import { ownerOf, mainOf, usedDirs, markFree, due, sweep, prune, UNDO_MS, RECHECK_MS, type WtEntry } from "../server/wtstore.ts";

const NOW = 1_800_000_000_000;
const ent = (o: Partial<WtEntry> = {}): WtEntry => ({ name: "feat", dir: "/s/app-feat", branch: "feat", main: "/s/app", created: true, at: NOW - 1e7, freeSince: null, blocked: null, checkedAt: 0, removedAt: null, ...o });

test("ownerOf trennt Präfixe", () => {
  const es = [ent()];
  expect(ownerOf(es, "/s/app")).toBeNull();
  expect(ownerOf(es, "/s/app-feat/web")).toBe(es[0]);
  expect(ownerOf(es, "/s/app-feat")).toBe(es[0]);
  expect(ownerOf(es, "/s/app-feature")).toBeNull();
});

test("ownerOf ignoriert entfernte, mainOf nicht", () => {
  const es = [ent({ removedAt: NOW })];
  expect(ownerOf(es, "/s/app-feat")).toBeNull();
  expect(mainOf(es, "/s/app-feat/x")).toBe("/s/app");
  expect(mainOf(es, "/s/other")).toBeNull();
});

test("usedDirs zählt Unterordner", () => {
  const es = [ent(), ent({ dir: "/s/app-b" })];
  expect([...usedDirs(["/s/app-feat/server", "/s/app"], es)]).toEqual(["/s/app-feat"]);
});

test("markFree setzt frei und belegt", () => {
  const e = ent({ blocked: "x" });
  expect(markFree([e], new Set(), NOW)).toBe(true);
  expect(e.freeSince).toBe(NOW);
  expect(markFree([e], new Set(), NOW + 5)).toBe(false);
  expect(e.freeSince).toBe(NOW);
  expect(markFree([e], new Set([e.dir]), NOW + 10)).toBe(true);
  expect(e.freeSince).toBeNull();
  expect(e.blocked).toBe("x");
});

test("due wartet die Rückgängig-Frist ab", () => {
  expect(due([ent({ freeSince: NOW - 119_000 })], NOW)).toEqual([]);
  expect(due([ent({ freeSince: NOW - UNDO_MS })], NOW)).toHaveLength(1);
  expect(due([ent({ freeSince: null })], NOW)).toEqual([]);
  expect(due([ent({ freeSince: NOW - UNDO_MS, removedAt: NOW })], NOW)).toEqual([]);
});

const ok = { saved: true, ownCommits: 0, reason: null };

test("sweep entfernt Gesichertes", async () => {
  const e = ent({ freeSince: NOW - UNDO_MS });
  let removed = 0;
  const ch = await sweep([e], NOW, { check: async () => ok, remove: async () => { removed++; } });
  expect(ch).toBe(true);
  expect(e.removedAt).toBe(NOW);
  expect(removed).toBe(1);
});

test("sweep lässt Ungesichertes stehen und prüft nach RECHECK_MS erneut", async () => {
  const e = ent({ freeSince: NOW - UNDO_MS });
  let checks = 0, removed = 0;
  const d = { check: async () => { checks++; return { saved: false, ownCommits: 2, reason: "2 Commits nicht gepusht" }; }, remove: async () => { removed++; } };
  await sweep([e], NOW, d);
  expect(e.blocked).toBe("2 Commits nicht gepusht");
  expect(e.removedAt).toBeNull();
  expect(removed).toBe(0);
  expect(await sweep([e], NOW + 300_000, d)).toBe(false);
  expect(checks).toBe(1);
  await sweep([e], NOW + RECHECK_MS, d);
  expect(checks).toBe(2);
});

test("sweep bei Fehler", async () => {
  const e = ent({ freeSince: NOW - UNDO_MS });
  await sweep([e], NOW, { check: async () => { throw new Error("boom"); }, remove: async () => {} });
  expect(e.blocked).toBe("Prüfung fehlgeschlagen");
  expect(e.removedAt).toBeNull();
  const f = ent({ freeSince: NOW - UNDO_MS });
  await sweep([f], NOW, { check: async () => ok, remove: async () => { throw new Error("x"); } });
  expect(f.blocked).toBe("Prüfung fehlgeschlagen");
  expect(f.removedAt).toBeNull();
});

test("prune wirft entfernte Einträge nach 90 Tagen raus", () => {
  const d = 86_400_000;
  const es = [ent({ removedAt: NOW - 91 * d }), ent({ removedAt: NOW - 89 * d }), ent()];
  expect(prune(es, NOW)).toHaveLength(2);
});
