// Freigabe-Regeln ("immer erlauben"): welche Option eines Freigabe-Dialogs eine Regel anlegt, und die gespeicherten
// Regeln der Agents anzeigen, löschen und von Hand ergänzen.
//
// Wo die Agents ihre Regeln ablegen:
//   Claude Code  permissions.allow in ~/.claude/settings.json (global) und <projekt>/.claude/settings.local.json
//                ("Yes, and don't ask again for ..." schreibt in die Projektdatei)
//   Codex        ~/.codex/rules/default.rules, je Zeile prefix_rule(pattern=[...], decision="allow")
//                ("Yes, and don't ask again for commands that start with ..." hängt dort eine Zeile an)
//   opencode     "Allow always" gilt nur bis zum Neustart; feste Regeln stehen unter "permission" in opencode.json
//                (nur anzeigen: die Datei pflegt man selbst, oft mit Kommentaren)
//   Antigravity  "(Persist to settings.json)": Ablage nicht dokumentiert, daher keine Verwaltung
import { readFileSync, existsSync, mkdirSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";
import type { Dialog } from "./prompt.ts";

// ---------- Option "immer erlauben" im Dialog ----------

// scope "persist": der Agent merkt sich die Regel über die Sitzung hinaus, "session": nur für diese Sitzung
export type Always = { n: number; scope: "persist" | "session" };

// Claude Code schreibt je nach Fassung don't oder don’t
const ALWAYS = /don['’]t ask again|do not ask again|always allow|allow always|remember this choice|for this session|in this conversation|during this session/i;
const SESSION = /this session|this conversation|this turn|until .*restart|these files/i;
// Moduswechsel ("switch to auto mode", "switch to accept edits", "allow all edits during this session") ist keine Regel, sondern gilt für alles
const NOT_RULE = /switch to|allow all edits|auto mode|^\s*(no|cancel|reject|deny)\b/i;

// Nummer der Option, die eine Regel anlegt (dauerhaft vor nur für die Sitzung), sonst null.
// Nur bei Freigaben; Fragen und Ordner-Vertrauen haben keine.
export function alwaysOption(d: Pick<Dialog, "kind" | "options" | "title">): Always | null {
  if (d.kind !== "permission") return null;
  let best: Always | null = null;
  d.options.forEach((o, i) => {
    if (NOT_RULE.test(o) || !ALWAYS.test(o)) return;
    // opencode: "Allow always" hält nur bis zum Neustart von opencode
    const session = SESSION.test(o) || (d.title === "opencode" && /^Allow always$/i.test(o.trim()));
    const scope = session ? "session" : "persist";
    if (!best || (best.scope === "session" && scope === "persist")) best = { n: i + 1, scope };
  });
  return best;
}

// ---------- Gespeicherte Regeln ----------

export class RuleError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export type RuleFile = {
  id: string;              // "claude:global", "claude:project:<pfad>", "codex:global", "opencode:global", "opencode:project:<pfad>"
  agent: "claude" | "codex" | "opencode";
  scope: "global" | "project";
  project?: string;        // Projektordner bei scope "project"
  path: string;            // Datei
  exists: boolean;
  editable: boolean;       // false: nur anzeigen
  error?: string;          // Datei nicht lesbar (z. B. ungültiges JSON): dann wird nichts geschrieben
  rules: { rule: string; decision: string }[];
};

export type Homes = { home?: string; codexHome?: string };
const homeOf = (h: Homes) => h.home || homedir();
const codexHomeOf = (h: Homes) => h.codexHome || process.env.CODEX_HOME || join(homeOf(h), ".codex");

export const claudeGlobalPath = (h: Homes = {}) => join(homeOf(h), ".claude", "settings.json");
export const claudeProjectPath = (dir: string) => join(dir, ".claude", "settings.local.json");
export const codexRulesPath = (h: Homes = {}) => join(codexHomeOf(h), "rules", "default.rules");
const opencodeGlobalPath = (h: Homes = {}) => join(homeOf(h), ".config", "opencode", "opencode.json");

// Claude-Regel: Werkzeugname, optional mit Inhalt in Klammern, z. B. "Bash(bun test:*)", "Read", "mcp__browser__browser_click",
// "WebFetch(domain:example.org)". Kein Zeilenumbruch, nicht zu lang.
const CLAUDE_RULE = /^(?:[A-Z][A-Za-z]*|mcp__[\w-]+(?:__[\w-]+)?)(?:\([^\n()]*(?:\([^\n()]*\)[^\n()]*)*\))?$/;
export function checkClaudeRule(raw: unknown): string {
  const r = String(raw ?? "").trim();
  if (!r) throw new RuleError(400, "Regel fehlt");
  if (r.length > 300) throw new RuleError(400, "Regel ist zu lang");
  if (!CLAUDE_RULE.test(r) || /\(\s*\)$/.test(r)) throw new RuleError(400, "Format: Werkzeug oder Werkzeug(Inhalt), z. B. Bash(bun test:*)");
  return r;
}

// Codex-Regel: Befehlsanfang als Wörter, z. B. "git status". Ohne Anführungszeichen und Shell-Zeichen, damit das Muster
// genau dem entspricht, was man sieht.
export function checkCodexPrefix(raw: unknown): string[] {
  const r = String(raw ?? "").trim();
  if (!r) throw new RuleError(400, "Regel fehlt");
  if (r.length > 300) throw new RuleError(400, "Regel ist zu lang");
  if (/["'`\\$;&|<>(){}\n]/.test(r)) throw new RuleError(400, "Nur der Befehlsanfang als Wörter, ohne Anführungszeichen und Shell-Zeichen, z. B. git status");
  return r.split(/\s+/);
}

// ---------- Claude: JSON lesen und schreiben, ohne andere Felder zu verlieren ----------

type Json = Record<string, unknown>;
function readJsonObj(path: string): { obj: Json | null; error?: string } {
  if (!existsSync(path)) return { obj: null };
  let txt: string;
  try { txt = readFileSync(path, "utf8"); } catch { return { obj: null, error: "Datei nicht lesbar" }; }
  if (!txt.trim()) return { obj: {} };
  try {
    const v = JSON.parse(txt);
    if (!v || typeof v !== "object" || Array.isArray(v)) return { obj: null, error: "Kein JSON-Objekt" };
    return { obj: v as Json };
  } catch { return { obj: null, error: "Ungültiges JSON" }; }
}
const allowOf = (o: Json | null): string[] => {
  const p = o && o.permissions;
  const a = p && typeof p === "object" && !Array.isArray(p) ? (p as Json).allow : null;
  return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
};

function claudeFile(id: string, scope: "global" | "project", path: string, project?: string): RuleFile {
  const { obj, error } = readJsonObj(path);
  return { id, agent: "claude", scope, project, path, exists: existsSync(path), editable: !error, error, rules: allowOf(obj).map(rule => ({ rule, decision: "allow" })) };
}

// Liste permissions.allow ändern; alle anderen Felder (auch unbekannte) bleiben, wie sie sind
function editClaude(path: string, fn: (allow: string[]) => string[], create: boolean) {
  const { obj, error } = readJsonObj(path);
  if (error) throw new RuleError(409, "Die Datei ist kein gültiges JSON, bitte von Hand reparieren");
  if (!obj && !create) throw new RuleError(404, "Regel nicht gefunden");
  const o: Json = obj || {};
  const p = o.permissions && typeof o.permissions === "object" && !Array.isArray(o.permissions) ? o.permissions as Json : {};
  const before = Array.isArray(p.allow) ? p.allow : [];
  // Nicht-Texte in der Liste stehen lassen (gehören uns nicht), nur die Texte ändern
  const strings = before.filter((x): x is string => typeof x === "string");
  const others = before.filter(x => typeof x !== "string");
  const next = fn(strings);
  o.permissions = { ...p, allow: [...next, ...others] };
  if (!obj) mkdirSync(join(path, ".."), { recursive: true });
  writeAtomic(path, JSON.stringify(o, null, 2) + "\n");
}

// ---------- Codex: Regeldatei Zeile für Zeile ----------

const PREFIX_RULE = /^\s*prefix_rule\(\s*pattern\s*=\s*(\[[^\]]*\])\s*,\s*decision\s*=\s*"(\w+)"\s*\)\s*$/;
export function parseCodexRule(line: string): { pattern: string[]; decision: string } | null {
  const m = line.match(PREFIX_RULE);
  if (!m) return null;
  try {
    const p = JSON.parse(m[1]);
    if (!Array.isArray(p) || !p.length || p.some(x => typeof x !== "string")) return null;
    return { pattern: p, decision: m[2] };
  } catch { return null; }
}
const codexRuleText = (p: string[]) => p.join(" ");

function codexFile(h: Homes): RuleFile {
  const path = codexRulesPath(h);
  let rules: RuleFile["rules"] = [], error: string | undefined;
  if (existsSync(path)) {
    try {
      for (const l of readFileSync(path, "utf8").split("\n")) { const r = parseCodexRule(l); if (r) rules.push({ rule: codexRuleText(r.pattern), decision: r.decision }); }
    } catch { error = "Datei nicht lesbar"; }
  }
  return { id: "codex:global", agent: "codex", scope: "global", path, exists: existsSync(path), editable: !error, error, rules };
}

// ---------- opencode: nur anzeigen ----------

function opencodeRules(perm: unknown): RuleFile["rules"] {
  const out: RuleFile["rules"] = [];
  if (typeof perm === "string") out.push({ rule: "*", decision: perm });
  else if (perm && typeof perm === "object") {
    for (const [tool, v] of Object.entries(perm as Json)) {
      if (typeof v === "string") out.push({ rule: tool, decision: v });
      else if (v && typeof v === "object") for (const [pat, dec] of Object.entries(v as Json)) if (typeof dec === "string") out.push({ rule: tool + ": " + pat, decision: dec });
    }
  }
  return out;
}
function opencodeFile(id: string, scope: "global" | "project", path: string, project?: string): RuleFile {
  const { obj, error } = readJsonObj(path);
  return { id, agent: "opencode", scope, project, path, exists: existsSync(path), editable: false, error, rules: opencodeRules(obj?.permission) };
}

// ---------- Übersicht und Änderungen ----------

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

// Alle Regeldateien der eingerichteten Agents; projects: Projektordner, die die App kennt
export function listRules(kinds: string[], projects: string[], h: Homes = {}): RuleFile[] {
  const out: RuleFile[] = [];
  const dirs = [...new Set(projects)].filter(isDir).sort();
  if (kinds.includes("claude")) {
    out.push(claudeFile("claude:global", "global", claudeGlobalPath(h)));
    for (const d of dirs) out.push(claudeFile("claude:project:" + d, "project", claudeProjectPath(d), d));
  }
  if (kinds.includes("codex")) out.push(codexFile(h));
  if (kinds.includes("opencode")) {
    out.push(opencodeFile("opencode:global", "global", opencodeGlobalPath(h)));
    for (const d of dirs) { const p = join(d, "opencode.json"); if (existsSync(p)) out.push(opencodeFile("opencode:project:" + d, "project", p, d)); }
  }
  return out;
}

// Datei zu einer id, nur für eingerichtete Agents und bekannte Projekte (die id kommt vom Gerät)
function target(id: string, kinds: string[], projects: string[], h: Homes): { agent: "claude" | "codex"; path: string } {
  if (id === "claude:global" && kinds.includes("claude")) return { agent: "claude", path: claudeGlobalPath(h) };
  if (id === "codex:global" && kinds.includes("codex")) return { agent: "codex", path: codexRulesPath(h) };
  if (id.startsWith("claude:project:") && kinds.includes("claude")) {
    const d = id.slice("claude:project:".length);
    if (projects.includes(d) && isDir(d)) return { agent: "claude", path: claudeProjectPath(d) };
  }
  throw new RuleError(404, "Regeldatei nicht gefunden");
}

export function addRule(id: string, raw: unknown, kinds: string[], projects: string[], h: Homes = {}): string {
  const t = target(id, kinds, projects, h);
  if (t.agent === "claude") {
    const rule = checkClaudeRule(raw);
    editClaude(t.path, a => (a.includes(rule) ? a : [...a, rule]), true);
    return rule;
  }
  const pattern = checkCodexPrefix(raw);
  const text = codexRuleText(pattern);
  let cur = "";
  if (existsSync(t.path)) { try { cur = readFileSync(t.path, "utf8"); } catch { throw new RuleError(409, "Datei nicht lesbar"); } }
  if (cur.split("\n").some(l => { const r = parseCodexRule(l); return !!r && r.decision === "allow" && codexRuleText(r.pattern) === text; })) return text;
  const line = "prefix_rule(pattern=[" + pattern.map(x => JSON.stringify(x)).join(", ") + '], decision="allow")';
  mkdirSync(join(t.path, ".."), { recursive: true });
  writeAtomic(t.path, cur + (cur && !cur.endsWith("\n") ? "\n" : "") + line + "\n");
  return text;
}

export function removeRule(id: string, rule: unknown, kinds: string[], projects: string[], h: Homes = {}, decision?: string) {
  const r = String(rule ?? "");
  if (!r) throw new RuleError(400, "Regel fehlt");
  const t = target(id, kinds, projects, h);
  if (t.agent === "claude") {
    let found = false;
    editClaude(t.path, a => { found = a.includes(r); return a.filter(x => x !== r); }, false);
    if (!found) throw new RuleError(404, "Regel nicht gefunden");
    return;
  }
  if (!existsSync(t.path)) throw new RuleError(404, "Regel nicht gefunden");
  let cur: string;
  try { cur = readFileSync(t.path, "utf8"); } catch { throw new RuleError(409, "Datei nicht lesbar"); }
  const lines = cur.split("\n");
  // Nur Zeilen mit genau diesem Muster entfernen; Kommentare und andere Regeln bleiben
  const keep = lines.filter(l => { const p = parseCodexRule(l); return !(p && codexRuleText(p.pattern) === r && (!decision || p.decision === decision)); });
  if (keep.length === lines.length) throw new RuleError(404, "Regel nicht gefunden");
  writeAtomic(t.path, keep.join("\n"));
}
