// Suche für den MCP-Endpunkt: Projekte, Verläufe (Claude, Codex, opencode) und Dateien mit echtem ripgrep auf Testordnern
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, utimesSync, realpathSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Database } from "bun:sqlite";
import { heapStats } from "bun:jsc";
import { parseTerms, snippetOf, hasAll, runSearch, makeSearcher, rgFileArgs, chunkPaths, inside, searchFileMbOf, SEARCH_FILE_MB, SEARCH_FILE_MB_DEFAULT, type SearchEnv, type SearchOpts } from "../server/mcpsearch.ts";
import { handleMcp, searchArgs, parseWhen, toolsFor, type McpDeps, type McpAgent } from "../server/mcp.ts";

const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const DAY = 864e5;
let T: string, ROOT: string, env: SearchEnv;
const SID_A = "11111111-aaaa-bbbb-cccc-000000000001", SID_B = "11111111-aaaa-bbbb-cccc-000000000002", SID_OUT = "11111111-aaaa-bbbb-cccc-000000000003";
const CODEX_SID = "22222222-aaaa-bbbb-cccc-000000000001";
const L = (o: any) => JSON.stringify(o);
const cl = (type: "user" | "assistant", text: string, cwd: string, ts: string, extra: any = {}) =>
  L({ type, cwd, timestamp: ts, sessionId: "x", message: { role: type, content: type === "user" ? text : [{ type: "text", text }] }, ...extra });
const file = (p: string, s: string | Uint8Array, ageDays = 1) => {
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, s);
  const t = (NOW - ageDays * DAY) / 1000;
  utimesSync(p, t, t);
};

