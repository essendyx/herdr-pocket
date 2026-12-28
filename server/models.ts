// Ein Katalog für alle KIs: welche Modelle und Effort-Stufen es je Engine gibt, was voreingestellt ist,
// wie Auswahlen geprüft werden und welche Startargumente daraus werden. Jede Stelle der App, an der ein Modell
// gewählt wird (neuer Agent, laufender Agent, Shell, Auftrag, Verbessern, Live-Gespräch), nutzt diesen Katalog.
//   claude:   feste Liste (Aliase von Claude Code), Effort low bis max; Namen mit Version aus claudenames.ts
//   codex:    Liste aus ~/.codex/models_cache.json (pflegt Codex selbst), Effort je Modell
//   agy:      Antigravity, Liste des Google-Kontos ("agy models", im Zustandsordner gemerkt), Effort je Modell
//   opencode: Liste aus "opencode models" (im Zustandsordner gemerkt, siehe opencode.ts) plus die Anbieter aus
//             ~/.config/opencode/opencode.json ("anbieter/modell"); Effort sind opencodes Varianten, dazu die Modi (Agents)
//   openai:   eigene API (Hintergrund-KI), das eine eingestellte Modell
import { readFileSync } from "fs";
import { join } from "path";
import { codexModels, codexDir } from "./codexmodels.ts";
import { agyModels } from "./agy.ts";
import { ocCache, type OcMode } from "./opencode.ts";
import { claudeModelName } from "./claudenames.ts";

export type Engine = "claude" | "codex" | "agy" | "opencode" | "openai";
// own: effort ist der in den Einstellungen hinterlegte Standard-Effort dieses Modells (withEfforts)
export type ModelOpt = { id: string; name: string; desc: string; efforts: string[]; effort: string | null; own?: boolean };
// modes: nur opencode (primäre Agents wie build und plan, per Tab im Programm)
export type Catalog = { engine: Engine; name: string; models: ModelOpt[]; model: string | null; hint: string; modes?: OcMode[] };
export type Pick = { model?: string; effort?: string };
export type GlobalModel = { engine: Engine; model: string; effort?: string };
// summary: kurze Zusammenfassungen (Liste, Push „fertig“, agent_summary, Tagesrückblick, Übergabe). Ohne eigene Wahl zählt hier
// „Allgemein“ nicht, sondern das kleinste Modell (main.ts, sumPick): sonst liefe jeder Einzeiler auf dem großen Modell.
export type ModelArea = "agent" | "optimize" | "job" | "talk" | "summary";
export type ModelDefaults = Partial<Record<"global" | ModelArea, GlobalModel>>;
// Standard-Effort je KI und Modell (Einstellungen), z. B. { claude: { opus: "medium" } }
export type EffortDefaults = Record<string, Record<string, string>>;

// Eingebaute letzte Stufe, wenn weder Bereich noch "Allgemein" etwas für Claude vorgeben:
// Aufträge und Gespräche liefen schon immer auf dem schnelleren Sonnet (Aufträge mit mittlerem Effort).
export const BUILTIN_DEFAULTS: Partial<Record<ModelArea, GlobalModel>> = {
  job: { engine: "claude", model: "sonnet", effort: "medium" },
  talk: { engine: "claude", model: "sonnet" },
};

// Explizite Ausnahmen bleiben erhalten; ein gemeinsamer Standard spart wiederholte Einstellungen.
// Der Standard wird zur Vorgabe des Katalogs (Modell und, falls angegeben und gültig, Effort).
export function withGlobalModel(cat: Catalog, global?: GlobalModel | null): Catalog {
  if (global?.engine !== cat.engine || !cat.models.some(m => m.id === global.model)) return cat;
  // Der Standard-Effort des Modells aus den Einstellungen geht vor
  const eff = global.effort;
  return { ...cat, model: global.model, models: eff ? cat.models.map(m => m.id === global.model && !m.own && m.efforts.includes(eff) ? { ...m, effort: eff } : m) : cat.models };
}

// Vorgabe eines Bereichs: erst der Bereich, dann "Allgemein". Nur Modelle, die der Katalog noch kennt.
// engine: nur Vorgaben dieser KI (für das Modell einer schon feststehenden KI; dann gilt zuletzt BUILTIN_DEFAULTS).
// engines: nur Vorgaben, deren KI hier überhaupt in Frage kommt (für die Wahl der KI).
export function defaultForArea(list: Catalog[], defaults: ModelDefaults | undefined, area: ModelArea, opts: { engine?: string; engines?: string[] } = {}): GlobalModel | undefined {
  const cands = [defaults?.[area], defaults?.global, opts.engine ? BUILTIN_DEFAULTS[area] : undefined];
  for (const c of cands) {
    if (!c || (opts.engine && c.engine !== opts.engine) || (opts.engines && !opts.engines.includes(c.engine))) continue;
    if (catalogOf(list, c.engine)?.models.some(m => m.id === c.model)) return c;
  }
  return undefined;
}

