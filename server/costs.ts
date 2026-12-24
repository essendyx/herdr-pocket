// Kostenübersicht über die Zeit: was die Arbeit aller Sitzungen (samt Subagents) zu API-Listenpreisen gekostet hätte,
// je Tag, Projekt, Sitzung und Modell. Liest alle Verläufe einmal und danach nur, was dazugekommen ist.
import { readdirSync, statSync } from "fs";
import { basename, join } from "path";
import { messageCost, ratesOf } from "./cost.ts";
import { ContextParts } from "./overhead.ts";

type Entry = { at: number; cost: number; model: string; project: string; cwd: string; session: string; sub: boolean; in: number; out: number; cr: number; cw: number; file: FileState };
type FileState = { offset: number; rest: string; session: string; sub: boolean; dir: string; parts?: ContextParts };

export const dayKey = (ts: number) => new Date(ts).toLocaleDateString("sv-SE");   // YYYY-MM-DD in lokaler Zeit
export const startOfDay = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Mitternacht n Kalendertage vor/nach ts (Ortszeit): über eine Zeitumstellung hinweg hat ein Tag 23 oder 25 Stunden
export const addDays = (ts: number, n: number) => { const d = new Date(ts); d.setDate(d.getDate() + n); d.setHours(0, 0, 0, 0); return d.getTime(); };

export type CostReport = {
  days: number; from: number; total: number; prevTotal: number; msgs: number;
  byDay: { day: string; cost: number; top: { project: string; cost: number }[] }[];
  byProject: { project: string; cwd: string; cost: number; msgs: number }[];
  bySession: { sessionId: string; project: string; cwd: string; cost: number; last: number; sub: number }[];
  byModel: { model: string; cost: number; msgs: number }[];
  extra: ExtraCosts;
  unpriced: { model: string; msgs: number }[];              // Modelle ohne bekannten Preis: fehlen in allen Summen
};
// Was fest mitgeschickt wird (overhead.ts), geschätzt. answer: davon verlangte Antwortknöpfe; use: Ergebnisse der Aufrufe
export type ExtraCosts = {
  every: { cost: number; answer: number; sends: number };
  mcp: { fix: number; use: number; servers: { name: string; fix: number; use: number }[] };
};

export type Tokens = { in: number; out: number; cr: number; cw: number; cost: number; msgs: number };
export type UsageFilter = {
  since?: number; until?: number;
  sessions?: string[];                                     // nur diese Sitzungen (samt Subagents)
  project?: string;                                        // nur dieses Projekt, nach group
  group?: (cwd: string, project: string) => string;        // Projektname je Arbeitsordner (Worktrees zum Hauptprojekt)
};
export type UsageReport = {
  total: Tokens; first: number; last: number;
  byModel: (Tokens & { model: string })[];
  byProject: (Tokens & { project: string })[];
  bySession: (Tokens & { session: string; project: string; last: number; sub: number })[];
};
const noTokens = (): Tokens => ({ in: 0, out: 0, cr: 0, cw: 0, cost: 0, msgs: 0 });
const addTokens = (a: Tokens, e: Entry) => { a.in += e.in; a.out += e.out; a.cr += e.cr; a.cw += e.cw; a.cost += e.cost; a.msgs++; };

export class CostIndex {
  private files = new Map<string, FileState>();
  private entries = new Map<string, Entry>();   // Antwort-ID -> Eintrag (mehrere Zeilen je Antwort, die letzte zählt)
  private extra = new Map<string, Map<string, number>>();   // Tag -> Teil -> US-Dollar ("sends" zählt, statt zu kosten)
  private names = new Map<string, string>();                // MCP-Server: Name im Werkzeug -> Name in den Einstellungen
  private unpriced = new Map<string, { at: number; model: string }>();
  private busy: Promise<void> | null = null;
  private at = 0;
  constructor(private root: string, private maxAgeMs = 60_000) {}

  // Sitzungsdateien <ordner>/<sitzung>.jsonl und Subagents <ordner>/<sitzung>/subagents/*.jsonl
  private list(): [string, FileState][] {
    const out: [string, FileState][] = [];
    let dirs: string[] = [];
    try { dirs = readdirSync(this.root); } catch { return out; }
    for (const d of dirs) {
      const dp = join(this.root, d);
      let names: string[] = [];
      try { names = readdirSync(dp); } catch { continue; }
      for (const n of names) {
        if (n.endsWith(".jsonl")) out.push([join(dp, n), { offset: 0, rest: "", session: n.slice(0, -6), sub: false, dir: d }]);
        else {
          const sd = join(dp, n, "subagents");
          let subs: string[] = [];
          try { subs = readdirSync(sd); } catch { continue; }
          for (const s of subs) if (s.endsWith(".jsonl")) out.push([join(sd, s), { offset: 0, rest: "", session: n, sub: true, dir: d }]);
        }
      }
    }
    return out;
  }

