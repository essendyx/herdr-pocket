// Steuerbefehle an herdr. Alles, was in einen Agent oder eine Shell schreibt, läuft hier durch.
import { basename } from "path";
import { parseTip } from "./tip.ts";
import { call as herdrCall, HerdrError, DEFAULT_SOCKET } from "./herdr.ts";
import { parseDialog, denyOption, parseAuth, parsePanel, parseBgAgents, parseSpinner, markCurrentTab, ASK_TABS, markOpencodeCursor, markOpencodeQuestion, parseOpencodeQuestion, isOpencodeAlways, TRUST_YES, type Dialog } from "./prompt.ts";
import { START_QUEUED, type Snapshot, type Agent, type Status } from "./model.ts";
import { readFileSync, readdirSync } from "fs";
import { catalogOf, engineArgs, pick, ENGINE_NAME, CLAUDE_MODELS, CLAUDE_EFFORTS, type Catalog, type Engine } from "./models.ts";
import { codexPath } from "./agentlogs.ts";
import { claudeDraft, claudeDraftIsHint, ownerPrompt } from "./accountswitch.ts";
import { pendingQuestionFile, codexQuestionDialog } from "./codexask.ts";
import { ocFooter, ocEffort, OC_MODES, type OcMode } from "./opencode.ts";
import { alwaysOption, type Always } from "./permrules.ts";
import type { SendMeta } from "./queue.ts";

// force: ohne Prüfung auf blockierende Anzeigen (Beenden mit /exit muss immer gehen). src: Herkunft für den
// Prompt-Verlauf; null: Befehl der App (z. B. /exit), kein Prompt
export type SendOpt = SendMeta & { force?: boolean };
type CallFn = (method: string, params: object, opts?: object) => Promise<any>;
export type KillFn = (pane: string, signal: "SIGTERM" | "SIGKILL", kind?: string) => number;

// Prozesse des Agents einer Pane finden: herdr gibt jedem Kind HERDR_PANE_ID mit. Agent ist der oberste Prozess, dessen
// Programmname (comm oder ein Pfad in der Kommandozeile) zur Art passt (claude, codex als Node-Skript oder Binary,
// agy, opencode), dazu alle seine Nachfahren (Subagents, MCP-Server, das native Codex-Binary). Shell und andere Jobs bleiben.
// socket: nur Prozesse dieses herdr (eine zweite Installation unter derselben UID hat dieselben kurzen Pane-IDs);
// Prozesse ohne HERDR_SOCKET_PATH (ältere herdr) zählen mit.
export function paneAgentPids(pane: string, kind = "claude", proc = "/proc", socket?: string): number[] {
  const read = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return ""; } };
  const all = new Map<number, { ppid: number; hit: boolean }>();
  const isKind = (comm: string, argv: string[]) => comm === kind || comm === "." + kind || argv.slice(0, 2).some(a => a.split("/").pop() === kind);
  for (const d of readdirSync(proc)) {
    if (!/^\d+$/.test(d)) continue;
    const env = read(`${proc}/${d}/environ`).split("\0");
    if (!env.includes("HERDR_PANE_ID=" + pane)) continue;
    const sock = env.find(e => e.startsWith("HERDR_SOCKET_PATH="));
    if (socket && sock && sock !== "HERDR_SOCKET_PATH=" + socket) continue;
    const ppid = +(read(`${proc}/${d}/stat`).replace(/^.*\) /, "").split(" ")[1] || 0);
    all.set(+d, { ppid, hit: isKind(read(`${proc}/${d}/comm`).trim(), read(`${proc}/${d}/cmdline`).split("\0").filter(Boolean)) });
  }
  const roots = [...all].filter(([, p]) => p.hit && !all.get(p.ppid)?.hit).map(([pid]) => pid);
  const out = new Set(roots);
  for (let grew = true; grew;) {
    grew = false;
    for (const [pid, p] of all) if (!out.has(pid) && out.has(p.ppid)) { out.add(pid); grew = true; }
  }
  return [...out];
}
export function killPaneAgent(pane: string, signal: "SIGTERM" | "SIGKILL", kind = "claude"): number {
  let n = 0;
  for (const pid of paneAgentPids(pane, kind, "/proc", DEFAULT_SOCKET)) { try { process.kill(pid, signal); n++; } catch {} }
  return n;
}
export type Mode = "default" | "acceptEdits" | "plan" | "auto";
export type Cfg = { mode?: Mode; model?: string; effort?: string };

// Eigene Antwort auf eine Rückfrage: das Feld im Terminal ist einzeilig
const answerLine = (text: string) => String(text || "").replace(/\s*\n\s*/g, " ").trim();
export class ActionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
// Start eines Agents in einem Schritt gescheitert. pane: der angelegte Agent, wenn er weiterläuft (kept), sonst aufgeräumt
export class StartError extends ActionError {
  constructor(status: number, public step: string, detail: string, public pane?: string, public kept = false) {
    super(status, step + ": " + detail + (pane ? (kept ? ` (der Agent läuft trotzdem, ID ${pane})` : " (angelegter Tab wieder geschlossen)") : ""));
  }
}
const START_STEPS = { tab: "Tab anlegen", agent: "Agent im Tab starten", ready: "Warten, bis der Agent bereit ist", name: "Namen setzen", first: "Erste Nachricht senden" };
// herdr nimmt agent.prompt erst an, wenn der Agent fertig gestartet ist (interactive_ready), vorher dieser Fehler
const NOT_READY = /not an active named agent/;

// So lange gilt ein getippter, aber nicht abgeschickter Text noch als im Eingabefeld stehend
const TYPED_TTL_MS = 10 * 60_000;

// Ziffern fehlen bewusst: Freigaben laufen nur über answer() mit Hash-Prüfung
export const KEYS = new Set(["enter", "esc", "tab", "shift+tab", "up", "down", "left", "right", "ctrl+c", "ctrl+d"]);
export const AGENT_KINDS = new Set(["claude", "codex", "agy", "opencode"]);
// Claude: aus dem zentralen Katalog (models.ts)
export const MODELS = new Set(CLAUDE_MODELS.map(m => m.id));
export const EFFORTS = new Set(CLAUDE_EFFORTS);
export const MODES: Mode[] = ["default", "acceptEdits", "plan", "auto"];

export function footerMode(screen: string): Mode | null {
  const lines = screen.split("\n").filter(l => /mode on|accept edits on/.test(l));
  const l = lines[lines.length - 1];
  if (!l) return null;
  if (/accept edits on/.test(l)) return "acceptEdits";
  if (/plan mode on/.test(l)) return "plan";
  if (/auto mode on/.test(l)) return "auto";
  if (/manual mode on/.test(l)) return "default";
  return null;
}

