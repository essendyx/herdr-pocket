// WhatsApp in der App: startet und überwacht den eigenen Prozess (server/whatsapp/worker.ts), solange die Funktion an ist, und
// reicht Aufrufe durch. who trennt die Rechte: "user" nur aus der angemeldeten App, "agent" für die Werkzeuge der Agents,
// "app" für Meldungen der App selbst (kein Weg über HTTP).
import { mkdirSync } from "fs";
import { join } from "path";
import { WaError } from "./whatsapp/errors.ts";
import type { WaTargets } from "./whatsapp/core.ts";

export type WaEvent = { ev: string; state?: string; reason?: string; linked?: boolean; relink?: boolean; targets?: WaTargets };
export type WaHealth = { ok: boolean; status: string; state: string; since?: string };
type Child = { send(m: unknown): void; kill(signal?: number): void; exited: Promise<unknown> };
type Spawn = (o: { env: Record<string, string>; onMessage: (m: any) => void }) => Child;
const spawnWorker: Spawn = o => Bun.spawn([process.execPath, join(import.meta.dir, "whatsapp", "worker.ts")], { env: o.env, stdin: "ignore", stdout: "ignore", stderr: "ignore", ipc: o.onMessage, serialization: "json" }) as any;

export const AGENT_OPS = ["status", "chats", "read", "search", "unanswered", "draft", "drafts", "discard", "send_direct"];
export const USER_OPS = ["view", "chats", "discard", "lock", "ask", "confirm", "register-options", "register", "unlink", "pair"];
const APP_OPS = ["notify", "target-default", "target-remove", "sys"];

