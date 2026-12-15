// Kleiner MCP-Client (Streamable HTTP) für die Brücke und die Zustandsprüfung der App: je Aufgabe eine eigene Sitzung
// (initialize, notifications/initialized, Aufrufe, DELETE). Antworten als JSON oder SSE (die Nachricht mit passender id).
export const PROTO = "2025-06-18";
export type Target = { url: string; headers: Record<string, string> };
export type Call = (method: string, params?: any, ms?: number) => Promise<any>;

let rid = 0;
async function post(t: Target, session: string | null, msg: any, timeoutMs: number, f: typeof fetch) {
  const h: Record<string, string> = { ...t.headers, "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (session) { h["mcp-session-id"] = session; h["mcp-protocol-version"] = PROTO; }
  const r = await f(t.url, { method: "POST", headers: h, body: JSON.stringify(msg), signal: AbortSignal.timeout(timeoutMs) });
  const sid = r.headers.get("mcp-session-id");
  if (msg.id === undefined) { await r.body?.cancel(); if (!r.ok) throw new Error("HTTP " + r.status); return { sid, res: null }; }
  if (!r.ok) { await r.body?.cancel(); throw new Error("HTTP " + r.status); }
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

export async function withSession<T>(t: Target, fn: (call: Call, init: any) => Promise<T>, f: typeof fetch = fetch): Promise<T> {
  const first = await post(t, null, { jsonrpc: "2.0", id: ++rid, method: "initialize", params: { protocolVersion: PROTO, capabilities: {}, clientInfo: { name: "herdr-mcp-bridge", version: "1" } } }, 10_000, f);
  const sid = first.sid;
  await post(t, sid, { jsonrpc: "2.0", method: "notifications/initialized" }, 10_000, f);
  try { return await fn(async (method, params = {}, ms = 300_000) => (await post(t, sid, { jsonrpc: "2.0", id: ++rid, method, params }, ms, f)).res, first.res); }
  finally { if (sid) f(t.url, { method: "DELETE", headers: { ...t.headers, "mcp-session-id": sid }, signal: AbortSignal.timeout(3000) }).catch(() => {}); }
}

export async function listTools(call: Call, ms = 15_000): Promise<any[]> {
  const tools: any[] = []; let cursor: string | undefined;
  do { const r = await call("tools/list", cursor ? { cursor } : {}, ms); tools.push(...(r?.tools || [])); cursor = r?.nextCursor; } while (cursor);
  return tools;
}