beforeAll(() => {
  T = realpathSync(mkdtempSync(join(tmpdir(), "mcpsearch-")));
  ROOT = join(T, "src");
  const out = join(T, "draussen");
  // Projekte
  file(join(ROOT, "alpha", "src", "deploy.ts"), "const a = 1;\n// Zauberwort für den Deploy nach Cloudflare\nexport const b = 2;\n", 1);
  file(join(ROOT, "alpha", "README.md"), "# Alpha\n\nHier steht das Zauberwort einmal.\nUnd Cloudflare woanders.\n", 40);
  file(join(ROOT, "alpha", "notes.txt"), "nur Cloudflare, kein passendes Wort\n", 1);
  file(join(ROOT, "alpha", "node_modules", "x", "index.js"), "Zauberwort Cloudflare\n");
  file(join(ROOT, "alpha", ".git", "config"), "Zauberwort Cloudflare\n");
  file(join(ROOT, "alpha", ".env"), "TOKEN=Zauberwort Cloudflare\n");
  file(join(ROOT, "alpha", "secrets.json"), "{\"Zauberwort\": \"Cloudflare\"}\n");
  file(join(ROOT, "alpha", "server.key"), "Zauberwort Cloudflare\n");
  file(join(ROOT, "alpha", "bun.lock"), "Zauberwort Cloudflare\n");
  file(join(ROOT, "alpha", "bild.bin"), new Uint8Array([0x5a, 0x61, 0x75, 0x62, 0x0, 0x0, ...new TextEncoder().encode("Zauberwort Cloudflare\n")]));
  file(join(ROOT, "alpha", "gross.txt"), "Zauberwort Cloudflare\n" + "x".repeat(1_200_000) + "\n");
  file(join(ROOT, "beta", "zauberwort-cloudflare.md"), "Zauberwort und Cloudflare in einer Zeile\n", 200);
  file(join(ROOT, "beta-tools", "info.md"), "nichts\n");
  file(join(out, "geheim.txt"), "Zauberwort Cloudflare von draußen\n");
  symlinkSync(out, join(ROOT, "alpha", "link-nach-draussen"));
  symlinkSync(join(out, "geheim.txt"), join(ROOT, "alpha", "geheim-link.txt"));
  // Claude-Verläufe: zwei im Projektordner, einer draußen, dazu ein Subagent (zählt nicht)
  const cd = join(T, "claude");
  file(join(cd, "-src-alpha", SID_A + ".jsonl"), [
    cl("user", "Bitte das Zauberwort für Cloudflare einbauen", join(ROOT, "alpha"), "2026-12-13T10:00:00.000Z"),
    cl("assistant", "Erledigt: Zauberwort steht jetzt in deploy.ts, Cloudflare bekommt es beim Deploy.", join(ROOT, "alpha"), "2026-12-13T10:05:00.000Z"),
    cl("assistant", "Nur Cloudflare, ohne das andere Wort", join(ROOT, "alpha"), "2026-12-13T10:06:00.000Z"),
    cl("user", "<system-reminder>Zauberwort Cloudflare</system-reminder>", join(ROOT, "alpha"), "2026-12-13T10:07:00.000Z"),
  ].join("\n") + "\n");
  file(join(cd, "-src-beta", SID_B + ".jsonl"), cl("user", "Altes Zauberwort bei Cloudflare?", join(ROOT, "beta"), "2026-10-01T10:00:00.000Z") + "\n");
  file(join(cd, "-tmp", SID_OUT + ".jsonl"), cl("user", "Zauberwort Cloudflare draußen", out, "2026-12-13T10:00:00.000Z") + "\n");
  file(join(cd, "-src-alpha", SID_A, "subagents", "agent-1.jsonl"), cl("user", "Zauberwort Cloudflare im Subagent", join(ROOT, "alpha"), "2026-12-13T10:00:00.000Z") + "\n");
  // Codex
  const day = join(T, "codex", "sessions", "2026", "12", "12");
  const ev = (item: any, ts: string) => L({ timestamp: ts, type: "event_msg", payload: { type: "item_completed", item } });
  file(join(day, "rollout-2026-12-12T09-00-00-" + CODEX_SID + ".jsonl"), [
    L({ timestamp: "2026-12-12T09:00:00.000Z", type: "session_meta", payload: { id: CODEX_SID, cwd: join(ROOT, "beta") } }),
    ev({ type: "UserMessage", content: [{ type: "text", text: "Prüf das Zauberwort im Cloudflare-Tunnel" }] }, "2026-12-12T09:00:01.000Z"),
    ev({ type: "AgentMessage", content: [{ type: "Text", text: "Tunnel läuft." }] }, "2026-12-12T09:01:00.000Z"),
  ].join("\n") + "\n", 2);
  // opencode
  const ocp = join(T, "opencode.db");
  const d = new Database(ocp);
  d.run("create table session (id text primary key, directory text)");
  d.run("create table message (id text primary key, session_id text, time_created integer, data text)");
  d.run("create table part (id text primary key, message_id text, session_id text, time_created integer, data text)");
  d.run("insert into session values ('ses_1', ?)", [join(ROOT, "alpha")]);
  d.run("insert into message values ('m1', 'ses_1', ?, ?)", [NOW - 3 * DAY, L({ role: "assistant" })]);
  d.run("insert into part values ('p1', 'm1', 'ses_1', ?, ?)", [NOW - 3 * DAY, L({ type: "text", text: "opencode sagt: Zauberwort und Cloudflare passen." })]);
  d.run("insert into part values ('p2', 'm1', 'ses_1', ?, ?)", [NOW - 3 * DAY, L({ type: "text", synthetic: true, text: "Zauberwort Cloudflare synthetisch" })]);
  d.close();
  env = {
    root: ROOT,
    projects: () => ["alpha", "beta", "beta-tools"].map(n => ({ name: n, path: "~/src/" + n, abs: join(ROOT, n), agents: n === "alpha" ? 1 : 0 })),
    projectOf: cwd => cwd.startsWith(ROOT + "/") ? cwd.slice(ROOT.length + 1).split("/")[0] : "",
    running: () => [{ id: "w1:p1", session: SID_A }],
    claudeDir: cd, codexDir: join(T, "codex"), agyDir: join(T, "agy"), opencodeDb: ocp,
    maxFileMb: () => 1,
  };
});
afterAll(() => rmSync(T, { recursive: true, force: true }));

