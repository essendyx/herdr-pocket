// Eingehende Webhooks: ein anderes System meldet etwas (Uptime Kuma oder beliebiges JSON), ein Agent kümmert sich darum.
//
// Zwei Arten von Meldungen: Ausfälle (down, up) und Ereignisse (alles andere). Ein Ausfall ist ein Vorfall je Dienst, der offen
// bleibt, bis der Dienst wiederkommt; die Wiederkehr geht als Nachricht an seinen Agent. Ein Ereignis ist mit dem Start erledigt.
// Nach der Wartezeit startet ein Agent für alles, was der Webhook gerade offen hat. Grenzen gegen Agentensturm und Schleifen
// stehen in LIMITS. Was der Agent zu lesen bekommt, baut webhooktext.ts, der Inhalt der Meldung ist dabei immer nur Daten.
// Das Token steht nirgends im Klartext, gespeichert ist nur sein SHA-256 (webhooks.json). Zustand: webhook-state.json.
// Dieses Modul kennt herdr nicht, main.ts reicht alles Nötige herein.
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import type { Lang } from "./i18n.ts";
import { parseCostCap, BudgetError } from "./waechter.ts";
import type { Marked } from "./spans.ts";
import { TEMPLATES, fillInstruction, moreText, oneLine, startPrompt, upText } from "./webhooktext.ts";
import type { Level } from "./webhookguard.ts";

export class WebhookError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const MIN = 60_000, HOUR = 60 * MIN;
export const LIMITS = {
  body: 64 * 1024, perMinute: 60, open: 200, log: 200,
  total: 4,               // so viele beschäftigte Webhook-Agents über alle Webhooks
  startsPerDay: 3,        // Agents je Dienst in 24 Stunden
  hookPerDay: 50,         // Agents je Webhook in 24 Stunden, danach warten die Meldungen
  prompt: 20_000,         // Zeichen im Initial-Prompt
  coolMs: 30 * MIN,       // so lange nach einem Start oder Ende gehört ein neuer Ausfall desselben Dienstes zum alten Vorfall
  relatedMs: 10 * MIN,    // so lange nach Start oder Neustart eines Agents gelten weitere Ausfälle als zusammenhängend
  againPerRun: 5,         // so viele weitere Ausfälle bekommt ein Agent nachgereicht
  runTtl: 90 * 24 * HOUR,
};

// ---------- Einstellungen ----------
export type HookKind = "kuma" | "json";
export type Rights = "report" | "fix";
// hook: jeder Werkzeugaufruf geht am Wächter vorbei (Claude), sandbox: nur Lesen ohne Netz, Rest fragt (Codex),
// ask: nur Dateien lesen, jeder Befehl und jedes andere Werkzeug fragt (opencode, eigenes Profil), none: nicht erzwingbar
export type Protection = "hook" | "sandbox" | "ask" | "none";
export type Webhook = {
  id: string; name: string; kind: HookKind; hash: string; on: boolean; project: string;
  engine: string; model: string; effort: string; mode: string;   // leer: Standard der App
 
  costLimit: number | null;   // null: Kostendeckel aus den Einstellungen, 0: keiner
  instruction: string;        // Initial-Prompt, geht mit jeder Meldung an den Agent
  rights: Rights; tools: string[]; unguarded: boolean; delay: number; maxAgents: number; created: number; tokenAt: number;
};
export const DELAYS = [0, 30, 60, 120, 300, 600];
export const MAX_AGENTS = [1, 2, 3];
export const protectionOf = (engine: string, codexContainer: boolean): Protection => (engine === "claude" ? "hook" : engine === "codex" && !codexContainer ? "sandbox" : engine === "opencode" ? "ask" : "none");

export const tokenHash = (t: string) => createHash("sha256").update(t).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
export function tokenOk(h: Webhook | undefined, token: string): boolean {
  // Auch ohne Treffer vergleichen: die Antwortzeit verrät nicht, ob es die Kennung gibt
  const want = Buffer.from(h?.hash || tokenHash(""), "hex"), got = Buffer.from(tokenHash(token), "hex");
  return want.length === got.length && timingSafeEqual(want, got) && !!h?.hash && !!token;
}

export type HookChecks = {
  projects: () => string[]; engines: () => string[]; standard: () => string;   // standard: Agent-Art aus den Vorgaben der App
  protection: (engine: string) => Protection;
  model: (engine: string, model: string, effort: string) => { model: string; effort: string } | string; modes: (engine: string) => string[];
};
const TOOL = /^mcp__[\w-]+__[\w-]*\*?$/;

