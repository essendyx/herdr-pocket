// Kontext-Füllstand der Agents: Die Verläufe liefern Token im Kontext (ctxTok) und, wo bekannt, die Fenstergröße
// (ctxWin) getrennt. Den Prozentwert (ctx) rechnet nur ctxPercent, für alle Agents gleich. Ohne Fenstergröße bleibt
// ctx 0 und die App blendet die Anzeige aus.
//   claude:   200k, 1M bei Modellen mit "[1m]" bzw. "(1M context)" oder wenn die Sitzung schon mehr als 200k hatte
//   codex:    model_context_window aus den token_count-Ereignissen
//   opencode: limit.context aus ~/.config/opencode/opencode.json, sonst aus dem Modellkatalog ~/.cache/opencode/models.json
//   agy:      unbekannt (Verlauf nennt keine Fenstergröße)
import { readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export const CLAUDE_WIN = 200_000;
export const CLAUDE_WIN_1M = 1_000_000;

export function ctxPercent(tok: number, win: number): number {
  if (!(tok > 0) || !(win > 0)) return 0;
  return Math.min(100, Math.round((tok / win) * 100));
}

// Langes Kontextfenster laut Modellname: "claude-opus-5-5[1m]" (ID) oder "Opus 5.5 (1M context)" (Anzeigename)
export const isLongModel = (s: unknown): boolean => /\[1m\]|\(1M context\)/i.test(String(s || ""));

export function claudeWindow(long: boolean, maxSeen: number): number {
  return long || maxSeen > CLAUDE_WIN ? CLAUDE_WIN_1M : CLAUDE_WIN;
}

// opencode: Fenstergröße je "anbieter/modell". Eigene Angaben in opencode.json gehen vor, dann der Katalog, den opencode
// selbst von models.dev holt (mehrere MB, deshalb nur die Grenzen behalten und nur bei geänderter Datei neu lesen).
const limitCache = new Map<string, { mtime: number; lim: Map<string, number> }>();
function limitsOf(file: string): Map<string, number> {
  let mtime = 0;
  try { mtime = statSync(file).mtimeMs; } catch { return new Map(); }
  const c = limitCache.get(file);
  if (c && c.mtime === mtime) return c.lim;
  const lim = new Map<string, number>();
  try {
    const j = JSON.parse(readFileSync(file, "utf8"));
    // opencode.json: { provider: { p: { models: { m: { limit: { context } } } } } }, Katalog: { p: { models: { … } } }
    const providers = j && typeof j.provider === "object" ? j.provider : j;
    for (const [pid, p] of Object.entries<any>(providers || {})) {
      for (const [mid, m] of Object.entries<any>(p?.models || {})) {
        const n = Number(m?.limit?.context);
        if (n > 0) lim.set(pid + "/" + mid, n);
      }
    }
  } catch {}
  limitCache.set(file, { mtime, lim });
  return lim;
}
export function opencodeWindow(model: string | null, home = homedir(), cache = join(process.env.XDG_CACHE_HOME || join(home, ".cache"), "opencode", "models.json")): number {
  // Nur "anbieter/modell" kann im Katalog stehen; sonst die große Datei gar nicht erst lesen
  if (!model || !model.includes("/")) return 0;
  return limitsOf(join(home, ".config", "opencode", "opencode.json")).get(model) || limitsOf(cache).get(model) || 0;
}
