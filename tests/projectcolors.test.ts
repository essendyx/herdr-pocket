// Farbe je Projekt im Kasten der Agent-Liste (server/projectcolors.ts)
import { test, expect } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";
import { PROJECT_COLORS, projectColors } from "../server/projectcolors.ts";

test("jedes Projekt bekommt eine eigene Farbe, bis alle vergeben sind", () => {
  const color = projectColors({}, () => {});
  const all = Array.from({ length: PROJECT_COLORS }, (_, i) => color("projekt" + i));
  expect(new Set(all).size).toBe(PROJECT_COLORS);
  // Danach wiederholen sie sich gleichmäßig
  expect(new Set(Array.from({ length: PROJECT_COLORS }, (_, i) => color("weiteres" + i))).size).toBe(PROJECT_COLORS);
});
test("die Farbe bleibt gleich: beim erneuten Fragen, nach einem Neustart und in anderer Reihenfolge", () => {
  let saved = "{}", writes = 0;
  const start = () => projectColors(JSON.parse(saved), all => { saved = JSON.stringify(all); writes++; });
  const names = ["alfred", "webshop", "constructor", "__proto__", "Größe"];
  const a = start(), first = names.map(a);
  expect(names.map(a)).toEqual(first);
  expect(writes).toBe(names.length);
  const b = start();
  b("neu");
  expect([...names].reverse().map(b).reverse()).toEqual(first);
});
test("kaputte Datei: Ungültiges zählt nicht, Speicherfehler stört nicht", () => {
  for (const v of [null, [], "x", 3]) expect(projectColors(v, () => {})("a")).toBe(0);
  const err = console.error; console.error = () => {};
  try {
    const c = projectColors({ a: 99, b: "1", c: 0 }, () => { throw new Error("voll"); });
    expect([c("c"), c("a"), c("a"), c("b")]).toEqual([0, 1, 1, 2]);
  } finally { console.error = err; }
});
test("echter Server: Zustand nennt die Farbe je Projekt, gespeichert in project-colors.json; alte Zeilenwahl stört nicht", async () => {
  const t = appServer({ kinds: ["codex"], before(home) { Bun.write(join(home, "state", "settings.json"), JSON.stringify({ notify: { blocked: true, done: true, working: false }, quiet: true, agentRows: { lines: 2, two: ["model"] } })); } });
  try {
    for (const [i, p] of ["shop", "blog", "shop"].entries()) t.panes.push({ pane_id: "w1:p" + i, tab_id: "w1:t" + i, workspace_id: "w1", cwd: join(t.src, p), agent: "codex", agent_status: "idle", screen: "" });
    await t.start();
    let agents: any[] = [];
    for (let i = 0; i < 80 && agents.length < 3; i++) { agents = (await t.api("GET", "/api/state")).body.agents || []; await Bun.sleep(100); }
    const saved = JSON.parse(readFileSync(join(t.state, "project-colors.json"), "utf8"));
    expect(Object.keys(saved).sort()).toEqual(["blog", "shop"]);
    expect(saved.blog).not.toBe(saved.shop);
    for (const a of agents) expect(a.projectColor).toBe(saved[a.project]);
    // Irgendeine Einstellung speichern: die alte Zeilenwahl wird dabei zu drei Zeilen
    expect((await t.api("PUT", "/api/settings", { quiet: false })).body.agentRows).toMatchObject({ lines: 3, three: [["title"], ["kind", "model", "mode", "effort", "branch"]] });
  } finally { await t.stop(); }
}, 30_000);