// Standard-Effort aus den Einstellungen in die Kataloge übernehmen; was das Modell nicht (mehr) kennt, zählt nicht
export function withEfforts(list: Catalog[], defs: EffortDefaults | undefined): Catalog[] {
  if (!defs) return list;
  return list.map(c => {
    const d = defs[c.engine];
    return d ? { ...c, models: c.models.map(m => m.efforts.includes(d[m.id]) ? { ...m, effort: d[m.id], own: true } : m) } : c;
  });
}
// Eingabe für den Standard-Effort prüfen: nur Genanntes ändert sich, leer oder null = kein Standard. Unverändertes bleibt stehen, auch wenn das
// Modell gerade fehlt: es darf das Speichern anderer Einstellungen nicht blockieren.
export function cleanEfforts(v: unknown, prev: EffortDefaults | undefined, list: Catalog[]): EffortDefaults | string {
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  if (!isObj(v)) return "Standard-Effort ist ungültig";
  const out: EffortDefaults = Object.fromEntries(Object.entries(prev || {}).map(([e, m]) => [e, { ...m }]));
  for (const [engine, models] of Object.entries(v)) {
    if (models === null) { delete out[engine]; continue; }
    if (!isObj(models)) return "Standard-Effort ist ungültig";
    for (const [model, effort] of Object.entries(models)) {
      if (effort === null || effort === "") { if (out[engine]) delete out[engine][model]; continue; }
      if (typeof effort !== "string") return "Standard-Effort ist ungültig";
      if (prev?.[engine]?.[model] !== effort) {
        const m = catalogOf(list, engine)?.models.find(x => x.id === model);
        if (!m) return "Unbekanntes Modell";
        if (!m.efforts.includes(effort)) return "Unbekannter Effort für dieses Modell";
      }
      (out[engine] ||= {})[model] = effort;
    }
    if (out[engine] && !Object.keys(out[engine]).length) delete out[engine];
  }
  return out;
}

// Modell und Effort beim Start eines Agents (neuer Agent, "hier starten", start_agent). Modell: Ausdrückliches, sonst Vorgabe
// "Agenten"/"Allgemein" dieser KI. Effort: Ausdrückliches, sonst der Standard-Effort des Modells, sonst der der Vorgabe.
// Für Claude zuletzt Opus, Effort dann je Modell (claudeStartEffort). list: Kataloge mit Standard-Effort (withEfforts).
export function startPick(list: Catalog[], defaults: ModelDefaults | undefined, engine: string, model?: string, effort?: string): Pick {
  const d = model ? undefined : defaultForArea(list, defaults, "agent", { engine });
  model = model || d?.model || (engine === "claude" ? "opus" : undefined);
  const cat = catalogOf(list, engine), m = cat?.models.find(x => x.id === (model || cat.model));
  return { model, effort: effort || (m?.own && m.effort) || d?.effort || (engine === "claude" ? claudeStartEffort(model!) : undefined) };
}

export const ENGINE_NAME: Record<Engine, string> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "OpenCode", openai: "Eigene API" };
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
// Effort beim Start eines Claude-Agents ohne ausdrückliche Wahl: Opus mittel (Empfehlung von Anthropic), die anderen hoch.
// Gegenstück in der Oberfläche: claudeEffort() in web/app/models.js
export const claudeStartEffort = (model: string) => (model === "opus" ? "medium" : "high");
export const CLAUDE_MODELS: ModelOpt[] = [
  { id: "opus", name: "Opus", desc: "Standard für anspruchsvolle Aufgaben", efforts: CLAUDE_EFFORTS, effort: "medium" },
  { id: "sonnet", name: "Sonnet", desc: "Schneller, für Routinearbeit", efforts: CLAUDE_EFFORTS, effort: "high" },
  { id: "haiku", name: "Haiku", desc: "Am schnellsten, für Kleinkram", efforts: CLAUDE_EFFORTS, effort: "medium" },
  { id: "fable", name: "Fable", desc: "", efforts: CLAUDE_EFFORTS, effort: "high" },
];

