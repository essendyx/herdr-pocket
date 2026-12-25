// PR-Wächter (server/prwatch.ts): Einstellungen, Beurteilung, einmalige Meldung, Ruhezeit, Störungen
import { test, expect } from "bun:test";
import { cleanPrWatch, mergePrWatch, judge, openPrs, parsePr, PrWatcher, watchPush, watchText, EVERY, type Hanging, type PrInfo, type PrWatchSettings } from "../server/prwatch.ts";

const pr = (x: Partial<PrInfo> = {}): PrInfo => ({ repo: "me/shop", number: 7, title: "Kasse", url: "https://github.com/me/shop/pull/7", draft: false, labels: [], mergeable: "yes", state: "CLEAN", review: "", ci: "ok", failed: [], auto: true, autoAllowed: true, ...x });
const DEF = cleanPrWatch({}, ["me/app"]);

test("Einstellungen: aus als Vorgabe, Repos zum Auslassen, Ungültiges abgelehnt", () => {
  expect(DEF).toEqual({ on: false, channels: ["push"], email: "", skip: ["me/app"] });
  expect(cleanPrWatch({ skip: [] }, ["me/app"]).skip).toEqual([]);
  expect(cleanPrWatch({ on: "ja", channels: ["fax"], skip: ["a/b", "kaputt", 3] }, [])).toEqual({ on: false, channels: [], email: "", skip: ["a/b"] });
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
  const o = { prs: [] as PrInfo[], now: 1_800_000_000_000, quiet: false, fail: false, broken: false, sent: [] as Hanging[][] };
  const w = new PrWatcher({
    settings: () => ({ ...DEF, on: true, ...s }), state: { seen: {} }, save: () => {}, ready: () => true, quiet: () => o.quiet, now: () => o.now,
    load: async () => { if (o.broken) throw new Error("GitHub weg"); return o.prs; },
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
