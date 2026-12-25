// Nächtliches Aufräumen: alte Worktrees und lokale Branches beendeter Agents, deren Pull Request gemergt oder geschlossen
// ist. Gelöscht wird nur, was alle Bedingungen erfüllt; jeder Zweifel und jeder Fehler heißt behalten:
// - gehört zu einem Agent (Register agent-work.json, App-Worktree, .claude/worktrees, beendeter Agent, Co-Author im Commit)
// - kein Agent, keine Shell und kein Schläfer darin, die Sitzung, die daran gearbeitet hat, läuft nicht mehr
// - kein offener PR, mindestens ein gemergter oder geschlossener, und seit minDays Tagen nichts passiert
// - nichts Geändertes, Neues oder Ignoriertes im Ordner, der letzte Commit liegt im PR auf GitHub oder im Hauptzweig
// Nie: main, master, develop, der Standard-Branch auf GitHub, der im Hauptordner ausgecheckte Branch, gesperrte Worktrees und
// alles außerhalb des Projektordners. Branches auf GitHub bleiben unberührt.
// Der Probelauf nimmt denselben Weg und lässt nur das Löschen aus.
import { existsSync } from "fs";
import { basename, dirname, join } from "path";
import { SAFE, fetchAllowed, gitEnv, type Exec } from "./git.ts";
import { dirtyReason, forgetWorktree, removeWorktree } from "./worktree.ts";
import { exclusive, inside, listRepos, parseWorktrees } from "./overview.ts";
import { tr, type Lang } from "./i18n.ts";

const ENV = { GIT_TERMINAL_PROMPT: "0" };
const DAY = 86_400_000;

// ---------- Einstellungen (nightclean.json) ----------
export type CleanCfg = { on: boolean; time: string; minDays: number; dry: boolean };
export const CLEAN_DEFAULT: CleanCfg = { on: true, time: "03:30", minDays: 7, dry: true };
export const MAX_DAYS = 365;
export class CfgError extends Error {}
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const okDays = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_DAYS;

// Gelesene Datei: Ungültiges fällt auf die Vorgabe zurück, beim Probelauf also auf "nichts löschen"
export function cfgOf(raw: any): CleanCfg {
  const d = CLEAN_DEFAULT;
  return {
    on: typeof raw?.on === "boolean" ? raw.on : d.on, time: typeof raw?.time === "string" && TIME.test(raw.time) ? raw.time : d.time,
    minDays: okDays(raw?.minDays) ? raw.minDays : d.minDays, dry: typeof raw?.dry === "boolean" ? raw.dry : d.dry,
  };
}
export function parseCfg(b: any, cur: CleanCfg): CleanCfg {
  const next = { ...cur };
  for (const k of ["on", "dry"] as const) if (b?.[k] !== undefined) { if (typeof b[k] !== "boolean") throw new CfgError("Ungültiger Wert"); next[k] = b[k]; }
  if (b?.time !== undefined) { if (typeof b.time !== "string" || !TIME.test(b.time)) throw new CfgError("Ungültige Uhrzeit"); next.time = b.time; }
  if (b?.minDays !== undefined) { if (!okDays(b.minDays)) throw new CfgError("Ungültiges Mindestalter"); next.minDays = b.minDays; }
  return next;
}
// Letzter geplanter Zeitpunkt vor now (Ortszeit), heute oder gestern
export function schedOf(time: string, now: number): number {
  const [h, m] = time.split(":").map(Number), d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d.getTime() > now) { d.setDate(d.getDate() - 1); d.setHours(h, m, 0, 0); }
  return d.getTime();
}

