// Ergebnis eines Agents in drei bis fünf Zeilen für das MCP-Werkzeug agent_summary (gut vorlesbar): Aufgabe, was getan
// wurde, was offen ist, PR-Link. Günstig: ein kleines Modell (Haiku) bekommt nur die Aufgabe und die letzten Antworten,
// das Ergebnis bleibt im Speicher, bis sich der Chat ändert. Ohne KI oder wenn sie scheitert: Auszug aus den Nachrichten.
import { lruSet } from "./bounded.ts";
import { joinMarked, mark, v, type Marked, type Span } from "./spans.ts";

export type SumMsg = { role: "user" | "assistant"; text: string; at?: string };
export type SummaryInput = {
  session: string; project: string; title: string; kind: string; status: string;
  msgs: SumMsg[];                        // Verlauf ohne Werkzeuge, älteste zuerst
  branch?: string | null; pr?: { number: number; url: string; state: string } | null;
  lang: "de" | "en";
};
export type Summary = { lines: string[]; source: "ai" | "extract"; cached: boolean; pr_url?: string };
export type Ask = (system: string, user: string, vars?: Span[]) => Promise<string>;

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;
// Letzter PR-Link in den Nachrichten (der zuletzt genannte ist meist der aktuelle)
export function prLink(msgs: SumMsg[]): string | undefined {
  for (let i = msgs.length - 1; i >= 0; i--) { const m = msgs[i].text.match(PR_URL); if (m) return m[m.length - 1]; }
  return undefined;
}

export const oneLine = (s: string) => s.replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>|]+/g, "").replace(/\s+/g, " ").trim();
// Gedankenstriche durch Komma ersetzen (Vorgabe des Nutzers, gilt auch für vorgelesene Texte)
export const noDashes = (s: string) => s.replace(/\s*[\u2013\u2014]\s*/g, ", ");
export const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + " …" : s);
export const sentences = (s: string, n: number) => (s.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [s]).slice(0, n).join("").trim();

export const MAX_REPLY = 2500, MAX_INPUT = 9000;

// Aufgabe: die erste Nachricht des Nutzers, dazu die letzte, wenn es eine andere ist (Folgeauftrag)
function tasks(msgs: SumMsg[]): { first: string; last: string } {
  const us = msgs.filter(m => m.role === "user" && m.text.trim());
  const first = us[0]?.text || "", last = us.length > 1 ? us[us.length - 1].text : "";
  return { first, last: last && last !== first ? last : "" };
}

export const summaryPrompt = (i: SummaryInput): string => summaryMarked(i).text;
// Was der Agent zu tun hatte und zuletzt geantwortet hat, ohne Anweisung (auch für den Tagesrückblick, dayreport.ts)
export function summaryContext(i: SummaryInput): Marked {
  const { first, last } = tasks(i.msgs);
  // Die letzten Antworten des Agents, neueste zuletzt, zusammen höchstens MAX_INPUT Zeichen
  const replies: string[] = [];
  let size = 0;
  for (let k = i.msgs.length - 1; k >= 0 && replies.length < 4; k--) {
    const m = i.msgs[k];
    if (m.role !== "assistant" || !m.text.trim()) continue;
    const t = cut(m.text.trim(), MAX_REPLY);
    if (size + t.length > MAX_INPUT && replies.length) break;
    replies.unshift(t); size += t.length;
  }
  const task = cut(first, 2000), done = replies.join("\n\n---\n\n");
  return joinMarked([
    mark("A coding agent (", v("agent", i.kind), ') worked in the project "', v("projekt", i.project), '"', ...(i.title ? [' on "', v("titel", i.title), '"'] : []), ". Its status now: ", v("status", i.status), "."),
    i.branch ? mark("Git branch: ", v("branch", i.branch), ".") : "",
    i.pr ? mark("Pull request ", v("pull request", `#${i.pr.number} (${i.pr.state}): ${i.pr.url}`)) : "",
    "", "<task>", task && mark(v("auftrag", task)), "</task>",
    last ? mark("<latest_request>\n", v("letzter auftrag", cut(last, 1500)), "\n</latest_request>") : "",
    "", "<latest_replies>", done && mark(v("antworten", done)), "</latest_replies>",
  ].filter(x => x !== ""), "\n");
}
export function summaryMarked(i: SummaryInput): Marked {
  const lang = i.lang === "en" ? "English" : "German";
  return joinMarked([
    summaryContext(i),
    `Summarize the result in ${lang} in 3 to 5 short lines, one plain sentence of at most 25 words each, suited to be read aloud: `
    + "1. what the task was, 2. what was done, 3. what is open or what the agent waits for, 4. the pull request link. "
    + "Leave out points that do not apply: no line saying that nothing is open or that there is no pull request. "
    + "No markdown, no bullets, no numbering, no dashes as punctuation, no introduction.",
  ], "\n");
}

