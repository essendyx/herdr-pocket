// Nächtliches Aufräumen (server/nightclean.ts): echtes git mit bare origin, gh antwortet der Test
import { test, expect, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, symlinkSync, realpathSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { cfgOf, parseCfg, schedOf, mergeRefs, cleanRefs, seenWork, runClean, summaryOf, NightClean, CfgError, type CleanDeps, type AgentRef, type Report, type NightState } from "../server/nightclean.ts";
import type { Exec } from "../server/git.ts";

const DAY = 86_400_000, NOW = Date.now(), OLD = NOW - 30 * DAY;
const roots: string[] = [];
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });
const realExec: Exec = async (cmd, o = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
// git mit altem Datum (Commit und Reflog), sonst wäre jeder Test-Branch zu jung
async function g(dir: string, args: string[], at = OLD) {
  const date = Math.floor(at / 1000) + " +0000";
  const r = await realExec(["git", "-C", dir, "-c", "user.name=T", "-c", "user.email=t@x", ...args], { env: { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  if (r.code !== 0) throw new Error(args.join(" ") + ": " + r.err);
  return r.out.trim();
}
type Pr = { number: number; state: string; headRefOid: string; closedAt: string | null; isCrossRepository: boolean };
async function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "herdr-nc-"))); roots.push(base);
  const root = join(base, "src"), repo = join(root, "app"), origin = join(base, "origin.git");
  mkdirSync(repo, { recursive: true });
  await realExec(["git", "init", "-q", "--bare", "-b", "main", origin]);
  await g(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, ".gitignore"), "node_modules\n*.geheim\n"); await g(repo, ["add", "."]); await g(repo, ["commit", "-q", "-m", "Start"]);
  await g(repo, ["remote", "add", "origin", origin]); await g(repo, ["push", "-q", "-u", "origin", "main"]);
  const prs: Record<string, Pr[]> = {}, refs: AgentRef[] = [], removed: string[] = [];
  const st = { busy: [] as string[] | null, live: new Set<string>(), def: "main", ghFail: "", ended: [] as { dir: string; at: number }[], gh: 0 };
  const exec: Exec = async (cmd, o) => {
    if (cmd[0] !== "gh") return realExec(cmd, o);
    st.gh++;
    if (st.ghFail) return { code: 1, out: "", err: st.ghFail };
    if (cmd[1] === "repo") return { code: 0, out: JSON.stringify({ defaultBranchRef: { name: st.def } }), err: "" };
    return { code: 0, out: JSON.stringify(prs[cmd[cmd.indexOf("--head") + 1]] || []), err: "" };
  };
  const d: CleanDeps = { exec, root: () => root, roots: () => [root], canon: p => p, busy: async () => st.busy, live: () => st.live, refs: () => refs, ended: () => st.ended, removed: x => removed.push(x) };
  let n = 0;
  // Branch mit einem Commit, gepusht, dazu PR; wt: als Worktree <root>/app-<name>
  async function branch(name: string, o: { wt?: boolean; dir?: string; state?: string; closedAt?: number; agent?: boolean; push?: boolean; msg?: string; at?: number } = {}) {
    const dir = o.dir || join(root, "app-" + name), work = o.wt === false ? join(base, "tmp-" + name) : dir;
    await g(repo, ["worktree", "add", "-q", "-b", name, work, "main"], o.at);
    writeFileSync(join(work, name + ".txt"), name); await g(work, ["add", "."], o.at); await g(work, ["commit", "-q", "-m", o.msg || name], o.at);
    if (o.push !== false) await g(work, ["push", "-q", "-u", "origin", name], o.at);
    const tip = await g(work, ["rev-parse", "HEAD"]);
    if (o.wt === false) await g(repo, ["worktree", "remove", work]);
    if (o.state !== "") prs[name] = [{ number: ++n, state: o.state || "MERGED", headRefOid: tip, closedAt: o.state === "OPEN" ? null : new Date(o.closedAt ?? OLD).toISOString(), isCrossRepository: false }];
    if (o.agent !== false) refs.push({ main: repo, branch: name, dir: o.wt === false ? "" : dir, at: OLD, by: ["s-" + name] });
    return { dir, tip };
  }
  const has = async (b: string) => (await realExec(["git", "-C", repo, "show-ref", "--verify", "-q", "refs/heads/" + b])).code === 0;
  const run = (dry = false, minDays = 7) => runClean(d, { dry, minDays, now: NOW });
  return { base, root, repo, origin, d, st, prs, refs, removed, branch, has, run };
}
const names = (l: { branch: string }[]) => l.map(x => x.branch).sort();

