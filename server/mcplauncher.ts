// Fester Starter der MCP-Brücke: Die Agent-Konfigurationen enthalten nur diesen Pfad, damit Updates und PR-Wechsel
// (andere App-Ordner, andere bun-Version) die Einträge nicht ungültig machen. Ohne Docker liegt er in ~/.local/bin und
// wird beim Start der App auf die laufende Installation gesetzt; im Docker-Image liegt er fest neben der Brücke.
import { readFileSync, mkdirSync, chmodSync } from "fs";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";

export function ensureLauncher(o: { home: string; appRoot: string; bun: string; docker: boolean }): string {
  if (o.docker) return join(o.appRoot, "bin", "herdr-mcp-bridge");
  const p = join(o.home, ".local", "bin", "herdr-mcp-bridge");
  const body = "#!/bin/sh\n# Starter der MCP-Brücke von herdr-pocket, von der App geschrieben\nexec \"" + o.bun + "\" \"" + join(o.appRoot, "bin", "mcp-bridge.ts") + "\" \"$@\"\n";
  let old = ""; try { old = readFileSync(p, "utf8"); } catch {}
  if (old !== body) { mkdirSync(join(o.home, ".local", "bin"), { recursive: true }); writeAtomic(p, body, 0o755, true); }
  chmodSync(p, 0o755);
  return p;
}