// Ohne KI: Aufgabe aus der ersten Nachricht, Ergebnis aus der letzten Antwort, PR-Link aus den Nachrichten
export function extractSummary(i: SummaryInput, pr?: string): string[] {
  const de = i.lang !== "en";
  const { first, last } = tasks(i.msgs);
  const reply = [...i.msgs].reverse().find(m => m.role === "assistant" && m.text.trim())?.text || "";
  const out: string[] = [];
  if (first) out.push((de ? "Aufgabe: " : "Task: ") + cut(oneLine(first), 200));
  if (last) out.push((de ? "Zuletzt: " : "Latest request: ") + cut(oneLine(last), 160));
  if (reply) out.push((de ? "Ergebnis: " : "Result: ") + cut(sentences(oneLine(reply.replace(PR_URL, "")), 2), 300));
  if (i.status === "working") out.push(de ? "Der Agent arbeitet noch." : "The agent is still working.");
  else if (i.status === "blocked") out.push(de ? "Der Agent wartet auf eine Antwort." : "The agent waits for an answer.");
  if (pr) out.push("PR: " + pr);
  return out.map(noDashes);
}

// KI-Antwort in Zeilen: Aufzählungszeichen und Nummern weg, höchstens fünf Zeilen
export function cleanLines(s: string): string[] {
  return noDashes(s).split("\n").map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/\*\*/g, "").trim()).filter(Boolean).slice(0, 5);
}

// Schlüssel: Sitzung, Zahl und Stand der letzten Nachricht und Status; ändert sich der Chat, wird neu zusammengefasst
export function summaryKey(i: SummaryInput): string {
  const lastMsg = i.msgs[i.msgs.length - 1];
  return [i.session || i.project, i.msgs.length, lastMsg?.at || "", lastMsg?.text.length || 0, i.status, i.pr?.state || "", i.lang].join("|");
}

export class SummaryCache {
  private done = new Map<string, string[]>();
  private running = new Map<string, Promise<string[]>>();
  constructor(private max = 100) {}

  async get(i: SummaryInput, ask: Ask | null): Promise<Summary> {
    const pr = i.pr?.url || prLink(i.msgs);
    if (!i.msgs.some(m => m.text.trim())) return { lines: [], source: "extract", cached: false, pr_url: pr };
    const k = summaryKey(i);
    const hit = this.done.get(k);
    if (hit) return { lines: hit, source: "ai", cached: true, pr_url: pr };
    if (ask) {
      // Gleichzeitige Anfragen für denselben Stand teilen sich einen Aufruf
      let p = this.running.get(k);
      if (!p) {
        const m = summaryMarked(i);
        p = ask("You summarize the work of coding agents briefly and plainly.", m.text, m.vars).then(cleanLines).finally(() => this.running.delete(k));
        this.running.set(k, p);
      }
      try {
        let lines = await p;
        if (lines.length) {
          if (pr && !lines.some(l => l.includes(pr))) lines = [...lines.slice(0, 4), "PR: " + pr];
          lruSet(this.done, k, lines, this.max);
          return { lines, source: "ai", cached: false, pr_url: pr };
        }
      } catch {}
    }
    return { lines: extractSummary(i, pr), source: "extract", cached: false, pr_url: pr };
  }
}
