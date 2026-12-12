// Paket-Caches leeren (Einstellungen, Speicherplatz): npm, bun, uv, pip und der pnpm-Store. Ohne KI, auf Knopfdruck.
// Gelöscht wird nur der Inhalt bekannter Cache-Ordner, die sich beim nächsten Gebrauch von selbst wieder füllen.
// Projekte, Docker und Downloads wie Playwright-Browser oder Modelle bleiben unangetastet. Der pnpm-Store wird nicht
// gelöscht, sondern mit `pnpm store prune` ausgedünnt: Projekte zeigen per Hardlink auf ihn.
import { readdir, rm, stat } from "fs/promises";
import { statfsSync } from "fs";
import { join } from "path";
import { runCmd, type ProcResult } from "./proc.ts";

export type CacheDef = { id: string; label: string; path: string; prune?: string[] };
export type CacheInfo = { id: string; label: string; path: string; bytes: number | null };
export type Disk = { free: number; total: number } | null;
export type Deps = {
  home: string;
  env: Record<string, string | undefined>;
  platform: string;
  which: (cmd: string) => string | null;
  run?: (cmd: string[], o: { timeoutMs: number; env?: Record<string, string | undefined> }) => Promise<ProcResult>;
  disk?: (p: string) => Disk;
};

// Bekannte Orte, Umgebungsvariablen der Werkzeuge haben Vorrang. pnpm nur, wenn es installiert ist (prune braucht es).
export function cacheDefs(d: Deps): CacheDef[] {
  const mac = d.platform === "darwin";
  const cacheHome = d.env.XDG_CACHE_HOME || (mac ? join(d.home, "Library", "Caches") : join(d.home, ".cache"));
  const dataHome = d.env.XDG_DATA_HOME || (mac ? join(d.home, "Library") : join(d.home, ".local", "share"));
  const defs: CacheDef[] = [
    { id: "npm", label: "npm", path: join(d.env.npm_config_cache || join(d.home, ".npm"), "_cacache") },
    { id: "bun", label: "bun", path: d.env.BUN_INSTALL_CACHE_DIR || join(d.env.BUN_INSTALL || join(d.home, ".bun"), "install", "cache") },
    { id: "uv", label: "uv", path: d.env.UV_CACHE_DIR || join(cacheHome, "uv") },
    { id: "pip", label: "pip", path: d.env.PIP_CACHE_DIR || join(cacheHome, "pip") },
  ];
  const pnpm = d.which("pnpm");
  if (pnpm) defs.push({ id: "pnpm", label: "pnpm", path: join(dataHome, "pnpm", "store"), prune: [pnpm, "store", "prune"] });
  return defs;
}

const run = (d: Deps) => d.run || ((cmd: string[], o: { timeoutMs: number; env?: Record<string, string | undefined> }) => runCmd(cmd, o));
const diskOf = (d: Deps, p: string): Disk => {
  if (d.disk) return d.disk(p);
  try { const s = statfsSync(p); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
};

// Größe über du (schnell auch bei Hunderttausenden Dateien, blockiert den Server nicht). null: unbekannt.
async function sizeOf(d: Deps, p: string): Promise<number | null> {
  try { if (!(await stat(p)).isDirectory()) return null; } catch { return null; }
  const r = await run(d)(["du", "-sk", p], { timeoutMs: 60_000 });
  const kb = Number((r.out || "").trim().split(/\s/)[0]);
  return r.code === 0 && Number.isFinite(kb) ? kb * 1024 : null;
}

// Nur vorhandene Caches, mit Größe
export async function listCaches(d: Deps): Promise<CacheInfo[]> {
  const out: CacheInfo[] = [];
  for (const c of cacheDefs(d)) {
    const bytes = await sizeOf(d, c.path);
    if (bytes !== null) out.push({ id: c.id, label: c.label, path: c.path.startsWith(d.home + "/") ? "~" + c.path.slice(d.home.length) : c.path, bytes });
  }
  return out;
}

export type CleanResult = { freed: number; cleaned: string[]; failed: { id: string; error: string }[] };

let busy = false;
export const cleaning = () => busy;

// Leert alle vorhandenen Caches. Ein Fehler bei einem Cache hält die anderen nicht auf.
export async function cleanCaches(d: Deps): Promise<CleanResult> {
  if (busy) throw new Error("Aufräumen läuft schon");
  busy = true;
  try {
    const before = diskOf(d, d.home);
    const cleaned: string[] = [], failed: { id: string; error: string }[] = [];
    for (const c of cacheDefs(d)) {
      try { if (!(await stat(c.path)).isDirectory()) continue; } catch { continue; }
      try {
        if (c.prune) {
          const r = await run(d)(c.prune, { timeoutMs: 10 * 60_000, env: { ...d.env, CI: "1" } });
          if (r.code !== 0) throw new Error((r.err || r.out || "Exit " + r.code).trim().split("\n").pop()!.slice(0, 200));
        } else {
          for (const x of await readdir(c.path)) await rm(join(c.path, x), { recursive: true, force: true });
        }
        cleaned.push(c.id);
      } catch (e: any) { failed.push({ id: c.id, error: String(e?.message || e) }); }
    }
    const after = diskOf(d, d.home);
    return { freed: before && after ? Math.max(0, after.free - before.free) : 0, cleaned, failed };
  } finally { busy = false; }
}

export const diskUsage = (d: Deps): Disk => diskOf(d, d.home);