export function mergeWebhook(b: any, prev: Webhook | undefined, c: HookChecks, lang: Lang, now = Date.now()): Webhook {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new WebhookError(400, "Kein JSON");
  const get = <K extends keyof Webhook>(k: K, d: Webhook[K]): any => (b[k] !== undefined ? b[k] : prev ? prev[k] : d);
  const name = oneLine(get("name", ""), 60), kind = get("kind", "kuma"), project = String(get("project", "")), engine = String(get("engine", ""));
  if (!name) throw new WebhookError(400, "Name fehlt");
  if (kind !== "kuma" && kind !== "json") throw new WebhookError(400, "Unbekannte Vorlage");
  if ((b.project !== undefined || !prev) && !c.projects().includes(project)) throw new WebhookError(400, "Bitte ein Projekt wählen");
  if (engine && (b.engine !== undefined || !prev) && !c.engines().includes(engine)) throw new WebhookError(400, "Dieser Agent ist nicht eingerichtet");
  const same = !!prev && prev.engine === engine;
  let model = String(b.model ?? (same ? prev!.model : "")), effort = String(b.effort ?? (same ? prev!.effort : ""));
  // Ohne feste Agent-Art kommt auch das Modell aus den Vorgaben
  if (!engine) model = effort = "";
  else if (!same || b.model !== undefined || b.effort !== undefined) {
    const r = c.model(engine, model, effort);
    if (typeof r === "string") throw new WebhookError(400, r);
    ({ model, effort } = r);
  }
  const modes = engine ? c.modes(engine) : [], mode = String(b.mode ?? (same ? prev!.mode : modes[0] || ""));
  if ((!same || b.mode !== undefined) && (modes.length ? !modes.includes(mode) : mode)) throw new WebhookError(400, "Dieser Modus geht hier nicht");
  let costLimit: number | null = engine === "claude" || !engine ? get("costLimit", null) : null;
  if ((engine === "claude" || !engine) && b.costLimit !== undefined) {
    try { costLimit = b.costLimit === null || String(b.costLimit).trim() === "" ? null : parseCostCap(b.costLimit); } catch (e) { if (e instanceof BudgetError) throw new WebhookError(400, e.message); throw e; }
  }
  const instruction = String(get("instruction", "")).trim() || TEMPLATES[lang][kind as HookKind];
  if (instruction.length > LIMITS.prompt) throw new WebhookError(400, "Der Initial-Prompt ist zu lang");
  const rights = get("rights", "report");
  if (rights !== "report" && rights !== "fix") throw new WebhookError(400, "Unbekannte Berechtigung");
  const raw = get("tools", []), tools: string[] = [...new Set<string>((Array.isArray(raw) ? raw : String(raw).split(/[\s,;]+/)).map((x: unknown) => String(x).trim()).filter(Boolean))];
  if (tools.length > 50 || tools.some(t => t.length > 120 || !TOOL.test(t))) throw new WebhookError(400, "Zusätzliche Werkzeuge: nur MCP-Werkzeuge wie mcp__server__werkzeug, mehrere mit Komma");
  // Nur prüfen, wenn es darum geht: Pausieren muss immer klappen, auch wenn sich der Agent inzwischen geändert hat
  const asked = !prev || b.engine !== undefined || b.unguarded !== undefined, open = c.protection(engine || c.standard()) === "none";
  const unguarded = asked ? open && get("unguarded", false) === true : prev!.unguarded;
  if (asked && open && !unguarded) throw new WebhookError(400, "Bei diesem Agent kann die App die Rechte nicht erzwingen. Bitte bestätigen oder einen anderen Agent wählen");
  const delay = Number(get("delay", 60)), maxAgents = Number(get("maxAgents", 1));
  if (!DELAYS.includes(delay)) throw new WebhookError(400, "Wartezeit ist ungültig");
  if (!MAX_AGENTS.includes(maxAgents)) throw new WebhookError(400, "Zahl der Agents ist ungültig");
  return { id: prev?.id || randomBytes(6).toString("hex"), name, kind, hash: prev?.hash || "", on: get("on", true) !== false, project, engine, model, effort, mode, costLimit, instruction, rights, tools, unguarded, delay, maxAgents,
    created: prev?.created || now, tokenAt: prev?.tokenAt || now };
}
export function cleanWebhooks(raw: unknown): Webhook[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((h: any) => h && /^[a-f0-9]{12}$/.test(h.id) && /^[a-f0-9]{64}$/.test(h.hash) && typeof h.name === "string" && typeof h.project === "string" && typeof h.engine === "string" && typeof h.instruction === "string")
    // Fehlt etwas oder ist es unbekannt, gilt immer der strengere Wert
    .map((h: any) => ({ id: h.id, name: h.name, kind: h.kind === "json" ? "json" : "kuma", hash: h.hash, on: h.on === true, project: h.project, engine: h.engine, model: String(h.model || ""), effort: String(h.effort || ""), mode: String(h.mode || ""),
      costLimit: typeof h.costLimit === "number" && h.costLimit >= 0 ? h.costLimit : null, instruction: h.instruction, rights: h.rights === "fix" ? "fix" : "report", tools: Array.isArray(h.tools) ? h.tools.filter((t: any) => typeof t === "string" && TOOL.test(t)) : [],
      unguarded: h.unguarded === true, delay: DELAYS.includes(h.delay) ? h.delay : 60, maxAgents: MAX_AGENTS.includes(h.maxAgents) ? h.maxAgents : 1, created: Number(h.created) || 0, tokenAt: Number(h.tokenAt) || 0 }));
}

