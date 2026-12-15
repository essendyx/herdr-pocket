import { test, expect } from "bun:test";
import {
  EMPTY_ORIGINS, restartOrigins, noteOrigin, originOf, syncOrigins, cleanOrigins, recordEnded, pruneEnded, forgetEnded, visibleEnded,
  cleanEnded, cleanLive, liveKey, endedKey, KEEP_MS, MAX_ENDED, type LiveAgent, type Ended,
} from "../server/history.ts";

const NOW = 1_800_000_000_000, MIN = 60_000, DAY = 86_400_000;
const live = (o: Partial<LiveAgent> = {}): LiveAgent => ({ id: "w1:p1", kind: "claude", project: "app", title: "Fix", cwd: "/s/app", sessionId: "s1", since: NOW - 60 * MIN, ...o });

test("Herkunft MCP: erst am Fenster, dann an der Sitzung, die auch nach dem Schließen bleibt", () => {
  let o = noteOrigin(EMPTY_ORIGINS, "w1:p1", "mcp", NOW);
  // herdr meldet das Fenster noch nicht, die Sitzung ist unbekannt
  expect(syncOrigins(o, [], NOW + MIN)).toBe(o);
  expect(originOf(o, { id: "w1:p1", sessionId: null })).toBe("mcp");
  o = syncOrigins(o, [{ id: "w1:p1", sessionId: "s1" }], NOW + MIN);
  expect(o.panes["w1:p1"]).toMatchObject({ seen: true, sid: "s1" });
  expect(o.sessions.s1.origin).toBe("mcp");
  // Fenster zu: vergessen, die Sitzung behält ihre Herkunft (Schläfer, fortgesetzt in neuem Fenster)
  o = syncOrigins(o, [], NOW + 2 * MIN);
  expect(o.panes["w1:p1"]).toBeUndefined();
  expect(originOf(o, { id: "w9:p9", sessionId: "s1" })).toBe("mcp");
  expect(originOf(o, { id: "w9:p9", sessionId: "s2" })).toBeUndefined();
});

test("Herkunft: neue Sitzung im selben Fenster (/clear) erbt sie, unverändert bleibt dasselbe Objekt", () => {
  let o = syncOrigins(noteOrigin(EMPTY_ORIGINS, "w1:p1", "mcp", NOW), [{ id: "w1:p1", sessionId: "s1" }], NOW);
  expect(syncOrigins(o, [{ id: "w1:p1", sessionId: "s1" }], NOW + MIN)).toBe(o);
  o = syncOrigins(o, [{ id: "w1:p1", sessionId: "s2" }], NOW + MIN);
  expect(originOf(o, { id: "w1:p1", sessionId: "s2" })).toBe("mcp");
  expect(o.sessions.s1 && o.sessions.s2).toBeTruthy();
});

test("Herkunft: nie gemeldetes Fenster nach 10 Minuten und alte Sitzungen nach KEEP_MS vergessen", () => {
  let o = noteOrigin(EMPTY_ORIGINS, "w1:p1", "mcp", NOW);
  expect(syncOrigins(o, [], NOW + 11 * MIN).panes).toEqual({});
  o = syncOrigins(o, [{ id: "w1:p1", sessionId: "s1" }], NOW);
  expect(syncOrigins(o, [{ id: "w1:p1", sessionId: "s1" }], NOW + KEEP_MS + DAY).sessions.s1).toBeUndefined();
});

test("Herkunft aus Datei: Unbekanntes und Kaputtes fällt weg", () => {
  expect(cleanOrigins(null)).toEqual({ panes: {}, sessions: {} });
  const o = cleanOrigins({ panes: { a: { origin: "mcp", at: NOW, sid: "s1", seen: true }, b: { origin: "x", at: NOW } }, sessions: { s1: { origin: "mcp", at: NOW }, s2: { origin: "mcp" } } });
  expect(Object.keys(o.panes)).toEqual(["a"]);
  expect(Object.keys(o.sessions)).toEqual(["s1"]);
});

test("verschwundene Agents landen vorn in der Liste, mit Herkunft, Ordner und letzter Aktivität", () => {
  const prev = [live({ origin: "mcp", lastActive: NOW - 5 * MIN, home: "/s/app" }), live({ id: "w1:p2", sessionId: "s2", title: "" })];
  const l = recordEnded([], prev, [{ id: "w1:p2", sessionId: "s2" }], NOW);
  expect(l).toEqual([{ key: "s:s1", sessionId: "s1", kind: "claude", project: "app", title: "Fix", cwd: "/s/app", origin: "mcp", since: NOW - 60 * MIN, endedAt: NOW, lastActive: NOW - 5 * MIN }]);
  // Ohne Sitzung: Schlüssel aus Fenster und Startzeit; ohne Titel: das Projekt
  const l2 = recordEnded(l, [live({ id: "w2:p1", sessionId: null, title: "", kind: "pi" })], [], NOW + MIN);
  expect(l2[0]).toMatchObject({ key: "p:w2:p1:" + (NOW - 60 * MIN), sessionId: null, title: "app", kind: "pi" });
  expect(l2[1].key).toBe("s:s1");
});

