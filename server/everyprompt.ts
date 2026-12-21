// Prompt bei jeder Nachricht: ein Text aus den Einstellungen, den die Agents bei JEDER Nachricht als zusätzlichen
// Kontext bekommen, nicht nur einmal beim Start wie CLAUDE.md oder AGENTS.md. Der Text liegt in every-prompt.md im
// Zustandsordner und wird je Nachricht frisch gelesen: Änderungen gelten sofort für alle laufenden Agents.
// Ein Schalter (every-prompt.json, {"on": false}) nimmt die Einträge heraus, der Text bleibt dabei gespeichert.
// Weg je Agent (jeweils nur für die eingeschalteten):
// - Claude Code: UserPromptSubmit-Hook in ~/.claude/settings.json, gibt die Datei aus (live geprüft)
// - Codex: UserPromptSubmit-Hook in ~/.codex/hooks.json, gleiche Ausgabe (live geprüft). Codex führt neue Hooks erst
//   aus, wenn man ihnen beim nächsten Start einmal vertraut („Trust all and continue“).
// - Antigravity: Gruppe in ~/.gemini/config/hooks.json, Ereignis UserPromptSubmit, Ausgabe als JSON mit
//   additionalContext (every-prompt.hook.json, nicht live geprüft)
// - opencode: Plugin in ~/.config/opencode/plugins, hängt den Text an den Systemprompt jeder Anfrage (live geprüft)
// Angefasst wird nur, was zu diesem Zustandsordner gehört: eine zweite Instanz (Test, PR-Test) stört den Dienst nicht.
import { readFileSync, existsSync, rmSync, mkdirSync } from "fs";
import { join, dirname } from "path";
import { createHash } from "crypto";
import { writeAtomic } from "./atomic.ts";
import { editClaudeSettings } from "./features.ts";

