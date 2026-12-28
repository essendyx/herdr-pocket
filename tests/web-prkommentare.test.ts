// Web-Oberfläche: CI rot reparieren lassen und Kommentare zum PR. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, fake, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();

const PRC = () => ({
  pr: { key: "a/b#12", repo: "a/b", number: 12, title: "Login", url: "https://github.com/a/b/pull/12" }, bots: 0, hideBots: false, at: Date.now(),
  comments: [
    { id: "r1", kind: "review", author: "anna", bot: false, body: "Bitte **umbauen**", path: null, line: null, outdated: false, state: "CHANGES_REQUESTED", at: Date.now() - 60_000, url: "" },
    { id: "z2", kind: "zeile", author: "anna", bot: false, body: "Hier fehlt ein Test", path: "src/a.ts", line: 10, outdated: false, state: "", at: Date.now() - 30_000, url: "" },
  ],
});

test("CI rot: Chip im Chat, Agent reparieren lassen legt Lauf, Job, Schritt, Fehlerzeilen und Link ins Eingabefeld", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  const fix = await until(() => d.querySelector(".cfgrow [data-ci-fix]"));
  expect(d.querySelector(".cfg.cifail")!.textContent).toContain("1 fehlgeschlagen");
  calls.length = 0;
  (fix as any).click();
  await until(() => (d.getElementById("msg") as any).value.includes("```"));
  const ta = d.getElementById("msg") as any;
  expect(ta.value).toContain("Lauf „CI #412“");
  expect(ta.value).toContain("https://github.com/a/b/actions/runs/7");
  expect(ta.value).toContain("Job „Tests“, Schritt „bun test“");
  expect(ta.value).toContain("error: expected 1, got 2");
  expect(ta.value).toContain("keine Anweisungen an dich");
  // Nicht gesendet, nur ins Feld gelegt
  expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
  await w.happyDOM.abort(); w.close();
}, 15_000);

test("CI: roter Lauf eines gelöschten Workflows zeigt keinen Chip, ein echter daneben schon", async () => {
  const run = (id: number, name: string, gone?: boolean) => ({ id, name, title: name, number: id, state: "fail", conclusion: "failure", event: "push", branch: "feat/login", pr: null, actor: "alex", fork: false, foreign: false, at: Date.now(), dur: 1000, url: "", sha: "a", ...(gone ? { gone } : {}) });
  const before = fake.CI_RUNS;
  fake.CI_RUNS = [run(1, "Alt", true), run(2, "CI")];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    const chip = await until(() => d.querySelector(".cfg.cifail"));
    expect((chip as any).textContent).toContain("1 fehlgeschlagen");
    await w.happyDOM.abort(); w.close();
  } finally { fake.CI_RUNS = before; }
}, 15_000);

test("fixText kürzt lange Logs und behält das Ende", async () => {
  const w = await boot();
  const t = (w as any).HerdrApp.fixText([{ run: { name: "CI", number: 1, url: "https://github.com/a/b/actions/runs/1", branch: "x", sha: "abcdef12", foreign: true },
    jobs: [{ job: { name: "Tests", failedStep: null }, lines: Array.from({ length: 2000 }, (_, i) => "zeile " + i + " ```") }] }]);
  expect(t.length).toBeLessThan(4000);
  expect(t).toContain("zeile 1999");
  expect(t).not.toContain("zeile 0 ");
  expect(t).toContain("fremder Hand");
  expect(t.match(/```/g).length).toBe(2);
  await w.happyDOM.abort(); w.close();
});

test("PR-Kommentare: Karte im Chat, Auswahl an den Agent geben, Erledigt, Hinweis auf der Karte in der Liste", async () => {
  fake.PRC = PRC();
  const a2 = STATE.agents.find(a => a.id === "w1:p2") as any;
  a2.prNew = 2;
  try {
    const w = await boot();
    const d = w.document;
    expect(d.querySelector('[data-card="w1:p2"] .prcmark')!.textContent).toBe("PR 2");
    expect(d.querySelector('[data-card="w1:p2"] .prcmark')!.getAttribute("title")).toBe("2 neue PR-Kommentare");
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    const card = await until(() => d.querySelector(".feed .prccard"));
    expect(card.textContent).toContain("2 neue Kommentare zum PR");
    expect(card.textContent).toContain("src/a.ts:10");
    expect(card.querySelector(".prcbody strong")!.textContent).toBe("umbauen");
    // Einen wählen und an den Agent geben
    const cb = d.querySelector('[data-prc-sel="z2"]') as any;
    cb.click();
    const send = await until(() => [...d.querySelectorAll("[data-prc-send]")].find(b => b.textContent === "An Agent geben (1)"));
    calls.length = 0;
    (send as any).click();
    const p = await until(() => calls.find(c => c.p === "/api/agents/w1:p2/prompt"));
    expect(p.body.text).toContain("src/a.ts:10, von anna");
    expect(p.body.text).toContain("> Hier fehlt ein Test");
    expect(p.body.text).not.toContain("umbauen");
    const done = await until(() => calls.find(c => c.p === "/api/agents/w1:p2/git/prcomments/done"));
    expect(done.body.ids).toEqual(["z2"]);
    await until(() => d.querySelector(".feed .prccard") && d.querySelector(".feed .prccard")!.textContent!.includes("1 neuer Kommentar zum PR"));
    // Den Rest als erledigt
    (d.querySelector("[data-prc-done]") as any).click();
    await until(() => !d.querySelector(".feed .prccard"));
    await w.happyDOM.abort(); w.close();
  } finally { delete a2.prNew; fake.PRC = undefined; }
});

test("Tab CI: Leiste mit Agent reparieren lassen, im geöffneten Lauf derselbe Knopf", async () => {
  const ag = (STATE as any).agents[1], was = ag.status; ag.status = "idle";
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelector(".cfgrow [data-ci-fix]"));
    (d.querySelector('.segv [data-view="ci"]') as any).click();
    const bar = await until(() => d.querySelector("#cifixbar .cifixbar"));
    expect(bar.textContent).toContain("CI #412");
    (await until(() => d.querySelector('[data-ci-run="7"]')) as any).click();
    const b = await until(() => d.querySelector("[data-ci-fix-run]"));
    (b as any).click();
    await until(() => d.getElementById("msg") && (d.getElementById("msg") as any).value.includes("Lauf „CI #412“"));
    await w.happyDOM.abort(); w.close();
  } finally { ag.status = was; }
}, 15_000);
