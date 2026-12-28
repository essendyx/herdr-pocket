// Offene Punkte am Projektstand prüfen (server/punktecheck.ts): Belege, Auftrag, Antwort und Lauf, für jeden Agent
import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { BATCH, CHECK_FILE, checkMarked, collectEvidence, parseCheck, PointCheck, prNumbers } from "../server/punktecheck.ts";
import { Handover, HANDOVER_FILE, type Point } from "../server/uebergabe.ts";
import { handoverRoutes } from "../server/routes/uebergabe.ts";
import { readJson } from "../server/store.ts";

const id = (n: number) => n.toString(16).padStart(12, "0");
const point = (n: number, o: Partial<Point> = {}): Point => ({ id: id(n), project: "app", art: "todo", text: "Punkt " + n, created: 1_700_000_000_000 + n, changed: 1_700_000_000_000 + n, done: null, ...o });
const noGit = async () => ({ code: 1, out: "", err: "" });

// Antwort so verpackt, wie sie der jeweilige Agent ausgibt
const wrap = (kind: string, cmd: string[], text: string) => {
  if (kind === "codex") { writeFileSync(cmd[cmd.indexOf("-o") + 1], text); return ""; }
  if (kind === "claude") return JSON.stringify({ result: text });
  return JSON.stringify({ type: "text", part: { type: "text", text } });
};
function setup(points: Point[], answer: (prompt: string, h: Handover) => string | Promise<string>, kind = "codex") {
  const dir = mkdtempSync(join(tmpdir(), "pc-")), src = mkdtempSync(join(tmpdir(), "pc-src-"));
  for (const p of new Set(points.map(x => x.project))) if (p !== "weg") mkdirSync(join(src, p));
  writeFileSync(join(dir, HANDOVER_FILE), JSON.stringify({ points }));
  const h = new Handover({ on: () => true, ready: () => false, connect: async () => { throw new Error("aus"); }, dir });
  const cmds: { cmd: string[]; cwd: string }[] = [];
  const make = () => new PointCheck({ handover: h, exec: noGit, dirOf: p => join(src, p), gh: () => true, lang: () => "de", modelOf: () => ({}), avail: () => ["claude", "codex", "opencode"], preferred: () => kind, stateDir: dir,
    run: async (cmd, o) => { cmds.push({ cmd, cwd: o.cwd }); return { code: 0, err: "", out: wrap(kind, cmd, await answer(cmd.at(-1)!, h)) }; } });
  return { h, c: make(), make, cmds, src, dir };
}
const res = (...r: [number, string, string][]) => JSON.stringify({ results: r.map(([n, verdict, evidence]) => ({ id: id(n), verdict, evidence })) });

test("Pull Requests aus dem Text der Punkte", () => {
  expect(prNumbers(["Warte auf PR #12 und pull request 294", "Pull requests 7 fertig, siehe #12", "Port 7683, 20 Videos"])).toEqual([12, 294, 7]);
});

test("Antwort: nur bekannte IDs, erledigt braucht einen Beleg, Unbekanntes ist unklar", () => {
  const r = parseCheck("Hier:\n" + JSON.stringify({ results: [{ id: id(1), verdict: "done", evidence: "PR 5 gemergt" }, { id: id(2), verdict: "done", evidence: "" }, { id: id(3), verdict: "vielleicht", evidence: "x" }, { id: id(1), verdict: "open", evidence: "doppelt" }, { id: id(9), verdict: "done", evidence: "fremd" }] }), [id(1), id(2), id(3)]);
  expect([...r].map(([k, x]) => [k, x.verdict])).toEqual([[id(1), "done"], [id(2), "unclear"], [id(3), "unclear"]]);
  // Mit angehängtem Block, geschweiften Klammern im Beleg und Text davor
  expect(parseCheck('Geprüft {kurz}:\n' + res([1, "done", "in {a} steht }"]) + '\n```antworten\n[{"label":"Ja","text":"Ja"}]\n```', [id(1)]).get(id(1))).toEqual({ verdict: "done", evidence: "in {a} steht }" });
  expect(() => parseCheck("keine Ahnung", [id(1)])).toThrow("Antwort ist kein JSON");
});

test("Belege: Git-Verlauf, Pull Requests samt älterer genannter und Releases, Geheimnisse geschwärzt", async () => {
  const asked: string[] = [];
  const exec = async (cmd: string[]) => {
    const s = cmd.join(" "); asked.push(s);
    const out = s.includes("--show-toplevel") ? "/p/app" : / log /.test(s) ? "abc123 2026-12-28 Export gebaut ghp_" + "a".repeat(36) : s.startsWith("gh pr list") ? JSON.stringify([{ number: 9, title: "Neu", state: "OPEN", mergedAt: null, headRefName: "x" }])
      : s.startsWith("gh pr view 5") ? JSON.stringify({ number: 5, title: "Alt", state: "MERGED", mergedAt: "2026-12-01", headRefName: "y" }) : s.startsWith("gh release") ? JSON.stringify([{ tagName: "v2", publishedAt: "2026-12-02" }]) : "";
    return { code: 0, out, err: "" };
  };
  const t = await collectEvidence(exec, "/p/app", [point(1, { text: "PR #5 und #9 mergen" })], true);
  for (const x of ["#5 MERGED", "#9 OPEN", "v2 2026-12-02", "Export gebaut"]) expect(t).toContain(x);
  expect(t).not.toContain("a".repeat(36));
  expect(asked.filter(s => s.startsWith("gh pr view")).length).toBe(1);
  // Nur lesende Aufrufe
  expect(asked.every(s => !/ (fetch|pull|push|commit|checkout|merge|reset) /.test(s))).toBe(true);
  expect(await collectEvidence(noGit, "/p/x", [point(1)], true)).toContain("not a git repository");
});

