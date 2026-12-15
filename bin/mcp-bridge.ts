#!/usr/bin/env bun
// Brücke der App zwischen einem Agent (stdio, JSON-RPC zeilenweise) und einem entfernten MCP-Server (Streamable HTTP).
// Die Agents tragen nur diesen Befehl ein (über den festen Starter herdr-mcp-bridge), Adresse und Kopfzeilen liest die
// Brücke bei jeder Verbindung neu aus dem Zustandsordner der App (mcp-servers.json, mcp-secrets/<name>).
//   - initialize wird sofort beantwortet, die Werkzeugliste kommt aus dem Cache (~/.cache/herdr-mcp-bridge/<name>.json),
//   - im Hintergrund fragt die Brücke das Backend ab (5 s bis 30 s Backoff, erreichbar alle 60 s) und schickt
//     notifications/tools/list_changed, sobald sich die Liste ändert,
//   - je Werkzeugaufruf eine eigene Backend-Sitzung, ein Backend-Neustart stört also nicht,
//   - bei totem Backend ein Werkzeugfehler mit Klartext statt einer abgerissenen Verbindung.
// "--local <name>": startet einen lokalen Server mit seinen geheimen Variablen aus mcp-secrets/<name>.env (ohne Shell).
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { loadServers, readSecretHeaders, readSecretEnv } from "../server/mcpservers.ts";

const STATE = process.env.HERDR_APP_STATE || join(homedir(), ".config", "herdr-app");
const argv = process.argv.slice(2);
const local = argv[0] === "--local";
const NAME = local ? argv[1] : argv[0];
if (!NAME) { console.error("Aufruf: mcp-bridge.ts <name> | --local <name>"); process.exit(2); }

if (local) {
  const s = loadServers(STATE).find(x => x.name === NAME && x.type === "local");
  if (!s || !s.command) { console.error("Lokaler MCP-Server " + NAME + " ist nicht eingerichtet"); process.exit(2); }
  const p = Bun.spawn([s.command, ...(s.args || [])], { stdio: ["inherit", "inherit", "inherit"], env: { ...process.env, ...(s.env || {}), ...readSecretEnv(STATE, NAME) } });
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => p.kill(sig));
  process.exit(await p.exited);
}

const PROTO = "2025-06-18";
const FAST = Number(process.env.HERDR_MCP_BRIDGE_POLL_MS || 0);
const POLL_UP = FAST || 60_000;
const BACKOFF = FAST ? [FAST] : [5_000, 10_000, 20_000, 30_000];
const CACHE_DIR = process.env.HERDR_MCP_BRIDGE_CACHE || join(homedir(), ".cache", "herdr-mcp-bridge");
mkdirSync(CACHE_DIR, { recursive: true, mode: 0o700 });
const CACHE = join(CACHE_DIR, NAME + ".json");
const LOG = join(CACHE_DIR, NAME + ".log");
const log = (msg: string) => { try { appendFileSync(LOG, new Date().toISOString() + " " + msg + "\n"); } catch {} };

type Cache = { url?: string; instructions?: string; capabilities?: any; tools: any[] };
let cache: Cache = { tools: [] };
try { const c = JSON.parse(readFileSync(CACHE, "utf8")); if (Array.isArray(c?.tools)) cache = c; } catch {}

function target(): { url: string; headers: Record<string, string> } {
  const s = loadServers(STATE).find(x => x.name === NAME && x.type === "remote");
  if (!s?.url) throw new Error("MCP-Server " + NAME + " ist in der App nicht eingerichtet");
  return { url: s.url, headers: readSecretHeaders(STATE, NAME) };
}

