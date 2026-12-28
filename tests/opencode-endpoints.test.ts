// Eigene OpenAI-kompatible Endpunkte: Liste, Schlüssel, Einträge in opencode.json, Modellkatalog
import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, statSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { opencodeEndpointRoutes } from "../server/routes/opencodeendpoints.ts";
import { syncEndpoints, cleanUrl, newId } from "../server/opencodeendpoints.ts";
import { opencodeCatalog, pick } from "../server/models.ts";
import { makeExport } from "../server/backup.ts";

const KEY = "sk-geheim-123";
let state = "", home = "", changed = 0;
const cfg = () => join(home, ".config/opencode/opencode.json");
const oc = () => JSON.parse(readFileSync(cfg(), "utf8"));
const keyFile = (id: string) => join(home, ".config/opencode/herdr-keys", id);
const mode = (f: string) => statSync(f).mode & 0o777;
const FOREIGN = { $schema: "x", provider: { litellm: { npm: "@ai-sdk/openai-compatible", name: "LiteLLM", options: { baseURL: "http://192.0.2.1/v1", apiKey: "fremd" }, models: { q: { name: "Q", limit: { context: 1 } } } } }, model: "litellm/q", permission: { bash: "ask" }, mcp: { a: { type: "local" } } };
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "oe-s-")); home = mkdtempSync(join(tmpdir(), "oe-h-")); changed = 0;
  mkdirSync(join(home, ".config/opencode"), { recursive: true });
  writeFileSync(cfg(), JSON.stringify(FOREIGN));
});
const call = async (method: string, path = "", body?: any) => {
  const api = opencodeEndpointRoutes({ stateDir: state, home, changed: () => { changed++; } });
  const u = "http://x/api/opencode-endpoints" + path;
  const r = (await api(new Request(u, { method, body: body ? JSON.stringify(body) : undefined }), new URL(u)))!;
  const text = await r.text();
  // Kein Schlüssel in irgendeiner Antwort
  expect(text).not.toContain("geheim");
  return { status: r.status, j: JSON.parse(text) };
};
const NEW = { name: "Mein Büro", baseUrl: "https://api.example.com/v1/", key: KEY, models: [{ id: "org/groß".replace("ß", "ss"), name: "Groß" }, "klein:7b"] };

test("anlegen: Anbieter in opencode.json, Schlüssel nur als Dateiverweis, Fremdes bleibt", async () => {
  const r = await call("POST", "", NEW);
  expect(r.status).toBe(200);
  expect(r.j).toEqual({ id: "custom-mein-buero", name: "Mein Büro", baseUrl: "https://api.example.com/v1", models: [{ id: "org/gross", name: "Groß" }, { id: "klein:7b" }], hasKey: true, state: "eingetragen" });
  const { provider: { "custom-mein-buero": p, ...rest }, ...other } = oc();
  expect({ ...other, provider: rest }).toEqual(FOREIGN);
  expect(p).toEqual({ npm: "@ai-sdk/openai-compatible", name: "Mein Büro", options: { baseURL: "https://api.example.com/v1", apiKey: "{file:" + keyFile("custom-mein-buero") + "}" }, models: { "org/gross": { name: "Groß" }, "klein:7b": { name: "klein:7b" } } });
  expect(readFileSync(cfg(), "utf8")).not.toContain(KEY);
  expect(readFileSync(join(state, "opencode-endpoints.json"), "utf8")).not.toContain(KEY);
  expect(readFileSync(keyFile("custom-mein-buero"), "utf8")).toBe(KEY);
  expect([mode(keyFile("custom-mein-buero")), mode(join(state, "opencode-keys.json")), mode(join(state, "opencode-endpoints.json"))]).toEqual([0o600, 0o600, 0o600]);
  expect(changed).toBe(1);
  expect((await call("GET")).j.endpoints).toHaveLength(1);
});

test("mehrere Endpunkte, ändern behält Schlüssel, ID und Ergänzungen des Nutzers; null löscht den Schlüssel", async () => {
  await call("POST", "", NEW);
  await call("POST", "", { name: "Zwei", baseUrl: "http://192.0.2.9:8000/v1", models: ["m"] });
  expect(oc().provider["custom-zwei"].options).toEqual({ baseURL: "http://192.0.2.9:8000/v1" });
  const j = oc(); j.provider["custom-mein-buero"].models["org/gross"].limit = { context: 9 }; writeFileSync(cfg(), JSON.stringify(j));
  const r = await call("PUT", "/custom-mein-buero", { name: "Neu", baseUrl: "https://b.example.com/v1", key: "", models: [{ id: "org/gross" }] });
  expect(r.j).toMatchObject({ id: "custom-mein-buero", name: "Neu", hasKey: true });
  expect(oc().provider["custom-mein-buero"].models).toEqual({ "org/gross": { limit: { context: 9 }, name: "org/gross" } });
  expect(readFileSync(keyFile("custom-mein-buero"), "utf8")).toBe(KEY);
  const n = await call("PUT", "/custom-mein-buero", { name: "Neu", baseUrl: "https://b.example.com/v1", key: null, models: ["org/gross"] });
  expect(n.j.hasKey).toBe(false);
  expect(oc().provider["custom-mein-buero"].options.apiKey).toBeUndefined();
  expect(existsSync(keyFile("custom-mein-buero"))).toBe(false);
  expect(Object.keys(oc().provider)).toEqual(["litellm", "custom-mein-buero", "custom-zwei"]);
});

