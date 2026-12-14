// Ordnung in der Projektliste: welche Ordner im Projektordner Git-Worktrees eines anderen Projekts sind (dann stehen sie
// darunter statt als eigenes Projekt), welche archiviert sind und welche Chats aus __TEMP__ einem Projekt zugeordnet wurden.
// Liest nur: .git-Dateien, commondir und HEAD im Git-Ordner. Ändert nie etwas in den Projektordnern; Archiv und Zuordnung
// stehen in der Konfiguration der App (Zustandsordner).
import { readFileSync, readdirSync, statSync } from "fs";
import { basename, dirname, isAbsolute, join, resolve } from "path";

// Ordner für Wegwerf-Chats: deren Agents lassen sich einem richtigen Projekt zuordnen
export const TEMP_PROJECT = "__TEMP__";

export type ProjEntry = {
  name: string;           // Ordnername direkt im Projektordner
  git: boolean;           // .git als Ordner oder Datei: dort geht ein eigener Worktree
  main?: string;          // Hauptprojekt, wenn der Ordner ein Worktree (oder ein Ordner voller Worktrees) davon ist
  branch?: string;        // ausgecheckter Branch des Worktrees
  via?: "worktree" | "container" | "name";
};

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

// Git-Ordner eines Worktrees: die Zeile "gitdir: …" in der Datei .git (auch relativ, wie bei git worktree --relative-paths)
export function gitdirOf(dir: string): string | null {
  let s: string;
  try { if (!statSync(join(dir, ".git")).isFile()) return null; s = readFileSync(join(dir, ".git"), "utf8").slice(0, 4096); } catch { return null; }
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(s);
  if (!m) return null;
  return isAbsolute(m[1]) ? m[1] : resolve(dir, m[1]);
}

// Arbeitsordner des Hauptrepositories zu einem Worktree: commondir im Git-Ordner zeigt auf das gemeinsame .git,
// dessen Elternordner ist das Hauptprojekt. Submodule (kein commondir, Git-Ordner unter .git/modules) sind keine Worktrees.
export function mainRepoOf(dir: string): string | null {
  const gd = gitdirOf(dir);
  if (!gd) return null;
  let common: string | null = null;
  try { const c = readFileSync(join(gd, "commondir"), "utf8").trim(); if (c) common = isAbsolute(c) ? c : resolve(gd, c); } catch {}
  if (!common) { const i = gd.lastIndexOf("/.git/worktrees/"); if (i > 0) common = gd.slice(0, i + 5); }
  if (!common || basename(common) !== ".git") return null;
  return dirname(common);
}

export function branchOf(dir: string): string | undefined {
  const gd = gitdirOf(dir);
  if (!gd) return undefined;
  try { return /^ref:\s*refs\/heads\/(.+?)\s*$/m.exec(readFileSync(join(gd, "HEAD"), "utf8"))?.[1]; } catch { return undefined; }
}

// Hauptprojekt als Ordnername im Projektordner, sonst null (Hauptrepository liegt woanders)
function topName(root: string, real: (p: string) => string, mainDir: string | null): string | null {
  if (!mainDir) return null;
  const r = real(root).replace(/\/+$/, ""), m = real(mainDir);
  if (dirname(m) !== r) return null;
  return basename(m);
}

