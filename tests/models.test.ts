import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { catalogs, catalogOf, pick, engineArgs, opencodeCatalog, codexCatalog, openaiCatalog, claudeCatalog, claudeStartEffort, defaultForArea, withGlobalModel, BUILTIN_DEFAULTS, cleanOptFavs, withEfforts, cleanEfforts, startPick } from "../server/models.ts";

function home() {
  const h = mkdtempSync(join(tmpdir(), "models-"));
  mkdirSync(join(h, ".config/opencode"), { recursive: true });
  writeFileSync(join(h, ".config/opencode/opencode.json"), JSON.stringify({ model: "litellm/local-qwen", provider: { litellm: { name: "LiteLLM", models: { "local-qwen": { name: "Qwen lokal" }, "big": {} } } } }));
  const cx = join(h, ".codex"); mkdirSync(cx);
  writeFileSync(join(cx, "models_cache.json"), JSON.stringify({ models: [
    { slug: "gpt-6-luna", display_name: "Luna", visibility: "list", priority: 2, supported_reasoning_levels: [{ effort: "low" }, { effort: "medium" }], default_reasoning_level: "medium" },
    { slug: "gpt-6.2-sol", display_name: "Sol", visibility: "list", priority: 1, supported_reasoning_levels: [{ effort: "high" }, { effort: "ultra" }], default_reasoning_level: "high" }] }));
  writeFileSync(join(cx, "config.toml"), 'model = "gpt-6-luna"\n');
  return { h, cx };
}

test("Katalog: nur eingerichtete Agents, je mit Modellen, Effort und Vorgabe; eigene API nur, wenn eingestellt", () => {
  const { h, cx } = home();
  const all = catalogs({ kinds: ["claude", "codex", "opencode"], home: h, codexDir: cx, apiModel: "gpt-x" });
  expect(all.map(c => c.engine)).toEqual(["claude", "codex", "opencode", "openai"]);
  expect(catalogOf(all, "claude")!.models.map(m => m.id)).toEqual(["opus", "sonnet", "haiku", "fable"]);
  const codex = catalogOf(all, "codex")!;
  expect(codex.models.map(m => m.id)).toEqual(["gpt-6.2-sol", "gpt-6-luna"]);
  expect(codex.model).toBe("gpt-6-luna");
  const oc = catalogOf(all, "opencode")!;
  expect(oc.models.map(m => [m.id, m.name])).toEqual([["litellm/local-qwen", "Qwen lokal"], ["litellm/big", "big"]]);
  expect(oc.model).toBe("litellm/local-qwen");
  expect(catalogOf(all, "openai")!.models.map(m => m.id)).toEqual(["gpt-x"]);
  expect(catalogs({ kinds: ["codex"], home: h, codexDir: cx }).map(c => c.engine)).toEqual(["codex"]);
});

test("Katalog ohne Daten: leere Liste mit Hinweis statt Fehler (Codex lief noch nie, opencode ohne Konfiguration)", () => {
  const h = mkdtempSync(join(tmpdir(), "models-empty-"));
  expect(codexCatalog(join(h, "nix")).models).toEqual([]);
  expect(codexCatalog(join(h, "nix")).hint).toContain("Codex");
  expect(opencodeCatalog(h).models).toEqual([]);
  expect(openaiCatalog("").models).toEqual([]);
});

test("pick: strikt meldet Unbekanntes, sonst Vorgabe; Effort passend zum Modell", () => {
  const { h, cx } = home();
  const codex = codexCatalog(cx), claude = claudeCatalog(), oc = opencodeCatalog(h);
  expect(pick(codex, {}, true)).toEqual({ model: "gpt-6-luna", effort: "medium" });
  expect(pick(codex, { model: "gpt-6.2-sol" }, true)).toEqual({ model: "gpt-6.2-sol", effort: "high" });
  expect(pick(codex, { model: "gpt-6.2-sol", effort: "ultra" }, true)).toEqual({ model: "gpt-6.2-sol", effort: "ultra" });
  expect(pick(codex, { model: "gpt-6-luna", effort: "ultra" }, true)).toBe("Unbekannter Effort für dieses Modell");
  expect(pick(codex, { model: "opus" }, true)).toBe("Unbekanntes Modell für Codex");
  expect(pick(codex, { model: "opus" }, false)).toEqual({ model: "gpt-6-luna", effort: "medium" });
  expect(pick(claude, { model: "haiku" }, true)).toEqual({ model: "haiku", effort: "medium" });
  expect(pick(oc, { model: "litellm/big", effort: "high" }, false)).toEqual({ model: "litellm/big", effort: undefined });
  expect(pick(oc, { model: "-x" }, false)).toBe("Unbekanntes Modell");
  // Ohne Liste nur die Form: der Agent nimmt seine eigene Vorgabe
  expect(pick(codexCatalog(join(h, "nix")), { model: "gpt-7" }, true)).toEqual({ model: "gpt-7", effort: undefined });
});

