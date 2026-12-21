import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { saveEveryPrompt, loadEveryPrompt, everyPromptView, everyPromptCommand, syncEveryPrompt, EVERY_PROMPT_FILE } from "../server/everyprompt.ts";

const dirs = () => { const s = mkdtempSync(join(tmpdir(), "every-s-")), h = mkdtempSync(join(tmpdir(), "every-h-")); return { s, h }; };
const settings = (h: string) => JSON.parse(readFileSync(join(h, ".claude", "settings.json"), "utf8"));

test("Speichern legt Datei (600) und UserPromptSubmit-Hook an, fremde Hooks und Einstellungen bleiben", () => {
  const { s, h } = dirs();
  mkdirSync(join(h, ".claude"));
  const fremd = { matcher: "", hooks: [{ type: "command", command: "echo fremd" }] };
  writeFileSync(join(h, ".claude", "settings.json"), JSON.stringify({ model: "opus", hooks: { UserPromptSubmit: [fremd], Stop: [fremd] } }));
  expect(saveEveryPrompt(h, s, "  Immer mit Knöpfen enden.\r\n ")).toBe("Immer mit Knöpfen enden.");
  expect(readFileSync(join(s, EVERY_PROMPT_FILE), "utf8")).toBe("Immer mit Knöpfen enden.\n");
  expect(statSync(join(s, EVERY_PROMPT_FILE)).mode & 0o777).toBe(0o600);
  const j = settings(h);
  expect(j.model).toBe("opus");
  expect(j.hooks.Stop).toEqual([fremd]);
  expect(j.hooks.UserPromptSubmit).toEqual([fremd, { hooks: [{ type: "command", command: everyPromptCommand(s), timeout: 5 }] }]);
  expect(everyPromptView(h, s)).toEqual({ text: "Immer mit Knöpfen enden.", hook: true, max: 8000 });
  // Zweites Speichern: kein doppelter Hook
  saveEveryPrompt(h, s, "Neu");
  expect(settings(h).hooks.UserPromptSubmit.length).toBe(2);
  expect(loadEveryPrompt(s)).toBe("Neu");
});

test("Leer nimmt Hook und Datei heraus, ohne leere Reste in settings.json", () => {
  const { s, h } = dirs();
  saveEveryPrompt(h, s, "x");
  expect(everyPromptView(h, s).hook).toBe(true);
  saveEveryPrompt(h, s, "   ");
  expect(existsSync(join(s, EVERY_PROMPT_FILE))).toBe(false);
  expect(settings(h).hooks).toBeUndefined();
  expect(everyPromptView(h, s)).toEqual({ text: "", hook: false, max: 8000 });
});

test("Der Hook gibt den Text aus und schweigt ohne Datei", async () => {
  const { s, h } = dirs();
  saveEveryPrompt(h, s, "Hallo 'Welt'");
  const run = async () => { const p = Bun.spawn(["sh", "-c", everyPromptCommand(s)], { stdout: "pipe" }); const out = await new Response(p.stdout).text(); return { out, code: await p.exited }; };
  expect(await run()).toEqual({ out: "Hallo 'Welt'\n", code: 0 });
  saveEveryPrompt(h, s, "");
  expect(await run()).toEqual({ out: "", code: 0 });
});

test("Fehler: kein Text, zu lang, kaputte settings.json bleibt unangetastet", () => {
  const { s, h } = dirs();
  expect(() => saveEveryPrompt(h, s, 5)).toThrow("Text fehlt");
  expect(() => saveEveryPrompt(h, s, "x".repeat(8001))).toThrow("länger als 8000");
  mkdirSync(join(h, ".claude"));
  writeFileSync(join(h, ".claude", "settings.json"), "{kaputt");
  expect(() => saveEveryPrompt(h, s, "x")).toThrow("kein gültiges JSON");
  expect(readFileSync(join(h, ".claude", "settings.json"), "utf8")).toBe("{kaputt");
  expect(existsSync(join(s, EVERY_PROMPT_FILE))).toBe(false);
});

test("Start: fehlender Hook wird nachgetragen; eine zweite Instanz ohne Text lässt den Hook des Dienstes stehen", () => {
  const { s, h } = dirs();
  const andere = mkdtempSync(join(tmpdir(), "every-s2-"));
  writeFileSync(join(s, EVERY_PROMPT_FILE), "Text\n");
  syncEveryPrompt(h, s);
  const soll = [{ hooks: [{ type: "command", command: everyPromptCommand(s), timeout: 5 }] }];
  expect(settings(h).hooks.UserPromptSubmit).toEqual(soll);
  // Test- oder PR-Instanz mit eigenem, leerem Zustandsordner: Start und sogar Ausschalten ändern nichts am Dienst
  syncEveryPrompt(h, andere);
  saveEveryPrompt(h, andere, "");
  expect(settings(h).hooks.UserPromptSubmit).toEqual(soll);
  // Speichert sie selbst einen Text, kommt ihr Hook dazu, der des Dienstes bleibt
  saveEveryPrompt(h, andere, "B");
  expect(settings(h).hooks.UserPromptSubmit.length).toBe(2);
  saveEveryPrompt(h, andere, "");
  expect(settings(h).hooks.UserPromptSubmit).toEqual(soll);
});
