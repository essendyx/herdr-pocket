// Dateien im Ordner eines Agents (Tab Dateien): Ordner auflisten, Dateinamen suchen, Textdateien lesen und speichern,
// Bilder zur Ansicht ausliefern. Pfade kommen relativ zum Agent-Ordner. Wege nach draußen sind gesperrt: "..",
// absolute Pfade und Links, deren Ziel außerhalb des Ordners liegt. Gespeichert wird atomar (atomic.ts) und nur,
// wenn die Datei seit dem Öffnen unverändert ist (Prüfsumme), sonst meldet der Server einen Konflikt.
import { statSync, lstatSync, realpathSync, readdirSync, readFileSync, writeFileSync, mkdirSync, accessSync, constants } from "fs";
import { join, sep, extname, dirname, relative } from "path";
import { createHash } from "crypto";
import { writeAtomic } from "./atomic.ts";
import type { Exec } from "./git.ts";

export class FileError extends Error {
  constructor(public status: number, msg: string, public extra: Record<string, unknown> = {}) { super(msg); }
}

export const MAX_EDIT = 2 * 1024 * 1024;     // größere Dateien nur ansehen lassen, nicht bearbeiten
const MAX_ENTRIES = 3000;                    // Einträge je Ordner
const MAX_HITS = 80;                         // Treffer der Suche
const WALK_MAX = 60_000;                     // so viele Dateien höchstens für die Suche einsammeln
// Ohne ripgrep: diese Ordner bei der Suche überspringen (mit rg gilt .gitignore)
const WALK_SKIP = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", ".next", ".nuxt", ".svelte-kit", ".turbo", ".cache", "dist", "build", "target", "coverage", ".tox", ".mypy_cache", ".pytest_cache"]);
export const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".bmp": "image/bmp", ".ico": "image/x-icon", ".svg": "image/svg+xml" };
// Was die App selbst anzeigen kann (Art der Vorschau und Inhaltstyp)
export type Kind = "image" | "pdf" | "video" | "audio";
const MEDIA: Record<string, [Kind, string]> = {
  ...Object.fromEntries(Object.entries(IMAGE_TYPES).map(([e, t]) => [e, ["image", t] as [Kind, string]])),
  ".pdf": ["pdf", "application/pdf"],
  ".mp4": ["video", "video/mp4"], ".m4v": ["video", "video/mp4"], ".webm": ["video", "video/webm"], ".mov": ["video", "video/quicktime"], ".ogv": ["video", "video/ogg"],
  ".mp3": ["audio", "audio/mpeg"], ".m4a": ["audio", "audio/mp4"], ".aac": ["audio", "audio/aac"], ".wav": ["audio", "audio/wav"], ".ogg": ["audio", "audio/ogg"], ".oga": ["audio", "audio/ogg"], ".opus": ["audio", "audio/ogg"], ".flac": ["audio", "audio/flac"],
};
export const kindOf = (p: string): Kind | undefined => MEDIA[extname(p).toLowerCase()]?.[0];

export type Entry = { name: string; type: "dir" | "file" | "other"; size: number; mtime: number; link?: boolean; outside?: boolean };
export type Listing = { path: string; entries: Entry[]; truncated: boolean };
export type FileView = {
  path: string; size: number; mtime: number; hash: string; writable: boolean;
  text?: string; eol?: "lf" | "crlf"; binary?: boolean; image?: boolean; kind?: Kind; tooLarge?: boolean;
};

const inside = (root: string, p: string) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);
// Das Innere von git ist gesperrt (Lesen, Rohauslieferung, Speichern, Auflisten, ZIP): .git/config kann Tokens in
// Remote-URLs tragen, Hooks und Konfiguration starten Programme. Jeder Bestandteil zählt, ohne Rücksicht auf Groß- und
// Kleinschreibung (".GIT" ist auf macOS derselbe Ordner); im Worktree ist .git eine Datei, auch die ist gesperrt.
export const isGitName = (x: string) => x.toLowerCase() === ".git";
// Liegt der (aufgelöste) Pfad p im Projektordner root unter .git? Prüft den echten Ort, ein Link auf .git zählt also mit.
export const inGit = (root: string, p: string) => relative(root, p).split(sep).some(isGitName);
const GIT_LOCKED = "Der Ordner .git ist für die App gesperrt";
export const hashOf = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex").slice(0, 32);

