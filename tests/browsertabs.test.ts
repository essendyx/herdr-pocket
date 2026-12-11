import { test, expect } from "bun:test";
import { TabSweeper, isKept, loadTabsConfig, parseTabsConfig, TabsConfigError, sweepTabs, readTabs, wsUrl, DEFAULT_TABS } from "../server/browsertabs.ts";

const MIN = 60_000;
const cfg = { on: true, minutes: 30, keep: [] as string[] };
const tab = (id: string, o: Partial<{ url: string; title: string; visible: boolean }> = {}) => ({ id, url: o.url ?? "https://" + id, title: o.title ?? id, visible: o.visible ?? false });

test("Zeit zählt ab dem ersten Blick: nach Neustart schließt nichts sofort", () => {
  const s = new TabSweeper();
  expect(s.decide([tab("AAAAAAAA"), tab("BBBBBBBB")], 0, cfg)).toEqual([]);
  expect(s.decide([tab("AAAAAAAA"), tab("BBBBBBBB", { visible: true })], 29 * MIN, cfg)).toEqual([]);
  expect(s.decide([tab("AAAAAAAA"), tab("BBBBBBBB", { visible: true })], 30 * MIN, cfg)).toEqual(["AAAAAAAA"]);
});

test("sichtbarer Tab und geänderte Adresse oder Titel zählen als benutzt", () => {
  const s = new TabSweeper();
  s.decide([tab("AAAAAAAA"), tab("BBBBBBBB"), tab("CCCCCCCC")], 0, cfg);
  s.decide([tab("AAAAAAAA", { url: "https://neu" }), tab("BBBBBBBB", { title: "neu" }), tab("CCCCCCCC")], 20 * MIN, cfg);
  expect(s.decide([tab("AAAAAAAA", { url: "https://neu" }), tab("BBBBBBBB", { title: "neu" }), tab("CCCCCCCC", { visible: true })], 45 * MIN, cfg)).toEqual([]);
  expect(s.decide([tab("AAAAAAAA", { url: "https://neu" }), tab("BBBBBBBB", { title: "neu" }), tab("CCCCCCCC")], 50 * MIN, cfg)).toEqual(["AAAAAAAA", "BBBBBBBB"]);
});

test("sind alle ungenutzt, bleibt der zuletzt benutzte; ein einzelner Tab bleibt immer", () => {
  const s = new TabSweeper();
  s.decide([tab("AAAAAAAA"), tab("BBBBBBBB")], 0, cfg);
  s.decide([tab("AAAAAAAA"), tab("BBBBBBBB", { visible: true })], 5 * MIN, cfg);
  expect(s.decide([tab("AAAAAAAA"), tab("BBBBBBBB")], 120 * MIN, cfg)).toEqual(["AAAAAAAA"]);
  expect(s.decide([tab("BBBBBBBB")], 300 * MIN, cfg)).toEqual([]);
});

test("ausgeschaltet schließt nichts, merkt sich die Nutzung aber weiter", () => {
  const s = new TabSweeper();
  s.decide([tab("AAAAAAAA"), tab("BBBBBBBB")], 0, { on: false, minutes: 30, keep: [] });
  expect(s.decide([tab("AAAAAAAA"), tab("BBBBBBBB", { visible: true })], 60 * MIN, { on: false, minutes: 30, keep: [] })).toEqual([]);
  expect(s.decide([tab("AAAAAAAA"), tab("BBBBBBBB", { visible: true })], 60 * MIN, cfg)).toEqual(["AAAAAAAA"]);
});

