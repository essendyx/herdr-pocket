// Übernahme des Browser-MCP-Servers in die Liste der App (einmalig und idempotent, vor jedem Abgleich).
// install.sh bzw. pocket-setup.sh trägt beim ersten Einschalten des Browsers einen Eintrag "browser" (@playwright/mcp) bei den
// Agents ein. Fehlt "browser" in der Liste, wird er wie jeder andere lokale Server übernommen: Befehl und Argumente wie gefunden,
// Variablen als geheim (wie die Übernahme aus Claude Code), Haken und Eigentum bei jeder Agent-Art, die den Eintrag hatte.
// Danach ist er ein normaler Eintrag; pocket-setup.sh lässt ihn in Ruhe, solange er in der Liste steht.
import type { Run } from "./browserctl.ts";
import { type Kind, type McpServer, loadServers, saveServers, writeSecretEnv, serversReadable } from "./mcpservers.ts";
import { current } from "./mcpwriters.ts";

export const BROWSER_NAME = "browser";
const PKG = "@playwright/mcp";
const isPlaywright = (e: { command: string; args: string[] } | null) => !!e && [e.command, ...e.args].some(x => String(x).includes(PKG));

// Ergebnis: true, wenn die Liste jetzt einen übernommenen Eintrag "browser" hat (sonst false)
export async function adoptBrowser(run: Run, home: string, stateDir: string, kinds: Kind[]): Promise<boolean> {
  if (!serversReadable(stateDir)) return false;
  const list = loadServers(stateDir);
  if (list.some(s => s.name === BROWSER_NAME)) return false;
  const found: Partial<Record<Kind, { command: string; args: string[]; env?: Record<string, string> }>> = {};
  for (const k of kinds) {
    const e = await current(run, home, k, BROWSER_NAME).catch(() => null);
    if (isPlaywright(e)) found[k] = e!;
  }
  const ks = Object.keys(found) as Kind[];
  if (!ks.length) return false;
  const e = found.claude || found[ks[0]]!;
  const env = Object.fromEntries(Object.entries(e.env || {}).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).map(([k, v]) => [k, String(v)]));
  writeSecretEnv(stateDir, BROWSER_NAME, Object.keys(env).length ? env : null);
  const s: McpServer = {
    name: BROWSER_NAME, type: "local", command: e.command, args: e.args.map(String), env: {},
    ...(Object.keys(env).length ? { secretEnv: Object.keys(env) } : {}),
    agents: Object.fromEntries(ks.map(k => [k, true])), managed: Object.fromEntries(ks.map(k => [k, true])),
  };
  list.push(s);
  saveServers(stateDir, list);
  return true;
}