// ---------- Agent, Modell und Modus für einen Start ----------
export type Gone = { what: "engine" | "rights" | "model" | "effort" | "mode"; value: string };
export type Picked = { engine: string; model: string; effort: string; mode: string; costLimit: number | null; unguarded: boolean; protection: Protection; gone: Gone[] };
type PickOf = Pick<Webhook, "engine" | "model" | "effort" | "mode" | "costLimit" | "unguarded">;
// Was von der Wahl heute noch geht; der Rest weicht auf den Standard aus und steht in gone. null: kein Agent eingerichtet, den der
// Webhook nutzen darf. Ein Agent, dessen Rechte sich nicht erzwingen lassen, läuft nur mit der Bestätigung für genau diese Wahl.
export function resolveAgent(h: PickOf, c: Pick<HookChecks, "engines" | "standard" | "protection" | "model" | "modes">): Picked | null {
  const engines = c.engines(), std = c.standard(), gone: Gone[] = [], first = h.engine || std;
  const may = (e: string) => engines.includes(e) && (c.protection(e) !== "none" || (h.unguarded && e === first));
  const engine = [first, std, ...engines].find(may);
  if (!engine) return null;
  if (engine !== first) gone.push({ what: engines.includes(first) ? "rights" : "engine", value: first });
  const kept = !!h.engine && engine === h.engine, modes = c.modes(engine);
  let model = kept ? h.model : "", effort = kept ? h.effort : "", mode = kept ? h.mode : "";
  if (typeof c.model(engine, model, effort) === "string") {
    if (typeof c.model(engine, model, "") !== "string") gone.push({ what: "effort", value: effort });
    else { gone.push({ what: "model", value: model }); model = ""; }
    effort = "";
  }
  if (!modes.includes(mode)) { if (mode && modes.length) gone.push({ what: "mode", value: mode }); mode = modes[0] || ""; }
  return { engine, model, effort, mode, costLimit: engine === "claude" ? h.costLimit : null, unguarded: h.unguarded && engine === first, protection: c.protection(engine), gone };
}
const AGENT: Record<string, string> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "OpenCode" };
export function goneText(p: Pick<Picked, "engine" | "gone">, lang: Lang): string {
  const en = lang === "en", name = (e: string) => AGENT[e] || e;
  return p.gone.map(g => {
    const x = g.what === "engine" || g.what === "rights" ? name(g.value) : g.value;
    if (g.what === "engine") return en ? x + " is not set up any more, " + name(p.engine) + " is used instead." : x + " ist nicht mehr eingerichtet, stattdessen läuft " + name(p.engine) + ".";
    if (g.what === "rights") return en ? "The permissions cannot be enforced for " + x + ", " + name(p.engine) + " is used instead." : "Bei " + x + " lassen sich die Rechte nicht erzwingen, stattdessen läuft " + name(p.engine) + ".";
    if (g.what === "model") return en ? "The model " + x + " is not available any more, the default model is used." : "Das Modell " + x + " gibt es nicht mehr, es gilt das Standardmodell.";
    return g.what === "effort" ? (en ? "The model does not know the effort " + x + " any more, its default is used." : "Den Effort " + x + " kennt das Modell nicht mehr, es gilt dessen Vorgabe.") : en ? "The mode " + x + " does not exist any more, the default is used." : "Den Modus " + x + " gibt es nicht mehr, es gilt die Vorgabe.";
  }).join(" ");
}

// ---------- Meldungen lesen ----------
// event: allgemeine Meldung ohne Ausfall. data: Inhalt einer allgemeinen Meldung, bei Kuma nie (siehe dort)
export type Report = { event: "down" | "up" | "event" | "info"; key: string; service: string; url: string; host: string; type: string; msg: string; data?: unknown };
// Nur Adresse und Pfad: Anmeldung und Parameter können Zugangsdaten enthalten
function cleanUrl(x: unknown): { url: string; host: string } {
  try { const u = new URL(String(x || "")); if (/^https?:$/.test(u.protocol) && u.hostname) return { url: oneLine(u.origin + u.pathname, 300), host: u.hostname }; } catch {}
  return { url: "", host: "" };
}
const hostName = (x: unknown) => { const h = oneLine(x, 200); return /^[\w.:-]+$/.test(h) ? h : ""; };