  private async scan(path: string, st: FileState) {
    let size = 0;
    try { size = statSync(path).size; } catch { return; }
    if (size < st.offset) { st.offset = 0; st.rest = ""; st.parts = undefined; }
    if (size === st.offset) return;
    const text = st.rest + (await Bun.file(path).slice(st.offset, size).text());
    st.offset = size;
    const nl = text.lastIndexOf("\n");
    st.rest = nl >= 0 ? text.slice(nl + 1) : text;
    for (const l of (nl >= 0 ? text.slice(0, nl) : "").split("\n")) {
      const reply = l.includes('"usage"') && l.includes('"assistant"');
      const parts = st.parts ??= new ContextParts(this.names);
      if (!reply && !parts.wants(l)) continue;
      let o: any;
      try { o = JSON.parse(l); } catch { continue; }
      if (o?.type !== "assistant") { parts.line(o); continue; }
      const m = o.message;
      if (!m?.usage || !m.id || m.model === "<synthetic>") continue;
      const at = Date.parse(o.timestamp) || 0, r = ratesOf(m.model, m.usage);
      if (!r) { this.unpriced.set(m.id, { at, model: String(m.model) }); continue; }
      // Fortgesetzte Sitzungen können ältere Antworten in eine neue Datei übernehmen: Teile nur einmal zählen
      const known = this.entries.get(m.id), own = !known || known.file === st, day = dayKey(at);
      if (!known) {
        const q = parts.request(m.usage, r);
        for (const [k, v] of q.costs) this.addExtra(day, k, v);
        if (q.sends) this.addExtra(day, "sends", q.sends);
      } else if (!own) parts.request(m.usage, r);
      const btn = parts.answer(m.content, r);
      if (btn && own) this.addExtra(day, "answer", btn);
      // Worktrees der Subagents (<projekt>/.claude/worktrees/agent-…) zählen zum Projekt
      const cwd = String(o.cwd || "").replace(/\/\.claude\/worktrees\/[^/]+.*$/, "");
      const u = m.usage, t = (x: any) => (typeof x === "number" && isFinite(x) ? x : 0);
      this.entries.set(m.id, { at, cost: messageCost(m.model, u) || 0, model: String(m.model), cwd, project: basename(cwd) || st.dir, session: st.session, sub: st.sub,
        in: t(u.input_tokens), out: t(u.output_tokens), cr: t(u.cache_read_input_tokens), cw: t(u.cache_creation_input_tokens), file: known?.file || st });
    }
  }
  private addExtra(day: string, k: string, v: number) {
    let m = this.extra.get(day); if (!m) this.extra.set(day, m = new Map());
    m.set(k, (m.get(k) || 0) + v);
  }
  private extraSum(days: Iterable<string>): ExtraCosts {
    const s = new Map<string, number>(), servers = new Map<string, { name: string; fix: number; use: number }>();
    for (const d of days) for (const [k, v] of this.extra.get(d) || []) s.set(k, (s.get(k) || 0) + v);
    const mcp = { fix: 0, use: 0 };
    for (const [k, v] of s) {
      const i = k.indexOf("|"); if (i < 0) continue;
      const kind = k.slice(0, i) as "fix" | "use", id = k.slice(i + 1);
      mcp[kind] += v;
      if (!id) continue;                                     // Liste aller Server: gehört zu keinem einzelnen
      const x = servers.get(id) || { name: this.names.get(id) || id, fix: 0, use: 0 };
      x[kind] += v; servers.set(id, x);
    }
    const answer = s.get("answer") || 0;
    return { every: { cost: (s.get("every") || 0) + answer, answer, sends: s.get("sends") || 0 },
      mcp: { ...mcp, servers: [...servers.values()].sort((a, b) => b.fix + b.use - a.fix - a.use) } };
  }

  async refresh(now = Date.now()) {
    if (this.busy) return this.busy;
    if (now - this.at < this.maxAgeMs && this.at) return;
    this.busy = (async () => {
      for (const [p, fresh] of this.list()) {
        let st = this.files.get(p);
        if (!st) { st = fresh; this.files.set(p, st); }
        await this.scan(p, st);
      }
      this.at = Date.now();
    })().finally(() => { this.busy = null; });
    return this.busy;
  }

