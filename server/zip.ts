// Mehrere Dateien und Ordner aus dem Agent-Ordner als ZIP herunterladen (Tab Dateien, Auswahl mit Häkchen).
// Das Archiv entsteht beim Senden: kleine Dateien werden gepackt (Deflate), große und schon gepackte (Bilder, Videos,
// Archive) unverändert übernommen und stückweise gelesen, so bleibt der Speicher klein. Ohne ZIP64, deshalb ist die
// Gesamtgröße begrenzt. Ordner werden ganz eingesammelt, ohne .git; Links nur, wenn ihr Ziel im Projekt liegt.
import { statSync, lstatSync, realpathSync, readdirSync, readFileSync } from "fs";
import { join, extname } from "path";
import { deflateRawSync, crc32 } from "zlib";
import { resolveIn, FileError } from "./files.ts";

export const ZIP_MAX_FILES = 20_000;
export const ZIP_MAX_BYTES = 2 * 1024 * 1024 * 1024;   // ohne ZIP64 höchstens 4 GB, mit Luft
const PACK_MAX = 16 * 1024 * 1024;                     // größere Dateien ungepackt und gestreamt
const STORED = /\.(png|jpe?g|gif|webp|avif|ico|mp4|m4v|webm|mov|ogv|mp3|m4a|aac|ogg|oga|opus|flac|zip|gz|tgz|bz2|xz|zst|7z|rar|jar|apk|pdf|woff2?|br)$/i;
const SKIP = new Set([".git"]);

export type ZipItem = { name: string; abs?: string; size: number; mtime: number; dir?: boolean };

const inside = (root: string, p: string) => p === root || p.startsWith(root + "/");

// Gemeinsamer Ordner der Auswahl: Namen im Archiv beginnen dort (eine Auswahl in src/ ergibt a.ts statt src/a.ts)
export function commonDir(paths: string[]): string {
  if (!paths.length) return "";
  const parts = paths.map(p => p.split("/").slice(0, -1));
  const first = parts[0];
  let n = first.length;
  for (const p of parts) { let i = 0; while (i < n && i < p.length && p[i] === first[i]) i++; n = i; }
  return first.slice(0, n).join("/");
}

