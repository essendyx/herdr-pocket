// Prompts fürs Optimieren: Standard, eigene Fassung, zurück auf Standard, Grenzen, Verwendung in optimizePrompt
import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { DEFAULT_OPT_PROMPTS, loadOptPrompts, saveOptPrompts, optPromptsView, OptPromptError, OPT_FRAME, fillOptVars, usesOptVars } from "../server/optprompts.ts";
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
  const seen: string[] = [], users: string[] = [];
  const ask = async (a: any) => { seen.push(a.system); users.push(a.user); return "ok"; };
  const fail = async () => { throw new Error("kein claude"); };
  await optimizePrompt(fail, { prompt: "mach mal" }, "opus", "agent", ask, "Eigener Agent-Prompt");
  await optimizePrompt(fail, { prompt: "mach mal" }, "opus", "job", ask, "  ");
  await optimizePrompt(fail, { prompt: "mach mal" }, "opus", "agent", ask);
  // Eigener Prompt ohne Variablen bleibt Systemprompt; der Standard hat Variablen und geht als Nachricht
  expect(seen).toEqual(["Eigener Agent-Prompt", OPT_FRAME, OPT_FRAME]);
  expect(users[1].startsWith(DEFAULT_OPT_PROMPTS.job.split("{{")[0])).toBe(true);
  expect(users[2].startsWith(DEFAULT_OPT_PROMPTS.agent.split("{{")[0])).toBe(true);
});

test("Variablen: werden ersetzt, eingesetzte Werte nicht erneut, fehlender Text kommt hinten dran, ohne {{verlauf}} kein Verlauf", async () => {
  expect(fillOptVars("A {{ nachricht }} B {{Ordner}} {{unbekannt}}", { nachricht: "{{ordner}}", ordner: "/x" })).toBe("A {{ordner}} B /x {{unbekannt}}");
  expect(usesOptVars("agent", "nur Text")).toBe(false);
  expect(usesOptVars("agent", "mit {{verlauf}}")).toBe(true);
  expect(usesOptVars("agent", "nur {{aufgabe}}")).toBe(false);
  const users: string[] = [];
  const ask = async (a: any) => { users.push(a.user); return "ok"; };
  const fail = async () => { throw new Error("kein claude"); };
  const feed: any[] = [{ t: "user", v: "Bau den Login" }, { t: "text", v: "Login steht" }];
  await optimizePrompt(fail, { prompt: "mach hübsch {{verlauf}}", cwd: "/p", feed }, "opus", "agent", ask, "Kontext:\n{{verlauf}}\nOrdner {{ordner}}");
  expect(users[0]).toContain("<agent_verlauf>\nNUTZER: Bau den Login");
  expect(users[0]).toContain("Ordner /p");
  expect(users[0].endsWith("Nachricht, die du überarbeiten sollst:\n<<<\nmach hübsch {{verlauf}}\n>>>")).toBe(true);
  await optimizePrompt(fail, { prompt: "kurz", cwd: "/p", feed }, "opus", "agent", ask, "Nur das: {{nachricht}} in {{ordner}}");
  expect(users[1]).toBe("Nur das: <<<\nkurz\n>>> in /p");
});