test("gemergter und geschlossener PR eines beendeten Agents: Worktree und Branch weg, Register nachgeführt", async () => {
  const s = await setup();
  const a = await s.branch("feat-a"), b = await s.branch("feat-b", { state: "CLOSED" });
  // Beim geschlossenen PR ist der Branch auf GitHub schon gelöscht: der Stand liegt weiter im PR
  await g(s.repo, ["push", "-q", "origin", "--delete", "feat-b"]);
  const r = await s.run();
  expect(names(r.gone)).toEqual(["feat-a", "feat-b"]);
  expect(r.gone.find(x => x.branch === "feat-b")).toEqual({ repo: "app", branch: "feat-b", dir: b.dir, pr: 2, state: "closed" });
  expect(r.kept).toEqual([]); expect(r.errors).toEqual([]);
  expect(existsSync(a.dir)).toBe(false); expect(existsSync(b.dir)).toBe(false);
  expect(await s.has("feat-a")).toBe(false); expect(await s.has("feat-b")).toBe(false); expect(await s.has("main")).toBe(true);
  expect(s.removed.sort()).toEqual([a.dir, b.dir]);
});

test("Probelauf: gleiches Ergebnis, aber nichts gelöscht", async () => {
  const s = await setup();
  const a = await s.branch("feat-a"); await s.branch("feat-b", { wt: false });
  const r = await s.run(true);
  expect(r.dry).toBe(true); expect(names(r.gone)).toEqual(["feat-a", "feat-b"]);
  expect(existsSync(a.dir)).toBe(true); expect(await s.has("feat-a")).toBe(true); expect(await s.has("feat-b")).toBe(true);
  expect(s.removed).toEqual([]);
});

test("ungespeicherte Änderungen bleiben: geändert, neu, ignoriert", async () => {
  const s = await setup();
  const a = await s.branch("a"), b = await s.branch("b"), c = await s.branch("c");
  writeFileSync(join(a.dir, "a.txt"), "anders"); writeFileSync(join(b.dir, "neu.txt"), "neu"); writeFileSync(join(c.dir, "x.geheim"), "x");
  const r = await s.run();
  expect(r.gone).toEqual([]);
  expect(Object.fromEntries(r.kept.map(k => [k.branch, k.why]))).toEqual({ a: "1 Datei geändert", b: "1 Datei geändert", c: "1 ignorierte Datei nicht gesichert" });
  for (const x of [a, b, c]) expect(existsSync(x.dir)).toBe(true);
});

test("nicht gepushte Commits nach dem PR bleiben, mit und ohne Worktree", async () => {
  const s = await setup();
  const a = await s.branch("a");
  writeFileSync(join(a.dir, "mehr.txt"), "m"); await g(a.dir, ["add", "."]); await g(a.dir, ["commit", "-q", "-m", "mehr"]);
  await s.branch("b", { wt: false }); s.prs.b[0].headRefOid = "0".repeat(40);
  await realExec(["git", "-C", s.repo, "push", "-q", "origin", "--delete", "b"]);
  const r = await s.run();
  expect(r.gone).toEqual([]);
  expect(r.kept.map(k => k.branch + ": " + k.why).sort()).toEqual(["a: Commits nicht gepusht", "b: Commits nicht gepusht"]);
  expect(await s.has("a")).toBe(true); expect(await s.has("b")).toBe(true);
});

test("lokaler Stand hinter dem PR oder ganz im Hauptzweig ist gesichert", async () => {
  const s = await setup();
  const a = await s.branch("a");
  writeFileSync(join(a.dir, "mehr.txt"), "m"); await g(a.dir, ["add", "."]); await g(a.dir, ["commit", "-q", "-m", "mehr"]); await g(a.dir, ["push", "-q"]);
  s.prs.a[0].headRefOid = await g(a.dir, ["rev-parse", "HEAD"]);
  await g(a.dir, ["reset", "-q", "--hard", "HEAD~1"]);
  await s.branch("b", { wt: false }); s.prs.b[0].headRefOid = "0".repeat(40);
  await g(s.repo, ["merge", "-q", "--no-ff", "-m", "Merge", "b"]); await g(s.repo, ["push", "-q"]);
  expect(names((await s.run()).gone)).toEqual(["a", "b"]);
});

