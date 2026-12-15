// Kleiner MCP-Testserver (Streamable HTTP) für die Tests der Brücke: antwortet als JSON oder als SSE
export type TestServer = { url: string; stop(): void; setTools(t: string[]): void; setToken(t: string): void; calls: any[] };

export function startTestServer(o: { sse?: boolean; token?: string; tools?: string[] } = {}): TestServer {
  let tools = o.tools ?? ["eins", "zwei"];
  let token = o.token ?? "";
  const calls: any[] = [];
  let n = 0;
  const srv = Bun.serve({
    port: 0,
    async fetch(req) {
      if (req.method === "DELETE") return new Response(null, { status: 200 });
      if (token && req.headers.get("authorization") !== "Bearer " + token) return new Response("nein", { status: 401 });
      const m: any = await req.json();
      calls.push({ method: m.method, params: m.params, auth: req.headers.get("authorization"), session: req.headers.get("mcp-session-id") });
      if (m.id === undefined) return new Response(null, { status: 202 });
      let result: any;
      const h: Record<string, string> = {};
      if (m.method === "initialize") {
        result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "test", version: "1" }, instructions: "Testserver" };
        h["mcp-session-id"] = "s" + (++n);
      } else if (m.method === "tools/list") result = { tools: tools.map(name => ({ name, description: name, inputSchema: { type: "object" } })) };
      else if (m.method === "tools/call") result = { content: [{ type: "text", text: "ok " + m.params.name }] };
      else return Response.json({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "unbekannt" } });
      const msg = { jsonrpc: "2.0", id: m.id, result };
      if (o.sse) {
        const body = "event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: "x" } }) + "\n\n" +
          "event: message\ndata: " + JSON.stringify(msg) + "\n\n";
        return new Response(body, { headers: { ...h, "content-type": "text/event-stream" } });
      }
      return Response.json(msg, { headers: h });
    },
  });
  return { url: "http://127.0.0.1:" + srv.port + "/mcp", stop: () => srv.stop(true), setTools: t => { tools = t; }, setToken: t => { token = t; }, calls };
}
