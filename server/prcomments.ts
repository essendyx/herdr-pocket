// Kommentare zum offenen Pull Request des Branches, an dem ein Agent arbeitet: Zeilenkommentare, Review-Zusammenfassungen
// und normale PR-Kommentare über gh api. Je Ordner zwischengespeichert (mit PR drei Minuten, ohne PR zehn), damit weder
// das Öffnen des Chats noch der Hintergrundabgleich GitHub öfter fragt als nötig. "Erledigt" (ausgeblendet oder an den
// Agent gegeben) speichert der Server je PR in prcomments.json, damit es auf allen Geräten gilt.
import { readFileSync } from "fs";
import { writeAtomic } from "./atomic.ts";
import { gitInfo, ghIn, type Exec } from "./git.ts";
import { lruSet } from "./bounded.ts";

export type PrComment = {
  id: string; kind: "zeile" | "review" | "kommentar"; author: string; bot: boolean; body: string;
  path: string | null; line: number | null; outdated: boolean; state: string; at: number; url: string;
};
export type PrRef = { key: string; repo: string; number: number; title: string; url: string };
type Entry = { at: number; pr: PrRef | null; comments: PrComment[]; err: string };

const BODY_MAX = 4000;
const WITH_PR_MS = 3 * 60_000, NO_PR_MS = 10 * 60_000, FRESH_MIN_MS = 20_000;
const MAX_DONE = 2000, MAX_PRS = 300;
const NAME = /^[\w.-]{1,100}$/;

// PR-Adresse von GitHub: https://github.com/<owner>/<repo>/pull/<n>; sonst kein PR, den die App abfragt
export function prRef(o: { number: number; title: string; url: string } | null | undefined): PrRef | null {
  const m = o && /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(o.url);
  if (!o || !m || !NAME.test(m[1]) || !NAME.test(m[2]) || Number(m[3]) !== o.number) return null;
  const repo = m[1] + "/" + m[2];
  return { key: repo + "#" + o.number, repo, number: o.number, title: String(o.title || ""), url: o.url };
}

// HTML-Kommentare (Steuerdaten von Bots, für Menschen unsichtbar) fallen weg: was die Karte nicht zeigt, soll auch
// nicht beim Agent ankommen. Dazu Zeilenenden vereinheitlichen und kürzen.
export function cleanBody(s: unknown): string {
  const t = String(s ?? "").replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > BODY_MAX ? t.slice(0, BODY_MAX) + " …" : t;
}
const isBot = (u: any) => String(u?.type || "") === "Bot" || /\[bot\]$/i.test(String(u?.login || ""));
const when = (s: unknown) => Date.parse(String(s || "")) || 0;
const arr = (out: string): any[] => { try { const o = JSON.parse(out); return Array.isArray(o) ? o : []; } catch { return []; } };

// Zeilenkommentare (pulls/N/comments). Veraltete (Zeile gibt es nicht mehr) behalten ihre alte Zeilennummer.
export function parseLineComments(out: string): PrComment[] {
  return arr(out).filter(c => c && typeof c.id === "number").map(c => ({
    id: "z" + c.id, kind: "zeile" as const, author: String(c.user?.login || "?"), bot: isBot(c.user), body: cleanBody(c.body),
    path: typeof c.path === "string" ? c.path : null, line: Number(c.line ?? c.original_line) || null,
    outdated: c.line == null && c.position == null, state: "", at: when(c.created_at), url: String(c.html_url || ""),
  })).filter(c => c.body);
}
// Reviews (pulls/N/reviews): nur mit Text; eine Freigabe ohne Text sagt dem Agent nichts
export function parseReviews(out: string): PrComment[] {
  return arr(out).filter(r => r && typeof r.id === "number" && String(r.state || "") !== "PENDING").map(r => ({
    id: "r" + r.id, kind: "review" as const, author: String(r.user?.login || "?"), bot: isBot(r.user), body: cleanBody(r.body),
    path: null, line: null, outdated: false, state: String(r.state || ""), at: when(r.submitted_at), url: String(r.html_url || ""),
  })).filter(c => c.body);
}
// Normale Kommentare im Gespräch des PR (issues/N/comments)
export function parseIssueComments(out: string): PrComment[] {
  return arr(out).filter(c => c && typeof c.id === "number").map(c => ({
    id: "k" + c.id, kind: "kommentar" as const, author: String(c.user?.login || "?"), bot: isBot(c.user), body: cleanBody(c.body),
    path: null, line: null, outdated: false, state: "", at: when(c.created_at), url: String(c.html_url || ""),
  })).filter(c => c.body);
}

type Saved = { hideBots: boolean; done: Record<string, string[]> };