// Werte landen als Startargumente: nur harmlose Zeichen, kein führender Bindestrich
export const SAFE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
export const SAFE_EFFORT = /^[a-z]{2,12}$/;

// Namen der Modelle mit der Version, die Claude Code hinter dem Alias nimmt (ids: Alias -> volle ID, siehe claudenames.ts).
// Ohne bekannte Version bleibt der Familienname, nie eine Nummer aus dem Code.
let claudeIds: Record<string, string> = {};
export function setClaudeIds(ids: Record<string, string>) { claudeIds = { ...ids }; }
export function claudeCatalog(ids: Record<string, string> = claudeIds): Catalog {
  const models = CLAUDE_MODELS.map(m => ids[m.id] ? { ...m, name: claudeModelName(ids[m.id]) } : m);
  return { engine: "claude", name: ENGINE_NAME.claude, models, model: "opus", hint: "" };
}

export function codexCatalog(dir = codexDir()): Catalog {
  const c = codexModels(dir);
  const models = c.models.map(m => ({ id: m.slug, name: m.name, desc: m.desc, efforts: m.efforts, effort: m.efforts.includes(c.effort || "") ? c.effort : m.effort || null }));
  const model = c.model && models.some(m => m.id === c.model) ? c.model : models[0]?.id ?? null;
  return { engine: "codex", name: ENGINE_NAME.codex, models, model, hint: models.length ? "" : "Codex hat noch keine Modellliste. Einmal Codex starten, dann stehen die Modelle hier. Bis dahin gilt die Vorgabe von Codex." };
}

// Antigravity: Modelle des Kontos mit ihren Effort-Stufen (bzw. eingebaute Liste)
export function agyCatalog(stateDir: string): Catalog {
  const models: ModelOpt[] = agyModels(stateDir).map(m => ({ id: m.id, name: m.name, desc: m.desc, efforts: m.efforts, effort: m.effort || null }));
  return { engine: "agy", name: ENGINE_NAME.agy, models, model: models[0]?.id ?? null, hint: "" };
}

// Anbieter-IDs der eigenen Endpunkte beginnen so (opencodeendpoints.ts)
export const OWN_PREFIX = "custom-";
export function opencodeCatalog(home: string, label = "", stateDir = ""): Catalog {
  let j: any = null;
  try { j = JSON.parse(readFileSync(join(home, ".config/opencode/opencode.json"), "utf8")); } catch {}
  const cache = stateDir ? ocCache(stateDir) : { models: [], modes: [] };
  const provName = (pid: string) => String(j?.provider?.[pid]?.name || pid);
  // Varianten (opencodes Effort): "default" ist opencodes Standard ohne Variante
  const opt = (id: string, name: string, variants: string[]): ModelOpt => ({ id, name, desc: provName(id.split("/")[0]), efforts: variants.length ? ["default", ...variants] : [], effort: variants.length ? "default" : null });
  // Eigene Endpunkte (opencodeendpoints.ts): es gilt die Konfiguration, die gemerkte Liste liefert nur die Varianten. So
  // verschwinden gelöschte Modelle sofort und nicht erst mit der nächsten Liste von opencode.
  const own = (id: string) => { const i = id.indexOf("/"); return j && id.startsWith(OWN_PREFIX) ? { m: j.provider?.[id.slice(0, i)]?.models?.[id.slice(i + 1)] } : null; };
  let models: ModelOpt[] = cache.models.filter(m => SAFE_MODEL.test(m.id) && (!own(m.id) || own(m.id)!.m)).map(m => opt(m.id, String(own(m.id)?.m?.name || m.name), m.variants));
  for (const [pid, p] of Object.entries<any>(j?.provider || {})) {
    for (const [mid, m] of Object.entries<any>(p?.models || {})) {
      const id = pid + "/" + mid;
      if (SAFE_MODEL.test(id) && !models.some(x => x.id === id)) models.push(opt(id, String(m?.name || mid), Object.keys(m?.variants || {}).filter(v => SAFE_EFFORT.test(v) && v !== "default")));
    }
  }
  const first = models[0]?.id ?? null;
  // Eigene Endpunkte zuerst: hinter den vielen Modellen von opencode selbst fielen sie in gekürzten Listen (agent_options) heraus
  models = [...models.filter(m => m.id.startsWith(OWN_PREFIX)), ...models.filter(m => !m.id.startsWith(OWN_PREFIX))];
  const def = typeof j?.model === "string" && SAFE_MODEL.test(j.model) ? j.model : null;
  if (def && !models.some(m => m.id === def)) models.unshift({ id: def, name: label || def.split("/").pop()!, desc: def.split("/")[0], efforts: [], effort: null });
  return { engine: "opencode", name: ENGINE_NAME.opencode, models, model: def ?? first, modes: cache.modes.length ? cache.modes : undefined, hint: models.length ? "" : "In ~/.config/opencode/opencode.json ist kein Modell eingetragen. Bis dahin gilt die Vorgabe von opencode." };
}

