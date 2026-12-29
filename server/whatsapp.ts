// WhatsApp in der App: startet und überwacht den eigenen Prozess (server/whatsapp/worker.ts), solange die Funktion an ist, und
// reicht Aufrufe durch. who trennt die Rechte: "user" nur aus der angemeldeten App, "agent" für die Werkzeuge der Agents.
import { mkdirSync } from "fs";
import { join } from "path";
import { WaError } from "./whatsapp/errors.ts";

export type WaEvent = { ev: string; state?: string; reason?: string };
type Child = { send(m: unknown): void; kill(): void; exited: Promise<unknown> };
type Spawn = (o: { env: Record<string, string>; onMessage: (m: any) => void }) => Child;
const spawnWorker: Spawn = o => Bun.spawn([process.execPath, join(import.meta.dir, "whatsapp", "worker.ts")], { env: o.env, stdin: "ignore", stdout: "ignore", stderr: "ignore", ipc: o.onMessage, serialization: "json" }) as any;

export const AGENT_OPS = ["status", "chats", "read", "search", "unanswered", "draft", "drafts", "discard", "send_direct"];
export const USER_OPS = ["view", "chats", "discard", "lock", "ask", "confirm", "register-options", "register", "unlink", "pair"];

export class WhatsApp {
  private child: Child | null = null;
  private wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; t: ReturnType<typeof setTimeout> }>();
  private n = 0; private crashes = 0; private started = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private want = false;
  // Letzter bekannter Zustand, für /api/health/whatsapp ohne Umweg über den Prozess
  last: { state: string; reason?: string; since: number } = { state: "off", since: Date.now() };
  constructor(private o: { stateDir: string; origin: string; onEvent?: (e: WaEvent) => void; spawn?: Spawn; restartMs?: number }) {}
  get running() { return !!this.child; }

  set(on: boolean) {
    this.want = on;
    if (on) { if (!this.child && !this.timer) this.boot(); return; }
    if (this.timer) clearTimeout(this.timer); this.timer = null; this.crashes = 0;
    const c = this.child; this.child = null; this.note("off"); this.failAll();
    try { c?.kill(); } catch {}
  }
  private note(state: string, reason?: string) { if (state !== this.last.state || reason !== this.last.reason) this.last = { state, reason, since: Date.now() }; }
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
    if (typeof m?.ev === "string") { if (m.state) this.note(m.state, m.reason); this.o.onEvent?.(m); return; }
    const w = this.wait.get(m?.n); if (!w) return;
    this.wait.delete(m.n); clearTimeout(w.t);
    if (m.error) w.no(new WaError(m.status || 500, m.error)); else w.ok(m.ok);
  }
  call(who: "user" | "agent", op: string, args: unknown): Promise<any> {
    if (!(who === "user" ? USER_OPS : AGENT_OPS).includes(op)) return Promise.reject(new WaError(404, "Nicht gefunden"));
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
