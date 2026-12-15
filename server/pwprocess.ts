// Eigene Instanz von @playwright/mcp (stdio) für die Browser-Werkzeuge der Fernsteuerung (server/mcpbrowser.ts).
// Startet beim ersten Aufruf, verbindet sich über die DevTools-Adresse mit dem Chrome der Agents und endet nach
// längerer Ruhe von selbst. Aufrufe laufen nacheinander, weil der Prozess einen "aktuellen Tab" kennt.

export type PwContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string } | { type: string; [k: string]: unknown };
export type PwResult = { content: PwContent[]; isError?: boolean };
export class PwError extends Error {}

export type PwOpts = {
  cmd: string[];                 // z. B. ["npx", "-y", "@playwright/mcp@0.0.84", "--cdp-endpoint", ...]
  cwd: string;                   // Arbeitsordner: Playwright erlaubt Dateien nur darin (Upload)
  env?: Record<string, string | undefined>;
  idleMs?: number;               // Ruhezeit bis zum Beenden, Vorgabe 30 Minuten
  startMs?: number;              // Zeit für Start und initialize (npx lädt beim ersten Mal), Vorgabe 120 s
  onExit?(code: number | null): void;
};

const spawnPiped = (o: PwOpts) => Bun.spawn(o.cmd, { cwd: o.cwd, env: o.env as any, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
type Proc = ReturnType<typeof spawnPiped>;
type Pending = { resolve(v: any): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> };

export class PwProcess {
  private proc: Proc | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private idle: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private stderr = "";
  private generation = 0;
  constructor(private o: PwOpts) {}

  running() { return !!this.proc; }
  // Zählt jeden Start: Tab-Nummern und Element-Refs gelten nur innerhalb eines Laufs
  gen() { return this.generation; }

  // Ein Werkzeug aufrufen; Aufrufe warten aufeinander
  call(name: string, args: Record<string, unknown>, timeoutMs = 60_000): Promise<PwResult> {
    const run = async () => {
      await this.start();
      const r = await this.rpc("tools/call", { name, arguments: args }, timeoutMs);
      this.touch();
      return r as PwResult;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  stop() {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    const p = this.proc; this.proc = null; this.ready = null;
    for (const [, w] of this.pending) { clearTimeout(w.timer); w.reject(new PwError("Browser control stopped")); }
    this.pending.clear();
    try { p?.kill(); } catch {}
  }

  private touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), this.o.idleMs ?? 1_800_000);
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.stderr = "";
    this.generation++;
    const p = spawnPiped(this.o);
    this.proc = p;
    void this.readLines(p);
    void (async () => { try { for await (const c of p.stderr as any) this.stderr = (this.stderr + new TextDecoder().decode(c)).slice(-2000); } catch {} })();
    void p.exited.then(code => {
      if (this.proc !== p) return;
      this.proc = null; this.ready = null;
      const msg = "Browser control process ended (" + code + ")" + (this.stderr.trim() ? ": " + this.stderr.trim().split("\n").slice(-3).join(" ") : "");
      for (const [, w] of this.pending) { clearTimeout(w.timer); w.reject(new PwError(msg)); }
      this.pending.clear();
      this.o.onExit?.(code);
    });
    this.ready = (async () => {
      await this.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "herdr-pocket", version: "1" } }, this.o.startMs ?? 120_000);
      this.write({ jsonrpc: "2.0", method: "notifications/initialized" });
    })();
    this.ready.catch(() => this.stop());
    return this.ready;
  }

  private write(msg: unknown) {
    const s = this.proc?.stdin as any;
    if (!s) throw new PwError("Browser control is not running");
    s.write(JSON.stringify(msg) + "\n");
    s.flush?.();
  }

  private rpc(method: string, params: unknown, timeoutMs: number): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new PwError("Browser did not answer within " + Math.round(timeoutMs / 1000) + " s"));
        // Zustand unklar: Prozess neu starten lassen
        this.stop();
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ jsonrpc: "2.0", id, method, params }); }
      catch (e: any) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }

  private async readLines(p: Proc) {
    let buf = "";
    const dec = new TextDecoder();
    try {
      for await (const chunk of p.stdout as any) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          let m: any; try { m = JSON.parse(line); } catch { continue; }
          if (m?.id === undefined || m?.id === null) continue;
          const w = this.pending.get(Number(m.id));
          if (!w) continue;
          this.pending.delete(Number(m.id)); clearTimeout(w.timer);
          if (m.error) w.reject(new PwError(String(m.error.message || "Browser error")));
          else w.resolve(m.result);
        }
      }
    } catch {}
  }
}
