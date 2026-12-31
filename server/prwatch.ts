// PR-Wächter für alle eigenen GitHub-Projekte: findet offene Pull Requests, bei denen nichts mehr von selbst passiert (Konflikt,
// rote, fehlende oder endlose CI, Auto-Merge aus, Branch veraltet, alles grün und trotzdem offen) und meldet jeden Grund einmal
// per Push, Telegram, WhatsApp oder E-Mail. Standardmäßig aus. Was sich ohne Eingriff in den Code beheben lässt, repariert er vorher selbst
// (repairPr: rote CI neu starten, Branch aktualisieren, hängendes Auto-Merge neu setzen), je Commit und Grund einmal.
// Auf Wunsch (agent) startet er für Konflikte und CI, die danach noch rot ist, einen Agent (prfix.ts), je Commit einen.
// Dasselbe für rote CI auf dem Hauptbranch eigener Repos (main): je Workflow einmal neu starten, dann ein Agent mit eigenem PR.
// Nie: Auto-Merge einschalten, wo es aus war, Entwürfe und PRs mit dem Label "warten" anfassen.
// Eine Suchanfrage liefert alle Repos des Kontos auf einmal, auch solche ohne Ordner auf diesem Rechner.
// Was er tut, steht im Verlauf (log, die letzten 100 Ereignisse), zu sehen auf der Seite PR-Wächter der App.
// Reines Modul: GitHub, Versand und Uhr kommen von außen (main.ts).
import type { Lang } from "./i18n.ts";
import type { Exec } from "./git.ts";
import { cleanChannels, cleanEmail, mergeChannels, mergeEmail, cleanTgChat, mergeTgChat, cleanWaChat, mergeWaChat, DayReportError, type Channel, type Sent } from "./dayreport.ts";

// ---------- Einstellungen (pr-watch.json) ----------
// skip: Repos (owner/name), die er auslässt; Vorgabe: keine. repair: selbst reparieren (fehlt = an).
// agent: Agents starten (fehlt = aus, das kostet Kontingent). main: auch die CI der Hauptbranches prüfen (fehlt = an)
export type PrWatchSettings = { on: boolean; repair: boolean; agent: boolean; main: boolean; channels: Channel[]; email: string; tgChat: string; waChat: string; skip: string[] };
export class PrWatchError extends Error { constructor(public status: number, msg: string) { super(msg); } }
export const MAX_SKIP = 50;
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const uniq = (l: string[]) => l.filter((x, i) => l.findIndex(y => y.toLowerCase() === x.toLowerCase()) === i);

