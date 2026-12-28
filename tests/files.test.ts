import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, chmodSync, statSync, realpathSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { listDir, readFile, saveFile, searchFiles, scorePath, cleanRel, rootOf, rawFile, rawHeaders, parseRange, resolveIn, hashOf, dropFileCache, FileError } from "../server/files.ts";
import { fileRoutes } from "../server/routes/files.ts";

let base: string, root: string, outside: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "files-")));
  root = join(base, "proj"); outside = join(base, "geheim");
  mkdirSync(join(root, "src/lib"), { recursive: true }); mkdirSync(join(root, ".git")); mkdirSync(outside);
  writeFileSync(join(root, "README.md"), "# Hallo\n");
  writeFileSync(join(root, "src/main.ts"), "export const a = 1;\n");
  writeFileSync(join(root, "src/lib/util10.ts"), "x");
  writeFileSync(join(root, "src/lib/util9.ts"), "y");
  writeFileSync(join(root, ".git/config"), "[core]");
  writeFileSync(join(outside, "passwort.txt"), "geheim");
  dropFileCache();
});
const err = (f: () => unknown) => { try { f(); } catch (e) { return e as FileError; } throw new Error("kein Fehler"); };

test("Pfade: .. und Steuerzeichen abgelehnt, Schrägstriche vereinheitlicht", () => {
  expect(cleanRel("/src//./main.ts")).toBe("src/main.ts");
  expect(cleanRel("src\\lib")).toBe("src/lib");
  expect(err(() => cleanRel("../geheim")).status).toBe(400);
  expect(err(() => cleanRel("src/../../x")).status).toBe(400);
  expect(err(() => cleanRel("a\0b")).status).toBe(400);
});

test("Liste: Ordner zuerst, natürlich sortiert, .git ausgeblendet", () => {
  const l = listDir(rootOf(root), "");
  expect(l.entries.map(e => e.name)).toEqual(["src", "README.md"]);
  expect(listDir(rootOf(root), "src/lib").entries.map(e => e.name)).toEqual(["util9.ts", "util10.ts"]);
  expect(err(() => listDir(rootOf(root), "README.md")).status).toBe(400);
});

test("Links nach draußen: in der Liste markiert, Lesen und Schreiben gesperrt", () => {
  symlinkSync(outside, join(root, "raus"));
  symlinkSync(join(outside, "passwort.txt"), join(root, "pw.txt"));
  const r = rootOf(root);
  const l = listDir(r, "");
  expect(l.entries.find(e => e.name === "raus")).toMatchObject({ link: true, outside: true, type: "dir" });
  expect(err(() => listDir(r, "raus")).status).toBe(403);
  expect(err(() => readFile(r, "pw.txt")).status).toBe(403);
  expect(err(() => saveFile(r, "pw.txt", { text: "x" })).status).toBe(403);
  expect(err(() => saveFile(r, "raus/neu.txt", { text: "x", create: true })).status).toBe(403);
  expect(readFileSync(join(outside, "passwort.txt"), "utf8")).toBe("geheim");
});