// Relativen Pfad prüfen und zerlegen: keine "..", keine Steuerzeichen, Schrägstriche vereinheitlicht
export function cleanRel(rel: unknown): string {
  const s = String(rel ?? "");
  if (s.length > 4096 || /[\0-\x1f]/.test(s)) throw new FileError(400, "Pfad ungültig");
  const parts = s.replace(/\\/g, "/").split("/").filter(x => x && x !== ".");
  if (parts.some(x => x === "..")) throw new FileError(400, "Pfad ungültig");
  return parts.join("/");
}

// Echter Ordner des Agents (Links aufgelöst)
export function rootOf(dir: string): string {
  try { const r = realpathSync(dir); if (statSync(r).isDirectory()) return r; } catch {}
  throw new FileError(404, "Projektordner fehlt");
}

// Pfad innerhalb des Ordners auflösen. Gibt es ihn (noch) nicht, muss der nächste vorhandene Ordner darüber drinnen liegen.
// .git ist gesperrt, im angegebenen wie im aufgelösten Pfad (root ist schon aufgelöst, siehe rootOf).
export function resolveIn(root: string, rel: unknown, mustExist = true): { rel: string; abs: string; real: string | null } {
  const r = cleanRel(rel);
  if (r.split("/").some(isGitName)) throw new FileError(403, GIT_LOCKED);
  const abs = r ? join(root, r) : root;
  let real: string | null = null;
  try { real = realpathSync(abs); } catch {}
  if (real) {
    if (!inside(root, real)) throw new FileError(403, "Der Pfad zeigt aus dem Projektordner hinaus");
    if (inGit(root, real)) throw new FileError(403, GIT_LOCKED);
    return { rel: r, abs, real };
  }
  if (mustExist) throw new FileError(404, "Datei oder Ordner gibt es nicht");
  // Kaputter Link: nicht still durch eine Datei ersetzen
  try { if (lstatSync(abs).isSymbolicLink()) throw new FileError(409, "Link zeigt ins Leere"); } catch (e) { if (e instanceof FileError) throw e; }
  let up = dirname(abs);
  while (inside(root, up) && up !== root) {
    try {
      const rr = realpathSync(up);
      if (!inside(root, rr)) throw new FileError(403, "Der Pfad zeigt aus dem Projektordner hinaus");
      if (inGit(root, rr)) throw new FileError(403, GIT_LOCKED);
      break;
    }
    catch (e) { if (e instanceof FileError) throw e; up = dirname(up); }
  }
  return { rel: r, abs, real: null };
}

const natural = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

export function listDir(root: string, rel: unknown): Listing {
  const { rel: r, real } = resolveIn(root, rel);
  if (!statSync(real!).isDirectory()) throw new FileError(400, "Das ist kein Ordner");
  let dirents;
  try { dirents = readdirSync(real!, { withFileTypes: true }); } catch { throw new FileError(403, "Ordner lässt sich nicht lesen"); }
  const entries: Entry[] = [];
  for (const d of dirents) {
    if (isGitName(d.name)) continue;
    const p = join(real!, d.name);
    const e: Entry = { name: d.name, type: "other", size: 0, mtime: 0 };
    if (d.isSymbolicLink()) {
      e.link = true;
      let to: string | null = null;
      try { to = realpathSync(p); } catch {}
      // Link auf .git: ausblenden wie .git selbst
      if (to && inside(root, to) && inGit(root, to)) continue;
      if (!to || !inside(root, to)) e.outside = true;
    }
    try {
      const st = statSync(p);
      e.type = st.isDirectory() ? "dir" : st.isFile() ? "file" : "other";
      e.size = st.isFile() ? st.size : 0; e.mtime = Math.round(st.mtimeMs);
    } catch {}
    entries.push(e);
  }
  entries.sort((a, b) => (a.type === "dir" ? 0 : 1) - (b.type === "dir" ? 0 : 1) || natural.compare(a.name, b.name));
  return { path: r, entries: entries.slice(0, MAX_ENTRIES), truncated: entries.length > MAX_ENTRIES };
}

