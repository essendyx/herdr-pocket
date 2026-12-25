// Hänger-Wächter und Budget je Agent.
//
// Hänger: Ein Agent steht auf "arbeitet", aber weder sein Verlauf noch der Bildschirm ändern sich. Maßgeblich ist ein
// Fingerabdruck aus Änderungszeit des Verlaufs und Bildschirminhalt ohne alles, was nur von selbst weiterläuft
// (Uhr der Statuszeile, Sekunden-Zähler laufender Befehle, Uhrzeiten, Spinner-Zeichen). Was bleibt, ändert sich nur
// bei echter Arbeit: neue Ausgabe eines Befehls, ein neuer Schritt im Verlauf, der Token-Zähler der Statuszeile
// (Claude zählt ihn auch beim Nachdenken hoch). Ein Befehl, der minutenlang gar nichts ausgibt, gilt damit als
// Hänger; die Mitteilung sagt deshalb "scheint zu hängen".
//
// Budget: Arbeitszeit (nur Zeit im Zustand "arbeitet") für alle Agent-Arten, Kosten zu API-Listenpreisen nur für
// Claude (cost.ts). Ist es erreicht, unterbricht die App den laufenden Schritt wie der Stopp-Knopf, aber nie, während
// der Agent auf eine Freigabe oder Antwort wartet; dann meldet sie es nur.
//
// Kostendeckel (cap): Budget, das schon beim Start gilt (Einstellung costCap oder Angabe beim Start), nur Claude. Strenger
// als ein von Hand gesetztes Budget: Ist er erreicht, ruht auch die Warteschlange, und läuft der Agent trotzdem weiter (nach
// einer Freigabe, durch eine neue Nachricht), hält ihn die App wieder an, bis der Nutzer weitermachen lässt oder erhöht.
import type { Agent, Status } from "./model.ts";
import type { Settings } from "./store.ts";
import { readJson, writeJson, STATE_DIR } from "./store.ts";
import { tr, type Lang } from "./i18n.ts";
import { inQuiet, type Payload } from "./push.ts";

// ---------- Hänger ----------
export const HANG_MINUTES = [0, 5, 10, 15, 30, 60];
export const DEFAULT_HANG_MIN = 15;
export const hangMinOf = (s: Partial<Settings> & { hangMin?: unknown }): number => {
  const n = Number(s.hangMin);
  return s.hangMin != null && HANG_MINUTES.includes(n) ? n : DEFAULT_HANG_MIN;
};

const TIME = /\b(\d+h\s*)?(\d+m\s*)?\d+(\.\d+)?s\b|\b\d+h(\s*\d+m)?\b|\b\d+m\b|\b\d{1,2}:\d{2}(:\d{2})?\b/g;
// Spinner und Fortschrittsbalken, die sich ohne Arbeit drehen (Claude, Braille-Spinner, opencode)
const SPIN = /[⠀-⣿·✢✳✶✻✽✺✹✸✷✵✴❋❊❉❈∗*◐◓◑◒◴◷◶◵■⬝▪▫□▰▱]/g;

