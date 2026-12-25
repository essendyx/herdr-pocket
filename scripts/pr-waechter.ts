// PR-Wächter für .github/workflows/pr-waechter.yml: findet offene Pull Requests, bei denen nichts mehr von selbst passiert
// (Konflikt mit main, CI nie gestartet, rot oder ohne Ende, Auto-Merge aus, alles grün und trotzdem offen).
// Jeden Grund meldet er einmal per Telegram und merkt ihn sich als Label "hängt: ..." am PR. Ist der Grund weg, geht das
// Label wieder ab. Rote CI startet er einmal neu, gemeldet wird erst, wenn sie danach noch rot ist.
// Nie: mergen, Auto-Merge setzen (ein Merge durch den Workflow-Token löst auf main keine CI und damit kein Release aus),
// PRs aus Forks, Entwürfe und PRs mit dem Label "warten".
// Aufruf: bun scripts/pr-waechter.ts [--probe]   (--probe zeigt nur, was er täte). Braucht GH_TOKEN und REPO.
export type Lauf = { id: number; status: string; conclusion: string | null; versuch: number; start: string; ende: string };
export type PR = {
  nummer: number; titel: string; url: string; entwurf: boolean; fork: boolean; angelegt: string; commit: string; sha: string;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN"; auto: string | null; labels: string[]; lauf: Lauf | null;
};
export type Grund = "konflikt" | "keine-ci" | "ci-rot" | "ci-lange" | "ohne-auto" | "offen";
export type Urteil = { art: "ok" | "unklar" | "neustart" } | { art: "haengt"; grund: Grund };

export const GRUND: Record<Grund, { label: string; text: string }> = {
  "konflikt": { label: "hängt: Konflikt", text: "Merge-Konflikt mit main. Ein Agent muss den Branch mit main zusammenführen." },
  "keine-ci": { label: "hängt: keine CI", text: "Die CI ist für den letzten Stand nie gestartet. Meist hilft ein neuer Push." },
  "ci-rot": { label: "hängt: CI rot", text: "Die CI ist auch nach einem Neustart rot." },
  "ci-lange": { label: "hängt: CI ohne Ende", text: "Die CI läuft seit über einer Stunde." },
  "ohne-auto": { label: "hängt: kein Auto-Merge", text: "Auto-Merge ist nicht gesetzt: gh pr merge <nr> --auto --squash. Soll er warten, das Label warten setzen." },
  "offen": { label: "hängt: grün, aber offen", text: "Alles grün und Auto-Merge an, trotzdem offen. Auto-Merge aus- und wieder einschalten." },
};
const LABELS = Object.values(GRUND).map(g => g.label);
const MIN = 60_000;
// Schonfrist, damit frisch angelegte oder gerade gepushte PRs keine Meldung auslösen
const FRIST = 10 * MIN, CI_MAX = 60 * MIN;

export function beurteile(p: PR, jetzt: number): Urteil {
  if (p.fork || p.entwurf || p.labels.includes("warten")) return { art: "ok" };
  const seit = (t: string) => jetzt - Date.parse(t);
  const h = (grund: Grund): Urteil => ({ art: "haengt", grund });
  // Bei einem Konflikt startet GitHub keine CI: der Konflikt ist dann der Grund, nicht die fehlende CI
  if (p.mergeable === "CONFLICTING") return h("konflikt");
  if (p.mergeable === "UNKNOWN") return { art: "unklar" };
  const l = p.lauf;
  if (!l) return seit(p.angelegt) > FRIST && seit(p.commit) > FRIST ? h("keine-ci") : { art: "ok" };
  if (l.status !== "completed") return seit(l.start) > CI_MAX ? h("ci-lange") : { art: "ok" };
  if (l.conclusion !== "success") return l.versuch < 2 ? { art: "neustart" } : h("ci-rot");
  if (!p.auto) return seit(p.angelegt) > FRIST ? h("ohne-auto") : { art: "ok" };
  return seit(l.ende) > FRIST && seit(p.auto) > FRIST ? h("offen") : { art: "ok" };
}

// Was zu tun ist: melden nur, wenn genau dieser Grund noch nicht als Label am PR steht
export function schritte(p: PR, u: Urteil): { melden: boolean; dazu: string | null; weg: string[] } {
  if (u.art === "unklar") return { melden: false, dazu: null, weg: [] };
  const soll = u.art === "haengt" ? GRUND[u.grund].label : null;
  const neu = !!soll && !p.labels.includes(soll);
  return { melden: neu, dazu: neu ? soll : null, weg: p.labels.filter(x => LABELS.includes(x) && x !== soll) };
}

