// Sicherung vor dem Rücksprung auf eine ältere Version: der Zustandsordner (ohne Anhänge) wird vorher kopiert. Liest
// die ältere Version die Daten falsch oder richtet sie Schaden an, spielt man die Sicherung nach der Rückkehr auf die
// neuere Version zurück. Die Sicherung liegt im Zustandsordner selbst (im Container ist er ein eingehängtes Volume,
// daneben ist kein Platz), es gibt immer nur eine: ein weiterer Rücksprung ersetzt sie.
import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { UpdateError } from "./update.ts";

export const ROLLBACK_DIR = "rollback-backup";
const META = ".meta.json";
// Nicht sichern und beim Zurückspielen nicht anfassen: Anhänge (groß, ändern ihr Format nicht), die Sicherung selbst,
// der Steuerdienst im Container, Marker des PR-Tests
const KEEP = new Set(["uploads", ROLLBACK_DIR, ROLLBACK_DIR + ".tmp", "ctl", "pr-test.json", "pr-rollback.json"]);
const plain = (p: string) => { try { const st = lstatSync(p); return st.isFile() || st.isDirectory() || st.isSymbolicLink(); } catch { return false; } };

export type RollbackMeta = { at: number; from: string; to: string; format: number };

export function makeRollbackBackup(stateDir: string, meta: RollbackMeta): void {
  const dst = join(stateDir, ROLLBACK_DIR), tmp = dst + ".tmp";
  rmSync(tmp, { recursive: true, force: true });
  // Eintrag für Eintrag: die Sicherung liegt im Ordner selbst, cpSync lehnt eine Kopie in sich selbst ab
  mkdirSync(tmp, { mode: 0o700 });
  for (const n of readdirSync(stateDir)) {
    if (KEEP.has(n) || n.endsWith(".restore-tmp") || !plain(join(stateDir, n))) continue;
    cpSync(join(stateDir, n), join(tmp, n), { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, filter: plain });
  }
  writeFileSync(join(tmp, META), JSON.stringify(meta) + "\n", { mode: 0o600 });
  rmSync(dst, { recursive: true, force: true });
  renameSync(tmp, dst);
}

export function rollbackInfo(stateDir: string): RollbackMeta | null {
  try {
    const m = JSON.parse(readFileSync(join(stateDir, ROLLBACK_DIR, META), "utf8"));
    return typeof m.at === "number" && typeof m.from === "string" && typeof m.to === "string" && Number.isInteger(m.format) ? m : null;
  } catch { return null; }
}

export function dropRollbackBackup(stateDir: string): void {
  rmSync(join(stateDir, ROLLBACK_DIR), { recursive: true, force: true });
}

// Zurückspielen, synchron (nichts anderes schreibt dazwischen): Einträge der Sicherung ersetzen die laufenden, was es
// in der Sicherung nicht gab, fliegt raus. Die Sicherung bleibt danach liegen, bis man sie löscht.
export function restoreRollbackBackup(stateDir: string, ownFormat: number): RollbackMeta {
  const meta = rollbackInfo(stateDir);
  if (!meta) throw new UpdateError(404, "Keine Sicherung vorhanden");
  if (meta.format > ownFormat) throw new UpdateError(409, "Diese Sicherung ist in einem neueren Format, erst die Version installieren, von der sie stammt");
  const src = join(stateDir, ROLLBACK_DIR);
  const saved = new Set(readdirSync(src).filter(n => n !== META));
  for (const n of readdirSync(stateDir)) if (!KEEP.has(n) && !saved.has(n) && plain(join(stateDir, n))) rmSync(join(stateDir, n), { recursive: true, force: true });
  for (const n of saved) {
    const tmp = join(stateDir, n + ".restore-tmp");
    rmSync(tmp, { recursive: true, force: true });
    cpSync(join(src, n), tmp, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    rmSync(join(stateDir, n), { recursive: true, force: true });
    renameSync(tmp, join(stateDir, n));
  }
  return meta;
}