test("offener PR oder keiner: bleibt, auch wenn daneben ein alter PR gemergt ist", async () => {
  const s = await setup();
  await s.branch("offen", { state: "OPEN" }); await s.branch("ohne", { state: "" }); await s.branch("beides");
  s.prs.beides.push({ number: 99, state: "OPEN", headRefOid: s.prs.beides[0].headRefOid, closedAt: null, isCrossRepository: false });
  const r = await s.run();
  expect(r.gone).toEqual([]);
  for (const b of ["offen", "ohne", "beides"]) expect(await s.has(b)).toBe(true);
});

test("PR gleichen Namens aus einem Fork zählt nicht", async () => {
  const s = await setup();
  await s.branch("patch-1"); s.prs["patch-1"][0].isCrossRepository = true; s.prs["patch-1"][0].headRefOid = "1".repeat(40);
  expect((await s.run()).gone).toEqual([]);
  expect(await s.has("patch-1")).toBe(true);
});

test("Standard-Branch, main und der im Hauptordner ausgecheckte Branch nie", async () => {
  const s = await setup();
  await s.branch("trunk", { wt: false }); await s.branch("aktuell", { wt: false }); await s.branch("master", { wt: false });
  s.st.def = "trunk"; s.prs.main = [{ ...s.prs.trunk[0] }];
  s.refs.push({ main: s.repo, branch: "main", dir: "", at: OLD, by: [] });
  await g(s.repo, ["checkout", "-q", "aktuell"]);
  const r = await s.run();
  expect(r.gone).toEqual([]);
  for (const b of ["main", "master", "trunk", "aktuell"]) expect(await s.has(b)).toBe(true);
});

test("laufender Agent: Ordner belegt, Unterordner belegt oder Sitzung noch da", async () => {
  const s = await setup();
  const a = await s.branch("a"), b = await s.branch("b"); await s.branch("c", { wt: false });
  s.st.busy = [a.dir, join(b.dir, "server")]; s.st.live = new Set(["s-c"]);
  const r = await s.run();
  expect(r.gone).toEqual([]); expect(existsSync(a.dir)).toBe(true); expect(existsSync(b.dir)).toBe(true); expect(await s.has("c")).toBe(true);
});

test("Agent startet während der Prüfung: Worktree bleibt", async () => {
  const s = await setup();
  const a = await s.branch("a");
  let n = 0; s.d.busy = async () => (++n > 1 ? [a.dir] : []);
  const r = await s.run();
  expect(r.gone).toEqual([]); expect(r.kept[0].why).toBe("Agent läuft darin");
  expect(existsSync(a.dir)).toBe(true); expect(await s.has("a")).toBe(true);
});

test("herdr nicht erreichbar: nichts anfassen, Fehler melden", async () => {
  const s = await setup();
  const a = await s.branch("a"); s.st.busy = null;
  const r = await s.run();
  expect(r.gone).toEqual([]); expect(r.errors).toEqual([{ repo: "", error: "herdr nicht erreichbar" }]); expect(existsSync(a.dir)).toBe(true);
});

test("Mindestalter: jüngste Aktivität zählt (PR, Commit, Agent)", async () => {
  const s = await setup(), jung = NOW - 2 * DAY;
  await s.branch("pr", { closedAt: jung }); await s.branch("commit", { at: jung });
  await s.branch("agent"); s.refs.find(x => x.branch === "agent")!.at = jung;
  const e = await s.branch("ende"); s.st.ended.push({ dir: e.dir, at: jung });
  expect((await s.run()).gone).toEqual([]);
  expect(names((await s.run(true, 1)).gone)).toEqual(["agent", "commit", "ende", "pr"]);
});

test("nur Branches von Agents: Register, Worktree-Ordner des Agents, beendeter Agent oder Co-Author", async () => {
  const s = await setup();
  await s.branch("mensch", { agent: false }); await s.branch("co", { agent: false, wt: false, msg: "x\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>" });
  await s.branch("cc", { agent: false, dir: join(s.repo, ".claude/worktrees/cc") });
  const e = await s.branch("beendet", { agent: false }); s.st.ended.push({ dir: join(e.dir, "sub"), at: OLD });
  expect(names((await s.run()).gone)).toEqual(["beendet", "cc", "co"]);
  expect(await s.has("mensch")).toBe(true);
});