// Uptime Kuma, Benachrichtigung vom Typ Webhook (application/json): { heartbeat, monitor, msg }. Im Monitor stehen auch
// Zugangsdaten des Monitors (Passwörter, Verbindungszeichenfolgen), übernommen werden nur die Felder hier.
export function parseKuma(b: any): Report {
  if (!b || typeof b !== "object" || Array.isArray(b) || !("msg" in b || "heartbeat" in b)) throw new WebhookError(400, "Das ist keine Meldung von Uptime Kuma");
  const hb = b.heartbeat, m = b.monitor, info: Report = { event: "info", key: "", service: oneLine(m?.name, 120), url: "", host: "", type: "", msg: oneLine(b.msg, 500) };
  // Test aus Kuma und Hinweise auf ablaufende Zertifikate kommen ohne Status
  if (!hb || typeof hb !== "object" || !m || typeof m !== "object") return info;
  const id = oneLine(m.id ?? hb.monitorID ?? hb.monitor_id, 40);
  if (!id || !info.service) throw new WebhookError(400, "In der Meldung fehlt der Dienst");
  const status = Number(hb.status), u = cleanUrl(m.url);
  return { event: status === 0 ? "down" : status === 1 ? "up" : "info", key: "kuma:" + id, service: info.service, url: u.url, host: u.host || hostName(m.hostname), type: oneLine(m.type, 40), msg: oneLine(hb.msg || b.msg, 500) };
}
// Allgemein: beliebiges JSON. Mit "service" und "status": "down" oder "up" gilt es als Ausfall und Wiederkehr, sonst als Ereignis.
const LABEL = ["title", "subject", "service", "name", "event", "action", "type"];
export function parseGeneric(b: any): Report {
  if (!b || typeof b !== "object") throw new WebhookError(400, "Die Meldung muss ein JSON-Objekt sein");
  const data = shrink(b), str = (x: unknown, n: number) => (typeof x === "string" || typeof x === "number" ? oneLine(x, n) : "");
  const service = str(b.service, 120), status = str(b.status, 20).toLowerCase(), u = cleanUrl(b.url), id = str(b.id, 80);
  const base = { url: u.url, host: u.host || hostName(typeof b.host === "string" ? b.host : ""), type: str(b.type, 40), msg: str(b.message, 500), data };
  if (service && (status === "down" || status === "up")) return { event: status, key: "json:" + (id || service.toLowerCase()), service, ...base };
  // Dieselbe Meldung noch einmal, solange die erste wartet, ist eine Wiederholung des Absenders
  return { event: "event", key: "event:" + createHash("sha256").update(JSON.stringify(b)).digest("hex").slice(0, 24), service: LABEL.map(k => str(b[k], 80)).find(Boolean) || "JSON", ...base };
}
// Große Meldungen kürzen, bevor sie im Zustand liegen: erst lange Texte und Listen, dann ganze Zweige
const KEEP = 16_000;
export function shrink(x: unknown): unknown {
  const cutAt = (x: any, str: number, items: number, depth: number): unknown => {
    if (typeof x === "string") return x.length > str ? x.slice(0, str) + "…" : x;
    if (!x || typeof x !== "object") return x;
    if (depth <= 0) return "…";
    if (Array.isArray(x)) return [...x.slice(0, items).map(y => cutAt(y, str, items, depth - 1)), ...(x.length > items ? ["…"] : [])];
    const e = Object.entries(x);
    return Object.fromEntries([...e.slice(0, items * 3).map(([k, y]) => [k.slice(0, 120), cutAt(y, str, items, depth - 1)]), ...(e.length > items * 3 ? [["…", "…"]] : [])]);
  };
  for (const [str, items, depth] of [[4000, 50, 10], [1000, 20, 6], [200, 10, 4], [80, 5, 2]]) { const y = cutAt(x, str, items, depth); if (JSON.stringify(y).length <= KEEP) return y; }
  return cutAt(x, 80, 5, 1);
}
export const parseReport = (kind: HookKind, b: unknown): Report => (kind === "kuma" ? parseKuma(b) : parseGeneric(b));

// ---------- Vorfälle ----------
export type Incident = { hook: string; key: string; status: "down" | "event"; service: string; url: string; host: string; type: string; msg: string; data?: unknown; since: number; n: number; due: number; state: "wait" | "agent" | "none"; run?: string; test?: boolean; told?: boolean };

// Beispielmeldungen für die Vorschau, die von Kuma so aufgebaut wie die echten
export const SAMPLES = {
  kuma: (up: boolean) => ({ heartbeat: { monitorID: 1, status: up ? 1 : 0, msg: up ? "200 - OK" : "connect ECONNREFUSED 10.0.0.5:8080" }, monitor: { id: 1, name: "Shop", type: "http", url: "http://10.0.0.5:8080/health" }, msg: "[Shop]" }),
  json: { title: "Backup fehlgeschlagen", host: "nas", message: "Kein Platz mehr auf dem Ziel", job: { name: "taeglich", dauer: 312 } },
};
// protection bekommt die gewählte Agent-Art, leer für den Standard der App. Was der Agent mit diesen (auch noch nicht gespeicherten) Einstellungen bei einer Beispielmeldung bekäme
export function previewHook(b: any, protection: (engine: string) => Protection, lang: Lang, now = Date.now()) {
  const kind: HookKind = b?.kind === "json" ? "json" : "kuma", instruction = String(b?.instruction ?? "").trim() || TEMPLATES[lang][kind];
  if (instruction.length > LIMITS.prompt) throw new WebhookError(400, "Der Initial-Prompt ist zu lang");
  const h = { name: oneLine(b?.name, 60) || "Webhook", kind, instruction, rights: b?.rights === "fix" ? "fix" : "report" } as Webhook;
  const r = parseReport(kind, b?.sample !== undefined ? b.sample : kind === "kuma" ? SAMPLES.kuma(b?.up === true) : SAMPLES.json);
  if (r.event === "info") return { event: r.event, text: "", vars: [], missing: [] };
  const i: Incident = { ...r, status: r.event === "event" ? "event" : "down", hook: "", since: r.event === "up" ? now - 5 * MIN : now, n: 1, due: now, state: "wait" };
  const m = r.event === "up" ? upText(h, i, r, now, lang) : startPrompt(h, [i], protection(String(b?.engine || "")), lang);
  return { event: r.event, text: m.text, vars: m.vars, missing: fillInstruction(instruction, [{ ...i, status: r.event }], h.name, lang).missing };
}

