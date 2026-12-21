// Echte Namen der Claude-Modelle hinter den Aliasen (opus, sonnet, haiku, fable). Im Code steht keine Versionsnummer:
// Welche Version "--model opus" startet, bestimmt Claude Code. Quellen der Reihe nach:
//   1. fest eingestellt (ANTHROPIC_DEFAULT_*_MODEL in der Umgebung oder in ~/.claude/settings.json, siehe mcpmodel.ts)
//   2. die neueste ID je Familie, die das installierte Claude Code kennt (aus seiner Programmdatei gelesen,
//      neu nur, wenn sich Pfad oder Änderungszeit ändern, also nach einem Update)
//   3. die neueste ID je Familie unter den laufenden Sitzungen
// Ohne jede Quelle bleibt nur der Familienname ("Opus"), nie eine geratene Nummer.
import { realpathSync, statSync } from "fs";
import { newestPerAlias, exactModelId } from "./mcpmodel.ts";
import { runCmd } from "./proc.ts";

const FAMILIES = "opus|sonnet|haiku|fable";

// "claude-opus-5-6" -> "Opus 5.6", "claude-haiku-4-5-20251001" -> "Haiku 4.5", "claude-3-5-sonnet-20241022" -> "Sonnet 3.5".
// Zusätze wie [1m] fallen weg; was keine Claude-ID ist, bleibt, wie es ist.
export function claudeModelName(id: string | null | undefined): string {
  const raw = String(id || "");
  const m = /^claude-(?:(\d+(?:-\d+)*)-)?([a-z]+)(?:-(\d+(?:-\d+)*))?/.exec(raw);
  if (!m) return raw;
  const nums = (m[1] || m[3] || "").split("-").filter(n => n && n.length < 8);
  return m[2][0].toUpperCase() + m[2].slice(1) + (nums.length ? " " + nums.join(".") : "");
}

// IDs aus der Programmdatei von Claude Code (bzw. cli.js bei Installation über npm). grep statt Einlesen:
// die Datei ist einige hundert MB groß.
export async function scanClaudeIds(file: string, run = runCmd): Promise<Record<string, string>> {
  const r = await run(["grep", "-a", "-o", "-E", "claude-(" + FAMILIES + ")-[0-9]+(-[0-9]+)*", file], { timeoutMs: 30_000 });
  if (r.code !== 0 && r.code !== 1) return {};
  return newestPerAlias([...new Set(r.out.split("\n").map(s => s.trim()).filter(Boolean))]);
}

// Aliase mit ihrer Version: fest eingestellt vor installiertem Claude Code vor laufenden Sitzungen
export function resolveClaudeIds(pinned: Record<string, string>, installed: Record<string, string>, running: (string | null | undefined)[]): Record<string, string> {
  const seen = newestPerAlias(running.map(m => exactModelId("claude", m)));
  return { ...seen, ...installed, ...pinned };
}

// Merkt sich die Programmdatei und ihre IDs; liest nur neu, wenn sich Pfad oder Änderungszeit ändern
export function installedClaudeIds(which: () => string | null, run = runCmd) {
  let key = "", ids: Record<string, string> = {}, busy: Promise<void> | null = null;
  return {
    get: () => ids,
    async refresh(): Promise<boolean> {
      if (busy) { await busy; return false; }
      let file = "", k = "";
      try { const w = which(); if (w) { file = realpathSync(w); k = file + "|" + statSync(file).mtimeMs; } } catch {}
      if (!file) { const changed = key !== ""; key = ""; ids = {}; return changed; }
      if (k === key) return false;
      let changed = false;
      busy = (async () => {
        const next = await scanClaudeIds(file, run);
        changed = JSON.stringify(next) !== JSON.stringify(ids);
        key = k; ids = next;
      })();
      try { await busy; } finally { busy = null; }
      return changed;
    },
  };
}
