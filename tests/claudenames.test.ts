import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, utimesSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { claudeModelName, scanClaudeIds, resolveClaudeIds, installedClaudeIds } from "../server/claudenames.ts";
import { claudeCatalog } from "../server/models.ts";

test("Name aus der Modell-ID", () => {
  expect(claudeModelName("claude-opus-5-6")).toBe("Opus 5.6");
  expect(claudeModelName("claude-opus-5-6[1m]")).toBe("Opus 5.6");
  expect(claudeModelName("claude-opus-5")).toBe("Opus 5");
  expect(claudeModelName("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
  expect(claudeModelName("claude-opus-4-20250514")).toBe("Opus 4");
  expect(claudeModelName("claude-3-5-sonnet-20241022")).toBe("Sonnet 3.5");
  expect(claudeModelName("gpt-6-luna")).toBe("gpt-6-luna");
});

test("Programmdatei: je Familie die neueste ID, Datumsanhänge zählen nicht als Version", async () => {
  const d = mkdtempSync(join(tmpdir(), "cn-"));
  const f = join(d, "claude");
  writeFileSync(f, "\0claude-opus-5-5\0claude-opus-5-6\0claude-opus-4-20250514\0claude-sonnet-5-6x claude-haiku-5-5 claude-fable-5-2 claude-mythos-5-9\0");
  expect(await scanClaudeIds(f)).toEqual({ opus: "claude-opus-5-6", sonnet: "claude-sonnet-5-6", haiku: "claude-haiku-5-5", fable: "claude-fable-5-2" });
  expect(await scanClaudeIds(join(d, "fehlt"))).toEqual({});
});

test("Reihenfolge: eingestellt vor installiert vor laufenden Sitzungen", () => {
  const ids = resolveClaudeIds({ opus: "claude-opus-5" }, { opus: "claude-opus-5-6", sonnet: "claude-sonnet-5-6" }, ["claude-sonnet-5-5", "claude-haiku-5-5[1m]", "opus", null]);
  expect(ids).toEqual({ opus: "claude-opus-5", sonnet: "claude-sonnet-5-6", haiku: "claude-haiku-5-5" });
});

test("Katalog zeigt die echten Namen, ohne bekannte Version nur die Familie", () => {
  const names = (ids: Record<string, string>) => claudeCatalog(ids).models.map(m => [m.id, m.name]);
  expect(names({ opus: "claude-opus-5-6", sonnet: "claude-sonnet-5-6" })).toEqual([["opus", "Opus 5.6"], ["sonnet", "Sonnet 5.6"], ["haiku", "Haiku"], ["fable", "Fable"]]);
  expect(names({}).map(x => x[1])).toEqual(["Opus", "Sonnet", "Haiku", "Fable"]);
});

test("Installiertes Claude Code wird nur nach einem Update neu gelesen", async () => {
  const d = mkdtempSync(join(tmpdir(), "cn-"));
  const f = join(d, "claude");
  writeFileSync(f, "claude-opus-5-5");
  let runs = 0;
  const { runCmd } = await import("../server/proc.ts");
  const run = (c: string[], o: any) => { runs++; return runCmd(c, o); };
  const inst = installedClaudeIds(() => f, run);
  expect(await inst.refresh()).toBe(true);
  expect(inst.get()).toEqual({ opus: "claude-opus-5-5" });
  expect(await inst.refresh()).toBe(false);
  expect(runs).toBe(1);
  writeFileSync(f, "claude-opus-5-5 claude-opus-5-6");
  utimesSync(f, new Date(), new Date(Date.now() + 5000));
  expect(await inst.refresh()).toBe(true);
  expect(inst.get()).toEqual({ opus: "claude-opus-5-6" });
  expect(runs).toBe(2);
  const gone = installedClaudeIds(() => null, run);
  expect(await gone.refresh()).toBe(false);
  expect(gone.get()).toEqual({});
});
