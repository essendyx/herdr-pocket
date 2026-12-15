import { test, expect } from "bun:test";
import { describeDrop, matchSent, pruneDismissed, heldStatus, HeldDrops, DROP_FRESH_MS } from "../server/dropped.ts";
import { heldPayload } from "../server/push.ts";

const COLD = "cache-tax: the prompt cache went cold 10h44m ago. Sending this re-writes up to 128,990 tokens at $8/MTok = $1.03 (a warm turn would have cost $0.03). Send it again to pay it, and keepwarm will then hold the cache for 3h00m. Or /clear and start from a note.";

test("describeDrop: cache-tax auf Deutsch mit Preis", () => {
  expect(describeDrop(COLD)).toEqual({
    title: "Cache ist kalt, Nachricht nicht gesendet",
    text: "Seit 10h44m keine Antwort mehr, der Zwischenspeicher ist abgelaufen. Senden schreibt bis zu 128.990 Tokens neu, etwa 1,03 $ zu API-Preisen (warm wären es 0,03 $). Danach hält keepwarm den Cache 3h00m warm.",
    cost: "1,03 $",
  });
});

test("describeDrop: anderer Hook zeigt den Grund unverändert", () => {
  expect(describeDrop("my-hook: nicht jetzt")).toEqual({ title: "Nachricht von einem Plugin angehalten", text: "my-hook: nicht jetzt", cost: null });
});

test("matchSent: nur die kurz vor dem Verwerfen gesendete Nachricht", () => {
  const at = 1_000_000;
  expect(matchSent({ text: "Hallo", at: at - 2000 }, at)).toBe("Hallo");
  expect(matchSent({ text: "Hallo", at: at + 3000 }, at)).toBe("Hallo");
  expect(matchSent({ text: "alt", at: at - 10 * 60_000 }, at)).toBe(null);
  expect(matchSent(undefined, at)).toBe(null);
});

test("pruneDismissed: Einträge älter als 7 Tage fallen raus", () => {
  const now = 10 * 86_400_000;
  expect(pruneDismissed({ a: now - 86_400_000, b: now - 8 * 86_400_000 }, now)).toEqual({ a: now - 86_400_000 });
});

test("heldStatus: angehaltene Nachricht zählt als wartend, Arbeiten und Freigabe bleiben", () => {
  expect(heldStatus("done", true)).toBe("blocked");
  expect(heldStatus("idle", true)).toBe("blocked");
  expect(heldStatus("working", true)).toBe("working");
  expect(heldStatus("blocked", true)).toBe("blocked");
  expect(heldStatus("done", false)).toBe("done");
});

test("HeldDrops: frische Nachricht genau einmal melden, alte nach Neustart nicht", () => {
  let now = 1_000_000_000;
  const h = new HeldDrops(() => now);
  expect(h.update("p1", { id: "d1", at: now - 5_000 })).toBe(true);
  expect(h.has("p1")).toBe(true);
  expect(h.is("p1", "d1")).toBe(true);
  expect(h.update("p1", { id: "d1", at: now - 5_000 })).toBe(false);   // schon gemeldet
  expect(h.update("p1", null)).toBe(false);
  expect(h.has("p1")).toBe(false);
  expect(h.update("p1", { id: "d1", at: now - 5_000 })).toBe(false);   // dieselbe kommt wieder: nicht noch einmal
  expect(h.has("p1")).toBe(true);
  // Alt (z. B. vor dem Neustart angehalten): wartet, aber keine Mitteilung
  expect(h.update("p2", { id: "d2", at: now - DROP_FRESH_MS - 1 })).toBe(false);
  expect(h.has("p2")).toBe(true);
  h.keepOnly(new Set(["p2"]));
  expect(h.has("p1")).toBe(false);
  expect(h.has("p2")).toBe(true);
});

test("heldPayload: Projekt wartet, im Text Agent-Titel und Grund", () => {
  const p = heldPayload({ id: "w1:p1", project: "TEMP", title: "Business-Bilder" }, "Cache ist kalt, Nachricht nicht gesendet");
  expect(p).toEqual({ title: "TEMP wartet auf dich", body: "Business-Bilder\nCache ist kalt, Nachricht nicht gesendet", pane: "w1:p1", status: "blocked" });
  expect(heldPayload({ id: "x", project: "TEMP", title: "TEMP" }, "Cache ist kalt, Nachricht nicht gesendet", "en").body).toBe("Cache is cold, message not sent");
});
