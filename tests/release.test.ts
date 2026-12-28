import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { latestRelease, checkReleaseImage, checkReleaseGit, listReleases, releasePage, pickRelease, installReleaseGit, installReleaseImage, probeLatest } from "../server/release.ts";
import { blocker, applyUpdate } from "../server/update.ts";

const A = "a".repeat(40), B = "b".repeat(40), T = "f".repeat(40);
const j = (x: any, s = 200) => new Response(JSON.stringify(x), { status: s });

// Gefälschtes GitHub: neuester Release v1.1.0 auf Commit B (leichter oder annotierter Tag), Vergleich nach Wunsch
function gh(o: { none?: boolean; annotated?: boolean; status?: string; ahead?: number; image?: boolean; tags?: any[] } = {}) {
  const calls: string[] = [];
  const f = (async (u: any) => {
    const url = String(u); calls.push(url);
    if (url.endsWith("/repos/o/r/releases/latest")) return o.none ? j({ message: "Not Found" }, 404)
      : j({ tag_name: "v1.1.0", name: "v1.1.0", body: "## Neu\n- Projekte", html_url: "https://github.com/o/r/releases/tag/v1.1.0", published_at: "2026-12-04T12:00:00Z" });
    if (url.endsWith("/repos/o/r/git/ref/tags/v1.1.0")) return j({ object: o.annotated ? { type: "tag", sha: T } : { type: "commit", sha: B } });
    if (url.endsWith("/repos/o/r/git/tags/" + T)) return j({ object: { type: "commit", sha: B } });
    if (url.includes("/repos/o/r/tags?")) return j(o.tags ?? [{ name: "v1.1.0", commit: { sha: B } }, { name: "v1.0.0", commit: { sha: A } }]);
    if (url.startsWith("https://ghcr.io/token")) return j({ token: "t" });
    if (url === "https://ghcr.io/v2/o/r/manifests/sha-" + B) return new Response("", { status: o.image === false ? 404 : 200 });
    if (url.includes("/repos/o/r/compare/")) return j({ status: o.status ?? "ahead", ahead_by: o.ahead ?? 2, behind_by: 0 });
    return new Response("nicht gefunden " + url, { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

test("latestRelease: leichter und annotierter Tag führen zum Commit, ohne Release null", async () => {
  expect(await latestRelease(gh().f, "o/r")).toMatchObject({ tag: "v1.1.0", sha: B, notes: "## Neu\n- Projekte", url: "https://github.com/o/r/releases/tag/v1.1.0" });
  expect((await latestRelease(gh({ annotated: true }).f, "o/r"))!.sha).toBe(B);
  expect(await latestRelease(gh({ none: true }).f, "o/r")).toBeNull();
});

test("checkReleaseImage: Release neuer wird angeboten, ohne CI-Prüfung", async () => {
  const u = await checkReleaseImage(A, "o/r", gh().f, 5);
  expect(u).toMatchObject({ channel: "release", current: A, latest: B, behind: 2, ci: "ok", newer: false, checkedAt: 5 });
  expect(u.release!.tag).toBe("v1.1.0");
  expect(blocker(u)).toBeNull();
});

test("checkReleaseImage: gleicher Stand zeigt die Version, neuerer Stand wird nie zurückgesetzt", async () => {
  const same = await checkReleaseImage(B, "o/r", gh().f);
  expect(same).toMatchObject({ behind: 0, version: "v1.1.0", newer: false });
  const u = await checkReleaseImage(A, "o/r", gh({ status: "behind", ahead: 0 }).f);
  expect(u).toMatchObject({ behind: 0, newer: true });
  expect(blocker(u)).toContain("neuer als der letzte Release (v1.1.0)");
  // Abgezweigt ist nicht neuer: Release zeigen, aber nicht installieren
  const own = await checkReleaseImage(A, "o/r", gh({ status: "diverged", ahead: 3 }).f);
  expect(own).toMatchObject({ behind: 3, newer: false });
  expect(blocker(own)).toContain("eigene Commits, die nicht im Release sind");
});

test("checkReleaseImage: noch kein Release", async () => {
  const u = await checkReleaseImage(A, "o/r", gh({ none: true }).f);
  expect(u).toMatchObject({ channel: "release", release: null, behind: 0 });
  expect(blocker(u)).toBe("Noch kein Release veröffentlicht");
});

// ---------- ohne Docker: git mit Tags ----------
const exec = async (cmd: string[], o: any = {}) => {
  const p = Bun.spawn(cmd, { cwd: o.cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
};
const sh = async (cwd: string, ...cmd: string[]) => { const r = await exec(cmd, { cwd }); if (r.code) throw new Error(r.err); return r.out.trim(); };

// origin mit drei Commits, Release-Tag v1.0.0 (annotiert) auf dem zweiten; App steht auf dem ersten
async function setup() {
  const d = mkdtempSync(join(tmpdir(), "rel-"));
  await sh(d, "git", "init", "-q", "--bare", "-b", "main", "origin.git");
  await sh(d, "git", "clone", "-q", join(d, "origin.git"), "dev");
  const dev = join(d, "dev");
  const commit = async (msg: string) => { writeFileSync(join(dev, "a.txt"), msg + "\n"); await sh(dev, "git", "add", "."); await sh(dev, "git", "commit", "-qm", msg); return sh(dev, "git", "rev-parse", "HEAD"); };
  const c1 = await commit("eins"); await sh(dev, "git", "push", "-q", "origin", "HEAD:main");
  await sh(d, "git", "clone", "-q", join(d, "origin.git"), "app");
  const c2 = await commit("zwei");
  await sh(dev, "git", "tag", "-a", "v1.0.0", "-m", "v1.0.0");
  const c3 = await commit("drei");
  await sh(dev, "git", "push", "-q", "origin", "HEAD:main", "--tags");
  const rel = (async (u: any) => String(u).endsWith("/releases/latest")
    ? j({ tag_name: "v1.0.0", name: "v1.0.0", body: "Notizen", html_url: "https://github.com/o/r/releases/tag/v1.0.0", published_at: "2026-12-04T12:00:00Z" })
    : new Response("", { status: 404 })) as typeof fetch;
  return { app: join(d, "app"), c1, c2, c3, rel };
}

test("checkReleaseGit: bietet den Release an, nicht den neuesten Commit, und das Update landet genau dort", async () => {
  const { app, c1, c2, rel } = await setup();
  const u = await checkReleaseGit(exec, app, rel, 7, "o/r");
  expect(u).toMatchObject({ channel: "release", current: c1, latest: c2, behind: 1, newer: false, version: null, ci: "ok" });
  expect(u.release!.sha).toBe(c2);
  expect(blocker(u)).toBeNull();
  // bun install im Testordner: "true" statt bun, wie in tests/update.test.ts
  await applyUpdate(exec, app, "true", u, async () => null);
  expect(await sh(app, "git", "rev-parse", "HEAD")).toBe(c2);
  const again = await checkReleaseGit(exec, app, rel, 8, "o/r");
  expect(again).toMatchObject({ behind: 0, version: "v1.0.0" });
});

test("checkReleaseGit: Stand neuer als der Release wird nicht angeboten", async () => {
  const { app, c3, rel } = await setup();
  await sh(app, "git", "fetch", "-q", "origin"); await sh(app, "git", "merge", "-q", "--ff-only", c3);
  const u = await checkReleaseGit(exec, app, rel, 9, "o/r");
  expect(u).toMatchObject({ behind: 0, newer: true });
  expect(blocker(u)).toContain("neuer als der letzte Release (v1.0.0)");
});

test("checkReleaseGit: eigene Commits auf älterem Stand heißen abgezweigt, nicht neuer", async () => {
  const { app, c1, c2, rel } = await setup();
  writeFileSync(join(app, "eigen.txt"), "x\n"); await sh(app, "git", "add", "."); await sh(app, "git", "commit", "-qm", "eigen");
  const own = await sh(app, "git", "rev-parse", "HEAD");
  const u = await checkReleaseGit(exec, app, rel, 9, "o/r");
  expect(u).toMatchObject({ behind: 1, ahead: 1, newer: false, latest: c2 });
  expect(blocker(u)).toContain("eigene Commits, die nicht im Release sind");
  await expect(applyUpdate(exec, app, "true", u, async () => null)).rejects.toThrow();
  expect(await sh(app, "git", "rev-parse", "HEAD")).toBe(own);
  expect(c1).not.toBe(own);
});

test("channelFor: immer Releases, nur ein eigener Spiegel folgt dem Zweig", async () => {
  const { channelFor } = await import("../server/release.ts");
  expect(channelFor(null, true)).toEqual({ channel: "release" });
  const mirror = channelFor(null, false);
  expect(mirror.channel).toBe("dev");
  expect(mirror.note).toContain("GitHub");
  expect(channelFor("image", true).channel).toBe("release");
  expect(channelFor("image", false)).toEqual({ channel: "release" });
});

// Befund der Abschlussprüfung: eine ältere installierte Version heißt so, nicht "Entwicklungsstand"
test("checkReleaseImage: installierte ältere Version wird mit ihrem Tag gezeigt", async () => {
  expect((await checkReleaseImage(A, "o/r", gh().f)).version).toBe("v1.0.0");
  expect((await checkReleaseImage(A, "o/r", gh({ tags: [{ name: "v1.1.0", commit: { sha: B } }] }).f)).version).toBeNull();
});

// Befund der Abschlussprüfung: von Hand angelegter Release ohne Image wird nicht angeboten
test("checkReleaseImage: Release ohne fertiges Image wird nicht angeboten", async () => {
  const u = await checkReleaseImage(A, "o/r", gh({ image: false }).f);
  // Version und Notizen bleiben sichtbar, Übernehmen ist gesperrt
  expect(u).toMatchObject({ behind: 2, ci: "pending" });
  expect(blocker(u)).toContain("Image");
});

// ---------- Alle Versionen: Liste und Installieren einer bestimmten (auch älteren) ----------
const LIST = [
  { tag_name: "v1.0.0", name: "v1.0.0", body: "Alt", html_url: "u0", published_at: "2026-12-01T12:00:00Z" },
  { tag_name: "v1.1.0", name: "v1.1.0", body: "Neu", html_url: "u1", published_at: "2026-12-04T12:00:00Z" },
  { tag_name: "v1.2.0", draft: true, published_at: null },
  { tag_name: "v1.2.0-rc1", prerelease: true, published_at: "2026-12-05T12:00:00Z" },
  { tag_name: "kaputt", published_at: "2026-12-05T12:00:00Z" },
];
const withList = (base: typeof fetch, list = LIST) => (async (u: any) => String(u).includes("/repos/o/r/releases?") ? j(list) : base(u)) as typeof fetch;

test("listReleases: nur veröffentlichte Versionen, neueste zuerst; pickRelease nur aus der Liste", async () => {
  const f = withList(gh().f);
  const l = await listReleases(f, "o/r");
  expect(l.map(r => r.tag)).toEqual(["v1.1.0", "v1.0.0"]);
  expect(l[1]).toMatchObject({ notes: "Alt", url: "u0", sha: "" });
  expect((await pickRelease(f, "o/r", "v1.0.0")).tag).toBe("v1.0.0");
  await expect(pickRelease(f, "o/r", "v1.2.0")).rejects.toThrow("gibt es nicht");
  await expect(pickRelease(f, "o/r", "main")).rejects.toThrow("Ungültige Version");
});

test("releasePage: Seiten mit per_page und page, more solange GitHub eine volle Seite liefert; pickRelease sucht weiter", async () => {
  const all = Array.from({ length: 130 }, (_, i) => ({ tag_name: "v1." + (130 - i) + ".0", name: "", body: "", html_url: "", published_at: new Date(Date.parse("2026-12-01T00:00:00Z") + (130 - i) * 60_000).toISOString() }));
  const urls: string[] = [];
  const f = (async (u: any) => {
    const s = String(u); urls.push(s);
    const q = new URL(s).searchParams, n = Number(q.get("per_page")), p = Number(q.get("page") || 1);
    return j(all.slice((p - 1) * n, p * n));
  }) as typeof fetch;
  const p1 = await releasePage(f, "o/r");
  expect(p1.releases.length).toBe(30);
  expect(p1.releases[0].tag).toBe("v1.130.0");
  expect(p1.more).toBe(true);
  expect(urls[0]).toContain("/repos/o/r/releases?per_page=30");
  expect(urls[0]).not.toContain("page=1");
  const p5 = await releasePage(f, "o/r", 5);
  expect(urls.at(-1)).toContain("per_page=30&page=5");
  expect(p5.releases.map(r => r.tag)).toEqual(["v1.10.0", "v1.9.0", "v1.8.0", "v1.7.0", "v1.6.0", "v1.5.0", "v1.4.0", "v1.3.0", "v1.2.0", "v1.1.0"]);
  expect(p5.more).toBe(false);
  // Unsinnige Seiten landen auf gültigen Werten
  await releasePage(f, "o/r", -3, 500);
  expect(urls.at(-1)).toMatch(/per_page=100$/);
  // Version jenseits der ersten 100: pickRelease findet sie auf Seite 2
  urls.length = 0;
  expect((await pickRelease(f, "o/r", "v1.5.0")).tag).toBe("v1.5.0");
  expect(urls.length).toBe(2);
  await expect(pickRelease(f, "o/r", "v9.9.9")).rejects.toThrow("gibt es nicht");
});

test("installReleaseImage: startet das Image der gewählten Version über ctl, nicht ohne Image, nicht dieselbe", async () => {
  const d = mkdtempSync(join(tmpdir(), "ctl-"));
  mkdirSync(join(d, "ctl")); writeFileSync(join(d, "ctl/alive"), "");
  const sent: string[] = [];
  const ctl = (async (_s: string, cmd: string, tag?: string) => { sent.push(cmd + " " + tag); return { ok: true, msg: "" }; }) as any;
  const f = withList(gh().f);
  expect(await installReleaseImage(d, A, "o/r", "v1.1.0", 0, f, ctl)).toEqual({ from: A, to: B, tag: "v1.1.0" });
  expect(sent).toEqual(["update-app sha-" + B]);
  await expect(installReleaseImage(d, B, "o/r", "v1.1.0", 0, f, ctl)).rejects.toThrow("läuft schon");
  await expect(installReleaseImage(d, A, "o/r", "v1.1.0", 0, withList(gh({ image: false }).f), ctl)).rejects.toThrow("kein Image");
});

test("installReleaseGit: zurück auf eine ältere Version, danach bietet das Update wieder die neueste an", async () => {
  const { app, c1, c2, c3 } = await setup();
  // App auf dem neuesten Stand, Release v1.0.0 liegt auf c2
  await sh(app, "git", "fetch", "-q", "origin"); await sh(app, "git", "merge", "-q", "--ff-only", c3);
  const f = withList((async () => new Response("", { status: 404 })) as typeof fetch, [LIST[0]]);
  const r = await installReleaseGit(exec, app, "true", "o/r", "v1.0.0", 0, f, async () => null);
  expect(r).toEqual({ from: c3, to: c2, tag: "v1.0.0" });
  expect(await sh(app, "git", "rev-parse", "HEAD")).toBe(c2);
  expect(await sh(app, "git", "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
  await expect(installReleaseGit(exec, app, "true", "o/r", "v1.0.0", 0, f, async () => null)).rejects.toThrow("läuft schon");
  // Probestart scheitert: alter Stand bleibt
  await sh(app, "git", "reset", "-q", "--hard", c1);
  await expect(installReleaseGit(exec, app, "true", "o/r", "v1.0.0", 0, f, async () => "kaputt")).rejects.toThrow("Alter Stand bleibt");
  expect(await sh(app, "git", "rev-parse", "HEAD")).toBe(c1);
  // Lokale Änderungen und eigene Commits werden nie überschrieben
  writeFileSync(join(app, "a.txt"), "lokal\n");
  await expect(installReleaseGit(exec, app, "true", "o/r", "v1.0.0", 0, f, async () => null)).rejects.toThrow("lokale Änderungen");
  await sh(app, "git", "commit", "-qam", "eigen");
  await expect(installReleaseGit(exec, app, "true", "o/r", "v1.0.0", 0, f, async () => null)).rejects.toThrow("eigene Commits");
});

// Datenformat: Rücksprung nur auf eine Version, die das Format der gespeicherten Daten lesen kann
test("Datenformat: vermerken, nie herabsetzen, aus dem Quelltext lesen", async () => {
  const { stateFormat, markStateFormat, formatOfSource } = await import("../server/stateformat.ts");
  const d = mkdtempSync(join(tmpdir(), "fmt-"));
  expect(stateFormat(d)).toBe(0);
  markStateFormat(d, 0); expect(stateFormat(d)).toBe(0);
  markStateFormat(d, 2); expect(stateFormat(d)).toBe(2);
  markStateFormat(d, 1); expect(stateFormat(d)).toBe(2);
  expect(formatOfSource("x\nexport const STATE_FORMAT = 3;\n")).toBe(3);
  expect(formatOfSource(null)).toBe(0);
  // Eigene Quelldatei: die Zahl muss so stehen, dass der Rücksprung sie findet
  const own = await Bun.file(join(import.meta.dir, "../server/stateformat.ts")).text();
  const { STATE_FORMAT } = await import("../server/stateformat.ts");
  expect(formatOfSource(own)).toBe(STATE_FORMAT);
});

test("installReleaseImage: Zielversion mit älterem Datenformat wird abgelehnt", async () => {
  const d = mkdtempSync(join(tmpdir(), "ctl-"));
  mkdirSync(join(d, "ctl")); writeFileSync(join(d, "ctl/alive"), "");
  const sent: string[] = [];
  const ctl = (async (_s: string, cmd: string) => { sent.push(cmd); return { ok: true, msg: "" }; }) as any;
  const src = (fmt: number | null) => withList((async (u: any) => String(u).startsWith("https://raw.githubusercontent.com/o/r/" + B + "/server/stateformat.ts")
    ? (fmt === null ? new Response("", { status: 404 }) : new Response("export const STATE_FORMAT = " + fmt + ";"))
    : gh().f(u)) as typeof fetch);
  await expect(installReleaseImage(d, A, "o/r", "v1.1.0", 2, src(1), ctl)).rejects.toThrow("neueren Format");
  await expect(installReleaseImage(d, A, "o/r", "v1.1.0", 1, src(null), ctl)).rejects.toThrow("neueren Format");
  expect(sent).toEqual([]);
  expect((await installReleaseImage(d, A, "o/r", "v1.1.0", 2, src(2), ctl)).tag).toBe("v1.1.0");
});

test("installReleaseGit: Version ohne Formatdatei kann Daten mit Format 1 nicht lesen", async () => {
  const { app, c3 } = await setup();
  await sh(app, "git", "fetch", "-q", "origin"); await sh(app, "git", "merge", "-q", "--ff-only", c3);
  const f = withList((async () => new Response("", { status: 404 })) as typeof fetch, [LIST[0]]);
  await expect(installReleaseGit(exec, app, "true", "o/r", "v1.0.0", 1, f, async () => null)).rejects.toThrow("neueren Format");
  expect(await sh(app, "git", "rev-parse", "HEAD")).toBe(c3);
});

test("Versionswechsel: before meldet, ob es zurückgeht", async () => {
  const { app, c3 } = await setup();
  await sh(app, "git", "fetch", "-q", "origin"); await sh(app, "git", "merge", "-q", "--ff-only", c3);
  const f = withList((async () => new Response("", { status: 404 })) as typeof fetch, [LIST[0]]);
  const seen: boolean[] = [];
  await installReleaseGit(exec, app, "true", "o/r", "v1.0.0", 0, f, async () => null, o => { seen.push(o); });
  // Sicherung scheitert: kein Wechsel
  await sh(app, "git", "reset", "-q", "--hard", c3);
  await expect(installReleaseGit(exec, app, "true", "o/r", "v1.0.0", 0, f, async () => null, () => { throw new Error("voll"); })).rejects.toThrow("voll");
  expect(await sh(app, "git", "rev-parse", "HEAD")).toBe(c3);
  // Vorwärts: von c1 auf v1.0.0
  const { app: app2 } = await setup();
  await installReleaseGit(exec, app2, "true", "o/r", "v1.0.0", 0, f, async () => null, o => { seen.push(o); });
  expect(seen).toEqual([true, false]);
  // Im Container: Vergleich über die API
  const d = mkdtempSync(join(tmpdir(), "ctl-")); mkdirSync(join(d, "ctl")); writeFileSync(join(d, "ctl/alive"), "");
  const ctl = (async () => ({ ok: true, msg: "" })) as any;
  const img: boolean[] = [];
  await installReleaseImage(d, A, "o/r", "v1.1.0", 0, withList(gh({ status: "ahead" }).f), ctl, o => { img.push(o); });
  await installReleaseImage(d, A, "o/r", "v1.1.0", 0, withList(gh({ status: "behind" }).f), ctl, o => { img.push(o); });
  expect(img).toEqual([true, false]);
});

test("probeLatest: liest latest.json über github.com, nicht über die API; ohne Datei null", async () => {
  const urls: string[] = [];
  const mk = (r: Response) => (async (u: any) => { urls.push(String(u)); return r; }) as typeof fetch;
  expect(await probeLatest(mk(j({ tag: "v1.2.0", sha: B, at: "2026-12-07T22:00:00Z" })), "o/r")).toEqual({ tag: "v1.2.0", sha: B });
  expect(urls[0]).toBe("https://github.com/o/r/releases/latest/download/latest.json");
  expect(urls.some(u => u.includes("api.github.com"))).toBe(false);
  expect(await probeLatest(mk(new Response("Not Found", { status: 404 })), "o/r")).toBeNull();
  // Kaputte oder fremde Inhalte zählen nicht als Release
  expect(await probeLatest(mk(j({ tag: "main", sha: B })), "o/r")).toBeNull();
  expect(await probeLatest(mk(j({ tag: "v1.2.0", sha: "xyz" })), "o/r")).toBeNull();
  expect(await probeLatest(mk(new Response("<html>")), "o/r")).toBeNull();
  await expect(probeLatest(mk(new Response("", { status: 503 })), "o/r")).rejects.toThrow("503");
});
