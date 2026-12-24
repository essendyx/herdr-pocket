// Neues Projekt: der Agent darf ohne Vertrauensabfrage loslaufen (server/foldertrust.ts)
import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, statSync, realpathSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { trustFolder, codexTrustToml, FreshProjects } from "../server/foldertrust.ts";

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "ftrust-")));
const claude = (h: string) => JSON.parse(readFileSync(join(h, ".claude.json"), "utf8"));
const toml = (h: string) => Bun.TOML.parse(readFileSync(join(h, ".codex", "config.toml"), "utf8")) as any;

test("Claude: nur der eine Ordner wird vertraut, alles andere in der Datei bleibt", () => {
  const h = tmp();
  writeFileSync(join(h, ".claude.json"), JSON.stringify({ x: 1, projects: { "/s/alt": { hasTrustDialogAccepted: false, allowedTools: ["Bash"] }, "/s/neu": { allowedTools: [] } } }), { mode: 0o600 });
  expect(trustFolder("claude", "/s/neu", { home: h })).toBe(true);
  expect(claude(h)).toEqual({ x: 1, projects: { "/s/alt": { hasTrustDialogAccepted: false, allowedTools: ["Bash"] }, "/s/neu": { allowedTools: [], hasTrustDialogAccepted: true } } });
  expect(statSync(join(h, ".claude.json")).mode & 0o077).toBe(0);
  writeFileSync(join(h, ".claude.json"), "{kaputt");
  expect(trustFolder("claude", "/s/neu", { home: h })).toBe(false);
  expect(readFileSync(join(h, ".claude.json"), "utf8")).toBe("{kaputt");
});

test("Codex: Abschnitt wird ergänzt oder umgestellt, Kommentare bleiben", () => {
  const h = tmp();
  expect(trustFolder("codex", '/s/ne"u', { home: h })).toBe(true);
  expect(toml(h).projects['/s/ne"u'].trust_level).toBe("trusted");
  const t = '# meins\nmodel = "x"\n\n[projects."/s/a"]\ntrust_level = "untrusted" # nein\n\n[projects."/s/b"]\n# leer\n[tui]\na = 1\n';
  const a = codexTrustToml(t, "/s/a")!, b = codexTrustToml(t, "/s/b")!;
  expect((Bun.TOML.parse(a) as any).projects["/s/a"].trust_level).toBe("trusted");
  expect((Bun.TOML.parse(b) as any).projects).toEqual({ "/s/a": { trust_level: "untrusted" }, "/s/b": { trust_level: "trusted" } });
  expect(a).toContain("# meins");
  expect(codexTrustToml(a, "/s/a")).toBe(a);
  expect(codexTrustToml("kaputt = = 1", "/s/a")).toBeNull();
  // eigener CODEX_HOME
  const c = join(h, "cx"); expect(trustFolder("codex", "/s/n", { home: h, codexHome: c })).toBe(true);
  expect(existsSync(join(c, "config.toml"))).toBe(true);
});

test("Antigravity: Ordner kommt in trustedWorkspaces, opencode braucht nichts", () => {
  const h = tmp(), f = join(h, ".gemini", "antigravity-cli", "settings.json");
  expect(trustFolder("agy", "/s/neu", { home: h })).toBe(true);
  expect(trustFolder("agy", "/s/neu", { home: h })).toBe(true);
  expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ trustedWorkspaces: ["/s/neu"] });
  expect(trustFolder("opencode", "/s/neu", { home: h })).toBe(true);
});

test("Nur selbst angelegte Projekte: Merkliste übersteht den Neustart, ein neuer Ordner gleichen Namens zählt nicht", () => {
  const h = tmp(), src = join(h, "src"), f = join(h, "fresh.json");
  mkdirSync(join(src, "neu"), { recursive: true }); mkdirSync(join(src, "alt"));
  new FreshProjects(f, { home: h }).add(join(src, "neu"));
  const p = new FreshProjects(f, { home: h });
  expect(p.allow("claude", join(src, "alt"), [], true)).toBe(false);
  expect(existsSync(join(h, ".claude.json"))).toBe(false);
  expect(p.allow("claude", join(src, "neu"), [join(src, "neu-wt")], false)).toBe(true);
  expect(Object.keys(claude(h).projects)).toEqual([join(src, "neu"), join(src, "neu-wt")]);
  mkdirSync(join(src, "platzhalter")); rmSync(join(src, "neu"), { recursive: true }); mkdirSync(join(src, "x")); mkdirSync(join(src, "neu"));
  if (statSync(join(src, "neu")).ino !== p.list[0].ino) expect(p.has(join(src, "neu"), true)).toBe(false);
});

test("Klon: fremder Code wird nur mit der Einstellung zum Ordner-Vertrauen vorab erlaubt", () => {
  const h = tmp(), d = join(h, "klon"); mkdirSync(d);
  const p = new FreshProjects(join(h, "fresh.json"), { home: h }); p.add(d, true);
  expect(p.has(d, false)).toBe(false);
  expect(p.allow("claude", d, [], false)).toBe(false);
  expect(p.allow("claude", d, [], true)).toBe(true);
});
