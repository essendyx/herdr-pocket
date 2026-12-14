// Neue Projekte für die Fernsteuerung (server/projects.ts): Name, Kollision, Git-Adresse, git init und Klon mit Aufräumen
import { test, expect } from "bun:test";
import { newProject, validGitUrl, projectClash, ProjectError } from "../server/projects.ts";
import { mkdtempSync, mkdirSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const root = () => { const r = mkdtempSync(join(tmpdir(), "proj-")); mkdirSync(join(r, "Shop")); return r; };

test("validGitUrl: https, ssh, git@ ja; lokal, file, ext und Optionen nein", () => {
  for (const u of ["https://github.com/x/y.git", "https://git.example.com:8443/a/b", "ssh://git@github.com/x/y.git", "git@github.com:x/y.git"]) expect(validGitUrl(u)).toBe(true);
  for (const u of ["", "/home/x/repo", "file:///etc", "ext::sh -c id", "--upload-pack=touch /tmp/x", "http://github.com/x/y", "https://github.com/x y", "git@host::x"]) expect(validGitUrl(u)).toBe(false);
});

test("newProject: leer, git init, Klon; Kollision auch in anderer Schreibweise; Fehler räumt auf", async () => {
  const r = root();
  const runs: [string[], string][] = [];
  const run = async (argv: string[], cwd: string) => { runs.push([argv, cwd]); return { code: 0, out: "" }; };
  expect(await newProject(r, "leer", {}, run)).toBe("leer");
  expect(runs).toEqual([]);
  expect(await newProject(r, "mitgit", { git: true }, run)).toBe("mitgit");
  expect(runs.at(-1)).toEqual([["git", "init", "--quiet"], join(r, "mitgit")]);
  await newProject(r, "klon", { clone: "https://github.com/x/y.git" }, run);
  expect(runs.at(-1)).toEqual([["git", "clone", "--quiet", "--", "https://github.com/x/y.git", "."], join(r, "klon")]);
  expect(projectClash(r, "shop")).toBe("Shop");
  const clash: any = await newProject(r, "shop", {}, run).catch(e => e);
  expect(clash).toBeInstanceOf(ProjectError);
  expect(clash.status).toBe(409);
  for (const bad of ["../x", "a/b", ".x"]) expect(((await newProject(r, bad, {}, run).catch(e => e)) as any).status).toBe(400);
  expect(((await newProject(r, "u", { clone: "file:///etc" }, run).catch(e => e)) as any).message).toContain("Git-Adresse");
  expect(existsSync(join(r, "u"))).toBe(false);
  const fail = async () => ({ code: 128, out: "fatal: repository not found\n" });
  const e: any = await newProject(r, "kaputt", { clone: "https://github.com/x/nix" }, fail).catch(e => e);
  expect(e.message).toBe("git clone ging nicht: fatal: repository not found");
  expect(existsSync(join(r, "kaputt"))).toBe(false);
});