export const nachricht = (p: PR, grund: Grund) =>
  "herdr-pocket: PR #" + p.nummer + " hängt\n" + p.titel + "\n" + GRUND[grund].text.replace("<nr>", String(p.nummer)) + "\n" + p.url;

const QUERY = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
  pullRequests(states: OPEN, first: 50, orderBy: { field: CREATED_AT, direction: ASC }) { nodes {
    number title url isDraft isCrossRepository createdAt mergeable headRefOid autoMergeRequest { enabledAt }
    labels(first: 30) { nodes { name } } commits(last: 1) { nodes { commit { committedDate } } } } } } }`;

async function lauf() {
  const { GH_TOKEN, REPO, TELEGRAM_BOT_TOKEN: bot, TELEGRAM_CHAT_ID: chat } = process.env;
  if (!GH_TOKEN || !REPO) { console.error("GH_TOKEN und REPO fehlen"); process.exit(2); }
  const probe = process.argv.includes("--probe");
  const [owner, name] = REPO.split("/");
  const api = async (method: string, pfad: string, body?: unknown, erlaubt: number[] = []) => {
    const r = await fetch("https://api.github.com/" + pfad, { method, headers: { authorization: "Bearer " + GH_TOKEN, accept: "application/vnd.github+json" }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok && !erlaubt.includes(r.status)) throw new Error(method + " " + pfad + ": " + r.status);
    return r.status === 204 ? null : r.json().catch(() => null) as any;
  };
  const holen = async () => {
    const d = await api("POST", "graphql", { query: QUERY, variables: { owner, name } });
    if (d.errors) throw new Error("GraphQL: " + d.errors.map((e: any) => e.message).join(", "));
    return d.data.repository.pullRequests.nodes as any[];
  };
  // Nach einem Merge rechnet GitHub die Konflikte neu aus, so lange steht dort UNKNOWN
  let roh = await holen();
  for (let i = 0; i < 6 && roh.some(p => p.mergeable === "UNKNOWN"); i++) { await Bun.sleep(10_000); roh = await holen(); }

  let fehler = 0;
  for (const x of roh) try {
    const runs = await api("GET", "repos/" + REPO + "/actions/workflows/ci.yml/runs?event=pull_request&per_page=5&head_sha=" + x.headRefOid);
    const r = runs.workflow_runs[0];
    const p: PR = {
      nummer: x.number, titel: x.title, url: x.url, entwurf: x.isDraft, fork: x.isCrossRepository, angelegt: x.createdAt,
      commit: x.commits.nodes[0]?.commit.committedDate || x.createdAt, sha: x.headRefOid, mergeable: x.mergeable,
      auto: x.autoMergeRequest?.enabledAt || null, labels: x.labels.nodes.map((l: any) => l.name),
      lauf: r ? { id: r.id, status: r.status, conclusion: r.conclusion, versuch: r.run_attempt, start: r.run_started_at, ende: r.updated_at } : null,
    };
    const u = beurteile(p, Date.now()), s = schritte(p, u);
    console.log("#" + p.nummer + ": " + (u.art === "haengt" ? GRUND[u.grund].label + (s.melden ? "" : " (schon gemeldet)") : u.art));
    if (probe) continue;
    if (u.art === "neustart") await api("POST", "repos/" + REPO + "/actions/runs/" + p.lauf!.id + "/rerun-failed-jobs");
    // Erst melden, dann merken: scheitert Telegram, kommt die Meldung beim nächsten Lauf
    if (s.melden && u.art === "haengt" && bot && chat) {
      // Fehler ohne Einzelheiten, die Adresse enthält den Bot-Token
      const ok = await fetch("https://api.telegram.org/bot" + bot + "/sendMessage", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text: nachricht(p, u.grund), link_preview_options: { is_disabled: true } }) }).then(a => a.ok, () => false);
      if (!ok) throw new Error("Telegram hat die Meldung nicht angenommen");
    }
    if (s.dazu) {
      await api("POST", "repos/" + REPO + "/labels", { name: s.dazu, color: "d93f0b", description: "Vom PR-Wächter gesetzt" }, [422]);
      await api("POST", "repos/" + REPO + "/issues/" + p.nummer + "/labels", { labels: [s.dazu] });
    }
    for (const w of s.weg) await api("DELETE", "repos/" + REPO + "/issues/" + p.nummer + "/labels/" + encodeURIComponent(w), undefined, [404]);
  } catch (e: any) { fehler++; console.log("::error::#" + x.number + ": " + e.message); }
  if (fehler) process.exit(1);
}

if (import.meta.main) await lauf();
