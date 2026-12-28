// Updates aus Releases: Die App bietet im Kanal "Releases" nur den neuesten veröffentlichten GitHub Release an, nie
// den gerade gepushten Code. Ein Release entsteht nur aus einem Stand mit grüner CI und fertigem Image
// (.github/workflows/release.yml), darum gibt es hier keine CI-Prüfung. Ein Stand, der schon neuer ist als der
// Release (z. B. vorher im Kanal "Entwicklung"), wird nie angeboten und nie zurückgesetzt.
import { ghApi, ghStatusText } from "./ghapi.ts";
import { githubRepo, moveTested, smokeTest, UpdateError, type UpdateInfo, type Release } from "./update.ts";
import type { Exec } from "./git.ts";
import { imageExists, imageTag } from "./dockerops.ts";
import { ctlAvailable, ctlRequest } from "./ctlclient.ts";
import { formatOfSource } from "./stateformat.ts";

// Kann die Zielversion die vorhandenen Daten lesen? Ihr Format muss mindestens so hoch sein wie das der Daten.
export function formatBlock(target: number, data: number): UpdateError | null {
  return target < data ? new UpdateError(409, "Diese Version kann die gespeicherten Daten nicht lesen, sie sind in einem neueren Format") : null;
}

async function ghJson(f: typeof fetch, path: string): Promise<any> {
  const r = await ghApi(f, "https://api.github.com" + path);
  if (!r.ok) throw new UpdateError(502, ghStatusText(r));
  return r.json();
}

// Neuester veröffentlichter Release (ohne Entwürfe und Vorabversionen); null, wenn es noch keinen gibt.
// withSha=false: Commit nicht über die API nachschlagen (der git-Weg liest ihn aus dem geholten Tag).
export async function latestRelease(f: typeof fetch, repo: string, withSha = true): Promise<Release | null> {
  const r = await ghApi(f, "https://api.github.com/repos/" + repo + "/releases/latest");
  if (r.status === 404) return null;
  if (!r.ok) throw new UpdateError(502, ghStatusText(r));
  const x = (await r.json()) as any;
  const tag = String(x.tag_name || "");
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) return null;
  const rel = relOf(x);
  if (withSha) rel.sha = await tagSha(f, repo, tag);
  return rel;
}

// Schnelle Probe: latest.json, die der Release-Workflow an jeden Release hängt. Kommt über github.com (Weiterleitung
// auf den Download), nicht über die API, zählt also nicht gegen deren Grenze von 60 Anfragen pro Stunde.
// null: kein Release oder ein Release ohne latest.json (ältere Releases); dann bleibt es bei der vollen Prüfung.
export type LatestProbe = { tag: string; sha: string };
export async function probeLatest(f: typeof fetch, repo: string): Promise<LatestProbe | null> {
  const r = await f("https://github.com/" + repo + "/releases/latest/download/latest.json", { headers: { "user-agent": "herdr-pocket" }, redirect: "follow" });
  if (r.status === 404) return null;
  if (!r.ok) throw new UpdateError(502, "GitHub antwortet mit " + r.status);
  const j = (await r.json().catch(() => null)) as any;
  const tag = String(j?.tag || ""), sha = String(j?.sha || "");
  return /^v\d+\.\d+\.\d+$/.test(tag) && /^[0-9a-f]{40}$/.test(sha) ? { tag, sha } : null;
}

const relOf = (x: any): Release => {
  const tag = String(x.tag_name || "");
  return { tag, sha: "", name: String(x.name || tag), notes: String(x.body || ""), url: String(x.html_url || ""), at: Date.parse(x.published_at || "") || 0 };
};