test("engineArgs: Startargumente je Engine, Unsauberes fällt weg", () => {
  expect(engineArgs("claude", { model: "opus", effort: "high" })).toEqual(["--model", "opus", "--effort", "high"]);
  expect(engineArgs("codex", { model: "gpt-6-luna", effort: "low" })).toEqual(["-m", "gpt-6-luna", "-c", 'model_reasoning_effort="low"']);
  expect(engineArgs("opencode", { model: "litellm/qwen", effort: "high" })).toEqual(["-m", "litellm/qwen"]);
  expect(engineArgs("codex", { model: "-c evil", effort: "x y" })).toEqual([]);
  expect(engineArgs("openai", { model: "x" })).toEqual([]);
});

test("Bereichsvorgabe vor allgemeiner Vorgabe, explizite Modellwahl vor beiden", () => {
  const { h, cx } = home();
  const cats = catalogs({ kinds: ["claude", "codex"], home: h, codexDir: cx });
  const defaults = { global: { engine: "claude" as const, model: "opus" }, agent: { engine: "codex" as const, model: "gpt-6.2-sol" }, optimize: { engine: "claude" as const, model: "sonnet" } };
  expect(defaultForArea(cats, defaults, "agent")).toEqual(defaults.agent);
  expect(defaultForArea(cats, defaults, "optimize")).toEqual(defaults.optimize);
  expect(defaultForArea(cats, defaults, "job")).toEqual(defaults.global);
  const cat = withGlobalModel(catalogOf(cats, "codex")!, defaults.agent);
  expect(pick(cat, {}, true)).toEqual({ model: "gpt-6.2-sol", effort: "high" });
  expect(pick(cat, { model: "gpt-6-luna" }, true)).toEqual({ model: "gpt-6-luna", effort: "medium" });
  expect(defaultForArea(cats, { ...defaults, agent: { engine: "codex", model: "retired" } }, "agent")).toEqual(defaults.global);
});

test("Vorgabe passend zur KI: fremde Bereichsvorgabe verdeckt nicht den allgemeinen Standard, eingebaut zuletzt", () => {
  const { h, cx } = home();
  const cats = catalogs({ kinds: ["claude", "codex"], home: h, codexDir: cx });
  const defaults = { global: { engine: "claude" as const, model: "haiku" }, job: { engine: "codex" as const, model: "gpt-6-luna" } };
  // Modell einer feststehenden KI: nur Vorgaben dieser KI
  expect(defaultForArea(cats, defaults, "job", { engine: "claude" })).toEqual(defaults.global);
  expect(defaultForArea(cats, defaults, "job", { engine: "codex" })).toEqual(defaults.job);
  // Ohne passende Vorgabe: eingebaut Sonnet für Aufträge und Gespräche, aber nur bei feststehender KI
  expect(defaultForArea(cats, {}, "job", { engine: "claude" })).toEqual(BUILTIN_DEFAULTS.job);
  expect(defaultForArea(cats, {}, "talk", { engine: "claude" })).toEqual(BUILTIN_DEFAULTS.talk);
  expect(defaultForArea(cats, {}, "job")).toBeUndefined();
  expect(defaultForArea(cats, {}, "agent", { engine: "claude" })).toBeUndefined();
  // Wahl der KI: nur KIs, die in Frage kommen
  expect(defaultForArea(cats, { global: { engine: "claude", model: "opus" }, job: { engine: "codex", model: "gpt-6-luna" } }, "job", { engines: ["claude"] })).toEqual({ engine: "claude", model: "opus" });
  // Eingebauter Effort wird Vorgabe des Modells
  expect(pick(withGlobalModel(catalogOf(cats, "claude")!, BUILTIN_DEFAULTS.job), {}, false)).toEqual({ model: "sonnet", effort: "medium" });
  expect(pick(withGlobalModel(catalogOf(cats, "claude")!, BUILTIN_DEFAULTS.job), { effort: "high" }, false)).toEqual({ model: "sonnet", effort: "high" });
});

test("Claude ohne gewählten Effort: Opus mittel, Sonnet und Fable hoch, ausdrücklicher Effort bleibt", () => {
  const cat = claudeCatalog();
  expect(pick(cat, { model: "opus" }, true)).toEqual({ model: "opus", effort: "medium" });
  expect(pick(cat, { model: "opus", effort: "high" }, true)).toEqual({ model: "opus", effort: "high" });
  expect(pick(cat, { model: "sonnet" }, true)).toEqual({ model: "sonnet", effort: "high" });
  expect(pick(cat, { model: "fable" }, true)).toEqual({ model: "fable", effort: "high" });
  expect(["opus", "sonnet", "haiku", "fable"].map(claudeStartEffort)).toEqual(["medium", "high", "high", "high"]);
});

