import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { cacheDefs, cleanCaches, listCaches, type Deps } from "../server/caches.ts";
import { runCmd } from "../server/proc.ts";

const root = mkdtempSync(join(tmpdir(), "herdr-caches-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const fill = (dir: string, n = 1) => { mkdirSync(join(dir, "sub"), { recursive: true }); for (let i = 0; i < n; i++) writeFileSync(join(dir, "sub", "f" + i), "x".repeat(10_000)); };

test("cacheDefs: Umgebungsvariablen vor Standardorten, pnpm nur wenn installiert", () => {
  const base: Deps = { home: "/h", env: {}, platform: "linux", which: () => null };
  expect(cacheDefs(base).map(c => c.path)).toEqual(["/h/.npm/_cacache", "/h/.bun/install/cache", "/h/.cache/uv", "/h/.cache/pip"]);
  const env = { npm_config_cache: "/n", BUN_INSTALL_CACHE_DIR: "/b", UV_CACHE_DIR: "/u", PIP_CACHE_DIR: "/p" };
  expect(cacheDefs({ ...base, env }).map(c => c.path)).toEqual(["/n/_cacache", "/b", "/u", "/p"]);
  expect(cacheDefs({ ...base, platform: "darwin" }).find(c => c.id === "uv")!.path).toBe("/h/Library/Caches/uv");
  const pn = cacheDefs({ ...base, which: c => (c === "pnpm" ? "/usr/bin/pnpm" : null) }).find(c => c.id === "pnpm")!;
  expect(pn.path).toBe("/h/.local/share/pnpm/store");
  expect(pn.prune).toEqual(["/usr/bin/pnpm", "store", "prune"]);
});

test("listCaches und cleanCaches: leert Inhalte, Ordner und Fremdes bleiben, pnpm per prune", async () => {
  const home = join(root, "home");
  fill(join(home, ".npm", "_cacache"), 3);
  fill(join(home, ".cache", "uv"));
  fill(join(home, ".local", "share", "pnpm", "store"));
  mkdirSync(join(home, ".npm", "_logs"), { recursive: true }); writeFileSync(join(home, ".npm", "_logs", "a.log"), "log");
  fill(join(home, ".cache", "ms-playwright"));
  fill(join(home, "src", "projekt"));
  const pruned: string[][] = [];
  const d: Deps = {
    home, env: {}, platform: "linux", which: c => (c === "pnpm" ? "/bin/pnpm" : null),
    run: (cmd, o) => { if (cmd[0] === "/bin/pnpm") { pruned.push(cmd); return Promise.resolve({ code: 0, out: "", err: "", timedOut: false }); } return runCmd(cmd, o); },
    disk: (() => { let n = 0; return () => ({ free: 1000 + 500 * n++, total: 10_000 }); })(),
  };
  const list = await listCaches(d);
  expect(list.map(c => c.id)).toEqual(["npm", "uv", "pnpm"]);
  expect(list[0].path).toBe("~/.npm/_cacache");
  expect(list[0].bytes!).toBeGreaterThan(list[1].bytes!);
  const r = await cleanCaches(d);
  expect(r).toEqual({ freed: 500, cleaned: ["npm", "uv", "pnpm"], failed: [] });
  expect(pruned).toEqual([["/bin/pnpm", "store", "prune"]]);
  expect(readdirSync(join(home, ".npm", "_cacache"))).toEqual([]);
  expect(readdirSync(join(home, ".cache", "uv"))).toEqual([]);
  // pnpm wird nicht gelöscht, nur ausgedünnt; alles außerhalb der Caches bleibt
  expect(existsSync(join(home, ".local", "share", "pnpm", "store", "sub", "f0"))).toBe(true);
  expect(existsSync(join(home, ".npm", "_logs", "a.log"))).toBe(true);
  expect(existsSync(join(home, ".cache", "ms-playwright", "sub", "f0"))).toBe(true);
  expect(existsSync(join(home, "src", "projekt", "sub", "f0"))).toBe(true);
});

test("cleanCaches: ein Fehler hält die anderen nicht auf", async () => {
  const home = join(root, "home2");
  fill(join(home, ".cache", "pip"));
  fill(join(home, ".local", "share", "pnpm", "store"));
  const d: Deps = {
    home, env: {}, platform: "linux", which: c => (c === "pnpm" ? "/bin/pnpm" : null),
    run: () => Promise.resolve({ code: 1, out: "", err: "ERR_PNPM_KAPUTT\n", timedOut: false }),
    disk: () => null,
  };
  const r = await cleanCaches(d);
  expect(r.cleaned).toEqual(["pip"]);
  expect(r.failed).toEqual([{ id: "pnpm", error: "ERR_PNPM_KAPUTT" }]);
  expect(r.freed).toBe(0);
});