const O = (q: string, x: Partial<SearchOpts> = {}): SearchOpts => ({ terms: parseTerms(q), scope: "all", ...x });

test("Suchtext: Wörter und Wortgruppen, klein, ohne Doppelte, Grenzen", () => {
  expect(parseTerms('Deploy "Remote  Control" deploy x')).toEqual(["deploy", "remote control"]);
  expect(() => parseTerms("a")).toThrow("too short");
  expect(() => parseTerms("")).toThrow("too short");
  expect(() => parseTerms("x".repeat(201))).toThrow("too long");
  expect(parseTerms("a b c d e f g h i j k l m n o p q r s t u v w x y z aa bb cc dd ee ff gg hh ii jj").length).toBe(8);
  expect(hasAll("Hallo\n  Welt da", ["hallo welt", "da"])).toBe(true);
  expect(hasAll("Hallo", ["hallo", "welt"])).toBe(false);
});

test("Ausschnitt: um den Treffer, Wortgruppe bevorzugt, Treffer markiert", () => {
  const s = snippetOf("a ".repeat(200) + "Das Zauberwort ist da" + " b".repeat(200), ["zauberwort"], 20);
  expect(s.startsWith("…")).toBe(true);
  expect(s.endsWith("…")).toBe(true);
  expect(s).toContain("**Zauberwort**");
  expect(s.length).toBeLessThan(70);
  expect(snippetOf("Cloudflare vorne, viel später: Zauberwort Cloudflare", ["zauberwort", "cloudflare"], 5)).toContain("**Zauberwort** **Cloudflare**");
});

test("Dateien: nur echte Textdateien im Projektordner, nichts Verstecktes, Geheimes, Großes oder Binäres", async () => {
  const r = await runSearch(env, O("zauberwort cloudflare", { scope: "files" }), NOW);
  const paths = r.hits.map(h => h.type === "file" ? h.path : "");
  expect(paths.sort()).toEqual(["alpha/README.md", "alpha/src/deploy.ts", "beta/zauberwort-cloudflare.md"]);
  // Dateiname mit beiden Wörtern und beide in einer Zeile: vorne, obwohl alt
  expect(r.hits[0]).toMatchObject({ type: "file", path: "beta/zauberwort-cloudflare.md", project: "beta" });
  const dep = r.hits.find(h => h.type === "file" && h.path === "alpha/src/deploy.ts")!;
  expect(dep).toMatchObject({ count: 1, matches: [{ line: 2, before: "const a = 1;", after: "export const b = 2;" }] });
  expect((dep as any).matches[0].text).toContain("**Zauberwort**");
  // README: Wörter in verschiedenen Zeilen zählt (alle Wörter in derselben Datei)
  expect(r.hits.find(h => h.type === "file" && h.path === "alpha/README.md")).toMatchObject({ count: 2 });
  expect(r.notes).toEqual([]);
});

test("Dateien: Filter nach Projekt, Endung und Änderungszeit", async () => {
  const only = async (x: Partial<SearchOpts>) => (await runSearch(env, O("zauberwort", { scope: "files", ...x }), NOW)).hits.map(h => (h as any).path).sort();
  expect(await only({ project: "alpha" })).toEqual(["alpha/README.md", "alpha/src/deploy.ts"]);
  expect(await only({ project: "ALPHA", exts: ["ts"] })).toEqual(["alpha/src/deploy.ts"]);
  expect(await only({ exts: ["md"] })).toEqual(["alpha/README.md", "beta/zauberwort-cloudflare.md"]);
  expect(await only({ since: NOW - 7 * DAY })).toEqual(["alpha/src/deploy.ts"]);
  expect(await only({ until: NOW - 30 * DAY })).toEqual(["alpha/README.md", "beta/zauberwort-cloudflare.md"]);
  expect(await only({ project: "gibtsnicht" })).toEqual([]);
  // Endung schlägt den Ausschluss nicht: secrets.json bleibt draußen
  expect(await only({ exts: ["json"] })).toEqual([]);
});