const writable = (p: string) => { try { accessSync(p, constants.W_OK); return true; } catch { return false; } };

// Text als UTF-8 (BOM bleibt erhalten); NUL-Bytes oder ungültiges UTF-8 gelten als binär
export function decodeText(buf: Uint8Array): string | null {
  if (buf.subarray(0, 8192).includes(0)) return null;
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf); } catch { return null; }
}

export function readFile(root: string, rel: unknown): FileView {
  const { rel: r, real } = resolveIn(root, rel);
  const st = statSync(real!);
  if (!st.isFile()) throw new FileError(400, "Das ist keine Datei");
  const base = { path: r, size: st.size, mtime: Math.round(st.mtimeMs), writable: writable(real!) };
  // SVG ist Text und bleibt bearbeitbar
  const kind = extname(r).toLowerCase() === ".svg" ? undefined : kindOf(r);
  // Anzeigbare Dateien nicht einlesen (PDFs und Videos sind oft groß): Prüfsumme aus Größe und Zeit genügt für die Ansicht
  if (kind) return { ...base, hash: hashOf(st.size + ":" + st.mtimeMs), binary: true, kind, ...(kind === "image" ? { image: true } : {}) };
  if (st.size > MAX_EDIT) return { ...base, hash: "", tooLarge: true };
  let buf: Uint8Array;
  try { buf = readFileSync(real!); } catch { throw new FileError(403, "Datei lässt sich nicht lesen"); }
  const hash = hashOf(buf);
  const text = decodeText(buf);
  if (text === null) return { ...base, hash, binary: true };
  return { ...base, hash, text, eol: text.includes("\r\n") ? "crlf" : "lf" };
}

// Datei roh ausliefern: anzeigbare Formate mit passendem Typ, alles andere nur zum Herunterladen
// HTML zeigt der Browser als abgeschottete Seite (rawHeaders), Text nur auf Wunsch (text) als reinen Text.
export type RawFile = { path: string; name: string; type: string; size: number; kind?: Kind; show?: "html" | "text" };
const isHtml = (p: string) => /^\.html?$/i.test(extname(p));
export function rawFile(root: string, rel: unknown, text = false): RawFile {
  const { real, rel: r } = resolveIn(root, rel);
  if (!r) throw new FileError(400, "Das ist keine Datei");
  const st = statSync(real!);
  if (!st.isFile()) throw new FileError(400, "Das ist keine Datei");
  try { accessSync(real!, constants.R_OK); } catch { throw new FileError(403, "Datei lässt sich nicht lesen"); }
  const m = MEDIA[extname(r).toLowerCase()];
  const base = { path: real!, name: r.slice(r.lastIndexOf("/") + 1), size: st.size, kind: m?.[0] };
  if (m) return { ...base, type: m[1] };
  if (isHtml(r)) return { ...base, type: "text/html; charset=utf-8", show: "html" };
  if (text && st.size <= MAX_EDIT && decodeText(readFileSync(real!)) !== null) return { ...base, type: "text/plain; charset=utf-8", show: "text" };
  return { ...base, type: "application/octet-stream" };
}

