// PR-Wächter (server/prwatch.ts): Einstellungen, Beurteilung, einmalige Meldung, Ruhezeit, Störungen
import { test, expect } from "bun:test";
import { cleanPrWatch, mergePrWatch, judge, addEvent, eventText, mainItems, mainRuns, openPrs, parsePr, repairPr, reasonText, PrWatcher, watchPush, watchText, EVERY, type Hanging, type Mains, type PrInfo, type Run, type WatchEvent, type PrWatchSettings } from "../server/prwatch.ts";

const pr = (x: Partial<PrInfo> = {}): PrInfo => ({ repo: "me/shop", number: 7, title: "Kasse", url: "https://github.com/me/shop/pull/7", draft: false, labels: [], mergeable: "yes", state: "CLEAN", review: "", ci: "ok", failed: [], auto: true, autoAllowed: true, sha: "abc", runs: [], method: "SQUASH", head: "feature/x", base: "main", fork: false, ...x });
const DEF: PrWatchSettings = { ...cleanPrWatch({}), skip: ["me/app"] };

test("Einstellungen: aus als Vorgabe, Repos zum Auslassen, Ungültiges abgelehnt", () => {
  expect(cleanPrWatch({})).toEqual({ on: false, repair: true, agent: false, main: true, channels: ["push"], email: "", tgChat: "", waChat: "", skip: [] });
  expect(cleanPrWatch({ tgChat: "-5" }).tgChat).toBe("");
  expect(mergePrWatch(cleanPrWatch({}), { tgChat: "-5119708328" }).tgChat).toBe("-5119708328");
  expect(() => mergePrWatch(cleanPrWatch({}), { tgChat: "abc" })).toThrow("Telegram-Gruppe ist ungültig");
  expect(cleanPrWatch({ on: "ja", channels: ["fax"], skip: ["a/b", "kaputt", 3] })).toEqual({ on: false, repair: true, agent: false, main: true, channels: [], email: "", tgChat: "", waChat: "", skip: ["a/b"] });
  expect(mergePrWatch(DEF, { skip: "a/b, A/B  c/d" }).skip).toEqual(["a/b", "c/d"]);
  expect(mergePrWatch(DEF, { on: true, channels: ["telegram", "push"] })).toMatchObject({ on: true, channels: ["push", "telegram"] });
  for (const b of [{ skip: "nurname" }, { channels: ["fax"] }, { email: "x" }, { on: true, channels: [] }]) expect(() => mergePrWatch(DEF, b)).toThrow();
});

test("Beurteilung: jeder Grund, und was in Ordnung ist", () => {
  const cases: [Partial<PrInfo>, ReturnType<typeof judge>][] = [
    [{ mergeable: "conflict", ci: "none" }, "conflict"], [{ mergeable: "unknown" }, "unknown"], [{ ci: "fail" }, "ci-failed"], [{ ci: "run" }, "ci-long"],
    [{ ci: "none", state: "BLOCKED" }, "ci-missing"], [{ ci: "none", state: "BLOCKED", review: "REVIEW_REQUIRED" }, null], [{ auto: false }, "no-auto"],
    [{ auto: false, autoAllowed: false }, null], [{ state: "BEHIND" }, "behind"], [{}, "stuck"], [{ state: "BLOCKED", review: "REVIEW_REQUIRED" }, null],
    [{ draft: true, mergeable: "conflict" }, null], [{ labels: ["warten"], mergeable: "conflict" }, null],
  ];
  for (const [x, r] of cases) expect([x, judge(pr(x))]).toEqual([x, r]);
});

