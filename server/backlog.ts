// Aufgaben-Backlog: Ideen unterwegs sammeln und später als Agent starten. Eine Liste in backlog.json im Zustandsordner,
// atomar geschrieben, Reihenfolge wie vom Nutzer sortiert. Agents legen über den MCP-Server herdr Folgeaufgaben ab.
import { readFileSync } from "fs";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";

export const BACKLOG_FILE = "backlog.json";
export const BACKLOG_KINDS = ["claude", "codex", "agy", "opencode"];
const MAX_ITEMS = 500, MAX_TEXT = 20_000, MAX_BY = 80;
// Wie Projektordner unter dem Projektordner (projects.ts): einfache Namen, nie Pfade
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PANE = /^[\w:.-]{1,40}$/;

export type BacklogItem = {
  id: string;
  text: string;
  project: string;        // Projektordner oder leer
  kind: string;           // Agent-Art (claude, codex, agy, opencode) oder leer
  created: number;
  done: number | null;    // abgehakt am
  started: { pane: string; at: number } | null;   // als Agent gestartet
  by?: string;            // von einem Agent abgelegt: dessen Projekt
};

export class BacklogError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
export const cleanText = (v: unknown) => str(v).replace(/\r\n?/g, "\n").replace(/^\s*\n|\s+$/g, "").slice(0, MAX_TEXT);
export const cleanProject = (v: unknown) => { const s = str(v).trim(); return PROJECT.test(s) ? s : ""; };
export const cleanKind = (v: unknown) => { const s = str(v).trim(); return BACKLOG_KINDS.includes(s) ? s : ""; };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : null);
function cleanStarted(v: any): BacklogItem["started"] {
  if (!v || typeof v !== "object" || !PANE.test(str(v.pane))) return null;
  return { pane: str(v.pane), at: num(v.at) ?? Date.now() };
}

// Gelesene oder importierte Liste: nur gültige Einträge, IDs eindeutig, höchstens MAX_ITEMS
export function cleanBacklog(raw: unknown, now = Date.now()): BacklogItem[] {
  if (!Array.isArray(raw)) return [];
  const out: BacklogItem[] = [], ids = new Set<string>();
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const o = x as any, text = cleanText(o.text);
    if (!text.trim()) continue;
    let id = str(o.id);
    if (!/^[\w-]{1,40}$/.test(id) || ids.has(id)) id = newId();
    ids.add(id);
    const by = str(o.by).replace(/\s+/g, " ").trim().slice(0, MAX_BY);
    out.push({ id, text, project: cleanProject(o.project), kind: cleanKind(o.kind), created: num(o.created) ?? now, done: num(o.done), started: cleanStarted(o.started), ...(by ? { by } : {}) });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);

export class Backlog {
  items: BacklogItem[];
  constructor(private dir: string, private onChange: () => void = () => {}, private now = () => Date.now()) {
    let raw: unknown = [];
    try { raw = JSON.parse(readFileSync(join(dir, BACKLOG_FILE), "utf8")); } catch {}
    this.items = cleanBacklog(raw, this.now());
  }
  private save() {
    writeAtomic(join(this.dir, BACKLOG_FILE), JSON.stringify(this.items), 0o600, true);
    this.onChange();
  }
  private find(id: string): BacklogItem {
    const x = this.items.find(i => i.id === id);
    if (!x) throw new BacklogError(404, "Eintrag nicht gefunden");
    return x;
  }
  list(): BacklogItem[] { return this.items; }
  // Neue Einträge oben: das zuletzt Gedachte steht zuerst da
  add(b: { text?: unknown; project?: unknown; kind?: unknown; by?: unknown }): BacklogItem {
    const text = cleanText(b.text);
    if (!text.trim()) throw new BacklogError(400, "Text fehlt");
    if (this.items.length >= MAX_ITEMS) throw new BacklogError(409, "Backlog ist voll, erst erledigte Einträge löschen");
    const by = str(b.by).replace(/\s+/g, " ").trim().slice(0, MAX_BY);
    const item: BacklogItem = { id: newId(), text, project: cleanProject(b.project), kind: cleanKind(b.kind), created: this.now(), done: null, started: null, ...(by ? { by } : {}) };
    this.items.unshift(item);
    this.save();
    return item;
  }
  // Teiländerung: nur übergebene Felder. done true/false hakt ab oder holt zurück, started { pane } verknüpft den Agent.
  update(id: string, b: any): BacklogItem {
    const x = this.find(id);
    if (b.text !== undefined) { const t = cleanText(b.text); if (!t.trim()) throw new BacklogError(400, "Text fehlt"); x.text = t; }
    if (b.project !== undefined) x.project = cleanProject(b.project);
    if (b.kind !== undefined) x.kind = cleanKind(b.kind);
    if (b.done !== undefined) x.done = b.done ? (x.done ?? this.now()) : null;
    if (b.started !== undefined) {
      if (b.started === null) x.started = null;
      else { const s = cleanStarted({ pane: b.started?.pane, at: this.now() }); if (!s) throw new BacklogError(400, "Agent ungültig"); x.started = s; }
    }
    this.save();
    return x;
  }
  remove(id: string): { item: BacklogItem; index: number } {
    const index = this.items.findIndex(i => i.id === id);
    if (index < 0) throw new BacklogError(404, "Eintrag nicht gefunden");
    const [item] = this.items.splice(index, 1);
    this.save();
    return { item, index };
  }
  // Rückgängig nach dem Löschen: an die alte Stelle zurück (gibt es die ID schon wieder, nichts tun)
  restore(raw: unknown, index: unknown): BacklogItem {
    const [item] = cleanBacklog([raw], this.now());
    if (!item) throw new BacklogError(400, "Eintrag ungültig");
    const had = this.items.find(i => i.id === item.id);
    if (had) return had;
    if (this.items.length >= MAX_ITEMS) throw new BacklogError(409, "Backlog ist voll, erst erledigte Einträge löschen");
    const i = typeof index === "number" && Number.isInteger(index) ? Math.max(0, Math.min(this.items.length, index)) : 0;
    this.items.splice(i, 0, item);
    this.save();
    return item;
  }
  // Neue Reihenfolge: die genannten IDs in dieser Folge, nicht genannte (z. B. gerade von einem anderen Gerät
  // angelegte) behalten ihren Platz relativ zueinander und kommen davor
  order(ids: unknown): void {
    if (!Array.isArray(ids)) throw new BacklogError(400, "Reihenfolge ungültig");
    const want = ids.map(str), pos = new Map(want.map((id, i) => [id, i]));
    const known = this.items.filter(i => pos.has(i.id)).sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
    const rest = this.items.filter(i => !pos.has(i.id));
    const next = [...rest, ...known];
    if (next.every((x, i) => x === this.items[i])) return;
    this.items = next;
    this.save();
  }
}
