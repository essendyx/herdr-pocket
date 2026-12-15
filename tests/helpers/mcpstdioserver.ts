// Winziger MCP-Server über stdio für die Tests von "Testen" bei lokalen Servern.
// Argumente: --tools a,b,c (Werkzeuge), --crash (beendet sich sofort mit Code 3), --hang (antwortet nie), --need-env NAME (Fehler ohne NAME)
const argv = process.argv.slice(2);
const opt = (n: string) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
if (argv.includes("--crash")) { console.error("kaputt gestartet"); process.exit(3); }
const tools = (opt("--tools") ?? "eins,zwei").split(",").filter(Boolean);
const need = opt("--need-env");
const hang = argv.includes("--hang");
let buf = "";
const out = (m: any) => process.stdout.write(JSON.stringify(m) + "\n");
process.stdin.on("data", (c: Buffer) => {
  buf += c.toString();
  let i: number;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim() || hang) continue;
    const m = JSON.parse(line);
    if (m.id === undefined) continue;
    if (m.method === "initialize") {
      if (need && !process.env[need]) out({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: need + " fehlt" } });
      else out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } });
    } else if (m.method === "tools/list") {
      // zwei Seiten, damit der Client der Seitenmarke folgt
      const half = Math.ceil(tools.length / 2);
      const page = m.params?.cursor ? tools.slice(half) : tools.slice(0, half);
      out({ jsonrpc: "2.0", id: m.id, result: { tools: page.map(name => ({ name, inputSchema: { type: "object" } })), ...(m.params?.cursor || half >= tools.length ? {} : { nextCursor: "p2" }) } });
    } else out({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "unbekannt" } });
  }
});
process.stdin.on("end", () => process.exit(0));