function setup(s: Partial<PrWatchSettings> = {}) {
  const o = { prs: [] as PrInfo[], mains: { list: [], bad: [] } as Mains, now: 1_800_000_000_000, quiet: false, fail: false, broken: false, noFix: false, fixes: [] as string[], can: "go" as "go" | "wait" | "none" | "bad", agents: [] as string[], sent: [] as Hanging[][] };
  const w = new PrWatcher({
    settings: () => ({ ...DEF, on: true, ...s }), state: { seen: {} }, save: () => {}, ready: () => true, quiet: () => o.quiet, now: () => o.now,
    load: async () => { if (o.broken) throw new Error("GitHub weg"); return o.prs; }, mains: async () => o.mains,
    repair: async (p, r) => { o.fixes.push(p.number + " " + r); if (o.noFix) throw new Error("abgelehnt"); },
    agent: async (p, r) => o.can === "wait" || o.can === "none" ? o.can : async () => { o.agents.push(p.sha + " " + r); if (o.can === "bad") throw new Error("kein Platz"); },
    send: { push: async l => { if (o.fail) throw new Error("kein Gerät"); o.sent.push(l); }, telegram: async () => {}, email: async () => {} },
  });
  const step = async (min = 10) => { o.now += min * 60_000; await w.tick(); };
  return { o, w, step };
}

test("Meldet erst, wenn der Grund besteht, dann genau einmal, nach Behebung wieder", async () => {
  const { o, w, step } = setup();
  o.prs = [pr({ mergeable: "conflict" }), pr({ repo: "ME/app", number: 1, mergeable: "conflict" })];
  await step(); expect(o.sent.length).toBe(0);
  expect(w.state.hanging!.map(h => h.repo)).toEqual(["me/shop"]);
  await step(); expect(o.sent).toEqual([[{ repo: "me/shop", number: 7, title: "Kasse", url: "https://github.com/me/shop/pull/7", reason: "conflict" }]]);
  await step(); await step(); expect(o.sent.length).toBe(1);
  // GitHub rechnet noch: der bekannte Stand gilt weiter, keine zweite Meldung
  o.prs = [pr({ mergeable: "unknown" })]; await step();
  o.prs = [pr({ mergeable: "conflict" })]; await step(); await step(); expect(o.sent.length).toBe(1);
  o.prs = [pr({ ci: "run" })]; await step(); expect(w.state.hanging).toEqual([]);
  o.prs = [pr({ mergeable: "conflict" })]; await step(); await step(); expect(o.sent.length).toBe(2);
});

test("Takt: höchstens alle 10 Minuten, Jetzt prüfen meldet nichts", async () => {
  const { o, w } = setup(); let n = 0; const load = (w as any).d.load; (w as any).d.load = () => { n++; return load(); };
  await w.tick(); o.now += EVERY - 1; await w.tick(); expect(n).toBe(1);
  o.now += 1; await w.tick(); expect(n).toBe(2);
  o.prs = [pr({ mergeable: "conflict" })]; await w.check(false); o.now += 60 * 60_000; await w.check(false);
  expect(o.sent.length).toBe(0); expect(w.state.hanging!.length).toBe(1);
});

test("Laufende CI zählt erst nach einer Stunde, rote nach 20 Minuten", async () => {
  const { o, w, step } = setup();
  o.prs = [pr({ ci: "run" })]; for (let i = 0; i < 6; i++) await step();
  expect([w.state.hanging, o.sent.length]).toEqual([[], 0]);
  await step(); expect(o.sent.at(-1)![0].reason).toBe("ci-long");
  o.prs = [pr({ ci: "fail", failed: ["Tests"] })]; await step(); await step(); expect(o.sent.length).toBe(1);
  await step(); expect(o.sent.at(-1)![0]).toMatchObject({ reason: "ci-failed", failed: ["Tests"] });
});

test("Ruhezeit und gescheiterter Versand: später noch einmal; Störung bei GitHub vergisst nichts", async () => {
  const { o, w, step } = setup();
  o.prs = [pr({ auto: false })]; o.quiet = true; await step(); await step(); await step(); expect(o.sent.length).toBe(0);
  o.quiet = false; o.fail = true; await step(); expect(w.state.sent).toEqual([{ channel: "push", error: "kein Gerät" }]);
  o.fail = false; await step(); expect(o.sent.length).toBe(1);
  o.broken = true; await step(); expect(w.state.error).toBe("GitHub weg");
  o.broken = false; await step(); expect(w.state.error).toBeUndefined(); expect(o.sent.length).toBe(1);
});

