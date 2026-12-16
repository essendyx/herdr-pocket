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

const section = src.slice(src.indexOf("// Leitagent (lead.ts): Werkzeuge"), src.indexOf("agentRoute = agentApiRoutes("));
test("main.ts: Leitagent mit offenem Vorhaben und laufende Teilagents werden weder schlafen gelegt noch automatisch aufgeräumt", () => {
  expect(src).toMatch(/async function sweepIdle\(\)[\s\S]*?pickSleepers\(cands\.filter\(a => !leadBusy\(leadStore, a\.id\)\)/);
  expect(src).toMatch(/async function autoCloseTick\(\)[\s\S]*?autoPick\(cleanupCands\(\)\.filter\(c => !leadBusy\(leadStore, c\.id\)\)/);
});
test("main.ts: end_session eines Teilagents vermerkt sein Fazit, agent_result liest über resultChild", () => {
  expect(src).toMatch(/function requestEnd\([^)]*\) \{[\s\S]*?saveLead\(noteSummary\(leadStore,[^;]*summary\)\)/);
  expect(section).toMatch(/async result\(c, agent\) \{[\s\S]*?resultChild\(leadStore, c\.id, agent\)[\s\S]*?t\.summary/);
  expect(section).toMatch(/async message\(c, agent, text\) \{[\s\S]*?ownChild\(/);
  expect(section).toMatch(/async stop\(c, agent\) \{[\s\S]*?ownChild\(/);
});
test("main.ts: Start schreibt den Anfang des Zusatzkontexts ins Protokoll, Zustand der Teilagents mit Ordnerprüfung", () => {
  expect(section).toMatch(/leadLog\(c\.id, mission\.project, startedNote\(t\.id, .*, context\)\)/);
  expect(section).toMatch(/const leadPaneStatus = \(pane: string, cwd: string \| undefined\) => \{ const a = leadAgent\(pane, cwd\)/);
});
test("main.ts: jede Mitteilung zu Vorhaben beachtet Ruhezeit und Stummschaltung", () => {
  const pushes = section.match(/pushHub\.notifyAll\(/g)?.length ?? 0;
  expect(pushes).toBeGreaterThanOrEqual(3);
  expect(section.match(/if \(leadMayPush\(/g)?.length ?? 0).toBe(pushes);
});
test("main.ts: Plan-Push über planPayload, hinter derselben Regel wie eine Freigabe", () => {
  expect(section).toMatch(/async propose\(c, goal, tasks\) \{[\s\S]*?if \(leadMayPush\(a, r\.mission\.project, "blocked"\)\)\s*void pushHub\.notifyAll\(planPayload\(\{ id: c\.id, project: r\.mission\.project/);
});
