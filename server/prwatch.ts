// PR-Wächter für alle eigenen GitHub-Projekte: findet offene Pull Requests, bei denen nichts mehr von selbst passiert (Konflikt,
// rote, fehlende oder endlose CI, Auto-Merge aus, Branch veraltet, alles grün und trotzdem offen) und meldet jeden Grund einmal
// per Push, Telegram oder E-Mail. Standardmäßig aus. Was sich ohne Eingriff in den Code beheben lässt, repariert er vorher selbst
// (repairPr: rote CI neu starten, Branch aktualisieren, hängendes Auto-Merge neu setzen), je Commit und Grund einmal.
// Auf Wunsch (agent) startet er für Konflikte und CI, die danach noch rot ist, einen Agent (prfix.ts), je Commit einen.
// Nie: Auto-Merge einschalten, wo es aus war, Entwürfe und PRs mit dem Label "warten" anfassen.
// Eine Suchanfrage liefert alle Repos des Kontos auf einmal, auch solche ohne Ordner auf diesem Rechner.
// Reines Modul: GitHub, Versand und Uhr kommen von außen (main.ts).
import type { Lang } from "./i18n.ts";
import type { Exec } from "./git.ts";
import { cleanChannels, cleanEmail, mergeChannels, mergeEmail, cleanTgChat, mergeTgChat, DayReportError, type Channel, type Sent } from "./dayreport.ts";

// ---------- Einstellungen (pr-watch.json) ----------
// skip: Repos (owner/name), die er auslässt; Vorgabe: keine. repair: selbst reparieren (fehlt = an).
// agent: Agents starten (fehlt = aus, das kostet Kontingent)
export type PrWatchSettings = { on: boolean; repair: boolean; agent: boolean; channels: Channel[]; email: string; tgChat: string; skip: string[] };
export class PrWatchError extends Error { constructor(public status: number, msg: string) { super(msg); } }
export const MAX_SKIP = 50;
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const uniq = (l: string[]) => l.filter((x, i) => l.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i);

export function cleanPrWatch(raw: any): PrWatchSettings {
  return {
    on: raw?.on === true, repair: raw?.repair !== false, agent: raw?.agent === true, channels: cleanChannels(raw?.channels), email: cleanEmail(raw?.email), tgChat: cleanTgChat(raw?.tgChat),
    skip: Array.isArray(raw?.skip) ? uniq(raw.skip.filter((x: unknown) => typeof x === "string" && REPO.test(x))).slice(0, MAX_SKIP) : [],
  };
}
// Anfrage der App: nur genannte Felder ändern, Ungültiges ablehnen
export function mergePrWatch(prev: PrWatchSettings, b: any): PrWatchSettings {
  const next = { ...prev };
  if (typeof b?.on === "boolean") next.on = b.on;
  if (typeof b?.repair === "boolean") next.repair = b.repair;
  if (typeof b?.agent === "boolean") next.agent = b.agent;
  try {
    if (b?.channels !== undefined) next.channels = mergeChannels(b.channels);
    if (b?.email !== undefined) next.email = mergeEmail(b.email);
    if (b?.tgChat !== undefined) next.tgChat = mergeTgChat(b.tgChat);
  } catch (e) { if (e instanceof DayReportError) throw new PrWatchError(e.status, e.message); throw e; }
  if (b?.skip !== undefined) {
    const l = (Array.isArray(b.skip) ? b.skip.map(String) : String(b.skip ?? "").split(/[\s,;]+/)).map((x: string) => x.trim()).filter(Boolean);
    if (l.length > MAX_SKIP || l.some((x: string) => !REPO.test(x))) throw new PrWatchError(400, "Repos bitte als besitzer/name angeben");
    next.skip = uniq(l);
  }
  if (next.on && !next.channels.length) throw new PrWatchError(400, "Mindestens einen Kanal wählen");
  return next;
}

