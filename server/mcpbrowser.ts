// Übernahme des Browser-MCP-Servers in die Liste der App (einmalig und idempotent, vor jedem Abgleich).
// install.sh bzw. pocket-setup.sh trägt beim ersten Einschalten des Browsers einen Eintrag "browser" (@playwright/mcp) bei den
// Agents ein. Fehlt "browser" in der Liste, wird er wie jeder andere lokale Server übernommen: Befehl und Argumente wie gefunden,
// Variablen als geheim (wie die Übernahme aus Claude Code), Haken und Eigentum bei jeder Agent-Art, die den Eintrag hatte.
// Danach ist er ein normaler Eintrag; pocket-setup.sh lässt ihn in Ruhe, solange er in der Liste steht.
// Wählt man den Browser in install-legacy.sh ab, muss er auch aus der Liste (dropBrowser), sonst trägt ihn der nächste
// Abgleich wieder ein. Aufruf dort, bei gestoppter App: HERDR_APP_STATE=... bun server/mcpbrowser.ts off
import { homedir } from "os";
import { join } from "path";
import type { Run } from "./browserctl.ts";
import { type Kind, type McpServer, KINDS_MCP, loadServers, saveServers, writeSecretEnv, serversReadable } from "./mcpservers.ts";
import { current, removeServer } from "./mcpwriters.ts";
import { runCmd } from "./proc.ts";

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

// Den vom Installer eingerichteten Browser aus der Liste und bei allen Agents entfernen, die ihn von der App haben. Kennzeichen
// ist der Ausgabeordner des Installers; ein selbst angelegter Server namens browser bleibt. true, wenn einer entfernt wurde
export async function dropBrowser(run: Run, home: string, stateDir: string): Promise<boolean> {
  if (!serversReadable(stateDir)) throw new Error("mcp-servers.json ist beschädigt, bitte prüfen");
  const list = loadServers(stateDir), s = list.find(x => x.name === BROWSER_NAME);
  if (!s || !(s.args || []).includes(join(home, ".cache", "playwright-mcp"))) return false;
  for (const k of KINDS_MCP) await removeServer(run, home, k, s);
  saveServers(stateDir, list.filter(x => x !== s));
  writeSecretEnv(stateDir, BROWSER_NAME, null);
  return true;
}

if (import.meta.main) {
  if (process.argv[2] !== "off") { console.error("Aufruf: bun server/mcpbrowser.ts off"); process.exit(2); }
  const run: Run = async (cmd, timeoutMs) => { const r = await runCmd(cmd, { timeoutMs }); return { code: r.code, out: r.out + r.err }; };
  try {
    if (await dropBrowser(run, homedir(), process.env.HERDR_APP_STATE || join(homedir(), ".config", "herdr-app"))) console.log("entfernt");
  } catch (e: any) { console.error(e?.message || e); process.exit(1); }
}
