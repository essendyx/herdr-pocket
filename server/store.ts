// Kleine JSON-Dateien im Zustandsordner, nur für den Benutzer lesbar.
import type { AgentRows } from "./agentrows.ts";
import { mkdirSync, readFileSync, writeFileSync, chmodSync, renameSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import type { EffortDefaults, ModelDefaults } from "./models.ts";

export const STATE_DIR = process.env.HERDR_APP_STATE || join(homedir(), ".config/herdr-app");

export function ensureDir(dir = STATE_DIR) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch {}
}

export function readJson<T>(name: string, fallback: T, dir = STATE_DIR): T {
  try { return JSON.parse(readFileSync(join(dir, name), "utf8")); } catch { return fallback; }
}

export function writeJson(name: string, value: unknown, dir = STATE_DIR) {
  ensureDir(dir);
  const f = join(dir, name);
  writeFileSync(f + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(f + ".tmp", f);
  try { chmodSync(f, 0o600); } catch {}
}

// sleepHours: untätige Agents nach so vielen Stunden schlafen legen (0 = aus), siehe sleep.ts
// lang: Sprache der Push-Nachrichten und Mails (die Oberfläche merkt sich die Sprache je Gerät)
// name: Name der App (oben links, Titel des Tabs, Push), für alle Geräte gleich
// notify.ask: Freigaben mit Agent-Titel und Frage, notify.buttons: dazu Antwort-Knöpfe (beide: fehlt = an). quietFrom/quietTo: Ruhezeit in vollen Stunden
// (fehlt = 22 bis 7), quietAll: in der Ruhezeit auch keine Freigaben
export type Settings = { notify: { blocked: boolean; done: boolean; working: boolean; detail?: boolean; ask?: boolean; buttons?: boolean }; quiet: boolean; quietFrom?: number; quietTo?: number; quietAll?: boolean; sleepHours: number; lang: "en" | "de"; name: string; autoTrust?: boolean; modelDefaults?: ModelDefaults; effortDefaults?: EffortDefaults; hangMin?: number; weekWarn?: number; costCap?: number; brief?: boolean; handover?: boolean; optFavs?: string[]; clock?: Clock; datefmt?: DateFmt; theme?: Theme; agentRows?: AgentRows; mount?: string };
// Anzeige für alle Geräte: clock (12h, 24h, leer = wie die Sprache), datefmt (leer = wie die Sprache), theme (Hell, Dunkel, auto).
// Fehlt clock, hat noch keine Version mit dieser Synchronisierung gespeichert: dann gibt der Server der Seite nichts vor,
// und das erste Gerät überträgt seine bisherigen Werte (start.js).
export type Clock = "" | "12" | "24";
export type DateFmt = "" | "dmy." | "dmy/" | "mdy/" | "ymd-";
export type Theme = "auto" | "light" | "dark";
const CLOCKS: Clock[] = ["", "12", "24"], DATEFMTS: DateFmt[] = ["", "dmy.", "dmy/", "mdy/", "ymd-"], THEMES: Theme[] = ["auto", "light", "dark"];
// Aus einer Anfrage: gültige Werte übernehmen, sonst bleibt der bisherige (auch "nicht gesetzt")
export function pickPrefs(b: any, prev: Pick<Settings, "clock" | "datefmt" | "theme">): Pick<Settings, "clock" | "datefmt" | "theme"> {
  const clock = CLOCKS.includes(b?.clock) ? b.clock : prev.clock;
  const datefmt = DATEFMTS.includes(b?.datefmt) ? b.datefmt : prev.datefmt;
  const theme = THEMES.includes(b?.theme) ? b.theme : prev.theme;
  return { ...(clock !== undefined ? { clock } : {}), ...(datefmt !== undefined ? { datefmt } : {}), ...(theme !== undefined ? { theme } : {}) };
}
// Vorgaben für die Seite (Attribute data-pref-* an <html>), erst wenn ein Gerät sie übertragen hat
export function pagePrefs(s: Settings): Record<string, string> | null {
  if (s.clock === undefined) return null;
  return { lang: s.lang === "de" ? "de" : "en", clock: s.clock, datefmt: s.datefmt || "", theme: s.theme || "auto" };
}
// costCap: Standard-Kostendeckel neuer Claude-Agents in Dollar zu API-Listenpreisen, 0 oder fehlend = keiner (waechter.ts)
// brief: Zusammenfassung oben in der Liste zeigen; fehlt das Feld, ist sie aus
// handover: Übergabe zwischen Agents über Recollect (uebergabe.ts); fehlt das Feld, ist sie an, wirkt aber nur mit eingerichtetem Recollect
// autoTrust: Frage "Diesem Ordner vertrauen?" von Claude Code selbst beantworten. Aus: die Frage schützt vor Hooks und
// MCP-Servern aus fremden Repos, deshalb erscheint sie standardmäßig als Karte in der App.
export const DEFAULT_SETTINGS: Settings = { notify: { blocked: true, done: true, working: false }, quiet: true, sleepHours: 12, lang: "en", name: "herdr" };
// mount: unter diesem Pfad liegt der Projektordner auf dem Rechner des Nutzers (Netzlaufwerk, z. B. H: oder /Volumes/src).
// Pfade darunter macht der Chat anklickbar. Ohne Schrägstrich am Ende, leer = keiner; Ungültiges lässt den bisherigen Wert.
export function cleanMount(v: unknown, prev = ""): string {
  if (typeof v !== "string") return prev;
  const m = v.trim().replace(/[\\/]+$/, "");
  return !m || (m.length <= 200 && /^(?:[A-Za-z]:(?:[\\/]|$)|\\\\[^\\/]|\/[^/])/.test(m) && !/[\x00-\x1f<>"|?*`]/.test(m)) ? m : prev;
}
// Name der App: ohne Steuerzeichen und spitze Klammern, höchstens 30 Zeichen, leer = herdr
export function cleanName(v: unknown, prev = "herdr"): string {
  if (typeof v !== "string") return prev;
  const n = v.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 30);
  return n || "herdr";
}
