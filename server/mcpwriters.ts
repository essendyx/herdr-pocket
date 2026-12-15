// Schreibwege der MCP-Server je Agent-Art. Die App ändert nur Einträge, die sie selbst angelegt hat (managed je Art);
// ein fremder Eintrag gleichen Namens bleibt unberührt ("belegt"), bis der Nutzer ihn ausdrücklich übernimmt.
//   Claude Code  ~/.claude.json (Benutzer-Ebene): lesen aus der Datei, schreiben per claude mcp add/remove --scope user
//   Codex        ~/.codex/config.toml: codex mcp get --json, add, remove
//   opencode     ~/.config/opencode/opencode.json, Feld mcp
//   Antigravity  ~/.gemini/config/mcp_config.json, Feld mcpServers
// Nach dem Schreiben wird der Eintrag geprüft; geht das schief, kommt der vorige Stand zurück.
import { readFileSync, existsSync, copyFileSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { writeAtomic } from "./atomic.ts";
import type { Run } from "./browserctl.ts";
import { type Kind, type McpServer, NAME_RE, RESERVED, writeSecretHeaders } from "./mcpservers.ts";

export type EntryState = "eingetragen" | "fehlt" | "belegt" | "fehler";
type Entry = { command: string; args: string[]; env?: Record<string, string> };

export function entryFor(s: McpServer, launcher: string): Entry {
  if (s.type === "remote") return { command: launcher, args: [s.name] };
  if (s.secretEnv?.length) return { command: launcher, args: ["--local", s.name] };
  const e: Entry = { command: s.command || "", args: s.args || [] };
  if (s.env && Object.keys(s.env).length) e.env = s.env;
  return e;
}

const FILES: Record<"opencode" | "agy", { path: string[]; key: string }> = {
  opencode: { path: [".config", "opencode", "opencode.json"], key: "mcp" },
  agy: { path: [".gemini", "config", "mcp_config.json"], key: "mcpServers" },
};
const filePath = (home: string, k: "opencode" | "agy") => join(home, ...FILES[k].path);

// Datei lesen: fehlt = leeres Objekt; ungültig (auch mit Kommentaren) = null, dann wird nicht geschrieben
function readJson(f: string): { raw: string | null; obj: any } | null {
  if (!existsSync(f)) return { raw: null, obj: {} };
  const raw = readFileSync(f, "utf8");
  try { const obj = JSON.parse(raw); return obj && typeof obj === "object" && !Array.isArray(obj) ? { raw, obj } : null; } catch { return null; }
}
function fileEntry(k: "opencode" | "agy", e: Entry) {
  return k === "opencode"
    ? { type: "local", command: [e.command, ...e.args], enabled: true, ...(e.env ? { environment: e.env } : {}) }
    : { command: e.command, args: e.args, ...(e.env ? { env: e.env } : {}) };
}

function claudeOld(home: string, name: string): { ok: boolean; old: any } {
  const j = readJson(join(home, ".claude.json"));
  if (!j) return { ok: false, old: null };
  return { ok: true, old: j.obj?.mcpServers?.[name] ?? null };
}
const claudeAdd = (name: string, e: Entry) => ["claude", "mcp", "add", "--scope", "user", ...Object.entries(e.env || {}).flatMap(([k, v]) => ["-e", k + "=" + v]), name, "--", e.command, ...e.args];
const codexAdd = (name: string, e: Entry) => ["codex", "mcp", "add", name, ...Object.entries(e.env || {}).flatMap(([k, v]) => ["--env", k + "=" + v]), "--", e.command, ...e.args];
async function codexOld(run: Run, name: string): Promise<any> {
  const r = await run(["codex", "mcp", "get", name, "--json"], 30_000).catch(() => ({ code: 1, out: "" }));
  if (r.code !== 0) return null;
  try { return JSON.parse(r.out); } catch { return null; }
}
const fromOld = (o: any): Entry | null => o && typeof o.command === "string" ? { command: o.command, args: Array.isArray(o.args) ? o.args.map(String) : [], ...(o.env && Object.keys(o.env).length ? { env: o.env } : {}) } : null;

// Eintrag schreiben, ohne Eigentum zu prüfen (das machen applyServer und takeOver)
async function write(run: Run, home: string, kind: Kind, name: string, e: Entry): Promise<boolean> {
  if (kind === "claude") {
    const c = claudeOld(home, name);
    if (!c.ok) return false;
    if (c.old) await run(["claude", "mcp", "remove", "--scope", "user", name], 30_000);
    const add = await run(claudeAdd(name, e), 30_000);
    const get = add.code === 0 ? await run(["claude", "mcp", "get", name], 30_000) : { code: 1, out: "" };
    if (get.code === 0 && get.out.includes(e.command)) return true;
    await run(["claude", "mcp", "remove", "--scope", "user", name], 30_000).catch(() => {});
    const back = c.old?.url ? null : fromOld(c.old);
    if (back) await run(claudeAdd(name, back), 30_000).catch(() => {});
    return false;
  }
  if (kind === "codex") {
    const old = await codexOld(run, name);
    if (old) await run(["codex", "mcp", "remove", name], 30_000);
    const add = await run(codexAdd(name, e), 30_000);
    const now = add.code === 0 ? await codexOld(run, name) : null;
    if (now?.transport?.command === e.command && JSON.stringify(now.transport.args || []) === JSON.stringify(e.args)) return true;
    await run(["codex", "mcp", "remove", name], 30_000).catch(() => {});
    const back = fromOld(old?.transport);
    if (back) await run(codexAdd(name, back), 30_000).catch(() => {});
    return false;
  }
  const f = filePath(home, kind);
  const j = readJson(f);
  if (!j) return false;
  const obj = j.obj;
  const key = FILES[kind].key;
  obj[key] = obj[key] && typeof obj[key] === "object" ? obj[key] : {};
  obj[key][name] = fileEntry(kind, e);
  try {
    mkdirSync(dirname(f), { recursive: true });
    writeAtomic(f, JSON.stringify(obj, null, 2) + "\n", 0o600);
    const check = readJson(f);
    if (check && JSON.stringify(check.obj[key]?.[name]) === JSON.stringify(fileEntry(kind, e))) return true;
  } catch {}
  if (j.raw !== null) try { writeAtomic(f, j.raw, 0o600); } catch {}
  return false;
}

async function present(run: Run, home: string, kind: Kind, name: string): Promise<boolean | null> {
  if (kind === "claude") { const c = claudeOld(home, name); return c.ok ? !!c.old : null; }
  if (kind === "codex") return !!(await codexOld(run, name));
  const j = readJson(filePath(home, kind));
  return j ? !!j.obj?.[FILES[kind].key]?.[name] : null;
}

// Zustand je Agent-Art für die Oberfläche
export async function inspect(run: Run, home: string, kind: Kind, s: McpServer): Promise<EntryState> {
  const p = await present(run, home, kind, s.name);
  if (p === null) return "fehler";
  if (!p) return "fehlt";
  return s.managed[kind] ? "eingetragen" : "belegt";
}

export async function applyServer(run: Run, home: string, kind: Kind, s: McpServer, launcher: string): Promise<EntryState> {
  const p = await present(run, home, kind, s.name);
  if (p === null) return "fehler";
  if (p && !s.managed[kind]) return "belegt";
  if (!(await write(run, home, kind, s.name, entryFor(s, launcher)))) return "fehler";
  s.managed[kind] = true;
  return "eingetragen";
}

export async function takeOver(run: Run, home: string, kind: Kind, s: McpServer, launcher: string): Promise<EntryState> {
  if (kind === "opencode" || kind === "agy") {
    const f = filePath(home, kind);
    if (existsSync(f)) copyFileSync(f, f + ".bak-herdr-" + new Date().toISOString().replace(/[:.]/g, "-"));
  }
  if (!(await write(run, home, kind, s.name, entryFor(s, launcher)))) return "fehler";
  s.managed[kind] = true;
  return "eingetragen";
}

export async function removeServer(run: Run, home: string, kind: Kind, s: McpServer): Promise<void> {
  if (!s.managed[kind]) return;
  if (kind === "claude") await run(["claude", "mcp", "remove", "--scope", "user", s.name], 30_000);
  else if (kind === "codex") await run(["codex", "mcp", "remove", s.name], 30_000);
  else {
    const f = filePath(home, kind);
    const j = readJson(f);
    const key = FILES[kind].key;
    if (j && j.raw !== null && j.obj?.[key]?.[s.name]) { delete j.obj[key][s.name]; writeAtomic(f, JSON.stringify(j.obj, null, 2) + "\n", 0o600); }
  }
  delete s.managed[kind];
}

// Namen der Benutzer-Einträge von Claude Code, die sich übernehmen ließen
export function claudeNames(home: string): string[] {
  const j = readJson(join(home, ".claude.json"));
  const all = j?.obj?.mcpServers && typeof j.obj.mcpServers === "object" ? j.obj.mcpServers : {};
  return Object.keys(all).filter(n => NAME_RE.test(n) && !RESERVED.includes(n));
}

function headerFile(f: string): Record<string, string> {
  let t = ""; try { t = readFileSync(f.replace(/^~(?=\/)/, process.env.HOME || "~"), "utf8"); } catch { return {}; }
  const h: Record<string, string> = {};
  for (const l of t.split(/\r?\n/)) { const i = l.indexOf(":"); if (i > 0) h[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  return h;
}

// Vorhandene Benutzer-Einträge von Claude Code als Vorschlag zur Übernahme. Schreibt nur Geheimnisse in den Zustandsordner,
// nichts in Agent-Konfigurationen. Standby-Proxys (--url, --header-file) und http-Einträge werden zu entfernten Servern.
export async function importClaude(home: string, stateDir: string, only?: string[]): Promise<McpServer[]> {
  const j = readJson(join(home, ".claude.json"));
  const all = j?.obj?.mcpServers && typeof j.obj.mcpServers === "object" ? j.obj.mcpServers : {};
  const out: McpServer[] = [];
  for (const [name, v] of Object.entries<any>(all)) {
    if (!NAME_RE.test(name) || RESERVED.includes(name) || !v || typeof v !== "object") continue;
    if (only && !only.includes(name)) continue;
    const base = { name, agents: { claude: true }, managed: {} };
    const args: string[] = Array.isArray(v.args) ? v.args.map(String) : [];
    const at = (o: string) => { const i = args.indexOf(o); return i >= 0 ? args[i + 1] : undefined; };
    if ((v.type === "http" || v.type === "sse") && typeof v.url === "string") {
      out.push({ ...base, type: "remote", url: v.url });
      writeSecretHeaders(stateDir, name, v.headers && typeof v.headers === "object" ? v.headers : null);
    } else if (at("--url")) {
      out.push({ ...base, type: "remote", url: at("--url")! });
      const hf = at("--header-file");
      writeSecretHeaders(stateDir, name, hf ? headerFile(hf) : null);
    } else if (typeof v.command === "string") {
      out.push({ ...base, type: "local", command: v.command, args, env: v.env && typeof v.env === "object" ? v.env : {} });
    }
  }
  return out;
}
