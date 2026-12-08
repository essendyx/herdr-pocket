import { test, expect } from "bun:test";
import { Doppelsperre } from "../server/doppelt";

test("Doppelsperre: gleiche Nachricht an denselben Agent im Fenster nur einmal", () => {
  const d = new Doppelsperre(5000);
  expect(d.erstmals("w1:p1", "/clear", 1000)).toBe(true);
  expect(d.erstmals("w1:p1", "/clear", 1200)).toBe(false);
  expect(d.erstmals("w1:p1", " /clear ", 5999)).toBe(false);
  // Anderer Agent, anderer Text: frei
  expect(d.erstmals("w1:p2", "/clear", 1300)).toBe(true);
  expect(d.erstmals("w1:p1", "Ja", 1300)).toBe(true);
  // Nach dem Fenster wieder frei
  expect(d.erstmals("w1:p1", "/clear", 6000)).toBe(true);
});
