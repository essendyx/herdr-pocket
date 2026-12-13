// Prompts fürs Optimieren: Standard, eigene Fassung, zurück auf Standard, Grenzen, Verwendung in optimizePrompt
import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { DEFAULT_OPT_PROMPTS, loadOptPrompts, saveOptPrompts, optPromptsView, OptPromptError } from "../server/optprompts.ts";
import { optimizePrompt } from "../server/jobs.ts";

const dir = () => mkdtempSync(join(tmpdir(), "herdr-opt-"));

test("ohne Datei gilt der Standard, der Standard ist der bisherige Optimierer-Text", () => {
  const d = dir();
  expect(loadOptPrompts(d)).toEqual(DEFAULT_OPT_PROMPTS);
  expect(DEFAULT_OPT_PROMPTS.agent).toContain("interaktiven KI-Coding-Agenten");
  expect(DEFAULT_OPT_PROMPTS.job).toContain("geplante Aufträge");
  expect(optPromptsView(d).isDefault).toEqual({ agent: true, job: true });
});

test("eigene Fassung je Art speichern, nur für den Benutzer lesbar; leer oder Standard heißt wieder Standard", () => {
  const d = dir();
  saveOptPrompts(d, { agent: "  Mach es kurz.  " });
  expect(loadOptPrompts(d)).toEqual({ agent: "Mach es kurz.", job: DEFAULT_OPT_PROMPTS.job });
  expect(statSync(join(d, "optimize-prompts.json")).mode & 0o777).toBe(0o600);
  // Andere Art ändern lässt die erste stehen
  saveOptPrompts(d, { job: "Auftrag knapp." });
  expect(loadOptPrompts(d)).toEqual({ agent: "Mach es kurz.", job: "Auftrag knapp." });
  expect(optPromptsView(d).isDefault).toEqual({ agent: false, job: false });
  saveOptPrompts(d, { agent: "" });
  saveOptPrompts(d, { job: DEFAULT_OPT_PROMPTS.job });
  expect(loadOptPrompts(d)).toEqual(DEFAULT_OPT_PROMPTS);
  // Standard steht nicht in der Datei: spätere Verbesserungen am Standard kommen an
  expect(JSON.parse(readFileSync(join(d, "optimize-prompts.json"), "utf8"))).toEqual({});
});

test("ungültige Eingaben: 400, nichts geändert", () => {
  const d = dir();
  saveOptPrompts(d, { agent: "eigen" });
  for (const b of [null, {}, { agent: 5 }, { job: "x".repeat(8001) }, { andere: "x" }]) {
    const e: any = (() => { try { saveOptPrompts(d, b); } catch (e) { return e; } })();
    expect(e).toBeInstanceOf(OptPromptError);
    expect(e.status).toBe(400);
  }
  expect(loadOptPrompts(d).agent).toBe("eigen");
});

test("kaputte Datei oder fremde Werte: Standard", () => {
  const d = dir();
  writeFileSync(join(d, "optimize-prompts.json"), "{kaputt");
  expect(loadOptPrompts(d)).toEqual(DEFAULT_OPT_PROMPTS);
  writeFileSync(join(d, "optimize-prompts.json"), JSON.stringify({ agent: 3, job: "   " }));
  expect(loadOptPrompts(d)).toEqual(DEFAULT_OPT_PROMPTS);
});

test("optimizePrompt nimmt den eigenen Prompt, ohne den Standard der Art", async () => {
  const seen: string[] = [];
  const ask = async (a: any) => { seen.push(a.system); return "ok"; };
  const fail = async () => { throw new Error("kein claude"); };
  await optimizePrompt(fail, { prompt: "mach mal" }, "opus", "agent", ask, "Eigener Agent-Prompt");
  await optimizePrompt(fail, { prompt: "mach mal" }, "opus", "job", ask, "  ");
  await optimizePrompt(fail, { prompt: "mach mal" }, "opus", "agent", ask);
  expect(seen).toEqual(["Eigener Agent-Prompt", DEFAULT_OPT_PROMPTS.job, DEFAULT_OPT_PROMPTS.agent]);
});
