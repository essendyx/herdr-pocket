// Vertrauensabfrage der Agents für Projekte, die die App selbst angelegt hat (in der App oder per MCP).
// Claude Code vererbt das Vertrauen vom Ordner mit den Projekten nur an Ordner ohne eigenes Git: nach "git init" oder
// einem Klon fragt es trotzdem. Codex fragt bei jedem Git-Repo, Antigravity bei jedem neuen Ordner, opencode nie.
// Deshalb wird genau dieser eine Ordner vor dem Start beim jeweiligen Agent eingetragen, so wie er es nach einem "Ja"
// selbst täte:
//   Claude Code  ~/.claude.json: projects.<ordner>.hasTrustDialogAccepted
//   Codex        config.toml: [projects."<ordner>"] trust_level = "trusted"
//   Antigravity  ~/.gemini/antigravity-cli/settings.json: trustedWorkspaces
// Worktrees erben bei Claude und Codex vom Hauptrepo. Bestehende Projekte rührt das hier nicht an.
import { mkdirSync, readFileSync, realpathSync, statSync } from "fs";
import { dirname, join } from "path";
import { writeAtomic } from "./atomic.ts";

export type TrustCtx = { home: string; codexHome?: string };
type Json = Record<string, any>;
const isObj = (x: any): x is Json => !!x && typeof x === "object" && !Array.isArray(x);
const readText = (f: string): string => { try { return readFileSync(f, "utf8"); } catch (e: any) { if (e?.code === "ENOENT") return ""; throw e; } };

function editJson(f: string, change: (o: Json) => boolean) {
  const t = readText(f), o = t.trim() ? JSON.parse(t) : {};
  if (!isObj(o)) throw new Error("unerwarteter Inhalt: " + f);
  if (!change(o)) return;
  mkdirSync(dirname(f), { recursive: true });
  writeAtomic(f, JSON.stringify(o, null, 2), 0o600);
}

// config.toml zeilenweise ändern, damit Kommentare bleiben. null: nicht lesbar oder in einer Schreibweise, die wir nicht anfassen
export function codexTrustToml(text: string, dir: string): string | null {
  const level = (t: string) => { try { return { v: (Bun.TOML.parse(t) as any)?.projects?.[dir]?.trust_level }; } catch { return null; } };
  const old = level(text);
  if (!old) return null;
  if (old.v === "trusted") return text;
  const lines = text.split("\n");
  const at = lines.findIndex(l => { const m = l.match(/^\s*\[\s*projects\s*\.\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*\]\s*(?:#.*)?$/); if (!m) return false;
    try { return (m[1][0] === "'" ? m[1].slice(1, -1) : JSON.parse(m[1])) === dir; } catch { return false; } });
  if (at < 0) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length) lines.push("");
    lines.push("[projects." + JSON.stringify(dir) + "]", 'trust_level = "trusted"', "");
  } else {
    let end = lines.findIndex((l, i) => i > at && /^\s*\[/.test(l)); if (end < 0) end = lines.length;
    const i = lines.findIndex((l, k) => k > at && k < end && /^\s*trust_level\s*=/.test(l));
    if (i >= 0) lines[i] = 'trust_level = "trusted"'; else lines.splice(at + 1, 0, 'trust_level = "trusted"');
  }
  const out = lines.join("\n");
  return level(out)?.v === "trusted" ? out : null;
}

// true: der Agent fragt in diesem Ordner nicht (mehr). false: ging nicht, die Datei ist unverändert
export function trustFolder(kind: string, dir: string, c: TrustCtx): boolean {
  try {
    if (kind === "claude") editJson(join(c.home, ".claude.json"), o => {
      if (!isObj(o.projects)) o.projects = {};
      const p = isObj(o.projects[dir]) ? o.projects[dir] : (o.projects[dir] = {});
      return p.hasTrustDialogAccepted === true ? false : (p.hasTrustDialogAccepted = true);
    });
    else if (kind === "codex") {
      const f = join(c.codexHome || join(c.home, ".codex"), "config.toml"), t = readText(f), next = codexTrustToml(t, dir);
      if (next === null) return false;
      if (next !== t) { mkdirSync(dirname(f), { recursive: true }); writeAtomic(f, next, 0o600); }
    }
    else if (kind === "agy") editJson(join(c.home, ".gemini", "antigravity-cli", "settings.json"), o => {
      const l: any[] = Array.isArray(o.trustedWorkspaces) ? o.trustedWorkspaces : [];
      if (l.includes(dir)) return false;
      o.trustedWorkspaces = [...l, dir];
      return true;
    });
    return true;
  } catch { return false; }
}

// Merkliste der selbst angelegten Projekte. Zwischen Anlegen und Start kann Zeit und ein Neustart der App liegen
// (create_project, später start_agent), und erst beim Start steht fest, welcher Agent es wird. Die Inode gehört dazu:
// Wird der Ordner gelöscht und von Hand neu angelegt oder geklont, ist es nicht mehr unserer.
// foreign: Klon. Der bringt fremden Code mit, den schützt die Abfrage, solange "Ordner-Vertrauen selbst bestätigen" aus ist.
export type Fresh = { dir: string; ino: number; at: number; foreign?: boolean };
const MAX = 500;
const real = (d: string) => { try { return realpathSync(d); } catch { return d; } };
export class FreshProjects {
  list: Fresh[] = [];
  constructor(private file: string, private ctx: TrustCtx) {
    try { const l = JSON.parse(readFileSync(file, "utf8")); if (Array.isArray(l)) this.list = l.filter(x => isObj(x) && typeof x.dir === "string" && typeof x.ino === "number") as Fresh[]; } catch {}
  }
  add(dir: string, foreign = false, now = Date.now()) {
    const d = real(dir);
    try {
      this.list = [...this.list.filter(x => x.dir !== d), { dir: d, ino: statSync(d).ino, at: now, ...(foreign ? { foreign: true } : {}) }].slice(-MAX);
      writeAtomic(this.file, JSON.stringify(this.list), 0o600);
    } catch (e: any) { console.error("Neues Projekt merken:", e?.message || e); }
  }
  has(dir: string, foreignOk: boolean): boolean {
    const d = real(dir), e = this.list.find(x => x.dir === d);
    if (!e || (e.foreign && !foreignOk)) return false;
    try { return statSync(d).ino === e.ino; } catch { return false; }
  }
  // Vor dem Start: Projektordner und, falls anders, den Startordner (Worktree) beim Agent eintragen
  allow(kind: string, dir: string, also: string[], foreignOk: boolean): boolean {
    if (!this.has(dir, foreignOk)) return false;
    const ok = [...new Set([dir, ...also].map(real))].map(d => trustFolder(kind, d, this.ctx)).every(Boolean);
    if (!ok) console.error("Ordner-Vertrauen vorab eintragen ging nicht:", kind, dir);
    return ok;
  }
}
