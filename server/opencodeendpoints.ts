// Eigene OpenAI-kompatible Endpunkte als Anbieter für opencode (Einstellungen, Abschnitt Eigene API-Endpunkte).
//   Liste:      <Zustandsordner>/opencode-endpoints.json (600), ohne Schlüssel
//   Schlüssel:  <Zustandsordner>/opencode-keys.json (600), id -> Schlüssel
//   opencode:   ~/.config/opencode/opencode.json, Feld provider, je Endpunkt ein Eintrag "custom-<name>". Der Schlüssel steht
//               dort nur als {file:~/.config/opencode/herdr-keys/<id>}. Diese Dateien liegen bewusst neben opencode.json und nicht
//               im Zustandsordner: fehlt eine, verwirft opencode seine ganze Konfiguration, und der Zustandsordner kann
//               zurückgesetzt werden (PR testen, Deinstallation).
// Die App ändert nur Einträge, die sie selbst angelegt hat (written). Felder, die der Nutzer darin ergänzt (z. B. limit), bleiben.
import { readFileSync, existsSync, mkdirSync, chmodSync, unlinkSync } from "fs";
import { join } from "path";
import { writeAtomic } from "./atomic.ts";
import { SAFE_MODEL, OWN_PREFIX } from "./models.ts";

export type EndpointModel = { id: string; name?: string };
export type Endpoint = { id: string; name: string; baseUrl: string; models: EndpointModel[]; written?: boolean };
export type EndpointView = Omit<Endpoint, "written"> & { hasKey: boolean; state: "eingetragen" | "fehlt" | "belegt" | "fehler" | "gesperrt" };
export class EndpointError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const LIST = "opencode-endpoints.json", KEYS = "opencode-keys.json", NPM = "@ai-sdk/openai-compatible";
export const ID_RE = /^custom-[a-z0-9][a-z0-9-]{0,39}$/;
const KEY_RE = /^[!-~]{1,1000}$/;   // sichtbare ASCII-Zeichen
const CTRL = /[\x00-\x1f\x7f]/g;
const MAX_MODELS = 200;
const isObj = (x: any): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);

// ---------- Zustandsordner ----------
// null = beschädigt: dann nie überschreiben
function readObj(f: string): Record<string, any> | null {
  if (!existsSync(f)) return {};
  try { const j = JSON.parse(readFileSync(f, "utf8")); return isObj(j) ? j : null; } catch { return null; }
}
const listOf = (j: Record<string, any> | null): Endpoint[] => (Array.isArray(j?.endpoints) ? j!.endpoints : [])
  .filter((e: any) => isObj(e) && ID_RE.test(String(e.id)) && typeof e.name === "string" && typeof e.baseUrl === "string" && Array.isArray(e.models));
export const loadEndpoints = (stateDir: string) => listOf(readObj(join(stateDir, LIST)));
export function endpointsReadable(stateDir: string): boolean {
  const j = readObj(join(stateDir, LIST));
  return !!j && (j.endpoints === undefined || Array.isArray(j.endpoints)) && !!readObj(join(stateDir, KEYS));
}
function save(stateDir: string, file: string, v: unknown) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  writeAtomic(join(stateDir, file), JSON.stringify(v, null, 2) + "\n", 0o600, true);
}
const saveList = (stateDir: string, endpoints: Endpoint[]) => save(stateDir, LIST, { endpoints });
const loadKeys = (stateDir: string) => readObj(join(stateDir, KEYS)) || {};
const keyOf = (keys: Record<string, any>, id: string): string => typeof keys[id] === "string" && KEY_RE.test(keys[id]) ? keys[id] : "";

