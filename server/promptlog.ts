// Prompt-Verlauf: jeder Prompt, den die App im Auftrag des Nutzers abschickt, so wie er rausging, mit den Stellen, die
// aus Variablen kamen (spans.ts). Dazu kommen Prompts, die ohne die App beim Agent eingegeben wurden, und die alten aus
// den Verläufen der Agents (promptimport.ts).
//
// Ablage: prompts.db (SQLite, nur für den Dienst lesbar) im Zustandsordner. Kopfdaten für die Liste stehen getrennt von
// den gepackten Texten, damit die Liste auch bei sehr vielen und sehr langen Prompts nur kleine Zeilen liest.
// Nichts wird von selbst gelöscht. Scheitert das Protokollieren, geht der Prompt trotzdem raus.
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, writeFileSync } from "fs";
import { join } from "path";
import { shift, type Span } from "./spans.ts";

// Woher ein Prompt kam. Namen für die Oberfläche: web/app/prompts.js (SRC)
export const PROMPT_SRC = ["chat", "start", "answer", "optimize", "merge", "report", "status", "name", "brief", "review", "talk", "job", "mcp", "lead",
  "autonom", "waechter", "webhook", "push", "test", "direct", "script", "old", "points"] as const;
export type PromptSrc = typeof PROMPT_SRC[number];
// system: Systemprompt, user: die Nachricht, every: Zusatz bei jeder Nachricht (everyprompt.ts), assistant: frühere Antwort im Gespräch
export type PromptPart = { k: "system" | "user" | "every" | "assistant"; text: string; vars?: Span[] };
// Was die Stelle, die einen Prompt auslöst, dazu weiß. ask: Text des Nutzers für die Vorschau, wenn er in einer Anleitung steckt.
// auto: ohne Zutun des Nutzers ausgelöst (Mitteilungen, Wächter, geplante Läufe).
export type PromptMeta = { src: PromptSrc; auto?: boolean; pane?: string; project?: string; title?: string; session?: string | null; ask?: string };
// agent: läuft mit der Einrichtung des Nutzers, bekommt also auch den Zusatz bei jeder Nachricht (everyprompt.ts)
export type PromptEntry = PromptMeta & { kind?: string; model?: string; parts: PromptPart[]; at?: number; agent?: boolean };
export type PromptRow = {
  id: number; at: number; src: PromptSrc; auto: boolean; kind: string; model: string; project: string; title: string; pane: string; session: string;
  preview: string; len: number; vars: number; state: "ok" | "run" | "err" | "lost"; err: string; partial: boolean;
};
export type PromptDone = (error?: unknown) => void;