test("Dateien: Ausschlüsse kommen nach den Endungen, Projektordner nur mit echtem Pfad darin", () => {
  const a = rgFileArgs(O("xy", { exts: ["ts"] }));
  expect(a.indexOf("*.ts")).toBeLessThan(a.indexOf("!node_modules/"));
  expect(a).toContain("--max-filesize");
  expect(a).not.toContain("--hidden");
  expect(a).not.toContain("-L");
  expect(inside(ROOT, join(ROOT, "alpha"))).toBe(join(ROOT, "alpha"));
  expect(inside(ROOT, join(ROOT, "alpha", "link-nach-draussen"))).toBeNull();
  expect(inside(ROOT, join(ROOT, "gibtsnicht"))).toBeNull();
});

test("Dateigröße: Vorgabe 10 MB, unbekannte Werte fallen darauf zurück", () => {
  expect(SEARCH_FILE_MB).toEqual([1, 5, 10, 20, 50]);
  expect(SEARCH_FILE_MB_DEFAULT).toBe(10);
  expect(searchFileMbOf(50)).toBe(50);
  for (const x of [undefined, null, 0, 7, "groß", -1]) expect(searchFileMbOf(x)).toBe(10);
  const limit = (a: string[]) => a[a.indexOf("--max-filesize") + 1];
  expect(limit(rgFileArgs(O("xy")))).toBe("10M");
  expect(limit(rgFileArgs(O("xy"), 20))).toBe("20M");
});

test("Dateigröße: höhere Grenze findet größere Dateien, ohne Angabe gelten 10 MB", async () => {
  const paths = async (maxFileMb?: () => number) => (await runSearch({ ...env, maxFileMb }, O("zauberwort cloudflare", { scope: "files", exts: ["txt"] }), NOW)).hits.map(h => (h as any).path);
  expect(await paths(() => 1)).toEqual([]);
  expect(await paths(() => 5)).toEqual(["alpha/gross.txt"]);
  expect(await paths()).toEqual(["alpha/gross.txt"]);
});

test("Große Datei mit riesiger Zeile: bricht die Suche nicht ab, ein Hinweis nennt sie", async () => {
  const root = join(T, "riesig");
  // Mehr als die Obergrenze der Ausgabe (30 MB) in einer einzigen Zeile
  file(join(root, "p", "dump.json"), "Zauberwort " + "x".repeat(33 * 1024 * 1024) + "\n");
  file(join(root, "p", "klein.md"), "Hier steht das Zauberwort.\n");
  const e = { ...env, root, projects: () => [{ name: "p", path: "~/src/p", abs: join(root, "p"), agents: 0 }], projectOf: () => "p", maxFileMb: () => 50 };
  const r = await runSearch(e, O("zauberwort", { scope: "files" }), NOW);
  expect(r.hits.map(h => (h as any).path)).toEqual(["p/klein.md"]);
  expect(r.notes).toEqual(["Skipped matching lines over 4 MB in: p/dump.json"]);
});

test("Viele große Dateien: alle Treffer, obwohl ihre Zeilen zusammen über 30 MB haben", async () => {
  const root = join(T, "viele"), names = Array.from({ length: 12 }, (_, i) => "p/d" + String(i).padStart(2, "0") + ".json");
  for (const n of names) file(join(root, n), "y".repeat(1.5 * 1024 * 1024) + " Zauberwort " + "x".repeat(1.5 * 1024 * 1024) + "\n");
  const e = { ...env, root, projects: () => [], projectOf: () => "p", maxFileMb: () => 5 };
  const held = () => { Bun.gc(true); const h = heapStats(); return h.heapSize + h.extraMemorySize; };
  const before = held();
  const r = await runSearch(e, O("zauberwort", { scope: "files" }), NOW);
  expect(r.hits.map(h => (h as any).path).sort()).toEqual(names);
  expect(r.notes).toEqual([]);
  // Die Treffer (eine Minute gemerkt) halten nur ihre Ausschnitte fest, nicht die ganzen Zeilen (36 MB)
  expect(held() - before).toBeLessThan(15e6);
});

