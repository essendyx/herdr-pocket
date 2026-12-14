// agent_summary (server/mcpsummary.ts): Haiku nur, wenn sich der Chat geändert hat; sonst Zwischenspeicher, ohne KI ein Auszug
import { test, expect } from "bun:test";
import { SummaryCache, summaryPrompt, extractSummary, cleanLines, prLink, summaryKey, type SummaryInput } from "../server/mcpsummary.ts";

const base = (over: Partial<SummaryInput> = {}): SummaryInput => ({
  session: "s1", project: "shop", title: "Checkout", kind: "claude", status: "done", lang: "de",
  msgs: [
    { role: "user", text: "Bau den Checkout mit Stripe.", at: "2026-12-14T10:00:00Z" },
    { role: "assistant", text: "Ich schaue mir den Code an.", at: "2026-12-14T10:01:00Z" },
    { role: "user", text: "Und mach einen PR.", at: "2026-12-14T10:20:00Z" },
    { role: "assistant", text: "Fertig. Checkout gebaut, Tests grün. PR: https://github.com/a/shop/pull/12\u2014 wartet auf CI.", at: "2026-12-14T10:30:00Z" },
  ],
  ...over,
});

test("Prompt: Aufgabe, Folgeauftrag, letzte Antworten, Sprache und Format", () => {
  const p = summaryPrompt(base({ branch: "feat/checkout", pr: { number: 12, url: "https://github.com/a/shop/pull/12", state: "OPEN" } }));
  expect(p).toContain("<task>\nBau den Checkout mit Stripe.\n</task>");
  expect(p).toContain("<latest_request>\nUnd mach einen PR.\n</latest_request>");
  expect(p).toContain("Checkout gebaut");
  expect(p).toContain("Pull request #12 (OPEN)");
  expect(p).toContain("Git branch: feat/checkout");
  expect(p).toContain("in German in 3 to 5 short lines");
  expect(summaryPrompt(base({ lang: "en" }))).toContain("in English");
  // Lange Antworten werden gekürzt, der Prompt bleibt klein
  const long = base({ msgs: [{ role: "user", text: "x" }, ...Array.from({ length: 10 }, () => ({ role: "assistant" as const, text: "y ".repeat(5000) }))] });
  expect(summaryPrompt(long).length).toBeLessThan(12_000);
});

test("Zwischenspeicher: gleicher Stand ohne neuen Aufruf, neue Nachricht oder neuer Status ruft neu auf", async () => {
  const c = new SummaryCache();
  let n = 0;
  const ask = async () => { n++; return "- Aufgabe war der Checkout.\n- **Gebaut** und getestet.\n- Offen ist nur die CI\u2014 bald grün.\n"; };
  const a = await c.get(base(), ask);
  expect(a).toEqual({ lines: ["Aufgabe war der Checkout.", "Gebaut und getestet.", "Offen ist nur die CI, bald grün.", "PR: https://github.com/a/shop/pull/12"], source: "ai", cached: false, pr_url: "https://github.com/a/shop/pull/12" });
  const b = await c.get(base(), ask);
  expect(b.cached).toBe(true);
  expect(b.lines).toEqual(a.lines);
  expect(n).toBe(1);
  await c.get(base({ status: "working" }), ask);
  expect(n).toBe(2);
  const more = base();
  more.msgs.push({ role: "user", text: "Noch was?", at: "2026-12-14T11:00:00Z" });
  await c.get(more, ask);
  expect(n).toBe(3);
});

test("Gleichzeitige Anfragen teilen sich einen KI-Aufruf", async () => {
  const c = new SummaryCache();
  let n = 0;
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const ask = async () => { n++; await gate; return "Eins.\nZwei.\nDrei. https://github.com/a/shop/pull/12"; };
  const p1 = c.get(base(), ask), p2 = c.get(base(), ask);
  release();
  const [x, y] = await Promise.all([p1, p2]);
  expect(n).toBe(1);
  // PR-Link steht schon drin: nicht doppelt anhängen
  expect(x.lines).toEqual(["Eins.", "Zwei.", "Drei. https://github.com/a/shop/pull/12"]);
  expect(y.lines).toEqual(x.lines);
});

test("Ohne KI, bei Fehler oder leerer Antwort: Auszug, nicht zwischengespeichert", async () => {
  const c = new SummaryCache();
  const plain = await c.get(base(), null);
  expect(plain.source).toBe("extract");
  expect(plain.lines).toEqual([
    "Aufgabe: Bau den Checkout mit Stripe.", "Zuletzt: Und mach einen PR.", "Ergebnis: Fertig. Checkout gebaut, Tests grün.", "PR: https://github.com/a/shop/pull/12",
  ]);
  expect((await c.get(base(), async () => { throw new Error("weg"); })).source).toBe("extract");
  expect((await c.get(base(), async () => "  \n")).source).toBe("extract");
  // Danach klappt die KI: kein alter Auszug aus dem Speicher
  expect((await c.get(base(), async () => "Gut.")).source).toBe("ai");
  expect((await c.get(base({ msgs: [] }), async () => "nie")).lines).toEqual([]);
});

test("Auszug: Status working/blocked, englisch, kein Markdown, ohne Gedankenstriche", () => {
  const w = extractSummary(base({ status: "working", msgs: [{ role: "user", text: "Fix **bug** `x`" }, { role: "assistant", text: "Läuft\u2013 gleich fertig.\n```\ncode\n```" }] }));
  expect(w).toEqual(["Aufgabe: Fix bug x", "Ergebnis: Läuft, gleich fertig.", "Der Agent arbeitet noch."]);
  const en = extractSummary(base({ lang: "en", status: "blocked", msgs: [{ role: "user", text: "Deploy it" }] }));
  expect(en).toEqual(["Task: Deploy it", "The agent waits for an answer."]);
});

test("cleanLines, prLink und Schlüssel", () => {
  expect(cleanLines("1. Eins\n2) Zwei\n* Drei\n\n• Vier\nFünf\nSechs")).toEqual(["Eins", "Zwei", "Drei", "Vier", "Fünf"]);
  expect(prLink([{ role: "assistant", text: "siehe https://github.com/a/b/pull/1 und https://github.com/a/b/pull/2" }, { role: "user", text: "ok" }])).toBe("https://github.com/a/b/pull/2");
  expect(prLink([{ role: "user", text: "nichts" }])).toBeUndefined();
  expect(summaryKey(base())).not.toBe(summaryKey(base({ lang: "en" })));
  expect(summaryKey(base())).not.toBe(summaryKey(base({ pr: { number: 12, url: "u", state: "MERGED" } })));
});