const PREVIEW = 280;
// Claude Code setzt um eingefügten Text (also auch um mehrzeilige Prompts der App) eigene Marken. Für Vorschau und
// Wiederfinden zählen sie nicht, im Text selbst bleiben sie stehen.
const unpaste = (s: string) => s.replace(/<\/?pasted_content id="[^"\n]{1,40}">/g, " ");
export const previewOf = (s: string) => { const t = unpaste(s.slice(0, PREVIEW * 4)).replace(/\s+/g, " ").trim(); return t.length > PREVIEW ? t.slice(0, PREVIEW - 1).trimEnd() + "…" : t; };
// Gleicher Text trotz anderer Umbrüche: nur zum Wiederfinden desselben Prompts im Verlauf des Agents, nie für die Markierung
export const textKey = (s: string) => Bun.hash(unpaste(s).replace(/\s+/g, " ").trim()).toString(36);
// Platzhalter, deren Inhalt der Verlauf eines Agents nicht mehr hergibt
export const hasHoles = (s: string) => /\[Image #\d+\]|\[Pasted (?:text|content)\b[^\]\n]*\]/i.test(s);

export const PROMPT_GROUPS: Record<string, string> = {
  me: "auto = 0", all: "1", chat: "src in ('chat','start','answer','direct','old','autonom','waechter','webhook')", optimize: "src in ('optimize','merge','report')",
  talk: "src = 'talk'", job: "src in ('job','script')", mcp: "src in ('mcp','lead')", ai: "src in ('status','name','brief','review','push','test','points')", auto: "auto = 1",
};
export const PAGE = 50, MAX_PAGE = 200;

export class PromptLog {
  private db: Database;
  // Seit wann die App selbst protokolliert: Älteres kommt nur aus den Verläufen der Agents
  readonly since: number;
  constructor(private file: string, private now: () => number = Date.now) {
    if (file !== ":memory:" && !existsSync(file)) writeFileSync(file, "", { mode: 0o600 });
    if (file !== ":memory:") { try { chmodSync(file, 0o600); } catch {} }
    this.db = new Database(file, { create: true });
    this.db.exec("pragma journal_mode = wal; pragma synchronous = normal; pragma busy_timeout = 2000;");
    this.db.exec(`create table if not exists prompt (id integer primary key autoincrement, at integer not null, src text not null, auto integer not null default 0,
        kind text not null default '', model text not null default '', project text not null default '', title text not null default '', pane text not null default '',
        session text not null default '', preview text not null default '', len integer not null default 0, vars integer not null default 0, state text not null default 'ok',
        err text not null default '', partial integer not null default 0, hash text not null default '', seen integer not null default 0);
      create table if not exists body (id integer primary key, data blob not null);
      create table if not exists meta (k text primary key, val text not null);
      create table if not exists source (file text primary key, off integer not null, mtime real not null);
      create index if not exists prompt_at on prompt (at desc, id desc);
      create index if not exists prompt_hash on prompt (hash, at);`);
    this.db.query("insert or ignore into meta (k, val) values ('since', ?)").run(String(now()));
    this.since = Number((this.db.query("select val from meta where k = 'since'").get() as any)?.val) || now();
    // Beim letzten Mal mitten im Aufruf beendet: ob eine Antwort kam, weiß niemand mehr
    this.db.exec("update prompt set state = 'lost' where state = 'run'");
  }
  close() { this.db.close(); }

  private insert(e: PromptEntry, state: PromptRow["state"], seen: boolean): number {
    const parts = e.parts.filter(p => p.text);
    const main = parts.findLast(p => p.k === "user") || parts[0];
    const len = parts.reduce((n, p) => n + p.text.length, 0), vars = parts.reduce((n, p) => n + (p.vars?.length || 0), 0);
    const data = Bun.deflateSync(Buffer.from(JSON.stringify(parts.map(p => ({ k: p.k, text: p.text, ...(p.vars?.length ? { vars: p.vars } : {}) }))), "utf8"));
    const partial = (e.src === "old" || e.src === "direct" || e.src === "script") && !!main && hasHoles(main.text);
    return this.db.transaction(() => {
      const r = this.db.query("insert into prompt (at, src, auto, kind, model, project, title, pane, session, preview, len, vars, state, partial, hash, seen) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(e.at ?? this.now(), e.src, e.auto ? 1 : 0, e.kind || "", e.model || "", e.project || "", e.title || "", e.pane || "", e.session || "", previewOf(e.ask?.trim() ? e.ask : main?.text || ""),
          len, vars, state, partial ? 1 : 0, main ? textKey(main.text) : "", seen ? 1 : 0);
      const id = Number(r.lastInsertRowid);
      this.db.query("insert into body (id, data) values (?, ?)").run(id, data);
      return id;
    })();
  }
  // Prompt geht raus. done(): angekommen bzw. beantwortet, done(Fehler): gescheitert
  start(e: PromptEntry): PromptDone {
    const id = this.insert(e, "run", false);
    return error => {
      this.db.query("update prompt set state = ?, err = ? where id = ?").run(error === undefined ? "ok" : "err", error === undefined ? "" : String((error as any)?.message || error).slice(0, 500), id);
    };
  }
  add(e: PromptEntry): number { return this.insert(e, "ok", false); }
  // Aus dem Verlauf eines Agents: true = neu. Von der App selbst geschickte stehen schon da (derselbe Text beim selben
  // Agent, höchstens 12 Stunden vorher abgeschickt, so lange kann er beim Agent warten); jeder zählt nur einmal.
  // Verzweigte Sitzungen wiederholen alte Zeilen: gleicher Zeitpunkt und Text ist derselbe Prompt.
  adopt(e: Omit<PromptEntry, "src"> & { at: number; script?: boolean }): boolean {
    const main = e.parts.findLast(p => p.k === "user"); if (!main?.text.trim()) return false;
    const hash = textKey(main.text);
    if (this.db.query("select 1 from prompt where hash = ? and at = ? limit 1").get(hash, e.at)) return false;
    const mine = this.db.query("select id, session from prompt where hash = ? and seen = 0 and src not in ('old','direct','script') and kind = ? and at between ? and ? order by at limit 1")
      .get(hash, e.kind || "", e.at - 12 * 3600_000, e.at + 60_000) as { id: number; session: string } | null;
    if (mine) { this.db.query("update prompt set seen = 1, session = case when session = '' then ? else session end where id = ?").run(e.session || "", mine.id); return false; }
    const { script, ...x } = e;
    this.insert({ ...x, src: script ? "script" : e.at < this.since ? "old" : "direct", auto: !!script }, "ok", true);
    return true;
  }

  // Seite der Liste, Neuestes zuerst. before: Marke der vorigen Seite ("zeit:id")
  page(o: { group?: string; before?: string; limit?: number } = {}): { items: PromptRow[]; next: string | null } {
    const where = PROMPT_GROUPS[o.group || "all"] || "1", limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(o.limit || PAGE)));
    const m = /^(\d+):(\d+)$/.exec(o.before || "");
    const cond = m ? " and (at, id) < (?, ?)" : "";
    const rows = this.db.query("select * from prompt where " + where + cond + " order by at desc, id desc limit ?").all(...(m ? [Number(m[1]), Number(m[2])] : []), limit + 1) as any[];
    const items = rows.slice(0, limit).map(row);
    const last = items[items.length - 1];
    return { items, next: rows.length > limit ? last.at + ":" + last.id : null };
  }
  get(id: number): (PromptRow & { parts: PromptPart[] }) | null {
    const r = this.db.query("select * from prompt where id = ?").get(id) as any;
    const b = r && this.db.query("select data from body where id = ?").get(id) as any;
    if (!r || !b) return null;
    return { ...row(r), parts: JSON.parse(Buffer.from(Bun.inflateSync(b.data)).toString("utf8")) };
  }
  count(): number { return Number((this.db.query("select count(*) as n from prompt").get() as any).n); }

  // Wie weit eine Quelle (Verlaufsdatei, Sitzung) schon gelesen ist
  mark(file: string): { off: number; mtime: number } | null { return this.db.query("select off, mtime from source where file = ?").get(file) as any; }
  setMark(file: string, off: number, mtime: number) { this.db.query("insert into source (file, off, mtime) values (?,?,?) on conflict (file) do update set off = excluded.off, mtime = excluded.mtime").run(file, off, mtime); }
}
const row = (r: any): PromptRow => ({ id: r.id, at: r.at, src: r.src, auto: !!r.auto, kind: r.kind, model: r.model, project: r.project, title: r.title, pane: r.pane, session: r.session,
  preview: r.preview, len: r.len, vars: r.vars, state: r.state, err: r.err, partial: !!r.partial });

