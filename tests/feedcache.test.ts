import { test, expect } from "bun:test";
import { FeedCache } from "../server/feedcache.ts";

test("FeedCache: gleiche Datei mit gleicher Änderungszeit kommt aus dem Zwischenspeicher", () => {
  const c = new FeedCache<string>();
  c.set("w1:p1", "claude|/p|alt", 1000, "Verlauf alt");
  expect(c.get("w1:p1", "claude|/p|alt", 1000)).toEqual({ info: "Verlauf alt" });
  expect(c.get("w1:p1", "claude|/p|alt", 1001)).toBeUndefined();
});

test("FeedCache: nach /clear hat die neue Datei oft dieselbe Änderungszeit, trotzdem neu lesen", () => {
  // Claude schreibt beim /clear die letzte Zeile der alten und die erste der neuen Datei im selben Zeittakt
  const c = new FeedCache<string>();
  c.set("w1:p1", "claude|/p|alt", 1797200539938, "Verlauf alt");
  expect(c.get("w1:p1", "claude|/p|neu", 1797200539938)).toBeUndefined();
});

test("FeedCache: Map für keepOnly, Einträge je Pane", () => {
  const c = new FeedCache<string>();
  c.set("w1:p1", "a", 1, "x"); c.set("w1:p1", "b", 2, "y");
  expect([...c.map.keys()]).toEqual(["w1:p1"]);
});
