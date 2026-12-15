import { test, expect } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

const src = readFileSync(join(import.meta.dir, "../server/main.ts"), "utf8");
test("main.ts: Leitagent startet über denselben Weg wie die Fernsteuerung, mit Herkunft lead", () => {
  expect(src).toMatch(/mcpDeps\.start\(\{[^}]*origin: "lead"/);
  expect(src).not.toMatch(/lead[A-Za-z]*\s*=[^;]*actions\.startAgent\(/);
});
test("main.ts: offener Plan zählt als wartend, Berichte gehen mit Ordner in die Warteschlange, Fehlstart gibt die Teilaufgabe frei", () => {
  expect(src).toMatch(/heldStatus\([^;]*awaiting\(openMission\(leadStore, a\.id\)\)/);
  expect(src).toMatch(/queue\.push\([^,]+, [^,]+, undefined, [^)]*leadCwd/);
  expect(src).toMatch(/startFailed\(/);
  expect(src).toMatch(/agentApiRoutes\(\{[^}]*lead:/);
});
