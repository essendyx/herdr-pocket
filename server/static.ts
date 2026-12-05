// Auslieferung der Dateien aus web/: wie lange der Browser sie behalten darf und gepackt (Brotli oder gzip).
// Die HTML-Seiten hängen an eigene Skripte und Stylesheets ?v=<Version> an (assets.ts). Passt die Version zur Datei,
// ändert sich der Inhalt unter dieser URL nie mehr, dann darf der Browser sie ein Jahr behalten.
import { brotliCompress, constants } from "node:zlib";
import { extname } from "path";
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

// Textdateien werden gepackt, kleine lohnen nicht (der Kopf der Antwort ist ähnlich groß)
export const PACK_TYPES = new Set([".js", ".css", ".html", ".svg", ".json", ".webmanifest"]);
export const MIN_PACK = 1024;
export type Encoding = "br" | "gzip";

// Accept-Encoding mit Gewichten (q=0 schließt aus, * gilt für alles nicht Genannte); Brotli bei Gleichstand bevorzugt
export function pickEncoding(accept: string | null): Encoding | null {
  if (!accept) return null;
  const q = new Map<string, number>();
  for (const part of accept.toLowerCase().split(",")) {
    const [name, ...params] = part.split(";").map(x => x.trim());
    if (!name) continue;
    let w = 1;
    for (const x of params) { const m = /^q=([0-9.]+)$/.exec(x); if (m) w = Number(m[1]); }
    q.set(name, Number.isFinite(w) ? w : 0);
  }
  const of = (n: string) => q.get(n) ?? q.get("*") ?? 0;
  const br = of("br"), gz = of("gzip");
  if (br > 0 && br >= gz) return "br";
  return gz > 0 ? "gzip" : null;
}

// Brotli mit höchster Stufe dauert bei app.js etwa eine halbe Sekunde: deshalb im Hintergrund-Thread und nur einmal je Version
const brotli = (b: Uint8Array) => new Promise<Uint8Array>((ok, no) =>
  brotliCompress(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }, (e, out) => e ? no(e) : ok(new Uint8Array(out))));
const pack = (enc: Encoding, b: Uint8Array): Promise<Uint8Array> =>
  enc === "br" ? brotli(b) : Promise.resolve().then(() => Bun.gzipSync(b as Uint8Array<ArrayBuffer>, { level: 9 }));

// Gepackte Fassungen im Speicher, je Pfad nur die aktuelle Version: so bleibt es bei einer Handvoll Einträgen.
// Gleichzeitige Anfragen teilen sich das Packen; schlägt es fehl, wird beim nächsten Mal neu versucht.
export class PackCache {
  private m = new Map<string, { ver: string; enc: Map<Encoding, Promise<Uint8Array>> }>();
  packs = 0;
  get(key: string, ver: string, enc: Encoding, body: Uint8Array): Promise<Uint8Array> {
    let e = this.m.get(key);
    if (!e || e.ver !== ver) { e = { ver, enc: new Map() }; this.m.set(key, e); }
    const hit = e.enc.get(enc);
    if (hit) return hit;
    this.packs++;
    const entry = e, p = pack(enc, body);
    entry.enc.set(enc, p);
    p.catch(() => { if (entry.enc.get(enc) === p) entry.enc.delete(enc); });
    return p;
  }
  get size() { return this.m.size; }
}

// Antwort mit ETag (falls Version bekannt), 304 und Kompression. key und ver bestimmen den Eintrag im PackCache.
// Ohne Version wird nicht gepackt: Der Inhalt gehört dann zu keiner bestimmten Fassung.
export async function sendPacked(req: Request | undefined, key: string, body: Uint8Array, ver: string | null, headers: Record<string, string>, packs: PackCache, etag = true): Promise<Response> {
  const packable = !!ver && PACK_TYPES.has(extname(key)) && body.length >= MIN_PACK;
  const enc = packable ? pickEncoding(req?.headers.get("accept-encoding") ?? null) : null;
  const h: Record<string, string> = { ...headers };
  if (packable) h.vary = "Accept-Encoding";
  if (ver && etag) {
    h.etag = `"${ver}${enc ? "-" + enc : ""}"`;
    if (etagMatches(req?.headers.get("if-none-match") ?? null, h.etag)) return new Response(null, { status: 304, headers: h });
  }
  if (enc) {
    try {
      const out = await packs.get(key, ver!, enc, body);
      return new Response(out as unknown as BodyInit, { headers: { ...h, "content-encoding": enc } });
    } catch (e) {
      console.error("Packen:", key, e);
      delete h.etag;
    }
  }
  return new Response(body as unknown as BodyInit, { headers: h });
}

// Antwort für eine Datei aus web/. Mit Version gibt es ein ETag, sodass ein Neuladen ohne ?v (no-cache) nur nachfragt.
export function webFileResponse(req: Request | undefined, rel: string, f: WebFile, type: string, packs: PackCache): Promise<Response> {
  const v = req ? new URL(req.url).searchParams.get("v") : null;
  return sendPacked(req, rel, f.body, f.version, { "content-type": type, "cache-control": cacheControl(rel, v, f.version), "x-content-type-options": "nosniff" }, packs);
}

// Vom Server erzeugter Text (HTML-Seite mit Versionen, Manifest): die Version ist ein Hash des Inhalts
export function textResponse(req: Request | undefined, key: string, text: string, headers: Record<string, string>, packs: PackCache, etag = true): Promise<Response> {
  return sendPacked(req, key, new TextEncoder().encode(text), Bun.hash(text).toString(36), headers, packs, etag);
}