// Codex kennt zwei Modi: Standard und Plan. Plan steht rechts in der Fußzeile ("Plan mode (shift+tab to cycle)"),
// Standard zeigt dort nichts. Erkannt wird nur an den letzten Zeilen; ohne Fußzeile (offener Dialog) bleibt es offen (null).
export const CODEX_MODES = ["default", "plan"] as const;
export function codexMode(screen: string): "default" | "plan" | null {
  const tail = screen.split("\n").filter(l => l.trim()).slice(-4);
  // Bis Codex 0.168 am Ende der Modellzeile, ab 0.174 in der Zeile darunter vor dem Warnhinweis ("Plan mode · ⚠ 1")
  if (tail.some(l => /\bPlan mode( \(shift\+tab to cycle\))?(\s*$|\s+·\s)/.test(l))) return "plan";
  if (tail.some(l => /^\s{2}\S.* · .*[/~]/.test(l) || /\? for shortcuts/.test(l))) return "default";
  return null;
}
// Name für /rename: eine Zeile, ohne Steuerzeichen, höchstens 80 Zeichen
export function cleanName(name: unknown): string {
  return String(name ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim();
}

export class Actions {
  constructor(private callFn: CallFn = herdrCall, private snapshot: () => Snapshot, private waitMs = 400, private killFn: KillFn = killPaneAgent) {}
  // Modellkataloge der eingerichteten Agents (models.ts), setzt main.ts
  catalogs: () => Catalog[] = () => [];

  // Modell und Effort für Codex, Antigravity und opencode aus dem Katalog. strict: Unbekanntes ist ein Fehler (400), Lücken füllt die Vorgabe.
  // Sonst (Fortsetzen, Neustart) bleibt nur, was gültig ist; Fehlendes übernimmt der Agent aus seiner Sitzung.
  private engineCfg(kind: string, want: { model?: string | null; effort?: string | null; mode?: string | null }, strict: boolean): string[] {
    // Codex ohne Sandbox (Einstellung "Codex mit vollem Zugriff"): gilt für neue und fortgesetzte Sitzungen
    const full = kind === "codex" && this.codexFullAccess() ? ["--sandbox", "danger-full-access"] : [];
    return [...full, ...this.modelCfg(kind, want, strict), ...(kind === "opencode" ? this.ocAgentArgs(want.mode, strict) : [])];
  }
  // opencode: Modi sind seine primären Agents (build, plan, eigene), beim Start mit --agent
  private ocModes(): OcMode[] { return catalogOf(this.catalogs(), "opencode")?.modes ?? OC_MODES; }
  private ocMode(mode: string | null | undefined): OcMode | undefined { const m = String(mode || "").toLowerCase(); return m ? this.ocModes().find(x => x.id.toLowerCase() === m) : undefined; }
  private ocAgentArgs(mode: string | null | undefined, strict: boolean): string[] {
    if (!mode) return [];
    const m = this.ocMode(mode);
    if (m) return ["--agent", m.id];
    if (strict) throw new ActionError(400, "Unbekannter Modus für opencode");
    return [];
  }
  private modelCfg(kind: string, want: { model?: string | null; effort?: string | null }, strict: boolean): string[] {
    const cat = catalogOf(this.catalogs(), kind) ?? { engine: kind as Engine, name: ENGINE_NAME[kind as Engine] || kind, models: [], model: null, hint: "" };
    const w = { model: want.model || undefined, effort: want.effort || undefined };
    if (strict) {
      const r = pick(cat, w, true);
      if (typeof r === "string") throw new ActionError(400, r);
      return engineArgs(kind, r);
    }
    const m = w.model && cat.models.find(x => x.id === w.model);
    const model = cat.models.length ? (m ? m.id : undefined) : w.model;
    const effort = m ? (m.efforts.includes(w.effort || "") ? w.effort : undefined) : cat.models.length ? undefined : w.effort;
    const r = pick({ ...cat, models: [] }, { model, effort }, true);
    return typeof r === "string" ? [] : engineArgs(kind, r);
  }

  private agent(pane: string): Agent {
    const a = this.snapshot().agents.find(x => x.id === pane);
    if (!a) throw new ActionError(404, "Agent nicht gefunden");
    return a;
  }
  private sleep(ms: number) { return ms ? Bun.sleep(ms) : Promise.resolve(); }
  // Zuletzt gelesener Bildschirm je Pane (für das Auffangnetz unbekannter Codex-Ansichten, spart ein zweites Lesen)
  private shown = new Map<string, string>();
  lastScreen(pane: string): string { return this.shown.get(pane) ?? ""; }
  private async screen(pane: string): Promise<string> {
    const r = await this.callFn("pane.read", { pane_id: pane, source: "visible" });
    const text: string = r?.read?.text ?? "";
    this.shown.set(pane, text);
    // Teilfragen (Claude) und Freigabe-Knöpfe (opencode): welcher dran ist, steht nur in den Farben
    const tabs = /^\s*←.*→\s*$/m.test(text) || text.split("\n").some(l => ASK_TABS.test(l)), oc = /Allow once.*Reject|Confirm\s{2,}Cancel/.test(text);
    const ask = !tabs && !oc && !!parseOpencodeQuestion(text.split("\n"));
    if (!tabs && !oc && !ask) return text;
    const a = await this.callFn("pane.read", { pane_id: pane, source: "visible", format: "ansi" }).catch(() => null);
    if (!a?.read?.text) return text;
    if (ask) return markOpencodeQuestion(text, a.read.text);
    return oc ? markOpencodeCursor(text, a.read.text) : markCurrentTab(text, a.read.text);
  }
  private wrap<T>(p: Promise<T>): Promise<T> {
    return p.catch(e => {
      if (e instanceof ActionError) throw e;
      if (e instanceof HerdrError && e.code === "agent_blocked") throw new ActionError(409, "Agent wartet auf Freigabe");
      if (e instanceof HerdrError) throw new ActionError(502, `herdr: ${e.message}`);
      throw e;
    });
  }

  // always: Option, die eine Freigabe-Regel anlegt ("immer erlauben"), sonst null
  async dialog(pane: string): Promise<(Dialog & { deny: number; always: Always | null }) | null> {
    const d = await this.current(pane);
    return d ? { ...d, deny: denyOption(d), always: alwaysOption(d) } : null;
  }
  // Offener Dialog wie ihn die App zeigt; answer/answerText prüfen gegen genau diesen (gleicher Hash)
  private async current(pane: string): Promise<Dialog | null> {
    const screen = await this.screen(pane);
    let d = parseDialog(screen);
    // Codex-Frage: Text und Optionen aus dem Sitzungsprotokoll, der Bildschirm liefert nur Frage-Nummer und Zeiger
    const a = this.snapshot().agents.find(x => x.id === pane);
    if (a?.kind === "codex" && a.sessionId && (!d || d.kind === "question")) {
      const path = codexPath(a.sessionId);
      const p = path ? await pendingQuestionFile(path).catch(() => null) : null;
      const q = p ? codexQuestionDialog(p, screen, d) : null;
      if (q) d = q;
    }
    return d;
  }

  // Startauftrag, der wegen eines blockierenden Terminals nicht raus konnte: main.ts reiht ihn in die Warteschlange
  onPending: ((pane: string, text: string, cwd?: string, meta?: SendMeta) => void) | null = null;
  // Nach jedem Prompt, der beim Agent angekommen ist (main.ts: Prompt-Verlauf). at: abgeschickt
  onSent: ((pane: string, text: string, opt: SendOpt, at: number) => void) | null = null;
  private sent(pane: string, text: string, opt: SendOpt, at: number) { if (opt.src) { try { this.onSent?.(pane, text, opt, at); } catch (e) { console.error("Prompt-Verlauf:", e); } } }

  // Was im Terminal gerade das Eingabefeld verdeckt, als Hinweis für dich. null = frei
  async blocker(pane: string): Promise<string | null> {
    const screen = await this.screen(pane);
    const a = this.snapshot().agents.find(x => x.id === pane);
    if (parseDialog(screen)) return (a && a.kind !== "claude" ? "Der Agent" : "Claude") + " wartet auf eine Antwort auf eine Frage oder Freigabe. Erst beantworten, dann senden.";
    if (parseAuth(screen)) return "Im Terminal läuft eine Anmeldung. Erst abschließen oder abbrechen, dann senden.";
    if (parsePanel(screen, !a || a.kind === "claude")) return "Im Terminal ist ein Menü offen. Erst bedienen oder mit Esc schließen, dann senden.";
    return null;
  }

  // Zuletzt gesendete Nachricht je Agent: verwirft ein Hook sie (cache-tax), kennt Claude Code den Text nicht mehr
  lastSent = new Map<string, { text: string; at: number }>();

  // Je Pane nur ein Senden zur Zeit: sonst tippt Codex/opencode "A", "B", Enter, Enter und bekommt "AB" als eine Nachricht
  private sending = new Map<string, Promise<unknown>>();
  // Codex/opencode: Text getippt, Enter gescheitert. Die Warteschlange versucht es erneut, dann nur noch Enter
  private typed = new Map<string, { text: string; at: number }>();
  async sendPrompt(pane: string, text: string, opt: SendOpt = {}) {
    if (!text.trim()) throw new ActionError(400, "Leere Nachricht");
    const prev = this.sending.get(pane) ?? Promise.resolve();
    const job = prev.catch(() => {}).then(async () => {
      const at = Date.now(), r = await this.sendNow(pane, text, !!opt.force);
      this.sent(pane, text, opt, at);
      return r;
    });
    const tail = job.catch(() => {});
    this.sending.set(pane, tail);
    void tail.then(() => { if (this.sending.get(pane) === tail) this.sending.delete(pane); });
    return job;
  }
  private async sendNow(pane: string, text: string, force: boolean) {
    const b = force ? null : await this.blocker(pane).catch(() => null);
    if (b) throw new ActionError(409, b);
    this.lastSent.set(pane, { text, at: Date.now() });
    // herdr nimmt agent.prompt bei opencode nicht an ("not an active named agent"): bei Nicht-Claude direkt tippen
    const a = this.snapshot().agents.find(x => x.id === pane);
    if (a && a.kind && a.kind !== "claude") return this.wrap((async () => {
      // Letzter Versuch mit demselben Text hat getippt, aber Enter ging schief (z. B. Zeitüberschreitung bei herdr):
      // der Text steht noch im Eingabefeld, also nur Enter nachschieben, sonst steht er doppelt drin
      const typed = this.typed.get(pane);
      this.typed.delete(pane);
      if (!(typed && typed.text === text && Date.now() - typed.at < TYPED_TTL_MS)) {
        await this.callFn("pane.send_input", { pane_id: pane, text });
        await this.sleep(this.waitMs ? 300 : 0);
      }
      try { await this.callFn("pane.send_keys", { pane_id: pane, keys: ["enter"] }); }
      catch (e) { this.typed.set(pane, { text, at: Date.now() }); throw e; }
    })());
    return this.wrap((async () => {
      try { return await this.callFn("agent.prompt", { target: pane, text }); }
      catch (e) {
        // Gerade gestartet: herdr kennt den Agent noch nicht als bereit. Warten, bis er es ist, dann noch einmal
        if (!(e instanceof HerdrError && NOT_READY.test(e.message)) || await this.waitReady(pane) !== "ready") throw e;
        return await this.callFn("agent.prompt", { target: pane, text });
      }
    })());
  }

  // Bis der Agent in herdr eingabebereit ist (agent.get: interactive_ready), höchstens etwa 60 Sekunden.
  // blocked: er wartet auf eine Eingabe (z. B. Ordner-Vertrauen), das bleibt so, bis jemand antwortet.
  // Ohne Antwort von agent.get (ältere herdr-Versionen): wie früher nach dem Status im Snapshot.
  async waitReady(pane: string): Promise<"ready" | "blocked" | "timeout"> {
    const step = this.waitMs ? 400 : 0;
    let blocked = 0, calm = 0;
    for (let i = 0; i < 150; i++) {
      if (i) await this.sleep(step);
      let g: any = null;
      try { g = (await this.callFn("agent.get", { target: pane }))?.agent ?? null; } catch {}
      if (!g) {
        const st = this.snapshot().agents.find(x => x.id === pane)?.status;
        if (st === "idle" || st === "done") return "ready";
        if (st === "blocked") return "blocked";
        continue;
      }
      if (g.interactive_ready === true) return "ready";
      const st = String(g.agent_status || "");
      // Kurz nach dem Start meldet herdr manchmal einen Moment blocked: erst nach 4 Abfragen in Folge zählt es
      blocked = st === "blocked" ? blocked + 1 : 0;
      if (blocked >= 4) return "blocked";
      // herdr ohne interactive_ready: ruhig über mehrere Abfragen gilt als bereit
      calm = (st === "idle" || st === "done") && !("interactive_ready" in g) ? calm + 1 : 0;
      if (calm >= 8) return "ready";
    }
    return "timeout";
  }

  // Status frisch von herdr (agent.get), nicht aus dem Snapshot, der bis zu einer Sekunde alt ist. null: kein Agent mehr.
  // Ohne Antwort von agent.get (ältere herdr-Versionen, kurzer Aussetzer): der Status im Snapshot.
  async liveStatus(pane: string): Promise<Status | null> {
    try {
      const g = (await this.callFn("agent.get", { target: pane }))?.agent;
      const st = String(g?.agent_status || "");
      if (st === "working" || st === "blocked" || st === "done" || st === "idle") return st;
    } catch (e) {
      if (e instanceof HerdrError && /not.found/i.test(e.code + " " + e.message)) return null;
    }
    return this.snapshot().agents.find(x => x.id === pane)?.status ?? null;
  }

  // Laufenden Schritt unterbrechen wie Esc im Terminal (Stopp-Knopf der App, send_message mit force/cancel per MCP).
  // Claude Code, Codex, Antigravity: einmal Esc. opencode: das erste Esc zeigt nur "esc again to interrupt", erst das
  // zweite bricht ab. Esc nur, solange der Agent laut herdr arbeitet: im Leerlauf öffnet ein zweites Esc bei Claude die
  // Rückschau, bei Codex das Bearbeiten der letzten Nachricht.
  // Bricht Claude ab, bevor es geantwortet hat, legt es die Nachricht zurück ins Eingabefeld, und die nächste Nachricht
  // hinge dahinter (herdr tippt sie nur an). Den Text leert die App mit Strg+C und meldet ihn als cleared.
  // idle: der Agent arbeitete nicht, nichts gedrückt. Fehler: 404 kein Agent, 409 wartet auf eine Antwort, 504 hört nicht auf.
  async interrupt(pane: string): Promise<{ result: "interrupted" | "idle"; cleared?: string; bg?: number }> {
    const a = this.agent(pane);
    const kind = a.kind || "claude";
    return this.wrap((async () => {
      const st = await this.liveStatus(pane);
      if (st === null) throw new ActionError(404, "Agent nicht gefunden");
      if (st === "blocked") throw new ActionError(409, "Der Agent wartet auf eine Antwort auf eine Frage oder Freigabe und arbeitet gerade nicht.");
      if (st !== "working") return { result: "idle" as const };
      await this.callFn("pane.send_keys", { pane_id: pane, keys: ["esc"] });
      if (kind === "opencode") {
        await this.sleep(this.waitMs ? 300 : 0);
        const again = /esc again to interrupt/i.test(await this.screen(pane).catch(() => "")) || await this.liveStatus(pane) === "working";
        if (again) await this.callFn("pane.send_keys", { pane_id: pane, keys: ["esc"] });
      }
      // herdr meldet das Ende meist nach einer halben Sekunde; höchstens etwa 10 s warten. Laufen bei Claude
      // Hintergrund-Agents, bleibt herdr bei "working": dann zählt, dass der Hauptagent keine Statuszeile mehr zeigt.
      let now: Status | null = "working";
      let bg = 0;
      for (let i = 0; i < 25 && now === "working"; i++) {
        await this.sleep(this.waitMs ? 400 : 0);
        now = await this.liveStatus(pane);
        if (now === "working" && kind === "claude") {
          const s = await this.screen(pane).catch(() => "");
          bg = parseBgAgents(s);
          if (bg && !parseSpinner(s)) break;
        }
      }
      if (now === null) throw new ActionError(404, "Agent nicht gefunden");
      if (now === "working" && !bg) throw new ActionError(504, "Esc ist angekommen, aber der Agent arbeitet nach 10 Sekunden noch.");
      if (now !== "working") bg = 0;
      if (kind !== "claude") return { result: "interrupted" as const };
      // Den zurückgelegten Text zeichnet Claude erst nach dem Statuswechsel sicher hin
      await this.sleep(this.waitMs ? 300 : 0);
      const cleared = await this.clearClaudeDraft(pane);
      return { result: "interrupted" as const, ...(cleared ? { cleared } : {}), ...(bg ? { bg } : {}) };
    })());
  }
  // Hintergrund-Agents von Claude beenden: Esc unterbricht nur den Hauptagent. Strg+X Strg+K, zur Bestätigung ein zweites Mal
  // (Claude zeigt nach dem ersten "ctrl+x ctrl+k again to stop background agents"). Fertig, wenn der Bildschirm keine
  // laufenden mehr zeigt. Rückgabe: wie viele liefen. Fehler: 404 kein Agent, 400 kein Claude, 504 laufen weiter.
  async stopBackground(pane: string): Promise<{ stopped: number }> {
    const a = this.agent(pane);
    if ((a.kind || "claude") !== "claude") throw new ActionError(400, "Hintergrund-Agents stoppen geht nur bei Claude");
    return this.wrap((async () => {
      const before = parseBgAgents(await this.screen(pane).catch(() => ""));
      if (!before) return { stopped: 0 };
      await this.callFn("pane.send_keys", { pane_id: pane, keys: ["ctrl+x", "ctrl+k", "ctrl+x", "ctrl+k"] });
      for (let i = 0; i < 20; i++) {
        await this.sleep(this.waitMs ? 250 : 0);
        if (!parseBgAgents(await this.screen(pane).catch(() => ""))) return { stopped: before };
      }
      throw new ActionError(504, "Strg+X Strg+K ist angekommen, aber die Hintergrund-Agents laufen nach 5 Sekunden noch.");
    })());
  }
  // Echten Text im Eingabefeld von Claude leeren (Strg+C), einen grauen Vorschlag nicht anfassen. Rückgabe: der geleerte Text
  private async clearClaudeDraft(pane: string): Promise<string> {
    const real = async () => {
      const s = await this.screen(pane).catch(() => "");
      const d = claudeDraft(s);
      if (!d) return "";
      const ansi = await this.callFn("pane.read", { pane_id: pane, source: "visible", format: "ansi" }).catch(() => null);
      return ansi?.read?.text && claudeDraftIsHint(s, ansi.read.text) ? "" : d;
    };
    const d = await real();
    if (!d) return "";
    // Strg+C bei Text im Feld leert nur das Feld (erst ein zweites auf leerem Feld beendet Claude)
    await this.callFn("pane.send_keys", { pane_id: pane, keys: ["ctrl+c"] });
    await this.sleep(this.waitMs ? 400 : 0);
    if (await real()) throw new ActionError(409, "Unterbrochen, aber das Eingabefeld ließ sich nicht leeren: " + d.slice(0, 200));
    return d;
  }

  async sendKeys(pane: string, keys: string[]) {
    if (!keys.length || keys.some(k => !KEYS.has(k))) throw new ActionError(400, "Taste nicht erlaubt");
    // Strg+C leert das Eingabefeld: ein liegengebliebener Text ist dann weg und muss neu getippt werden
    if (keys.includes("ctrl+c")) this.typed.delete(pane);
    return this.wrap(this.callFn("pane.send_keys", { pane_id: pane, keys }));
  }

  sendShellLine(pane: string, text: string) {
    return this.wrap(this.callFn("pane.send_input", { pane_id: pane, text, keys: ["enter"] }));
  }

  // Hochgescrollte Ansicht: erst Strg+Ende (herdr kennt die Taste nicht, deshalb als Escape-Folge), sonst verschluckt Claude die erste Taste
  private async unscroll(pane: string, d: Dialog) {
    if (!d.behind) return;
    await this.callFn("pane.send_input", { pane_id: pane, text: "\x1b[1;5F", keys: [] });
    await this.sleep(this.waitMs);
  }

  // Pfeiltasten von Option a nach Option b (0 = Zeile "Submit", die ohne Nummer hinter Option submitAt steht)
  private moveTo(d: Dialog, a: number, b: number): string[] {
    const at = d.submitAt || 0;
    const row = (x: number) => (x === 0 ? at + 1 : at && x > at ? x + 1 : x);
    const diff = row(b) - row(a);
    return Array(Math.abs(diff)).fill(diff > 0 ? "down" : "up");
  }

  // Freigabe-Schutz: nur antworten, wenn noch derselbe Dialog offen ist. Gibt den beantworteten Dialog zurück.
  async answer(pane: string, hash: string, option: number | "esc" | "submit"): Promise<Dialog> {
    return this.wrap((async () => {
      const d = await this.current(pane);
      if (!d || d.hash !== hash) throw new ActionError(409, "Dialog hat sich geändert");
      await this.answerNow(pane, d, option);
      return d;
    })());
  }
  private async answerNow(pane: string, d: Dialog, option: number | "esc" | "submit") {
    await this.unscroll(pane, d);
    if (d.nav === "digits") return this.answerOpencode(pane, d, option);
    if (option === "esc") { await this.callFn("pane.send_keys", { pane_id: pane, keys: ["esc"] }); return; }
    if (option === "submit") {
      // Mehrfachauswahl: mit Pfeiltasten auf "Submit" (steht ohne Nummer hinter Option submitAt), dann Enter
      if (!d.multi || !d.submitAt) throw new ActionError(400, "Hier gibt es nichts abzusenden");
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [...this.moveTo(d, d.cursor ?? 1, 0), "enter"] });
      return;
    }
    if (!Number.isInteger(option) || option < 1 || option > d.options.length) throw new ActionError(400, "Option gibt es nicht");
    if (d.nav === "row") {
      // opencode: Knöpfe nebeneinander, rechts läuft im Kreis; vom markierten Knopf aus zählen
      const n = d.options.length, steps = ((option - (d.cursor || 1)) % n + n) % n;
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [...Array(steps).fill("right"), "enter"] });
      if (d.options[option - 1] === "Allow always") await this.confirmAlways(pane, d.hash);
      return;
    }
    if (d.input) {
      // Codex-Textfeld: die einzige Knopf-Option ist "Leer lassen", also nur Enter
      if (option !== 2 || d.options.length < 2) throw new ActionError(400, "Antwort bitte ins Eingabefeld schreiben");
      await this.callFn("pane.send_keys", { pane_id: pane, keys: ["enter"] });
      return;
    }
    if (d.kind === "trust" || d.nav === "list") {
      // Keine Nummern (Claude-Vertrauen) bzw. Codex: vom Cursor mit Pfeiltasten zur Option, dann bestätigen
      const diff = option - (d.cursor || 1);
      const moves = Array(Math.abs(diff)).fill(diff > 0 ? "down" : "up");
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [...moves, "enter"] });
      return;
    }
    await this.callFn("pane.send_keys", { pane_id: pane, keys: [String(option)] });
  }

  // opencode-Frage: Ziffer wählt (und geht weiter) oder schaltet bei Mehrfachauswahl um, tab geht zur nächsten Frage bzw. zur
  // Prüfseite, dort schickt Enter ab. Esc verwirft die ganze Frage, bei offenem Textfeld schließt es erst einmal nur das Feld.
  private async answerOpencode(pane: string, d: Dialog, option: number | "esc" | "submit") {
    const press = (...keys: string[]) => this.callFn("pane.send_keys", { pane_id: pane, keys });
    const review = d.options[0] === "Submit answers" && !d.freeText;
    if (option !== "esc" && option !== "submit" && (!Number.isInteger(option) || option < 1 || option > d.options.length)) throw new ActionError(400, "Option gibt es nicht");
    if (option === "submit" && !d.multi) throw new ActionError(400, "Hier gibt es nichts abzusenden");
    const own = option === d.freeText, picked = !!d.multi && !!d.checked?.[d.options.length - 1];
    const saved = own && !!d.multi && d.options[d.options.length - 1] !== "Type your own answer";
    if (own && !saved) throw new ActionError(400, "Antwort bitte ins Eingabefeld schreiben");
    // Einzeln senden: Esc direkt vor einer Taste läse opencode als Alt+Taste
    if (d.editing) { await press("esc"); await this.sleep(this.waitMs); }
    if (option === "esc" || (review && option === 2)) { await press("esc"); return; }
    if (option === "submit") { await press("tab"); return; }
    if (review) { await press("enter"); return; }
    if (option > 9) {
      const diff = option - (d.cursor || 1);
      await press(...Array(Math.abs(diff)).fill(diff > 0 ? "down" : "up"), "enter");
    } else await press(String(option));
    // Eigener Text ohne Haken: die Taste öffnet nur das gefüllte Feld, Enter hakt ihn an
    if (own && !picked) { await this.sleep(this.waitMs); await press("enter"); }
  }

  // opencode fragt nach "Allow always" noch einmal nach ("Always allow", Confirm/Cancel). Die Wahl in der App war eindeutig,
  // also selbst bestätigen; sonst bleibt opencode hängen und die App zeigt nichts mehr an.
  private async confirmAlways(pane: string, was: string) {
    for (let i = 0; i < 8; i++) {
      await this.sleep(this.waitMs ? 250 : 0);
      const d = await this.current(pane).catch(() => null);
      if (isOpencodeAlways(d)) {
        const steps = ((1 - (d!.cursor || 1)) % 2 + 2) % 2;
        await this.callFn("pane.send_keys", { pane_id: pane, keys: [...Array(steps).fill("right"), "enter"] });
        return;
      }
      // Ein anderer Dialog ist da: nichts anfassen. Noch die alte Freigabe oder gar keiner: kurz weiter warten
      if (d && d.hash !== was) return;
    }
  }

  // Ordner-Vertrauen beim ersten Start in einem Ordner: die Frage ist überflüssig, also gleich mit "Ja" beantworten
  async autoTrust(pane: string): Promise<boolean> {
    const d = await this.current(pane);
    if (!d || d.kind !== "trust") return false;
    const yes = d.options.findIndex(o => TRUST_YES.test(o)) + 1;
    if (!yes) return false;
    await this.answer(pane, d.hash, yes);
    return true;
  }

  // MCP-Anmeldung: Adresse aus der Adresszeile des Browsers ins Eingabefeld der Anmeldung tippen.
  // Läuft unabhängig vom Status, herdr meldet den Agent dabei als "arbeitet".
  async authPaste(pane: string, text: string) {
    return this.wrap((async () => {
      const a = parseAuth(await this.screen(pane));
      if (!a || !a.paste) throw new ActionError(409, "Anmeldung ist nicht mehr offen");
      const t = String(text || "").replace(/\s+/g, "");
      if (!t) throw new ActionError(400, "Adresse fehlt");
      await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: ["enter"] });
    })());
  }

  // Eigene Antwort auf eine Auswahlfrage: Option "Type something." wählen, Text tippen, abschicken
  async answerText(pane: string, hash: string, text: string, meta: SendMeta = { src: "answer" }) {
    const at = Date.now();
    await this.typeAnswer(pane, hash, text);
    this.sent(pane, answerLine(text), meta, at);
  }
  private async typeAnswer(pane: string, hash: string, text: string) {
    return this.wrap((async () => {
      const d = await this.current(pane);
      if (!d || d.hash !== hash) throw new ActionError(409, "Dialog hat sich geändert");
      if (d.kind !== "question" || !d.freeText) throw new ActionError(400, "Diese Frage erlaubt keinen eigenen Text");
      const t = answerLine(text);
      if (!t) throw new ActionError(400, "Text fehlt");
      await this.unscroll(pane, d);
      if (d.nav === "digits") {
        // opencode: Textfeld öffnen (ein angehakter eigener Text verliert dabei zuerst den Haken), leeren, tippen, Enter
        const n = d.freeText, diff = n - (d.cursor || 1);
        const open = n > 9 ? [...Array(Math.abs(diff)).fill(diff > 0 ? "down" : "up"), "enter"] : [String(n)];
        const steps = d.editing ? [] : d.multi && d.checked?.[n - 1] ? [open, n > 9 ? ["enter"] : open] : [open];
        for (const keys of [...steps, ["ctrl+u"]]) { await this.callFn("pane.send_keys", { pane_id: pane, keys }); await this.sleep(this.waitMs); }
        await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: ["enter"] });
        return;
      }
      if (d.input) {
        // Codex-Textfeld: tippen und abschicken
        await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: ["enter"] });
        return;
      }
      if (d.notes) {
        // Codex: Cursor auf "None of the above", Tab öffnet das Notizfeld, tippen, Enter schickt ab
        const diff = d.freeText - (d.cursor || 1);
        await this.callFn("pane.send_keys", { pane_id: pane, keys: [...Array(Math.abs(diff)).fill(diff > 0 ? "down" : "up"), "tab"] });
        await this.sleep(this.waitMs);
        await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: ["enter"] });
        return;
      }
      if (d.multi) {
        // Mehrfachauswahl: Ziffer würde nur umschalten. Cursor in die Freitext-Zeile, tippen; abgeschickt wird mit "Submit"
        await this.callFn("pane.send_keys", { pane_id: pane, keys: this.moveTo(d, d.cursor ?? 1, d.freeText) });
        await this.sleep(this.waitMs);
        await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: [] });
        return;
      }
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [String(d.freeText)] });
      await this.sleep(this.waitMs);
      await this.callFn("pane.send_input", { pane_id: pane, text: t, keys: ["enter"] });
    })());
  }

  // Tipp des Plugins "You should know" beantworten: Ziffer nur, wenn genau dieser Tipp mit dieser Taste dasteht
  async tipKey(pane: string, key: string) {
    return this.wrap((async () => {
      const screen = await this.screen(pane);
      if (parseDialog(screen)) throw new ActionError(409, "Erst die offene Frage beantworten");
      const t = parseTip(screen);
      if (!t) throw new ActionError(409, "Tipp ist nicht mehr da");
      if (!t.options.some(o => o.key === key)) throw new ActionError(400, "Option gibt es nicht");
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [key] });
    })());
  }

  // Modell und Effort vorab prüfen, wie setConfig, aber ohne umzustellen: für Wechsel, die in der Warteschlange warten
  checkConfig(pane: string, cfg: { model?: string; effort?: string }) {
    const a = this.agent(pane), kind = a.kind || "claude";
    if (kind === "codex" || kind === "agy" || kind === "opencode") this.engineCfg(kind, cfg, true);
    else if (kind !== "claude") throw new ActionError(400, "Bei diesem Agent lässt sich kein Modell wählen");
    else if (cfg.model && !MODELS.has(cfg.model)) throw new ActionError(400, "Unbekanntes Modell");
    else if (cfg.effort && !EFFORTS.has(cfg.effort)) throw new ActionError(400, "Unbekannter Effort");
    if (!a.sessionId) throw new ActionError(409, "Sitzung unbekannt");
  }
  async setConfig(pane: string, cfg: Cfg) {
    const a = this.agent(pane);
    if (a.kind === "codex" || a.kind === "agy" || a.kind === "opencode") return this.setEngineConfig(a, a.kind, cfg);
    if (a.kind && a.kind !== "claude") throw new ActionError(400, "Bei diesem Agent lässt sich kein Modell wählen");
    if (a.status === "working" || a.status === "blocked") throw new ActionError(409, "Geht nur, wenn der Agent nicht arbeitet");
    if (cfg.model && !MODELS.has(cfg.model)) throw new ActionError(400, "Unbekanntes Modell");
    if (cfg.effort && !EFFORTS.has(cfg.effort)) throw new ActionError(400, "Unbekannter Effort");
    if (cfg.mode && !MODES.includes(cfg.mode)) throw new ActionError(400, "Unbekannter Modus");
    return this.wrap((async () => {
      if (cfg.model || cfg.effort) {
        // Sitzungsbezogen neu starten. /model und /effort würden den globalen Standard überschreiben.
        if (!a.sessionId) throw new ActionError(409, "Sitzung unbekannt");
        const mode = cfg.mode || footerMode(await this.screen(pane)) || "default";
        await this.exitAgent(pane);
        await this.startIn(pane, a.cwd, ["--resume", a.sessionId, ...this.args({ mode, model: cfg.model, effort: cfg.effort })]);
        return;
      }
      if (cfg.mode) {
        for (let i = 0; i < 5; i++) {
          if (footerMode(await this.screen(pane)) === cfg.mode) return;
          await this.callFn("pane.send_keys", { pane_id: pane, keys: ["shift+tab"] });
          await this.sleep(this.waitMs);
        }
        if (footerMode(await this.screen(pane)) !== cfg.mode) throw new ActionError(500, "Modus ließ sich nicht setzen");
      }
    })());
  }

  // Codex, Antigravity und opencode: Modell und Effort wechseln heißt beenden und dieselbe Sitzung mit den neuen Werten fortsetzen
  // ("codex resume <sitzung> -m … -c model_reasoning_effort=…",
  // "agy --conversation <sitzung> --model … --effort …",
  // "opencode --session <sitzung> -m anbieter/modell").
  // /model im Agent würde die Vorgabe für alle künftigen Sitzungen ändern.
  private setEngineConfig(a: { id: string; cwd: string; sessionId?: string | null; status: string }, kind: string, cfg: { mode?: string; model?: string; effort?: string }) {
    if (kind === "opencode") return this.setOpencodeConfig(a, cfg);
    if (cfg.mode && kind === "codex") return this.setCodexMode(a, cfg.mode);
    if (cfg.mode) throw new ActionError(400, "Einen Modus gibt es bei " + (ENGINE_NAME[kind as Engine] || kind) + " nicht");
    if (!cfg.model && !cfg.effort) throw new ActionError(400, "Modell oder Effort fehlt");
    const args = this.engineCfg(kind, cfg, true);
    if (a.status === "working" || a.status === "blocked") throw new ActionError(409, "Geht nur, wenn der Agent nicht arbeitet");
    if (!a.sessionId) throw new ActionError(409, "Sitzung unbekannt");
    return this.wrap((async () => {
      await this.exitAgent(a.id);
      await this.startIn(a.id, a.cwd, [...Actions.resumeArgs(kind, a.sessionId!), ...args], kind);
    })());
  }

  // opencode: Modus per Tab und Effort (Variante) per Strg+T gelten sofort, ohne Neustart. Erkannt an der Eingabezeile.
  // Ein anderes Modell heißt beenden und die Sitzung mit -m fortsetzen (Modus bleibt über --agent), dann die Variante.
  // Die Variante merkt sich opencode selbst je Modell für alle Sitzungen, wie bei Strg+T im Programm.
  private setOpencodeConfig(a: { id: string; cwd: string; sessionId?: string | null; status: string }, cfg: { mode?: string; model?: string; effort?: string }) {
    if (a.status === "working" || a.status === "blocked") throw new ActionError(409, "Geht nur, wenn der Agent nicht arbeitet");
    if (cfg.mode) {
      const m = this.ocMode(cfg.mode);
      if (!m) throw new ActionError(400, "Unbekannter Modus für opencode");
      return this.wrap(this.ocCycle(a.id, "mode", m.id.toLowerCase(), this.ocModes().length));
    }
    if (!cfg.model && !cfg.effort) throw new ActionError(400, "Modell oder Effort fehlt");
    const cat = catalogOf(this.catalogs(), "opencode") ?? { engine: "opencode" as Engine, name: "opencode", models: [], model: null, hint: "" };
    const r = pick(cat, { model: cfg.model || undefined, effort: cfg.effort || undefined }, true);
    if (typeof r === "string") throw new ActionError(400, r);
    const m = cat.models.find(x => x.id === r.model);
    return this.wrap((async () => {
      const f = ocFooter(await this.screen(a.id));
      // Läuft schon dieses Modell (Anzeige "<Name> <Anbieter>"), reicht die Variante
      const same = !cfg.model || !!(f && m && (f.model === m.name || f.model.startsWith(m.name + " ")));
      if (!same) {
        if (!a.sessionId) throw new ActionError(409, "Sitzung unbekannt");
        const mode = f ? this.ocMode(f.mode)?.id : undefined;
        await this.exitAgent(a.id);
        await this.startIn(a.id, a.cwd, [...Actions.resumeArgs("opencode", a.sessionId), ...engineArgs("opencode", r), ...(mode ? ["--agent", mode] : [])], "opencode");
        if (!cfg.effort) return;
        await this.ocReady(a.id);
      }
      if (r.effort && m?.efforts.length) await this.ocCycle(a.id, "variant", r.effort, m.efforts.length);
    })());
  }
  // opencode: Effort (Variante) gibt es beim Start nicht als Argument, also danach per Strg+T. Gelingt das nicht
  // (z. B. Dialog beim Start), läuft opencode mit seiner gemerkten Variante weiter.
  private async ocStartEffort(pane: string, o: { model?: string; effort?: string }) {
    if (!o.effort) return;
    const cat = catalogOf(this.catalogs(), "opencode"), r = cat ? pick(cat, { model: o.model, effort: o.effort }, false) : null;
    const m = r && typeof r !== "string" ? cat!.models.find(x => x.id === r.model) : undefined;
    if (m?.efforts.includes(o.effort) && await this.ocReady(pane)) await this.ocCycle(pane, "variant", o.effort, m.efforts.length).catch(() => {});
  }
  // Warten, bis opencode seine Eingabezeile zeigt (nach dem Start), höchstens 20 s
  private async ocReady(pane: string) {
    for (let i = 0; i < 40; i++) {
      if (ocFooter(await this.screen(pane).catch(() => ""))) return true;
      await this.sleep(this.waitMs ? 500 : 0);
    }
    return false;
  }
  // Tab (Modus) bzw. Strg+T (Variante) drücken, bis die Eingabezeile den Wunsch zeigt; je Druck bis zu 2 s aufs Neuzeichnen warten
  private async ocCycle(pane: string, what: "mode" | "variant", want: string, max: number) {
    const key = what === "mode" ? "tab" : "ctrl+t";
    const val = (f: { mode: string; variant: string | null }) => what === "mode" ? f.mode : ocEffort(f.variant);
    let f = ocFooter(await this.screen(pane));
    for (let i = 0; ; i++) {
      if (!f) throw new ActionError(409, "Eingabezeile von opencode nicht zu sehen. Ist ein Dialog offen?");
      if (val(f) === want) return;
      if (i >= max) throw new ActionError(409, what === "mode" ? "Diesen Modus bietet opencode hier nicht an" : "Diesen Effort bietet opencode für das Modell nicht an");
      const before = val(f);
      await this.callFn("pane.send_keys", { pane_id: pane, keys: [key] });
      for (let k = 0; k < 10; k++) {
        await this.sleep(this.waitMs ? 200 : 0);
        f = ocFooter(await this.screen(pane));
        if (!f || val(f) !== before) break;
      }
      if (f && val(f) === before) throw new ActionError(409, "opencode hat nicht umgeschaltet. Arbeitet er noch? Dann nach der Antwort erneut versuchen.");
    }
  }
  // opencode: "/rename" öffnet einen Dialog mit dem bisherigen Titel. Erst prüfen, dass das Befehlsmenü den Befehl anbietet
  // (sonst ginge "/rename" als Nachricht raus), dann Feld leeren (Strg+U), Namen tippen, Enter.
  private ocRename(a: { id: string; sessionId: string | null }, name: string) {
    if (!a.sessionId) throw new ActionError(409, "Umbenennen geht bei opencode erst, wenn die Unterhaltung eine Nachricht hat");
    return this.wrap((async () => {
      if (!ocFooter(await this.screen(a.id))) throw new ActionError(409, "Eingabezeile von opencode nicht zu sehen. Ist ein Dialog offen?");
      await this.callFn("pane.send_input", { pane_id: a.id, text: "/rename", keys: [] });
      let menu = false;
      for (let i = 0; i < 10 && !menu; i++) { await this.sleep(this.waitMs ? 200 : 0); menu = /\/rename\s+Rename session/.test(await this.screen(a.id)); }
      if (!menu) {
        await this.callFn("pane.send_keys", { pane_id: a.id, keys: Array(7).fill("backspace") });
        throw new ActionError(409, "opencode bietet /rename gerade nicht an. Steht schon Text im Eingabefeld?");
      }
      await this.callFn("pane.send_keys", { pane_id: a.id, keys: ["enter"] });
      let dlg = false;
      for (let i = 0; i < 10 && !dlg; i++) { await this.sleep(this.waitMs ? 200 : 0); dlg = /Rename Session/.test(await this.screen(a.id)); }
      if (!dlg) throw new ActionError(409, "Der Dialog zum Umbenennen ist nicht aufgegangen");
      await this.callFn("pane.send_keys", { pane_id: a.id, keys: ["ctrl+u"] });
      await this.sleep(this.waitMs ? 200 : 0);
      await this.callFn("pane.send_input", { pane_id: a.id, text: name, keys: [] });
      await this.sleep(this.waitMs ? 300 : 0);
      await this.callFn("pane.send_keys", { pane_id: a.id, keys: ["enter"] });
    })());
  }

  // Codex: Shift+Tab schaltet zwischen Standard und Plan um. Geht nur, wenn Codex nicht arbeitet.
  private setCodexMode(a: { id: string; status: string }, mode: string) {
    if (!(CODEX_MODES as readonly string[]).includes(mode)) throw new ActionError(400, "Unbekannter Modus");
    if (a.status === "working" || a.status === "blocked") throw new ActionError(409, "Geht nur, wenn der Agent nicht arbeitet");
    return this.wrap((async () => {
      const now = codexMode(await this.screen(a.id));
      if (now === mode) return;
      if (now === null) throw new ActionError(409, "Modus gerade nicht erkennbar, ist ein Dialog offen?");
      // Nur zwei Modi: genau ein Shift+Tab. Danach bis zu 2 s auf die Fußzeile warten statt nachzudrücken, sonst schaltet
      // ein zweiter Druck bei langsamem Neuzeichnen gleich wieder zurück.
      await this.callFn("pane.send_keys", { pane_id: a.id, keys: ["shift+tab"] });
      for (let i = 0; i < 10; i++) {
        await this.sleep(this.waitMs ? 200 : 0);
        if (codexMode(await this.screen(a.id)) === mode) return;
      }
      // Während einer Antwort übergeht Codex Shift+Tab ohne Meldung
      throw new ActionError(409, "Codex hat nicht umgeschaltet. Arbeitet er noch? Dann nach der Antwort erneut versuchen.");
    })());
  }

  // Unterhaltung umbenennen: Claude, Codex und Antigravity kennen "/rename <name>", opencode "/rename" mit Dialog
  async rename(pane: string, name: unknown) {
    const a = this.agent(pane);
    if (a.kind !== "claude" && a.kind !== "codex" && a.kind !== "agy" && a.kind !== "opencode") throw new ActionError(400, "Umbenennen geht bei diesem Agent nicht");
    if (a.status === "working" || a.status === "blocked") throw new ActionError(409, "Geht nur, wenn der Agent nicht arbeitet");
    const n = cleanName(name);
    if (!n) throw new ActionError(400, "Name fehlt");
    if (a.kind === "opencode") return this.ocRename(a, n);
    return this.sendPrompt(pane, "/rename " + n, { src: null });
  }

  private args(c: Cfg): string[] {
    const out: string[] = [];
    if (c.mode) out.push("--permission-mode", c.mode);
    if (c.model) out.push("--model", c.model);
    if (c.effort) out.push("--effort", c.effort);
    return out;
  }

  // Sitzung fortsetzen: jeder Agent hat seine eigene Schreibweise
  static resumeArgs(kind: string | undefined, sid: string): string[] {
    return kind === "codex" ? ["resume", sid] : kind === "opencode" ? ["--session", sid] : kind === "agy" ? ["--conversation", sid] : ["--resume", sid];
  }

  // Wird vor jedem Start von Claude aufgerufen (main.ts: Ersteinrichtung vorbelegen); Fehler darin halten den Start nicht auf
  beforeClaude: (() => void) | null = null;
  // Zusätzliche Argumente vor jedem Start von Claude (main.ts: klassische Oberfläche, siehe claudesessions.ts)
  claudeArgs: () => string[] = () => [];
  // Codex mit "--sandbox danger-full-access" starten (main.ts: Schalter in den Einstellungen, Standard aus)
  codexFullAccess: () => boolean = () => false;

  // Letztes Wort über die Argumente jedes Starts, auch beim Fortsetzen (main.ts: Wächter für Agents aus Webhooks).
  // Ein Fehler darin verhindert den Start: ohne Wächter darf so ein Agent nicht laufen
  guardArgs: (pane: string, kind: string, args: string[]) => string[] = (_p, _k, args) => args;
  // Neues Fenster für einen Agent, vor seinem Start
  newPane: (pane: string) => void = () => {};

  private async startIn(pane: string, _cwd: string, args: string[], kind = "claude") {
    if (kind === "claude" && this.beforeClaude) { try { this.beforeClaude(); } catch {} }
    if (kind === "claude") { try { args = [...this.claudeArgs(), ...args]; } catch {} }
    args = this.guardArgs(pane, kind, args);
    // Nach /exit meldet herdr den Agent schon als weg, bevor die Shell bereit ist: kurz warten und erneut versuchen
    for (let i = 0; ; i++) {
      try {
        await this.callFn("agent.start", { name: `app-${Date.now().toString(36)}`, kind, pane_id: pane, args, timeout_ms: 60000 }, { timeoutMs: 70000 });
        return;
      } catch (e) {
        if (e instanceof HerdrError && e.code === "agent_not_ready") return;
        const notReady = e instanceof HerdrError && /not an available shell/.test(e.message);
        if (!notReady || i >= 9) throw e;
        await this.sleep(this.waitMs || 0);
        await this.sleep(this.waitMs ? 300 : 0);
      }
    }
  }

  private async exitAgent(pane: string) {
    // Offenes Menü vorher schließen, sonst landet /exit darin
    if (await this.blocker(pane).catch(() => null)) { await this.callFn("pane.send_keys", { pane_id: pane, keys: ["esc"] }); await this.sleep(this.waitMs ? 400 : 0); }
    await this.sendPrompt(pane, "/exit", { src: null, force: true });
    for (let i = 0; i < 40; i++) {
      await this.sleep(250);
      const p = await this.callFn("pane.get", { pane_id: pane }).catch(() => null);
      if (!p || !(p.pane?.agent)) return;
    }
    throw new ActionError(504, "Agent hat sich nicht beendet");
  }

  // agent: claude (Standard), codex (ChatGPT-Abo), agy (Antigravity, Google-Konto) oder opencode (lokale KI über LiteLLM). Modus nur bei claude,
  // Modell und Effort bei claude und codex (bei codex frei aus der Liste von Codex, hier nur das Format geprüft).
  // Neuer Agent in einem Tab. Scheitert ein Schritt, wird der angelegte Tab wieder geschlossen, außer der Agent läuft
  // schon (dann nennt die Meldung seine ID). waitReady: auch ohne erste Nachricht warten, bis der Agent bereit ist.
  // mustSend: Kommt die erste Nachricht nicht an, den neuen Agent wieder schließen. Der Aufrufer behält sie dann, und auch eine
  // nur scheinbar gescheiterte (Zeitüberschreitung bei herdr) läuft nicht doppelt.
  async startAgent(o: { ws?: string; newSpace?: string; cwd: string; mode?: Mode | string; model?: string; effort?: string; prompt?: string; shell?: boolean; agent?: string; name?: string; waitReady?: boolean; mustSend?: boolean; onWarn?: (msg: string) => void; meta?: SendMeta; onPane?: (pane: string) => void }): Promise<string> {
    if (!o.cwd) throw new ActionError(400, "Projektordner fehlt");
    const kind = o.agent || "claude";
    if (!o.shell && !AGENT_KINDS.has(kind)) throw new ActionError(400, "Unbekannter Agent");
    if (!o.shell && kind === "claude" && (!MODELS.has(o.model!) || !EFFORTS.has(o.effort!) || !MODES.includes(o.mode as Mode))) throw new ActionError(400, "Ungültige Einstellungen");
    const extra = !o.shell && kind !== "claude" ? this.engineCfg(kind, o, true) : [];
    const herdrMsg = (e: any) => e instanceof HerdrError ? "herdr: " + e.message : e instanceof ActionError ? e.message : String(e?.message || e);
    return this.wrap((async () => {
      let ws = o.ws;
      let tabId: string | undefined;
      // Ohne Vorgabe (die App kennt nur Projekte): der Space mit dem Projektnamen, sonst ein neuer mit diesem Namen.
      // Gilt auch, wenn in herdr gerade gar kein Space offen ist.
      let newSpace = o.newSpace;
      if (!ws && !newSpace) {
        const label = basename(o.cwd.replace(/\/+$/, "")) || "herdr";
        ws = (this.snapshot().spaces || []).find(s => s.label === label)?.id;
        if (!ws) newSpace = label;
      }
      try {
        if (newSpace) {
          const w = await this.callFn("workspace.create", { cwd: o.cwd, label: newSpace, focus: false });
          ws = w.workspace.workspace_id;
          tabId = w.tab?.tab_id;
        } else {
          const t = await this.callFn("tab.create", { cwd: o.cwd, workspace_id: ws ?? null, focus: false });
          tabId = t.tab?.tab_id;
        }
      } catch (e) { throw new StartError(e instanceof HerdrError ? 502 : 500, START_STEPS.tab, herdrMsg(e)); }
      const panes = await this.callFn("pane.list", {}).catch(() => ({ panes: [] }));
      const pane = (panes.panes || []).find((p: any) => p.tab_id === tabId)?.pane_id;
      if (!pane) {
        if (tabId) await this.callFn("tab.close", { tab_id: tabId }).catch(() => {});
        if (ws) await this.closeIfEmpty(ws);
        throw new StartError(500, START_STEPS.tab, "neues Fenster nicht gefunden");
      }
      this.newPane(pane); o.onPane?.(pane);
      if (o.shell) return pane;
      // Bis der Agent läuft: bei einem Fehler den Tab wieder schließen, sonst bliebe eine leere Shell übrig
      const drop = async () => { await this.callFn("pane.close", { pane_id: pane }).catch(() => {}); if (ws) await this.closeIfEmpty(ws); };
      try { await this.startIn(pane, o.cwd, kind === "claude" ? this.args(o as Cfg) : extra, kind); }
      catch (e) { await drop(); throw new StartError(e instanceof HerdrError ? 502 : 500, START_STEPS.agent, herdrMsg(e), pane); }
      if (kind === "opencode") await this.ocStartEffort(pane, o);
      // Name (optional, Claude und Codex): als "/rename <name>" vor der ersten Nachricht, sobald der Agent bereit ist
      const name = kind === "claude" || kind === "codex" ? cleanName(o.name) : "";
      const first = [name ? "/rename " + name : "", o.prompt?.trim() ? o.prompt : ""].filter(Boolean);
      if (!first.length && !o.waitReady) return pane;
      // Warten, bis herdr den Agent als eingabebereit meldet. Vorher lehnt herdr agent.prompt ab ("not an active named
      // agent"); der Status im Snapshot steht schon kurz nach dem Start auf idle und taugt dafür nicht.
      const ready = await this.waitReady(pane);
      if (ready === "timeout") { await drop(); throw new StartError(504, START_STEPS.ready, "nach 60 Sekunden noch nicht bereit", pane); }
      for (let i = 0; i < first.length; i++) {
        const step = name && i === 0 ? START_STEPS.name : START_STEPS.first;
        const metaAt = (k: number): SendMeta => name && k === 0 ? { src: null } : o.meta ?? { src: "start" };
        try { await this.sendPrompt(pane, first[i], metaAt(i)); }
        catch (e) {
          // Terminal blockt (z. B. Ordner-Vertrauen): Name und Auftrag gehen der Reihe nach raus, sobald der Agent frei ist
          if (e instanceof ActionError && e.status === 409 && this.onPending) {
            for (let k = i; k < first.length; k++) this.onPending(pane, first[k], o.cwd, metaAt(k));
            o.onWarn?.(START_QUEUED + " (z. B. Ordner-Vertrauen): " + e.message + " Name und Auftrag warten in der Warteschlange.");
            break;
          }
          // Der Agent läuft: mit onWarn (Fernsteuerung) nur ein Hinweis, ein gescheiterter Name hält den Auftrag nicht auf
          if (o.onWarn) { o.onWarn(step + ": " + herdrMsg(e)); continue; }
          const gone = !!o.mustSend && await this.callFn("pane.close", { pane_id: pane }).then(() => true, () => false);
          if (gone && ws) await this.closeIfEmpty(ws);
          throw new StartError(e instanceof ActionError ? e.status : 502, step, herdrMsg(e), pane, !gone);
        }
        // Codex braucht nach /rename einen Moment, sonst landet die Nachricht im Namensdialog
        if (i < first.length - 1) await this.sleep(this.waitMs ? 1000 : 0);
      }
      return pane;
    })());
  }

  async endAgent(pane: string, keepShell: boolean) {
    const a = this.agent(pane);
    await this.wrap(this.exitAgent(pane));
    if (!keepShell) { await this.wrap(this.callFn("pane.close", { pane_id: pane })); await this.closeIfEmpty(a.ws); }
    return { cwd: a.cwd, sessionId: a.sessionId, kind: a.kind || "claude", pane: keepShell ? pane : null, ws: a.ws };
  }

  // cfg: Modell (auch als volle ID, z. B. claude-opus-5-5), Effort und Modus wie vor dem Beenden; Unbekanntes wird weggelassen
  async resume(info: { cwd: string; sessionId: string | null; kind?: string; pane: string | null; ws: string; wsLabel?: string }, cfg: { model?: string | null; effort?: string | null; mode?: string | null } = {}) {
    if (!info.sessionId) throw new ActionError(409, "Sitzung unbekannt");
    const model = [...MODELS].find(m => cfg.model && (cfg.model === m || cfg.model.includes("-" + m)));
    const kind = info.kind || "claude";
    const args = [...Actions.resumeArgs(kind, info.sessionId), ...(kind !== "claude" ? this.engineCfg(kind, cfg, false) : this.args({
      mode: MODES.includes(cfg.mode as Mode) ? cfg.mode as Mode : undefined, model, effort: cfg.effort && EFFORTS.has(cfg.effort) ? cfg.effort : undefined,
    }))];
    if (info.pane) return this.wrap(this.startIn(info.pane, info.cwd, args, kind).then(() => info.pane!));
    return this.wrap((async () => {
      // Space gibt es nicht mehr (herdr schließt ihn mit dem letzten Fenster): gleichnamigen nehmen oder neu anlegen
      const spaces = this.snapshot().spaces;
      // Gleiche ID, aber anderer Name: herdr hat die ID neu vergeben, das ist nicht mehr der alte Space
      const same = spaces.find(s => s.id === info.ws && (!info.wsLabel || s.label === info.wsLabel));
      const ws = same?.id ?? (info.wsLabel ? spaces.find(s => s.label === info.wsLabel)?.id : undefined);
      const t = ws
        ? await this.callFn("tab.create", { cwd: info.cwd, workspace_id: ws, focus: false })
        : await this.callFn("workspace.create", { cwd: info.cwd, label: info.wsLabel || info.cwd.split("/").filter(Boolean).pop() || "Agent", focus: false });
      const panes = await this.callFn("pane.list", {});
      const pane = panes.panes.find((p: any) => p.tab_id === t.tab?.tab_id)?.pane_id;
      if (!pane) throw new ActionError(500, "Neues Fenster nicht gefunden");
      this.newPane(pane);
      await this.startIn(pane, info.cwd, args, kind);
      return pane;
    })());
  }

  // Neu starten in derselben Pane: auch wenn Claude arbeitet, wartet oder hängt. Erst /exit (wenn er ruhig ist),
  // dann zweimal Strg+C, zuletzt SIGTERM und SIGKILL. Danach --resume mit Modell, Effort und Modus von vorher,
  // bei fresh eine neue Sitzung im selben Ordner mit denselben Einstellungen.
  async restartAgent(pane: string, cfg: { model?: string | null; effort?: string | null; mode?: string | null } = {}, fresh = false) {
    const a = this.agent(pane);
    const kind = a.kind || "claude";
    if (!AGENT_KINDS.has(kind)) throw new ActionError(400, "Neu starten geht bei diesem Agent nicht");
    if (!fresh && !a.sessionId) throw new ActionError(409, "Sitzung unbekannt");
    return this.wrap((async () => {
      const mode = footerMode(await this.screen(pane).catch(() => "")) || (MODES.includes(cfg.mode as Mode) ? cfg.mode as Mode : undefined);
      const model = [...MODELS].find(m => cfg.model && (cfg.model === m || cfg.model.includes("-" + m)));
      const effort = cfg.effort && EFFORTS.has(cfg.effort) ? cfg.effort : undefined;
      await this.stopHard(pane, a.status === "idle" || a.status === "done", kind);
      const args = kind === "claude" ? this.args({ mode, model, effort }) : this.engineCfg(kind, cfg, false);
      await this.startIn(pane, a.cwd, fresh ? args : [...Actions.resumeArgs(kind, a.sessionId!), ...args], kind);
      return pane;
    })());
  }
  // Neustart nach einem Kontowechsel: wie restartAgent, aber Text im Eingabefeld bleibt erhalten (Claude), und die
  // Rückfrage "This session belongs to another account" beantwortet die App mit "Copy to <neues Konto> and continue".
  // Der Verlauf liegt danach als Kopie mit neuer Sitzungs-ID beim neuen Konto; das Original bleibt beim alten.
  async restartForAccount(pane: string, cfg: { model?: string | null; effort?: string | null; mode?: string | null } = {}) {
    const a = this.agent(pane);
    const kind = a.kind || "claude";
    let draft = "";
    if (kind === "claude") {
      draft = claudeDraft(await this.screen(pane).catch(() => "")) || "";
      if (draft) {
        // Strg+C leert das Feld; sonst landete /exit hinter dem Text
        await this.callFn("pane.send_keys", { pane_id: pane, keys: ["ctrl+c"] });
        await this.sleep(this.waitMs ? 400 : 0);
        if (claudeDraft(await this.screen(pane).catch(() => ""))) throw new ActionError(409, "Eingabefeld ließ sich nicht leeren");
      }
    }
    await this.restartAgent(pane, cfg);
    if (kind !== "claude") return pane;
    // Rückfrage abwarten (Claude lädt erst den Verlauf); ohne Rückfrage war die Sitzung schon beim neuen Konto
    // Fertig, wenn das Eingabefeld zweimal hintereinander zu sehen ist (nicht nur kurz vor der Rückfrage)
    let ready = 0;
    for (let i = 0; i < 120; i++) {
      await this.sleep(this.waitMs ? 500 : 0);
      const s = await this.screen(pane).catch(() => "");
      const st = ownerPrompt(s);
      if (!st) {
        ready = claudeDraft(s) !== null ? ready + 1 : 0;
        if (ready >= 2) break;
        continue;
      }
      ready = 0;
      const key = st.moves > 0 ? "down" : "up";
      for (let k = 0; k < Math.abs(st.moves); k++) await this.callFn("pane.send_keys", { pane_id: pane, keys: [key] });
      if (st.moves) { await this.sleep(this.waitMs ? 300 : 0); if (ownerPrompt(await this.screen(pane).catch(() => ""))?.moves !== 0) continue; }
      await this.callFn("pane.send_keys", { pane_id: pane, keys: ["enter"] });
      await this.sleep(this.waitMs ? 800 : 0);
    }
    if (draft) {
      const ok = ready >= 2 && await this.callFn("pane.send_input", { pane_id: pane, text: draft }).then(() => true, () => false);
      if (!ok) throw new ActionError(502, "Neu gestartet, aber der Text aus dem Eingabefeld ließ sich nicht wieder eintragen: " + draft);
    }
    return pane;
  }
  private async gone(pane: string, tries: number) {
    for (let i = 0; i < tries; i++) {
      await this.sleep(this.waitMs ? 250 : 0);
      const p = await this.callFn("pane.get", { pane_id: pane }).catch(() => null);
      if (!p || !(p.pane?.agent)) return true;
    }
    return false;
  }
  private async stopHard(pane: string, calm: boolean, kind = "claude") {
    if (calm) { try { await this.exitAgent(pane); return; } catch {} }
    await this.callFn("pane.send_keys", { pane_id: pane, keys: ["ctrl+c"] }).catch(() => {});
    await this.sleep(this.waitMs ? 300 : 0);
    await this.callFn("pane.send_keys", { pane_id: pane, keys: ["ctrl+c"] }).catch(() => {});
    if (await this.gone(pane, 12)) return;
    if (this.killFn(pane, "SIGTERM", kind) && await this.gone(pane, 12)) return;
    this.killFn(pane, "SIGKILL", kind);
    if (!await this.gone(pane, 12)) throw new ActionError(504, "Agent ließ sich nicht beenden");
  }

  // Agent in einer offenen Shell starten (Claude, Codex, Antigravity oder opencode)
  agentHere(pane: string, kind: string, cfg: Cfg) {
    if (!AGENT_KINDS.has(kind)) return Promise.reject(new ActionError(400, "Unbekannter Agent"));
    if (kind === "claude" && ((cfg.mode && !MODES.includes(cfg.mode)) || (cfg.model && !MODELS.has(cfg.model)) || (cfg.effort && !EFFORTS.has(cfg.effort)))) {
      return Promise.reject(new ActionError(400, "Ungültige Einstellungen"));
    }
    let args: string[];
    try { args = kind === "claude" ? this.args(cfg) : this.engineCfg(kind, cfg, true); } catch (e) { return Promise.reject(e); }
    return this.wrap((async () => { await this.startIn(pane, "", args, kind); if (kind === "opencode") await this.ocStartEffort(pane, cfg); })());
  }
  claudeHere(pane: string, cfg: Cfg) { return this.agentHere(pane, "claude", cfg); }
  // Spaces sieht man in der App nicht: wird einer durch das Schließen leer, geht er mit
  async closePane(pane: string) {
    const snap = this.snapshot();
    const ws = (snap.agents.find(x => x.id === pane) || snap.shells.find(x => x.id === pane))?.ws;
    await this.wrap(this.callFn("pane.close", { pane_id: pane }));
    if (ws) await this.closeIfEmpty(ws);
  }
  private async closeIfEmpty(ws: string) {
    try {
      const r = await this.callFn("pane.list", {});
      if (!(r.panes || []).some((p: any) => p.workspace_id === ws)) await this.callFn("workspace.close", { workspace_id: ws });
    } catch {}
  }
  // Projekt beenden: alle Fenster in diesem Ordner (Agents, auch wenn sie gerade einen Befehl in einem Unterordner
  // ausführen, und Shells), danach dadurch leer gewordene Spaces. Gibt die Zahl der geschlossenen Fenster zurück.
  async closeProject(dir: string): Promise<number> {
    const inDir = (x: { cwd: string; home?: string }) => x.home === dir || x.cwd === dir || x.cwd.startsWith(dir + "/");
    const snap = this.snapshot();
    const panes = [...snap.agents.filter(inDir), ...snap.shells.filter(inDir)];
    for (const p of panes) await this.wrap(this.callFn("pane.close", { pane_id: p.id }));
    for (const ws of new Set(panes.map(p => p.ws))) await this.closeIfEmpty(ws);
    return panes.length;
  }
  closeSpace(ws: string) { return this.wrap(this.callFn("workspace.close", { workspace_id: ws })); }
}