test("Mehrere Wörter: Datei zählt, auch wenn ein häufiges Wort vor dem seltenen über 50 Zeilen füllt", async () => {
  const root = join(T, "haeufig");
  const viel = Array.from({ length: 200 }, (_, i) => "error in Zeile " + i).join("\n") + "\n";
  file(join(root, "p", "app.log"), viel + "nichts\n".repeat(100) + "Zauberwort steht weit hinten\n");
  file(join(root, "p", "nur-error.log"), viel);
  file(join(root, "p", "nur-wort.md"), "Zauberwort\n");
  const e = { ...env, root, projects: () => [], projectOf: () => "p" };
  const r = await runSearch(e, O("zauberwort error", { scope: "files" }), NOW);
  expect(r.hits.map(h => (h as any).path)).toEqual(["p/app.log"]);
  // Beide Wörter kommen in den gezeigten Zeilen vor, in der Reihenfolge der Datei
  const m = (r.hits[0] as any).matches;
  expect(m.map((x: any) => x.line)).toEqual([1, 2, 301]);
  expect(m[2]).toMatchObject({ text: "**Zauberwort** steht weit hinten", before: "nichts" });
  expect(r.notes).toEqual([]);
});

test("Mehrere Wörter: kein Treffer und fehlendes ripgrep werden unterschieden", async () => {
  expect(await runSearch(env, O("zauberwort gibtesnirgends", { scope: "files" }), NOW)).toEqual({ hits: [], notes: [] });
  const r = await runSearch({ ...env, rg: "rg-gibt-es-nicht-xyz" }, O("zauberwort cloudflare", { scope: "files" }), NOW);
  expect(r).toEqual({ hits: [], notes: ["File search failed (ripgrep)"] });
});

test("Pfade für ripgrep in Gruppen, damit die Befehlszeile nicht zu lang wird", () => {
  expect(chunkPaths([], 10)).toEqual([]);
  expect(chunkPaths(["aaaa", "bbbb", "cccc"], 10)).toEqual([["aaaa", "bbbb"], ["cccc"]]);
  expect(chunkPaths(["zulangerpfad", "b"], 5)).toEqual([["zulangerpfad"], ["b"]]);
});

test("Lange Zeile unter der Zeilengrenze: Treffer mit kurzem Ausschnitt, Umlaute bleiben heil", async () => {
  const root = join(T, "lang");
  file(join(root, "p", "daten.json"), "ä".repeat(700_000) + " Zauberwort " + "ü".repeat(700_000) + "\n");
  const e = { ...env, root, projects: () => [], projectOf: () => "p", maxFileMb: () => 5 };
  const r = await runSearch(e, O("zauberwort", { scope: "files" }), NOW);
  expect(r.notes).toEqual([]);
  expect((r.hits[0] as any).matches[0].text).toMatch(/^…ä+ \*\*Zauberwort\*\* ü+…$/);
  expect((r.hits[0] as any).matches[0].text.length).toBeLessThan(400);
});

test("Verläufe: Claude, Codex und opencode, nur Nachrichten mit allen Wörtern, nur im Projektordner", async () => {
  const r = await runSearch(env, O("zauberwort cloudflare", { scope: "chats" }), NOW);
  const s = r.hits.map(h => h.type === "chat" ? h.kind + ":" + h.session : "");
  expect(s.sort()).toEqual(["claude:" + SID_A, "claude:" + SID_B, "codex:" + CODEX_SID, "opencode:ses_1"].sort());
  const a = r.hits.find(h => h.type === "chat" && h.session === SID_A) as any;
  // Läuft, zwei passende Nachrichten (nicht die mit nur einem Wort, nicht die Systemnachricht), neueste zuerst
  expect(a).toMatchObject({ agent: "w1:p1", project: "alpha", count: 2 });
  expect(a.matches.map((m: any) => m.role)).toEqual(["assistant", "user"]);
  expect(a.matches[0].snippet).toContain("**Zauberwort**");
  // Neu und laufend vor alt
  expect(r.hits[0]).toMatchObject({ session: SID_A });
  expect(r.hits[r.hits.length - 1]).toMatchObject({ session: SID_B });
  const oc = r.hits.find(h => h.type === "chat" && h.kind === "opencode") as any;
  expect(oc.count).toBe(1);
});

