// Auslieferung der Dateien aus web/: wie lange der Browser sie behalten darf.
// Die HTML-Seiten hängen an eigene Skripte und Stylesheets ?v=<Version> an (assets.ts). Passt die Version zur Datei,
// ändert sich der Inhalt unter dieser URL nie mehr, dann darf der Browser sie ein Jahr behalten.
import { fileVersion } from "./assets.ts";

export const IMMUTABLE = "public, max-age=31536000, immutable";

// Nur wenn die angefragte Version zur aktuellen Datei passt: Eine alte Seite, die ?v=alt anfragt, bekommt den neuen
// Inhalt, und der darf unter der alten URL nicht dauerhaft liegen bleiben.
export function cacheControl(rel: string, v: string | null, current: string | null): string {
  if (rel.startsWith("/fonts/")) return IMMUTABLE;
  return v && current && v === current ? IMMUTABLE : "no-cache";
}

// If-None-Match mit einem oder mehreren Tags (auch schwach, W/"..."), * passt immer
export function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some(t => { const x = t.trim().replace(/^W\//, ""); return x === "*" || x === etag; });
}

export type WebFile = { body: Uint8Array; version: string | null };

// Datei lesen und die Version dazu. Ändert sich die Datei währenddessen (Update), gibt es keine Version:
// dann weiß niemand, zu welcher Fassung der gelesene Inhalt gehört.
export async function readWebFile(path: string): Promise<WebFile | null> {
  const before = fileVersion(path);
  if (!before) return null;
  let body: Uint8Array;
  try { body = await Bun.file(path).bytes(); } catch { return null; }
  return { body, version: fileVersion(path) === before ? before : null };
}

// Antwort für eine Datei aus web/. Mit Version gibt es ein ETag, sodass ein Neuladen ohne ?v (no-cache) nur nachfragt.
export function webFileResponse(req: Request | undefined, rel: string, f: WebFile, type: string): Response {
  const v = req ? new URL(req.url).searchParams.get("v") : null;
  const headers: Record<string, string> = { "content-type": type, "cache-control": cacheControl(rel, v, f.version), "x-content-type-options": "nosniff" };
  if (f.version) {
    headers.etag = `"${f.version}"`;
    if (etagMatches(req?.headers.get("if-none-match") ?? null, headers.etag)) return new Response(null, { status: 304, headers });
  }
  return new Response(f.body as unknown as BodyInit, { headers });
}