// Commit zu einem Release-Tag über die API
export async function tagSha(f: typeof fetch, repo: string, tag: string): Promise<string> {
  let o = (await ghJson(f, "/repos/" + repo + "/git/ref/tags/" + tag)).object || {};
  // Annotierter Tag: zeigt auf ein Tag-Objekt, der Commit steht dort
  if (o.type === "tag") o = (await ghJson(f, "/repos/" + repo + "/git/tags/" + o.sha)).object || {};
  const sha = String(o.sha || "");
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new UpdateError(502, "Commit zu " + tag + " nicht gefunden");
  return sha;
}

// Alle veröffentlichten Releases, neueste zuerst (ohne Entwürfe und Vorabversionen), für die Versionsliste mit
// Änderungen und den Rücksprung auf eine ältere Version. Commits stehen nicht drin (sha leer).
export async function listReleases(f: typeof fetch, repo: string, max = 50): Promise<Release[]> {
  return (await releasePage(f, repo, 1, max)).releases;
}

// Eine Seite der Versionsliste (Seite 1 = neueste). more: GitHub hat vermutlich weitere, ältere Releases.
// Die Oberfläche lädt so beim Scrollen nach, statt Hunderte Versionen auf einmal zu holen und zu zeichnen.
export const REL_PAGE = 30;
export async function releasePage(f: typeof fetch, repo: string, page = 1, per = REL_PAGE): Promise<{ releases: Release[]; more: boolean }> {
  const n = Math.max(1, Math.min(100, Math.floor(per) || REL_PAGE)), p = Math.max(1, Math.min(1000, Math.floor(page) || 1));
  const list = (await ghJson(f, "/repos/" + repo + "/releases?per_page=" + n + (p > 1 ? "&page=" + p : ""))) as any[];
  const raw = Array.isArray(list) ? list : [];
  const releases = raw.filter(x => x && !x.draft && !x.prerelease && /^v\d+\.\d+\.\d+$/.test(String(x.tag_name || "")))
    .map(relOf).sort((a, b) => b.at - a.at);
  return { releases, more: raw.length >= n };
}

// Eine bestimmte Version wählen: nur ein Tag aus der Liste der veröffentlichten Releases, nie ein beliebiger Ref.
// Sucht auch auf späteren Seiten, damit jede nachgeladene ältere Version installierbar bleibt.
export async function pickRelease(f: typeof fetch, repo: string, tag: string): Promise<Release> {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new UpdateError(400, "Ungültige Version");
  for (let p = 1; p <= 10; p++) {
    const pg = await releasePage(f, repo, p, 100);
    const rel = pg.releases.find(r => r.tag === tag);
    if (rel) return rel;
    if (!pg.more) break;
  }
  throw new UpdateError(404, "Diese Version gibt es nicht als Release");
}

function base(current: string, repo: string | null, now: number, release: Release | null): UpdateInfo {
  return { branch: "main", current, latest: release?.sha || current, behind: 0, ahead: 0, dirty: false, commits: [], ci: "ok", ciUrl: "", github: repo, checkedAt: now,
    channel: "release", release, version: null, newer: false };
}

// Im Container: laufender Stand ist der Commit im Image (HERDR_POCKET_COMMIT)
export async function checkReleaseImage(commit: string, repo: string, f: typeof fetch = fetch, now = Date.now()): Promise<UpdateInfo> {
  const rel = await latestRelease(f, repo);
  const u = base(commit, repo, now, rel);
  if (!rel) return u;
  if (rel.sha === commit) return { ...u, version: rel.tag };
  // Version des laufenden Stands, wenn er selbst ein (älterer) Release ist; sonst Entwicklungsstand
  try {
    const tags = (await ghJson(f, "/repos/" + repo + "/tags?per_page=100")) as any[];
    u.version = tags.find(t => t?.commit?.sha === commit && /^v\d+\.\d+\.\d+$/.test(String(t.name)))?.name ?? null;
  } catch {}
  const cmp = await ghJson(f, "/repos/" + repo + "/compare/" + commit + "..." + rel.sha);
  if (cmp.status === "behind") return { ...u, newer: true };
  // Abgezweigt (diverged): eigene Commits und zugleich Commits des Releases, die fehlen. Nur anzeigen, blocker() nennt den Grund
  if (cmp.status !== "ahead") return { ...u, behind: Number(cmp.ahead_by) || 1, ahead: Number(cmp.behind_by) || 1, ciUrl: rel.url };
  // Ein von Hand auf GitHub angelegter Release kann auf einen Stand ohne Image zeigen: anzeigen, aber nicht übernehmen
  const ready = await imageExists(f, repo.toLowerCase(), imageTag(rel.sha));
  return { ...u, behind: Number(cmp.ahead_by) || 1, ciUrl: rel.url, ci: ready ? "ok" : "pending" };
}