// ---------- Register: welcher Agent hat an welchem Branch gearbeitet (agent-work.json) ----------
// by: Sitzungen (oder Fenster, solange die Sitzung unbekannt ist), at: zuletzt gesehen, dir: Ordner, leer ohne
export type AgentRef = { main: string; branch: string; dir: string; at: number; by: string[] };
const REFS_KEEP = 365 * DAY, REFS_MAX = 2000, BY_MAX = 10;
export function cleanRefs(raw: unknown): AgentRef[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((r: any) => r && typeof r.main === "string" && typeof r.branch === "string" && typeof r.dir === "string" && Number.isFinite(r.at) && Array.isArray(r.by))
    .map((r: any) => ({ main: r.main, branch: r.branch, dir: r.dir, at: r.at, by: r.by.filter((x: unknown) => typeof x === "string") }));
}
export function mergeRefs(list: AgentRef[], seen: AgentRef[], now: number): AgentRef[] {
  const key = (r: AgentRef) => r.main + "\0" + r.branch;
  const m = new Map(list.map(r => [key(r), r]));
  for (const s of seen) {
    const o = m.get(key(s));
    m.set(key(s), o ? { ...o, dir: s.dir || o.dir, at: Math.max(o.at, s.at), by: [...new Set([...o.by, ...s.by])].slice(-BY_MAX) } : s);
  }
  return [...m.values()].filter(r => now - r.at < REFS_KEEP).sort((a, b) => a.at - b.at).slice(-REFS_MAX);
}
// Laufende Agents: ausgecheckter Branch ihrer Ordner und die Branches, die sie gepusht haben (gehören zum selben Repository)
export async function seenWork(exec: Exec, items: { key: string; dirs: string[]; branches: string[] }[], now: number): Promise<AgentRef[]> {
  const out: AgentRef[] = [];
  for (const it of items) {
    let main = "";
    for (const dir of new Set(it.dirs.filter(Boolean))) {
      const git = (...a: string[]) => exec(["git", "-C", dir, ...SAFE, ...a], { timeoutMs: 5000, env: ENV }).catch(() => ({ code: 1, out: "", err: "" }));
      const c = await git("rev-parse", "--path-format=absolute", "--git-common-dir");
      const common = c.out.trim();
      if (c.code !== 0 || basename(common) !== ".git") continue;
      const m = dirname(common);
      main ||= m;
      const h = await git("symbolic-ref", "--short", "-q", "HEAD"), b = h.code === 0 ? h.out.trim() : "";
      if (b && b !== "main" && b !== "master") out.push({ main: m, branch: b, dir: dir === m ? "" : dir, at: now, by: [it.key] });
    }
    if (main) for (const b of it.branches) if (!out.some(x => x.main === main && x.branch === b && x.by[0] === it.key)) out.push({ main, branch: b, dir: "", at: now, by: [it.key] });
  }
  return out;
}

// ---------- Lauf ----------
export type CleanItem = { repo: string; branch: string; dir: string | null; pr: number; state: "merged" | "closed" };
export type Report = { at: number; ms: number; dry: boolean; gone: CleanItem[]; kept: (CleanItem & { why: string })[]; errors: { repo: string; error: string }[] };
export type CleanDeps = {
  exec: Exec;
  root: () => string; roots: () => string[]; canon: (p: string) => string;   // wie in overview.ts
  busy: () => Promise<string[] | null>;   // belegte Ordner (Agents samt Arbeitsordner, Shells, Schläfer …), null: herdr nicht erreichbar
  live: () => Set<string>;                // Sitzungen und Fenster laufender und schlafender Agents
  refs: () => AgentRef[];
  ended: () => { dir: string; at: number }[]; // ehemalige Agents
  removed: (dir: string) => void;         // App-Register nachführen
};
export type CleanOpts = { dry: boolean; minDays: number; now: number };

class HerdrGone extends Error { constructor() { super("herdr nicht erreichbar"); } }
type Pr = { number: number; state: string; head: string; closedAt: number; fork: boolean };
const KEEP = new Set(["main", "master", "develop"]);
const AGENT_DIR = /\/\.(?:claude|codex|opencode|gemini)\/worktrees\//;
const CO_AUTHOR = /^co-authored-by:.*\b(?:claude|codex|opencode|gemini|antigravity)\b/im;
const NO_GITHUB = /known GitHub host|no git remotes/i;
const lastLine = (s: string, or: string) => (s.trim().split("\n").filter(Boolean).pop() || or).slice(0, 200);

function parsePrs(out: string): Pr[] {
  const a = JSON.parse(out);
  if (!Array.isArray(a)) throw new Error("Antwort von gh unlesbar");
  return a.map((p: any) => ({ number: Number(p.number), state: String(p.state).toUpperCase(), head: String(p.headRefOid || ""), closedAt: Date.parse(p.closedAt || ""), fork: p.isCrossRepository === true }));
}