export function cleanPrWatch(raw: any): PrWatchSettings {
  return {
    on: raw?.on === true, repair: raw?.repair !== false, agent: raw?.agent === true, main: raw?.main !== false, channels: cleanChannels(raw?.channels), email: cleanEmail(raw?.email), tgChat: cleanTgChat(raw?.tgChat), waChat: cleanWaChat(raw?.waChat),
    skip: Array.isArray(raw?.skip) ? uniq(raw.skip.filter((x: unknown) => typeof x === "string" && REPO.test(x))).slice(0, MAX_SKIP) : [],
  };
}
// Anfrage der App: nur genannte Felder ändern, Ungültiges ablehnen
export function mergePrWatch(prev: PrWatchSettings, b: any): PrWatchSettings {
  const next = { ...prev };
  if (typeof b?.on === "boolean") next.on = b.on;
  if (typeof b?.repair === "boolean") next.repair = b.repair;
  if (typeof b?.agent === "boolean") next.agent = b.agent;
  if (typeof b?.main === "boolean") next.main = b.main;
  try {
    if (b?.channels !== undefined) next.channels = mergeChannels(b.channels);
    if (b?.email !== undefined) next.email = mergeEmail(b.email);
    if (b?.tgChat !== undefined) next.tgChat = mergeTgChat(b.tgChat);
    if (b?.waChat !== undefined) next.waChat = mergeWaChat(b.waChat);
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
  // Workflow auf dem Hauptbranch statt PR: number ist seine Nummer, title sein Name, head und base der Branch.
  // stale: der rote Lauf gehört zu einem älteren Commit. Ein Neustart ließe alten Code laufen, womöglich ein altes Deployment
  main?: boolean; stale?: boolean;
};
export const keyOf = (p: { repo: string; number: number; main?: unknown }) => p.repo + (p.main ? "@" : "#") + p.number;
export type Reason = "conflict" | "ci-failed" | "ci-missing" | "ci-long" | "no-auto" | "behind" | "stuck";
// So lange muss ein Grund bestehen: Agents setzen Auto-Merge kurz nach dem Anlegen und bessern rote CI oft selbst nach
const MIN = 60_000;
export const WAIT: Record<Reason, number> = { "conflict": 9 * MIN, "ci-failed": 19 * MIN, "ci-missing": 9 * MIN, "ci-long": 60 * MIN, "no-auto": 9 * MIN, "behind": 9 * MIN, "stuck": 9 * MIN };
export const EVERY = 10 * MIN, REPAIR_AFTER = 9 * MIN;

// null: in Ordnung. "unknown": GitHub rechnet noch, der bisherige Stand gilt weiter
export function judge(p: PrInfo): Reason | "unknown" | null {
  if (p.main) return p.ci === "fail" ? "ci-failed" : null;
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
// main: Name des Hauptbranches, wenn es kein PR ist
export type Hanging = { main?: string; repo: string; number: number; title: string; url: string; reason: Reason; failed?: string[]; repair?: "now" | "done" | "failed"; agent?: "started" | "failed" | "limit" | "none" };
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

// ---------- Hauptbranches ----------
const REPOS = `query($after: String) { viewer { repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, isArchived: false) { pageInfo { hasNextPage endCursor } nodes { nameWithOwner defaultBranchRef { name target { oid } } } } } }`;
// Ältere rote Läufe bleiben liegen: sonst starteten beim ersten Einschalten Agents für längst vergessene Projekte
export const MAIN_DAYS = 7;
export type Run = { id: number; wf: number; name: string; path: string; event: string; status: string; conclusion: string | null; sha: string; url: string };
const RUNS_JQ = "[.workflow_runs[] | {id, wf: .workflow_id, name, path, event, status, conclusion, sha: .head_sha, url: .html_url}]";

// Je Workflow zählt der neueste Lauf (runs: neueste zuerst). Abgebrochene sagen nichts aus. Läufe von Pull Requests gehören
// nicht zum Hauptbranch, auch wenn der Branch eines Forks genauso heißt; Dependabot meldet seine Fehler selbst
export function mainItems(repo: string, branch: string, head: string, runs: Run[]): PrInfo[] {
  const seen = new Map<number, Run>();
  for (const r of runs) if (!seen.has(r.wf) && r.conclusion !== "cancelled" && !r.event.startsWith("pull_request") && !r.path.startsWith("dynamic/dependabot")) seen.set(r.wf, r);
  return [...seen.values()].map(r => {
    const ci = r.status !== "completed" ? "run" : RERUN.test(String(r.conclusion).toUpperCase()) ? "fail" : "ok";
    return { repo, number: r.wf, title: r.name, url: r.url, draft: false, labels: [], mergeable: "yes", state: "", review: "", ci, failed: [], auto: false, autoAllowed: false,
      sha: r.sha, runs: ci === "fail" ? [r.id] : [], method: "", head: branch, base: branch, fork: false, main: true, stale: r.sha !== head };
  });
}
// bad: Repos, die gerade nicht zu prüfen waren (null: alle). Für sie gilt der bisherige Stand weiter
export type Mains = { list: PrInfo[]; bad: string[] | null; error?: string };
export async function mainRuns(exec: Exec, skip: Set<string>, now = Date.now()): Promise<Mains> {
  const api = async (...a: string[]) => {
    const r = await exec(["gh", "api", ...a], { timeoutMs: 30_000, env: { GH_PROMPT_DISABLED: "1" } });
    if (r.code !== 0) throw new Error((r.err.trim().split("\n").filter(Boolean).pop() || "gh: exit " + r.code).slice(0, 200));
    return JSON.parse(r.out);
  };
  const repos: { name: string; branch: string; head: string }[] = [], list: PrInfo[] = [], bad: string[] = [];
  let error = "";
  try {
    for (let after = "", i = 0; i < 5; i++) {
      const s = (await api("graphql", "-f", "query=" + REPOS, ...(after ? ["-f", "after=" + after] : [])))?.data?.viewer?.repositories;
      if (!s) throw new Error("GitHub hat keine Daten geliefert");
      for (const n of s.nodes || []) if (n?.defaultBranchRef?.target?.oid && !skip.has(String(n.nameWithOwner).toLowerCase())) repos.push({ name: n.nameWithOwner, branch: n.defaultBranchRef.name, head: n.defaultBranchRef.target.oid });
      if (!s.pageInfo?.hasNextPage || !s.pageInfo.endCursor) break;
      after = s.pageInfo.endCursor;
    }
  } catch (e: any) { return { list: [], bad: null, error: String(e?.message || e) }; }
  const since = new Date(now - MAIN_DAYS * 86400_000).toISOString().slice(0, 10), queue = [...repos];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let r; (r = queue.shift());) {
      try {
        const runs: Run[] = await api("-X", "GET", "repos/" + r.name + "/actions/runs", "-f", "branch=" + r.branch, "-f", "created=>=" + since, "-f", "per_page=100", "--jq", RUNS_JQ);
        let l = mainItems(r.name, r.branch, r.head, runs);
        // Gelöschte und abgeschaltete Workflows laufen nie wieder: ihr letzter Lauf bliebe für immer rot
        if (l.some(p => p.ci === "fail")) {
          const active = new Set<number>(await api("repos/" + r.name + "/actions/workflows?per_page=100", "--jq", '[.workflows[] | select(.state == "active") | .id]'));
          l = l.filter(p => active.has(p.number));
        }
        list.push(...l);
      } catch (e: any) { bad.push(r.name); error = r.name + ": " + String(e?.message || e); }
    }
  }));
  return { list, bad, ...(error ? { error } : {}) };
}