test("Verläufe: Filter nach Art, Sitzung, Projekt und Zeitraum", async () => {
  const ids = async (x: Partial<SearchOpts>) => (await runSearch(env, O("zauberwort", { scope: "chats", ...x }), NOW)).hits.map(h => (h as any).session).sort();
  expect(await ids({ kinds: ["codex"] })).toEqual([CODEX_SID]);
  expect(await ids({ session: SID_B })).toEqual([SID_B]);
  expect(await ids({ project: "beta" })).toEqual([SID_B, CODEX_SID].sort());
  expect(await ids({ since: Date.parse("2026-12-13T00:00:00.000Z") })).toEqual([SID_A]);
  expect(await ids({ until: Date.parse("2026-11-01T00:00:00.000Z") })).toEqual([SID_B]);
  expect(await ids({ kinds: ["agy"] })).toEqual([]);
});

test("Alles zusammen: Projekte, Verläufe und Dateien nach Rang; Projekte nur ohne Zeitfilter", async () => {
  const r = await runSearch(env, O("beta"), NOW);
  expect(r.hits[0]).toMatchObject({ type: "project", name: "beta" });
  expect(r.hits[1]).toMatchObject({ type: "project", name: "beta-tools" });
  const t = await runSearch(env, O("zauberwort"), NOW);
  expect(new Set(t.hits.map(h => h.type))).toEqual(new Set(["chat", "file"]));
  expect((await runSearch(env, O("alpha", { since: NOW - DAY })).catch(() => null))!.hits.some(h => h.type === "project")).toBe(false);
});

test("Suchtext kommt nie in den Befehl der Shell", async () => {
  const mark = join(T, "eingeschleust");
  for (const q of ["'; touch " + mark + "; '", "$(touch " + mark + ")", "`touch " + mark + "`", "\"; touch " + mark + "; \""])
    await runSearch(env, { terms: [q.toLowerCase()], scope: "chats" }, NOW);
  expect(require("fs").existsSync(mark)).toBe(false);
});

test("Claude: Werkzeugzeilen und Anhänge zählen nicht, auch wenn sie passen", async () => {
  const cd = join(T, "claude2"), sid = "33333333-aaaa-bbbb-cccc-000000000001";
  file(join(cd, "-p", sid + ".jsonl"), [
    L({ type: "assistant", cwd: join(ROOT, "alpha"), timestamp: "2026-12-13T10:00:00.000Z", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "echo Quokka" } }] } }),
    L({ type: "user", cwd: join(ROOT, "alpha"), timestamp: "2026-12-13T10:00:01.000Z", message: { content: [{ type: "tool_result", content: "Quokka" }] } }),
    L({ type: "attachment", cwd: join(ROOT, "alpha"), timestamp: "2026-12-13T10:00:02.000Z", attachment: { type: "user", text: "Quokka" } }),
    cl("assistant", "Das Quokka ist da.", join(ROOT, "alpha"), "2026-12-13T10:00:03.000Z"),
  ].join("\n") + "\n");
  const r = await runSearch({ ...env, claudeDir: cd }, O("quokka", { scope: "chats", kinds: ["claude"] }), NOW);
  expect(r.hits).toHaveLength(1);
  expect(r.hits[0]).toMatchObject({ count: 1, matches: [{ role: "assistant" }] });
});

test("Fehlendes ripgrep: Hinweis statt Absturz", async () => {
  const r = await runSearch({ ...env, rg: "rg-gibt-es-nicht-xyz" }, O("zauberwort"), NOW);
  expect(r.hits.every(h => h.type !== "file")).toBe(true);
  expect(r.notes.join(" ")).toContain("ripgrep");
});