// ---------- Beurteilung ----------
export type PrInfo = {
  repo: string; number: number; title: string; url: string; draft: boolean; labels: string[];
  mergeable: "yes" | "conflict" | "unknown"; state: string; review: string;
  ci: "ok" | "fail" | "run" | "none"; failed: string[]; auto: boolean; autoAllowed: boolean;
  sha: string; runs: number[]; method: string;   // letzter Commit, gescheiterte Actions-Läufe, Merge-Art des Auto-Merge
  head: string; base: string; fork: boolean;
};
export type Reason = "conflict" | "ci-failed" | "ci-missing" | "ci-long" | "no-auto" | "behind" | "stuck";
// So lange muss ein Grund bestehen: Agents setzen Auto-Merge kurz nach dem Anlegen und bessern rote CI oft selbst nach
const MIN = 60_000;
export const WAIT: Record<Reason, number> = { "conflict": 9 * MIN, "ci-failed": 19 * MIN, "ci-missing": 9 * MIN, "ci-long": 60 * MIN, "no-auto": 9 * MIN, "behind": 9 * MIN, "stuck": 9 * MIN };
export const EVERY = 10 * MIN, REPAIR_AFTER = 9 * MIN;

// null: in Ordnung. "unknown": GitHub rechnet noch, der bisherige Stand gilt weiter
export function judge(p: PrInfo): Reason | "unknown" | null {
  if (p.draft || p.labels.includes("warten")) return null;
  // Bei einem Konflikt startet GitHub keine CI: dann ist er der Grund, nicht die fehlende CI
  if (p.mergeable === "conflict") return "conflict";
  if (p.mergeable === "unknown") return "unknown";
  if (p.ci === "fail") return "ci-failed";
  if (p.ci === "run") return "ci-long";
  const review = p.review === "REVIEW_REQUIRED" || p.review === "CHANGES_REQUESTED";
  // Keine Prüfung gelaufen ist nur dann ein Problem, wenn das Repo eine verlangt (sonst wäre der PR nicht blockiert)
  if (p.ci === "none" && p.state === "BLOCKED" && !review) return "ci-missing";
  // Ohne Auto-Merge im Repo entscheidet der Mensch über jeden Merge, dann ist "grün und offen" der Normalfall
  if (!p.auto) return p.autoAllowed ? "no-auto" : null;
  if (p.state === "BEHIND") return "behind";
  return p.state === "CLEAN" || p.state === "UNSTABLE" || p.state === "HAS_HOOKS" ? "stuck" : null;
}

const TEXT: Record<Reason, [de: string, en: string]> = {
  "conflict": ["Merge-Konflikt", "Merge conflict"],
  "ci-failed": ["CI rot", "CI failed"],
  "ci-missing": ["CI nie gestartet", "CI never started"],
  "ci-long": ["CI läuft seit über einer Stunde", "CI running for over an hour"],
  "no-auto": ["Auto-Merge nicht gesetzt", "Auto-merge is off"],
  "behind": ["Branch veraltet, Auto-Merge wartet auf ein Update", "Branch is behind, auto-merge waits for an update"],
  "stuck": ["Grün und trotzdem offen, Auto-Merge aus- und wieder einschalten", "Green but still open, switch auto-merge off and on again"],
};
export type Hanging = { repo: string; number: number; title: string; url: string; reason: Reason; failed?: string[]; repair?: "now" | "done" | "failed"; agent?: "started" | "failed" | "limit" | "none" };
const AGENT: Record<NonNullable<Hanging["agent"]>, [de: string, en: string]> = {
  started: ["ein Agent wurde dafür gestartet", "an agent was started for it"],
  failed: ["ein Agent ließ sich nicht starten", "an agent could not be started"],
  limit: ["mehrere Agents haben es nicht behoben", "several agents did not fix it"],
  none: ["kein Agent möglich, das Projekt liegt nicht auf diesem Rechner", "no agent possible, the project is not on this machine"],
};
const REPAIR: Record<NonNullable<Hanging["repair"]>, [de: string, en: string]> = {
  now: ["wird gerade repariert", "being repaired"],
  done: ["automatische Reparatur hat nicht geholfen", "automatic repair did not help"],
  failed: ["automatische Reparatur gescheitert", "automatic repair failed"],
};
export const reasonText = (h: Hanging, l: Lang) => TEXT[h.reason][l === "en" ? 1 : 0] + (h.reason === "ci-failed" && h.failed?.length ? " (" + h.failed.slice(0, 3).join(", ") + (h.failed.length > 3 ? ", …" : "") + ")" : "") + (h.repair ? ", " + REPAIR[h.repair][l === "en" ? 1 : 0] : "") + (h.agent ? ", " + AGENT[h.agent][l === "en" ? 1 : 0] : "");

