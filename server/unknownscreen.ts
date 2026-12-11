// Unbekannte Codex-Ansichten: wartet Codex auf etwas, das kein Erkenner kennt (typisch nach einem Codex-Update),
// zeigt der Chat die Tasten-Karte. Zusätzlich hier einmal je Ansicht melden und den Bildschirm als Vorlage
// für einen Testfall ablegen, damit die Lücke auffällt, statt dass man nur im Terminal weiterkommt.
import { createHash } from "crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "fs";
import { join } from "path";
import type { Panel } from "./prompt.ts";

export type Unknown = { pane: string; project: string; version: string; file: string; text: string };
const STABLE_TICKS = 3, MAX_FILES = 50;

export class UnknownScreens {
  private last = new Map<string, { hash: string; n: number }>();
  constructor(private dir: string, private report: (u: Unknown) => void) {}

  // Je Sekunde je Codex-Agent ohne erkannten Dialog: panel = was das Auffangnetz zeigt (null = nichts Offenes)
  check(pane: string, project: string, version: string, panel: Panel | null, screen: string) {
    if (!panel) { this.last.delete(pane); return; }
    // Ziffern (Zeiten, Zähler) ändern nichts an der Ansicht
    const hash = createHash("sha256").update(panel.footer + "\n" + panel.text.replace(/\d+/g, "#")).digest("hex").slice(0, 12);
    const l = this.last.get(pane);
    const n = l && l.hash === hash ? l.n + 1 : 1;
    this.last.set(pane, { hash, n });
    // Erst melden, wenn die Ansicht ein paar Sekunden steht (keine Zwischenbilder beim Aufbau)
    if (n !== STABLE_TICKS) return;
    const file = join(this.dir, "codex-" + (version || "unbekannt").replace(/[^\w.-]/g, "_") + "-" + hash + ".txt");
    if (existsSync(file)) return;
    try {
      mkdirSync(this.dir, { recursive: true });
      if (readdirSync(this.dir).length >= MAX_FILES) return;
      writeFileSync(file, screen);
    } catch { return; }
    this.report({ pane, project, version, file, text: panel.text });
  }
  keepOnly(panes: string[]) { for (const p of [...this.last.keys()]) if (!panes.includes(p)) this.last.delete(p); }
}

// Installierte Version eines Agents ("0.174.0", "2.1.341"), je Agent eine Stunde zwischengespeichert
const VER_CMD: Record<string, string> = { claude: "claude", codex: "codex", opencode: "opencode" };
const vers = new Map<string, { at: number; v: string }>();
export async function agentVersion(kind: string, run: (cmd: string[]) => Promise<string> = defaultRun): Promise<string> {
  const cmd = VER_CMD[kind]; if (!cmd) return "";
  const c = vers.get(kind);
  if (c && Date.now() - c.at < 3600_000) return c.v;
  const out = await run([cmd, "--version"]).catch(() => "");
  const v = out.match(/(\d+\.\d+\.\d+\S*)/)?.[1] ?? "";
  vers.set(kind, { at: Date.now(), v });
  return v;
}
export const codexVersion = (run?: (cmd: string[]) => Promise<string>) => agentVersion("codex", run);
async function defaultRun(cmd: string[]): Promise<string> {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore" });
  const t = setTimeout(() => p.kill(), 10_000);
  try { return await new Response(p.stdout).text(); } finally { clearTimeout(t); }
}