// Eine Nachricht ans Backend; Antwort als JSON oder als SSE (die Nachricht mit passender id)
async function post(t: { url: string; headers: Record<string, string> }, session: string | null, msg: any, timeoutMs: number) {
  const h: Record<string, string> = { ...t.headers, "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (session) { h["mcp-session-id"] = session; h["mcp-protocol-version"] = PROTO; }
  const r = await fetch(t.url, { method: "POST", headers: h, body: JSON.stringify(msg), signal: AbortSignal.timeout(timeoutMs) });
  const sid = r.headers.get("mcp-session-id");
  if (msg.id === undefined) { await r.body?.cancel(); if (!r.ok) throw new Error("HTTP " + r.status); return { sid, res: null }; }
  if (!r.ok) throw new Error("HTTP " + r.status);
  const ct = r.headers.get("content-type") || "";
  const text = await r.text();
  let res: any = null;
  if (ct.includes("text/event-stream")) {
    for (const ev of text.split(/\r?\n\r?\n/)) {
      const data = ev.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n");
      if (!data) continue;
      try { const m = JSON.parse(data); if (m.id === msg.id) { res = m; break; } } catch {}
    }
  } else res = JSON.parse(text);
  if (!res) throw new Error("keine Antwort vom Backend");
  if (res.error) throw Object.assign(new Error(res.error.message || "Fehler vom Backend"), { rpc: res.error });
  return { sid, res: res.result };
}

let rid = 0;
async function withBackend<T>(fn: (call: (method: string, params?: any, ms?: number) => Promise<any>, init: any) => Promise<T>): Promise<T> {
  const t = target();
  const first = await post(t, null, { jsonrpc: "2.0", id: ++rid, method: "initialize", params: { protocolVersion: PROTO, capabilities: {}, clientInfo: { name: "herdr-mcp-bridge", version: "1" } } }, 10_000);
  const sid = first.sid;
  await post(t, sid, { jsonrpc: "2.0", method: "notifications/initialized" }, 10_000);
  try { return await fn(async (method, params = {}, ms = 300_000) => (await post(t, sid, { jsonrpc: "2.0", id: ++rid, method, params }, ms)).res, first.res); }
  finally { if (sid) fetch(t.url, { method: "DELETE", headers: { ...t.headers, "mcp-session-id": sid }, signal: AbortSignal.timeout(3000) }).catch(() => {}); }
}

const out = (m: any) => process.stdout.write(JSON.stringify(m) + "\n");
let clientReady = false;
let seenFp = "";   // Werkzeugliste, die der Agent zuletzt gesehen hat (initialize, tools/list)
let wake: (() => void) | null = null;
const fp = (x: any) => JSON.stringify(x);

async function poller() {
  let up = false, fails = 0;
  for (;;) {
    let delay: number;
    try {
      const fresh = await withBackend(async (call, init) => {
        const tools: any[] = []; let cursor: string | undefined;
        do { const r = await call("tools/list", cursor ? { cursor } : {}, 15_000); tools.push(...(r?.tools || [])); cursor = r?.nextCursor; } while (cursor);
        return { tools, instructions: init?.instructions, capabilities: init?.capabilities || {} };
      });
      if (!up) log("Backend erreichbar, " + fresh.tools.length + " Werkzeuge");
      up = true; fails = 0;
      if (fp(fresh.tools) !== fp(cache.tools) || fresh.instructions !== cache.instructions || fp(fresh.capabilities) !== fp(cache.capabilities)) {
        cache = { url: target().url, ...fresh };
        try { writeFileSync(CACHE + ".tmp", JSON.stringify(cache)); renameSync(CACHE + ".tmp", CACHE); } catch {}
        log("Werkzeugliste geändert, list_changed an den Agent");
        if (clientReady) out({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      }
      delay = POLL_UP;
    } catch (e: any) {
      if (up || fails === 0) log("Backend nicht erreichbar: " + (e?.message || e));
      up = false;
      delay = BACKOFF[Math.min(fails, BACKOFF.length - 1)];
      fails++;
    }
    await new Promise<void>(res => { const t = setTimeout(res, delay); wake = () => { clearTimeout(t); res(); }; });
    wake = null;
  }
}

const PASS = ["resources/list", "resources/read", "resources/templates/list", "prompts/list", "prompts/get", "completion/complete"];
async function handle(m: any) {
  const reply = (result: any) => out({ jsonrpc: "2.0", id: m.id, result });
  const fail = (code: number, message: string) => out({ jsonrpc: "2.0", id: m.id, error: { code, message } });
  if (m.id === undefined) {
    // Kam die frische Liste schon vor dem Ende der Einleitung, jetzt melden
    if (m.method === "notifications/initialized") { clientReady = true; if (fp(cache.tools) !== seenFp) out({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }); }
    return;
  }
  switch (m.method) {
    case "initialize": {
      seenFp = fp(cache.tools);
      const caps: any = { tools: { listChanged: true } };
      if (cache.capabilities?.resources) caps.resources = {};
      if (cache.capabilities?.prompts) caps.prompts = {};
      return reply({ protocolVersion: m.params?.protocolVersion || PROTO, capabilities: caps, serverInfo: { name: NAME + "-bridge", version: "1" }, ...(cache.instructions ? { instructions: cache.instructions } : {}) });
    }
    case "ping": return reply({});
    case "tools/list": clientReady = true; seenFp = fp(cache.tools); return reply({ tools: cache.tools });
    case "tools/call":
      try { return reply(await withBackend(call => call("tools/call", m.params))); }
      catch (e: any) {
        if (e?.rpc) return out({ jsonrpc: "2.0", id: m.id, error: e.rpc });
        log("Aufruf " + (m.params?.name || "?") + " fehlgeschlagen: " + (e?.message || e));
        wake?.();
        return reply({ isError: true, content: [{ type: "text", text: "MCP-Server " + NAME + " gerade nicht erreichbar: " + (e?.message || e) + ". Die Brücke verbindet von selbst neu, bitte in etwa 30 Sekunden erneut versuchen." }] });
      }
    default:
      if (PASS.includes(m.method)) {
        try { return reply(await withBackend(call => call(m.method, m.params, 60_000))); }
        catch (e: any) { return e?.rpc ? out({ jsonrpc: "2.0", id: m.id, error: e.rpc }) : fail(-32603, String(e?.message || e)); }
      }
      return fail(-32601, "Methode unbekannt: " + m.method);
  }
}

log("Start " + NAME + ", " + cache.tools.length + " Werkzeuge aus dem Cache");
void poller();
const dec = new TextDecoder();
let buf = "";
for await (const chunk of Bun.stdin.stream()) {
  buf += dec.decode(chunk, { stream: true });
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let m: any; try { m = JSON.parse(line); } catch { out({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); continue; }
    void handle(m);
  }
}
process.exit(0);