// ---------- Verlauf ----------
// down: Ausfall, n mal gemeldet. event: anderes Ereignis. flap: vor dem Start wieder da. up: wieder da. told: Nachricht an den Agent. wait: kein Agent frei
export type EventKind = "down" | "event" | "up" | "flap" | "info" | "test" | "paused" | "agent" | "agent-failed" | "fallback" | "told" | "wait" | "limit" | "lift";
export type HookEvent = { at: number; hook: string; kind: EventKind; service?: string; msg?: string; run?: string; n?: number };

// ---------- Ablauf ----------
export type Run = { id: string; hook: string; pane: string; dir: string; engine: string; sids: string[]; at: number; touched: number; level: Level; protection: Protection; hosts: string[]; tools: string[]; again: number };
export type HookState = { incidents: Incident[]; runs: Run[]; log: HookEvent[]; starts: Record<string, number[]>; closed: Record<string, { at: number; run: string }>;
  notes: Record<string, string> };   // je Webhook die schon gemeldete Ausweichlösung
export const cleanState = (s: any): HookState => ({ incidents: Array.isArray(s?.incidents) ? s.incidents : [], runs: Array.isArray(s?.runs) ? s.runs : [], log: Array.isArray(s?.log) ? s.log : [], starts: s?.starts && typeof s.starts === "object" ? s.starts : {}, closed: s?.closed && typeof s.closed === "object" ? s.closed : {}, notes: s?.notes && typeof s.notes === "object" ? s.notes : {} });
export type Live = "busy" | "idle" | "gone";
export type HookDeps = {
  hooks: () => Webhook[]; state: HookState; save: (s: HookState) => void;
  start: (h: Webhook, run: Run, prompt: Marked, title: string) => Promise<{ pane: string; dir: string }>;
  send: (run: Run, text: Marked) => Promise<boolean>;   // false: den Agent gibt es nicht mehr
  live: (run: Run) => Live;
  guard: (run: Run) => void;                            // Wächterdatei schreiben (Stufe, Adressen, Werkzeuge)
  restarts: (run: Run) => number[];                     // Zeitpunkte der Neustarts dieses Agents
  resolve: (h: Webhook) => Picked | null;               // womit der Webhook jetzt startet (resolveAgent)
  ready: () => boolean; full: () => boolean;            // full: Grenze laufender Agents der App erreicht
  notify: (title: string, body: string) => void;
  lang: () => Lang; changed?: () => void; now?: () => number;
};

export class Webhooks {
  state: HookState;
  private busy = false;
  private outbox = new Map<string, Marked[]>();
  private opening = new Map<string, Run>();
  private rate = new Map<string, number[]>();
  constructor(private d: HookDeps) {
    this.state = d.state;
    // Beim letzten Mal mitten im Start beendet: ob der Agent läuft, weiß niemand. Kein zweiter Versuch, sonst liefen zwei.
    for (const r of this.state.runs.filter(r => !r.pane)) for (const i of this.state.incidents) if (i.run === r.id) { i.state = "none"; delete i.run; this.log(i.hook, "agent-failed", { service: i.service }); }
    this.state.runs = this.state.runs.filter(r => r.pane);
    this.settle();
  }
  // Ereignisse und Tests sind mit dem Start (oder seinem Scheitern) erledigt, Ausfälle erst mit der Wiederkehr
  private settle() { this.state.incidents = this.state.incidents.filter(i => i.state === "wait" || (i.status !== "event" && !i.test) || (i.state === "agent" && !this.run(i.run)?.pane)); }
  private now() { return (this.d.now || Date.now)(); }
  private save() { this.d.save(this.state); this.d.changed?.(); }
  private log(hook: string, kind: EventKind, more: Partial<HookEvent> = {}) { this.state.log = [{ at: this.now(), hook, kind, ...more }, ...this.state.log].slice(0, LIMITS.log); }
  private en() { return this.d.lang() === "en"; }
  live(r: Run) { return this.d.live(r); }
  run(id?: string) { return id ? this.state.runs.find(r => r.id === id) : undefined; }