// Bildschirm ohne Uhr und Spinner; was übrig bleibt, ändert sich nur bei echter Arbeit
export function progressText(screen: string): string {
  return String(screen || "").split("\n").map(l => l.replace(TIME, "").replace(SPIN, "").replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}
export function progressPrint(screen: string, logMtime: number): string {
  return String(logMtime || 0) + "|" + Bun.hash(progressText(screen)).toString(36);
}

type Seen = { sig: string; at: number; told: boolean };
export class HangWatch {
  private m = new Map<string, Seen>();
  // Ein Blick auf einen Agent. notify: jetzt melden (einmal je Hänger, erst wieder nach einer Änderung).
  see(id: string, working: boolean, sig: string, now: number, limitMs: number): { since: number | null; notify: boolean } {
    if (!working) { this.m.delete(id); return { since: null, notify: false }; }
    let w = this.m.get(id);
    if (!w || w.sig !== sig) { w = { sig, at: now, told: false }; this.m.set(id, w); }
    const hung = limitMs > 0 && now - w.at >= limitMs;
    const notify = hung && !w.told;
    if (notify) w.told = true;
    return { since: hung ? w.at : null, notify };
  }
  // Zeitpunkt der letzten Änderung, wenn der Agent als hängend gilt
  since(id: string, now: number, limitMs: number): number | null {
    const w = this.m.get(id);
    return w && limitMs > 0 && now - w.at >= limitMs ? w.at : null;
  }
  forget(id: string) { this.m.delete(id); }
  keep(ids: Set<string>) { for (const k of [...this.m.keys()]) if (!ids.has(k)) this.m.delete(k); }
}

// Ruhezeit und Stummschalten wie bei "fertig" (push.ts): nachts und bei stummen Agents nichts
export function quietNow(s: Settings, now: Date, muted: boolean): boolean {
  if (muted) return true;
  return inQuiet(s, now);
}

export function hangPayload(a: { id: string; project: string }, sinceMs: number, lang: Lang): Payload {
  const min = Math.max(1, Math.round(sinceMs / 60000));
  return { title: tr("{name} scheint zu hängen", lang).replace("{name}", a.project), body: tr("Seit {n} Min keine Ausgabe", lang).replace("{n}", String(min)), pane: a.id };
}

// ---------- Budget ----------
// key: Sitzung (bleibt über Neustarts der App gleich), sonst die Pane. pane/home: wiederfinden nach /clear.
// step: die zuletzt gesetzten Grenzen, "Weitermachen" legt sie noch einmal drauf.
// Kosten über mehrere Sitzungen derselben Pane (/clear): costAcc sammelt die alten, costBase ist der Stand beim Setzen.
export type Budget = {
  key: string; pane: string; home: string; kind: string; sid: string | null;
  min?: number; usd?: number; step: { min?: number; usd?: number };
  setAt: number; seenAt: number; workedMs: number; costBase: number; cost: number; costAcc: number;
  hit?: { at: number; why: "time" | "cost"; stopped: boolean };
  cap?: boolean;     // Kostendeckel, siehe oben
  start?: boolean;   // beim Start gesetzt, Sitzung noch unbekannt: ab 0 zählen, Ordner noch nicht von herdr bestätigt
};
export type BudgetView = { cap?: boolean; min: number | null; usd: number | null; usedMin: number; usedUsd: number | null; hit: Budget["hit"] | null };

type Who = Pick<Agent, "id" | "kind" | "sessionId" | "cwd"> & { home?: string };
const homeOf = (a: Who) => a.home || a.cwd;

export function budgetFor(list: Budget[], a: Who): Budget | undefined {
  return (a.sessionId && list.find(b => b.key === a.sessionId)) || list.find(b => b.pane === a.id && (b.home === homeOf(a) || b.start));
}

export const MAX_MIN = 24 * 60, MAX_USD = 10_000;
export class BudgetError extends Error { constructor(msg: string) { super(msg); } }

export function parseUsd(v: unknown): number {
  const n = Math.round(Number(String(v).trim().replace(",", ".")) * 100) / 100;
  if (!Number.isFinite(n) || n < 0.01 || n > MAX_USD) throw new BudgetError("Kosten: 0,01 bis 10000 $");
  return n;
}
const isZero = (v: unknown) => /^0+([.,]0*)?$/.test(String(v).trim());
const isEmpty = (v: unknown) => v == null || String(v).trim() === "";
// Einstellung costCap: Standard-Kostendeckel in Dollar, 0 oder fehlend = keiner
export const costCapOf = (s: { costCap?: unknown }): number => { try { return isEmpty(s.costCap) || isZero(s.costCap) ? 0 : parseUsd(s.costCap); } catch { return 0; } };
// Aus der Anfrage (PUT /api/settings): leer oder 0 schaltet ab, Ungültiges wirft BudgetError
export const parseCostCap = (v: unknown): number => (isEmpty(v) || isZero(v) ? 0 : parseUsd(v));
// Kostendeckel eines neuen Agents: ohne Angabe die Einstellung, 0 = ausdrücklich keiner; Kosten gibt es nur bei Claude
export function startCap(v: unknown, kind: string, s: { costCap?: unknown }): number | null {
  if (isEmpty(v)) return kind === "claude" ? costCapOf(s) || null : null;
  if (isZero(v)) return null;
  if (kind !== "claude") throw new BudgetError("Kosten gibt es nur bei Claude");
  return parseUsd(v);
}

// Grenzen aus der Anfrage prüfen: Minuten ganzzahlig 1 bis 1440, Dollar 0,01 bis 10000 und nur für Claude
export function parseLimits(b: any, kind: string): { min?: number; usd?: number } {
  const out: { min?: number; usd?: number } = {};
  if (b?.min != null && b.min !== "") {
    const n = Number(b.min);
    if (!Number.isInteger(n) || n < 1 || n > MAX_MIN) throw new BudgetError("Zeit: 1 bis 1440 Minuten");
    out.min = n;
  }
  if (b?.usd != null && b.usd !== "") {
    if (kind !== "claude") throw new BudgetError("Kosten gibt es nur bei Claude");
    out.usd = parseUsd(b.usd);
  }
  if (out.min == null && out.usd == null) throw new BudgetError("Bitte Zeit oder Kosten angeben");
  return out;
}

export function newBudget(a: Who, lim: { min?: number; usd?: number }, cost: number, now: number): Budget {
  return { key: a.sessionId || a.id, pane: a.id, home: homeOf(a), kind: a.kind || "claude", sid: a.sessionId,
    ...lim, step: { ...lim }, setAt: now, seenAt: now, workedMs: 0, costBase: cost, cost, costAcc: 0 };
}

export const usedUsd = (b: Budget) => Math.max(0, b.costAcc + b.cost - b.costBase);
export const usedMin = (b: Budget) => b.workedMs / 60000;

export function reached(b: Budget): "time" | "cost" | null {
  if (b.min != null && usedMin(b) >= b.min) return "time";
  if (b.usd != null && b.kind === "claude" && usedUsd(b) >= b.usd) return "cost";
  return null;
}

// Einen Schritt weiter: Arbeitszeit seit dem letzten Blick (nur im Zustand "arbeitet"), Kosten der aktuellen Sitzung.
// Neue Sitzung in derselben Pane (/clear): bisherige Kosten aufheben, die neue Sitzung zählt ab 0.
export function advance(b: Budget, a: Who & { status: Status }, cost: number | null, dtMs: number, now: number): void {
  if (a.sessionId && a.sessionId !== b.sid) {
    if (b.sid) { b.costAcc += b.cost - b.costBase; b.costBase = 0; b.cost = 0; }
    else { b.costBase = b.start ? 0 : cost ?? 0; }   // Sitzung erst jetzt bekannt: ab hier zählen, beim Start gesetzt ab 0
    b.sid = a.sessionId; b.key = a.sessionId;
  }
  if (b.start) { b.home = homeOf(a); if (b.sid) delete b.start; }
  b.pane = a.id; b.seenAt = now;
  if (a.status === "working" && dtMs > 0) b.workedMs += Math.min(dtMs, 120_000);   // Lücke (Rechner schlief): höchstens 2 Min
  if (cost != null && cost >= b.cost) b.cost = cost;
}

// Weitermachen: dieselben Grenzen noch einmal drauf, Hinweis weg. usd: diesmal um diesen Betrag erhöhen
export function extend(b: Budget, usd = b.step.usd): void {
  if (b.step.min != null) b.min = (b.min ?? 0) + b.step.min;
  if (b.usd != null && usd != null) b.usd = Math.round((b.usd + usd) * 100) / 100;
  // Liegt der Verbrauch schon weiter drüber (Agent lief trotz Hinweis weiter), ab jetzt gerechnet
  if (b.min != null && usedMin(b) >= b.min) b.min = Math.ceil(usedMin(b)) + (b.step.min ?? 0);
  if (b.usd != null && usedUsd(b) >= b.usd) b.usd = Math.round((usedUsd(b) + (usd ?? 0)) * 100) / 100;
  delete b.hit;
}

export function budgetView(b: Budget | undefined): BudgetView | null {
  if (!b) return null;
  return { min: b.min ?? null, usd: b.kind === "claude" ? b.usd ?? null : null, usedMin: Math.floor(usedMin(b)), usedUsd: b.kind === "claude" ? Math.round(usedUsd(b) * 100) / 100 : null, hit: b.hit ?? null, ...(b.cap ? { cap: true } : {}) };
}

// Text für Mitteilung und Karte: welche Grenze erreicht ist
export function limitText(b: Budget, why: "time" | "cost", lang: Lang): string {
  if (why === "cost") return (lang === "en" ? "$" + b.usd!.toFixed(2) : b.usd!.toFixed(2).replace(".", ",") + " $");
  return tr("{n} Min", lang).replace("{n}", String(b.min));
}
// how: angehalten, nicht angehalten weil er gerade fragt, oder er lief ohnehin nicht
export function budgetPayload(a: { id: string; project: string }, b: Budget, why: "time" | "cost", how: "stopped" | "waiting" | "idle", lang: Lang, buttons = true): Payload {
  if (b.cap) return capPayload(a, b, why, how, lang, buttons);
  const t = how === "stopped" ? "Budget von {x} erreicht, angehalten" : how === "waiting" ? "Budget von {x} erreicht, wartet gerade auf dich" : "Budget von {x} erreicht";
  return { title: tr("{name}: Budget erreicht", lang).replace("{name}", a.project), body: tr(t, lang).replace("{x}", limitText(b, why, lang)), pane: a.id };
}

// Kostendeckel erreicht: die Mitteilung fragt, ob es weitergehen soll. Knöpfe (Service Worker): weiter mit demselben Betrag
// obendrauf, oder die App öffnen und einen anderen wählen. Eigene Kennung, damit kein "fertig" sie ersetzt.
function capPayload(a: { id: string; project: string }, b: Budget, why: "time" | "cost", how: "stopped" | "waiting" | "idle", lang: Lang, buttons: boolean): Payload {
  const t = how === "stopped" ? "{x} erreicht, der Agent ist angehalten. Weitermachen?" : how === "waiting" ? "{x} erreicht, der Agent wartet gerade auf dich. Weitermachen?" : "{x} erreicht. Weitermachen?";
  const p: Payload = { title: tr("{name}: Kostendeckel erreicht", lang).replace("{name}", a.project), body: tr(t, lang).replace("{x}", limitText(b, why, lang)), pane: a.id, tag: "budget:" + a.id };
  if (!buttons || !b.hit) return p;
  const step = why === "cost" ? limitText({ ...b, usd: b.step.usd ?? b.usd }, why, lang) : limitText({ ...b, min: b.step.min ?? b.min }, why, lang);
  return { ...p, budget: b.hit.at, actions: [{ action: "budget:more", title: tr("Weiter (+{x})", lang).replace("{x}", step) }, { action: "budget:raise", title: tr("Limit erhöhen", lang) }] };
}

// Gespeichert in budgets.json; alte Einträge (Agent seit einem Tag weg) fallen raus
// Ein Kostendeckel bleibt länger an seiner Sitzung, damit er nach Schlafen und Fortsetzen noch gilt
export const BUDGET_TTL = 24 * 3600_000, CAP_TTL = 30 * BUDGET_TTL;
export function loadBudgets(dir = STATE_DIR): Budget[] {
  const l = readJson<unknown>("budgets.json", [], dir);
  return Array.isArray(l) ? l.filter((b: any) => b && typeof b.key === "string" && typeof b.pane === "string" && typeof b.workedMs === "number" && b.step && typeof b.step === "object") as Budget[] : [];
}
export function saveBudgets(list: Budget[], dir = STATE_DIR) { writeJson("budgets.json", list, dir); }

// ---------- Ablauf ----------
// Alles, was der Wächter von der App braucht; main.ts reicht es herein, die Tests setzen Attrappen ein
export type WaechterDeps = {
  agents: () => Agent[];
  screen: (id: string) => Promise<string>;
  logMtime: (a: Agent) => number;
  cost: (a: Agent) => Promise<number | null>;
  dialogOpen: (a: Agent) => Promise<boolean>;   // Freigabe oder Frage offen (auch wenn herdr "arbeitet" meldet)
  keys: (id: string, keys: string[]) => Promise<unknown>;
  prompt: (id: string, text: string) => Promise<unknown>;
  notify: (p: Payload) => Promise<unknown>;
  settings: () => Settings;
  muted: (a: Agent) => boolean;
  mayAsk?: (a: Agent) => boolean;   // Frage zum Kostendeckel erlaubt: Regeln wie bei einer Freigabe (kommt auch in der Ruhezeit)
  lang: () => Lang;
  changed: (pane?: string) => void;
  log?: (a: Agent, text: string) => void;
  sleep?: (ms: number) => Promise<unknown>;
  dir?: string;
};

export class Waechter {
  readonly hang = new HangWatch();
  budgets: Budget[];
  private flagged = new Set<string>();
  private last = 0;
  private savedAt = 0;
  private busy = false;
  constructor(private d: WaechterDeps) { this.budgets = loadBudgets(d.dir); }

  private save(now: number) { this.savedAt = now; try { saveBudgets(this.budgets, this.d.dir); } catch (e) { console.error("Budget speichern:", e); } }
  private limitMs() { return hangMinOf(this.d.settings()) * 60_000; }
  private quiet(a: Agent) { return quietNow(this.d.settings(), new Date(), this.d.muted(a)); }

  stallAt(id: string, now = Date.now()): number | null { return this.hang.since(id, now, this.limitMs()); }
  view(a: Agent): BudgetView | null { return budgetView(budgetFor(this.budgets, a)); }

  // Kostendeckel erreicht und noch nicht entschieden: Nachrichten warten, der Agent soll nicht weiterlaufen
  capped(a: Agent): boolean { const b = budgetFor(this.budgets, a); return !!(b?.cap && b.hit); }
  private async tell(a: Agent, b: Budget, how: "stopped" | "waiting" | "idle") {
    const s = this.d.settings();
    if (b.cap && this.d.mayAsk ? !this.d.mayAsk(a) : this.quiet(a)) return;
    await this.d.notify(budgetPayload(a, b, b.hit!.why, how, this.d.lang(), s.notify?.buttons !== false));
  }

  // Stopp wie der Knopf in der App: Esc (opencode zweimal), vorher frisch prüfen, dass er arbeitet und nichts fragt
  async stop(a: Agent): Promise<boolean> {
    const fresh = () => this.d.agents().find(x => x.id === a.id);
    const cur = fresh();
    if (!cur || cur.status !== "working" || (await this.d.dialogOpen(cur))) return false;
    await this.d.keys(a.id, ["esc"]);
    if (a.kind === "opencode") {
      await (this.d.sleep || (ms => new Promise(r => setTimeout(r, ms))))(300);
      if (fresh()?.status === "working") await this.d.keys(a.id, ["esc"]);
    }
    return true;
  }

  async tick(now = Date.now()) {
    if (this.busy) return;
    this.busy = true;
    try { await this.run(now); } finally { this.busy = false; }
  }
  private async run(now: number) {
    const dt = this.last ? now - this.last : 0;
    this.last = now;
    const agents = this.d.agents();
    const limit = this.limitMs();
    let dirty = false;
    for (const a of agents) {
      // Hänger
      try {
        const working = limit > 0 && a.status === "working";
        const sig = working ? progressPrint(await this.d.screen(a.id), this.d.logMtime(a)) : "";
        const r = this.hang.see(a.id, working, sig, now, limit);
        const was = this.flagged.has(a.id);
        if (r.since != null) this.flagged.add(a.id); else this.flagged.delete(a.id);
        if (was !== (r.since != null)) this.d.changed(a.id);
        if (r.notify && !this.quiet(a)) await this.d.notify(hangPayload(a, now - r.since!, this.d.lang()));
      } catch (e) { console.error("Hänger-Wächter:", e); }
      // Budget
      const b = budgetFor(this.budgets, a);
      if (!b) continue;
      try {
        const before = Math.floor(usedMin(b)) + "|" + usedUsd(b).toFixed(2);
        advance(b, a, b.kind === "claude" ? await this.d.cost(a).catch(() => null) : null, dt, now);
        if (Math.floor(usedMin(b)) + "|" + usedUsd(b).toFixed(2) !== before) this.d.changed();
        const why = b.hit ? null : reached(b);
        if (why) {
          // Vor dem Anhalten eintragen: sonst ginge beim Statuswechsel gleich die nächste wartende Nachricht raus
          const hit: NonNullable<Budget["hit"]> = b.hit = { at: now, why, stopped: false };
          dirty = true;
          const stopped = hit.stopped = a.status === "working" ? await this.stop(a).catch(() => false) : false;
          this.d.log?.(a, tr("Budget von {x} erreicht", this.d.lang()).replace("{x}", limitText(b, why, this.d.lang())));
          this.d.changed(a.id);
          // Hält die App ihn nicht an, weil er gerade fragt: nur melden
          const how = stopped ? "stopped" : a.status === "working" || a.status === "blocked" ? "waiting" : "idle";
          // Schon entschieden, während das Anhalten lief: nicht mehr fragen
          if (b.hit === hit) await this.tell(a, b, how);
        } else if (b.cap && b.hit && a.status === "working") {
          // Kostendeckel erreicht, der Agent läuft trotzdem (Freigabe beantwortet, neue Nachricht): wieder anhalten
          const hit = b.hit, first = !hit.stopped;
          if (await this.stop(a).catch(() => false)) {
            hit.stopped = true; dirty = true;
            this.d.changed(a.id);
            if (first && b.hit === hit) await this.tell(a, b, "stopped");
          }
        }
      } catch (e) { console.error("Budget:", e); }
    }
    this.hang.keep(new Set(agents.map(a => a.id)));
    for (const id of [...this.flagged]) if (!agents.some(a => a.id === id)) this.flagged.delete(id);
    const n = this.budgets.length;
    this.budgets = this.budgets.filter(b => now - b.seenAt < (b.cap && b.sid ? CAP_TTL : BUDGET_TTL));
    // Lange weg: nur noch über die Sitzung wiederfinden, das Fenster kann inzwischen einem anderen Agent gehören
    for (const b of this.budgets) if (b.pane && now - b.seenAt >= BUDGET_TTL) { b.pane = ""; dirty = true; }
    if (dirty || this.budgets.length !== n || (this.budgets.length && now - this.savedAt > 60_000)) this.save(now);
  }

  // Neuer Agent in diesem Fenster: Budgets früherer Agents davon lösen (über ihre Sitzung gelten sie weiter), Kostendeckel setzen
  started(pane: string, cwd: string, kind: string, usd: number | null, now = Date.now()) {
    const old = this.budgets.filter(b => b.pane === pane);
    if (!old.length && usd == null) return;
    for (const b of old) b.pane = "";
    this.budgets = this.budgets.filter(b => b.pane || b.sid);
    if (usd != null) this.budgets.push({ ...newBudget({ id: pane, kind, sessionId: null, cwd }, { usd }, 0, now), cap: true, start: true });
    this.save(now); this.d.changed(pane);
  }

  // Aus der App: setzen, entfernen, weitermachen
  set(a: Agent, body: any, cost: number, now = Date.now()): BudgetView {
    const lim = parseLimits(body, a.kind || "claude");
    // Ein neues Budget für einen Agent mit Kostendeckel bleibt ein Kostendeckel
    const old = budgetFor(this.budgets, a);
    this.budgets = this.budgets.filter(b => b !== old).concat({ ...newBudget(a, lim, cost, now), ...(old?.cap ? { cap: true } : {}) });
    this.save(now); this.d.changed(a.id);
    return this.view(a)!;
  }
  remove(a: Agent): boolean {
    const b = budgetFor(this.budgets, a);
    if (!b) return false;
    this.budgets = this.budgets.filter(x => x !== b);
    this.save(Date.now()); this.d.changed(a.id);
    return true;
  }
  // hit: Zeitpunkt aus der Mitteilung, damit ein alter oder doppelter Knopfdruck nicht noch einmal erhöht. usd: anderer Betrag
  async resume(a: Agent, o: { usd?: unknown; hit?: unknown } = {}): Promise<BudgetView> {
    const b = budgetFor(this.budgets, a);
    if (!b) throw new BudgetError("Kein Budget gesetzt");
    if (o.hit != null && b.hit?.at !== o.hit) throw new BudgetError("Darüber ist schon entschieden");
    if (o.usd != null && b.usd == null) throw new BudgetError("Kein Kostenlimit gesetzt");
    const usd = o.usd != null ? parseUsd(o.usd) : undefined;
    const stopped = !!b.hit?.stopped;
    extend(b, usd);
    this.save(Date.now()); this.d.changed(a.id);
    // Von der App angehalten und nicht von selbst weitergelaufen: anstoßen. War er ohnehin fertig, bleibt er es.
    if (stopped && (a.status === "done" || a.status === "idle")) await this.d.prompt(a.id, tr("Mach bitte da weiter, wo du aufgehört hast.", this.d.lang()));
    return this.view(a)!;
  }
}
