import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { spawnSync } from "child_process";
import { collectZip, zipStream, zipName, commonDir } from "../server/zip.ts";
import { FileError } from "../server/files.ts";

let base: string, root: string, outside: string;
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "zip-")));
  root = join(base, "proj"); outside = join(base, "geheim");
  mkdirSync(join(root, "src/lib/leer"), { recursive: true }); mkdirSync(join(root, "src/.git")); mkdirSync(join(root, ".git")); mkdirSync(outside);
  writeFileSync(join(root, "README.md"), "# Hallo\n".repeat(50));
  writeFileSync(join(root, "src/main.ts"), "export const a = 1;\n");
  writeFileSync(join(root, "src/lib/ümlaut.ts"), "x");
  writeFileSync(join(root, "src/.git/config"), "[core]");
  writeFileSync(join(root, ".git/config"), "[core]");
  writeFileSync(join(outside, "passwort.txt"), "geheim");
  symlinkSync(outside, join(root, "src/raus"));
  symlinkSync(join(root, "src/main.ts"), join(root, "src/lib/verweis.ts"));
});
const err = (f: () => unknown) => { try { f(); } catch (e) { return e as FileError; } throw new Error("kein Fehler"); };
async function zipTo(items: any[]) {
  const file = join(base, "out.zip");
  writeFileSync(file, new Uint8Array(await new Response(zipStream(items)).arrayBuffer()));
  return file;
}
// Inhalt mit Python lesen (prüft Prüfsummen und Verzeichnis), dazu unzip -t
function unpack(file: string): Record<string, string> {
  const t = spawnSync("unzip", ["-tq", file], { encoding: "utf8" });
  expect(t.status).toBe(0);
  const r = spawnSync("python3", ["-I", "-c", "import zipfile,json,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({i.filename:z.read(i).decode() for i in z.infolist()}))", file], { encoding: "utf8" });
  expect(r.stderr).toBe("");
  return JSON.parse(r.stdout);
}

test("Gemeinsamer Ordner und Name des Archivs", () => {
  expect(commonDir(["src/a.ts", "src/lib"])).toBe("src");
  expect(commonDir(["src/a.ts", "docs/b.md"])).toBe("");
  expect(commonDir(["src/lib/a", "src/lib/b"])).toBe("src/lib");
  expect(zipName("proj", ["src"], "")).toBe("src.zip");
  expect(zipName("proj", ["a.ts", "b.ts"], "")).toBe("proj.zip");
  expect(zipName("proj", ["src/a.ts", "src/b.ts"], "src")).toBe("src.zip");
});

test("Ordner und Dateien: Namen ab dem gemeinsamen Ordner, ohne .git, Links nach draußen fehlen, Inhalt stimmt", async () => {
  const z = collectZip(root, ["src/main.ts", "src/lib", "src/lib/ümlaut.ts"]);
  expect(z.base).toBe("src");
  const names = z.items.map(i => i.name);
  expect(names).toEqual(["main.ts", "lib/", "lib/leer/", "lib/verweis.ts", "lib/ümlaut.ts"]);
  const files = unpack(await zipTo(z.items));
  expect(files).toEqual({ "main.ts": "export const a = 1;\n", "lib/": "", "lib/leer/": "", "lib/verweis.ts": "export const a = 1;\n", "lib/ümlaut.ts": "x" });
});

test("Ganzer Ordner src: .git und Link nach draußen bleiben draußen; gepackte Datei kommt heil an", async () => {
  const z = collectZip(root, ["src", "README.md"]);
  expect(z.items.some(i => /\.git|raus|passwort/.test(i.name))).toBe(false);
  const files = unpack(await zipTo(z.items));
  expect(files["README.md"]).toBe("# Hallo\n".repeat(50));
  expect(files["src/main.ts"]).toBe("export const a = 1;\n");
});

test("Große Datei läuft gestreamt mit Data Descriptor", async () => {
  const big = Buffer.alloc(17 * 1024 * 1024, "ab");
  writeFileSync(join(root, "gross.txt"), big);
  const z = collectZip(root, ["gross.txt", "README.md"]);
  const file = await zipTo(z.items);
  const r = spawnSync("python3", ["-I", "-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;i=z.getinfo('gross.txt');print(i.file_size, i.compress_type, i.flag_bits & 8)", file], { encoding: "utf8" });
  expect(r.stdout.trim()).toBe(`${big.length} 0 8`);
});

test("Gesperrt: nichts gewählt, Wege nach draußen, .git, Link nach draußen, nur leere Ordner", () => {
  expect(err(() => collectZip(root, [])).status).toBe(400);
  expect(err(() => collectZip(root, "src" as any)).status).toBe(400);
  expect(err(() => collectZip(root, ["../geheim/passwort.txt"])).status).toBe(400);
  expect(err(() => collectZip(root, ["src/raus/passwort.txt"])).status).toBe(403);
  expect(err(() => collectZip(root, [".git/config"])).status).toBe(403);
  expect(err(() => collectZip(root, [""])).status).toBe(400);
  expect(err(() => collectZip(root, ["src/lib/leer"])).status).toBe(400);
  expect(err(() => collectZip(root, ["gibtsnicht.txt"])).status).toBe(404);
});