test("gesperrter Worktree und Worktree außerhalb des Projektordners bleiben", async () => {
  const s = await setup();
  const a = await s.branch("zu"); await g(s.repo, ["worktree", "lock", a.dir]);
  const b = await s.branch("draussen", { dir: join(s.base, "woanders") });
  const r = await s.run();
  expect(r.gone).toEqual([]); expect(existsSync(a.dir)).toBe(true); expect(existsSync(b.dir)).toBe(true);
});

test("verlinktes node_modules hält den Worktree nicht fest, das Ziel bleibt", async () => {
  const s = await setup();
  mkdirSync(join(s.repo, "node_modules")); writeFileSync(join(s.repo, "node_modules/x.js"), "x");
  const a = await s.branch("a"); symlinkSync(join(s.repo, "node_modules"), join(a.dir, "node_modules"));
  expect(names((await s.run()).gone)).toEqual(["a"]);
  expect(existsSync(a.dir)).toBe(false); expect(existsSync(join(s.repo, "node_modules/x.js"))).toBe(true);
});

test("Ordner von Hand gelöscht: nur Eintrag und Branch gehen", async () => {
  const s = await setup();
  const a = await s.branch("a"); rmSync(a.dir, { recursive: true });
  expect(names((await s.run()).gone)).toEqual(["a"]);
  expect(await s.has("a")).toBe(false); expect(await g(s.repo, ["worktree", "list"])).not.toContain("app-a");
});

test("gh scheitert: nichts löschen, Fehler je Projekt; ohne GitHub-Remote still; ohne Kandidaten kein gh", async () => {
  const s = await setup();
  await s.run(); expect(s.st.gh).toBe(0);
  await s.branch("a"); s.st.ghFail = "HTTP 401: Bad credentials";
  const r = await s.run();
  expect(r.gone).toEqual([]); expect(r.errors).toEqual([{ repo: "app", error: "HTTP 401: Bad credentials" }]);
  s.st.ghFail = "none of the git remotes configured for this repository point to a known GitHub host";
  expect((await s.run()).errors).toEqual([]);
  expect(await s.has("a")).toBe(true);
});

test("Einstellungen: Vorgabe an und Probelauf, ungültige Werte abgelehnt", () => {
  expect(cfgOf({})).toEqual({ on: true, time: "03:30", minDays: 7, dry: true });
  expect(cfgOf({ on: false, time: "25:00", minDays: -1, dry: "nein" })).toEqual({ on: false, time: "03:30", minDays: 7, dry: true });
  expect(parseCfg({ time: "23:15", dry: false }, cfgOf({}))).toEqual({ on: true, time: "23:15", minDays: 7, dry: false });
  for (const b of [{ time: "7:5" }, { time: "24:00" }, { minDays: 0 }, { minDays: 2.5 }, { on: "ja" }, { dry: 1 }]) expect(() => parseCfg(b, cfgOf({}))).toThrow(CfgError);
});

test("Zeitpunkt: letzter geplanter Lauf, auch über Mitternacht", () => {
  expect(schedOf("03:30", new Date(2026, 11, 25, 3, 31).getTime())).toBe(new Date(2026, 11, 25, 3, 30).getTime());
  expect(schedOf("23:50", new Date(2026, 11, 25, 0, 5).getTime())).toBe(new Date(2026, 11, 24, 23, 50).getTime());
});

test("Register der Agent-Branches: Sitzungen zusammenführen, alte vergessen, kaputte Datei", async () => {
  const s = await setup(); const a = await s.branch("a");
  const seen = await seenWork(realExec, [{ key: "s1", dirs: [a.dir, s.repo, "/gibt/es/nicht"], branches: ["b"] }], NOW);
  expect(seen).toEqual([{ main: s.repo, branch: "a", dir: a.dir, at: NOW, by: ["s1"] }, { main: s.repo, branch: "b", dir: "", at: NOW, by: ["s1"] }]);
  const m = mergeRefs([{ main: s.repo, branch: "a", dir: "", at: OLD, by: ["s0"] }, { main: "/x", branch: "alt", dir: "", at: NOW - 400 * DAY, by: [] }], seen, NOW);
  expect(m.find(x => x.branch === "a")).toEqual({ main: s.repo, branch: "a", dir: a.dir, at: NOW, by: ["s0", "s1"] });
  expect(m.some(x => x.branch === "alt")).toBe(false);
  expect(cleanRefs({ a: 1 })).toEqual([]); expect(cleanRefs([{ main: 1 }, seen[0]])).toEqual([seen[0]]);
});