export const EVERY_PROMPT_FILE = "every-prompt.md";
export const EVERY_PROMPT_JSON = "every-prompt.hook.json";
export const EVERY_PROMPT_STATE = "every-prompt.json";
export const MAX_EVERY_PROMPT = 8000;
export const EVERY_KINDS = ["claude", "codex", "agy", "opencode"];
export class EveryPromptError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const readObj = (p: string): Record<string, any> => { try { const j = JSON.parse(readFileSync(p, "utf8")); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const sq = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
const tag = (dir: string) => createHash("sha256").update(dir).digest("hex").slice(0, 8);

export function loadEveryPrompt(dir: string): string {
  try { return readFileSync(join(dir, EVERY_PROMPT_FILE), "utf8").trim().slice(0, MAX_EVERY_PROMPT); } catch { return ""; }
}

// Schalter: an, solange nicht ausdrücklich {"on": false} gespeichert ist (ältere Stände kennen nur den Text)
export function everyPromptOn(dir: string): boolean {
  return readObj(join(dir, EVERY_PROMPT_STATE)).on !== false;
}

// Hook-Befehle: nur cat, kein Skript aus dem App-Ordner (überlebt Updates, PR-Tests und Umzüge des Ordners)
export const everyPromptCommand = (dir: string) => "cat " + sq(join(dir, EVERY_PROMPT_FILE)) + " 2>/dev/null || true";
export const everyPromptJsonCommand = (dir: string) => "cat " + sq(join(dir, EVERY_PROMPT_JSON)) + " 2>/dev/null || true";

// ---------- Dateien der Agents ----------
export const EVERY_PATHS = {
  claude: (h: string) => join(h, ".claude", "settings.json"),
  codex: (h: string) => join(process.env.CODEX_HOME || join(h, ".codex"), "hooks.json"),
  agy: (h: string) => join(h, ".gemini", "config", "hooks.json"),
  opencode: (h: string, dir: string) => join(h, ".config", "opencode", "plugins", "herdr-pocket-every-prompt-" + tag(dir) + ".js"),
};
const agyGroup = (dir: string) => "herdr-pocket-every-prompt-" + tag(dir);

// JSON-Datei mit der Liste hooks.UserPromptSubmit (Claude Code, Codex): unser Eintrag rein oder raus, Rest bleibt
function hasCmd(j: Record<string, any>, cmd: string): boolean {
  const list = j.hooks?.UserPromptSubmit;
  return Array.isArray(list) && list.some((m: any) => Array.isArray(m?.hooks) && m.hooks.some((h: any) => h?.command === cmd));
}
function patchHooks(j: Record<string, any>, cmd: string, on: boolean): void {
  const hooks = j.hooks && typeof j.hooks === "object" && !Array.isArray(j.hooks) ? j.hooks : {};
  let list: any[] = Array.isArray(hooks.UserPromptSubmit) ? hooks.UserPromptSubmit : [];
  list = list.map(m => (m && Array.isArray(m.hooks) ? { ...m, hooks: m.hooks.filter((h: any) => h?.command !== cmd) } : m))
    .filter(m => !(m && Array.isArray(m.hooks) && !m.hooks.length));
  if (on) list.push({ hooks: [{ type: "command", command: cmd, timeout: 5 }] });
  if (list.length) hooks.UserPromptSubmit = list; else delete hooks.UserPromptSubmit;
  if (Object.keys(hooks).length) j.hooks = hooks; else delete j.hooks;
}
// Wie editClaudeSettings für eine beliebige JSON-Datei: kaputtes JSON nie überschreiben, vorher sichern
function editJson(p: string, fn: (j: Record<string, any>) => void): void {
  let j: Record<string, any> = {};
  if (existsSync(p)) {
    try { j = JSON.parse(readFileSync(p, "utf8")); } catch { throw new Error(p + " ist kein gültiges JSON, bitte erst reparieren"); }
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error(p + " hat ein unerwartetes Format");
  }
  const before = JSON.stringify(j);
  fn(j);
  if (JSON.stringify(j) === before) return;
  mkdirSync(dirname(p), { recursive: true });
  if (existsSync(p)) writeAtomic(p + ".bak-herdr-pocket", readFileSync(p, "utf8"));
  writeAtomic(p, JSON.stringify(j, null, 2) + "\n");
}

const opencodePlugin = (dir: string) => `// Angelegt von herdr-pocket (Einstellungen, Bei jeder Nachricht mitschicken). Nicht von Hand ändern:
// die App schreibt und löscht diese Datei. Hängt den Text an den Systemprompt jeder Anfrage an.
import { readFileSync } from "node:fs";
const FILE = ${JSON.stringify(join(dir, EVERY_PROMPT_FILE))};
export const HerdrPocketEveryPrompt = async () => ({
  "experimental.chat.system.transform": async (_input, output) => {
    let t = "";
    try { t = readFileSync(FILE, "utf8").trim(); } catch {}
    if (t && Array.isArray(output?.system)) output.system.push(t);
  },
});
`;

// Stand je Agent: ist unser Eintrag drin?
export function everyPromptState(home: string, dir: string): Record<string, boolean> {
  const agy = readObj(EVERY_PATHS.agy(home))[agyGroup(dir)];
  return {
    claude: hasCmd(readObj(EVERY_PATHS.claude(home)), everyPromptCommand(dir)),
    codex: hasCmd(readObj(EVERY_PATHS.codex(home)), everyPromptCommand(dir)),
    agy: Array.isArray(agy?.UserPromptSubmit) && agy.UserPromptSubmit.some((h: any) => h?.command === everyPromptJsonCommand(dir)),
    opencode: existsSync(EVERY_PATHS.opencode(home, dir)),
  };
}

// Eintrag je Agent setzen oder herausnehmen
export function setEveryPromptFor(home: string, dir: string, kind: string, on: boolean): void {
  if (everyPromptState(home, dir)[kind] === on) return;
  if (kind === "claude") editClaudeSettings(home, j => patchHooks(j, everyPromptCommand(dir), on));
  else if (kind === "codex") editJson(EVERY_PATHS.codex(home), j => patchHooks(j, everyPromptCommand(dir), on));
  else if (kind === "agy") editJson(EVERY_PATHS.agy(home), j => {
    if (on) j[agyGroup(dir)] = { UserPromptSubmit: [{ type: "command", command: everyPromptJsonCommand(dir), timeout: 5 }] };
    else delete j[agyGroup(dir)];
  });
  else if (kind === "opencode") {
    const p = EVERY_PATHS.opencode(home, dir);
    if (on) { mkdirSync(dirname(p), { recursive: true }); writeAtomic(p, opencodePlugin(dir)); }
    else if (existsSync(p)) rmSync(p);
  }
}

// Alle Agents abgleichen: eingeschaltete bekommen den Eintrag, wenn Text da ist, alle anderen verlieren ihn.
// Fehler je Agent sammeln statt abbrechen (z. B. kaputte Datei bei einem Agent).
export function applyEveryPrompt(home: string, dir: string, kinds: string[], hasText: boolean): string[] {
  const errs: string[] = [];
  for (const k of EVERY_KINDS) {
    try { setEveryPromptFor(home, dir, k, hasText && kinds.includes(k)); } catch (e: any) { errs.push(k + ": " + (e?.message || e)); }
  }
  return errs;
}

function writeText(dir: string, t: string): void {
  if (t) {
    writeAtomic(join(dir, EVERY_PROMPT_FILE), t + "\n", 0o600);
    writeAtomic(join(dir, EVERY_PROMPT_JSON), JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: t } }) + "\n", 0o600);
  } else for (const f of [EVERY_PROMPT_FILE, EVERY_PROMPT_JSON]) if (existsSync(join(dir, f))) rmSync(join(dir, f));
}