export class PrComments {
  private cache = new Map<string, Entry>();
  // Agent (Pane) -> Ordner, den er zuletzt hatte, samt festem Ordner zum Erkennen eines neuen Agents auf derselben Pane
  private owner = new Map<string, { dir: string; home: string }>();
  private inflight = new Map<string, Promise<Entry>>();
  private s: Saved = { hideBots: false, done: {} };
  constructor(private file: string, private exec: Exec) {
    try {
      const o = JSON.parse(readFileSync(file, "utf8"));
      this.s.hideBots = o?.hideBots === true;
      for (const [k, v] of Object.entries(o?.done || {})) if (Array.isArray(v)) this.s.done[k] = v.filter(x => typeof x === "string").slice(-MAX_DONE);
    } catch {}
  }
  private save() { writeAtomic(this.file, JSON.stringify(this.s), 0o600, true); }
  get hideBots() { return this.s.hideBots; }
  setHideBots(on: boolean) { this.s.hideBots = !!on; this.save(); }

  // Stand eines Ordners, aus dem Zwischenspeicher oder frisch von GitHub. fresh: nur, wenn der letzte Abruf 20 s her ist.
  async load(dir: string, opts: { fresh?: boolean; now?: number; agent?: { id: string; home: string } } = {}): Promise<Entry> {
    const now = opts.now ?? Date.now();
    if (opts.agent) lruSet(this.owner, opts.agent.id, { dir, home: opts.agent.home }, 500);
    const c = this.cache.get(dir);
    if (c && now - c.at < (opts.fresh ? FRESH_MIN_MS : c.pr ? WITH_PR_MS : NO_PR_MS)) return c;
    const run = this.inflight.get(dir);
    if (run) return run;
    const p = this.fetch(dir, now, c).finally(() => this.inflight.delete(dir));
    this.inflight.set(dir, p);
    return p;
  }
  private async fetch(dir: string, now: number, prev?: Entry): Promise<Entry> {
    let e: Entry;
    try {
      const info = await gitInfo(this.exec, dir, true, now);
      const pr = info.repo && info.pr && info.pr.state === "OPEN" ? prRef(info.pr) : null;
      if (!pr) e = { at: now, pr: null, comments: [], err: "" };
      else {
        const base = "repos/" + pr.repo + "/";
        const get = (path: string) => ghIn(this.exec, dir, ["api", base + path]).then(r => r.out);
        const [z, r, k] = await Promise.all([
          get("pulls/" + pr.number + "/comments?per_page=100&sort=created&direction=desc"),
          get("pulls/" + pr.number + "/reviews?per_page=100"),
          get("issues/" + pr.number + "/comments?per_page=100"),
        ]);
        const comments = [...parseReviews(r), ...parseLineComments(z), ...parseIssueComments(k)].sort((a, b) => a.at - b.at);
        e = { at: now, pr, comments, err: "" };
      }
    } catch (err: any) {
      // Fehler (Netz, Grenze): den letzten Stand behalten, aber erst nach der Wartezeit wieder fragen
      e = { at: now, pr: prev?.pr ?? null, comments: prev?.comments ?? [], err: String(err?.message || err || "Fehler").slice(0, 200) };
    }
    lruSet(this.cache, dir, e, 200);
    return e;
  }

  // Offene (nicht erledigte) Kommentare; Bots je nach Einstellung ausgeblendet und gezählt
  view(e: Entry) {
    const done = new Set(e.pr ? this.s.done[e.pr.key] || [] : []);
    const open = e.comments.filter(c => !done.has(c.id));
    const shown = this.s.hideBots ? open.filter(c => !c.bot) : open;
    return { pr: e.pr, comments: shown, bots: open.length - shown.length, hideBots: this.s.hideBots, err: e.err || undefined, at: e.at };
  }
  // Zahl neuer Kommentare für die Karte in der Liste, nur aus dem Zwischenspeicher (fragt GitHub nie)
  count(agent: { id: string; cwd: string; home?: string }): number {
    const o = this.owner.get(agent.id);
    if (!o || o.home !== (agent.home || agent.cwd)) return 0;
    const e = this.cache.get(o.dir);
    return e && e.pr ? this.view(e).comments.length : 0;
  }
  entryOf(dir: string): Entry | undefined { return this.cache.get(dir); }

  // Erledigt: nur IDs, die zu diesem PR gehören (aus dem Zwischenspeicher), nie beliebige Schlüssel aus der Anfrage
  markDone(e: Entry, ids: string[]): number {
    if (!e.pr) return 0;
    const known = new Set(e.comments.map(c => c.id));
    const add = ids.filter(id => known.has(id));
    if (!add.length) return 0;
    const cur = this.s.done[e.pr.key] || [];
    const next = [...cur.filter(x => !add.includes(x)), ...add].slice(-MAX_DONE);
    delete this.s.done[e.pr.key];
    this.s.done[e.pr.key] = next;
    const keys = Object.keys(this.s.done);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PRS))) delete this.s.done[k];
    this.save();
    return add.length;
  }
}
