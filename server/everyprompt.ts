// Prompt bei jeder Nachricht: ein Text aus den Einstellungen, den Claude Code bei JEDER Nachricht als zusätzlichen
// Kontext bekommt, nicht nur einmal beim Start wie CLAUDE.md. Weg dahin: ein UserPromptSubmit-Hook in
// ~/.claude/settings.json, der die Datei im Zustandsordner ausgibt. Claude Code hängt die Ausgabe dieses Hooks an
// jede Nachricht an, egal ob sie aus der App oder im Terminal kommt. Die Datei wird je Nachricht frisch gelesen:
// Änderungen gelten sofort für alle laufenden Agents, ohne Neustart. Leerer Text nimmt den Hook wieder heraus.
import { readFileSync, existsSync, rmSync } from "fs";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";
import { editClaudeSettings } from "./features.ts";

export const EVERY_PROMPT_FILE = "every-prompt.md";
export const MAX_EVERY_PROMPT = 8000;
export class EveryPromptError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const readObj = (p: string): Record<string, any> => { try { const j = JSON.parse(readFileSync(p, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const sq = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

export function loadEveryPrompt(dir: string): string {
  try { return readFileSync(join(dir, EVERY_PROMPT_FILE), "utf8").trim().slice(0, MAX_EVERY_PROMPT); } catch { return ""; }
}

// Befehl des Hooks: nur cat, kein Skript aus dem App-Ordner (überlebt Updates, PR-Tests und Umzüge des Ordners)
export const everyPromptCommand = (dir: string) => "cat " + sq(join(dir, EVERY_PROMPT_FILE)) + " 2>/dev/null || true";
const ours = (h: any) => !!h && typeof h.command === "string" && h.command.includes(EVERY_PROMPT_FILE);

export function everyPromptHookOn(home: string, dir: string): boolean {
  const list = readObj(join(home, ".claude", "settings.json")).hooks?.UserPromptSubmit;
  const cmd = everyPromptCommand(dir);
  return Array.isArray(list) && list.some((m: any) => Array.isArray(m?.hooks) && m.hooks.some((h: any) => h?.command === cmd));
}

// Hook setzen oder herausnehmen. Fremde Hooks bleiben, eigene alte Fassungen (anderer Zustandsordner) fliegen raus.
export function setEveryPromptHook(home: string, dir: string, on: boolean): void {
  if (on === everyPromptHookOn(home, dir) && (on || !hasOurs(home))) return;
  editClaudeSettings(home, j => {
    const hooks = j.hooks && typeof j.hooks === "object" && !Array.isArray(j.hooks) ? j.hooks : {};
    let list: any[] = Array.isArray(hooks.UserPromptSubmit) ? hooks.UserPromptSubmit : [];
    list = list.map(m => (m && Array.isArray(m.hooks) ? { ...m, hooks: m.hooks.filter((h: any) => !ours(h)) } : m))
      .filter(m => !(m && Array.isArray(m.hooks) && !m.hooks.length));
    if (on) list.push({ hooks: [{ type: "command", command: everyPromptCommand(dir), timeout: 5 }] });
    if (list.length) hooks.UserPromptSubmit = list; else delete hooks.UserPromptSubmit;
    if (Object.keys(hooks).length) j.hooks = hooks; else delete j.hooks;
  });
}
function hasOurs(home: string): boolean {
  const list = readObj(join(home, ".claude", "settings.json")).hooks?.UserPromptSubmit;
  return Array.isArray(list) && list.some((m: any) => Array.isArray(m?.hooks) && m.hooks.some(ours));
}

export function saveEveryPrompt(home: string, dir: string, text: unknown): string {
  if (typeof text !== "string") throw new EveryPromptError(400, "Text fehlt");
  const t = text.replace(/\r\n/g, "\n").trim();
  if (t.length > MAX_EVERY_PROMPT) throw new EveryPromptError(400, "Text ist länger als 8000 Zeichen");
  // Erst die Einstellungen von Claude Code: ist settings.json kaputt, bleibt alles beim Alten
  try { setEveryPromptHook(home, dir, !!t); } catch (e: any) { throw new EveryPromptError(409, e?.message || "Hook ließ sich nicht setzen"); }
  if (t) writeAtomic(join(dir, EVERY_PROMPT_FILE), t + "\n", 0o600);
  else if (existsSync(join(dir, EVERY_PROMPT_FILE))) rmSync(join(dir, EVERY_PROMPT_FILE));
  return t;
}

// Beim Start: Hook passend zum gespeicherten Text (z. B. nachdem settings.json von Hand ersetzt wurde)
export function syncEveryPrompt(home: string, dir: string): void {
  try { setEveryPromptHook(home, dir, !!loadEveryPrompt(dir)); } catch (e) { console.error("Prompt bei jeder Nachricht:", e); }
}

export function everyPromptView(home: string, dir: string) {
  return { text: loadEveryPrompt(dir), hook: everyPromptHookOn(home, dir), max: MAX_EVERY_PROMPT };
}
