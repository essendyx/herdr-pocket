// agent_diff (server/mcpdiff.ts): Status, Branch gegen Hauptbranch, gekürzter Patch, Geheimnisse nie im Patch
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { agentDiff, compactPatch, parseNumstat, secretish } from "../server/mcpdiff.ts";
import type { Exec } from "../server/git.ts";

const realExec: Exec = async (cmd, o = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, env: { ...process.env, ...(o.env || {}), GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
let dir = "";
const g = (...a: string[]) => realExec(["git", "-C", dir, "-c", "user.name=T", "-c", "user.email=t@x", "-c", "commit.gpgsign=false", ...a]);
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "herdr-mcpdiff-"));
  await g("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "eins\nzwei\n");
  await g("add", "a.txt"); await g("commit", "-q", "-m", "Start");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("Hauptbranch ohne Änderungen: sauber, kein Patch", async () => {
  const r = await agentDiff(realExec, dir, false);
  expect(r).toMatchObject({ repo: true, branch: "main", changes: [], base: null, commits: [], patch: "", patchOf: null });
});

test("Eigener Branch: Commits gegen main, offene Änderungen samt unverfolgter Datei, .env nur mit Namen", async () => {
  await g("checkout", "-q", "-b", "feat/x");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "b.ts"), "export const b = 1;\n");
  writeFileSync(join(dir, ".env"), "KEY=alt\n");
  await g("add", "."); await g("commit", "-q", "-m", "Branch-Arbeit");
  writeFileSync(join(dir, "a.txt"), "eins\ndrei\n");
  writeFileSync(join(dir, ".env"), "KEY=geheim123\n");
  writeFileSync(join(dir, "neu.md"), "hallo welt\n");
  const r = await agentDiff(realExec, dir, false);
  if (!r.repo) throw new Error("kein Repo");
  expect(r.branch).toBe("feat/x");
  expect(r.base).toBe("main");
  expect(r.commits).toHaveLength(1);
  expect(r.commits[0]).toMatch(/^[0-9a-f]{7,} Branch-Arbeit$/);
  expect(r.branchFiles.map(f => [f.path, f.added, f.hidden ?? false])).toEqual([[".env", 1, true], ["src/b.ts", 1, false]]);
  expect(r.changes).toEqual([
    { path: ".env", added: 1, removed: 1, status: "geändert", hidden: true },
    { path: "a.txt", added: 1, removed: 1, status: "geändert" },
    { path: "neu.md", status: "unverfolgt" },
  ]);
  expect(r.patchOf).toBe("changes");
  expect(r.patch).toContain("### a.txt");
  expect(r.patch).toContain("+drei");
  expect(r.patch).toContain("### neu.md");
  expect(r.patch).toContain("+hallo welt");
  expect(r.patch).not.toContain("geheim123");
  expect(r.patch).not.toContain("index ");

  // Alles committet: der Patch zeigt den Branch
  await g("add", "."); await g("commit", "-q", "-m", "Mehr");
  const c = await agentDiff(realExec, dir, false);
  if (!c.repo) throw new Error("kein Repo");
  expect(c.changes).toEqual([]);
  expect(c.commits).toHaveLength(2);
  expect(c.patchOf).toBe("branch");
  expect(c.patch).toContain("+export const b = 1;");
  expect(c.patch).not.toContain("geheim123");
});

test("Kein Repository", async () => {
  const d = mkdtempSync(join(tmpdir(), "herdr-mcpdiff-leer-"));
  try { expect(await agentDiff(realExec, d, false)).toEqual({ repo: false }); } finally { rmSync(d, { recursive: true, force: true }); }
});

test("compactPatch: Kopf weg, je Datei und insgesamt begrenzt, ausgelassene Dateien genannt", () => {
  const file = (name: string, n: number) => [`diff --git a/${name} b/${name}`, "index 1..2 100644", `--- a/${name}`, `+++ b/${name}`, "@@ -1 +1 @@", ...Array.from({ length: n }, (_, i) => "+z" + i)].join("\n");
  const p = compactPatch([file("a.ts", 3), "diff --git a/neu b/neu", "new file mode 100644", "index 0..1", "--- /dev/null", "+++ b/neu", "@@ -0,0 +1 @@", "--- x"].join("\n") + "\n");
  expect(p).toEqual({ patch: ["### a.ts", "@@ -1 +1 @@", "+z0", "+z1", "+z2", "### neu", "new file mode 100644", "@@ -0,0 +1 @@", "--- x"].join("\n"), truncated: false, omitted: [] });
  const big = compactPatch([file("a.ts", 100), file("b.ts", 5), file("c.ts", 5)].join("\n"), { lines: 70, chars: 100_000, perFile: 60 });
  expect(big.truncated).toBe(true);
  expect(big.patch).toContain("… 42 more lines");
  expect(big.patch).toContain("### b.ts");
  expect(big.omitted).toEqual(["c.ts"]);
  expect(compactPatch(file("x y.ts", 1).replace("diff --git a/x y.ts b/x y.ts", "diff --git \"a/x y.ts\" \"b/x y.ts\"")).patch).toStartWith("### x y.ts");
});

test("parseNumstat und secretish", () => {
  expect(parseNumstat("3\t1\ta.ts\0-\t-\tbild.png\0" + "2\t0\t\0alt.ts\0neu.ts\0")).toEqual([
    { path: "a.ts", added: 3, removed: 1 }, { path: "bild.png", binary: true }, { path: "neu.ts", added: 2, removed: 0 },
  ]);
  for (const p of [".env", ".env.local", "config/prod.env", "id_rsa", "server.key", "my-secrets.yaml", "credentials.json", "gh-token.json", "x.tokens"]) expect(secretish(p)).toBe(true);
  for (const p of ["src/main.ts", "README.md", "env.ts", "tokenizer.ts"]) expect(secretish(p)).toBe(false);
});