test("Favoriten fürs Optimieren: Liste ki|modell, Doppelte raus, Unsinn abgelehnt", () => {
  expect(cleanOptFavs(["claude|opus", "opencode|ollama/llama:7b", "claude|opus"])).toEqual(["claude|opus", "opencode|ollama/llama:7b"]);
  expect(cleanOptFavs([])).toEqual([]);
  for (const bad of [null, "claude|opus", [1], ["claude"], ["claude|op us"], ["Claude|opus"], ["a|b|c"], Array(41).fill("claude|opus"), ["claude|" + "x".repeat(200)]])
    expect(cleanOptFavs(bad)).toBe("Favoriten sind ungültig");
});

test("Standard-Effort: gilt beim Start ohne Angabe, Ausdrückliches geht vor, ohne Einstellung bleibt alles", () => {
  const { h, cx } = home();
  const base = catalogs({ kinds: ["claude", "codex", "opencode"], home: h, codexDir: cx });
  expect(withEfforts(base, undefined)).toBe(base);
  // Ohne Einstellung: Claude Opus/medium (claudeStartEffort), die anderen überlassen es dem Katalog
  expect(startPick(base, undefined, "claude")).toEqual({ model: "opus", effort: "medium" });
  expect(startPick(base, undefined, "claude", "haiku")).toEqual({ model: "haiku", effort: "high" });
  expect(startPick(base, undefined, "codex")).toEqual({ model: undefined, effort: undefined });
  const cats = withEfforts(base, { claude: { opus: "low", haiku: "gibtsnicht" }, codex: { "gpt-6-luna": "low" } });
  expect(startPick(cats, undefined, "claude")).toEqual({ model: "opus", effort: "low" });
  expect(startPick(cats, undefined, "claude", "opus", "max")).toEqual({ model: "opus", effort: "max" });
  expect(startPick(cats, undefined, "claude", "sonnet").effort).toBe("high");
  expect(startPick(cats, undefined, "claude", "haiku").effort).toBe("high");
  // Ohne Modell zählt das Modell, das dann läuft
  expect(startPick(cats, undefined, "codex").effort).toBe("low");
  expect(startPick(cats, { agent: { engine: "codex", model: "gpt-6.2-sol" } }, "codex")).toEqual({ model: "gpt-6.2-sol", effort: undefined });
  expect(startPick(cats, { global: { engine: "claude", model: "opus" } }, "claude")).toEqual({ model: "opus", effort: "low" });
  // Der Katalog trägt ihn als Vorgabe (agent_options, Oberfläche)
  expect(catalogOf(cats, "claude")!.models[0]).toMatchObject({ id: "opus", effort: "low", own: true });
  expect(catalogOf(base, "claude")!.models[0].own).toBeUndefined();
});

test("Standard-Effort bei Aufträgen: geht der eingebauten Vorgabe vor, nicht einem gewählten Effort", () => {
  const { h, cx } = home();
  const cats = withEfforts(catalogs({ kinds: ["claude"], home: h, codexDir: cx }), { claude: { sonnet: "low" } });
  const cat = withGlobalModel(catalogOf(cats, "claude")!, BUILTIN_DEFAULTS.job);
  expect(pick(cat, {}, false)).toEqual({ model: "sonnet", effort: "low" });
  expect(pick(cat, { effort: "high" }, false)).toEqual({ model: "sonnet", effort: "high" });
  expect(pick(cat, { model: "opus" }, false)).toEqual({ model: "opus", effort: "medium" });
});

test("Standard-Effort speichern: gegen den Katalog geprüft, Leeres entfällt, Altes blockiert nicht", () => {
  const { h, cx } = home();
  const cats = catalogs({ kinds: ["claude", "codex"], home: h, codexDir: cx });
  expect(cleanEfforts({ claude: { opus: "medium", sonnet: "" }, codex: null }, undefined, cats)).toEqual({ claude: { opus: "medium" } });
  expect(cleanEfforts({ codex: { "gpt-6-luna": "ultra" } }, undefined, cats)).toBe("Unbekannter Effort für dieses Modell");
  expect(cleanEfforts({ claude: { weg: "low" } }, undefined, cats)).toBe("Unbekanntes Modell");
  expect(cleanEfforts({ claude: { weg: "low" } }, { claude: { weg: "low" } }, cats)).toEqual({ claude: { weg: "low" } });
  // Nur Genanntes ändert sich, leer oder null nimmt weg
  const had = { claude: { opus: "low", sonnet: "low" }, codex: { "gpt-6-luna": "low" } };
  expect(cleanEfforts({ claude: { opus: "medium" } }, had, cats)).toEqual({ claude: { opus: "medium", sonnet: "low" }, codex: { "gpt-6-luna": "low" } });
  expect(cleanEfforts({ claude: { opus: "" }, codex: null }, had, cats)).toEqual({ claude: { sonnet: "low" } });
  expect(had.claude.opus).toBe("low");
  for (const v of [null, [], "x", { claude: "low" }, { claude: { opus: 1 } }]) expect(cleanEfforts(v, undefined, cats)).toBe("Standard-Effort ist ungültig");
});