test("GitHub-Antwort: Felder, rote Checks, zweite Seite, neue Anfrage bei unbekanntem Konflikt", async () => {
  const node = (n: number, x: any = {}) => ({ number: n, title: "T", url: "u", mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", repository: { nameWithOwner: "me/shop", autoMergeAllowed: true }, labels: { nodes: [{ name: "a" }] },
    commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE", contexts: { nodes: [{ name: "Tests", conclusion: "FAILURE" }, { name: "Lint", conclusion: "SUCCESS" }, { context: "deploy", state: "ERROR" }] } } } }] }, ...x });
  expect(parsePr(node(1))).toMatchObject({ ci: "fail", failed: ["Tests", "deploy"], auto: false, autoAllowed: true, labels: ["a"], mergeable: "yes" });
  expect(parsePr({})).toBeNull();
  const page = (nodes: any[], next = "") => ({ code: 0, err: "", out: JSON.stringify({ data: { search: { nodes, pageInfo: { hasNextPage: !!next, endCursor: next } } } }) });
  const calls: string[][] = [], res = [page([node(1, { mergeable: "UNKNOWN" })], "c1"), page([node(2)]), page([node(1)], "c1"), page([node(2)])];
  const l = await openPrs(async a => { calls.push(a); return res.shift()!; }, async () => {});
  expect(l.map(p => [p.number, p.mergeable])).toEqual([[1, "yes"], [2, "yes"]]);
  expect(calls[1]).toContain("after=c1"); expect(calls.length).toBe(4);
  await expect(openPrs(async () => ({ code: 1, out: "", err: "nicht angemeldet\n" }))).rejects.toThrow("nicht angemeldet");
});

test("Texte: Einzahl, Mehrzahl, rote Checks, kurze Push", () => {
  const h: Hanging = { repo: "me/shop", number: 7, title: "Kasse", url: "https://x", reason: "ci-failed", failed: ["Tests"] };
  expect(watchText([h], "de", true)).toBe("**Pull Request hängt**\n\n**me/shop #7**: Kasse\nCI rot (Tests)\nhttps://x");
  expect(watchPush([h, { ...h, reason: "conflict" }], "en")).toEqual({ title: "2 pull requests are stuck", body: "shop #7: CI failed (Tests)\nshop #7: Merge conflict" });
  expect(watchPush(Array(50).fill(h), "de", 100).body).toMatch(/\+ \d+ weitere$/);
});

test("Reparatur: rote CI einmal je Commit neu starten, gemeldet erst, wenn sie rot bleibt; auch in der Ruhezeit", async () => {
  const { o, w, step } = setup(); const red = { ci: "fail" as const, failed: ["Tests"], runs: [5] };
  o.quiet = true; o.prs = [pr(red)]; await step(); expect(o.fixes).toEqual([]);
  await step(); expect(o.fixes).toEqual(["7 ci-failed"]); expect(w.state.hanging![0].repair).toBe("now");
  o.quiet = false; o.prs = [pr({ ci: "run" })]; await step();
  o.prs = [pr(red)]; await step(); await step(); expect(o.sent.length).toBe(0);
  await step(); expect(o.fixes.length).toBe(1); expect(o.sent).toHaveLength(1);
  expect(reasonText(o.sent[0][0], "de")).toBe("CI rot (Tests), automatische Reparatur hat nicht geholfen");
  o.prs = [pr({ ...red, sha: "neu" })]; await step(); expect(o.fixes.length).toBe(2);
});

test("Reparatur: hängendes Auto-Merge ohne Meldung, abgelehnt höchstens dreimal, nie bei Konflikt, ohne Auto-Merge oder abgeschaltet", async () => {
  const a = setup(); a.o.prs = [pr()]; await a.step(); await a.step(); expect([a.o.fixes, a.o.sent.length]).toEqual([["7 stuck"], 0]);
  a.o.prs = []; await a.step(); expect([a.w.state.fixed, a.o.sent.length]).toEqual([undefined, 0]);
  const b = setup(); b.o.noFix = true; b.o.prs = [pr({ state: "BEHIND" })]; for (let i = 0; i < 8; i++) await b.step();
  expect([b.o.fixes.length, b.o.sent.length, b.w.state.hanging![0].repair]).toEqual([3, 1, "failed"]);
  const c = setup(); c.o.prs = [pr({ mergeable: "conflict" }), pr({ number: 8, auto: false }), pr({ number: 9, labels: ["warten"] }), pr({ number: 10, ci: "fail" })];
  const d = setup({ repair: false }); d.o.prs = [pr()];
  for (const x of [c, d]) { for (let i = 0; i < 4; i++) await x.step(); await x.w.check(false); expect(x.o.fixes).toEqual([]); expect(x.o.sent.length).toBeGreaterThan(0); }
});

test("Reparatur: Befehle an GitHub, Auto-Merge wird nach einem Aussetzer doch wieder eingeschaltet", async () => {
  const calls: string[] = []; let bad = 0;
  const exec = async (a: string[]) => { calls.push(a.slice(1).join(" ")); return a.includes("--auto") && bad-- > 0 ? { code: 1, out: "", err: "HTTP 502\n" } : { code: 0, out: "", err: "" }; };
  await repairPr(exec, pr({ runs: [5, 6] }), "ci-failed"); await repairPr(exec, pr(), "behind");
  bad = 1; await repairPr(exec, pr(), "stuck", async () => {});
  const on = "pr merge 7 -R me/shop --auto --squash --match-head-commit abc";
  expect(calls).toEqual(["api -X POST repos/me/shop/actions/runs/5/rerun-failed-jobs", "api -X POST repos/me/shop/actions/runs/6/rerun-failed-jobs",
    "api -X PUT repos/me/shop/pulls/7/update-branch -f expected_head_sha=abc", "pr merge 7 -R me/shop --disable-auto", on, on]);
  bad = 9; await expect(repairPr(exec, pr(), "stuck", async () => {})).rejects.toThrow("HTTP 502");
  expect(parsePr({ number: 1, repository: { nameWithOwner: "a/b" }, autoMergeRequest: { mergeMethod: "SQUASH" }, commits: { nodes: [{ commit: { oid: "s", statusCheckRollup: { state: "FAILURE", contexts: { nodes: [
    { name: "A", conclusion: "FAILURE", checkSuite: { workflowRun: { databaseId: 5 } } }, { name: "B", conclusion: "FAILURE", checkSuite: { workflowRun: { databaseId: 5 } } }, { name: "C", conclusion: "CANCELLED", checkSuite: { workflowRun: { databaseId: 6 } } }] } } } }] } })).toMatchObject({ sha: "s", runs: [5], method: "SQUASH" });
});

test("Agent: aus als Vorgabe; bei Konflikt einer je Commit, höchstens drei je PR, in der Meldung genannt", async () => {
  const off = setup(); off.o.prs = [pr({ mergeable: "conflict" })]; for (let i = 0; i < 4; i++) await off.step(); expect(off.o.agents).toEqual([]);
  const { o, w, step } = setup({ agent: true }); const c = (sha: string) => [pr({ mergeable: "conflict", sha })];
  o.prs = c("a"); await step(); expect(o.agents).toEqual([]);
  await w.check(false); expect(o.agents).toEqual([]);
  for (let i = 0; i < 4; i++) await step(); expect(o.agents).toEqual(["a conflict"]);
  expect(o.sent).toHaveLength(1); expect(reasonText(o.sent[0][0], "de")).toBe("Merge-Konflikt, ein Agent wurde dafür gestartet");
  for (const s of ["b", "c", "d", "e"]) { o.prs = c(s); await step(); await step(); }
  expect(o.agents).toEqual(["a conflict", "b conflict", "c conflict"]); expect(w.state.hanging![0].agent).toBe("limit");
  o.prs = []; await step(); expect(w.state.agents).toBeUndefined();
});

test("Agent: rote CI erst nach dem Neustart; Entwurf, warten und fehlendes Auto-Merge nie", async () => {
  const { o, step } = setup({ agent: true }), red = { ci: "fail" as const, failed: ["Tests"], runs: [5] };
  o.prs = [pr(red)]; await step(); await step(); expect([o.fixes.length, o.agents.length]).toEqual([1, 0]);
  o.prs = [pr({ ci: "run" })]; await step();
  o.prs = [pr(red)]; await step(); await step(); expect(o.agents).toEqual([]);
  await step(); expect(o.agents).toEqual(["abc ci-failed"]);
  const n = setup({ agent: true }); n.o.prs = [pr({ auto: false }), pr({ number: 8, draft: true, mergeable: "conflict" }), pr({ number: 9, labels: ["warten"], mergeable: "conflict" })];
  for (let i = 0; i < 4; i++) await n.step(); expect(n.o.agents).toEqual([]);
});

test("Agent: wartet, solange schon einer daran arbeitet, und meldet dann den Start; gescheiterter Start zählt; ohne Projektordner nur Meldung", async () => {
  const a = setup({ agent: true }); a.o.can = "wait"; a.o.prs = [pr({ mergeable: "conflict" })]; for (let i = 0; i < 4; i++) await a.step();
  expect([a.o.agents.length, a.o.sent.length]).toEqual([0, 1]);
  a.o.can = "go"; await a.step(); expect([a.o.agents.length, a.o.sent.length, a.o.sent[1][0].agent]).toEqual([1, 2, "started"]);
  const b = setup({ agent: true }); b.o.can = "bad"; b.o.prs = [pr({ mergeable: "conflict" })]; for (let i = 0; i < 5; i++) await b.step();
  expect([b.o.agents.length, b.w.state.hanging![0].agent]).toEqual([1, "failed"]);
  const c = setup({ agent: true }); c.o.can = "none"; c.o.prs = [pr({ mergeable: "conflict" })]; await c.step(); await c.step(); expect(c.o.sent[0][0].agent).toBe("none");
});

const run = (x: Partial<Run> = {}): Run => ({ id: 50, wf: 9, name: "CI", path: ".github/workflows/ci.yml", event: "push", status: "completed", conclusion: "failure", sha: "abc", url: "https://github.com/me/shop/actions/runs/50", ...x });
const main = (x: Partial<Run> = {}, head = "abc") => mainItems("me/shop", "main", head, [run(x)]);

test("Hauptbranch: der neueste aussagekräftige Lauf je Workflow zählt", () => {
  const f = (...l: Partial<Run>[]) => mainItems("me/shop", "main", "abc", l.map(run)).map(p => p.ci);
  expect(f({}, { conclusion: "success" })).toEqual(["fail"]); expect(f({ conclusion: "success" }, {})).toEqual(["ok"]);
  expect(f({ conclusion: "skipped" }, {})).toEqual(["ok"]); expect(f({ conclusion: "cancelled" }, {})).toEqual(["fail"]);
  expect(f({ status: "in_progress", conclusion: null }, {})).toEqual(["run"]);
  expect(f({ event: "pull_request" }, { path: "dynamic/dependabot/dependabot-updates" })).toEqual([]);
  expect(f({}, { wf: 10, conclusion: "timed_out" })).toEqual(["fail", "fail"]);
  expect(judge(main()[0])).toBe("ci-failed"); expect(judge(main({ conclusion: "success" })[0])).toBeNull();
});

test("Hauptbranch: gelöschte Workflows und ausgelassene Repos fehlen, ein kaputtes Repo stört die anderen nicht", async () => {
  const calls: string[] = [], repo = (n: string) => ({ nameWithOwner: n, defaultBranchRef: { name: "main", target: { oid: "abc" } } });
  const exec = async (a: string[]) => {
    const c = a.slice(2).join(" "); calls.push(c); const ok = (x: unknown) => ({ code: 0, out: JSON.stringify(x), err: "" });
    if (c.startsWith("graphql")) return ok({ data: { viewer: { repositories: { pageInfo: { hasNextPage: false }, nodes: [repo("me/shop"), repo("me/App"), repo("me/weg"), { nameWithOwner: "me/leer", defaultBranchRef: null }] } } } });
    if (c.includes("me/weg")) return { code: 1, out: "", err: "HTTP 502\n" };
    return c.includes("/workflows") ? ok([9]) : ok([run(), run({ wf: 10, name: "Alt" })]);
  };
  const r = await mainRuns(exec, new Set(["me/app"]), Date.parse("2026-12-26T10:00:00Z"));
  expect(r.list.map(p => p.title)).toEqual(["CI"]); expect(r).toMatchObject({ bad: ["me/weg"], error: "me/weg: HTTP 502" });
  expect(calls.join()).toContain("created=>=2026-12-19"); expect(calls.join()).not.toContain("me/App/");
  expect(await mainRuns(async () => ({ code: 1, out: "", err: "aus" }), new Set())).toEqual({ list: [], bad: null, error: "aus" });
});

test("Hauptbranch: einmal neu starten, dann ein Agent und eine Meldung; Störung vergisst nichts, grün räumt auf", async () => {
  const { o, w, step } = setup({ agent: true }), set = (list: PrInfo[], bad: string[] | null = []) => { o.mains = { list, bad }; };
  set(main()); await step(); await step(); expect([o.fixes, o.agents, o.sent.length]).toEqual([["9 ci-failed"], [], 0]);
  set(main({ status: "in_progress", conclusion: null })); await step(); expect(w.state.hanging).toEqual([]);
  set(main()); await step(); await step(); await step();
  expect([o.fixes.length, o.agents, o.sent.length]).toEqual([1, ["abc ci-failed"], 1]);
  expect(o.sent[0][0]).toMatchObject({ main: "main", repo: "me/shop", title: "CI", repair: "done", agent: "started" });
  for (const bad of [null, ["me/shop"]]) { set([], bad); await step(); expect(w.state.hanging!.length).toBe(1); }
  set(main()); await step(); await step(); expect([o.fixes.length, o.agents.length, o.sent.length, w.state.checked]).toEqual([1, 1, 1, 0]);
  set(main({ conclusion: "success" })); await step(); expect([w.state.hanging, w.state.agents, w.state.fixed]).toEqual([[], undefined, { "me/shop@9": expect.anything() }]);
});

test("Hauptbranch: alter Commit wird nicht neu gestartet, der Agent kommt trotzdem; Schalter aus und ausgelassen: nichts", async () => {
  const a = setup({ agent: true }); a.o.mains = { list: main({}, "neuer"), bad: [] }; for (let i = 0; i < 4; i++) await a.step();
  expect([a.o.fixes, a.o.agents, a.o.sent.length]).toEqual([[], ["abc ci-failed"], 1]);
  for (const s of [{ main: false }, { skip: ["ME/shop"] }]) { const b = setup({ agent: true, ...s }); b.o.mains = { list: main(), bad: [] }; for (let i = 0; i < 4; i++) await b.step(); expect([b.o.fixes, b.o.agents, b.o.sent, b.w.state.hanging]).toEqual([[], [], [], []]); }
});

test("Hauptbranch: Texte der Meldung", () => {
  const h: Hanging = { main: "main", repo: "me/shop", number: 9, title: "CI", url: "https://x", reason: "ci-failed" }, p: Hanging = { repo: "me/shop", number: 7, title: "Kasse", url: "https://y", reason: "conflict" };
  expect(watchText([h], "de", true)).toBe("**CI auf dem Hauptbranch rot**\n\n**me/shop (main)**: CI\nCI rot\nhttps://x");
  expect(watchPush([h, p], "de")).toEqual({ title: "2 Probleme auf GitHub", body: "shop (main): CI, CI rot\nshop #7: Merge-Konflikt" });
});

const kinds = (w: PrWatcher) => (w.state.log || []).map(e => e.kind).reverse();
test("Verlauf: gefunden, neu gestartet, wieder grün; Agent mit Chat, gemeldet, gemergt", async () => {
  const { o, w, step } = setup({ agent: true }), red = { ci: "fail" as const, failed: ["Tests"], runs: [5] };
  o.prs = [pr(red)]; await step(); await step(); expect(kinds(w)).toEqual(["found", "repair"]);
  // Läuft die CI noch, ist der Ausgang offen
  o.prs = [pr({ ci: "run" })]; await step(); expect(kinds(w)).toEqual(["found", "repair"]);
  o.prs = [pr()]; await w.check(false); expect(kinds(w)).toEqual(["found", "repair", "green"]);
  // Frisch grün und noch offen ist ein Übergang, erst nach der Frist steht er im Verlauf
  await step(); expect(kinds(w)).toEqual(["found", "repair", "green", "found", "repair"]);
  const c = setup({ agent: true }); (c.w as any).d.agent = async () => async () => ({ pane: "w1:p2", dir: "/src/shop-autofix" });
  c.o.prs = [pr({ mergeable: "conflict" })]; for (let i = 0; i < 4; i++) await c.step();
  expect(kinds(c.w)).toEqual(["found", "agent", "sent"]);
  expect(c.w.state.log![1]).toMatchObject({ pane: "w1:p2", dir: "/src/shop-autofix", repo: "me/shop", number: 7, title: "Kasse", at: c.o.now - 2 * EVERY });
  c.o.prs = []; await c.step(); expect(kinds(c.w)).toEqual(["found", "agent", "sent", "closed"]); expect(c.w.state.cases).toBeUndefined();
});

test("Verlauf: Hauptbranch wieder grün; ausgelassen endet still; übersteht den Neustart ohne Doppelte", async () => {
  const a = setup(); a.o.mains = { list: main(), bad: [] }; await a.step(); expect(kinds(a.w)).toEqual(["found"]);
  // Neustart: neuer Wächter mit dem gespeicherten Stand
  const b = setup(); b.w.state = JSON.parse(JSON.stringify(a.w.state)); b.o.now = a.o.now; b.o.mains = a.o.mains; await b.step(); expect(kinds(b.w)).toEqual(["found", "repair"]);
  b.o.mains = { list: [], bad: ["me/shop"], error: "me/shop: HTTP 502" }; await b.step(); await b.step(); expect(kinds(b.w)).toEqual(["found", "repair", "main-error"]);
  b.o.mains = { list: main({ conclusion: "success" }), bad: [] }; await b.step(); expect(b.w.state.log![0]).toMatchObject({ kind: "green", main: "main", title: "CI" });
  const c = setup(); c.o.prs = [pr({ mergeable: "conflict" })]; await c.step(); (c.w as any).d.settings = () => ({ ...DEF, on: true, skip: ["me/shop"] }); await c.step(); expect([kinds(c.w), c.w.state.cases]).toEqual([["found"], undefined]);
});

test("Verlauf: Fehler stehen darin, dieselbe Störung zählt hoch, höchstens 100 Einträge", async () => {
  const { o, w, step } = setup(); o.broken = true; await step(); await step(); await step();
  expect(w.state.log).toHaveLength(1); expect(w.state.log![0]).toMatchObject({ kind: "error", error: "GitHub weg", n: 3, at: o.now });
  o.broken = false; o.noFix = true; o.fail = true; o.prs = [pr({ state: "BEHIND" })]; for (let i = 0; i < 4; i++) await step();
  expect(w.state.log!.find(e => e.kind === "repair-failed")).toMatchObject({ error: "abgelehnt", n: 3 });
  expect(w.state.log!.find(e => e.kind === "send-failed")).toMatchObject({ error: "kein Gerät", channels: ["push"] });
  let l: WatchEvent[] = []; for (let i = 0; i < 130; i++) l = addEvent(l, { at: i, kind: "found", repo: "a/b", number: i }); expect([l.length, l[0].at]).toEqual([100, 129]);
  expect(eventText({ at: 0, kind: "repair", reason: "ci-failed" }, "de")).toBe("CI neu gestartet");
  expect(eventText({ at: 0, kind: "sent", channels: ["telegram", "email"] }, "en")).toBe("Reported by Telegram, Email");
});