// ---------- Reparatur ----------
const METHOD: Record<string, string> = { SQUASH: "--squash", MERGE: "--merge", REBASE: "--rebase" };
export const canRepair = (p: PrInfo, r: Reason) => !!p.sha && !p.stale && (r === "ci-failed" ? p.runs.length > 0 : r === "behind" || (r === "stuck" && !!METHOD[p.method]));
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
const prTitle = (n: number, l: Lang) => l === "en" ? (n === 1 ? "Pull request is stuck" : n + " pull requests are stuck") : n === 1 ? "Pull Request hängt" : n + " Pull Requests hängen";
export function watchTitle(list: Hanging[], l: Lang): string {
  const n = list.length, m = list.filter(h => h.main).length;
  if (!m) return prTitle(n, l);
  if (m < n) return l === "en" ? n + " problems on GitHub" : n + " Probleme auf GitHub";
  return l === "en" ? "CI failed on the default branch" : "CI auf dem Hauptbranch rot";
}
const where = (h: Hanging, repo = h.repo) => repo + (h.main ? " (" + h.main + ")" : " #" + h.number);
export function watchText(list: Hanging[], l: Lang, md: boolean): string {
  const b = (s: string) => (md ? "**" + s.replace(/\*/g, "") + "**" : s);
  return [b(watchTitle(list, l)), ...list.flatMap(h => ["", b(where(h)) + ": " + h.title, reasonText(h, l), h.url])].join("\n");
}
export function watchPush(list: Hanging[], l: Lang, max = 700): { title: string; body: string } {
  const lines: string[] = [];
  for (const [i, h] of list.entries()) {
    const line = where(h, h.repo.split("/")[1]) + ": " + (h.main ? h.title + ", " : "") + reasonText(h, l);
    if (lines.join("\n").length + line.length > max) { lines.push("+ " + (list.length - i) + (l === "en" ? " more" : " weitere")); break; }
    lines.push(line);
  }
  return { title: watchTitle(list, l), body: lines.join("\n") };
}