test("Einstellungen: laden mit Standard, Eingabe streng geprüft", () => {
  expect(loadTabsConfig({})).toEqual(DEFAULT_TABS);
  expect(loadTabsConfig({ on: false, minutes: 3 })).toEqual({ on: false, minutes: 30, keep: [] });
  expect(loadTabsConfig({ on: true, minutes: 90, keep: ["https://A.example.com/", 3, "a.example.com"] })).toEqual({ on: true, minutes: 90, keep: ["a.example.com"] });
  expect(parseTabsConfig({ on: false, minutes: "15" })).toEqual({ on: false, minutes: 15, keep: [] });
  expect(parseTabsConfig({ on: true, minutes: 30 }, { on: true, minutes: 30, keep: ["x.de"] }).keep).toEqual(["x.de"]);
  expect(parseTabsConfig({ on: true, minutes: 30, keep: ["  https://x.de/app/ ", ""] }).keep).toEqual(["x.de/app"]);
  for (const keep of ["x.de", ["a b"], [1], Array(51).fill("x.de")]) expect(() => parseTabsConfig({ on: true, minutes: 30, keep })).toThrow(TabsConfigError);
  for (const b of [{}, { on: true, minutes: 4 }, { on: true, minutes: 1441 }, { on: true, minutes: 7.5 }, { on: "ja", minutes: 30 }])
    expect(() => parseTabsConfig(b)).toThrow(TabsConfigError);
});

test("Durchgang: nur echte Seiten, schließt über /json/close, eigene Adresse für den WebSocket", async () => {
  const base = "http://127.0.0.1:9222";
  const calls: string[] = [];
  const list = [
    { id: "AAAAAAAA", type: "page", url: "https://a", title: "a" },
    { id: "BBBBBBBB", type: "page", url: "https://b", title: "b" },
    { id: "CCCCCCCC", type: "background_page", url: "chrome-extension://x", title: "x" },
    { id: "../x", type: "page", url: "https://boese", title: "x" },
  ];
  const fetchFn = (async (u: string) => {
    calls.push(String(u));
    return String(u).endsWith("/json/list") ? Response.json(list) : new Response("Target is closing");
  }) as unknown as typeof fetch;
  const seenWs: string[] = [];
  const visible = async (u: string) => { seenWs.push(u); return u.endsWith("BBBBBBBB"); };
  expect((await readTabs(base, fetchFn, visible)).map(t => t.id)).toEqual(["AAAAAAAA", "BBBBBBBB"]);
  expect(seenWs).toEqual([wsUrl(base, "AAAAAAAA"), wsUrl(base, "BBBBBBBB")]);
  expect(wsUrl(base, "AAAAAAAA")).toBe("ws://127.0.0.1:9222/devtools/page/AAAAAAAA");

  const s = new TabSweeper();
  await sweepTabs(base, s, cfg, 0, fetchFn, visible);
  calls.length = 0;
  const closed = await sweepTabs(base, s, cfg, 31 * MIN, fetchFn, visible);
  expect(closed.map(t => t.id)).toEqual(["AAAAAAAA"]);
  expect(calls).toContain(base + "/json/close/AAAAAAAA");
  expect(calls.some(c => c.includes("/json/close/BBBBBBBB"))).toBe(false);
});

test("Ausnahmeliste: Domain samt Subdomains, mit Pfad als Anfang der Adresse, Host mit Port", () => {
  const keep = ["dennis-buerger.de", "github.com/settings", "192.168.30.21:7683"];
  expect(isKept("https://herdr-app.dennis-buerger.de/", keep)).toBe(true);
  expect(isKept("https://dennis-buerger.de", keep)).toBe(true);
  expect(isKept("https://evil-dennis-buerger.de/", keep)).toBe(false);
  expect(isKept("https://github.com/settings/tokens", keep)).toBe(true);
  expect(isKept("https://github.com/essendyx", keep)).toBe(false);
  expect(isKept("http://192.168.30.21:7683/", keep)).toBe(true);
  expect(isKept("http://192.168.30.21:7684/", keep)).toBe(false);
});

test("Tabs auf der Ausnahmeliste bleiben, die anderen dürfen dann alle gehen", () => {
  const s = new TabSweeper();
  const k = { ...cfg, keep: ["app.example.com"] };
  const tabs = [tab("AAAAAAAA", { url: "https://app.example.com/" }), tab("BBBBBBBB"), tab("CCCCCCCC")];
  s.decide(tabs, 0, k);
  expect(s.decide(tabs, 60 * MIN, k)).toEqual(["BBBBBBBB", "CCCCCCCC"]);
});
