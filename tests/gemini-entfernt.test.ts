// Die Gemini CLI (kind "gemini") ist entfernt, Nachfolger ist Antigravity (agy). Gespeicherte Einstellungen aus der Zeit
// davor dürfen nichts brechen: "gemini" fällt beim Laden still heraus bzw. auf den Standard zurück.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { loadFeatures, saveFeatures, KINDS } from "../server/features.ts";
import { loadAi, saveAi, pickProvider, PROVIDERS, JOB_ENGINES } from "../server/ai.ts";
import { JobStore } from "../server/jobs.ts";
import { talkEngine, ttsView, saveTts } from "../server/integ.ts";
import { setupSteps } from "../server/setup.ts";
import { AGENT_KINDS } from "../server/actions.ts";
import { RESUME_KINDS } from "../server/sleep.ts";
import { catalogs } from "../server/models.ts";

const dir = mkdtempSync(join(tmpdir(), "herdr-ohne-gemini-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const sub = (n: string) => { const d = join(dir, n); mkdirSync(d, { recursive: true }); return d; };

test("Gemini ist keine Agent-Art, kein Anbieter und keine Engine mehr", () => {
  expect(KINDS).not.toContain("gemini");
  expect(PROVIDERS as string[]).not.toContain("gemini");
  expect(JOB_ENGINES).not.toContain("gemini");
  expect(AGENT_KINDS.has("gemini")).toBe(false);
  expect(RESUME_KINDS.has("gemini")).toBe(false);
  expect(catalogs({ kinds: ["claude", "gemini", "agy"], home: dir, stateDir: dir }).map(c => c.engine)).toEqual(["claude", "agy"]);
});

test("features.json mit \"gemini\" in kinds: still herausgefiltert, nur Gemini fällt auf Claude zurück", () => {
  const d = sub("features");
  const none = () => null;
  writeFileSync(join(d, "features.json"), JSON.stringify({ kinds: ["claude", "gemini", "agy"] }));
  expect(loadFeatures(d, d, none).kinds).toEqual(["claude", "agy"]);
  writeFileSync(join(d, "features.json"), JSON.stringify({ kinds: ["gemini"] }));
  expect(loadFeatures(d, d, none).kinds).toEqual(["claude"]);
  // Speichern mit "gemini" in der Liste: fällt ebenso heraus
  saveFeatures(d, { kinds: ["gemini", "codex"] });
  expect(JSON.parse(readFileSync(join(d, "features.json"), "utf8")).kinds).toEqual(["codex"]);
  expect(setupSteps({ kinds: ["claude", "gemini"] })).toEqual(["claude"]);
});

test("Hintergrund-KI \"gemini\" gespeichert: gilt als automatisch", () => {
  const d = sub("ai");
  writeFileSync(join(d, "ai.json"), JSON.stringify({ provider: "gemini", baseUrl: "", model: "" }));
  const s = loadAi(d);
  expect(s.provider).toBe("auto");
  expect(pickProvider(s, ["agy", "opencode"])).toBe("agy");
  expect(saveAi(d, { provider: "gemini" }).provider).toBe("auto");
});

test("Auftrag mit engine \"gemini\": bekommt den Standard-Agent, Modell und Effort aus dessen Vorgabe", () => {
  const d = sub("jobs");
  const job = { id: "j1", name: "Alt", cwd: d, prompt: "x", cron: "0 7 * * *", engine: "gemini", model: "gemini-3-flash-preview", effort: "", email: "", telegram: false, tgChat: "", enabled: true, created: 1 };
  const keep = { ...job, id: "j2", engine: "agy", model: "gemini-4-neon", effort: "high" };
  writeFileSync(join(d, "jobs.json"), JSON.stringify([job, keep]));
  const s = new JobStore(d, async () => ({ code: 0, out: "", err: "" }), async () => []);
  s.defaultEngine = () => "agy";
  s.check = (engine, model, effort) => (engine === "agy" ? { model, effort } : "Unbekannter Agent");
  s.migrate(() => "claude");
  expect(s.get("j1")).toMatchObject({ engine: "agy", model: "", effort: "" });
  expect(s.get("j2")).toMatchObject({ engine: "agy", model: "gemini-4-neon", effort: "high" });
  expect(JSON.parse(readFileSync(join(d, "jobs.json"), "utf8"))[0].engine).toBe("agy");
  // Ohne Katalog (Standard claude): Claude
  const d2 = sub("jobs2");
  writeFileSync(join(d2, "jobs.json"), JSON.stringify([{ ...job, cwd: d2 }]));
  const s2 = new JobStore(d2, async () => ({ code: 0, out: "", err: "" }), async () => []);
  s2.migrate(() => "claude");
  expect(s2.get("j1")).toMatchObject({ engine: "claude", model: "", effort: "" });
});

test("Gesprächs-KI \"gemini\" gespeichert: Vorgabe, Speichern anderer Werte wirft nicht", () => {
  const d = sub("tts");
  writeFileSync(join(d, "tts.json"), JSON.stringify({ talkEngine: "gemini", talkModels: { gemini: "gemini-2.5-flash", agy: "gemini-4-neon" } }));
  expect(talkEngine(d)).toBe("");
  expect(ttsView(d).talkModels).toEqual({ agy: "gemini-4-neon" });
  expect(() => saveTts(d, { voice: "marin" })).not.toThrow();
  expect(JSON.parse(readFileSync(join(d, "tts.json"), "utf8")).talkEngine).toBe("");
});