test("Lesen: Text mit Prüfsumme und Zeilenende, Binär und Bild erkannt", () => {
  const r = rootOf(root);
  writeFileSync(join(root, "win.txt"), "a\r\nb\r\n");
  writeFileSync(join(root, "bin.dat"), Buffer.from([1, 0, 2]));
  writeFileSync(join(root, "bild.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
  writeFileSync(join(root, "latin.txt"), Buffer.from([0x66, 0xfc, 0x72]));
  const f = readFile(r, "src/main.ts");
  expect(f).toMatchObject({ path: "src/main.ts", text: "export const a = 1;\n", eol: "lf", writable: true });
  expect(f.hash).toBe(hashOf("export const a = 1;\n"));
  expect(readFile(r, "win.txt").eol).toBe("crlf");
  expect(readFile(r, "bin.dat")).toMatchObject({ binary: true });
  expect(readFile(r, "bin.dat").text).toBeUndefined();
  expect(readFile(r, "bild.png")).toMatchObject({ binary: true, image: true });
  expect(readFile(r, "latin.txt").binary).toBe(true);
  expect(err(() => readFile(r, "fehlt.txt")).status).toBe(404);
  expect(err(() => readFile(r, "src")).status).toBe(400);
});

test("Lesen: zu große Datei nur mit Größe, ohne Inhalt", () => {
  writeFileSync(join(root, "gross.log"), Buffer.alloc(2 * 1024 * 1024 + 1, 97));
  const f = readFile(rootOf(root), "gross.log");
  expect(f.tooLarge).toBe(true);
  expect(f.text).toBeUndefined();
});

test("Speichern: mit passender Prüfsumme, Konflikt bei geänderter Datei, force überschreibt", () => {
  const r = rootOf(root);
  const f = readFile(r, "src/main.ts");
  const out = saveFile(r, "src/main.ts", { text: "neu\n", base: f.hash });
  expect(out).toMatchObject({ path: "src/main.ts", hash: hashOf("neu\n"), created: false });
  expect(readFileSync(join(root, "src/main.ts"), "utf8")).toBe("neu\n");
  // Inzwischen vom Agent geändert: alte Prüfsumme gilt nicht mehr
  const e = err(() => saveFile(r, "src/main.ts", { text: "meins\n", base: f.hash }));
  expect(e.status).toBe(409);
  expect(e.extra).toMatchObject({ conflict: true, hash: hashOf("neu\n") });
  expect(readFileSync(join(root, "src/main.ts"), "utf8")).toBe("neu\n");
  saveFile(r, "src/main.ts", { text: "meins\n", base: f.hash, force: true });
  expect(readFileSync(join(root, "src/main.ts"), "utf8")).toBe("meins\n");
});

test("Speichern: CRLF bleibt, Ausführbarkeit bleibt, Links bleiben Links", () => {
  const r = rootOf(root);
  writeFileSync(join(root, "win.txt"), "a\r\nb\r\n");
  saveFile(r, "win.txt", { text: "a\nb\nc\n", eol: "crlf" });
  expect(readFileSync(join(root, "win.txt"), "utf8")).toBe("a\r\nb\r\nc\r\n");
  writeFileSync(join(root, "run.sh"), "echo 1\n"); chmodSync(join(root, "run.sh"), 0o755);
  saveFile(r, "run.sh", { text: "echo 2\n" });
  expect(statSync(join(root, "run.sh")).mode & 0o777).toBe(0o755);
  symlinkSync("src/main.ts", join(root, "link.ts"));
  saveFile(r, "link.ts", { text: "über link\n" });
  expect(readFileSync(join(root, "src/main.ts"), "utf8")).toBe("über link\n");
});

test("Neue Datei: legt Ordner an, gibt es sie schon, Konflikt; ohne create kein Anlegen; .git gesperrt", () => {
  const r = rootOf(root);
  expect(saveFile(r, "docs/neu/notiz.md", { text: "x", create: true }).created).toBe(true);
  expect(readFileSync(join(root, "docs/neu/notiz.md"), "utf8")).toBe("x");
  expect(err(() => saveFile(r, "docs/neu/notiz.md", { text: "y", create: true })).extra).toMatchObject({ exists: true });
  const g = err(() => saveFile(r, "weg.txt", { text: "y" }));
  expect(g.status).toBe(404); expect(g.extra).toMatchObject({ gone: true });
  expect(err(() => saveFile(r, ".git/config", { text: "y" })).status).toBe(403);
  expect(err(() => saveFile(r, "", { text: "y", create: true })).status).toBe(400);
  expect(err(() => saveFile(r, "a.txt", { text: 5 as any, create: true })).status).toBe(400);
});

test("Rohe Datei: Typ und Art der Vorschau, Unbekanntes nur zum Herunterladen", () => {
  const r = rootOf(root);
  writeFileSync(join(root, "a.png"), "x"); writeFileSync(join(root, "b.svg"), "<svg/>"); writeFileSync(join(root, "doc.PDF"), "%PDF-1.4");
  writeFileSync(join(root, "v.mp4"), "v"); writeFileSync(join(root, "t.mp3"), "t"); writeFileSync(join(root, "x.bin"), "\x00\x01");
  expect(rawFile(r, "a.png")).toMatchObject({ type: "image/png", kind: "image", name: "a.png", size: 1 });
  expect(rawFile(r, "b.svg")).toMatchObject({ type: "image/svg+xml", kind: "image" });
  expect(rawFile(r, "doc.PDF")).toMatchObject({ type: "application/pdf", kind: "pdf" });
  expect(rawFile(r, "v.mp4").kind).toBe("video");
  expect(rawFile(r, "t.mp3").kind).toBe("audio");
  expect(rawFile(r, "x.bin")).toMatchObject({ type: "application/octet-stream", kind: undefined });
  expect(err(() => rawFile(r, "src")).status).toBe(400);
  expect(err(() => rawFile(r, "")).status).toBe(400);
  expect(err(() => rawFile(r, "../x")).status).toBe(400);
  // Lesen: anzeigbare Dateien ohne Text, auch über 2 MB
  writeFileSync(join(root, "gross.pdf"), Buffer.alloc(3 * 1024 * 1024));
  expect(readFile(r, "gross.pdf")).toMatchObject({ binary: true, kind: "pdf" });
  expect(readFile(r, "gross.pdf").tooLarge).toBeUndefined();
  expect(readFile(r, "gross.pdf").hash).not.toBe("");
  expect(readFile(r, "b.svg").text).toBe("<svg/>");
});

test("Rohe Datei: Kopfzeilen, SVG im Sandkasten, PDF ohne, Unbekanntes als Anhang", () => {
  const svg = rawHeaders({ name: "b.svg", type: "image/svg+xml", kind: "image" }, false);
  expect(svg["content-security-policy"]).toContain("sandbox");
  expect(svg["content-disposition"]).toStartWith("inline");
  const pdf = rawHeaders({ name: "Bericht ä.pdf", type: "application/pdf", kind: "pdf" }, false);
  expect(pdf["content-security-policy"]).not.toContain("sandbox");
  expect(pdf["content-disposition"]).toBe(`inline; filename="Bericht _.pdf"; filename*=UTF-8''Bericht%20%C3%A4.pdf`);
  expect(rawHeaders({ name: "a.pdf", type: "application/pdf", kind: "pdf" }, true)["content-disposition"]).toStartWith("attachment");
  const bin = rawHeaders({ name: 'x"y.bin', type: "application/octet-stream" }, false);
  expect(bin["content-disposition"]).toStartWith('attachment; filename="x_y.bin"');
  expect(bin["content-security-policy"]).toContain("sandbox");
});

test("HTML ansehen: im Browser, aber abgeschottet; Text nur auf Wunsch, Herunterladen bleibt Anhang", () => {
  const r = rootOf(root);
  writeFileSync(join(root, "plan.HTML"), "<script>1</script>"); writeFileSync(join(root, "x.bin"), "\x00\x01");
  const f = rawFile(r, "plan.HTML"), h = rawHeaders(f, false), csp = h["content-security-policy"];
  expect(h["content-type"]).toBe("text/html; charset=utf-8");
  expect(h["content-disposition"]).toStartWith("inline");
  expect(csp).toStartWith("sandbox allow-scripts");
  // Fremde Herkunft und kein Nachladen: kein Zugriff auf Cookies, Speicher und Schnittstelle der App
  expect(csp).not.toContain("allow-same-origin");
  expect(csp).toContain("default-src 'none'");
  expect(csp).not.toMatch(/(?:script|connect|img|style)-src[^;]*(?:'self'|https?:|\*)/);
  const dl = rawHeaders(f, true);
  expect(dl["content-disposition"]).toStartWith("attachment");
  expect(dl["content-security-policy"]).not.toContain("allow-scripts");
  expect(rawHeaders(rawFile(r, "README.md"), false)["content-disposition"]).toStartWith("attachment");
  const t = rawHeaders(rawFile(r, "README.md", true), false);
  expect(t["content-type"]).toBe("text/plain; charset=utf-8");
  expect(t["content-disposition"]).toStartWith("inline");
  expect(rawFile(r, "x.bin", true).type).toBe("application/octet-stream");
});

test("Datei aus dem Chat öffnen: relativ zum Projektordner, .git, .. und Links nach draußen gesperrt", async () => {
  const api = fileRoutes({ agentOf: () => undefined, exec: (async () => ({ code: 0, out: "" })) as any, activity: {} as any, projectsRoot: () => base });
  const get = async (path: string, method = "GET") => { const u = new URL("http://x/api/files/open?path=" + encodeURIComponent(path)); return (await api(new Request(u, { method }), u))!; };
  writeFileSync(join(root, "plan.html"), "<b>Plan</b>");
  symlinkSync("/etc", join(base, "raus"));
  const ok = await get("proj/plan.html");
  expect(ok.status).toBe(200); expect(await ok.text()).toBe("<b>Plan</b>");
  expect((await get("proj\\README.md")).headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect((await get("proj/.git/config")).status).toBe(403);
  expect((await get("proj/../../x")).status).toBe(400);
  expect((await get("raus/passwd")).status).toBe(403);
  expect((await get("proj/src")).status).toBe(400);
  expect((await get("proj/fehlt.html")).status).toBe(404);
  const u = new URL("http://x/api/files/open?path=proj/plan.html");
  expect(await api(new Request(u, { method: "POST" }), u)).toBeNull();
});

test("Range: Anfang, offenes Ende, letzte Bytes, unerfüllbar", () => {
  expect(parseRange(null, 100)).toBeNull();
  expect(parseRange("bytes=0-9", 100)).toEqual([0, 9]);
  expect(parseRange("bytes=90-", 100)).toEqual([90, 99]);
  expect(parseRange("bytes=-10", 100)).toEqual([90, 99]);
  expect(parseRange("bytes=50-500", 100)).toEqual([50, 99]);
  expect(parseRange("bytes=100-", 100)).toBe("bad");
  expect(parseRange("bytes=5-2", 100)).toBe("bad");
  expect(parseRange("bytes=0-1,5-6", 100)).toBeNull();
  expect(parseRange("bytes=-", 100)).toBeNull();
});

test("Neue Datei in nicht vorhandenem Ordner unter einem Link nach draußen bleibt gesperrt", () => {
  symlinkSync(outside, join(root, "raus"));
  expect(err(() => resolveIn(rootOf(root), "raus/tief/x.txt", false)).status).toBe(403);
});

test("Suche: Name vor Pfad, Buchstabenfolge, ohne rg mit Durchlauf ohne node_modules", async () => {
  mkdirSync(join(root, "node_modules/pkg"), { recursive: true });
  writeFileSync(join(root, "node_modules/pkg/main.js"), "");
  const r = rootOf(root);
  const res = await searchFiles(r, "main");
  expect(res.hits).toEqual(["src/main.ts"]);
  expect((await searchFiles(r, "srcutil")).hits.sort()).toEqual(["src/lib/util10.ts", "src/lib/util9.ts"]);
  expect((await searchFiles(r, "")).hits).toEqual([]);
  expect(scorePath("src/main.ts", "main")).toBeGreaterThan(scorePath("main/other.ts", "main"));
  expect(scorePath("a/b.ts", "zz")).toBe(-1);
});

test("Suche mit rg: Liste aus rg, ./ vorne entfernt", async () => {
  const exec = async (cmd: string[]) => { expect(cmd[0]).toBe("rg"); return { code: 0, out: "./a/x.ts\nb/y.ts\n", err: "" }; };
  expect((await searchFiles(rootOf(root), "x", exec as any)).hits).toEqual(["a/x.ts"]);
});