  // Zu viele Meldungen in einer Minute
  limited(id: string): boolean {
    const t = this.now(), l = (this.rate.get(id) || []).filter(x => t - x < MIN);
    this.rate.set(id, l);
    if (l.length >= LIMITS.perMinute) return true;
    l.push(t); return false;
  }

  receive(h: Webhook, r: Report): "ok" | "ignored" {
    const now = this.now(), i = this.state.incidents.find(x => x.hook === h.id && x.key === r.key);
    if (r.event === "info") { this.log(h.id, "info", { service: r.service, msg: r.msg }); this.save(); return "ignored"; }
    // Pausiert: Wiederkehr eines offenen Vorfalls zählt trotzdem, sonst bliebe er für immer offen
    if (!h.on && !(r.event === "up" && i)) { this.log(h.id, "paused", { service: r.service, msg: r.msg }); this.save(); return "ignored"; }
    if (r.event !== "up") {
      if (i && (r.event === "down" || i.state === "wait")) {
        i.n++; i.msg = r.msg || i.msg; if (r.data !== undefined) i.data = r.data;
        const e = this.state.log.find(e => e.hook === h.id && e.kind === r.event && e.service === i.service); if (e) e.n = i.n;
        this.save(); return "ok";
      }
      if (this.state.incidents.filter(x => x.hook === h.id).length >= LIMITS.open) throw new WebhookError(429, "Zu viele offene Meldungen");
      this.state.incidents.push({ hook: h.id, key: r.key, status: r.event, service: r.service, url: r.url, host: r.host, type: r.type, msg: r.msg, ...(r.data !== undefined ? { data: r.data } : {}), since: now, n: 1, due: now + h.delay * 1000, state: "wait" });
      this.log(h.id, r.event, { service: r.service, msg: r.msg }); this.save();
      return "ok";
    }
    if (!i) { this.log(h.id, "up", { service: r.service, msg: r.msg }); this.save(); return "ok"; }
    this.state.incidents = this.state.incidents.filter(x => x !== i);
    const run = this.run(i.run);
    if (i.state === "wait") this.log(h.id, "flap", { service: i.service, msg: r.msg });
    else {
      this.log(h.id, "up", { service: i.service, msg: r.msg });
      if (run) { this.state.closed[h.id + "|" + i.key] = { at: now, run: run.id }; void this.tell(run, upText(h, i, r, now, this.d.lang()), h.id, i.service); }
    }
    this.save();
    return "ok";
  }