// Einmaliger Aufruf: Claude und eigene APIs bekommen Systemprompt und Nachricht getrennt, die übrigen beides als einen Text
export const JOIN = "\n\n";
export const splitsSystem = (provider: string) => provider === "claude" || provider === "openai";
export function askParts(provider: string, system: string, user: string, vars: { system?: Span[]; user?: Span[] } = {}): PromptPart[] {
  if (splitsSystem(provider)) return [{ k: "system", text: system, vars: vars.system }, { k: "user", text: user, vars: vars.user }];
  return [{ k: "user", text: system + JOIN + user, vars: [...(vars.system || []), ...shift(vars.user, system.length + JOIN.length)] }];
}

// ---------- Eine Stelle für alle, die Prompts abschicken ----------
let log: PromptLog | null = null;
let changed: () => void = () => {};
let every: (kind: string, text: string, pane?: string) => string = () => "";
export function usePromptLog(l: PromptLog | null, onChange: () => void = () => {}, everyOf: typeof every = () => "") { log = l; changed = onChange; every = everyOf; }
// Den Zusatz hängt der Hook des Agents selbst an; opencode lädt das Plugin auch bei einmaligen Aufrufen
function withEvery(e: PromptEntry): PromptEntry {
  if (!e.agent && e.kind !== "opencode") return e;
  const text = every(e.kind || "", e.parts.findLast(p => p.k === "user")?.text || "", e.agent ? e.pane : undefined);
  return text ? { ...e, parts: [...e.parts, { k: "every", text }] } : e;
}
export const openPromptLog = (dir: string) => new PromptLog(join(dir, "prompts.db"));
// Ein Fehler beim Protokollieren hält nie einen Prompt auf
export function recordPrompt(e: PromptEntry): PromptDone {
  if (!log) return () => {};
  try {
    const done = log.start(withEvery(e)); changed();
    return error => { try { done(error); changed(); } catch (x) { console.error("Prompt-Verlauf:", x); } };
  } catch (x) { console.error("Prompt-Verlauf:", x); return () => {}; }
}
export async function recorded<T>(e: PromptEntry, run: () => Promise<T>): Promise<T> {
  const done = recordPrompt(e);
  try { const r = await run(); done(); return r; } catch (x) { done(x ?? "Fehler"); throw x; }
}