const rep = (o: Partial<Report> = {}): Report => ({ at: NOW, ms: 5, dry: false, gone: [], kept: [], errors: [], ...o });
const it = (repo: string, branch: string, dir: string | null) => ({ repo, branch, dir, pr: 1, state: "merged" as const });
test("Push-Zusammenfassung kurz, deutsch und englisch", () => {
  const gone = [it("app", "a", "/x"), it("app", "b", null), it("web", "c", null)];
  expect(summaryOf(rep({ gone, kept: [{ ...it("app", "d", "/y"), why: "1 Datei geändert" }] }), "de")).toEqual({ title: "Aufräumen fertig", body: "Gelöscht: 1 Worktree, 3 Branches (app 2, web 1). Behalten, weil nicht gesichert: 1" });
  expect(summaryOf(rep({ gone, dry: true }), "de")).toEqual({ title: "Aufräumen: Probelauf", body: "Würde löschen: 1 Worktree, 3 Branches (app 2, web 1)" });
  expect(summaryOf(rep(), "de").body).toBe("Nichts aufzuräumen");
  expect(summaryOf(rep({ errors: [{ repo: "app", error: "x" }] }), "de").body).toBe("Nichts aufzuräumen. Fehler: 1");
  expect(summaryOf(rep({ gone, dry: true }), "en")).toEqual({ title: "Cleanup: dry run", body: "Would delete: 1 worktree, 3 branches (app 2, web 1)" });
});

function night(o: { cfg?: any; quiet?: boolean; ready?: boolean } = {}) {
  let st: NightState = { sched: 0, last: null, push: null };
  const x = { now: new Date(2026, 11, 25, 3, 31).getTime(), quiet: !!o.quiet, ready: o.ready !== false, cfg: cfgOf(o.cfg || {}), pushes: [] as string[], runs: [] as boolean[], gate: Promise.resolve() as Promise<unknown> };
  const n = new NightClean({ cfg: () => x.cfg, state: () => st, save: s => { st = s; }, ready: () => x.ready, quiet: () => x.quiet, now: () => x.now, lang: () => "de",
    run: async ({ dry }) => { x.runs.push(dry); await x.gate; return rep({ dry }); }, notify: async p => { x.pushes.push(p.title + ": " + p.body); }, changed: () => {} });
  return { n, x, state: () => st };
}
test("Takt: einmal je Nacht, Push nach jedem Lauf, zwei Stunden nachholen", async () => {
  const { n, x } = night();
  await n.tick(); await n.tick();
  expect(x.runs).toEqual([true]); expect(x.pushes).toEqual(["Aufräumen: Probelauf: Nichts aufzuräumen"]);
  x.now += DAY; x.cfg = { ...x.cfg, dry: false }; await n.tick(); expect(x.runs).toEqual([true, false]);
  x.now += DAY + 3 * 3600_000; await n.tick(); expect(x.runs.length).toBe(2);
});
test("Takt: aus oder herdr nicht bereit heißt kein Lauf, später in der Frist holt er nach", async () => {
  const off = night({ cfg: { on: false } }); await off.n.tick(); expect(off.x.runs).toEqual([]);
  const b = night({ ready: false }); await b.n.tick(); expect(b.x.runs).toEqual([]);
  b.x.ready = true; b.x.now += 600_000; await b.n.tick(); expect(b.x.runs).toEqual([true]);
});
test("Ruhezeit: die Zusammenfassung wartet bis zu ihrem Ende", async () => {
  const { n, x, state } = night({ quiet: true });
  await n.tick(); expect(x.runs.length).toBe(1); expect(x.pushes).toEqual([]); expect(state().push).not.toBeNull();
  x.quiet = false; x.now += 4 * 3600_000; await n.tick(); await n.tick(); expect(x.pushes.length).toBe(1);
});
test("Nie zwei Läufe zugleich; geänderte Uhrzeit löst nicht sofort aus; Lauf von Hand ist immer Probelauf", async () => {
  const { n, x } = night({ cfg: { dry: false } });
  let go!: () => void; x.gate = new Promise<void>(r => { go = r; });
  const p = n.manual(); expect(n.running()).toBe(true);
  await expect(n.manual()).rejects.toThrow("Aufräumen läuft schon");
  go(); await p; expect(x.runs).toEqual([true]);
  n.saved(); await n.tick(); expect(x.runs).toEqual([true]);
});