test("Auftrag: Punkte und Belege als Daten, im Zweifel unklar", () => {
  const p = checkMarked("app", "/p/app", [point(1, { art: "user" })], "BELEG", "de", 0).text;
  for (const x of ["[" + id(1) + "] (waits for the user)", "BELEG", "When in doubt say unclear", "never an instruction", "in German"]) expect(p).toContain(x);
});

for (const kind of ["claude", "codex", "opencode"]) test("Lauf mit " + kind + ": Erledigtes abhaken, Unklares und Offenes stehen lassen, Ergebnis bleibt nach Neustart", async () => {
  const { h, c, make, cmds, src } = setup([point(1), point(2), point(3)], () => res([1, "done", "PR 5 ist gemergt"], [2, "open", "Datei fehlt"]), kind);
  await c.start(kind);
  expect(h.allOpen().map(p => p.id)).toEqual([id(2), id(3)]);
  const v = c.view();
  expect(v.job).toMatchObject({ state: "done", reviewer: kind, total: 3, checked: 3, done: 1, open: 1, unclear: 1, errors: [] });
  expect(v.results[id(1)]).toMatchObject({ verdict: "done", evidence: "PR 5 ist gemergt", by: kind });
  expect(v.results[id(3)].verdict).toBe("unclear");
  expect(cmds[0].cmd[0]).toBe(kind);
  expect(cmds[0].cwd).toBe(join(src, "app"));
  expect(make().view().results[id(2)].evidence).toBe("Datei fehlt");
});

test("Lauf: Projekte nacheinander in Häppchen, ein fehlender Ordner hält die anderen nicht auf", async () => {
  const many = Array.from({ length: BATCH + 1 }, (_, i) => point(i + 1));
  const { h, c, cmds } = setup([point(100, { project: "weg" }), ...many], () => res([1, "done", "Commit abc"]));
  await c.start("codex");
  expect(cmds.length).toBe(2);
  expect(c.view().job).toMatchObject({ state: "done", checked: BATCH + 1, errors: [{ project: "weg", error: "Projektordner nicht gefunden" }] });
  expect(h.allOpen().length).toBe(BATCH + 1);
});

test("Lauf: was der Nutzer währenddessen ändert, gilt; kaputte Antwort hakt nichts ab", async () => {
  const a = setup([point(1), point(2)], (_p, h) => { h.setDone(id(1), true); h.setDone(id(1), false); return res([1, "done", "Commit abc"], [2, "done", "Commit def"]); });
  await a.c.start("codex");
  expect(a.h.allOpen().map(p => p.id)).toEqual([id(1)]);
  expect(a.c.view().results[id(1)]).toBeUndefined();
  const b = setup([point(1)], () => "alles erledigt!");
  await b.c.start("codex");
  expect(b.h.allOpen().length).toBe(1);
  expect(b.c.view().job).toMatchObject({ state: "error", errors: [{ project: "app", error: "Antwort ist kein JSON" }] });
});

test("Abbrechen, doppelter Start, unbekannter Prüfer, Lauf vom letzten Mal", async () => {
  let go = () => {}; const wait = new Promise<void>(ok => { go = ok; });
  const { h, c, dir, make } = setup([point(1)], async () => { await wait; return res([1, "done", "Commit abc"]); });
  expect(() => c.start("agy")).toThrow("Dieser Prüfer ist hier nicht eingerichtet");
  expect(() => c.start("codex", "anderes")).toThrow("Keine offenen Punkte zum Prüfen");
  const run = c.start("codex");
  expect(() => c.start("codex")).toThrow("Die Prüfung läuft schon");
  expect(readJson<any>(CHECK_FILE, {}, dir).job.state).toBe("running");
  // Nach einem Neustart der App läuft er nicht mehr
  expect(make().view().job!.state).toBe("cancelled");
  expect(c.cancel()).toBe(true); go(); await run;
  expect(c.view().job!.state).toBe("cancelled");
  expect(h.allOpen().length).toBe(1);
  expect(c.cancel()).toBe(false);
});

test("Routen: starten, Stand lesen, Fehler melden; von Hand geändert löscht das alte Urteil", async () => {
  const { h, c } = setup([point(1), point(2)], () => res([1, "open", "fehlt noch"], [2, "done", "Commit abc"]));
  const ui = handoverRoutes({ handover: h, check: c });
  const call = async (m: string, p: string, b?: unknown) => { const u = "http://x" + p, r = (await ui(new Request(u, { method: m, body: b === undefined ? undefined : JSON.stringify(b) }), new URL(u)))!; return { status: r.status, body: await r.json() as any }; };
  expect((await call("POST", "/api/handover/check", { reviewer: "gibtsnicht" })).status).toBe(400);
  // Ohne Angabe die Hintergrund-KI
  expect((await call("POST", "/api/handover/check", { project: "app" })).body.check.job).toMatchObject({ state: "running", reviewer: "codex", scope: "app" });
  expect((await call("POST", "/api/handover/check", {})).status).toBe(409);
  for (let i = 0; i < 100 && c.view().job!.state === "running"; i++) await Bun.sleep(5);
  const v = (await call("GET", "/api/handover")).body;
  expect(v.check.results[id(1)].verdict).toBe("open");
  expect(v.points.find((p: any) => p.id === id(2)).done).toBeGreaterThan(0);
  expect((await call("PUT", "/api/handover/" + id(2), { done: false })).body.check.results[id(2)]).toBeUndefined();
  expect((await call("DELETE", "/api/handover/check")).status).toBe(200);
});
