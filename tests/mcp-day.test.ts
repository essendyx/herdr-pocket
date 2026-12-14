// Tagesübersicht (server/mcpday.ts): Startzeiten und Einteilung eines Tages
import { test, expect } from "bun:test";
import { syncStarts, startOf, cleanStarts, dayOverview, EMPTY_STARTS, type DayAgent } from "../server/mcpday.ts";

const H = 3_600_000;
const DAY0 = Date.parse("2026-12-14T00:00:00Z"), DAY1 = DAY0 + 24 * H;

test("syncStarts: neue Fenster mit jetzt, Sitzung übernimmt die Zeit, erster Stand unbekannt", () => {
  let s = syncStarts(EMPTY_STARTS, [{ id: "p1", sessionId: null }], DAY0 + H, true);
  expect(startOf(s, { id: "p1" })).toBeNull();
  s = syncStarts(s, [{ id: "p1", sessionId: "s1" }, { id: "p2", sessionId: null }], DAY0 + 2 * H);
  expect(startOf(s, { id: "p2" })).toBe(DAY0 + 2 * H);
  expect(s.sessions.s1).toBeUndefined();
  const s2 = syncStarts(s, [{ id: "p1", sessionId: "s1" }, { id: "p2", sessionId: "s2" }], DAY0 + 3 * H);
  expect(s2.sessions.s2).toBe(DAY0 + 2 * H);
  // Nichts geändert: dasselbe Objekt
  expect(syncStarts(s2, [{ id: "p1", sessionId: "s1" }, { id: "p2", sessionId: "s2" }], DAY0 + 4 * H)).toBe(s2);
  // Fenster weg: die Sitzung behält die Zeit
  const s3 = syncStarts(s2, [], DAY0 + 5 * H);
  expect(s3.panes).toEqual({});
  expect(startOf(s3, { sessionId: "s2" })).toBe(DAY0 + 2 * H);
  // Nach 14 Tagen vergessen
  expect(syncStarts(s3, [], DAY0 + 15 * 24 * H).sessions).toEqual({});
  expect(cleanStarts({ panes: { a: 1, b: "x" }, sessions: null })).toEqual({ panes: { a: 1 }, sessions: {} });
});

test("dayOverview: gestartet, fertig, hängend, arbeitend", () => {
  const a = (o: Partial<DayAgent>): DayAgent => ({ id: "x", project: "p", kind: "claude", title: "", status: "idle", waiting: false, started: null, lastActive: null, stalledSince: null, ...o });
  const now = DAY0 + 12 * H;
  const f = {
    running: [
      a({ id: "w1", project: "shop", status: "done", started: DAY0 + H, lastActive: DAY0 + 2 * H, origin: "mcp" }),
      a({ id: "w2", project: "api", status: "blocked", waiting: true, started: DAY0 - 5 * H, lastActive: now - 30 * 60_000 }),
      a({ id: "w3", project: "blog", status: "working", started: DAY0 + 3 * H, stalledSince: now - 20 * 60_000 }),
      a({ id: "w4", project: "docs", status: "working", started: DAY0 - 30 * H, lastActive: now - 60_000 }),
      a({ id: "w5", project: "alt", status: "done", started: DAY0 - 30 * H, lastActive: DAY0 - 20 * H }),
    ],
    ended: [
      { project: "cli", kind: "codex", title: "Fix", started: DAY0 + 4 * H, endedAt: DAY0 + 6 * H },
      { project: "old", kind: "claude", title: "old", started: DAY0 - 48 * H, endedAt: DAY0 - 40 * H },
    ],
  };
  const o = dayOverview(f, DAY0, DAY1, now);
  expect(o.counts).toEqual({ started: 3, finished: 2, stuck: 2, working: 1, running_now: 5 });
  expect(o.started.map(x => x.project)).toEqual(["shop", "blog", "cli"]);
  expect(o.started[0]).toMatchObject({ started_via: "mcp", state: "done" });
  expect(o.finished.map(x => [x.project, x.state])).toEqual([["cli", "ended"], ["shop", "done"]]);
  expect(o.stuck.map(x => [x.project, x.minutes])).toEqual([["api", 30], ["blog", 20]]);
  expect(o.working.map(x => x.project)).toEqual(["docs"]);
  // Gestern: nur, was gestern begann oder endete; Hänger und Arbeit gibt es nur für heute
  const y = dayOverview(f, DAY0 - 24 * H, DAY0, now);
  expect(y.counts).toEqual({ started: 1, finished: 1, stuck: 0, working: 0, running_now: 5 });
});
