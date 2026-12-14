import { test, expect } from "bun:test";
import { parsePrRef, PrRefError, prTag, cleanAfter, dueAfter, prStateOf, afterView, AFTER_TTL_MS, type AfterItem } from "../server/mcpafter.ts";

test("parsePrRef: URL, owner/repo#n, #n im Repository des Projekts; Fehler sonst", () => {
  expect(parsePrRef("https://github.com/a/b/pull/12/files", null)).toEqual({ repo: "a/b", number: 12 });
  expect(parsePrRef(" a/b.c#7 ", null)).toEqual({ repo: "a/b.c", number: 7 });
  expect(parsePrRef("#3", "x/y")).toEqual({ repo: "x/y", number: 3 });
  expect(parsePrRef("3", "x/y")).toEqual({ repo: "x/y", number: 3 });
  expect(() => parsePrRef("#3", null)).toThrow(PrRefError);
  expect(() => parsePrRef("https://gitlab.com/a/b/pull/1", "x/y")).toThrow("after_pr: use");
  expect(() => parsePrRef("", "x/y")).toThrow(PrRefError);
  expect(prTag({ repo: "a/b", number: 5 })).toBe("a/b#5");
});

const it = (id: string, number: number, created = 0, start = true): AfterItem => ({ id, pr: { repo: "a/b", number }, created,
  ...(start ? { start: { project: "p", kind: "claude", prompt: "Los", autonomous: true } } : { message: { agent: "w1:p1", project: "p", text: "Weiter" } }) });

test("dueAfter: gemergt ausführen, geschlossen oder abgelaufen verwerfen, sonst warten", () => {
  const st: Record<number, any> = { 1: "merged", 2: "closed", 3: "open", 4: "unknown" };
  const d = dueAfter([it("a", 1), it("b", 2), it("c", 3, 10), it("d", 4, 0), it("e", 3, 0)], p => st[p.number], AFTER_TTL_MS + 5);
  expect(d.run.map(x => x.id)).toEqual(["a"]);
  expect(d.dropped.map(x => [x.item.id, x.why])).toEqual([["b", "closed"], ["d", "expired"], ["e", "expired"]]);
  expect(d.keep.map(x => x.id)).toEqual(["c"]);
});

test("cleanAfter, prStateOf, afterView", () => {
  expect(cleanAfter([it("a", 1), { id: "x" }, null, it("b", 2, 0, false)]).map(x => x.id)).toEqual(["a", "b"]);
  expect(cleanAfter("kaputt")).toEqual([]);
  expect(prStateOf('{"state":"MERGED"}')).toBe("merged");
  expect(prStateOf('{"state":"CLOSED","mergedAt":null}')).toBe("closed");
  expect(prStateOf('{"state":"OPEN"}')).toBe("open");
  expect(prStateOf("Fehler")).toBe("unknown");
  expect(afterView(it("a", 1, 0), 120_000)).toEqual({ id: "a", waits_for: "a/b#1", waiting_minutes: 2, action: "start_agent", project: "p", kind: "claude", first_message: "Los", autonomous: true });
  expect(afterView(it("b", 2, 0, false), 0)).toMatchObject({ action: "send_message", agent: "w1:p1", text: "Weiter" });
});