// ---------- Verlauf ----------
// found: hängt seit, repair/agent: versucht, sent: gemeldet, green/solved/closed: vorbei, error: Prüfung gescheitert
export type EventKind = "found" | "repair" | "repair-failed" | "agent" | "agent-failed" | "agent-none" | "agent-limit" | "sent" | "send-failed" | "green" | "solved" | "closed" | "error" | "main-error";
type Case = { repo: string; number: number; title: string; url: string; main?: string; reason: Reason };
// n: so oft hintereinander (Störungen), at ist dann das letzte Mal. pane und dir gehören zum gestarteten Agent
export type WatchEvent = Partial<Case> & { at: number; kind: EventKind; channels?: Channel[]; error?: string; pane?: string; dir?: string; n?: number };
export const MAX_LOG = 100;
const DID: Partial<Record<Reason, [de: string, en: string]>> = {
  "ci-failed": ["CI neu gestartet", "CI restarted"], "behind": ["Branch aktualisiert", "Branch updated"], "stuck": ["Auto-Merge neu gesetzt", "Auto-merge set again"],
};
const EVENT: Record<EventKind, [de: string, en: string]> = {
  "found": ["Hängt", "Stuck"], "repair": ["Repariert", "Repaired"], "repair-failed": ["Reparatur gescheitert", "Repair failed"],
  "agent": ["Agent gestartet", "Agent started"], "agent-failed": ["Agent ließ sich nicht starten", "Agent could not be started"],
  "agent-none": ["Kein Agent möglich, das Projekt liegt nicht auf diesem Rechner", "No agent possible, the project is not on this machine"],
  "agent-limit": ["Kein weiterer Agent, mehrere haben es nicht behoben", "No further agent, several did not fix it"],
  "sent": ["Gemeldet", "Reported"], "send-failed": ["Meldung nicht verschickt", "Message not sent"],
  "green": ["Wieder grün", "Green again"], "solved": ["Hängt nicht mehr", "No longer stuck"], "closed": ["Gemergt oder geschlossen", "Merged or closed"],
  "error": ["Prüfung gescheitert", "Check failed"], "main-error": ["Hauptbranches nicht vollständig geprüft", "Default branches not fully checked"],
};
const CHANNEL: Record<Channel, [de: string, en: string]> = { push: ["Push", "Push"], telegram: ["Telegram", "Telegram"], whatsapp: ["WhatsApp", "WhatsApp"], email: ["E-Mail", "Email"] };
export function eventText(e: WatchEvent, l: Lang): string {
  const i = l === "en" ? 1 : 0, ch = e.channels?.length ? e.channels.map(c => CHANNEL[c][i]).join(", ") : "";
  if (e.kind === "found" && e.reason) return EVENT.found[i] + ": " + TEXT[e.reason][i];
  if (e.kind === "repair" && e.reason) return (DID[e.reason] || EVENT.repair)[i];
  return EVENT[e.kind][i] + (ch ? (e.kind === "sent" ? (i ? " by " : " per ") : ": ") + ch : "");
}
// Neueste zuerst. Dieselbe Störung alle 10 Minuten zählt hoch, sonst verdrängte sie alles andere
const REPEAT = /^(error|main-error|repair-failed|agent-failed|send-failed)$/;
const same = (a: WatchEvent, b: WatchEvent) => a.kind === b.kind && a.repo === b.repo && a.number === b.number && a.error === b.error && a.channels?.join() === b.channels?.join();
export function addEvent(log: WatchEvent[], e: WatchEvent): WatchEvent[] {
  const i = REPEAT.test(e.kind) ? log.slice(0, 10).findIndex(x => same(x, e)) : -1;
  return i < 0 ? [e, ...log].slice(0, MAX_LOG) : [{ ...e, n: (log[i].n || 1) + 1 }, ...log.slice(0, i), ...log.slice(i + 1)];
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
export type PrWatchState = { seen: Record<string, Seen>; fixed?: Record<string, Fixed>; agents?: Record<string, Agents>; at?: number; hanging?: Hanging[]; checked?: number; error?: string; mainError?: string; sent?: Sent[];
  // cases: Fälle, deren Anfang im Verlauf steht und deren Ende noch fehlt
  log?: WatchEvent[]; cases?: Record<string, Case> };
export type PrWatchDeps = {
  settings: () => PrWatchSettings; state: PrWatchState; save: (s: PrWatchState) => void;
  load: () => Promise<PrInfo[]>; mains: (skip: Set<string>) => Promise<Mains>; send: Record<Channel, (l: Hanging[]) => Promise<void>>;
  repair: (p: PrInfo, r: Reason) => Promise<void>;
  // Agent zum Beheben: "wait" gerade nicht (es arbeitet schon einer daran, zu viele), "none" nicht möglich, sonst startet ihn der Aufruf
  agent: (p: PrInfo, r: Reason) => Promise<"wait" | "none" | (() => Promise<{ pane: string; dir: string } | void>)>;
  ready: () => boolean;   // GitHub-Verbindung da, kein Update im Gang
  quiet: () => boolean;   // Ruhezeit: prüfen ja, melden erst danach
  now?: () => number;
  changed?: () => void;   // Prüfung begonnen oder fertig: die offenen Apps laden neu
};
const isCi = (r: Reason) => r === "ci-failed" || r === "ci-long";
const err = (e: any) => String(e?.message || e).slice(0, 200);
export class PrWatcher {
  state: PrWatchState;
  running = false;
  private tried = 0;
  constructor(private d: PrWatchDeps) { this.state = { ...d.state, seen: d.state.seen || {} }; }
  private now() { return (this.d.now || Date.now)(); }
  private set(s: PrWatchState) { this.state = s; this.d.save(s); }
  // Sofort speichern: ein gestarteter Agent steht auch nach einem Absturz im Verlauf
  private note(kind: EventKind, c: Case | null, more: Partial<WatchEvent> = {}) {
    this.set({ ...this.state, log: addEvent(this.state.log || [], { at: this.now(), kind, ...(c || {}), ...more }) });
  }
  // Nächste Prüfung nach Plan, null: aus oder gleich
  get next(): number | null { return this.d.settings().on && this.tried ? this.tried + EVERY : null; }

  async tick(): Promise<void> {
    if (!this.d.settings().on || this.running || !this.d.ready() || this.now() - this.tried < EVERY) return;
    await this.check(true);
  }
  // notify aus ("Jetzt prüfen"): nur den Stand holen, repariert und gemeldet wird weiter nach Plan
  async check(notify: boolean): Promise<void> {
    if (this.running) throw new PrWatchError(409, "Prüfung läuft schon");
    this.running = true;
    this.d.changed?.();
    try {
      if (notify) this.tried = this.now();
      const skipped = () => new Set(this.d.settings().skip.map(x => x.toLowerCase()));
      const all = await this.d.load(), mains: Mains = this.d.settings().main ? await this.d.mains(skipped()) : { list: [], bad: [] };
      const now = this.now(), s = this.d.settings(), skip = skipped();
      const prs = all.filter(p => !skip.has(p.repo.toLowerCase())), items = [...prs, ...(s.main ? mains.list.filter(p => !skip.has(p.repo.toLowerCase())) : [])];
      const seen: Record<string, Seen> = {}, hanging: Hanging[] = [], due: string[] = [], fixed: Record<string, Fixed> = {};
      const cases: Record<string, Case> = { ...this.state.cases };
      // Hauptbranch gerade nicht zu prüfen: der bisherige Stand bleibt, sonst käme danach alles noch einmal
      const keep = (k: string) => { const i = k.indexOf("@"), repo = k.slice(0, i); return i > 0 && s.main && !skip.has(repo.toLowerCase()) && (mains.bad === null || mains.bad.includes(repo)); };
      for (const [k, x] of Object.entries(this.state.seen)) if (keep(k)) seen[k] = x;
      for (const [k, x] of Object.entries(this.state.fixed || {})) if (keep(k)) fixed[k] = x;
      hanging.push(...(this.state.hanging || []).filter(h => keep(keyOf(h))));
      // Auf dem Hauptbranch zählen die Agents, bis der Workflow wieder grün ist
      const agents = Object.fromEntries(Object.entries(this.state.agents || {}).filter(([k]) => keep(k) || items.some(p => keyOf(p) === k && !(p.main && p.ci === "ok"))));
      for (const p of items) {
        const key = keyOf(p), old = this.state.seen[key], j = judge(p), was = this.state.fixed?.[key];
        const fix: Fixed | null = was?.sha === p.sha ? { sha: was.sha, tries: { ...was.tries } } : null;
        if (fix) fixed[key] = fix;
        const reason = j === "unknown" ? old?.reason : j;
        if (!reason) continue;
        const e = seen[key] = old?.reason === reason ? { ...old } : { reason, since: now };
        const c: Case = { repo: p.repo, number: p.number, title: p.title, url: p.url, ...(p.main ? { main: p.base } : {}), reason };
        const begin = () => { if (cases[key]?.reason !== reason) this.note("found", c); cases[key] = c; };
        const ripe = now - e.since >= WAIT[reason];
        // Der alte Grund ist vorbei, ein anderer hält den PR noch auf
        const prev = cases[key];
        if (prev && prev.reason !== reason && j !== "unknown") {
          const ended = isCi(prev.reason) ? p.ci === "ok" && "green" : prev.reason === "conflict" && p.mergeable === "yes" && "solved";
          if (ended) { this.note(ended, prev); delete cases[key]; }
        }
        let t = fix?.tries[reason], repair: Hanging["repair"] = t?.ok ? "done" : t && t.errors >= MAX_ERRORS ? "failed" : undefined;
        // Nach 10 Minuten selbst versuchen, auch in der Ruhezeit. Danach zählt die Frist bis zur Meldung neu
        if (notify && s.on && s.repair && !repair && j !== "unknown" && now - e.since >= REPAIR_AFTER && canRepair(p, reason)) {
          try { await this.d.repair(p, reason); begin(); this.note("repair", c); t = { ok: true, errors: 0 }; e.since = now; delete e.told; repair = "now"; }
          catch (x: any) { console.error("PR-Wächter, Reparatur " + key + ":", x?.message || x); begin(); this.note("repair-failed", c, { error: err(x) }); t = { ok: false, errors: (t?.errors || 0) + 1 }; if (t.errors >= MAX_ERRORS) repair = "failed"; }
          (fixed[key] ||= { sha: p.sha, tries: {} }).tries[reason] = t;
        }
        // Laufende CI ist erst nach einer Stunde ein Grund, vorher gehört sie nicht in die Liste
        if (reason === "ci-long" && !ripe) continue;
        // Der Rest ist oft nur ein Übergang: Agents setzen Auto-Merge gleich nach dem Anlegen, ein grüner PR wird sofort gemergt
        if (ripe || reason === "conflict" || reason === "ci-failed") begin();
        // Ein Agent erst, wenn der Grund lange genug besteht und der Neustart der CI nichts gebracht hat
        let ag: Hanging["agent"] = agents[key]?.sha === p.sha ? (agents[key].ok ? "started" : "failed") : undefined;
        if (s.agent && !ag && j !== "unknown" && ripe && repair !== "now" && (reason === "conflict" || (reason === "ci-failed" && p.runs.length > 0 && (!s.repair || !!repair || !canRepair(p, reason))))) {
          if ((agents[key]?.count || 0) >= MAX_AGENTS) ag = "limit";
          else if (notify && s.on) {
            const go = await this.d.agent(p, reason).catch(x => { console.error("PR-Wächter, Agent " + key + ":", x?.message || x); this.note("agent-failed", c, { error: err(x) }); return "wait" as const; });
            if (go === "none") ag = "none";
            else if (go !== "wait") {
              // Erst merken, dann starten: auch nach einem Absturz gibt es nie zwei Agents zum selben Commit
              agents[key] = { sha: p.sha, count: (agents[key]?.count || 0) + 1, ok: true };
              this.set({ ...this.state, agents: { ...this.state.agents, [key]: agents[key] } });
              ag = "started";
              delete e.told; // Hing der PR schon gemeldet und wartend: der Start ist eine neue Nachricht wert
              try { const a = await go(); this.note("agent", c, a ? { pane: a.pane, dir: a.dir } : {}); }
              catch (x: any) { console.error("PR-Wächter, Agent " + key + ":", x?.message || x); this.note("agent-failed", c, { error: err(x) }); agents[key] = { ...agents[key], ok: false }; ag = "failed"; }
            }
          }
        }
        if ((ag === "none" || ag === "limit") && this.state.hanging?.find(h => keyOf(h) === key)?.agent !== ag) this.note(ag === "none" ? "agent-none" : "agent-limit", c);
        hanging.push({ ...(p.main ? { main: p.base } : {}), repo: p.repo, number: p.number, title: p.title, url: p.url, reason, ...(reason === "ci-failed" && p.failed.length ? { failed: p.failed.slice(0, 10) } : {}), ...(repair ? { repair } : {}), ...(ag ? { agent: ag } : {}) });
        if (ripe && repair !== "now" && !e.told) due.push(key);
      }
      // Was nicht mehr hängt. Läuft die CI noch (etwa nach dem Neustart), ist der Ausgang offen
      for (const [k, c] of Object.entries(cases)) {
        if (keep(k) || hanging.some(h => keyOf(h) === k)) continue;
        const p = items.find(x => keyOf(x) === k);
        const ci = isCi(c.reason);
        if (ci && p?.ci === "run") continue;
        delete cases[k];
        // Ausgelassen, abgeschaltet oder Workflow gelöscht: nichts ist gelöst, der Fall endet still
        if (p) this.note(ci && p.ci === "ok" ? "green" : "solved", c); else if (!c.main && !skip.has(c.repo.toLowerCase())) this.note("closed", c);
      }
      if (mains.error) this.note("main-error", null, { error: mains.error.slice(0, 200) });
      let sent = this.state.sent;
      if (notify && s.on && due.length && !this.d.quiet()) {
        const list = hanging.filter(h => due.includes(keyOf(h)));
        sent = await Promise.all(s.channels.map(async (channel): Promise<Sent> => {
          try { await this.d.send[channel](list); return { channel }; }
          catch (e: any) { return { channel, error: String(e?.message || e).slice(0, 200) }; }
        }));
        // Kam die Meldung nirgends an, beim nächsten Mal noch einmal versuchen
        const okay = sent.filter(x => !x.error).map(x => x.channel);
        if (okay.length) for (const h of list) this.note("sent", cases[keyOf(h)], { channels: okay });
        for (const x of sent) if (x.error) this.note("send-failed", null, { channels: [x.channel], error: x.error });
        if (okay.length) for (const k of due) seen[k].told = true;
      }
      this.set({ log: this.state.log || [], ...(Object.keys(cases).length ? { cases } : {}), seen, ...(Object.keys(fixed).length ? { fixed } : {}), ...(Object.keys(agents).length ? { agents } : {}), at: now, hanging, checked: prs.length, ...(mains.error ? { mainError: mains.error.slice(0, 200) } : {}), ...(sent ? { sent } : {}) });
    } catch (e: any) {
      // Letzter Stand bleibt stehen, sonst käme nach einer Störung alles noch einmal
      this.note("error", null, { error: err(e) });
      this.set({ ...this.state, error: String(e?.message || e).slice(0, 200) });
    } finally { this.running = false; this.d.changed?.(); }
  }
}
