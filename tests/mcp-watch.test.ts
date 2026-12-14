// Push mit Fazit (server/mcpwatch.ts): Wachen anlegen, auslösen, aufräumen, Fazit kürzen
import { test, expect } from "bun:test";
import { addWatch, watchOf, watchFires, afterFire, pruneWatches, cleanWatches, fazit, type Watch } from "../server/mcpwatch.ts";

const H = 3_600_000;
const w = (pane: string, at = 0): Watch => ({ pane, project: "p", at });

test("Wachen: ersetzen, auslösen bei fertig oder wartet, danach erledigt", () => {
  let l = addWatch([], w("a"));
  l = addWatch(l, w("b"));
  l = addWatch(l, w("b", 5));
  expect(l.map(x => [x.pane, x.at])).toEqual([["b", 5], ["a", 0]]);
  expect(watchFires(watchOf(l, "a"), "done")).toBe(true);
  expect(watchFires(watchOf(l, "a"), "blocked")).toBe(true);
  expect(watchFires(watchOf(l, "a"), "working")).toBe(false);
  expect(watchFires(watchOf(l, "a"), "idle")).toBe(false);
  expect(watchFires(undefined, "done")).toBe(false);
  expect(afterFire(l, watchOf(l, "a")!).map(x => x.pane)).toEqual(["b"]);
});

test("pruneWatches: verschwundene Agents und abgelaufene Wachen, sonst dasselbe Objekt", () => {
  const l = [w("a", 0), w("b", 20 * H), w("c", 0)];
  expect(pruneWatches(l, new Set(["a", "b", "c"]), H)).toBe(l);
  expect(pruneWatches(l, new Set(["a", "b"]), H).map(x => x.pane)).toEqual(["a", "b"]);
  expect(pruneWatches(l, new Set(["a", "b", "c"]), 25 * H).map(x => x.pane)).toEqual(["b"]);
  expect(cleanWatches([w("a"), { pane: "x", project: "p" }, null])).toEqual([w("a")]);
});

test("fazit: Zeilen ohne Markdown, höchstens vier, gekürzt", () => {
  expect(fazit(["- **Aufgabe:** Checkout bauen", "", "* Erledigt, `bun test` grün", "PR: https://x/1"])).toBe("Aufgabe: Checkout bauen\nErledigt, bun test grün\nPR: https://x/1");
  expect(fazit(["a", "b", "c", "d", "e"])).toBe("a\nb\nc\nd");
  const long = fazit(["x".repeat(300)]);
  expect(long.length).toBe(240);
  expect(long.endsWith("…")).toBe(true);
});
