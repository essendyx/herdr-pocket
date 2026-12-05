import { test, expect } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { dropRollbackBackup, makeRollbackBackup, restoreRollbackBackup, rollbackInfo } from "../server/rollback.ts";

function stateDir() {
  const d = mkdtempSync(join(tmpdir(), "rb-"));
  writeFileSync(join(d, "jobs.json"), "alt");
  writeFileSync(join(d, "settings.json"), "alt");
  mkdirSync(join(d, "job-runs")); writeFileSync(join(d, "job-runs/1.json"), "lauf");
  mkdirSync(join(d, "uploads")); writeFileSync(join(d, "uploads/bild.png"), "gross");
  mkdirSync(join(d, "ctl")); writeFileSync(join(d, "ctl/alive"), "");
  return d;
}

test("Sicherung: ohne Anhänge und Steuerdienst, mit Angaben, ersetzt eine ältere", () => {
  const d = stateDir();
  expect(rollbackInfo(d)).toBeNull();
  makeRollbackBackup(d, { at: 1, from: "v1.2.0", to: "v1.0.0", format: 0 });
  expect(rollbackInfo(d)).toEqual({ at: 1, from: "v1.2.0", to: "v1.0.0", format: 0 });
  expect(readFileSync(join(d, "rollback-backup/jobs.json"), "utf8")).toBe("alt");
  expect(existsSync(join(d, "rollback-backup/job-runs/1.json"))).toBe(true);
  expect(existsSync(join(d, "rollback-backup/uploads"))).toBe(false);
  expect(existsSync(join(d, "rollback-backup/ctl"))).toBe(false);
  // Zweiter Rücksprung: ersetzt, sichert die alte Sicherung nicht mit
  makeRollbackBackup(d, { at: 2, from: "v1.0.0", to: "v0.9.0", format: 0 });
  expect(rollbackInfo(d)!.at).toBe(2);
  expect(existsSync(join(d, "rollback-backup/rollback-backup"))).toBe(false);
  dropRollbackBackup(d);
  expect(rollbackInfo(d)).toBeNull();
});

test("Zurückspielen: Stand der Sicherung, neue Dateien weg, Anhänge und Sicherung bleiben", () => {
  const d = stateDir();
  makeRollbackBackup(d, { at: 1, from: "v1.2.0", to: "v1.0.0", format: 1 });
  // Die ältere Version hat geschrieben
  writeFileSync(join(d, "jobs.json"), "kaputt");
  writeFileSync(join(d, "neu.json"), "von alt");
  writeFileSync(join(d, "uploads/zweites.png"), "x");
  expect(() => restoreRollbackBackup(d, 0)).toThrow("neueren Format");
  expect(readFileSync(join(d, "jobs.json"), "utf8")).toBe("kaputt");
  expect(restoreRollbackBackup(d, 1).from).toBe("v1.2.0");
  expect(readFileSync(join(d, "jobs.json"), "utf8")).toBe("alt");
  expect(existsSync(join(d, "neu.json"))).toBe(false);
  expect(existsSync(join(d, ".meta.json"))).toBe(false);
  expect(existsSync(join(d, "uploads/zweites.png"))).toBe(true);
  expect(existsSync(join(d, "ctl/alive"))).toBe(true);
  expect(rollbackInfo(d)).not.toBeNull();
  dropRollbackBackup(d);
  expect(() => restoreRollbackBackup(d, 1)).toThrow("Keine Sicherung");
});