test("dieselbe Sitzung steht nur einmal da, die neueste vorn; nichts verschwunden: dieselbe Liste", () => {
  const l = recordEnded([], [live()], [], NOW);
  expect(recordEnded(l, [live()], [{ id: "w1:p1", sessionId: "s1" }], NOW)).toBe(l);
  const l2 = recordEnded(l, [live({ id: "w5:p1", title: "Später" })], [], NOW + DAY);
  expect(l2).toHaveLength(1);
  expect(l2[0]).toMatchObject({ title: "Später", endedAt: NOW + DAY });
});

test("Liste begrenzt auf MAX_ENDED und KEEP_MS, Einträge lassen sich entfernen", () => {
  const many = Array.from({ length: MAX_ENDED + 5 }, (_, i) => live({ id: "w:p" + i, sessionId: "s" + i }));
  expect(recordEnded([], many, [], NOW)).toHaveLength(MAX_ENDED);
  const l = recordEnded([], [live()], [], NOW);
  expect(pruneEnded(l, NOW + KEEP_MS + 1)).toEqual([]);
  expect(pruneEnded(l, NOW + DAY)).toBe(l);
  expect(forgetEnded(l, "s:s1")).toEqual([]);
});

test("in der App fehlt, was wieder läuft oder schläft", () => {
  const l: Ended[] = recordEnded([], [live(), live({ id: "b", sessionId: "s2" }), live({ id: "c", sessionId: null })], [], NOW);
  expect(visibleEnded(l, ["s1", null], []).map(e => e.key).sort()).toEqual(["p:c:" + (NOW - 60 * MIN), "s:s2"]);
  expect(visibleEnded(l, [], ["s2"]).map(e => e.sessionId)).toEqual(["s1", null]);
});

test("Dateien lesen: kaputte Einträge fallen weg, fehlende Felder bekommen Vorgaben", () => {
  expect(cleanEnded("x")).toEqual([]);
  expect(cleanEnded([{ key: "s:1", project: "p", cwd: "/p", endedAt: NOW, origin: "evil" }, { key: 1 }])).toEqual([
    { key: "s:1", sessionId: null, kind: "claude", project: "p", title: "p", cwd: "/p", since: 0, endedAt: NOW, lastActive: null },
  ]);
  expect(cleanLive([{ id: "a", project: "p", cwd: "/p", origin: "mcp" }, {}])).toEqual([
    { id: "a", kind: "claude", project: "p", title: "", cwd: "/p", sessionId: null, since: 0, origin: "mcp", lastActive: null },
  ]);
});

test("Schlüssel der laufenden Agents ändert sich nicht mit dem Titel", () => {
  expect(liveKey([live({ title: "a" })])).toBe(liveKey([live({ title: "b" })]));
  expect(liveKey([live()])).not.toBe(liveKey([live({ sessionId: "s9" })]));
});

test("nach Neustart der App: Fenster mit bekannter Sitzung vergessen, Herkunft bleibt an der Sitzung", () => {
  let o = syncOrigins(noteOrigin(EMPTY_ORIGINS, "w1:p1", "mcp", NOW), [{ id: "w1:p1", sessionId: "s1" }], NOW);
  o = noteOrigin(o, "w1:p2", "mcp", NOW);
  const r = restartOrigins(o);
  expect(Object.keys(r.panes)).toEqual(["w1:p2"]);
  // Ein anderer Agent im selben Fenster erbt nichts
  expect(originOf(r, { id: "w1:p1", sessionId: "fremd" })).toBeUndefined();
  expect(originOf(r, { id: "w9:p1", sessionId: "s1" })).toBe("mcp");
});

test("über stop_agent archiviert: Vermerk bleibt im Eintrag und beim Lesen der Datei", () => {
  const l = recordEnded([], [live({ archived: true })], [], NOW);
  expect(l[0].archived).toBe(true);
  expect(cleanEnded(JSON.parse(JSON.stringify(l)))[0].archived).toBe(true);
  expect(cleanEnded([{ ...l[0], archived: "ja" }])[0].archived).toBeUndefined();
  expect(recordEnded([], [live()], [], NOW)[0].archived).toBeUndefined();
  expect(endedKey(live())).toBe("s:s1");
});

test("Herkunft lead wird wie mcp gemerkt und gelesen", () => {
  const o = noteOrigin(EMPTY_ORIGINS, "p1", "lead", 1);
  expect(originOf(cleanOrigins(JSON.parse(JSON.stringify(o))), { id: "p1", sessionId: null })).toBe("lead");
});