async function cleanRepo(d: CleanDeps, name: string, busy: string[], o: CleanOpts, rep: Report): Promise<void> {
  const dir = join(d.root(), name), cmain = d.canon(dir);
  const git = (...a: string[]) => d.exec(["git", "-C", dir, ...SAFE, ...a], { timeoutMs: 60_000, env: ENV });
  const gh = async (...a: string[]) => {
    const r = await d.exec(["gh", ...a], { cwd: dir, timeoutMs: 30_000, env: { ...ENV, ...gitEnv(SAFE) } });
    if (r.code !== 0) throw new Error(r.code === 127 ? "gh fehlt" : lastLine(r.err, "gh: Code " + r.code));
    return r.out;
  };
  if ((await git("remote", "get-url", "origin")).code !== 0) return;
  const wl = await git("worktree", "list", "--porcelain");
  const fr = await git("for-each-ref", "--format=%(refname:lstrip=2)%09%(objectname)%09%(committerdate:unix)", "refs/heads");
  if (wl.code !== 0 || fr.code !== 0) throw new Error(lastLine(wl.err || fr.err, "git worktree list ging nicht"));
  const raw = parseWorktrees(wl.out);
  const hold = new Set([...KEEP, raw[0]?.branch || ""]);
  const refs = d.refs().filter(r => r.main === cmain), ended = d.ended(), live = d.live();
  const tipOf = async (b: string) => (await git("rev-parse", "--verify", "-q", "refs/heads/" + b)).out.trim();
  // Letzter Eintrag im Reflog (Commit, Auschecken, Anlegen); ohne Reflog 0
  const reflog = async (at: string, ref: string) => {
    const r = await d.exec(["git", "-C", at, ...SAFE, "log", "-g", "-1", "--date=unix", "--format=%gd", ref, "--"], { timeoutMs: 10_000, env: ENV });
    return r.code === 0 ? Number(/@\{(\d+)/.exec(r.out)?.[1] || 0) * 1000 : 0;
  };
  // Standard-Branch und frischer Stand von GitHub erst, wenn es einen Kandidaten gibt
  let base = "";
  const loadBase = async () => {
    const def = String(JSON.parse(await gh("repo", "view", "--json", "defaultBranchRef"))?.defaultBranchRef?.name || "");
    if (!def) throw new Error("Standard-Branch unbekannt");
    hold.add(def);
    if (await fetchAllowed(d.exec, dir)) await git("fetch", "--prune", "-q", "origin"); // offline: letzter Stand gilt
    base = "refs/remotes/origin/" + def;
  };
  const byAgent = async (branch: string, tip: string, wdir: string) => {
    if (refs.some(r => r.branch === branch || (!!wdir && !!r.dir && inside(r.dir, wdir)))) return true;
    if (wdir && (AGENT_DIR.test(wdir + "/") || ended.some(e => inside(e.dir, wdir)))) return true;
    const own = await git("log", "-20", "--format=%B", tip, "--not", base, "--");
    const msg = own.code === 0 && own.out.trim() ? own.out : (await git("log", "-1", "--format=%B", tip, "--")).out;
    return CO_AUTHOR.test(msg);
  };
  // Commits gesichert: genau im PR, ganz im Hauptzweig oder ein älterer Stand des PRs
  const saved = async (tip: string, prs: Pr[]) => {
    if (prs.some(p => p.head === tip)) return true;
    const c = await git("rev-list", "--count", base + ".." + tip);
    if (c.code === 0 && c.out.trim() === "0") return true;
    for (const p of prs) if (/^[0-9a-f]{40,64}$/.test(p.head) && (await git("merge-base", "--is-ancestor", tip, p.head)).code === 0) return true;
    return false;
  };

  for (const line of fr.out.split("\n").filter(Boolean)) {
    const [branch, tip, ct] = line.split("\t");
    if (hold.has(branch)) continue;
    const w = raw.slice(1).find(x => x.branch === branch), wdir = w ? d.canon(w.path) : "";
    if (w && !d.roots().some(r => inside(wdir, r) || inside(w.path, r))) continue;
    const mine = refs.filter(r => r.branch === branch || (!!wdir && !!r.dir && inside(r.dir, wdir)));
    if (mine.some(r => r.by.some(k => live.has(k))) || (wdir && busy.some(p => inside(p, wdir)))) continue;
    const missing = !!w && (w.prunable || !existsSync(w.path));
    const last = Math.max(Number(ct) * 1000 || 0, await reflog(dir, "refs/heads/" + branch), w && !missing ? await reflog(w.path, "HEAD") : 0,
      ...mine.map(r => r.at), ...ended.filter(e => wdir && inside(e.dir, wdir)).map(e => e.at));
    const old = (t: number) => o.now - t >= o.minDays * DAY; // NaN: nicht alt
    if (!old(last)) continue;
    if (!base) { await loadBase(); if (hold.has(branch)) continue; }
    if (!(await byAgent(branch, tip, wdir))) continue;
    // gh sucht nur nach dem Namen: gleichnamige Branches aus Forks zählen nur mit genau diesem Stand
    const prs = parsePrs(await gh("pr", "list", "--head", branch, "--state", "all", "--limit", "30", "--json", "number,state,headRefOid,closedAt,isCrossRepository")).filter(p => !p.fork || p.head === tip);
    if (!prs.length || prs.some(p => p.state !== "MERGED" && p.state !== "CLOSED") || !prs.every(p => old(p.closedAt))) continue;
    const pr = prs.find(p => p.head === tip) || prs.reduce((a, b) => (b.number > a.number ? b : a));
    const item: CleanItem = { repo: name, branch, dir: w ? w.path : null, pr: pr.number, state: pr.state === "MERGED" ? "merged" : "closed" };
    const keep = (why: string) => { rep.kept.push({ ...item, why }); };
    if (w?.locked) { keep("Gesperrt (git worktree lock)"); continue; }
    if (!(await saved(tip, prs))) { keep("Commits nicht gepusht"); continue; }
    const dirty = w && !missing ? await dirtyReason(d.exec, w.path) : null;
    if (dirty) { keep(dirty); continue; }
    if (!o.dry) {
      // Seit Beginn kann ein Agent dort gestartet sein oder jemand committet haben
      const now = await d.busy();
      if (!now) throw new HerdrGone();
      const alive = d.live();
      if ((wdir && now.some(p => inside(p, wdir))) || mine.some(r => r.by.some(k => alive.has(k)))) { keep("Agent läuft darin"); continue; }
      if (await tipOf(branch) !== tip) { keep("Gerade geändert"); continue; }
      try {
        if (w && missing) { const err = await forgetWorktree(d.exec, dir, w.path); if (err) throw new Error(err); }
        else if (w) await removeWorktree(d.exec, dir, { dir: w.path, branch, created: false }, 0); // ohne --force
        if (w) d.removed(wdir);
      } catch (e: any) { rep.errors.push({ repo: name, error: branch + ": " + String(e?.message || e).slice(0, 200) }); continue; }
      const b = await tipOf(branch) === tip ? await git("branch", "-D", "--", branch) : { code: 1, err: "Gerade geändert" };
      if (b.code !== 0) { rep.errors.push({ repo: name, error: branch + ": " + lastLine(b.err, "Branch ließ sich nicht löschen") }); continue; }
    }
    rep.gone.push(item);
  }
}

// Alle Projekte nacheinander. Ein Fehler in einem Projekt hält die anderen nicht auf; ohne herdr endet der Lauf.
export async function runClean(d: CleanDeps, o: CleanOpts): Promise<Report> {
  return exclusive(async () => {
    const t0 = Date.now(), rep: Report = { at: o.now, ms: 0, dry: o.dry, gone: [], kept: [], errors: [] };
    try {
      for (const name of listRepos(d.root())) {
        const busy = await d.busy();
        if (!busy) throw new HerdrGone();
        try { await cleanRepo(d, name, busy, o, rep); }
        catch (e: any) {
          if (e instanceof HerdrGone) throw e;
          const error = String(e?.message || e).slice(0, 200);
          if (!NO_GITHUB.test(error)) rep.errors.push({ repo: name, error });
        }
      }
    } catch (e: any) { rep.errors.push({ repo: "", error: String(e?.message || e) }); }
    rep.ms = Date.now() - t0;
    return rep;
  });
}

// ---------- Zusammenfassung für den Push ----------
export function summaryOf(r: Report, lang: Lang): { title: string; body: string } {
  const T = (s: string, n?: number) => tr(s, lang).replace("{n}", String(n));
  const wts = r.gone.filter(x => x.dir).length, per = new Map<string, number>();
  for (const x of r.gone) per.set(x.repo, (per.get(x.repo) || 0) + 1);
  const parts = [r.gone.length
    ? T(r.dry ? "Würde löschen" : "Gelöscht") + ": " + [...(wts ? [T(wts === 1 ? "{n} Worktree" : "{n} Worktrees", wts)] : []), T(r.gone.length === 1 ? "{n} Branch" : "{n} Branches", r.gone.length)].join(", ") +
      " (" + [...per].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([p, n]) => p + " " + n).join(", ") + (per.size > 4 ? " …" : "") + ")"
    : T("Nichts aufzuräumen")];
  if (r.kept.length) parts.push(T("Behalten, weil nicht gesichert") + ": " + r.kept.length);
  if (r.errors.length) parts.push(T("Fehler") + ": " + r.errors.length);
  return { title: T(r.dry ? "Aufräumen: Probelauf" : "Aufräumen fertig"), body: parts.join(". ") };
}