// Body: { text?: string, on?: boolean }. Text und Schalter getrennt: Ausschalten behält den Text.
export function saveEveryPrompt(home: string, dir: string, kinds: string[], body: unknown): { text: string; on: boolean; errors: string[] } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (!("text" in b) && !("on" in b)) throw new EveryPromptError(400, "Text fehlt");
  if ("on" in b && typeof b.on !== "boolean") throw new EveryPromptError(400, "Schalter muss an oder aus sein");
  let t = loadEveryPrompt(dir);
  if ("text" in b) {
    if (typeof b.text !== "string") throw new EveryPromptError(400, "Text fehlt");
    t = b.text.replace(/\r\n/g, "\n").trim();
    if (t.length > MAX_EVERY_PROMPT) throw new EveryPromptError(400, "Text ist länger als 8000 Zeichen");
    writeText(dir, t);
  }
  if (typeof b.on === "boolean") writeAtomic(join(dir, EVERY_PROMPT_STATE), JSON.stringify({ on: b.on }) + "\n", 0o600);
  const on = everyPromptOn(dir);
  return { text: t, on, errors: applyEveryPrompt(home, dir, kinds, !!t && on) };
}

// Beim Start und wenn Agents an- oder abgeschaltet werden: Einträge passend zu Text und Schalter.
// Ohne Text wird nichts angefasst (eine zweite Instanz mit leerem Ordner ändert so nichts; die Einträge
// hängen ohnehin am Zustandsordner, fremde bleiben also auch beim Ausschalten unberührt).
export function syncEveryPrompt(home: string, dir: string, kinds: string[]): void {
  const t = loadEveryPrompt(dir);
  if (!t) return;
  try { if (!existsSync(join(dir, EVERY_PROMPT_JSON))) writeText(dir, t); } catch (e) { console.error("Prompt bei jeder Nachricht:", e); }
  for (const e of applyEveryPrompt(home, dir, kinds, everyPromptOn(dir))) console.error("Prompt bei jeder Nachricht:", e);
}

export function everyPromptView(home: string, dir: string, kinds: string[], errors: string[] = []) {
  const st = everyPromptState(home, dir);
  return { text: loadEveryPrompt(dir), on: everyPromptOn(dir), agents: Object.fromEntries(kinds.filter(k => EVERY_KINDS.includes(k)).map(k => [k, st[k]])), errors, max: MAX_EVERY_PROMPT };
}
