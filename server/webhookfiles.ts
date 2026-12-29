// Dateien und Startargumente des Wächters für Agents aus Webhooks (webhookguard.ts), je Agent im Ordner webhook-guard:
//   <id>.json           Stufe, erlaubte Adressen und Werkzeuge, liest der Hook bei jedem Aufruf
//   <id>.settings.json  Einstellungen für "claude --settings" mit dem Hook
//   <id>.restarts       Neustarts, die der Hook erlaubt oder vorgelegt hat
import { mkdirSync, readFileSync, readdirSync, rmSync } from "fs";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";
import type { Run } from "./webhooks.ts";

// Profil für opencode: Dateien im Projekt lesen, alles andere fragt. Es steht in opencodes Konfiguration, weil opencode Rechte beim
// Start nur über den Namen eines Profils annimmt. Die Regeln eines Profils gelten nach den allgemeinen, sie gewinnen also.
export const OC_PROFILE = "alfred-webhook";
const OC_TEXT = `---
description: Agents aus Webhooks der herdr-App, fragt vor jedem Befehl. Wird von der App geschrieben.
mode: primary
permission:
  "*": ask
  read:
    "*": allow
    "*.env": ask
    "*.env.*": ask
    "*.pem": ask
    "*.key": ask
  glob: allow
  grep: allow
  list: allow
  todowrite: allow
  external_directory: ask
  edit: ask
  bash: ask
  task: deny
---
`;

export class GuardFiles {
  // launcher: fester Pfad des Hooks, damit er Updates der App übersteht; base: Einstellungen, die Claude sonst per --settings bekommt
  constructor(private dir: string, private launcher: () => string, private base: () => Record<string, unknown>, private ocDir = "") {}
  private file(id: string, ext: string) { if (!/^[a-f0-9]+$/.test(id)) throw new Error("Vorfall ungültig"); return join(this.dir, id + ext); }
  write(r: Run) {
    if (r.protection !== "hook") return;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const hook = { type: "command", command: this.launcher(), args: [this.dir, r.id], timeout: 15, onFailure: "block" };
    writeAtomic(this.file(r.id, ".json"), JSON.stringify({ level: r.level, hosts: r.hosts, tools: r.tools }), 0o600, true);
    writeAtomic(this.file(r.id, ".settings.json"), JSON.stringify({ ...this.base(), disableAllHooks: false, hooks: { PreToolUse: [{ hooks: [hook] }] } }, null, 1), 0o600, true);
  }
  restarts(r: Run): number[] {
    let t = ""; try { t = readFileSync(this.file(r.id, ".restarts"), "utf8"); } catch { return []; }
    return t.split("\n").filter(Boolean).map(l => { try { return Number(JSON.parse(l).at) || 0; } catch { return 0; } });
  }
  // Startargumente mit Wächter. Wirft, wenn er sich nicht einrichten lässt: dann startet der Agent nicht
  args(r: Run, kind: string, args: string[]): string[] {
    if (r.protection === "sandbox" && kind === "codex") return ["--sandbox", "read-only", "--ask-for-approval", "on-request", ...without(args, ["--sandbox", "-s", "--ask-for-approval", "-a"])];
    if (r.protection === "ask" && kind === "opencode") {
      if (!this.ocDir) throw new Error("Ordner von opencode unbekannt");
      mkdirSync(join(this.ocDir, "agent"), { recursive: true });
      writeAtomic(join(this.ocDir, "agent", OC_PROFILE + ".md"), OC_TEXT, 0o600, true);
      return ["--agent", OC_PROFILE, ...without(args, ["--agent"]).filter(x => x !== "--auto")];
    }
    if (r.protection !== "hook" || kind !== "claude") return args;
    this.write(r);
    const f = this.file(r.id, ".settings.json");
    // herdr tippt den Befehl in die Shell, der Pfad muss ohne Anführungszeichen auskommen
    if (!/^[\w./-]+$/.test(f)) throw new Error("Der Wächter geht nur, wenn der Pfad des Zustandsordners keine Sonderzeichen enthält");
    return ["--settings", f, ...without(args, ["--settings"])];
  }
  // Dateien vergessener Agents entfernen
  clean(keep: Set<string>) {
    let l: string[] = []; try { l = readdirSync(this.dir); } catch { return; }
    for (const n of l) if (!keep.has(n.split(".")[0])) rmSync(join(this.dir, n), { force: true });
  }
}
// Schalter samt Wert entfernen
const without = (args: string[], names: string[]) => args.filter((x, i) => !names.includes(x) && !names.includes(args[i - 1] || ""));