async function git(exec: Exec, root: string, args: string[], timeoutMs = 30_000) {
  const r = await exec(["git", "-C", root, ...args], { timeoutMs });
  return { ok: r.code === 0, out: r.out.trim(), err: (r.err || r.out).trim() };
}
async function must(exec: Exec, root: string, args: string[], timeoutMs?: number) {
  const r = await git(exec, root, args, timeoutMs);
  if (!r.ok) throw new UpdateError(500, "git " + args[0] + ": " + r.err.slice(0, 300));
  return r.out;
}

// Ohne Docker: Release von GitHub (Tag, Notizen), Commit aus dem geholten Tag, Vergleich lokal
export async function checkReleaseGit(exec: Exec, root: string, f: typeof fetch = fetch, now = Date.now(), repo?: string | null): Promise<UpdateInfo> {
  const gh = repo ?? githubRepo(await must(exec, root, ["remote", "get-url", "origin"]));
  if (!gh) throw new UpdateError(500, "Der App-Ordner hat kein GitHub-Repo als origin");
  const current = await must(exec, root, ["rev-parse", "HEAD"]);
  const rel = await latestRelease(f, gh, false);
  const u = base(current, gh, now, rel);
  u.branch = await must(exec, root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  u.dirty = !!(await must(exec, root, ["status", "--porcelain", "--untracked-files=no"]));
  const tagged = await git(exec, root, ["describe", "--tags", "--exact-match", "--match", "v*", "HEAD"]);
  u.version = tagged.ok ? tagged.out : null;
  if (!rel) return u;
  await must(exec, root, ["fetch", "--quiet", "--tags", "origin"], 60_000);
  rel.sha = await must(exec, root, ["rev-parse", rel.tag + "^{commit}"]);
  u.latest = rel.sha;
  if (rel.sha === current) return u;
  // Nur wer den Release ganz enthält, ist neuer. Eigene Commits neben fehlenden heißen abgezweigt (blocker() nennt den Grund)
  if ((await git(exec, root, ["merge-base", "--is-ancestor", rel.sha, "HEAD"])).ok) return { ...u, newer: true };
  u.behind = Number(await must(exec, root, ["rev-list", "--count", "HEAD.." + rel.sha])) || 1;
  u.ahead = Number(await must(exec, root, ["rev-list", "--count", rel.sha + "..HEAD"]));
  u.ciUrl = rel.url;
  return u;
}

// Kanal: immer Releases. Nur ein Ordner ohne GitHub als origin (eigener Spiegel, Installationstest) kennt keine
// Releases und folgt dem Zweig. Den Zustand des App-Ordners (main, PR-Test, fremder Zweig) prüft server/prtest.ts.
export function channelFor(_docker: "image" | "dev" | null, github = true): { channel: "release" | "dev"; note?: string } {
  if (!_docker && !github) return { channel: "dev", note: "Releases gibt es nur mit GitHub als origin" };
  return { channel: "release" };
}

// ---------- Bestimmte Version installieren (auch eine ältere) ----------
// Ein Stand, der nicht aus einem Release stammt, kommt so nie auf die Platte: nur Tags aus der Release-Liste von
// GitHub, im Container nur mit fertigem Image, ohne Docker nur Tags, die auf main liegen.

// Im Container: Image der Version über den Steuerdienst starten (ctl prüft den Healthcheck und geht sonst zurück)
// before(older): kurz vor dem Wechsel, nach allen Prüfungen; older = die Zielversion ist älter als die laufende
export type BeforeSwitch = (older: boolean) => void;

export async function installReleaseImage(stateDir: string, commit: string, repo: string, tag: string, dataFormat: number, f: typeof fetch = fetch,
  ctl: typeof ctlRequest = ctlRequest, before: BeforeSwitch = () => {}): Promise<{ from: string; to: string; tag: string }> {
  if (!ctlAvailable(stateDir)) throw new UpdateError(503, "Steuerdienst läuft nicht");
  const rel = await pickRelease(f, repo, tag);
  const sha = await tagSha(f, repo, rel.tag);
  if (sha === commit) throw new UpdateError(409, "Diese Version läuft schon");
  if (!(await imageExists(f, repo.toLowerCase(), imageTag(sha)))) throw new UpdateError(409, "Für diese Version gibt es kein Image");
  const src = await f("https://raw.githubusercontent.com/" + repo + "/" + sha + "/server/stateformat.ts", { headers: { "user-agent": "herdr-pocket" } });
  if (!src.ok && src.status !== 404) throw new UpdateError(502, "GitHub antwortet mit " + src.status);
  const block = formatBlock(formatOfSource(src.ok ? await src.text() : null), dataFormat);
  if (block) throw block;
  // Laufender Stand vor der Zielversion: Rücksprung
  const cmp = await ghJson(f, "/repos/" + repo + "/compare/" + sha + "..." + commit);
  before(cmp.status === "ahead");
  const r = await ctl(stateDir, "update-app", imageTag(sha));
  if (!r.ok) throw new UpdateError(502, r.msg);
  return { from: commit, to: sha, tag: rel.tag };
}

// Ohne Docker: App-Ordner (Zweig main) auf den Tag setzen, bun install, probeweise starten, sonst zurück. Danach
// steht main hinter origin/main, das normale Update bietet die neueste Version wieder an.
export async function installReleaseGit(exec: Exec, root: string, bun: string, repo: string, tag: string, dataFormat: number, f: typeof fetch = fetch,
  smoke = smokeTest, before: BeforeSwitch = () => {}): Promise<{ from: string; to: string; tag: string }> {
  const rel = await pickRelease(f, repo, tag);
  if (await must(exec, root, ["status", "--porcelain", "--untracked-files=no"])) throw new UpdateError(409, "Im App-Ordner gibt es lokale Änderungen, erst committen oder verwerfen");
  await must(exec, root, ["fetch", "--quiet", "--tags", "origin", "main"], 60_000);
  const sha = await must(exec, root, ["rev-parse", "refs/tags/" + rel.tag + "^{commit}"]);
  if (sha === await must(exec, root, ["rev-parse", "HEAD"])) throw new UpdateError(409, "Diese Version läuft schon");
  if (!(await git(exec, root, ["merge-base", "--is-ancestor", sha, "origin/main"])).ok) throw new UpdateError(409, "Diese Version liegt nicht auf main");
  const src = await git(exec, root, ["show", sha + ":server/stateformat.ts"]);
  const block = formatBlock(formatOfSource(src.ok ? src.out : null), dataFormat);
  if (block) throw block;
  // Eigene Commits, die nicht auf GitHub sind, gingen beim Zurücksetzen verloren
  if (Number(await must(exec, root, ["rev-list", "--count", "origin/main..HEAD"])) > 0) throw new UpdateError(409, "Der App-Ordner hat eigene Commits, die nicht auf GitHub sind");
  before((await git(exec, root, ["merge-base", "--is-ancestor", sha, "HEAD"])).ok);
  const r = await moveTested(exec, root, bun, ["reset", "--hard", "--quiet", sha], sha, smoke);
  return { ...r, tag: rel.tag };
}
