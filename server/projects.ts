// Neue Projektordner unter ~/src anlegen. Nur einfache Namen, nie Pfade, nie Überschreiben.
import { mkdirSync, existsSync, rmSync, readdirSync } from "fs";
import { join } from "path";

export class ProjectError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function createProject(root: string, raw: string): string {
  const name = String(raw ?? "").trim();
  if (!NAME.test(name)) throw new ProjectError(400, "Projektname: nur Buchstaben, Ziffern, Punkt, Binde- und Unterstrich, ohne Leerzeichen");
  const dir = join(root, name);
  if (existsSync(dir)) throw new ProjectError(409, "Projekt „" + name + "“ gibt es schon");
  mkdirSync(dir, { mode: 0o755 });
  return name;
}

// Gibt es schon ein Projekt mit diesem Namen, auch in anderer Groß- und Kleinschreibung?
export function projectClash(root: string, name: string): string | null {
  const low = name.toLowerCase();
  try { return readdirSync(root).find(n => n.toLowerCase() === low) ?? null; } catch { return null; }
}

// Git-Adresse zum Klonen: https, ssh:// oder git@host:pfad. Nie lokale Pfade, file:// oder ext:: (führt Befehle aus),
// nie mit - am Anfang (wäre eine Option von git), keine Leerzeichen
export function validGitUrl(raw: unknown): boolean {
  const u = String(raw ?? "").trim();
  if (!u || u.length > 500 || /\s/.test(u) || u.startsWith("-")) return false;
  if (/^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/[^\s]+$/.test(u)) return true;
  if (/^ssh:\/\/([\w.-]+@)?[A-Za-z0-9.-]+(:\d+)?\/[^\s]+$/.test(u)) return true;
  return /^[\w.-]+@[A-Za-z0-9.-]+:[\w./~-]+$/.test(u) && !u.includes("::");
}

export type GitRun = (argv: string[], cwd: string) => Promise<{ code: number; out: string }>;
// Neuer Projektordner, wahlweise mit git init oder als Klon. Scheitert git, ist der Ordner wieder weg.
export async function newProject(root: string, raw: string, o: { git?: boolean; clone?: string }, run: GitRun): Promise<string> {
  const want = String(raw ?? "").trim();
  if (NAME.test(want)) { const other = projectClash(root, want); if (other) throw new ProjectError(409, "Projekt „" + other + "“ gibt es schon"); }
  if (o.clone !== undefined && !validGitUrl(o.clone)) throw new ProjectError(400, "Git-Adresse ungültig: nur https://, ssh:// oder git@host:pfad");
  const name = createProject(root, want);
  const dir = join(root, name);
  const argv = o.clone ? ["git", "clone", "--quiet", "--", String(o.clone).trim(), "."] : o.git ? ["git", "init", "--quiet"] : null;
  if (!argv) return name;
  const r = await run(argv, dir).catch((e: any) => ({ code: -1, out: String(e?.message || e) }));
  if (r.code !== 0) {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
    throw new ProjectError(502, (o.clone ? "git clone" : "git init") + " ging nicht: " + (r.out.trim().split("\n").slice(-2).join(" ").slice(0, 300) || "Fehler " + r.code));
  }
  return name;
}

// Lieblingsprojekte: Namen von Ordnern im Projektordner, stehen beim Start eines Agents und in der Projektliste oben
const FAV_MAX = 200;
export const validFavorite = (n: unknown): n is string => typeof n === "string" && n.length <= 255 && /^[^/\\\u0000]+$/.test(n) && !n.startsWith(".");
export function setFavorite(list: string[], raw: unknown, on: boolean): string[] {
  const name = typeof raw === "string" ? raw.trim() : raw;
  if (!validFavorite(name)) throw new ProjectError(400, "Projekt ungültig");
  const rest = list.filter(n => n !== name);
  return on ? rest.concat(name).slice(-FAV_MAX) : rest;
}
// Gelesene Liste bereinigen: nur gültige Namen, keine doppelten
export const cleanFavorites = (v: unknown): string[] => Array.isArray(v) ? [...new Set(v.filter(validFavorite))].slice(-FAV_MAX) : [];
