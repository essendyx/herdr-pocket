// Neue Projektordner unter ~/src anlegen. Nur einfache Namen, nie Pfade, nie Überschreiben.
import { mkdirSync, existsSync } from "fs";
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
