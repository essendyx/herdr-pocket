// Kleiner MCP-Client über stdio für den Knopf "Testen" bei lokalen Servern: startet den Befehl, spricht initialize,
// notifications/initialized und tools/list (mit Seiten) und beendet den Prozess wieder. Zeitlimit für alles zusammen.
import { PROTO } from "./mcpclient.ts";

export type StdioTarget = { command: string; args: string[]; env: Record<string, string>; cwd?: string };

export async function stdioToolCount(t: StdioTarget, timeoutMs = 20_000): Promise<number> {
  const start = () => {
    try { return Bun.spawn([t.command, ...t.args], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env: t.env, cwd: t.cwd }); }
    catch (e: any) { throw new Error(/ENOENT|not found|No such file/i.test(String(e?.message || e)) ? "Befehl nicht gefunden: " + t.command : String(e?.message || e)); }
  };
  const proc = start();
  const stdin = proc.stdin;
  let errTail = "";
  (async () => { try { for await (const c of proc.stderr) errTail = (errTail + new TextDecoder().decode(c)).slice(-400); } catch {} })();
  const waiting = new Map<number, { ok: (v: any) => void; bad: (e: Error) => void }>();
  let ended = false;
  const failAll = (e: Error) => { for (const w of waiting.values()) w.bad(e); waiting.clear(); };
  (async () => {
    let buf = "";
    try {
      for await (const c of proc.stdout) {
        buf += new TextDecoder().decode(c);
        let i: number;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          let m: any; try { m = JSON.parse(line); } catch { continue; }
          const w = typeof m?.id === "number" ? waiting.get(m.id) : undefined;
          if (!w) continue;
          waiting.delete(m.id);
          if (m.error) w.bad(new Error(String(m.error.message || "Fehler vom Server")));
          else w.ok(m.result);
        }
      }
    } catch {}
    ended = true;
  })();
  proc.exited.then(code => {
    ended = true;
    const tail = errTail.trim().split("\n").slice(-2).join(" ").slice(-200);
    failAll(new Error("Server beendet (Code " + code + ")" + (tail ? ": " + tail : "")));
  });
  let id = 0;
  const send = (msg: any) => { stdin.write(JSON.stringify(msg) + "\n"); stdin.flush(); };
  const call = (method: string, params: any = {}) => new Promise<any>((ok, bad) => {
    if (ended) return bad(new Error("Server beendet"));
    const n = ++id;
    waiting.set(n, { ok, bad });
    try { send({ jsonrpc: "2.0", id: n, method, params }); } catch (e: any) { waiting.delete(n); bad(new Error(String(e?.message || e))); }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, bad) => { timer = setTimeout(() => bad(new Error("Keine Antwort nach " + Math.round(timeoutMs / 1000) + " s")), timeoutMs); });
  try {
    return await Promise.race([limit, (async () => {
      await call("initialize", { protocolVersion: PROTO, capabilities: {}, clientInfo: { name: "herdr-pocket-test", version: "1" } });
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      let n = 0, cursor: string | undefined;
      do { const r = await call("tools/list", cursor ? { cursor } : {}); n += Array.isArray(r?.tools) ? r.tools.length : 0; cursor = r?.nextCursor; } while (cursor);
      return n;
    })()]);
  } finally {
    clearTimeout(timer);
    try { stdin.end(); } catch {}
    try { proc.kill(); } catch {}
  }
}