// Auswahl auflösen: jede Angabe muss im Projekt liegen, Ordner werden rekursiv eingesammelt
export function collectZip(root: string, rels: unknown): { items: ZipItem[]; bytes: number; base: string } {
  if (!Array.isArray(rels) || !rels.length) throw new FileError(400, "Nichts ausgewählt");
  if (rels.length > ZIP_MAX_FILES) throw new FileError(413, "Zu viele Dateien ausgewählt");
  const picked = [...new Set(rels.map(r => resolveIn(root, r).rel))];
  if (picked.some(r => !r)) throw new FileError(400, "Pfad ungültig");
  // Liegt ein ausgewählter Pfad in einem anderen ausgewählten Ordner, genügt der Ordner
  const rel = picked.filter(r => !picked.some(o => o !== r && r.startsWith(o + "/")));
  const base = commonDir(rel);
  const strip = (r: string) => (base ? r.slice(base.length + 1) : r);
  const items: ZipItem[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  const add = (it: ZipItem) => {
    if (items.length >= ZIP_MAX_FILES) throw new FileError(413, "Zu viele Dateien für ein ZIP (höchstens 20 000)");
    bytes += it.size;
    if (bytes > ZIP_MAX_BYTES) throw new FileError(413, "Auswahl zu groß für ein ZIP (höchstens 2 GB)");
    items.push(it);
  };
  const walk = (abs: string, name: string, depth: number) => {
    let real: string;
    try { real = realpathSync(abs); } catch { return; }
    if (!inside(root, real) || depth > 40) return;
    let st;
    try { st = statSync(real); } catch { return; }
    if (st.isFile()) { add({ name, abs: real, size: st.size, mtime: st.mtimeMs }); return; }
    // Ordner nur einmal (Links im Kreis), Dateien hinter Links dürfen doppelt vorkommen
    if (!st.isDirectory() || seen.has(real)) return;
    seen.add(real);
    if (name) add({ name: name + "/", size: 0, mtime: st.mtimeMs, dir: true });
    let ds: string[] = [];
    try { ds = readdirSync(real); } catch { return; }
    for (const d of ds.sort()) {
      if (SKIP.has(d)) continue;
      const p = join(abs, d);
      try { if (lstatSync(p).isSymbolicLink() && !inside(root, realpathSync(p))) continue; } catch { continue; }
      walk(p, name ? name + "/" + d : d, depth + 1);
    }
  };
  for (const r of rel) {
    if (r.split("/").some(x => SKIP.has(x))) throw new FileError(403, "Den Ordner .git gibt die App nicht heraus");
    walk(join(root, r), strip(r), 0);
  }
  if (!items.some(i => !i.dir)) throw new FileError(400, "In der Auswahl ist keine Datei");
  return { items, bytes, base };
}

// Zeit im DOS-Format der ZIP-Einträge (Ortszeit, 2-Sekunden-Schritte, ab 1980)
function dosTime(ms: number): [number, number] {
  const d = new Date(ms);
  const y = Math.max(1980, Math.min(2107, d.getFullYear()));
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

type Done = { name: Buffer; crc: number; csize: number; size: number; method: number; flag: number; time: number; date: number; off: number; dir: boolean };

function localHeader(name: Buffer, flag: number, method: number, time: number, date: number, crc: number, csize: number, size: number): Buffer {
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(flag, 6); h.writeUInt16LE(method, 8);
  h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc >>> 0, 14); h.writeUInt32LE(csize, 18); h.writeUInt32LE(size, 22);
  h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
  return Buffer.concat([h, name]);
}

function centralDir(done: Done[], start: number): Buffer {
  const parts: Buffer[] = [];
  for (const e of done) {
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(0x0314, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(e.flag, 8); h.writeUInt16LE(e.method, 10);
    h.writeUInt16LE(e.time, 12); h.writeUInt16LE(e.date, 14); h.writeUInt32LE(e.crc >>> 0, 16); h.writeUInt32LE(e.csize, 20); h.writeUInt32LE(e.size, 24);
    h.writeUInt16LE(e.name.length, 28); h.writeUInt16LE(0, 30); h.writeUInt16LE(0, 32); h.writeUInt16LE(0, 34); h.writeUInt16LE(0, 36);
    // Unix-Rechte im oberen Teil: Ordner 755, Dateien 644
    h.writeUInt32LE((e.dir ? 0o40755 : 0o100644) * 0x10000 + (e.dir ? 0x10 : 0), 38); h.writeUInt32LE(e.off, 42);
    parts.push(h, e.name);
  }
  const cd = Buffer.concat(parts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(done.length, 8); end.writeUInt16LE(done.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(start, 16);
  return Buffer.concat([cd, end]);
}

// Das Archiv als Folge von Stücken; Dateien, die inzwischen fehlen, werden übersprungen
export async function* zipChunks(items: ZipItem[]): AsyncGenerator<Uint8Array> {
  const done: Done[] = [];
  let off = 0;
  const UTF8 = 0x0800, DESC = 0x0008;
  for (const it of items) {
    const name = Buffer.from(it.name, "utf8");
    const [time, date] = dosTime(it.mtime);
    if (it.dir) {
      const h = localHeader(name, UTF8, 0, time, date, 0, 0, 0);
      done.push({ name, crc: 0, csize: 0, size: 0, method: 0, flag: UTF8, time, date, off, dir: true });
      off += h.length; yield h; continue;
    }
    let size: number;
    try { size = statSync(it.abs!).size; } catch { continue; }
    if (size <= PACK_MAX) {
      let data: Buffer;
      try { data = readFileSync(it.abs!); } catch { continue; }
      const crc = crc32(data);
      let method = 0, body: Buffer = data;
      if (!STORED.test(extname(it.name)) && data.length > 64) { const z = deflateRawSync(data, { level: 6 }); if (z.length < data.length) { method = 8; body = z; } }
      const h = localHeader(name, UTF8, method, time, date, crc, body.length, data.length);
      done.push({ name, crc, csize: body.length, size: data.length, method, flag: UTF8, time, date, off, dir: false });
      off += h.length + body.length; yield h; yield body;
      continue;
    }
    // Große Datei: ungepackt in Stücken, Prüfsumme und Größe folgen danach (Data Descriptor)
    const h = localHeader(name, UTF8 | DESC, 0, time, date, 0, 0, 0);
    const start = off;
    yield h; off += h.length;
    let crc = 0, n = 0;
    for await (const chunk of Bun.file(it.abs!).stream()) {
      crc = crc32(chunk, crc); n += chunk.length; off += chunk.length;
      yield chunk;
    }
    const d = Buffer.alloc(16);
    d.writeUInt32LE(0x08074b50, 0); d.writeUInt32LE(crc >>> 0, 4); d.writeUInt32LE(n, 8); d.writeUInt32LE(n, 12);
    yield d; off += 16;
    done.push({ name, crc, csize: n, size: n, method: 0, flag: UTF8 | DESC, time, date, off: start, dir: false });
  }
  yield centralDir(done, off);
}

export function zipStream(items: ZipItem[]): ReadableStream<Uint8Array> {
  const it = zipChunks(items);
  return new ReadableStream({
    async pull(c) { try { const r = await it.next(); if (r.done) c.close(); else c.enqueue(r.value); } catch (e) { c.error(e); } },
    async cancel() { await it.return(undefined); },
  }, { highWaterMark: 0 });
}

// Name des Archivs: eine einzelne Auswahl gibt den Namen, sonst der gemeinsame Ordner oder das Projekt
export function zipName(project: string, rels: string[], base: string): string {
  const n = (rels.length === 1 ? rels[0].split("/").pop() : base.split("/").pop()) || project || "dateien";
  return n.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_") + ".zip";
}
