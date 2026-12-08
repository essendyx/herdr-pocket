// Slash-Befehle für die Autovervollständigung: eingebaute, eigene (~/.claude), Projekt (.claude im Ordner) und aktive Plugins.
import { readFileSync, readdirSync, existsSync } from "fs";
import { join } from "path";

export type Cmd = { name: string; desc: string };

const BUILTIN: Cmd[] = [
  ["add-dir", "Weiteren Ordner freigeben"], ["agents", "Subagents verwalten"], ["clear", "Unterhaltung leeren, neu anfangen"],
  ["compact", "Unterhaltung zusammenfassen, Kontext frei machen"], ["config", "Einstellungen"], ["context", "Kontext-Belegung anzeigen"],
  ["cost", "Kosten dieser Sitzung"], ["doctor", "Installation prüfen"], ["effort", "Denkaufwand einstellen"], ["exit", "Claude beenden"],
  ["export", "Unterhaltung exportieren"], ["fast", "Schnellmodus umschalten"], ["help", "Hilfe"], ["hooks", "Hooks verwalten"],
  ["init", "CLAUDE.md für das Projekt anlegen"], ["login", "Anmelden"], ["logout", "Abmelden"], ["mcp", "MCP-Dienste verwalten und anmelden"],
  ["memory", "Gedächtnis-Dateien bearbeiten"], ["model", "Modell wählen"], ["permissions", "Berechtigungen"], ["plugin", "Plugins verwalten"],
  ["release-notes", "Neuerungen"], ["resume", "Frühere Unterhaltung fortsetzen"], ["review", "Code-Review"], ["rewind", "Zurückspulen"],
  ["status", "Status anzeigen"], ["statusline", "Statuszeile einrichten"], ["todos", "Aufgabenliste anzeigen"], ["usage", "Abo-Verbrauch anzeigen"],
].map(([name, desc]) => ({ name, desc }));

// Codex, Gemini, Antigravity und opencode: nur Befehle, die in den installierten Programmen nachgewiesen sind
const CODEX: Cmd[] = [
  ["compact", "Unterhaltung zusammenfassen, Kontext frei machen"], ["diff", "Änderungen anzeigen (git diff)"], ["exit", "Codex beenden"],
  ["export", "Unterhaltung exportieren"], ["goal", "Ziel für die Sitzung setzen"], ["init", "AGENTS.md für das Projekt anlegen"],
  ["mcp", "MCP-Dienste anzeigen"], ["model", "Modell und Denkaufwand wählen"], ["new", "Neue Unterhaltung"],
  ["permissions", "Freigaben einstellen"], ["resume", "Frühere Unterhaltung fortsetzen"], ["review", "Code-Review der Änderungen"],
  ["side", "Nebenfrage, ohne den Verlauf zu stören"], ["status", "Sitzung, Modell und Verbrauch anzeigen"],
].map(([name, desc]) => ({ name, desc }));
const GEMINI: Cmd[] = [
  ["about", "Version anzeigen"], ["auth", "Abmelden und Zugangsdaten löschen"], ["clear", "Bildschirm leeren"],
  ["compress", "Unterhaltung zusammenfassen, Kontext frei machen"], ["copy", "Letzte Antwort kopieren"], ["directory", "Weitere Ordner freigeben"],
  ["help", "Hilfe"], ["init", "GEMINI.md für das Projekt anlegen"], ["mcp", "MCP-Dienste anzeigen und verwalten"],
  ["memory", "Gedächtnis (GEMINI.md) anzeigen und ergänzen"], ["model", "Modell wählen"], ["quit", "Gemini beenden"],
  ["resume", "Frühere Unterhaltung fortsetzen"], ["rewind", "Zurückspulen"], ["settings", "Einstellungen"],
  ["stats", "Sitzung, Modell und Verbrauch anzeigen"], ["tools", "Werkzeuge anzeigen"],
].map(([name, desc]) => ({ name, desc }));
// Antigravity CLI 1.5.26: aus dem Befehlsmenü des Programms (eigene Skills und Plugins kommen dort zusätzlich dazu)
const AGY: Cmd[] = [
  ["add-dir", "Weiteren Ordner freigeben"], ["agents", "Eigene Agents anzeigen"], ["artifact", "Artefakte ansehen"],
  ["boost", "Mehrere Agents für eine schwierige Aufgabe"], ["browser", "Browser-Agent für Aufgaben im Web"],
  ["btw", "Nebenfrage, ohne die laufende Aufgabe zu stören"], ["clear", "Neue Unterhaltung"], ["codesearch", "Code im Projekt durchsuchen"],
  ["compact", "Unterhaltung zusammenfassen, Kontext frei machen"], ["config", "Einstellungen"], ["context", "Kontextverbrauch anzeigen"],
  ["copy", "Letzte Antwort kopieren"], ["diff", "Änderungen anzeigen"], ["effort", "Denkaufwand wählen"], ["exit", "Antigravity beenden"],
  ["fork", "Unterhaltung abzweigen"], ["goal", "Bis zum Ziel durcharbeiten"], ["grill-me", "Plan im Gespräch klären"], ["help", "Hilfe"],
  ["hooks", "Hooks verwalten"], ["learn", "Aus Erfolgen und Korrekturen Regeln ableiten"], ["mcp", "MCP-Dienste verwalten"],
  ["model", "Modell wählen"], ["permissions", "Freigaben einstellen"], ["plan", "Erst planen, dann ausführen"], ["plugin", "Plugins verwalten"],
  ["rename", "Unterhaltung umbenennen"], ["resume", "Frühere Unterhaltung fortsetzen"], ["rewind", "Zurückspulen"],
  ["schedule", "Wiederkehrend oder zeitversetzt ausführen"], ["skills", "Skills anzeigen"], ["tasks", "Hintergrundaufgaben anzeigen"],
  ["teamwork", "Team von Agents für große Projekte"], ["usage", "Kontingent anzeigen"],
].map(([name, desc]) => ({ name, desc }));
const OPENCODE: Cmd[] = [
  ["compact", "Unterhaltung zusammenfassen, Kontext frei machen"], ["editor", "Nachricht im Editor schreiben"], ["exit", "opencode beenden"],
  ["export", "Unterhaltung exportieren"], ["help", "Hilfe"], ["init", "AGENTS.md für das Projekt anlegen"], ["models", "Modell wählen"],
  ["new", "Neue Unterhaltung"], ["redo", "Rückgängig gemachte Änderung wiederherstellen"], ["sessions", "Frühere Unterhaltungen"],
  ["share", "Unterhaltung teilen"], ["themes", "Farbschema wählen"], ["undo", "Letzte Änderung zurücknehmen"], ["unshare", "Teilen beenden"],
].map(([name, desc]) => ({ name, desc }));

