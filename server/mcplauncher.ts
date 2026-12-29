// Fester Starter der MCP-Brücke: Die Agent-Konfigurationen enthalten nur diesen Pfad, damit Updates und PR-Wechsel
// (andere App-Ordner, andere bun-Version) die Einträge nicht ungültig machen. Ohne Docker liegt er in ~/.local/bin und
// wird beim Start der App auf die laufende Installation gesetzt; im Docker-Image liegt er fest neben der Brücke.
import { readFileSync, mkdirSync, chmodSync } from "fs";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";

// Ebenso der Starter des Wächters für Agents aus Webhooks (GUARD)
export const BRIDGE = { name: "herdr-mcp-bridge", script: "mcp-bridge.ts", what: "MCP-Brücke" }, GUARD = { name: "herdr-webhook-guard", script: "webhook-guard.ts", what: "Webhook-Wächter" },
  // Der eigene MCP-Server der App (mcpself.ts), nur ohne Docker
  SELF = { name: "herdr-mcp", script: "herdr-mcp.ts", what: "MCP-Server der App" };
export function ensureLauncher(o: { home: string; appRoot: string; bun: string; docker: boolean }, t = BRIDGE): string {
  if (o.docker) return join(o.appRoot, "bin", t.name);
  const p = join(o.home, ".local", "bin", t.name);
  const body = "#!/bin/sh\n# Starter von herdr-pocket (" + t.what + "), von der App geschrieben\nexec \"" + o.bun + "\" \"" + join(o.appRoot, "bin", t.script) + "\" \"$@\"\n";
  let old = ""; try { old = readFileSync(p, "utf8"); } catch {}
  if (old !== body) { mkdirSync(join(o.home, ".local", "bin"), { recursive: true }); writeAtomic(p, body, 0o755, true); }
  chmodSync(p, 0o755);
  return p;
}
