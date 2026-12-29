// opencode: Modelle mit Varianten (Effort), Modi (primäre Agents wie build und plan) und die Eingabezeile im Terminal.
//   Modelle: "opencode models --verbose" (je Modell eine Zeile "anbieter/modell", danach ein JSON-Block mit name und
//            variants). Varianten sind opencodes Effort-Stufen (z. B. low, high, max), eingestellt im Programm mit Strg+T.
//            opencode merkt sich die gewählte Variante je Modell für alle Sitzungen (~/.local/state/opencode/model.json).
//   Modi:    "opencode agent list" (Zeilen "build (primary)"); im Programm wechselt Tab zwischen den primären Agents.
//   Beides im Zustandsordner gemerkt (opencode-models.json), beim Start der App und dann alle 6 Stunden neu gelesen.
//   Eingabezeile: unter dem Eingabefeld steht "Build · <Modellname> <Anbieter> · <Variante>" (ohne Variante: Standard),
//            die Zeile darunter beginnt mit "╹▀". Daraus liest die App Modus und Effort des laufenden Agents.
import { join } from "path";
import { readFileSync, writeFileSync, renameSync } from "fs";

export type OcModel = { id: string; name: string; provider: string; variants: string[] };
export type OcMode = { id: string; name: string };
export type OcCache = { models: OcModel[]; modes: OcMode[] };

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
// Varianten landen in der Oberfläche und werden per Strg+T angesteuert: nur schlichte Namen
const SAFE_VARIANT = /^[a-z]{2,12}$/;
export const SAFE_MODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const MAX_MODELS = 300;
// Interne Agents von opencode (Zusammenfassen, Titel): primär, aber im Programm nicht per Tab wählbar
// alfred-webhook: Profil der App für Agents aus Webhooks (webhookfiles.ts)
const HIDDEN_MODES = new Set(["compaction", "summary", "title", "alfred-webhook"]);
// Eingebaute Modi, solange noch keine Liste gelesen wurde
export const OC_MODES: OcMode[] = [{ id: "build", name: "Build" }, { id: "plan", name: "Plan" }];

const title = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s;

// Ausgabe von "opencode models" (nur IDs) oder "opencode models --verbose" (ID, dann JSON-Block bis "}" am Zeilenanfang)
export function parseOcModels(out: string): OcModel[] {
  const res: OcModel[] = [];
  const lines = out.split("\n");
  for (let i = 0; i < lines.length && res.length < MAX_MODELS; i++) {
    const id = lines[i].trim();
    if (!id || /\s/.test(id) || !id.includes("/") || !SAFE_ID.test(id) || lines[i] !== lines[i].trimStart()) continue;
    let j: any = null;
    if (lines[i + 1] === "{") {
      let k = i + 1;
      while (k < lines.length && lines[k] !== "}") k++;
      try { j = JSON.parse(lines.slice(i + 1, k + 1).join("\n")); } catch {}
      i = k;
    }
    if (j && /deprecated/i.test(String(j.status || ""))) continue;
    const variants = Object.keys(j?.variants && typeof j.variants === "object" ? j.variants : {}).filter(v => SAFE_VARIANT.test(v) && v !== "default");
    const provider = id.split("/")[0];
    res.push({ id, name: String(j?.name || id.slice(provider.length + 1)).slice(0, 80), provider, variants });
  }
  return res;
}

// Ausgabe von "opencode agent list": "build (primary)", dazwischen JSON der Freigaben
export function parseOcModes(out: string): OcMode[] {
  const res: OcMode[] = [];
  for (const line of out.split("\n")) {
    const m = /^(\S+) \((primary|all|subagent)\)\s*$/.exec(line);
    if (!m || m[2] === "subagent" || HIDDEN_MODES.has(m[1]) || !SAFE_MODE.test(m[1]) || res.some(x => x.id === m[1])) continue;
    res.push({ id: m[1], name: title(m[1]) });
  }
  return res;
}

const cacheFile = (stateDir: string) => join(stateDir, "opencode-models.json");
export function ocCache(stateDir: string): OcCache {
  let j: any = null;
  try { j = JSON.parse(readFileSync(cacheFile(stateDir), "utf8")); } catch {}
  const models = (Array.isArray(j?.models) ? j.models : []).filter((m: any) => m && SAFE_ID.test(String(m.id)) && Array.isArray(m.variants))
    .map((m: any) => ({ id: String(m.id), name: String(m.name || m.id), provider: String(m.provider || ""), variants: m.variants.filter((v: any) => SAFE_VARIANT.test(String(v))) }));
  const modes = (Array.isArray(j?.modes) ? j.modes : []).filter((m: any) => m && SAFE_MODE.test(String(m.id))).map((m: any) => ({ id: String(m.id), name: String(m.name || m.id) }));
  return { models, modes: modes.length ? modes : OC_MODES };
}
// Beide Listen neu lesen; ohne Ergebnis bleibt der alte Stand. Rückgabe: etwas geändert
export async function refreshOcCache(stateDir: string, run: (cmd: string[]) => Promise<{ code: number; out: string }>): Promise<boolean> {
  const m = await run(["opencode", "models", "--verbose"]).catch(() => null);
  const a = await run(["opencode", "agent", "list"]).catch(() => null);
  const old = ocCache(stateDir);
  const models = m && m.code === 0 ? parseOcModels(m.out) : [];
  const modes = a && a.code === 0 ? parseOcModes(a.out) : [];
  if (!models.length && !modes.length) return false;
  const next = { models: models.length ? models : old.models, modes: modes.length ? modes : old.modes };
  if (JSON.stringify(next) === JSON.stringify(old)) return false;
  const f = cacheFile(stateDir);
  writeFileSync(f + ".tmp", JSON.stringify({ at: Date.now(), ...next }) + "\n", { mode: 0o600 }); renameSync(f + ".tmp", f);
  return true;
}

// Eingabezeile von opencode: Modus (klein geschrieben, z. B. "build"), Variante (null = Standard) und Modell wie angezeigt.
// null, wenn sie nicht zu sehen ist (Dialog offen, Shell-Modus nach "!", noch nicht bereit).
export function ocFooter(screen: string): { mode: string; variant: string | null; model: string } | null {
  const lines = screen.split("\n");
  for (let i = lines.length - 2; i >= 0; i--) {
    if (!/^\s*╹▀/.test(lines[i + 1])) continue;
    const m = /^\s*┃\s{2}(\S.*)$/.exec(lines[i]);
    if (!m) return null;
    // Rechts daneben steht in einer Sitzung die Seitenleiste (Ordner), abgesetzt durch viele Leerzeichen
    const seg = m[1].split(/\s{3,}/)[0].trim().split(" · ");
    if (seg.length < 2 || !SAFE_MODE.test(seg[0])) return null;
    const last = seg[seg.length - 1].trim();
    const variant = seg.length >= 3 && SAFE_VARIANT.test(last) ? last : null;
    return { mode: seg[0].toLowerCase(), variant, model: seg.slice(1, variant ? -1 : undefined).join(" · ").trim() };
  }
  return null;
}
// Effort-Name für die App: "default" steht für opencodes Standard ohne Variante
export const ocEffort = (variant: string | null | undefined) => variant || "default";
