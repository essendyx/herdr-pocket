import { test, expect } from "bun:test";
import { beurteile, schritte, nachricht, GRUND, type PR, type Lauf } from "../scripts/pr-waechter.ts";

const T0 = Date.parse("2026-12-25T18:00:00Z"), vor = (min: number) => new Date(T0 - min * 60_000).toISOString();
const lauf = (x: Partial<Lauf> = {}): Lauf => ({ id: 1, status: "completed", conclusion: "success", versuch: 1, start: vor(35), ende: vor(30), ...x });
const pr = (x: Partial<PR> = {}): PR => ({ nummer: 7, titel: "Titel", url: "https://example.com/7", entwurf: false, fork: false, angelegt: vor(40), commit: vor(41),
  sha: "abc", mergeable: "MERGEABLE", auto: vor(40), labels: [], lauf: lauf(), ...x });
const grund = (x: Partial<PR>) => { const u = beurteile(pr(x), T0); return u.art === "haengt" ? u.grund : u.art; };

test("Gründe: Konflikt vor fehlender CI, rote CI erst neu starten, grün aber offen", () => {
  expect(grund({ mergeable: "CONFLICTING", lauf: null })).toBe("konflikt");
  expect(grund({ mergeable: "CONFLICTING" })).toBe("konflikt");
  expect(grund({ mergeable: "UNKNOWN" })).toBe("unklar");
  expect(grund({ lauf: null })).toBe("keine-ci");
  expect(grund({ lauf: lauf({ conclusion: "failure" }) })).toBe("neustart");
  expect(grund({ lauf: lauf({ conclusion: "failure", versuch: 2 }) })).toBe("ci-rot");
  expect(grund({ lauf: lauf({ status: "in_progress", conclusion: null, start: vor(61) }) })).toBe("ci-lange");
  expect(grund({ auto: null })).toBe("ohne-auto");
  expect(grund({})).toBe("offen");
});

test("Schonfrist: frische PRs, laufende CI und gerade gesetztes Auto-Merge sind in Ordnung", () => {
  expect(grund({ lauf: null, angelegt: vor(3) })).toBe("ok");
  expect(grund({ lauf: null, commit: vor(3) })).toBe("ok");
  expect(grund({ lauf: lauf({ status: "in_progress", conclusion: null, start: vor(5) }) })).toBe("ok");
  expect(grund({ auto: null, angelegt: vor(3) })).toBe("ok");
  expect(grund({ lauf: lauf({ ende: vor(1) }) })).toBe("ok");
  expect(grund({ auto: vor(1) })).toBe("ok");
});

test("Nie: Forks, Entwürfe und das Label warten", () => {
  for (const x of [{ fork: true }, { entwurf: true }, { labels: ["warten"] }]) expect(grund({ ...x, mergeable: "CONFLICTING" })).toBe("ok");
});

test("Jeder Grund wird einmal gemeldet, das Label folgt dem Stand", () => {
  const k = GRUND.konflikt.label, r = GRUND["ci-rot"].label, u = { art: "haengt", grund: "konflikt" } as const;
  expect(schritte(pr(), u)).toEqual({ melden: true, dazu: k, weg: [] });
  expect(schritte(pr({ labels: ["release:minor", k] }), u)).toEqual({ melden: false, dazu: null, weg: [] });
  expect(schritte(pr({ labels: [r] }), u)).toEqual({ melden: true, dazu: k, weg: [r] });
  expect(schritte(pr({ labels: ["release:minor", k] }), { art: "ok" })).toEqual({ melden: false, dazu: null, weg: [k] });
  // Rechnet GitHub noch, bleibt das Label: sonst käme dieselbe Meldung nach jedem Merge wieder
  expect(schritte(pr({ labels: [k] }), { art: "unklar" })).toEqual({ melden: false, dazu: null, weg: [] });
});

test("Meldung nennt PR, Grund und Adresse", () => {
  expect(nachricht(pr(), "ohne-auto")).toBe("herdr-pocket: PR #7 hängt\nTitel\nAuto-Merge ist nicht gesetzt: gh pr merge 7 --auto --squash. Soll er warten, das Label warten setzen.\nhttps://example.com/7");
});