const CONTAINER_MAX = 60;
// Alle Ordner direkt im Projektordner (ohne versteckte), jeweils mit Hauptprojekt, wenn sie zu einem gehören:
// 1. Worktree: .git ist eine Datei, deren Repository ein anderes Projekt im Projektordner ist
// 2. Sammelordner: kein Git, aber Unterordner, die alle Worktrees desselben Projekts sind (z. B. BB-wt/emoji, BB-wt/race)
// 3. Name: <projekt>-wt ohne eigenes Git, wenn es <projekt> gibt
export function scanProjects(root: string, real: (p: string) => string = p => p): ProjEntry[] {
  let names: string[];
  try { names = readdirSync(root, { withFileTypes: true }).filter(d => !d.name.startsWith(".") && (d.isDirectory() || (d.isSymbolicLink() && isDir(join(root, d.name))))).map(d => d.name); }
  catch { return []; }
  const set = new Set(names);
  const out: ProjEntry[] = [];
  for (const name of names) {
    const dir = join(root, name);
    let hasGit = false, gitFile = false;
    try { const s = statSync(join(dir, ".git")); hasGit = true; gitFile = s.isFile(); } catch {}
    const e: ProjEntry = { name, git: hasGit };
    if (gitFile) {
      const main = topName(root, real, mainRepoOf(dir));
      if (main && main !== name && set.has(main)) { e.main = main; e.via = "worktree"; const b = branchOf(dir); if (b) e.branch = b; }
    } else if (!hasGit) {
      let subs: string[] = [];
      try { subs = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith(".")).slice(0, CONTAINER_MAX).map(d => d.name); } catch {}
      const mains = new Set<string | null>();
      for (const s of subs) {
        const sd = join(dir, s);
        let st: "file" | "dir" | null = null;
        try { st = statSync(join(sd, ".git")).isFile() ? "file" : "dir"; } catch {}
        if (!st) continue;
        mains.add(st === "file" ? topName(root, real, mainRepoOf(sd)) : null);
      }
      const only = mains.size === 1 ? [...mains][0] : null;
      if (only && only !== name && set.has(only)) { e.main = only; e.via = "container"; }
      else {
        const m = /^(.+)-(wt|worktrees?)$/i.exec(name);
        const base = m && [...set].find(n => n.toLowerCase() === m[1].toLowerCase());
        if (base && base !== name) { e.main = base; e.via = "name"; }
      }
    }
    out.push(e);
  }
  // Worktree eines Worktrees gibt es nicht (commondir zeigt immer aufs Hauptrepository); ein Sammelordner per Name könnte
  // aber auf einen Worktree zeigen: dann gleich auf dessen Hauptprojekt
  const by = new Map(out.map(e => [e.name, e]));
  for (const e of out) if (e.main && by.get(e.main)?.main) e.main = by.get(e.main)!.main;
  return out.sort((x, y) => x.name.localeCompare(y.name, "de"));
}

// Liste aus Ordnernamen (Archiv): wie bei den Favoriten nur gültige Namen, keine doppelten
const NAMES_MAX = 500;
export const validName = (n: unknown): n is string => typeof n === "string" && n.length > 0 && n.length <= 255 && /^[^/\\\u0000]+$/.test(n) && !n.startsWith(".");
export const cleanNames = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.filter(validName))].slice(-NAMES_MAX) : [];
export function setName(list: string[], name: string, on: boolean): string[] {
  const rest = list.filter(n => n !== name);
  return on ? rest.concat(name).slice(-NAMES_MAX) : rest;
}

// Zuordnung Chat (Sitzungs-ID) -> Projekt für Agents in __TEMP__
const ASSIGN_MAX = 2000;
export const validSession = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(s);
export function cleanAssign(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, p] of Object.entries(v as Record<string, unknown>).slice(-ASSIGN_MAX)) if (validSession(k) && validName(p) && p !== TEMP_PROJECT) out[k] = p;
  return out;
}
export function setAssign(map: Record<string, string>, session: string, project: string | null): Record<string, string> {
  const out = { ...map };
  delete out[session];
  if (project) out[session] = project;
  const ks = Object.keys(out);
  for (const k of ks.slice(0, Math.max(0, ks.length - ASSIGN_MAX))) delete out[k];
  return out;
}

// Ansicht für Liste und MCP: Hauptprojekte mit ihren Worktrees, archivierte getrennt
// Ein Worktree gilt als archiviert, wenn er selbst oder sein Hauptprojekt im Archiv steht.
export type ProjView = { projects: string[]; archived: string[]; worktrees: { name: string; main: string; branch?: string; archived?: boolean }[]; repos: string[] };
export function projectView(entries: ProjEntry[], archived: string[], hide: (name: string) => boolean = () => false): ProjView {
  const arch = new Set(archived);
  const list = entries.filter(e => !hide(e.name));
  const mains = list.filter(e => !e.main);
  return {
    projects: mains.filter(e => !arch.has(e.name)).map(e => e.name),
    archived: mains.filter(e => arch.has(e.name)).map(e => e.name),
    worktrees: list.filter(e => e.main).map(e => ({ name: e.name, main: e.main!, ...(e.branch ? { branch: e.branch } : {}), ...(arch.has(e.name) || arch.has(e.main!) ? { archived: true } : {}) })),
    repos: list.filter(e => e.git).map(e => e.name),
  };
}