// ---------- GitHub ----------
const QUERY = `query($q: String!, $after: String) { search(query: $q, type: ISSUE, first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { ... on PullRequest {
  number title url isDraft isCrossRepository headRefName baseRefName mergeable mergeStateStatus reviewDecision autoMergeRequest { mergeMethod } labels(first: 30) { nodes { name } }
  repository { nameWithOwner autoMergeAllowed }
  commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 100) { nodes { ... on CheckRun { name conclusion checkSuite { workflowRun { databaseId } } } ... on StatusContext { context state } } } } } } } } } } }`;
// Eigene PRs in eigenen Repos: PRs bei anderen warten auf deren Betreuer, PRs von anderen entscheidet der Nutzer
const SEARCH = "is:pr is:open archived:false author:@me user:@me";
const BAD = /^(FAILURE|ERROR|TIMED_OUT|CANCELLED|STARTUP_FAILURE|ACTION_REQUIRED)$/;
// Von Hand abgebrochene oder auf Freigabe wartende Läufe startet er nicht neu
const RERUN = /^(FAILURE|TIMED_OUT|STARTUP_FAILURE)$/;

export function parsePr(n: any): PrInfo | null {
  if (typeof n?.number !== "number" || !n.repository?.nameWithOwner) return null;
  const roll = n.commits?.nodes?.[0]?.commit?.statusCheckRollup, s = String(roll?.state || "");
  return {
    repo: String(n.repository.nameWithOwner), number: n.number, title: String(n.title || ""), url: String(n.url || ""), draft: !!n.isDraft,
    labels: (n.labels?.nodes || []).map((l: any) => String(l?.name || "")),
    mergeable: n.mergeable === "MERGEABLE" ? "yes" : n.mergeable === "CONFLICTING" ? "conflict" : "unknown",
    state: String(n.mergeStateStatus || ""), review: String(n.reviewDecision || ""),
    ci: !roll ? "none" : s === "SUCCESS" ? "ok" : s === "FAILURE" || s === "ERROR" ? "fail" : "run",
    failed: (roll?.contexts?.nodes || []).filter((c: any) => BAD.test(String(c?.conclusion || c?.state || ""))).map((c: any) => String(c.name || c.context || "check")),
    auto: !!n.autoMergeRequest, autoAllowed: !!n.repository.autoMergeAllowed,
    sha: String(n.commits?.nodes?.[0]?.commit?.oid || ""), method: String(n.autoMergeRequest?.mergeMethod || ""),
    head: String(n.headRefName || ""), base: String(n.baseRefName || ""), fork: !!n.isCrossRepository,
    runs: [...new Set<number>((roll?.contexts?.nodes || []).filter((c: any) => RERUN.test(String(c?.conclusion || ""))).map((c: any) => c.checkSuite?.workflowRun?.databaseId).filter((x: unknown) => typeof x === "number"))],
  };
}
export async function openPrs(exec: Exec, sleep: (ms: number) => Promise<unknown> = Bun.sleep): Promise<PrInfo[]> {
  const load = async () => {
    const out: PrInfo[] = [];
    for (let after = "", i = 0; i < 6; i++) {
      const r = await exec(["gh", "api", "graphql", "-f", "query=" + QUERY, "-f", "q=" + SEARCH, ...(after ? ["-f", "after=" + after] : [])], { timeoutMs: 30_000, env: { GH_PROMPT_DISABLED: "1" } });
      if (r.code !== 0) throw new Error(r.code === 127 ? "gh fehlt" : (r.err.trim().split("\n").filter(Boolean).pop() || "gh: exit " + r.code).slice(0, 200));
      const s = JSON.parse(r.out)?.data?.search;
      if (!s) throw new Error("GitHub hat keine Daten geliefert");
      out.push(...(s.nodes || []).map(parsePr).filter((x: PrInfo | null): x is PrInfo => !!x));
      if (!s.pageInfo?.hasNextPage || !s.pageInfo.endCursor) break;
      after = s.pageInfo.endCursor;
    }
    return out;
  };
  // Konflikte rechnet GitHub erst auf Nachfrage aus: einmal kurz warten und neu fragen
  const l = await load();
  if (!l.some(p => p.mergeable === "unknown")) return l;
  await sleep(8000);
  return load();
}