  // Nachricht an den Agent; solange er noch startet, danach
  private async tell(run: Run, text: Marked, hook: string, service: string) {
    if (!run.pane) { this.outbox.set(run.id, [...(this.outbox.get(run.id) || []), text]); return; }
    run.touched = this.now();
    const ok = await this.d.send(run, text).catch(e => { console.error("Webhook, Nachricht:", e?.message || e); return false; });
    if (ok) this.log(hook, "told", { service, run: run.id });
    this.save();
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.prune();
      if (!this.d.ready()) return;
      for (const h of this.d.hooks()) await this.fire(h);
    } finally { this.busy = false; }
  }
  private prune() {
    const now = this.now(), s = this.state, n = s.runs.length, day = 24 * HOUR;
    s.runs = s.runs.filter(r => now - r.touched < LIMITS.runTtl || s.incidents.some(i => i.run === r.id));
    for (const [k, l] of Object.entries(s.starts)) { const x = l.filter(t => now - t < day); if (x.length) s.starts[k] = x; else delete s.starts[k]; }
    for (const [k, c] of Object.entries(s.closed)) if (now - c.at > day) delete s.closed[k];
    const ids = new Set(this.d.hooks().map(h => h.id)), was = s.incidents.length;
    s.incidents = s.incidents.filter(i => ids.has(i.hook));
    if (n !== s.runs.length || was !== s.incidents.length) this.save();
  }

  private async fire(h: Webhook) {
    const now = this.now(), waiting = this.state.incidents.filter(i => i.hook === h.id && i.state === "wait");
    // Ist einer fällig, kommen alle mit, die gerade offen sind: ein Agent statt vieler
    if (!waiting.some(i => i.due <= now) || (!h.on && !waiting.some(i => i.test))) return;
    const lang = this.d.lang(), fresh: Incident[] = [], join = new Map<Run, { why: "again" | "restart" | "more"; list: Incident[] }>();
    const add = (run: Run, why: "again" | "restart" | "more", i: Incident) => { const j = join.get(run) || { why, list: [] }; j.list.push(i); join.set(run, j); };
    const alive = this.state.runs.filter(r => r.pane && this.d.live(r) !== "gone").sort((a, b) => b.at - a.at);
    const recent = (r: Run) => this.d.restarts(r).some(t => now - t < LIMITS.relatedMs);
    for (const i of waiting) {
      // Ereignisse hängen nicht zusammen: jedes Bündel bekommt seinen eigenen Agent
      if (i.test || i.status === "event") { fresh.push(i); continue; }
      const k = h.id + "|" + i.key, last = this.state.closed[k], old = last && now - last.at < LIMITS.coolMs ? alive.find(r => r.id === last.run) : undefined;
      const near = alive.find(recent) || alive.find(r => r.hook === h.id && this.d.live(r) === "busy" && now - r.at < LIMITS.relatedMs);
      const to = old || near, starts = this.state.starts[k] || [];
      if (to && to.again < LIMITS.againPerRun) add(to, old ? "again" : recent(to) ? "restart" : "more", i);
      else if (to || starts.length >= LIMITS.startsPerDay || starts.some(t => now - t < LIMITS.coolMs)) {
        i.state = "none"; this.log(h.id, "limit", { service: i.service });
        this.d.notify(this.en() ? i.service + " is down again" : i.service + " ist wieder ausgefallen", this.en() ? "No further agent, several already looked into it." : "Kein weiterer Agent, es war schon einer oder mehrere daran.");
      } else fresh.push(i);
    }
    for (const [run, j] of join) {
      run.again++; run.hosts = [...new Set([...run.hosts, ...j.list.map(i => i.host).filter(Boolean)])].slice(0, 100);
      for (const i of j.list) { i.state = "agent"; i.run = run.id; }
      this.d.guard(run); this.save();
      await this.tell(run, moreText(h, j.list, j.why, lang), h.id, names(j.list));
    }
    if (!fresh.length) { this.save(); return; }
    const busy = alive.filter(r => this.d.live(r) === "busy");
    const spent = (this.state.starts["hook|" + h.id] || []).length >= LIMITS.hookPerDay;
    if (spent || busy.filter(r => r.hook === h.id).length >= h.maxAgents || busy.length >= LIMITS.total || this.d.full()) {
      const untold = fresh.filter(i => !i.told);
      if (untold.length) {
        for (const i of untold) i.told = true;
        this.log(h.id, "wait", { service: names(untold) }); this.save();
        if (spent) this.d.notify(this.what(h, untold), this.en() ? "This webhook has used up its agents for 24 hours, the messages wait." : "Dieser Webhook hat seine Agents für 24 Stunden verbraucht, die Meldungen warten.");
        else this.d.notify(this.what(h, untold), this.en() ? "No agent is free, one starts as soon as another is done." : "Gerade ist kein Agent frei, einer startet, sobald ein anderer fertig ist.");
      }
      return;
    }
    const use = this.d.resolve(h);
    if (use) { await this.launch(h, fresh, use); return; }
    // Kein Agent, den der Webhook nutzen darf: die Meldungen bleiben liegen, bis es wieder einen gibt
    const msg = this.en() ? "No agent is set up that this webhook may use. The messages wait, please check the webhook." : "Es ist kein Agent eingerichtet, den dieser Webhook nutzen darf. Die Meldungen warten, bitte den Webhook prüfen.";
    if (fresh.some(i => i.test)) { this.state.incidents = this.state.incidents.filter(i => !fresh.includes(i) || !i.test); this.log(h.id, "agent-failed", { msg }); }
    if (this.state.notes[h.id] !== "none") { this.state.notes[h.id] = "none"; this.log(h.id, "wait", { service: names(fresh), msg }); this.d.notify("Webhook " + h.name, msg); }
    this.save();
  }
  // Ausweichlösung: im Verlauf bei jedem Start, als Push nur einmal, solange sich nichts daran ändert
  private note(h: Webhook, use: Picked) {
    const sig = JSON.stringify([use.engine, use.gone]), msg = goneText(use, this.d.lang());
    if (!use.gone.length) { delete this.state.notes[h.id]; return; }
    this.log(h.id, "fallback", { msg });
    if (this.state.notes[h.id] === sig) return;
    this.state.notes[h.id] = sig;
    this.d.notify("Webhook " + h.name, msg + (this.en() ? " The message was handled, please choose again in the webhook." : " Die Meldung ist bearbeitet, bitte im Webhook neu wählen."));
  }

  // Überschrift einer Mitteilung
  private what(h: Webhook, l: Incident[]) { return l.some(i => i.status === "down") ? names(l) + (this.en() ? ": down" : ": ausgefallen") : h.name + ": " + names(l); }

  private async launch(h: Webhook, list: Incident[], use: Picked) {
    const now = this.now(), lang = this.d.lang(), { protection, engine } = use;
    const run: Run = { id: randomBytes(6).toString("hex"), hook: h.id, pane: "", dir: "", engine, sids: [], at: now, touched: now, level: h.rights, protection, hosts: [...new Set(list.map(i => i.host).filter(Boolean))], tools: h.tools, again: 0 };
    // Erst merken, dann starten: auch nach einem Absturz gibt es nie zwei Agents zum selben Ausfall
    this.state.runs.push(run);
    if (list.some(i => !i.test)) (this.state.starts["hook|" + h.id] ||= []).push(now);
    for (const i of list) { i.state = "agent"; i.run = run.id; if (i.status === "down" && !i.test) (this.state.starts[h.id + "|" + i.key] ||= []).push(now); }
    this.save();
    const title = (list.some(i => i.status === "down") ? (this.en() ? "Outage: " : "Ausfall: ") : h.name + ": ") + names(list);
    try {
      // Die Bestätigung gilt nur, solange der Agent wirklich nicht zu begrenzen ist, und umgekehrt
      if (protection === "none" && !use.unguarded) throw new Error("Bei diesem Agent kann die App die Rechte nicht erzwingen");
      this.d.guard(run);
      const r = await this.d.start({ ...h, engine, model: use.model, effort: use.effort, mode: use.mode, costLimit: use.costLimit }, run, startPrompt(h, list, protection, lang), title.slice(0, 70));
      run.pane = r.pane; run.dir = r.dir; run.touched = this.now(); this.opening.delete(r.pane);
      this.log(h.id, "agent", { service: names(list), run: run.id });
      this.note(h, use);
      this.settle();
      this.save();
      const box = this.outbox.get(run.id) || []; this.outbox.delete(run.id);
      for (const t of box) await this.tell(run, t, h.id, names(list));
    } catch (e: any) {
      const msg = String(e?.message || e).slice(0, 300);
      this.outbox.delete(run.id);
      this.state.runs = this.state.runs.filter(r => r !== run);
      for (const i of this.state.incidents) if (i.run === run.id) { i.state = "none"; delete i.run; }
      this.settle();
      this.log(h.id, "agent-failed", { service: names(list), msg }); this.save();
      this.d.notify(this.what(h, list), (this.en() ? "The agent could not be started: " : "Der Agent ließ sich nicht starten: ") + msg.slice(0, 150));
    }
  }

  // Eingang prüfen, ohne Agent, oder ein kurzer Probelauf mit Agent (auch bei pausiertem Webhook)
  test(h: Webhook, withAgent: boolean) {
    const now = this.now(), service = this.en() ? "Test service" : "Testdienst";
    if (withAgent) {
      if (this.state.incidents.some(i => i.hook === h.id && i.test)) throw new WebhookError(409, "Ein Test läuft schon");
      this.state.incidents.push({ hook: h.id, key: "test:" + now, status: "down", service, url: "", host: "", type: "test", msg: "Test", since: now, n: 1, due: now, state: "wait", test: true });
    }
    this.log(h.id, "test", { service }); this.save();
    if (withAgent) void this.tick().catch(e => console.error("Webhook:", e?.message || e));
  }
  // Der Nutzer lockert "nur untersuchen" für diesen einen Agent: Änderungen fragen dann, statt abgelehnt zu werden
  lift(id: string) {
    const r = this.run(id);
    if (!r || r.protection !== "hook") throw new WebhookError(404, "Diesen Agent gibt es nicht mehr");
    if (r.level !== "report") return;
    r.level = "ask"; this.d.guard(r); this.log(r.hook, "lift", { run: r.id }); this.save();
  }
  removed(id: string) { this.state.incidents = this.state.incidents.filter(i => i.hook !== id); this.state.log = this.state.log.filter(e => e.hook !== id); delete this.state.starts["hook|" + id]; delete this.state.notes[id]; this.rate.delete(id); this.save(); }

  // ---------- Zuordnung Agent und Wächter ----------
  // Neues Fenster: herdr vergibt Nummern wieder, ein früherer Webhook-Agent mit dieser Nummer gehört nicht mehr dazu
  // run: der Agent, der gerade in diesem Fenster startet
  opened(pane: string, run?: Run) {
    let hit = false;
    for (const r of this.state.runs) if (r.pane === pane) { r.pane = "-"; hit = true; }
    if (run) this.opening.set(pane, run); else this.opening.delete(pane);
    if (hit) this.save();
  }
  // Sitzungen der Agents merken (auch nach /clear), damit der Wächter beim Fortsetzen wieder dabei ist
  seen(agents: { id: string; sessionId: string | null; cwd: string; home?: string }[]) {
    let dirty = false;
    for (const r of this.state.runs) {
      if (!r.pane) continue;
      const a = agents.find(x => x.id === r.pane && (x.home || x.cwd) === r.dir) || agents.find(x => !!x.sessionId && r.sids.includes(x.sessionId));
      if (!a) continue;
      if (a.sessionId && !r.sids.includes(a.sessionId)) { r.sids.push(a.sessionId); dirty = true; }
      // Schlafen gelegt und in einem anderen Fenster fortgesetzt
      if (r.pane !== a.id) { r.pane = a.id; dirty = true; }
    }
    if (dirty) this.save();
  }
  forStart(pane: string, args: string[]): Run | undefined {
    return this.state.runs.find(r => r.sids.some(s => args.includes(s))) || this.opening.get(pane) || this.state.runs.find(r => r.pane === pane);
  }
}
const names = (l: { service: string }[]) => { const n = l.map(i => i.service); return n.length > 3 ? n.slice(0, 3).join(", ") + " +" + (n.length - 3) : n.join(", "); };
