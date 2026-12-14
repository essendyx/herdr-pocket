// Register der autonomen Agents (server/autonomous.ts) und Texte an die Agents (server/mcpprompts.ts)
import { test, expect } from "bun:test";
import { cleanAuto, isAuto, setAuto, pruneAuto } from "../server/autonomous.ts";
import { autonomousSuffix, autonomousOnPrompt, autonomousOffPrompt } from "../server/mcpprompts.ts";

test("Register: lesen, ein- und austragen, verschwundene Fenster nach einer Minute weg", () => {
  expect(cleanAuto(null)).toEqual([]);
  expect(cleanAuto([{ pane: "w1:p1", project: "a", at: 1 }, { pane: "", at: 1 }, { pane: "w1:p2" }, "x", { pane: "w1:p3", at: 2 }]))
    .toEqual([{ pane: "w1:p1", project: "a", at: 1 }, { pane: "w1:p3", project: "", at: 2 }]);
  let l = setAuto([], { id: "w1:p1", project: "a" }, true, 10);
  l = setAuto(l, { id: "w1:p1", project: "a" }, true, 20);
  expect(l).toEqual([{ pane: "w1:p1", project: "a", at: 20 }]);
  expect(isAuto(l, "w1:p1")).toBe(true);
  l = setAuto(l, { id: "w1:p2", project: "b" }, true, 30);
  expect(setAuto(l, { id: "w1:p1", project: "a" }, false, 40).map(x => x.pane)).toEqual(["w1:p2"]);
  expect(isAuto(setAuto(l, { id: "w1:p1", project: "a" }, false, 40), "w1:p1")).toBe(false);
  // Frisch eingetragen bleibt, auch wenn der Agent noch nicht im Stand ist; unverändert: dieselbe Liste
  expect(pruneAuto(l, new Set(["w1:p2"]), 50_000)).toBe(l);
  expect(pruneAuto(l, new Set(["w1:p2"]), 100_000).map(x => x.pane)).toEqual(["w1:p2"]);
});

test("Texte: Einschalten wie der Zusatz beim Start, Ausschalten nimmt ihn zurück, de und en", () => {
  for (const lang of ["de", "en"] as const) {
    const on = autonomousOnPrompt(lang);
    expect(on.startsWith("\n")).toBe(false);
    expect(on).toContain(autonomousSuffix(lang).replace(/^\n\n---\n/, ""));
    expect(on).toContain("end_session");
    expect(autonomousOffPrompt(lang)).toContain("end_session");
  }
  expect(autonomousOnPrompt("de")).toStartWith("Autonomer Modus:");
  expect(autonomousOnPrompt("en")).toStartWith("Autonomous mode:");
  expect(autonomousOffPrompt("de")).toStartWith("Autonomer Modus aus");
  expect(autonomousOffPrompt("en")).toStartWith("Autonomous mode is off");
});