// ---------- Eingabe prüfen ----------
export function cleanUrl(v: unknown): string {
  let u: URL;
  try { u = new URL(String(v ?? "").trim()); } catch { throw new EndpointError(400, "Base-URL ungültig"); }
  if (!/^https?:$/.test(u.protocol)) throw new EndpointError(400, "Base-URL: nur http und https");
  // Die Adresse wird angezeigt, Zugangsdaten gehören deshalb nur ins Feld für den Schlüssel
  if (u.username || u.password || u.search || u.hash) throw new EndpointError(400, "Base-URL bitte ohne Zugangsdaten, Parameter und Anker");
  // opencode hängt /chat/completions selbst an
  return u.origin + u.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/, "").replace(/\/+$/, "");
}
export function cleanModels(v: unknown, id: string): EndpointModel[] {
  const out: EndpointModel[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const mid = String((isObj(x) ? x.id : x) ?? "").trim(), name = String((isObj(x) ? x.name : "") ?? "").replace(CTRL, " ").trim().slice(0, 80);
    if (!mid || out.some(m => m.id === mid)) continue;
    if (!SAFE_MODEL.test(mid) || !SAFE_MODEL.test(id + "/" + mid)) throw new EndpointError(400, "Modell-ID ungültig: " + mid.slice(0, 100));
    out.push(name && name !== mid ? { id: mid, name } : { id: mid });
  }
  if (!out.length) throw new EndpointError(400, "Mindestens ein Modell angeben");
  if (out.length > MAX_MODELS) throw new EndpointError(400, "Höchstens 200 Modelle je Endpunkt");
  return out;
}
function cleanName(v: unknown, list: Endpoint[], own?: string): string {
  const name = String(v ?? "").replace(CTRL, " ").trim();
  if (!name || name.length > 40) throw new EndpointError(400, "Name fehlt oder ist länger als 40 Zeichen");
  if (list.some(e => e.id !== own && e.name.toLowerCase() === name.toLowerCase())) throw new EndpointError(400, "Diesen Namen gibt es schon");
  return name;
}
// undefined: Schlüssel bleibt, null: löschen
function cleanKey(v: unknown): string | null | undefined {
  if (v === null) return null;
  const k = typeof v === "string" ? v.trim() : "";
  if (!k) return undefined;
  if (!KEY_RE.test(k)) throw new EndpointError(400, "API-Key enthält ungültige Zeichen");
  return k;
}
const UML: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
export function newId(name: string, taken: (id: string) => boolean): string {
  const slug = name.normalize("NFC").toLowerCase().replace(/[äöüß]/g, c => UML[c]).normalize("NFKD").replace(/[\p{M}]/gu, "").replace(/[^a-z0-9]+/g, "-").slice(0, 30).replace(/^-+|-+$/g, "") || "api";
  for (let n = 1; ; n++) { const id = OWN_PREFIX + slug + (n > 1 ? "-" + n : ""); if (!taken(id)) return id; }
}

// ---------- opencode ----------
const ocDir = (home: string) => join(home, ".config", "opencode");
const ocFile = (home: string) => join(ocDir(home), "opencode.json");
const keyDir = (home: string) => join(ocDir(home), "herdr-keys");
const keyFile = (home: string, id: string) => join(keyDir(home), id);
function readConfig(home: string): Record<string, any> {
  const j = readObj(ocFile(home));
  if (!j || (j.provider !== undefined && !isObj(j.provider))) throw new EndpointError(409, "opencode.json ist kein reines JSON (z. B. mit Kommentaren) und bleibt unverändert, bitte prüfen");
  return j;
}
function writeConfig(home: string, j: Record<string, any>) {
  mkdirSync(ocDir(home), { recursive: true });
  writeAtomic(ocFile(home), JSON.stringify(j, null, 2) + "\n", 0o600);
}
function entryOf(e: Endpoint, old: any, home: string, hasKey: boolean) {
  const o = isObj(old) ? old : {}, om = isObj(o.models) ? o.models : {};
  const options: Record<string, any> = { ...(isObj(o.options) ? o.options : {}), baseURL: e.baseUrl };
  if (hasKey) options.apiKey = "{file:" + keyFile(home, e.id) + "}"; else delete options.apiKey;
  return { ...o, npm: NPM, name: e.name, options, models: Object.fromEntries(e.models.map(m => [m.id, { ...(isObj(om[m.id]) ? om[m.id] : {}), name: m.name || m.id }])) };
}
function writeKeyFile(home: string, id: string, key: string) {
  const d = keyDir(home), f = keyFile(home, id);
  mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700);
  // Wer ~/.config/opencode als Dotfiles eincheckt, soll die Schlüssel nicht mitnehmen
  if (!existsSync(join(d, ".gitignore"))) writeAtomic(join(d, ".gitignore"), "*\n", 0o600);
  let cur = ""; try { cur = readFileSync(f, "utf8"); } catch {}
  if (cur !== key) writeAtomic(f, key, 0o600, true); else chmodSync(f, 0o600);
}
const dropKeyFile = (home: string, id: string) => { try { unlinkSync(keyFile(home, id)); } catch {} };