// ---------- Reparatur ----------
const METHOD: Record<string, string> = { SQUASH: "--squash", MERGE: "--merge", REBASE: "--rebase" };
export const canRepair = (p: PrInfo, r: Reason) => !!p.sha && (r === "ci-failed" ? p.runs.length > 0 : r === "behind" || (r === "stuck" && !!METHOD[p.method]));
// Wirft, wenn GitHub ablehnt. Der erwartete Commit geht mit: kam inzwischen ein Push, passiert nichts
export async function repairPr(exec: Exec, p: PrInfo, r: Reason, sleep: (ms: number) => Promise<unknown> = Bun.sleep): Promise<void> {
  const gh = async (...a: string[]) => {
    const x = await exec(["gh", ...a], { timeoutMs: 30_000, env: { GH_PROMPT_DISABLED: "1" } });
    if (x.code !== 0) throw new Error((x.err.trim().split("\n").filter(Boolean).pop() || "gh: exit " + x.code).slice(0, 200));
  };
  if (r === "ci-failed") { for (const id of p.runs) await gh("api", "-X", "POST", "repos/" + p.repo + "/actions/runs/" + id + "/rerun-failed-jobs"); return; }
  if (r === "behind") return gh("api", "-X", "PUT", "repos/" + p.repo + "/pulls/" + p.number + "/update-branch", "-f", "expected_head_sha=" + p.sha);
  if (r !== "stuck") return;
  const merge = ["pr", "merge", String(p.number), "-R", p.repo];
  await gh(...merge, "--disable-auto");
  // Ab hier ist Auto-Merge aus: das Einschalten darf nicht an einem kurzen Aussetzer scheitern
  for (let i = 0; ; i++) {
    try { return await gh(...merge, "--auto", METHOD[p.method], "--match-head-commit", p.sha); }
    catch (e) { if (i >= 2) throw e; await sleep(3000); }
  }
}

// ---------- Darstellung ----------
export const watchTitle = (n: number, l: Lang) => l === "en" ? (n === 1 ? "Pull request is stuck" : n + " pull requests are stuck") : n === 1 ? "Pull Request hängt" : n + " Pull Requests hängen";
export function watchText(list: Hanging[], l: Lang, md: boolean): string {
  const b = (s: string) => (md ? "**" + s.replace(/\*/g, "") + "**" : s);
  return [b(watchTitle(list.length, l)), ...list.flatMap(h => ["", b(h.repo + " #" + h.number) + ": " + h.title, reasonText(h, l), h.url])].join("\n");
}
export function watchPush(list: Hanging[], l: Lang, max = 700): { title: string; body: string } {
  const lines: string[] = [];
  for (const [i, h] of list.entries()) {
    const line = h.repo.split("/")[1] + " #" + h.number + ": " + reasonText(h, l);
    if (lines.join("\n").length + line.length > max) { lines.push("+ " + (list.length - i) + (l === "en" ? " more" : " weitere")); break; }
    lines.push(line);
  }
  return { title: watchTitle(list.length, l), body: lines.join("\n") };
}