test("Zwischenspeicher: weitere Seiten suchen nicht neu, nach Ablauf schon", async () => {
  let n = 0;
  const s = makeSearcher(env, 50, async () => { n++; return { hits: [], notes: [] }; });
  await s(O("eins")); await s(O("eins")); await s(O("zwei"));
  expect(n).toBe(2);
  await Bun.sleep(60);
  await s(O("eins"));
  expect(n).toBe(3);
});

test("Zwischenspeicher: geänderte Dateigröße sucht neu", async () => {
  let n = 0, mb = 10;
  const s = makeSearcher({ ...env, maxFileMb: () => mb }, 60_000, async () => { n++; return { hits: [], notes: [] }; });
  await s(O("eins")); await s(O("eins"));
  expect(n).toBe(1);
  mb = 50;
  await s(O("eins"));
  expect(n).toBe(2);
});

// ---------- Werkzeug search ----------
test("search: Beschreibung nennt die eingestellte Dateigröße und die Einstellung dazu", async () => {
  const desc = async (d: any) => (await handleMcp({ mode: () => "read", ...d } as McpDeps, { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools.find((t: any) => t.name === "search").description as string;
  expect(await desc({ searchMaxFileMb: () => 20 })).toContain("files over 20 MB (app setting remote_control.search_max_file_mb)");
  expect(await desc({})).toContain("files over 10 MB");
});

const AGENTS: McpAgent[] = [
  { id: "w1:p1", project: "alpha", kind: "claude", status: "idle", title: "", waiting: false, session: SID_A },
  { id: "w2:p1", project: "beta", kind: "codex", status: "idle", title: "", waiting: false },
];
const PROJ = [{ name: "alpha", path: "~/src/alpha", agents: 1 }, { name: "beta", path: "~/src/beta", agents: 1 }];

test("Zeitangaben: Datum, Zeitpunkt, relativ, heute und gestern", () => {
  const now = new Date(2026, 11, 14, 15, 30).getTime();
  expect(parseWhen("", false, now)).toBeUndefined();
  expect(parseWhen("24h", false, now)).toBe(now - 864e5);
  expect(parseWhen("2w", false, now)).toBe(now - 14 * 864e5);
  expect(parseWhen("today", false, now)).toBe(new Date(2026, 11, 14).getTime());
  expect(parseWhen("yesterday", true, now)).toBe(new Date(2026, 11, 14).getTime() - 1);
  expect(parseWhen("2026-12-01", false, now)).toBe(new Date(2026, 11, 1).getTime());
  expect(parseWhen("2026-12-01", true, now)).toBe(new Date(2026, 11, 2).getTime() - 1);
  expect(parseWhen("2026-12-01T14:00", false, now)).toBe(new Date(2026, 11, 1, 14).getTime());
  expect(() => parseWhen("letzte Woche", false, now)).toThrow("Invalid since");
});

test("Argumente: Bereich aus den Filtern, Agent wird zur Sitzung, Fehler nennen, was geht", () => {
  const a = (x: any) => searchArgs({ query: "zauberwort", ...x }, AGENTS, PROJ as any, NOW);
  expect(a({})).toEqual({ opts: { terms: ["zauberwort"], scope: "all" }, limit: 10, offset: 0 });
  expect(a({ agent: "alpha" }).opts).toMatchObject({ scope: "chats", session: SID_A, kinds: ["claude"] });
  expect(a({ kind: "antigravity" }).opts).toMatchObject({ scope: "chats", kinds: ["agy"] });
  expect(a({ file_type: ".TS, md" }).opts).toMatchObject({ scope: "files", exts: ["ts", "md"] });
  expect(a({ project: "ALPHA" }).opts.project).toBe("alpha");
  expect(a({ limit: 500, offset: -3 })).toMatchObject({ limit: 50, offset: 0 });
  expect(() => a({ agent: "beta" })).toThrow("has no chat yet");
  expect(() => a({ agent: "w1:p1", kind: "codex" })).toThrow("not of kind codex");
  expect(() => a({ kind: "gpt" })).toThrow("Unknown kind");
  expect(() => a({ scope: "web" })).toThrow("Scopes: all, projects, chats, files");
  expect(() => a({ project: "gamma" })).toThrow("Unknown project gamma");
  expect(() => a({ kind: "claude", file_type: "ts" })).toThrow("use one of them");
  expect(() => a({ scope: "files", kind: "claude" })).toThrow("only work with scope chats");
  expect(() => a({ scope: "chats", file_type: "ts" })).toThrow("only works with scope files");
  expect(() => a({ file_type: "t/s" })).toThrow("Invalid file_type");
  expect(() => a({ since: "2026-12-10", until: "2026-12-01" })).toThrow("since is after until");
  expect(() => searchArgs({ query: "x" }, AGENTS, PROJ as any, NOW)).toThrow("too short");
});

function deps(over: Partial<McpDeps> = {}): McpDeps {
  const no = () => { throw new Error("nicht erwartet"); };
  return {
    mode: () => "read", agents: () => AGENTS, chat: async () => [], dialog: async () => null, send: no, answer: no, log: () => {},
    projects: () => PROJ, kinds: () => ["claude"], maxAgents: () => 20, options: () => [], start: no, createProject: no,
    search: o => runSearch(env, o, NOW), ...over,
  } as McpDeps;
}
const call = async (d: McpDeps, args: any) => { const r = await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search", arguments: args } }); return { err: !!r.result.isError, text: r.result.content[0].text as string }; };

test("Werkzeug: ab Nur lesen, Ergebnis als JSON mit Seiten", async () => {
  expect(toolsFor("read").find(t => t.name === "search")?.annotations).toEqual({ readOnlyHint: true });
  expect((await call(deps({ mode: () => "off" }), { query: "zauberwort" })).err).toBe(true);
  const p1 = JSON.parse((await call(deps(), { query: "zauberwort cloudflare", limit: 3 })).text);
  expect(p1).toMatchObject({ query: ["zauberwort", "cloudflare"], scope: "all", offset: 0, next_offset: 3 });
  expect(p1.total).toBe(7);
  expect(p1.results.length).toBe(3);
  const chat = p1.results.find((x: any) => x.type === "chat" && x.agent === "w1:p1");
  expect(chat).toMatchObject({ state: "running", kind: "claude", project: "alpha", matching_messages: 2 });
  expect(chat.matches[0].at).toBe("2026-12-13T10:05:00.000Z");
  const p3 = JSON.parse((await call(deps(), { query: "zauberwort cloudflare", limit: 3, offset: 6 })).text);
  expect(p3.results.length).toBe(1);
  expect(p3.next_offset).toBeUndefined();
  const files = JSON.parse((await call(deps(), { query: "zauberwort", file_type: "ts" })).text);
  expect(files.results).toEqual([expect.objectContaining({ type: "file", project: "alpha", file: "alpha/src/deploy.ts", matching_lines: 1 })]);
  const ended = JSON.parse((await call(deps(), { query: "zauberwort", kind: "codex" })).text);
  expect(ended.results[0]).toMatchObject({ type: "chat", kind: "codex", state: "ended", project: "beta" });
  expect(ended.results[0].agent).toBeUndefined();
});

test("Werkzeug: nichts gefunden, zu weit geblättert, Fehler als Ergebnis", async () => {
  expect(JSON.parse((await call(deps(), { query: "gibtesnirgendwo" })).text)).toMatchObject({ total: 0, results: [], hint: expect.stringContaining("Nothing found") });
  expect(JSON.parse((await call(deps(), { query: "zauberwort", offset: 999 })).text).hint).toContain("smaller offset");
  const e = await call(deps(), { query: "zauberwort", project: "gamma" });
  expect(e).toEqual({ err: true, text: "Unknown project gamma. Call list_projects." });
});