export class WhatsApp {
  private child: Child | null = null;
  private wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; t: ReturnType<typeof setTimeout> }>();
  private n = 0; private crashes = 0; private started = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private want = false;
  // Für die Überwachung: letzter Zustand, seit wann die Verbindung fehlt (0 = steht), ob gekoppelt (undefined = noch unbekannt)
  private last: { state: string; reason?: string } = { state: "off" };
  private downSince = 0; private linked: boolean | undefined; private relink = false;
  // Ziele der App-Meldungen, zuletzt gemeldet: damit die Einstellungen sie ohne Nachfrage kennen
  targets: WaTargets = { list: [], def: "", sys: false };
  private watch: ReturnType<typeof setInterval> | null = null; private misses = 0;
  constructor(private o: { stateDir: string; origin: string; onEvent?: (e: WaEvent) => void; spawn?: Spawn; restartMs?: number; watchMs?: number; graceMs?: number; now?: () => number }) {}
  private now() { return this.o.now ? this.o.now() : Date.now(); }

  set(on: boolean) {
    this.want = on;
    if (on) {
      if (!this.child && !this.timer) { this.downSince = this.now(); this.linked = undefined; this.relink = false; this.boot(); }
      this.watch ||= setInterval(() => void this.check(), this.o.watchMs ?? 60_000);
      return;
    }
    if (this.watch) clearInterval(this.watch); this.watch = null; this.misses = 0;
    if (this.timer) clearTimeout(this.timer); this.timer = null; this.crashes = 0;
    const c = this.child; this.child = null; this.note("off"); this.failAll();
    try { c?.kill(); } catch {}
  }
  private note(state: string, reason?: string) { this.last = { state, reason }; this.downSince = state === "open" ? 0 : this.downSince || this.now(); }
  // Wächter: derselbe Weg, den ein Werkzeug der Agents nimmt. Antwortet der Prozess dreimal nicht, hängt er: beenden, dann startet er neu
  private async check() {
    const c = this.child; if (!c) return;
    const ok = await Promise.race([this.call("agent", "status", {}).then(() => true, () => false), new Promise<boolean>(r => setTimeout(() => r(false), Math.min(10_000, this.o.watchMs ?? 10_000)))]);
    if (this.child !== c) return;
    this.misses = ok ? 0 : this.misses + 1;
    if (this.misses >= 3) { this.misses = 0; try { c.kill(9); } catch {} }
  }
  // Ohne Nummern, Namen und Inhalte. Kein Alarm: ausgeschaltet, noch nie gekoppelt, selbst getrennt, kurze Unterbrechung.
  // status ist "OK" oder der Grund, den die Überwachung melden soll
  health(): WaHealth {
    if (!this.want) return { ok: true, status: "OK", state: "disabled" };
    const { state, reason } = this.last, bad = (status: string): WaHealth => ({ ok: false, status, state, ...(this.downSince ? { since: new Date(this.downSince).toISOString() } : {}) });
    if (state === "open") return { ok: true, status: "OK", state };
    if (this.relink) return bad("device must be paired again");
    if (this.linked === false) return { ok: true, status: "OK", state: "not paired" };
    if (reason === "replaced") return bad("another client took over the connection");
    if (reason === "forbidden") return bad("WhatsApp refuses the sign-in");
    if (this.now() - this.downSince < (this.o.graceMs ?? 5 * 60_000)) return { ok: true, status: "OK", state };
    return bad(state === "crashed" || this.linked === undefined ? "WhatsApp process is not running" : "not connected to WhatsApp");
  }
  private failAll() { for (const w of this.wait.values()) { clearTimeout(w.t); w.no(new WaError(503, "WhatsApp startet gerade neu, bitte gleich noch einmal")); } this.wait.clear(); }
  private boot() {
    const dir = join(this.o.stateDir, "whatsapp");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Nur das Nötige in die Umgebung: keine Schlüssel der App
    const env: Record<string, string> = { WA_DIR: dir, WA_ORIGIN: this.o.origin };
    for (const k of ["PATH", "HOME", "TZ", "LANG", "NODE_EXTRA_CA_CERTS", "HTTPS_PROXY", "NO_PROXY"]) if (process.env[k]) env[k] = process.env[k]!;
    this.started = Date.now();
    const c: Child = (this.o.spawn || spawnWorker)({ env, onMessage: m => { if (this.child === c || !this.child) this.message(m); } });
    this.child = c;
    void c.exited.then(() => {
      if (this.child !== c) return;
      this.child = null; this.note("crashed"); this.failAll();
      if (!this.want) return;
      if (Date.now() - this.started > 10 * 60_000) this.crashes = 0;
      this.timer = setTimeout(() => { this.timer = null; if (this.want) this.boot(); }, Math.min(300_000, (this.o.restartMs ?? 3_000) * 2 ** this.crashes++));
    });
  }
  private message(m: any) {
    if (typeof m?.ev === "string") { if (typeof m.linked === "boolean") { this.linked = m.linked; this.relink = m.relink === true; } if (m.targets) this.targets = m.targets; if (m.state) this.note(m.state, m.reason); this.o.onEvent?.(m); return; }
    const w = this.wait.get(m?.n); if (!w) return;
    this.wait.delete(m.n); clearTimeout(w.t);
    if (m.error) w.no(new WaError(m.status || 500, m.error)); else w.ok(m.ok);
  }
  call(who: "user" | "agent" | "app", op: string, args: unknown): Promise<any> {
    if (!({ user: USER_OPS, agent: AGENT_OPS, app: APP_OPS }[who]).includes(op)) return Promise.reject(new WaError(404, "Nicht gefunden"));
    if (!this.want) return Promise.reject(new WaError(409, "WhatsApp ist in den Einstellungen ausgeschaltet"));
    if (!this.child) return Promise.reject(new WaError(503, "WhatsApp startet gerade neu, bitte gleich noch einmal"));
    const n = ++this.n;
    return new Promise((ok, no) => {
      // Länger als das Senden selbst braucht (Baileys wartet 60 s): sonst sähe ein gesendeter Entwurf wie ein Fehler aus
      const t = setTimeout(() => { this.wait.delete(n); no(new WaError(504, "WhatsApp antwortet nicht")); }, 90_000);
      this.wait.set(n, { ok, no, t });
      try { this.child!.send({ n, who, op, args }); } catch { this.wait.delete(n); clearTimeout(t); no(new WaError(503, "WhatsApp startet gerade neu, bitte gleich noch einmal")); }
    });
  }
}