// ---------- Ablauf ----------
// seen je PR: Grund, seit wann, schon gemeldet. Verschwindet der Grund, fällt der Eintrag weg; kommt er wieder, zählt er neu
type Seen = { reason: Reason; since: number; told?: boolean };
// fixed je PR: Reparaturen am Commit sha, je Grund Zahl der Fehlversuche und ob es geklappt hat. Bleibt, solange der PR offen ist
type Fixed = { sha: string; tries: Partial<Record<Reason, { ok: boolean; errors: number }>> };
const MAX_ERRORS = 3;
// agents je PR: letzter Commit, für den ein Agent dran war, und wie viele es schon waren. Jeder Push eines Agents ist ein neuer
// Commit, ohne Obergrenze ginge das bei einer unlösbaren CI ewig weiter. Bleibt, solange der PR offen ist
type Agents = { sha: string; count: number; ok: boolean };
export const MAX_AGENTS = 3;
export type PrWatchState = { seen: Record<string, Seen>; fixed?: Record<string, Fixed>; agents?: Record<string, Agents>; at?: number; hanging?: Hanging[]; checked?: number; error?: string; sent?: Sent[] };
export type PrWatchDeps = {
  settings: () => PrWatchSettings; state: PrWatchState; save: (s: PrWatchState) => void;
  load: () => Promise<PrInfo[]>; send: Record<Channel, (l: Hanging[]) => Promise<void>>;
  repair: (p: PrInfo, r: Reason) => Promise<void>;
  // Agent zum Beheben: "wait" gerade nicht (es arbeitet schon einer daran, zu viele), "none" nicht möglich, sonst startet ihn der Aufruf
  agent: (p: PrInfo, r: Reason) => Promise<"wait" | "none" | (() => Promise<void>)>;
  ready: () => boolean;   // GitHub-Verbindung da, kein Update im Gang
  quiet: () => boolean;   // Ruhezeit: prüfen ja, melden erst danach
  now?: () => number;
};
export class PrWatcher {
  state: PrWatchState;
  running = false;
  private tried = 0;
  constructor(private d: PrWatchDeps) { this.state = { ...d.state, seen: d.state.seen || {} }; }
  private now() { return (this.d.now || Date.now)(); }
  private set(s: PrWatchState) { this.state = s; this.d.save(s); }

