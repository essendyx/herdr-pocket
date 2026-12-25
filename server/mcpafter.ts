// Abhängigkeiten für die Fernsteuerung (MCP): einen Agent erst starten oder einem Agent eine Nachricht erst schicken,
// wenn ein bestimmter Pull Request gemergt ist (start_agent und send_message mit after_pr). Die App prüft die
// vorgemerkten PRs jede Minute über gh; gemergt: ausführen, ohne Merge geschlossen: verwerfen und melden.
// Reines Modul: Speichern (mcp-after.json im Zustandsordner) und die Abfrage bei GitHub kommen von außen.

export type PrRef = { repo: string; number: number };
export type AfterStart = { project: string; kind: string; prompt?: string; title?: string; model?: string; effort?: string; mode?: string; branch?: string; costLimit?: number; autonomous?: boolean; notify?: boolean };
export type AfterItem = {
  id: string; pr: PrRef; created: number; checked?: number;
  // start: neuer Agent; message: Nachricht an einen laufenden Agent (Fenster und, falls bekannt, Sitzung)
  start?: AfterStart; message?: { agent: string; session?: string; project: string; text: string; notify?: boolean };
};
export type PrState = "open" | "merged" | "closed" | "unknown";

export const AFTER_MAX = 30;
// Länger als eine Woche wartet nichts: dann verfällt es (mit Meldung)
export const AFTER_TTL_MS = 7 * 86_400_000;

export class PrRefError extends Error {}

// PR-Angabe: URL (https://github.com/o/r/pull/12), o/r#12, oder #12 bzw. 12 im Repository des Projekts (repo)
export function parsePrRef(v: unknown, repo: string | null, field = "after_pr"): PrRef {
  const s = String(v ?? "").trim();
  let m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d{1,7})(?:[/?#].*)?$/.exec(s);
  if (m) return { repo: m[1] + "/" + m[2], number: Number(m[3]) };
  m = /^([\w.-]+)\/([\w.-]+)#(\d{1,7})$/.exec(s);
  if (m) return { repo: m[1] + "/" + m[2], number: Number(m[3]) };
  m = /^#?(\d{1,7})$/.exec(s);
  if (m) {
    if (!repo) throw new PrRefError(field + ": give the pull request as URL or owner/repo#number; the project has no GitHub remote");
    return { repo, number: Number(m[1]) };
  }
  throw new PrRefError(field + ": use a pull request URL (https://github.com/owner/repo/pull/12), owner/repo#12, or #12 for the project's repository");
}

export const prTag = (p: PrRef) => p.repo + "#" + p.number;

export function cleanAfter(raw: unknown): AfterItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x: any) => x && typeof x.id === "string" && x.pr && typeof x.pr.repo === "string" && Number.isInteger(x.pr.number) && Number.isFinite(x.created) &&
    ((x.start && typeof x.start.project === "string" && typeof x.start.kind === "string") || (x.message && typeof x.message.agent === "string" && typeof x.message.text === "string")))
    .slice(0, AFTER_MAX);
}

export type AfterDue = { run: AfterItem[]; dropped: { item: AfterItem; why: "closed" | "expired" }[]; keep: AfterItem[] };
// Welche Einträge jetzt dran sind: PR gemergt (ausführen), ohne Merge geschlossen oder zu alt (verwerfen), sonst warten
export function dueAfter(items: AfterItem[], state: (p: PrRef) => PrState, now: number): AfterDue {
  const out: AfterDue = { run: [], dropped: [], keep: [] };
  for (const it of items) {
    const s = state(it.pr);
    if (s === "merged") out.run.push(it);
    else if (s === "closed") out.dropped.push({ item: it, why: "closed" });
    else if (now - it.created > AFTER_TTL_MS) out.dropped.push({ item: it, why: "expired" });
    else out.keep.push(it);
  }
  return out;
}

// Zustand aus "gh pr view --json state,mergedAt"
export function prStateOf(out: string): PrState {
  try {
    const o = JSON.parse(out);
    const s = String(o?.state || "").toUpperCase();
    if (s === "MERGED" || o?.mergedAt) return "merged";
    if (s === "CLOSED") return "closed";
    if (s === "OPEN") return "open";
  } catch {}
  return "unknown";
}

// Für list_agents und die Antworten: was wartet, worauf
export function afterView(it: AfterItem, now: number) {
  return {
    id: it.id, waits_for: prTag(it.pr), waiting_minutes: Math.round((now - it.created) / 60_000),
    ...(it.start ? { action: "start_agent", project: it.start.project, kind: it.start.kind, first_message: it.start.prompt ? it.start.prompt.slice(0, 200) : undefined, autonomous: it.start.autonomous || undefined, ...(it.start.costLimit != null ? { cost_limit_usd: it.start.costLimit } : {}) }
      : { action: "send_message", agent: it.message!.agent, project: it.message!.project, text: it.message!.text.slice(0, 200) }),
  };
}
