// MCP-Server, die die App für die Agents verwaltet: Liste in <Zustandsordner>/mcp-servers.json (600), Geheimnisse
// getrennt in <Zustandsordner>/mcp-secrets/<name> (Kopfzeilen, "Name: Wert" je Zeile) und <name>.env (KEY=wert).
// Die Agent-Konfigurationen bekommen nie ein Token, nur den Starter der Brücke (bin/mcp-bridge.ts).
import { readFileSync, existsSync, mkdirSync, chmodSync, unlinkSync } from "fs";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";

export type Kind = "claude" | "codex" | "agy" | "opencode";
export const KINDS_MCP: Kind[] = ["claude", "codex", "agy", "opencode"];
export type McpServer = {
  name: string; type: "remote" | "local";
  url?: string; command?: string; args?: string[]; env?: Record<string, string>; secretEnv?: string[];
  agents: Partial<Record<Kind, boolean>>; managed: Partial<Record<Kind, boolean>>;
};
export class McpServerError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
// herdr ist der eigene MCP-Server der App (pocket-setup.sh); browser ist ein ganz normaler Eintrag der Liste
export const RESERVED = ["herdr"];
const LIST = "mcp-servers.json";
const SECRETS = "mcp-secrets";

export function loadServers(stateDir: string): McpServer[] {
  const f = join(stateDir, LIST);
  if (!existsSync(f)) return [];
  try {
    const j = JSON.parse(readFileSync(f, "utf8"));
    return Array.isArray(j?.servers) ? j.servers.filter((s: any) => s && typeof s.name === "string" && NAME_RE.test(s.name)) : [];
  } catch (e) { console.error("mcp-servers.json unlesbar:", e); return []; }
}

export function saveServers(stateDir: string, list: McpServer[]) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  writeAtomic(join(stateDir, LIST), JSON.stringify({ servers: list }, null, 2) + "\n", 0o600, true);
}

function secretDir(stateDir: string) {
  const d = join(stateDir, SECRETS);
  mkdirSync(d, { recursive: true, mode: 0o700 });
  chmodSync(d, 0o700);
  return d;
}
function readLines(f: string, sep: string): Record<string, string> {
  let t = ""; try { t = readFileSync(f, "utf8"); } catch { return {}; }
  const out: Record<string, string> = {};
  for (const line of t.split(/\r?\n/)) {
    const i = line.indexOf(sep); if (i <= 0) continue;
    out[line.slice(0, i).trim()] = line.slice(i + sep.length).trim();
  }
  return out;
}
function writeLines(stateDir: string, file: string, v: Record<string, string> | null, sep: string) {
  const f = join(secretDir(stateDir), file);
  if (!v || !Object.keys(v).length) { try { unlinkSync(f); } catch {} return; }
  for (const [k, x] of Object.entries(v)) if (/[\r\n]/.test(k + x) || !k.trim()) throw new McpServerError(400, "Ungültige Kopfzeile oder Variable");
  writeAtomic(f, Object.entries(v).map(([k, x]) => k + sep + x).join("\n") + "\n", 0o600, true);
}
export const readSecretHeaders = (stateDir: string, name: string) => readLines(join(stateDir, SECRETS, name), ": ");
export const writeSecretHeaders = (stateDir: string, name: string, h: Record<string, string> | null) => writeLines(stateDir, name, h, ": ");
export const readSecretEnv = (stateDir: string, name: string) => readLines(join(stateDir, SECRETS, name + ".env"), "=");
export const writeSecretEnv = (stateDir: string, name: string, e: Record<string, string> | null) => writeLines(stateDir, name + ".env", e, "=");

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);
function origin(u: string): string | null { try { const x = new URL(u); return x.protocol + "//" + x.host; } catch { return null; } }

// Zeigt die Adresse auf diesen Rechner? Loopback (127/8, ::1, IPv4-gemappt), 0.0.0.0 und die eigenen Adressen und Namen
function isLocal(host: string, localHosts: string[]): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return LOOPBACK.has(host) || LOOPBACK.has(h) || /^127\./.test(h) || /^::ffff:(7f[0-9a-f]{2}:|127\.)/.test(h) || h === "0:0:0:0:0:0:0:1"
    || localHosts.some(x => x.toLowerCase().replace(/^\[|\]$/g, "") === h);
}

export function validateServer(input: unknown, ctx: { existing: McpServer[]; selfUrls: string[]; appPort: number; editing?: string; localHosts?: string[] }): McpServer {
  const b: any = input && typeof input === "object" ? input : {};
  const name = String(b.name ?? "").trim();
  if (!NAME_RE.test(name)) throw new McpServerError(400, "Name: Kleinbuchstaben, Ziffern, - und _, höchstens 40 Zeichen");
  if (RESERVED.includes(name)) throw new McpServerError(400, "Der Name " + name + " ist vergeben");
  if (name !== ctx.editing && ctx.existing.some(s => s.name === name)) throw new McpServerError(400, "Den Namen " + name + " gibt es schon");
  const agents: Partial<Record<Kind, boolean>> = {};
  for (const k of KINDS_MCP) if (typeof b.agents?.[k] === "boolean") agents[k] = b.agents[k];
  // Eigentum kommt nie aus der Eingabe, nur aus dem gespeicherten Stand (die Route setzt es)
  const managed: Partial<Record<Kind, boolean>> = {};
  if (b.type === "remote") {
    const url = String(b.url ?? "").trim();
    let u: URL; try { u = new URL(url); } catch { throw new McpServerError(400, "Adresse ungültig"); }
    if (!/^https?:$/.test(u.protocol)) throw new McpServerError(400, "Nur http und https");
    const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
    if (isLocal(u.hostname, ctx.localHosts || []) && port === ctx.appPort) throw new McpServerError(400, "Die Adresse zeigt auf die App selbst");
    const o = origin(url);
    if (ctx.selfUrls.some(s => origin(s) === o)) throw new McpServerError(400, "Die Adresse zeigt auf die App selbst");
    return { name, type: "remote", url, agents, managed };
  }
  if (b.type === "local") {
    const command = String(b.command ?? "").trim();
    if (!command) throw new McpServerError(400, "Befehl fehlt");
    const args = Array.isArray(b.args) ? b.args.map(String) : [];
    const env: Record<string, string> = {};
    if (b.env && typeof b.env === "object") for (const [k, v] of Object.entries(b.env)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) env[k] = String(v);
    const secretEnv = Array.isArray(b.secretEnv) ? b.secretEnv.map(String).filter((k: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) : [];
    return { name, type: "local", command, args, env, ...(secretEnv.length ? { secretEnv } : {}), agents, managed };
  }
  throw new McpServerError(400, "Art fehlt (remote oder local)");
}

// Für die Oberfläche: nie ein Token, Werte von Variablen nur maskiert
export function publicView(stateDir: string, s: McpServer): McpServer & { hasSecret: boolean } {
  const hasSecret = s.type === "remote" ? Object.keys(readSecretHeaders(stateDir, s.name)).length > 0 : Object.keys(readSecretEnv(stateDir, s.name)).length > 0;
  const v: any = { ...s, hasSecret };
  if (s.env) v.env = Object.fromEntries(Object.keys(s.env).map(k => [k, "***"]));
  return v;
}

// Ist die Liste lesbar? Eine beschädigte Datei darf nie durch eine leere Liste ersetzt werden.
export function serversReadable(stateDir: string): boolean {
  const f = join(stateDir, LIST);
  if (!existsSync(f)) return true;
  try { return Array.isArray(JSON.parse(readFileSync(f, "utf8"))?.servers); } catch { return false; }
}