test("löschen entfernt nur den eigenen Eintrag samt Schlüssel; Standardmodell von opencode ist geschützt", async () => {
  await call("POST", "", NEW);
  const j = oc(); j.model = "custom-mein-buero/klein:7b"; writeFileSync(cfg(), JSON.stringify(j));
  expect((await call("DELETE", "/custom-mein-buero")).status).toBe(409);
  expect((await call("PUT", "/custom-mein-buero", { ...NEW, key: "", models: ["org/gross"] })).status).toBe(409);
  writeFileSync(cfg(), JSON.stringify({ ...j, model: "litellm/q" }));
  expect((await call("DELETE", "/custom-mein-buero")).status).toBe(200);
  expect(oc()).toEqual(FOREIGN);
  expect(existsSync(keyFile("custom-mein-buero"))).toBe(false);
  expect(readFileSync(join(state, "opencode-keys.json"), "utf8")).not.toContain(KEY);
  expect((await call("DELETE", "/custom-mein-buero")).status).toBe(404);
  expect((await call("DELETE", "/litellm")).status).toBe(404);
});

test("fremder Eintrag mit gleicher ID bleibt, der neue bekommt eine Nummer", async () => {
  writeFileSync(cfg(), JSON.stringify({ provider: { "custom-mein-buero": { name: "von Hand" } } }));
  expect((await call("POST", "", NEW)).j.id).toBe("custom-mein-buero-2");
  expect(oc().provider["custom-mein-buero"]).toEqual({ name: "von Hand" });
});

test("opencode.json mit Kommentaren und beschädigte Liste: nichts wird überschrieben", async () => {
  writeFileSync(cfg(), "{ // Kommentar\n}");
  expect((await call("POST", "", NEW)).status).toBe(409);
  expect(readFileSync(cfg(), "utf8")).toBe("{ // Kommentar\n}");
  expect(existsSync(join(state, "opencode-endpoints.json"))).toBe(false);
  writeFileSync(cfg(), JSON.stringify(FOREIGN));
  writeFileSync(join(state, "opencode-endpoints.json"), "{kaputt");
  expect((await call("POST", "", NEW)).status).toBe(409);
  expect((await call("GET")).j.broken).toBe(true);
  expect(oc()).toEqual(FOREIGN);
});

test("Eingaben: Adresse, Modelle, Name und Schlüssel werden geprüft", async () => {
  const bad = async (x: any) => (await call("POST", "", { ...NEW, ...x })).status;
  for (const baseUrl of ["", "ftp://x/v1", "https://u:geheim@x/v1", "https://x/v1?key=geheim"]) expect(await bad({ baseUrl })).toBe(400);
  for (const models of [[], "x", ["mit leer"], ["-m"], ["x".repeat(99)]]) expect(await bad({ models })).toBe(400);
  expect(await bad({ name: " " })).toBe(400);
  expect(await bad({ key: "sk geheim" })).toBe(400);
  expect(oc()).toEqual(FOREIGN);
  await call("POST", "", NEW);
  expect(await bad({ name: "mein büro" })).toBe(400);
  expect(cleanUrl("https://x.example/v1/chat/completions/")).toBe("https://x.example/v1");
  expect([newId("ÄÖ é!", () => false), newId("漢字", () => false)]).toEqual(["custom-aeoe-e", "custom-api"]);
});

test("Abgleich beim Start stellt Eintrag und Schlüsseldatei wieder her; ohne Endpunkte bleibt die Datei unberührt", async () => {
  const raw = readFileSync(cfg(), "utf8");
  syncEndpoints({ stateDir: state, home });
  expect(readFileSync(cfg(), "utf8")).toBe(raw);
  await call("POST", "", NEW);
  const want = oc();
  rmSync(join(home, ".config/opencode"), { recursive: true });
  syncEndpoints({ stateDir: state, home });
  expect(oc().provider["custom-mein-buero"]).toEqual(want.provider["custom-mein-buero"]);
  expect(readFileSync(keyFile("custom-mein-buero"), "utf8")).toBe(KEY);
});