  async tick(): Promise<void> {
    if (!this.d.settings().on || this.running || !this.d.ready() || this.now() - this.tried < EVERY) return;
    await this.check(true);
  }
  // notify aus ("Jetzt prüfen"): nur den Stand holen, repariert und gemeldet wird weiter nach Plan
  async check(notify: boolean): Promise<void> {
    if (this.running) throw new PrWatchError(409, "Prüfung läuft schon");
    this.running = true;
    try {
      if (notify) this.tried = this.now();
      const all = await this.d.load(), now = this.now(), s = this.d.settings(), skip = new Set(s.skip.map(x => x.toLowerCase()));
      const prs = all.filter(p => !skip.has(p.repo.toLowerCase())), seen: Record<string, Seen> = {}, hanging: Hanging[] = [], due: string[] = [], fixed: Record<string, Fixed> = {};
      const agents = Object.fromEntries(Object.entries(this.state.agents || {}).filter(([k]) => prs.some(p => p.repo + "#" + p.number === k)));
      for (const p of prs) {
        const key = p.repo + "#" + p.number, old = this.state.seen[key], j = judge(p), was = this.state.fixed?.[key];
        const fix: Fixed | null = was?.sha === p.sha ? { sha: was.sha, tries: { ...was.tries } } : null;
        if (fix) fixed[key] = fix;
        const reason = j === "unknown" ? old?.reason : j;
        if (!reason) continue;
        const e = seen[key] = old?.reason === reason ? { ...old } : { reason, since: now };
        const ripe = now - e.since >= WAIT[reason];
        let t = fix?.tries[reason], repair: Hanging["repair"] = t?.ok ? "done" : t && t.errors >= MAX_ERRORS ? "failed" : undefined;
        // Nach 10 Minuten selbst versuchen, auch in der Ruhezeit. Danach zählt die Frist bis zur Meldung neu
        if (notify && s.on && s.repair && !repair && j !== "unknown" && now - e.since >= REPAIR_AFTER && canRepair(p, reason)) {
          try { await this.d.repair(p, reason); t = { ok: true, errors: 0 }; e.since = now; delete e.told; repair = "now"; }
          catch (x: any) { console.error("PR-Wächter, Reparatur " + key + ":", x?.message || x); t = { ok: false, errors: (t?.errors || 0) + 1 }; if (t.errors >= MAX_ERRORS) repair = "failed"; }
          (fixed[key] ||= { sha: p.sha, tries: {} }).tries[reason] = t;
        }
        // Laufende CI ist erst nach einer Stunde ein Grund, vorher gehört sie nicht in die Liste
        if (reason === "ci-long" && !ripe) continue;
        // Ein Agent erst, wenn der Grund lange genug besteht und der Neustart der CI nichts gebracht hat
        let ag: Hanging["agent"] = agents[key]?.sha === p.sha ? (agents[key].ok ? "started" : "failed") : undefined;
        if (s.agent && !ag && j !== "unknown" && ripe && repair !== "now" && (reason === "conflict" || (reason === "ci-failed" && p.runs.length > 0 && (!s.repair || !!repair)))) {
          if ((agents[key]?.count || 0) >= MAX_AGENTS) ag = "limit";
          else if (notify && s.on) {
            const go = await this.d.agent(p, reason).catch(x => { console.error("PR-Wächter, Agent " + key + ":", x?.message || x); return "wait" as const; });
            if (go === "none") ag = "none";
            else if (go !== "wait") {
              // Erst merken, dann starten: auch nach einem Absturz gibt es nie zwei Agents zum selben Commit
              agents[key] = { sha: p.sha, count: (agents[key]?.count || 0) + 1, ok: true };
              this.set({ ...this.state, agents: { ...this.state.agents, [key]: agents[key] } });
              ag = "started";
              delete e.told; // Hing der PR schon gemeldet und wartend: der Start ist eine neue Nachricht wert
              try { await go(); } catch (x: any) { console.error("PR-Wächter, Agent " + key + ":", x?.message || x); agents[key] = { ...agents[key], ok: false }; ag = "failed"; }
            }
          }
        }
        hanging.push({ repo: p.repo, number: p.number, title: p.title, url: p.url, reason, ...(reason === "ci-failed" && p.failed.length ? { failed: p.failed.slice(0, 10) } : {}), ...(repair ? { repair } : {}), ...(ag ? { agent: ag } : {}) });
        if (ripe && repair !== "now" && !e.told) due.push(key);
      }
      let sent = this.state.sent;
      if (notify && s.on && due.length && !this.d.quiet()) {
        const list = hanging.filter(h => due.includes(h.repo + "#" + h.number));
        sent = await Promise.all(s.channels.map(async (channel): Promise<Sent> => {
          try { await this.d.send[channel](list); return { channel }; }
          catch (e: any) { return { channel, error: String(e?.message || e).slice(0, 200) }; }
        }));
        // Kam die Meldung nirgends an, beim nächsten Mal noch einmal versuchen
        if (sent.some(x => !x.error)) for (const k of due) seen[k].told = true;
      }
      this.set({ seen, ...(Object.keys(fixed).length ? { fixed } : {}), ...(Object.keys(agents).length ? { agents } : {}), at: now, hanging, checked: prs.length, ...(sent ? { sent } : {}) });
    } catch (e: any) {
      // Letzter Stand bleibt stehen, sonst käme nach einer Störung alles noch einmal
      this.set({ ...this.state, error: String(e?.message || e).slice(0, 200) });
    } finally { this.running = false; }
  }
}