// ---------- Takt ----------
// sched: geplanter Zeitpunkt, der zuletzt bedient ist; push: Zusammenfassung, die auf das Ende der Ruhezeit wartet
export type NightState = { sched: number; last: Report | null; push: { title: string; body: string } | null };
export function stateOf(raw: any): NightState {
  const l = raw?.last;
  return {
    sched: Number.isFinite(raw?.sched) ? raw.sched : 0,
    last: l && Number.isFinite(l.at) && Array.isArray(l.gone) && Array.isArray(l.kept) && Array.isArray(l.errors) ? l : null,
    push: raw?.push && typeof raw.push.title === "string" && typeof raw.push.body === "string" ? raw.push : null,
  };
}
// War die App zur eingestellten Zeit aus oder herdr nicht erreichbar, holt sie den Lauf so lange nach
const CATCH_UP = 2 * 3600_000;
export type NightDeps = {
  cfg: () => CleanCfg; state: () => NightState; save: (s: NightState) => void;
  ready: () => boolean;   // herdr erreichbar, GitHub eingerichtet, kein Neustart der App steht bevor
  quiet: () => boolean; now: () => number; lang: () => Lang;
  run: (o: { dry: boolean; minDays: number }) => Promise<Report>;
  notify: (p: { title: string; body: string }) => Promise<unknown>;
  changed: () => void;
};
export class NightClean {
  private busy = false;
  constructor(private d: NightDeps) {}
  running() { return this.busy; }
  // Einstellungen geändert: eine eben erst vergangene Uhrzeit löst nicht sofort einen Lauf aus
  saved() { this.d.save({ ...this.d.state(), sched: this.d.now() }); }
  async tick(): Promise<void> {
    if (this.busy) return;
    const c = this.d.cfg(), now = this.d.now(), at = schedOf(c.time, now);
    if (c.on && at > this.d.state().sched && now - at < CATCH_UP && this.d.ready()) {
      const prev = this.d.state().sched;
      this.d.save({ ...this.d.state(), sched: at });
      // Räumt gerade jemand in der Übersicht auf, versucht es der nächste Takt noch einmal
      try { await this.go(c.dry, c.minDays); } catch (e) { this.d.save({ ...this.d.state(), sched: prev }); throw e; }
    } else await this.flush();
  }
  // Knopf in den Einstellungen: immer ein Probelauf
  async manual(): Promise<Report> { return this.go(true, this.d.cfg().minDays); }
  private async go(dry: boolean, minDays: number): Promise<Report> {
    if (this.busy) throw new CfgError("Aufräumen läuft schon");
    this.busy = true;
    try {
      const r = await this.d.run({ dry, minDays });
      this.d.save({ ...this.d.state(), last: r, push: summaryOf(r, this.d.lang()) });
      await this.flush();
      return r;
    } finally { this.busy = false; this.d.changed(); }
  }
  private async flush() {
    const p = this.d.state().push;
    if (!p || this.d.quiet()) return;
    this.d.save({ ...this.d.state(), push: null });
    await this.d.notify(p);
  }
}
