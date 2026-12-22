// Welche MCP-Server jeder Agent-Art tatsächlich zur Verfügung stehen, global und in einem Projekt: auch Einträge, die die App nicht
// selbst angelegt hat. Dazu das Ein- und Ausschalten mit den eigenen Schaltern der Agents, ohne den Eintrag zu löschen:
//   Claude Code  deniedMcpServers [{serverName}] in ~/.claude/settings.json (global) und <projekt>/.claude/settings.local.json;
//                wirkt auch auf Plugins und claude.ai-Connectors. ~/.claude.json wird nur gelesen, laufende Sitzungen schreiben sie.
//   Codex        enabled im Abschnitt [mcp_servers.<name>] von ~/.codex/config.toml bzw. <projekt>/.codex/config.toml (nur vertraute Projekte)
//   opencode     mcp.<name>.enabled in ~/.config/opencode/opencode.json bzw. im Projekt (opencode.json, .opencode/opencode.json)
//   Antigravity  disabled in ~/.gemini/config/mcp_config.json; <projekt>/.agents/mcp_config.json wird nur angezeigt
// Nach außen gehen nie Werte von Variablen oder Kopfzeilen, Adressen und Befehle nur bereinigt (cleanTarget).
import { existsSync, mkdirSync, readFileSync, realpathSync } from "fs";
import { basename, dirname, join } from "path";
import { writeAtomic } from "./atomic.ts";
import { type Kind, type McpServer, McpServerError, RESERVED, loadServers } from "./mcpservers.ts";

export type EntrySource = "app" | "user" | "local" | "file" | "plugin" | "connector" | "herdr";
// Wodurch ein Server aus ist: global gesperrt, im Projekt gesperrt, in der geteilten .claude/settings.json, im /mcp-Menü von
// Claude Code, Projekt bei Codex nicht vertraut, .mcp.json noch nicht freigegeben, alle claude.ai-Connectors aus
export type OffBy = "global" | "project" | "shared" | "menu" | "untrusted" | "approval" | "connectors";
export type AgentEntry = {
  kind: Kind; name: string; scope: "global" | "project"; source: EntrySource; type: "remote" | "local" | "unknown";
  target: string; file: string; secret: boolean; enabled: boolean; offBy?: OffBy; switchable: boolean;
};
export type AgentCtx = { home: string; codexHome?: string; stateDir: string };

type Json = Record<string, any>;
const isObj = (x: unknown): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
export const BRIDGE = "herdr-mcp-bridge";

// ---------- Geheimnisse ----------