// Bereich aus dem Range-Kopf (Videos und Ton springen damit, Safari verlangt das); null = ganze Datei, "bad" = unerfüllbar
export function parseRange(h: string | null, size: number): [number, number] | null | "bad" {
  const m = /^bytes=(\d*)-(\d*)$/.exec((h || "").trim());
  if (!m || (!m[1] && !m[2])) return null;
  let a: number, b: number;
  if (!m[1]) { const n = Number(m[2]); if (!n) return "bad"; a = Math.max(0, size - n); b = size - 1; }
  else { a = Number(m[1]); b = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  if (a >= size || a > b) return "bad";
  return [a, b];
}

// Kopfzeilen der Rohauslieferung. SVG könnte Skript enthalten: eigener Sandkasten. PDFs laufen ohne Sandkasten, sonst
// verweigert Chrome die Anzeige; die eingebettete PDF-Anzeige der Browser führt kein Skript der Seite aus.
// HTML läuft im Sandkasten ohne allow-same-origin: eigene Skripte ja, aber mit fremder Herkunft, also ohne Cookies,
// Speicher und Schnittstelle der App. Nachladen ist ganz gesperrt, auch von der App selbst: die Datei muss alles enthalten.
const HTML_CSP = "sandbox allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
export function rawHeaders(f: Pick<RawFile, "name" | "type" | "kind" | "show">, download: boolean): Record<string, string> {
  const disp = (download || !(f.kind || f.show) ? "attachment" : "inline") + "; filename=\"" + f.name.replace(/[^\x20-\x7e]|["\\]/g, "_") + "\"; filename*=UTF-8''" + encodeURIComponent(f.name);
  return {
    "content-type": f.type, "content-disposition": disp, "cache-control": "private, no-cache", "accept-ranges": "bytes",
    "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    "content-security-policy": f.kind === "pdf" && !download ? "frame-ancestors 'self'" : f.show === "html" && !download ? HTML_CSP : "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'",
  };
}

export type SaveOpts = { text: unknown; base?: unknown; eol?: unknown; create?: boolean; force?: boolean };
// Speichern: Zeilenenden wie in der Datei (die Oberfläche arbeitet mit \n), Konflikt, wenn sich die Datei seit dem
// Öffnen geändert hat (base = Prüfsumme beim Öffnen). create legt eine neue Datei samt fehlender Ordner an.
export function saveFile(root: string, rel: unknown, o: SaveOpts): { path: string; hash: string; size: number; mtime: number; created: boolean } {
  if (typeof o.text !== "string") throw new FileError(400, "Inhalt fehlt");
  const { rel: r, abs, real } = resolveIn(root, rel, false);
  if (!r) throw new FileError(400, "Pfad ungültig");
  const data = o.eol === "crlf" ? o.text.replace(/\r?\n/g, "\r\n") : o.text;
  const bytes = Buffer.from(data, "utf8");
  if (bytes.length > MAX_EDIT) throw new FileError(413, "Datei zu groß zum Speichern (höchstens 2 MB)");
  let created = false;
  if (real) {
    const st = statSync(real);
    if (!st.isFile()) throw new FileError(400, "Das ist keine Datei");
    if (o.create) throw new FileError(409, "Diese Datei gibt es schon", { exists: true });
    if (!o.force) {
      const cur = hashOf(readFileSync(real));
      if (typeof o.base === "string" && o.base && cur !== o.base) throw new FileError(409, "Die Datei wurde seit dem Öffnen geändert", { conflict: true, hash: cur });
    }
    try { writeAtomic(real, bytes); }
    catch (e: any) {
      // Ordner ohne Schreibrecht, Datei mit: dann direkt hinein
      if (e?.code !== "EACCES" && e?.code !== "EPERM") throw e;
      try { writeFileSync(real, bytes); } catch { throw new FileError(403, "Keine Berechtigung zum Schreiben"); }
    }
  } else {
    if (!o.create) throw new FileError(404, "Die Datei gibt es nicht mehr", { gone: true });
    try { mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, bytes, { flag: "wx", mode: 0o644 }); }
    catch (e: any) {
      if (e?.code === "EEXIST") throw new FileError(409, "Diese Datei gibt es schon", { exists: true });
      if (e?.code === "EACCES" || e?.code === "EPERM") throw new FileError(403, "Keine Berechtigung zum Schreiben");
      if (e?.code === "ENOTDIR") throw new FileError(400, "Pfad ungültig");
      throw e;
    }
    created = true;
  }
  const st = statSync(real || abs);
  return { path: r, hash: hashOf(bytes), size: st.size, mtime: Math.round(st.mtimeMs), created };
}

// Alle Dateien für die Suche: ripgrep beachtet .gitignore (auch außerhalb von git), sonst ein begrenzter Durchlauf
const fileCache = new Map<string, { at: number; files: string[]; truncated: boolean }>();
export async function allFiles(root: string, exec?: Exec): Promise<{ files: string[]; truncated: boolean }> {
  const c = fileCache.get(root);
  if (c && Date.now() - c.at < 15_000) return c;
  let files: string[] | null = null, truncated = false;
  if (exec) {
    try {
      const r = await exec(["rg", "--files", "--hidden", "--no-require-git", "--no-messages", "-g", "!.git/"], { cwd: root, timeoutMs: 10_000 });
      if (r.code === 0 || (r.code === 1 && r.out)) {
        files = r.out.split("\n").filter(Boolean).map(f => f.replace(/^\.\//, "")).filter(f => !f.split("/").some(isGitName));
        if (files.length > WALK_MAX) { files.length = WALK_MAX; truncated = true; }
      }
    } catch {}
  }
  if (!files) {
    files = [];
    const walk = (dir: string, pre: string, depth: number) => {
      if (depth > 25 || files!.length >= WALK_MAX) return;
      let ds; try { ds = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const d of ds) {
        if (files!.length >= WALK_MAX) { truncated = true; return; }
        if (d.isDirectory()) { if (!WALK_SKIP.has(d.name) && !isGitName(d.name)) walk(join(dir, d.name), pre + d.name + "/", depth + 1); }
        else if (d.isFile() && !isGitName(d.name)) files!.push(pre + d.name);
      }
    };
    walk(root, "", 0);
  }
  const v = { at: Date.now(), files, truncated };
  fileCache.set(root, v);
  if (fileCache.size > 20) fileCache.delete(fileCache.keys().next().value!);
  return v;
}
export const dropFileCache = (root?: string) => { if (root) fileCache.delete(root); else fileCache.clear(); };

// Bewertung eines Pfads für die Suche: Name vor Pfad, Anfang vor Mitte, zusammenhängend vor verstreut; -1 = kein Treffer
export function scorePath(path: string, q: string): number {
  const p = path.toLowerCase(), name = p.slice(p.lastIndexOf("/") + 1);
  let total = 0;
  for (const t of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    let s = -1;
    if (name === t) s = 1000;
    else if (name.startsWith(t)) s = 800;
    else if (name.includes(t)) s = 600;
    else if (p.includes(t)) s = 400 - Math.min(100, p.indexOf(t));
    else {
      // Buchstaben in Reihenfolge (z. B. "srvmain" für server/main.ts), Lücken kosten
      let i = 0, gaps = 0, last = -1;
      for (const ch of t) { const j = p.indexOf(ch, i); if (j < 0) { i = -1; break; } if (last >= 0 && j > last + 1) gaps++; last = j; i = j + 1; }
      if (i >= 0) s = Math.max(1, 200 - gaps * 25);
    }
    if (s < 0) return -1;
    total += s;
  }
  return total - Math.min(60, path.length / 4);
}

export async function searchFiles(root: string, q: string, exec?: Exec): Promise<{ hits: string[]; truncated: boolean }> {
  const term = String(q || "").trim().slice(0, 200);
  if (!term) return { hits: [], truncated: false };
  const { files, truncated } = await allFiles(root, exec);
  const scored: [string, number][] = [];
  for (const f of files) { const s = scorePath(f, term); if (s >= 0) scored.push([f, s]); }
  scored.sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || natural.compare(a[0], b[0]));
  return { hits: scored.slice(0, MAX_HITS).map(x => x[0]), truncated: truncated || scored.length > MAX_HITS };
}