// Eintrag schreiben. Erst die Schlüsseldatei, dann der Verweis darauf; beim Wegnehmen umgekehrt. false: fremder Eintrag gleichen Namens
function apply(home: string, e: Endpoint, key: string): boolean {
  const j = readConfig(home), old = j.provider?.[e.id];
  if (old !== undefined && !e.written) return false;
  if (key) writeKeyFile(home, e.id, key);
  const next = entryOf(e, old, home, !!key);
  if (JSON.stringify(next) !== JSON.stringify(old)) { j.provider = { ...(j.provider || {}), [e.id]: next }; writeConfig(home, j); }
  if (!key) dropKeyFile(home, e.id);
  e.written = true;
  return true;
}
// Was der Nutzer als Standardmodell von opencode gewählt hat, darf nicht verschwinden (die Wahl in opencode.json gehört ihm)
function keepDefaults(home: string, id: string, left: EndpointModel[]) {
  const j = readConfig(home);
  for (const k of ["model", "small_model"]) {
    const v = j[k];
    if (typeof v === "string" && v.startsWith(id + "/") && !left.some(m => id + "/" + m.id === v))
      throw new EndpointError(409, "Ein Modell davon ist in opencode.json als Standard eingetragen (model oder small_model), bitte erst dort ändern");
  }
}

// ---------- Aktionen ----------
type Ctx = { stateDir: string; home: string };
function writable(c: Ctx) { if (!endpointsReadable(c.stateDir)) throw new EndpointError(409, "opencode-endpoints.json oder opencode-keys.json ist beschädigt, bitte prüfen"); }
export function view(c: Ctx, e: Endpoint): EndpointView {
  let state: EndpointView["state"] = "fehler";
  try {
    const j = readConfig(c.home), there = j.provider?.[e.id] !== undefined;
    const off = (Array.isArray(j.enabled_providers) && !j.enabled_providers.includes(e.id)) || (Array.isArray(j.disabled_providers) && j.disabled_providers.includes(e.id));
    state = !there ? "fehlt" : !e.written ? "belegt" : off ? "gesperrt" : "eingetragen";
  } catch {}
  return { id: e.id, name: e.name, baseUrl: e.baseUrl, models: e.models, hasKey: !!keyOf(loadKeys(c.stateDir), e.id), state };
}

// Anlegen (ohne id) oder ändern. Geht das Schreiben bei opencode schief, bleibt auch die Liste beim alten Stand.
export function putEndpoint(c: Ctx, input: unknown, id?: string): EndpointView {
  writable(c);
  const b = isObj(input) ? input : {}, list = loadEndpoints(c.stateDir), old = id ? list.find(e => e.id === id) : undefined;
  if (id && !old) throw new EndpointError(404, "Diesen Endpunkt gibt es nicht");
  const conf = readConfig(c.home);
  const name = cleanName(b.name, list, id);
  const eid = id || newId(name, x => list.some(e => e.id === x) || conf.provider?.[x] !== undefined);
  const e: Endpoint = { id: eid, name, baseUrl: cleanUrl(b.baseUrl), models: cleanModels(b.models, eid), ...(old?.written ? { written: true } : {}) };
  const key = cleanKey(b.key), keys = loadKeys(c.stateDir), before = keyOf(keys, eid);
  if (old) keepDefaults(c.home, eid, e.models);
  const now = key === undefined ? before : key || "";
  const setKey = (k: string) => { const next = { ...keys }; delete next[eid]; if (k) next[eid] = k; save(c.stateDir, KEYS, next); };
  if (now !== before) setKey(now);
  try {
    if (!apply(c.home, e, now)) throw new EndpointError(409, "In opencode.json gibt es schon einen eigenen Eintrag mit diesem Namen, er bleibt unverändert");
    saveList(c.stateDir, old ? list.map(x => x === old ? e : x) : [...list, e]);
  } catch (err) {
    if (now !== before) setKey(before);
    throw err;
  }
  return view(c, e);
}

export function removeEndpoint(c: Ctx, id: string) {
  writable(c);
  const list = loadEndpoints(c.stateDir), e = list.find(x => x.id === id);
  if (!e) throw new EndpointError(404, "Diesen Endpunkt gibt es nicht");
  if (e.written) {
    keepDefaults(c.home, id, []);
    const j = readConfig(c.home);
    if (j.provider?.[id] !== undefined) { delete j.provider[id]; if (!Object.keys(j.provider).length) delete j.provider; writeConfig(c.home, j); }
    dropKeyFile(c.home, id);
  }
  saveList(c.stateDir, list.filter(x => x !== e));
  const keys = loadKeys(c.stateDir);
  if (id in keys) { delete keys[id]; save(c.stateDir, KEYS, keys); }
}

// Beim Start und nach dem Einschalten von opencode: Einträge und Schlüsseldateien wiederherstellen (Umzug, neuer Container)
export function syncEndpoints(c: Ctx) {
  const list = loadEndpoints(c.stateDir);
  if (!list.length) return;
  writable(c);
  const keys = loadKeys(c.stateDir), was = JSON.stringify(list);
  for (const e of list) apply(c.home, e, keyOf(keys, e.id));
  if (JSON.stringify(list) !== was) saveList(c.stateDir, list);
}