  // Token und Kosten nach Zeitraum, Sitzungen oder Projekt; für das MCP-Werkzeug usage
  usage(f: UsageFilter = {}): UsageReport {
    const sessions = f.sessions ? new Set(f.sessions) : null;
    const group = f.group || ((_: string, p: string) => p);
    const want = f.project?.toLowerCase();
    const total = noTokens(), model = new Map<string, Tokens & { model: string }>(), proj = new Map<string, Tokens & { project: string }>();
    const sess = new Map<string, Tokens & { session: string; project: string; last: number; sub: number }>();
    let first = 0, last = 0;
    for (const e of this.entries.values()) {
      if (f.since !== undefined && e.at < f.since) continue;
      if (f.until !== undefined && e.at > f.until) continue;
      if (sessions && !sessions.has(e.session)) continue;
      const p = group(e.cwd, e.project) || e.project;
      if (want && p.toLowerCase() !== want) continue;
      addTokens(total, e);
      if (e.at) { first = first ? Math.min(first, e.at) : e.at; last = Math.max(last, e.at); }
      const mk = e.model.replace(/-\d{8}$/, "");
      const m = model.get(mk) || { model: mk, ...noTokens() }; addTokens(m, e); model.set(mk, m);
      const q = proj.get(p) || { project: p, ...noTokens() }; addTokens(q, e); proj.set(p, q);
      const s = sess.get(e.session) || { session: e.session, project: p, last: 0, sub: 0, ...noTokens() };
      addTokens(s, e); s.last = Math.max(s.last, e.at); if (e.sub) s.sub += e.cost; sess.set(e.session, s);
    }
    const byCost = <T extends { cost: number }>(a: T, b: T) => b.cost - a.cost;
    return { total, first, last, byModel: [...model.values()].sort(byCost), byProject: [...proj.values()].sort(byCost), bySession: [...sess.values()].sort(byCost) };
  }

  report(days: number, now = Date.now()): CostReport {
    const from = addDays(now, -(days - 1));
    const prevFrom = addDays(from, -days);
    const dayMap = new Map<string, { cost: number; proj: Map<string, number> }>();
    for (let i = 0; i < days; i++) dayMap.set(dayKey(addDays(from, i)), { cost: 0, proj: new Map() });
    const proj = new Map<string, CostReport["byProject"][number]>();
    const sess = new Map<string, CostReport["bySession"][number]>();
    const model = new Map<string, CostReport["byModel"][number]>();
    let total = 0, prevTotal = 0, msgs = 0;
    for (const e of this.entries.values()) {
      if (e.at >= prevFrom && e.at < from) { prevTotal += e.cost; continue; }
      if (e.at < from || e.at > now) continue;
      total += e.cost; msgs++;
      const d = dayMap.get(dayKey(e.at));
      if (d) { d.cost += e.cost; d.proj.set(e.project, (d.proj.get(e.project) || 0) + e.cost); }
      const p = proj.get(e.project) || { project: e.project, cwd: e.cwd, cost: 0, msgs: 0 };
      p.cost += e.cost; p.msgs++; if (!p.cwd) p.cwd = e.cwd; proj.set(e.project, p);
      const s = sess.get(e.session) || { sessionId: e.session, project: e.project, cwd: e.cwd, cost: 0, last: 0, sub: 0 };
      s.cost += e.cost; s.last = Math.max(s.last, e.at); if (e.sub) s.sub += e.cost; if (!s.cwd && e.cwd) { s.cwd = e.cwd; s.project = e.project; }
      sess.set(e.session, s);
      const mk = e.model.replace(/-\d{8}$/, "");
      const mm = model.get(mk) || { model: mk, cost: 0, msgs: 0 };
      mm.cost += e.cost; mm.msgs++; model.set(mk, mm);
    }
    const byCost = <T extends { cost: number }>(a: T, b: T) => b.cost - a.cost;
    return {
      days, from, total, prevTotal, msgs,
      byDay: [...dayMap.entries()].map(([day, v]) => ({ day, cost: v.cost, top: [...v.proj.entries()].map(([project, cost]) => ({ project, cost })).sort(byCost).slice(0, 3) })),
      byProject: [...proj.values()].sort(byCost),
      bySession: [...sess.values()].filter(s => s.cwd).sort(byCost).slice(0, 15),
      byModel: [...model.values()].sort(byCost),
      extra: this.extraSum(dayMap.keys()),
      unpriced: [...this.unpriced.values()].reduce((l, x) => {
        if (x.at < from || x.at > now) return l;
        const y = l.find(z => z.model === x.model); if (y) y.msgs++; else l.push({ model: x.model, msgs: 1 });
        return l;
      }, [] as CostReport["unpriced"]).sort((a, b) => b.msgs - a.msgs),
    };
  }
}