test("Katalog: Modelle sofort wählbar und vorn, gelöschte sofort weg, auch wenn die gemerkte Liste sie noch hat", async () => {
  await call("POST", "", NEW);
  writeFileSync(join(state, "opencode-models.json"), JSON.stringify({ models: [{ id: "opencode/frei", name: "Frei", provider: "opencode", variants: [] }, { id: "custom-mein-buero/klein:7b", name: "alt", provider: "custom-mein-buero", variants: ["high"] }, { id: "custom-weg/m", name: "Weg", provider: "custom-weg", variants: [] }], modes: [] }));
  const cat = opencodeCatalog(home, "", state);
  expect(cat.models.map(m => [m.id, m.name, m.desc])).toEqual([["custom-mein-buero/klein:7b", "klein:7b", "Mein Büro"], ["custom-mein-buero/org/gross", "Groß", "Mein Büro"], ["opencode/frei", "Frei", "opencode"], ["litellm/q", "Q", "LiteLLM"]]);
  expect(cat.model).toBe("litellm/q");
  expect(pick(cat, { model: "custom-mein-buero/org/gross" }, true)).toEqual({ model: "custom-mein-buero/org/gross", effort: undefined });
  await call("DELETE", "/custom-mein-buero");
  expect(opencodeCatalog(home, "", state).models.map(m => m.id)).toEqual(["opencode/frei", "litellm/q"]);
});

test("Sicherung: Schlüssel nie unverschlüsselt im Export", async () => {
  await call("POST", "", NEW);
  const e = await makeExport(state, "langes-passwort");
  expect(e.files["opencode-endpoints.json"]).toContain("Mein Büro");
  expect(JSON.stringify(e)).not.toContain(KEY);
});

test("vorhandenen Anbieter übernehmen: ID, Schlüssel und opencode.json bleiben, danach hier bearbeitbar", async () => {
  expect((await call("GET")).j).toMatchObject({ endpoints: [], foreign: [{ id: "litellm", name: "LiteLLM", baseUrl: "http://192.0.2.1/v1", models: 1 }], defaults: { model: "litellm/q", small: "" } });
  const r = await call("POST", "/_adopt", { id: "litellm" });
  expect(r.j).toMatchObject({ id: "litellm", name: "LiteLLM", hasKey: true, state: "eingetragen" });
  expect(oc()).toEqual(FOREIGN);
  expect((await call("GET")).j.foreign).toEqual([]);
  // Speichern ohne Schlüssel behält den aus opencode.json, die Zusätze am Modell bleiben
  await call("PUT", "/litellm", { name: "LiteLLM", baseUrl: "http://192.0.2.1/v1", models: [{ id: "q", name: "Q" }, { id: "neu" }] });
  expect(oc().provider.litellm.options.apiKey).toBe("fremd");
  expect(oc().provider.litellm.models).toEqual({ q: { name: "Q", limit: { context: 1 } }, neu: { name: "neu" } });
  // Schlüssel ausdrücklich entfernen
  const n = await call("PUT", "/litellm", { name: "LiteLLM", baseUrl: "http://192.0.2.1/v1", key: null, models: [{ id: "q", name: "Q" }] });
  expect(n.j.hasKey).toBe(false);
  expect(oc().provider.litellm.options.apiKey).toBeUndefined();
  expect((await call("POST", "/_adopt", { id: "fehlt" })).status).toBe(404);
});

test("Standardmodelle von opencode: nur Genanntes, leer entfernt, Ungültiges abgelehnt", async () => {
  expect((await call("PUT", "/_defaults", { small: "litellm/klein" })).j).toEqual({ model: "litellm/q", small: "litellm/klein" });
  expect((await call("PUT", "/_defaults", { small: "" })).j).toEqual({ model: "litellm/q", small: "" });
  expect(oc()).toEqual(FOREIGN);
  expect((await call("PUT", "/_defaults", { model: "ohneanbieter" })).status).toBe(400);
});

test("Modelle abrufen und testen: gespeicherter Schlüssel nur an die gespeicherte Adresse, keine Weiterleitung", async () => {
  const seen: any[] = [];
  const srv = Bun.serve({ port: 0, async fetch(req) {
    const u = new URL(req.url); seen.push([u.pathname, req.headers.get("authorization")]);
    if (u.pathname === "/um/models") return Response.redirect("http://127.0.0.1:" + srv.port + "/v1/models", 302);
    if (u.pathname.endsWith("/models")) return Response.json({ data: [{ id: "b" }, { id: "a" }, { id: "schlecht\n" }] });
    return Response.json({ choices: [{ message: { content: "bereit" } }] });
  } });
  try {
    const base = "http://127.0.0.1:" + srv.port;
    await call("POST", "", { name: "Lokal", baseUrl: base + "/v1", key: KEY, models: ["a"] });
    expect((await call("POST", "/_models", { id: "custom-lokal", baseUrl: base + "/v1" })).j).toEqual({ models: ["a", "b"] });
    expect((await call("POST", "/_test", { id: "custom-lokal", baseUrl: base + "/v1", model: "a" })).j).toEqual({ ok: true, text: "bereit" });
    expect(seen).toEqual([["/v1/models", "Bearer " + KEY], ["/v1/chat/completions", "Bearer " + KEY]]);
    seen.length = 0;
    await call("POST", "/_models", { id: "custom-lokal", baseUrl: base + "/v2" });
    expect(seen).toEqual([["/v2/models", null]]);
    expect((await call("POST", "/_models", { baseUrl: base + "/um", key: KEY })).status).toBe(424);
    expect(seen.length).toBe(2);
  } finally { srv.stop(true); }
});