const SECRET_NAME = /token|secret|passw|pwd|api[-_]?key|access[-_]?key|private[-_]?key|^-{0,2}key$|auth|bearer|credential|cookie|signature|^-{0,2}sig$|header|^-H$/i;
const SECRET_PREFIX = /^(sk-|sk_|pk_|rk_|ghp_|gho_|ghs_|github_pat_|glpat-|xox[a-z]-|AIza|hf_|eyJ|AKIA|npg_|Bearer\s)/;
export function looksSecret(v: string): boolean {
  return SECRET_PREFIX.test(v) || (/^[A-Za-z0-9_+=~-]{20,}$/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v));
}
const HIDDEN = "…";
function cleanUrl(raw: string): string {
  let u: URL; try { u = new URL(raw); } catch { return raw.split(/[?#]/)[0].split("/").map(p => (looksSecret(p) ? HIDDEN : p.replace(/^.*@/, HIDDEN + "@"))).join("/"); }
  const path = u.pathname.split("/").map(p => (looksSecret(p) ? HIDDEN : p)).join("/");
  return u.protocol + "//" + u.host + (path === "/" && !raw.endsWith("/") ? "" : path) + (u.search ? "?" + HIDDEN : "");
}
export function cleanTarget(e: { url?: string; command?: string; args?: string[] }): string {
  if (e.url) return cleanUrl(e.url);
  const out: string[] = [];
  let hide = false;
  for (const a of [e.command || "", ...(e.args || [])]) {
    if (hide && !a.startsWith("-")) { out.push(HIDDEN); hide = false; continue; }
    hide = false;
    const eq = /^(-{0,2}[A-Za-z_][\w-]*)=(.*)$/s.exec(a);
    if (eq) { out.push(eq[1] + "=" + (SECRET_NAME.test(eq[1]) || looksSecret(eq[2]) || !eq[1].startsWith("-") ? HIDDEN : /^https?:/.test(eq[2]) ? cleanUrl(eq[2]) : eq[2])); continue; }
    if (/^https?:\/\//.test(a)) { out.push(cleanUrl(a)); continue; }
    if (looksSecret(a) || /^[\w-]+:\s/.test(a) || /:\/\/[^/\s]*@/.test(a)) { out.push(HIDDEN); continue; }
    if (a.startsWith("-") && SECRET_NAME.test(a)) hide = true;
    out.push(a);
  }
  const t = out.join(" ").trim();
  return t.length > 200 ? t.slice(0, 200) + " " + HIDDEN : t;
}
// Für das Hinzufügen per Fernsteuerung: Grund, warum die Angaben nach einem Geheimnis aussehen (nie mit dem Wert), sonst null
export function secretIn(b: { url?: string; command?: string; args?: string[] }): string | null {
  if (b.url) {
    let u: URL; try { u = new URL(b.url); } catch { return null; }
    if (u.username || u.password) return "the URL contains a user name or password";
    for (const [k, v] of u.searchParams) if (SECRET_NAME.test(k) || looksSecret(v)) return "the query parameter " + (looksSecret(k) ? "in the URL" : k) + " looks like a secret";
    if (u.hash) return "the URL has a fragment (#)";
    if (u.pathname.split("/").some(looksSecret)) return "a part of the URL path looks like a key";
    return null;
  }
  for (const a of [b.command || "", ...(b.args || [])]) {
    if (/^https?:\/\//.test(a)) { const s = secretIn({ url: a }); if (s) return s; continue; }
    if (looksSecret(a)) return "an argument looks like a key";
    if (/:\/\/[^/\s]*@/.test(a)) return "an argument contains a user name or password";
    if (/^(-{1,2}[\w-]+|[A-Za-z_]\w*)(=|$)/.test(a) && SECRET_NAME.test(a.split("=")[0]) && a !== b.command) return "an argument seems to carry a secret (" + a.split("=")[0] + ")";
    if (a.includes("=") && looksSecret(a.slice(a.indexOf("=") + 1))) return "an argument looks like a key";
    if (/^[\w-]+:\s/.test(a)) return "an argument looks like a header";
  }
  return null;
}

// ---------- Dateien lesen ----------

// null: Datei da, aber nicht lesbar (ungültig); {}: fehlt
function readObj(f: string, parse: (t: string) => unknown = JSON.parse): Json | null {
  if (!existsSync(f)) return {};
  try { const o = parse(readFileSync(f, "utf8")); return isObj(o) ? o : null; } catch { return null; }
}
const jsonc = (t: string) => (Bun as any).JSONC.parse(t);
const toml = (t: string) => (Bun as any).TOML.parse(t);

const P = {
  claudeJson: (c: AgentCtx) => join(c.home, ".claude.json"),
  claudeSettings: (c: AgentCtx) => join(c.home, ".claude", "settings.json"),
  claudeLocal: (d: string) => join(d, ".claude", "settings.local.json"),
  claudeShared: (d: string) => join(d, ".claude", "settings.json"),
  mcpJson: (d: string) => join(d, ".mcp.json"),
  codex: (c: AgentCtx) => join(c.codexHome || join(c.home, ".codex"), "config.toml"),
  codexProject: (d: string) => join(d, ".codex", "config.toml"),
  opencode: (c: AgentCtx) => ["opencode.json", "opencode.jsonc"].map(f => join(c.home, ".config", "opencode", f)),
  // spätere Dateien gewinnen
  opencodeProject: (d: string) => ["opencode.json", "opencode.jsonc", ".opencode/opencode.json", ".opencode/opencode.jsonc"].map(f => join(d, f)),
  agy: (c: AgentCtx) => join(c.home, ".gemini", "config", "mcp_config.json"),
  agyProject: (d: string) => join(d, ".agents", "mcp_config.json"),
};
const DENY = "deniedMcpServers";
const denied = (o: Json | null): Set<string> => new Set((Array.isArray(o?.[DENY]) ? o![DENY] : []).filter((x: any) => isObj(x) && typeof x.serverName === "string").map((x: any) => x.serverName));
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter(y => typeof y === "string") : []);

// Einmal je Anfrage lesen: ~/.claude.json kann groß sein, und die Übersicht geht über alle Projekte
export type Globals = { list: McpServer[]; claudeJson: Json; claudeSettings: Json; plugins: { name: string; def: Json; file: string }[]; codex: Json; unreadable: string[] };
export function loadGlobals(c: AgentCtx): Globals {
  const unreadable: string[] = [];
  const get = (f: string, parse?: (t: string) => unknown) => { const o = readObj(f, parse); if (!o) unreadable.push(f); return o || {}; };
  const claudeSettings = get(P.claudeSettings(c));
  return { list: loadServers(c.stateDir), claudeJson: get(P.claudeJson(c)), claudeSettings, plugins: pluginServers(c, claudeSettings), codex: get(P.codex(c), toml), unreadable };
}
// MCP-Server aus eingeschalteten Plugins: .mcp.json oder mcpServers in plugin.json, in Claude Code als plugin:<plugin>:<server>
function pluginServers(c: AgentCtx, settings: Json): { name: string; def: Json; file: string }[] {
  const on = isObj(settings.enabledPlugins) ? Object.keys(settings.enabledPlugins).filter(k => settings.enabledPlugins[k] === true) : [];
  if (!on.length) return [];
  const inst = readObj(join(c.home, ".claude", "plugins", "installed_plugins.json"))?.plugins;
  const out: { name: string; def: Json; file: string }[] = [];
  for (const id of on) {
    const rec = Array.isArray(inst?.[id]) ? inst[id].find((x: any) => x?.scope === "user") : null;
    if (typeof rec?.installPath !== "string") continue;
    const own = join(rec.installPath, ".mcp.json"), man = join(rec.installPath, ".claude-plugin", "plugin.json");
    const a = readObj(own) || {}, b = readObj(man) || {};
    for (const [f, s] of [[own, isObj(a.mcpServers) ? a.mcpServers : a], [man, b.mcpServers]] as const)
      if (isObj(s)) for (const [n, def] of Object.entries(s)) {
        const name = "plugin:" + id.split("@")[0] + ":" + n;
        if (isObj(def) && !out.some(x => x.name === name)) out.push({ name, def, file: f });
      }
  }
  return out;
}

// ---------- Bestand ----------

const cmdOf = (d: Json): { url?: string; command?: string; args?: string[] } => {
  const url = [d.url, d.serverUrl, d.httpUrl].find(x => typeof x === "string");
  if (url) return { url };
  if (Array.isArray(d.command)) return { command: String(d.command[0] ?? ""), args: d.command.slice(1).map(String) };
  return { command: typeof d.command === "string" ? d.command : "", args: Array.isArray(d.args) ? d.args.map(String) : [] };
};
const isBridge = (d: Json) => basename(cmdOf(d).command || "") === BRIDGE;
const hasKeys = (x: unknown) => isObj(x) && Object.keys(x).length > 0;

function entry(g: Globals, kind: Kind, name: string, def: Json, scope: "global" | "project", source: EntrySource, file: string): AgentEntry {
  const own = g.list.find(s => s.name === name);
  const byApp = isBridge(def) || (scope === "global" && !!own?.managed[kind]);
  const real = byApp && own ? own : cmdOf(def);
  return {
    kind, name, scope, file, enabled: true, switchable: true,
    source: RESERVED.includes(name) ? "herdr" : byApp ? "app" : source,
    type: real.url ? "remote" : real.command ? "local" : "unknown", target: cleanTarget(real),
    secret: hasKeys(def.headers) || hasKeys(def.http_headers) || hasKeys(def.env_http_headers) || !!def.bearer_token_env_var || (!byApp && (hasKeys(def.env) || hasKeys(def.environment))),
  };
}
const off = (e: AgentEntry, by: OffBy) => { if (e.enabled) { e.enabled = false; e.offBy = by; } };

function claudeEntries(c: AgentCtx, g: Globals, dir: string | null): AgentEntry[] {
  const m = new Map<string, AgentEntry>();
  const put = (e: AgentEntry) => m.set(e.name, e);
  const cj = g.claudeJson, pj: Json = dir && isObj(cj.projects?.[dir]) ? cj.projects[dir] : {};
  const cjf = P.claudeJson(c);
  // Rangfolge von Claude Code: local vor project vor user vor Plugin vor Connector
  for (const n of strs(cj.claudeAiMcpEverConnected)) {
    const e = entry(g, "claude", n, {}, "global", "connector", cjf);
    e.type = "remote";
    if (g.claudeSettings.disableClaudeAiConnectors === true) off(e, "connectors");
    put(e);
  }
  for (const p of g.plugins) put(entry(g, "claude", p.name, p.def, "global", "plugin", p.file));
  if (isObj(cj.mcpServers)) for (const [n, d] of Object.entries(cj.mcpServers)) if (isObj(d)) put(entry(g, "claude", n, d, "global", "user", cjf));
  const denyAll = denied(g.claudeSettings);
  if (dir) {
    const local = readObj(P.claudeLocal(dir)) || {}, shared = readObj(P.claudeShared(dir)) || {};
    const file = readObj(P.mcpJson(dir))?.mcpServers;
    const all = local.enableAllProjectMcpServers === true || shared.enableAllProjectMcpServers === true || g.claudeSettings.enableAllProjectMcpServers === true;
    const yes = new Set([local, shared, pj, g.claudeSettings].flatMap(o => strs(o.enabledMcpjsonServers))), no = new Set([local, shared, pj, g.claudeSettings].flatMap(o => strs(o.disabledMcpjsonServers)));
    if (isObj(file)) for (const [n, d] of Object.entries(file)) if (isObj(d)) {
      const e = entry(g, "claude", n, d, "project", "file", P.mcpJson(dir));
      if (no.has(n) || !(all || yes.has(n))) off(e, "approval");
      put(e);
    }
    if (isObj(pj.mcpServers)) for (const [n, d] of Object.entries(pj.mcpServers)) if (isObj(d)) put(entry(g, "claude", n, d, "project", "local", cjf));
    const dl = denied(local), ds = denied(shared), menu = new Set(strs(pj.disabledMcpServers));
    for (const e of m.values()) { if (denyAll.has(e.name)) off(e, "global"); if (ds.has(e.name)) off(e, "shared"); if (menu.has(e.name)) off(e, "menu"); if (dl.has(e.name)) off(e, "project"); }
  } else for (const e of m.values()) if (denyAll.has(e.name)) off(e, "global");
  return [...m.values()];
}

// Gemeinsames Muster von Codex und opencode: Ebenen Feld für Feld übereinander, "enabled" der obersten Ebene gilt
function layered(g: Globals, kind: Kind, layers: { servers: unknown; scope: "global" | "project"; file: string }[]): AgentEntry[] {
  const defs = new Map<string, { def: Json; scope: "global" | "project"; file: string; offBy?: OffBy }>();
  for (const l of layers) if (isObj(l.servers)) for (const [n, d] of Object.entries(l.servers)) {
    if (!isObj(d)) continue;
    const old = defs.get(n), real = !!(d.command || d.url);
    if (!old && !real) continue;   // nur ein Schalter ohne Server dahinter
    defs.set(n, {
      def: { ...(old?.def || {}), ...d }, scope: real ? l.scope : old!.scope, file: real ? l.file : old!.file,
      offBy: d.enabled === false ? l.scope : d.enabled === true ? undefined : old?.offBy,
    });
  }
  return [...defs].map(([n, x]) => { const e = entry(g, kind, n, x.def, x.scope, x.scope === "global" ? "user" : "file", x.file); if (x.offBy) off(e, x.offBy); return e; });
}
export const codexTrusted = (g: Globals, dir: string) => g.codex.projects?.[dir]?.trust_level === "trusted";
function codexEntries(c: AgentCtx, g: Globals, dir: string | null): AgentEntry[] {
  const base = { servers: g.codex.mcp_servers, scope: "global" as const, file: P.codex(c) };
  if (!dir) return layered(g, "codex", [base]);
  const pf = P.codexProject(dir), servers = readObj(pf, toml)?.mcp_servers;
  const own = { servers, scope: "project" as const, file: pf };
  if (codexTrusted(g, dir)) return layered(g, "codex", [base, own]);
  // Nicht vertraut: Codex liest die Projektdatei gar nicht
  const l = layered(g, "codex", [base]);
  for (const e of layered(g, "codex", [own])) if (!l.some(x => x.name === e.name)) { e.enabled = false; e.offBy = "untrusted"; l.push(e); }
  return l;
}
function opencodeEntries(c: AgentCtx, g: Globals, dir: string | null): AgentEntry[] {
  const at = (scope: "global" | "project") => (file: string) => ({ servers: readObj(file, jsonc)?.mcp, scope, file });
  return layered(g, "opencode", [...P.opencode(c).map(at("global")), ...(dir ? P.opencodeProject(dir).map(at("project")) : [])]);
}
function agyEntries(c: AgentCtx, g: Globals, dir: string | null): AgentEntry[] {
  const out: AgentEntry[] = [];
  const add = (f: string, scope: "global" | "project") => {
    const s = readObj(f)?.mcpServers;
    if (isObj(s)) for (const [n, d] of Object.entries(s)) if (isObj(d)) {
      const e = entry(g, "agy", n, d, scope, scope === "global" ? "user" : "file", f);
      if (d.disabled === true) off(e, scope);
      // Wie Antigravity beide Ebenen verrechnet, ist nicht dokumentiert: im Projekt nur anzeigen
      if (dir) e.switchable = false;
      out.push(e);
    }
  };
  add(P.agy(c), "global");
  if (dir) add(P.agyProject(dir), "project");
  return out;
}

// Was der Agent-Art zur Verfügung steht: global (dir null) oder in einem Projektordner (mit den globalen, so wie sie dort gelten)
export function agentEntries(c: AgentCtx, kind: Kind, dir: string | null, g: Globals = loadGlobals(c)): AgentEntry[] {
  const l = kind === "claude" ? claudeEntries(c, g, dir) : kind === "codex" ? codexEntries(c, g, dir) : kind === "opencode" ? opencodeEntries(c, g, dir) : agyEntries(c, g, dir);
  for (const e of l) if (e.source === "herdr" || e.offBy === "approval" || e.offBy === "untrusted" || e.offBy === "connectors" || e.offBy === "menu" || e.offBy === "shared" || (e.offBy === "global" && dir && kind === "claude")) e.switchable = false;
  return l.sort((a, b) => a.name.localeCompare(b.name));
}
// Nur was in diesem Projekt anders ist als global: eigene Einträge und Schalter
export const projectOnly = (l: AgentEntry[]) => l.filter(e => e.scope === "project" || (e.offBy && e.offBy !== "global" && e.offBy !== "connectors"));

// ---------- Schalten ----------

const bad = (msg: string, status = 409): never => { throw new McpServerError(status, msg); };
const unreadable = (f: string) => bad("Datei nicht lesbar oder mit Kommentaren, die App ändert sie nicht: " + f);

// Projektdateien nur innerhalb des Projektordners schreiben (kein Link nach außen aus einem fremden Repo)
function guardInside(dir: string, f: string) {
  const root = realpathSync(dir);
  let p = f;
  while (!existsSync(p)) p = dirname(p);
  const r = realpathSync(p);
  if (r !== root && !r.startsWith(root + "/")) bad("Die Datei zeigt aus dem Projektordner heraus: " + f);
}
function editJson(f: string, fn: (o: Json) => void, mode: number) {
  const o = readObj(f);
  if (!o) return unreadable(f);
  fn(o!);
  mkdirSync(dirname(f), { recursive: true });
  writeAtomic(f, JSON.stringify(o, null, 2) + "\n", mode);
}

function claudeDeny(f: string, name: string, deny: boolean) {
  if (!deny && !denied(readObj(f)).has(name)) return;
  editJson(f, o => {
    const cur: any[] = Array.isArray(o[DENY]) ? o[DENY] : [];
    const rest = cur.filter(x => !(isObj(x) && x.serverName === name));
    if (deny) rest.push({ serverName: name });
    if (rest.length) o[DENY] = rest; else delete o[DENY];
  }, 0o600);
}

// config.toml zeilenweise ändern, damit Kommentare und Reihenfolge bleiben; danach geprüft, dass sich nur das Gewollte geändert hat
const sorted = (x: any): any => (Array.isArray(x) ? x.map(sorted) : isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, sorted(x[k])])) : x);
const tomlKey = (n: string) => (/^[A-Za-z0-9_-]+$/.test(n) ? n : JSON.stringify(n));
type TomlChange = { enabled: boolean } | { remove: true } | { def: Json };
export function tomlEdit(text: string, name: string, ch: TomlChange): string | null {
  let old: Json; try { old = toml(text); } catch { return null; }
  const want = JSON.parse(JSON.stringify(old));
  want.mcp_servers = isObj(want.mcp_servers) ? want.mcp_servers : {};
  const lines = text.split("\n");
  const esc = name.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, "\\$&");
  const head = new RegExp("^\\s*\\[\\s*mcp_servers\\s*\\.\\s*(?:\"" + esc + "\"|'" + esc + "'|" + esc + ")\\s*\\]\\s*(?:#.*)?$");
  const at = lines.findIndex(l => head.test(l));
  let end = at < 0 ? -1 : lines.findIndex((l, i) => i > at && /^\s*\[/.test(l));
  if (at >= 0 && end < 0) end = lines.length;
  if ("remove" in ch) {
    if (at < 0) return null;
    delete want.mcp_servers[name];
    // Leerzeilen und Kommentare vor dem nächsten Abschnitt gehören zu diesem und bleiben
    while (end > at + 1 && /^\s*(#.*)?$/.test(lines[end - 1])) end--;
    lines.splice(at, end - at);
  } else {
    const def = "def" in ch ? ch.def : { enabled: ch.enabled };
    if (at < 0) {
      if (want.mcp_servers[name]) return null;   // steht in einer anderen Schreibweise da
      want.mcp_servers[name] = def;
      const val = (v: any): string => (isObj(v) ? "{ " + Object.entries(v).map(([k, x]) => tomlKey(k) + " = " + val(x)).join(", ") + " }" : JSON.stringify(v));
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      if (lines.length) lines.push("");
      lines.push("[mcp_servers." + tomlKey(name) + "]", ...Object.entries(def).map(([k, v]) => k + " = " + val(v)), "");
    } else {
      if ("def" in ch) return null;
      want.mcp_servers[name].enabled = ch.enabled;
      const i = lines.findIndex((l, k) => k > at && k < end && /^\s*enabled\s*=/.test(l));
      if (i >= 0) lines[i] = lines[i].replace(/=\s*(true|false)/, "= " + ch.enabled); else lines.splice(at + 1, 0, "enabled = " + ch.enabled);
    }
  }
  const out = lines.join("\n");
  let now: Json; try { now = toml(out); } catch { return null; }
  const norm = (o: Json) => { const x = { ...o }; if (isObj(x.mcp_servers) && !Object.keys(x.mcp_servers).length) delete x.mcp_servers; return JSON.stringify(sorted(x)); };
  return norm(now) === norm(want) ? out : null;
}
function editToml(f: string, name: string, ch: TomlChange) {
  const next = tomlEdit(existsSync(f) ? readFileSync(f, "utf8") : "", name, ch);
  if (next === null) return unreadable(f);
  mkdirSync(dirname(f), { recursive: true });
  writeAtomic(f, next!, 0o600);
}

// Global an oder aus mit dem Schalter des Agents; der Eintrag muss es dort geben
export function switchGlobal(c: AgentCtx, kind: Kind, name: string, on: boolean): string {
  if (kind === "claude") { const f = P.claudeSettings(c); claudeDeny(f, name, !on); return f; }
  if (kind === "codex") { const f = P.codex(c); editToml(f, name, { enabled: on }); return f; }
  if (kind === "opencode") {
    const f = P.opencode(c).filter(x => isObj(readObj(x, jsonc)?.mcp?.[name])).pop() || bad("Eintrag nicht gefunden", 404);
    editJson(f, o => { o.mcp[name].enabled = on; }, 0o600);
    return f;
  }
  const f = P.agy(c);
  editJson(f, o => { const e = o.mcpServers?.[name]; if (!isObj(e)) return bad("Eintrag nicht gefunden", 404); if (on) delete e.disabled; else e.disabled = true; }, 0o600);
  return f;
}

// Datei für opencode im Projekt: .opencode/opencode.json schlägt opencode.json
function opencodeFile(dir: string): string {
  const [plain, plainC, dot, dotC] = P.opencodeProject(dir);
  if (existsSync(dotC)) return dotC;
  if (existsSync(dot)) return dot;
  return existsSync(plainC) && !existsSync(plain) ? plainC : plain;
}

// Im Projekt an oder aus. Ausschalten legt einen Schalter ins Projekt, Einschalten nimmt ihn zurück oder überstimmt global.
export function switchProject(c: AgentCtx, kind: Kind, dir: string, name: string, on: boolean): string {
  if (kind === "agy") bad("Antigravity: Server lassen sich nur global schalten", 400);
  if (kind === "claude") { const f = P.claudeLocal(dir); guardInside(dir, f); claudeDeny(f, name, !on); return f; }
  // Nur ein Schalter der App im Projekt: beim Einschalten ganz entfernen, wenn global an
  const globalOn = !!agentEntries(c, kind, null).find(e => e.name === name)?.enabled;
  if (kind === "codex") {
    if (!codexTrusted(loadGlobals(c), dir)) bad("Codex liest Projektdateien nur in vertrauten Projekten. Codex dort einmal starten und dem Ordner vertrauen.");
    const f = P.codexProject(dir); guardInside(dir, f);
    const cur = readObj(f, toml)?.mcp_servers?.[name];
    const only = isObj(cur) && Object.keys(cur).every(k => k === "enabled");
    editToml(f, name, on && only && globalOn ? { remove: true } : { enabled: on });
    return f;
  }
  const f = opencodeFile(dir); guardInside(dir, f);
  editJson(f, o => {
    const mcp: Json = isObj(o.mcp) ? o.mcp : (o.mcp = {});
    const cur: Json = isObj(mcp[name]) ? mcp[name] : (mcp[name] = {});
    cur.enabled = on;
    if (on && globalOn && Object.keys(cur).length === 1) { delete mcp[name]; if (!Object.keys(mcp).length) delete o.mcp; }
  }, 0o644);
  return f;
}

// ---------- Server der App nur in einem Projekt ----------

export type RunIn = (cmd: string[], cwd: string, timeoutMs?: number) => Promise<{ code: number; out: string }>;
// Immer über die Brücke: so steht kein Token in der Projektdatei, und Änderungen in der App gelten auch hier
export function projectEntry(s: McpServer, launcher: string, stateDir: string) {
  return { command: launcher, args: s.type === "local" ? ["--local", s.name] : [s.name], env: { HERDR_APP_STATE: stateDir } };
}
export async function addToProject(c: AgentCtx, runIn: RunIn | undefined, kind: Kind, dir: string, s: McpServer, launcher: string): Promise<string> {
  const e = projectEntry(s, launcher, c.stateDir);
  if (kind === "agy") bad("Antigravity: Server lassen sich nur global schalten", 400);
  if (kind === "claude") {
    if (!runIn) return bad("Claude Code ist hier nicht verfügbar");
    const r = await runIn!(["claude", "mcp", "add", "--scope", "local", s.name, "-e", "HERDR_APP_STATE=" + c.stateDir, "--", e.command, ...e.args], dir, 30_000);
    if (r.code !== 0) bad("Eintragen bei Claude Code ging nicht", 502);
    return P.claudeJson(c);
  }
  if (kind === "codex") {
    if (!codexTrusted(loadGlobals(c), dir)) bad("Codex liest Projektdateien nur in vertrauten Projekten. Codex dort einmal starten und dem Ordner vertrauen.");
    const f = P.codexProject(dir); guardInside(dir, f); editToml(f, s.name, { def: e }); return f;
  }
  const f = opencodeFile(dir); guardInside(dir, f);
  editJson(f, o => { o.mcp = isObj(o.mcp) ? o.mcp : {}; o.mcp[s.name] = { type: "local", command: [e.command, ...e.args], enabled: true, environment: e.env }; }, 0o644);
  return f;
}
// Nur Einträge der App (Befehl ist die Brücke); true, wenn es einen gab
export async function removeFromProject(c: AgentCtx, runIn: RunIn | undefined, kind: Kind, dir: string, name: string): Promise<boolean> {
  if (kind === "claude") {
    const d = readObj(P.claudeJson(c))?.projects?.[dir]?.mcpServers?.[name];
    if (!isObj(d) || !isBridge(d)) return false;
    if (!runIn) return bad("Claude Code ist hier nicht verfügbar");
    const r = await runIn!(["claude", "mcp", "remove", "--scope", "local", name], dir, 30_000);
    if (r.code !== 0) bad("Entfernen bei Claude Code ging nicht", 502);
    return true;
  }
  if (kind === "codex") {
    const f = P.codexProject(dir), d = readObj(f, toml)?.mcp_servers?.[name];
    if (!isObj(d) || !isBridge(d)) return false;
    guardInside(dir, f); editToml(f, name, { remove: true });
    return true;
  }
  if (kind === "opencode") {
    let any = false;
    for (const f of P.opencodeProject(dir)) {
      const d = readObj(f, jsonc)?.mcp?.[name];
      if (!isObj(d) || !isBridge(d)) continue;
      guardInside(dir, f);
      editJson(f, o => { delete o.mcp[name]; if (!Object.keys(o.mcp).length) delete o.mcp; }, 0o644);
      any = true;
    }
    return any;
  }
  return false;
}

// ---------- Status ----------

export type Status = "connected" | "needs_auth" | "failed" | "disabled" | "pending_approval" | "not_checked";
// Ausgabe von "claude mcp list", je Zeile "<Name>: <Ziel> - <Zeichen> <Text>". Das Ziel bleibt draußen, es kann Schlüssel enthalten.
export function parseClaudeList(out: string): Map<string, Status> {
  const m = new Map<string, Status>();
  for (const l of out.replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
    const r = /^(\S.*?): .* - (.+)$/.exec(l.trim());
    if (!r) continue;
    const s = r[2];
    m.set(r[1], /needs auth/i.test(s) ? "needs_auth" : /pending approval/i.test(s) ? "pending_approval" : /disabled/i.test(s) ? "disabled" : /failed/i.test(s) ? "failed" : /not checked/i.test(s) ? "not_checked" : /connected/i.test(s) ? "connected" : "not_checked");
  }
  return m;
}