export function openaiCatalog(model: string): Catalog {
  const m = String(model || "").trim();
  const models = m ? [{ id: m, name: m, desc: "Eigene API", efforts: [], effort: null }] : [];
  return { engine: "openai", name: ENGINE_NAME.openai, models, model: m || null, hint: m ? "" : "Bei der eigenen API ist noch kein Modell eingestellt." };
}

export type CatalogCtx = { kinds: string[]; home: string; localModel?: string; apiModel?: string; codexDir?: string; stateDir?: string };
// Kataloge der eingerichteten Agents, dazu die eigene API, wenn sie eingestellt ist
export function catalogs(c: CatalogCtx): Catalog[] {
  const out: Catalog[] = [];
  if (c.kinds.includes("claude")) out.push(claudeCatalog());
  if (c.kinds.includes("codex")) out.push(codexCatalog(c.codexDir));
  if (c.kinds.includes("agy")) out.push(agyCatalog(c.stateDir || ""));
  if (c.kinds.includes("opencode")) out.push(opencodeCatalog(c.home, c.localModel, c.stateDir));
  if (c.apiModel) out.push(openaiCatalog(c.apiModel));
  return out;
}
export function catalogOf(list: Catalog[], engine: string): Catalog | null {
  return list.find(c => c.engine === engine) ?? null;
}

// Auswahl prüfen. strict: Unbekanntes ist ein Fehler (Rückgabe string), sonst wird es durch die Vorgabe ersetzt.
// Ohne Liste (z. B. Codex lief noch nie) gilt nur die Form, Codex nimmt dann seine eigene Vorgabe.
export function pick(cat: Catalog, want: Pick, strict: boolean): Pick | string {
  const model = want.model || undefined, effort = want.effort || undefined;
  if (model && !SAFE_MODEL.test(model)) return "Unbekanntes Modell";
  if (effort && !SAFE_EFFORT.test(effort)) return "Unbekannter Effort";
  if (!cat.models.length) return { model, effort };
  let m = model ? cat.models.find(x => x.id === model) : undefined;
  if (model && !m) { if (strict) return "Unbekanntes Modell für " + cat.name; m = undefined; }
  m = m ?? cat.models.find(x => x.id === cat.model) ?? cat.models[0];
  let e = effort;
  if (e && !m.efforts.includes(e)) { if (strict) return "Unbekannter Effort für dieses Modell"; e = undefined; }
  e = e ?? (m.efforts.length ? m.effort ?? m.efforts[0] : undefined);
  return { model: m.id, effort: m.efforts.length ? e : undefined };
}

// Startargumente einer interaktiven Sitzung (ohne Modus, den gibt es nur bei Claude, siehe Actions.args)
export function engineArgs(engine: string, p: Pick): string[] {
  const model = p.model && SAFE_MODEL.test(p.model) ? p.model : undefined;
  const effort = p.effort && SAFE_EFFORT.test(p.effort) ? p.effort : undefined;
  if (engine === "claude") return [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])];
  if (engine === "codex") return [...(model ? ["-m", model] : []), ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : [])];
  // opencode kennt beim Start im Terminal keine Variante: die stellt die App danach mit Strg+T ein (actions.ts)
  if (engine === "opencode") return model ? ["-m", model] : [];
  if (engine === "agy") return [...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : [])];
  return [];
}

// Favoriten fürs Optimieren (Menü am Knopf ✨ im Chat): Liste "ki|modell", ohne Doppelte, höchstens 40. Nicht gegen den
// Katalog geprüft: ein Modell, das später fehlt, blendet die Oberfläche einfach aus.
export function cleanOptFavs(v: unknown): string[] | string {
  if (!Array.isArray(v) || v.length > 40) return "Favoriten sind ungültig";
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" || x.length > 200 || !/^[a-z]+\|[^\s|]+$/.test(x)) return "Favoriten sind ungültig";
    if (!out.includes(x)) out.push(x);
  }
  return out;
}