const read = (p: string): string => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
const dirs = (p: string): string[] => { try { return readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; } };
const files = (p: string): string[] => { try { return readdirSync(p).filter(f => f.endsWith(".md")); } catch { return []; } };

// description aus dem Frontmatter, Anführungszeichen weg, auf eine Zeile gekürzt
function describe(text: string): string {
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  const m = fm && fm[1].match(/^description:\s*(.*)$/m);
  const d = m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
  return d.length > 140 ? d.slice(0, 137) + "…" : d;
}

// Befehle (commands/*.md) und Skills (skills/*/SKILL.md) eines Ordners, optional mit Präfix "plugin:"
function scan(base: string, prefix: string): Cmd[] {
  const out: Cmd[] = [];
  for (const f of files(join(base, "commands"))) out.push({ name: prefix + f.replace(/\.md$/, ""), desc: describe(read(join(base, "commands", f))) });
  for (const d of dirs(join(base, "skills"))) {
    const t = read(join(base, "skills", d, "SKILL.md"));
    if (t) out.push({ name: prefix + d, desc: describe(t) });
  }
  return out;
}

export function listCommands(home: string, cwd: string, kind = "claude"): Cmd[] {
  if (kind === "codex") return CODEX;
  if (kind === "opencode") return OPENCODE;
  if (kind === "gemini") return GEMINI;
  if (kind === "agy") return AGY;
  const claude = join(home, ".claude");
  const all: Cmd[] = [...BUILTIN, ...scan(claude, ""), ...(cwd && existsSync(cwd) ? scan(join(cwd, ".claude"), "") : [])];
  let enabled: Record<string, boolean> = {};
  try { enabled = JSON.parse(read(join(claude, "settings.json")) || "{}").enabledPlugins || {}; } catch {}
  let installed: Record<string, { installPath?: string }[]> = {};
  try { installed = JSON.parse(read(join(claude, "plugins/installed_plugins.json")) || "{}").plugins || {}; } catch {}
  for (const [key, list] of Object.entries(installed)) {
    if (!enabled[key]) continue;
    const path = Array.isArray(list) && list[0] && list[0].installPath;
    if (path) all.push(...scan(path, key.split("@")[0] + ":"));
  }
  const seen = new Set<string>();
  return all.filter(c => !seen.has(c.name) && seen.add(c.name));
}
