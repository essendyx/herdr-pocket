// Einstellungen per MCP (server/mcpsettings.ts): Verzeichnis, Lesen ohne Geheimnisse, Schreiben mit Prüfung über die Wege der App
import { test, expect } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { handleMcp, toolsFor, toolScope, SCOPE_READ, SCOPE_WRITE, type McpDeps, type McpMode } from "../server/mcp.ts";
import { SECTIONS, SOURCES, settingKeys, writableKeys, type McpSettingsApi, type ServerInfo } from "../server/mcpsettings.ts";

const SECRET = "sk-geheim-1234567890abcdef";
function views() {
  return {
    "/api/settings": { notify: { blocked: true, done: true, working: false, ask: false }, quiet: true, quietFrom: 23, sleepHours: 12, lang: "de", name: "Alfred", modelDefaults: { job: { engine: "claude", model: "sonnet" } }, optFavs: ["agy|gemini-4"] },
    "/api/settings/features": { features: { kinds: ["claude", "agy"], telegram: true, mail: false, search: true, gh: true, browser: true, agentTips: true, codexFullAccess: false, localModel: "" },
      avail: { claude: true, codex: true, agy: true, opencode: false }, answers: { state: "teil" }, usage: "fremd", tips: false },
    "/api/settings/ai": { provider: "auto", baseUrl: "https://api.example.com/v1", model: "gpt-x", hasKey: true, keyHint: SECRET.slice(0, 4) + "…" + SECRET.slice(-4) },
    "/api/settings/mail": { smtp: { host: "smtp.example.com", port: 465, security: "tls", user: "me", from: "me@example.com" }, hasPass: true },
    "/api/settings/voice": { baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo", language: "de", keyHint: "gsk_…wxyz", keySource: "app" },
    "/api/settings/tts": { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-tts", voice: "marin", instructions: "Sprich ruhig.", talkModel: "", talkModels: { claude: "sonnet" }, talkEngine: "", keyHint: null },
    "/api/settings/telegram": { chat: "-100123", groups: [{ id: "-100123", title: "Familie" }, { id: "-100456", title: "Arbeit" }], keyHint: "1234…abcd" },
    "/api/settings/mcp": { available: true, configured: true, mode: "full", maxAgents: 20, autoClose: { hours: 6, scope: "all" }, searchMaxFileMb: 20, url: "https://mcp.example.com/mcp", audHint: "…abcdef" },
    "/api/settings/storage": { days: 30, bytes: 1000 },
    "/api/settings/day-report": { on: false, time: "21:00", channels: ["push"], email: "", ready: { push: true, telegram: true, email: false } },
    "/api/settings/disk-alert": { on: true, pct: 90, channels: ["push"], email: "", tgChat: "", ready: { push: true, telegram: true, email: false }, last: null },
    "/api/settings/pr-watch": { on: false, channels: ["push"], email: "", skip: ["me/app"], gh: true, ready: { push: true, telegram: true, email: false }, last: null },
    "/api/settings/worktree-cleanup": { on: true, time: "03:30", minDays: 7, dry: true, gh: true, running: false, last: null },
    "/api/settings/browser/tabs": { tabs: { on: true, minutes: 30, keep: ["mail.google.com"] } },
    "/api/settings/status-prompt": { prompt: "x".repeat(500), standard: "x".repeat(500), isDefault: true },
    "/api/settings/optimize-prompts": { prompts: { agent: "Eigener Prompt", job: "Standard" }, isDefault: { agent: false, job: true } },
    "/api/models": { engines: [{ engine: "claude", models: [{ id: "opus" }, { id: "sonnet" }] }, { engine: "agy", models: [{ id: "gemini-4" }] }] },
  } as Record<string, any>;
}
const SERVER: ServerInfo = { origin: "https://alfred.example.com", auth: "cloudflare", listen: "127.0.0.1:7683", projects: "/home/u/src", state: "/home/u/.config/herdr-app", previewOrigin: "", browserUi: true, docker: false, commit: "abc", remoteAuth: "cloudflare", aiKeyFromEnv: false, smtpPassFromEnv: false };

function setup(o: { mode?: McpMode; server?: Partial<ServerInfo>; failOn?: string; noSettings?: boolean } = {}) {
  const v = views();
  const writes: { path: string; body: any }[] = [], logs: string[] = [];
  const api: McpSettingsApi = {
    read: async p => { if (!(p in v)) throw Object.assign(new Error("Nicht gefunden"), { status: 404 }); return JSON.parse(JSON.stringify(v[p])); },
    write: async (p, body) => {
      if (p === o.failOn) throw Object.assign(new Error("Ungültige Frist"), { status: 400 });
      writes.push({ path: p, body });
      // grob wie die App: neuer Stand für das erneute Lesen
      if (p === "/api/settings") v[p] = { ...body, modelDefaults: body.modelDefaults ?? v[p].modelDefaults, optFavs: body.optFavs ?? v[p].optFavs };
      else if (p === "/api/settings/browser/tabs") v[p] = { tabs: body };
      else if (p === "/api/settings/storage") v[p] = { ...v[p], days: body.days };
      else if (p === "/api/settings/mail") v[p] = { smtp: { ...body, pass: undefined }, hasPass: body.pass === "" ? false : v[p].hasPass };
      return {};
    },
    server: () => ({ ...SERVER, ...o.server }),
  };
  const d = {
    mode: () => o.mode ?? "full", agents: () => [],
    log: (what: string, _a: any, detail: string) => logs.push(what + ": " + detail),
    settings: o.noSettings ? undefined : api,
  } as unknown as McpDeps;
  return { d, v, writes, logs };
}
const call = async (d: McpDeps, name: string, args: any = {}) => {
  const r = await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const text = r.result.content[0].text as string;
  return { err: !!r.result.isError, text, json: () => JSON.parse(text) };
};
const find = (list: any, key: string) => list.sections.flatMap((s: any) => s.settings).find((x: any) => x.key === key);

test("Werkzeuge: Lesen ab Stufe lesen (alfred:read), Schreiben nur in Stufe voll (alfred:write), als destruktiv markiert", () => {
  const read = toolsFor("read").map(t => t.name), full = toolsFor("full").map(t => t.name);
  expect(read).toEqual(expect.arrayContaining(["list_settings", "get_setting"]));
  expect(read).not.toContain("set_settings");
  expect(full).toContain("set_settings");
  expect(toolsFor("off")).toEqual([]);
  expect(toolScope("list_settings")).toBe(SCOPE_READ);
  expect(toolScope("get_setting")).toBe(SCOPE_READ);
  expect(toolScope("set_settings")).toBe(SCOPE_WRITE);
  const t = toolsFor("full").find(x => x.name === "set_settings")!;
  expect(t.annotations).toEqual({ destructiveHint: true, idempotentHint: true });
  expect(t.description).toContain("wait for a clear yes");
  expect((t.inputSchema as any).required).toEqual(["settings"]);
  expect(toolsFor("read").find(x => x.name === "list_settings")!.annotations).toEqual({ readOnlyHint: true });
});

test("Verzeichnis: eindeutige Schlüssel, jeder in einem bekannten Bereich, kein Bereich leer, Geheimnisse und Server nie schreibbar", () => {
  const keys = settingKeys();
  expect(new Set(keys).size).toBe(keys.length);
  for (const k of keys) expect(SECTIONS.map(s => s.id)).toContain(k.split(".")[0]);
  for (const s of SECTIONS) expect(keys.some(k => k.startsWith(s.id + "."))).toBe(true);
  const w = writableKeys();
  for (const k of ["ai.api_key", "mail.password", "voice_input.api_key", "voice_output.api_key", "telegram.bot_token", "remote_control.mode", "remote_control.url", "remote_control.sign_in", "server.origin"]) expect(w).not.toContain(k);
  for (const k of ["agents.auto_trust", "features.codex_full_access", "ai.base_url", "mail.host", "remote_control.max_agents"]) expect(w).toContain(k);
});

test("Verzeichnis: jeder Weg zum Schreiben ist in main.ts ein PUT der Einstellungen (gleiche Prüfung wie in der App)", () => {
  const src = readFileSync(join(import.meta.dir, "..", "server", "main.ts"), "utf8");
  for (const s of Object.values(SOURCES)) {
    expect(src).toContain('p === "' + s!.get + '"');
    if (s!.put) expect(src).toContain('req.method === "PUT" && p === "' + s!.put + '"');
  }
  expect(src).toContain("STORAGE_DAYS.includes(d)");
  expect(src).toContain("settings: mcpSettings");
});

test("list_settings: alle Bereiche mit Wert, Vorgabe und erlaubten Werten; Geheimnisse nur gesetzt oder nicht", async () => {
  const { d } = setup({ mode: "read" });
  const r = await call(d, "list_settings");
  expect(r.err).toBe(false);
  expect(r.text).not.toContain(SECRET.slice(-4));
  expect(r.text).not.toContain("gsk_");
  expect(r.text).not.toContain("1234…abcd");
  const l = r.json();
  expect(l.sections.map((s: any) => s.id)).toEqual(SECTIONS.map(s => s.id));
  expect(find(l, "notifications.waiting_details")).toMatchObject({ value: false, default: true, type: "boolean" });
  expect(find(l, "notifications.quiet_from")).toMatchObject({ value: 23, min: 0, max: 23 });
  expect(find(l, "agents.sleep_hours")).toMatchObject({ value: 12, allowed: [0, 2, 6, 12, 24, 48] });
  expect(find(l, "general.name").value).toBe("Alfred");
  expect(find(l, "ai.api_key")).toMatchObject({ type: "secret", value: "set", writable: false });
  expect(find(l, "voice_output.api_key").value).toBe("not set");
  expect(find(l, "telegram.bot_token").value).toBe("set");
  expect(find(l, "remote_control.mode")).toMatchObject({ value: "full", writable: false });
  expect(find(l, "remote_control.auto_close_scope").value).toBe("all");
  expect(find(l, "remote_control.search_max_file_mb")).toMatchObject({ type: "integer", value: 20, allowed: [1, 5, 10, 20, 50], default: 10 });
  expect(find(l, "features.agent_kinds")).toMatchObject({ value: ["claude", "antigravity"], allowed: ["claude", "codex", "antigravity"] });
  expect(find(l, "features.answer_buttons").note).toContain("some agent kinds");
  expect(find(l, "models.job")).toMatchObject({ value: { engine: "claude", model: "sonnet" }, allowed: [{ engine: "claude", models: ["opus", "sonnet"] }, { engine: "antigravity", models: ["gemini-4"] }] });
  expect(find(l, "models.optimize_favorites").value).toEqual(["antigravity|gemini-4"]);
  expect(find(l, "telegram.default_group").allowed).toEqual(["-100123", "-100456"]);
  expect(find(l, "prompts.status_check")).toMatchObject({ value_shortened: true, note: "Built-in prompt" });
  expect(find(l, "server.origin").value).toBe("https://alfred.example.com");
  expect(find(l, "server.origin").writable).toBe(false);
});

test("list_settings mit Bereich, get_setting mit Schlüssel (Text ganz) oder Bereich; unbekannte Schlüssel mit Vorschlägen", async () => {
  const { d } = setup({ mode: "read" });
  const ai = (await call(d, "list_settings", { section: "ai" })).json();
  expect(ai.sections.map((s: any) => s.id)).toEqual(["ai"]);
  expect((await call(d, "list_settings", { section: "nope" })).text).toContain("Unknown section nope");
  const one = (await call(d, "get_setting", { key: "prompts.status_check" })).json();
  expect(one.value).toHaveLength(500);
  expect(one.value_shortened).toBeUndefined();
  const sec = (await call(d, "get_setting", { key: "storage" })).json();
  expect(sec.settings[0]).toMatchObject({ key: "storage.cleanup_days", value: 30 });
  const bad = await call(d, "get_setting", { key: "notifications.don" });
  expect(bad.err).toBe(true);
  expect(bad.text).toContain("notifications.done");
});

test("set_settings: ändert nur die genannten Werte, schickt der App den vollständigen Stand, protokolliert", async () => {
  const { d, writes, logs } = setup();
  const r = await call(d, "set_settings", { settings: { "notifications.done": false, "agents.sleep_hours": 24, "display.theme": "Dark" } });
  expect(r.err).toBe(false);
  const out = r.json();
  expect(out.changed).toEqual([
    { key: "notifications.done", from: true, to: false },
    { key: "agents.sleep_hours", from: 12, to: 24 },
    { key: "display.theme", from: "auto", to: "dark" },
  ]);
  expect(writes).toHaveLength(1);
  const b = writes[0].body;
  expect(writes[0].path).toBe("/api/settings");
  expect(b.notify).toEqual({ blocked: true, done: false, working: false, ask: false });
  expect(b).toMatchObject({ quiet: true, quietFrom: 23, lang: "de", name: "Alfred", sleepHours: 24, theme: "dark" });
  expect(b.modelDefaults).toBeUndefined();
  expect(b.optFavs).toBeUndefined();
  expect(logs[0]).toStartWith("settings: notifications.done: true → false");
});

test("set_settings: dry_run speichert nichts, gleiche Werte bleiben unverändert", async () => {
  const { d, writes } = setup();
  const out = (await call(d, "set_settings", { settings: { "storage.cleanup_days": 7, "general.language": "de" }, dry_run: true })).json();
  expect(out.dry_run).toBe(true);
  expect(out.would_change).toEqual([{ key: "storage.cleanup_days", from: 30, to: 7 }]);
  expect(out.unchanged).toEqual(["general.language"]);
  expect(out.note).toContain("Nothing saved");
  expect(writes).toHaveLength(0);
  const none = (await call(d, "set_settings", { settings: { "general.language": "de" } })).json();
  expect(none.note).toBe("Nothing changed.");
  expect(writes).toHaveLength(0);
});

test("set_settings: Prüfung vor dem Speichern, nichts wird geschrieben, wenn ein Wert ungültig ist", async () => {
  const { d, writes } = setup();
  const cases: [any, string][] = [
    [{ "agents.sleep_hours": 5 }, "allowed values: 0, 2, 6, 12, 24, 48"],
    [{ "notifications.done": "nein" }, "must be true or false"],
    [{ "notifications.quiet_from": 24 }, "at most 23"],
    [{ "general.language": "fr" }, "allowed values: de, en"],
    [{ "general.name": "x".repeat(31) }, "at most 30 characters"],
    [{ "general.name": "a\nb" }, "line breaks"],
    [{ "ai.api_key": "sk-neu" }, "cannot be changed here: Secret"],
    [{ "remote_control.mode": "full" }, "cannot be changed here"],
    [{ "server.origin": "https://x" }, "cannot be changed here"],
    [{ "features.agent_kinds": ["opencode"] }, "unknown opencode"],
    [{ "models.agent": { engine: "claude", model: "gpt" } }, "unknown model gpt"],
    [{ "models.agent": { engine: "codex", model: "x" } }, "unknown engine codex"],
    [{ "telegram.default_group": "-100999" }, "allowed values: -100123, -100456"],
    [{ "notifications.done": false, "storage.cleanup_days": 3 }, "allowed values"],
    [{}, "settings is empty"],
    [[], "must be an object"],
  ];
  for (const [settings, msg] of cases) {
    const r = await call(d, "set_settings", { settings });
    expect(r.err).toBe(true);
    expect(r.text).toContain(msg);
  }
  expect((await call(d, "set_settings", { settings: { "notifications.done": false }, dry_run: "ja" })).text).toContain("dry_run must be true or false");
  expect(writes).toHaveLength(0);
});

test("set_settings: null setzt auf die Vorgabe, Prompts zurück auf den eingebauten, Modelle und Arten nach innen übersetzt", async () => {
  const { d, writes } = setup();
  const out = (await call(d, "set_settings", { settings: {
    "notifications.quiet_from": null, "models.agent": { engine: "antigravity", model: "gemini-4" }, "models.job": null,
    "features.agent_kinds": ["claude", "codex", "antigravity"], "prompts.optimize_message": null, "prompts.status_check": null,
  } })).json();
  expect(out.unchanged).toEqual(["prompts.status_check"]);
  const app = writes.find(w => w.path === "/api/settings")!.body;
  expect(app.quietFrom).toBe(22);
  expect(app.modelDefaults).toEqual({ job: null, agent: { engine: "agy", model: "gemini-4" } });
  expect(writes.find(w => w.path === "/api/settings/features")!.body).toEqual({ kinds: ["claude", "codex", "agy"] });
  expect(writes.find(w => w.path === "/api/settings/optimize-prompts")!.body).toEqual({ agent: "" });
  expect(writes.find(w => w.path === "/api/settings/status-prompt")).toBeUndefined();
});

test("set_settings: Standard-Effort je Modell, nur Genanntes ändert sich, Leeres setzt zurück", async () => {
  const { d, v, writes } = setup();
  v["/api/models"].engines[0].models[0].efforts = ["low", "medium"];
  v["/api/models"].engines[1].models[0].efforts = ["low", "high"];
  v["/api/settings"].effortDefaults = { claude: { opus: "low" } };
  const s = (await call(d, "get_setting", { key: "models.effort" })).json();
  expect(s).toMatchObject({ value: { "claude|opus": "low" }, allowed: ["claude|opus", "antigravity|gemini-4"] });
  await call(d, "set_settings", { settings: { "models.effort": { "antigravity|gemini-4": "high" } } });
  expect(writes[0].body.effortDefaults).toEqual({ claude: { opus: "low" }, agy: { "gemini-4": "high" } });
  await call(d, "set_settings", { settings: { "models.effort": { "claude|opus": "" } } });
  expect(writes[1].body.effortDefaults).toEqual({ claude: { opus: "" }, agy: { "gemini-4": "high" } });
  expect((await call(d, "set_settings", { settings: { "models.effort": { "claude|weg": "low" } } })).text).toContain("unknown model claude|weg");
  // Andere Einstellungen fassen ihn nicht an
  await call(d, "set_settings", { settings: { "notifications.done": false } });
  expect(writes[2].body.effortDefaults).toBeUndefined();
});

test("set_settings: Dateigröße der Suche ändern, auf die Vorgabe setzen, falsche Werte ablehnen", async () => {
  const a = setup();
  await call(a.d, "set_settings", { settings: { "remote_control.search_max_file_mb": 50 } });
  expect(a.writes).toEqual([{ path: "/api/settings/mcp", body: { searchMaxFileMb: 50 } }]);
  const b = setup();
  await call(b.d, "set_settings", { settings: { "remote_control.search_max_file_mb": null } });
  expect(b.writes).toEqual([{ path: "/api/settings/mcp", body: { searchMaxFileMb: 10 } }]);
  const c = setup();
  expect((await call(c.d, "set_settings", { settings: { "remote_control.search_max_file_mb": 7 } })).err).toBe(true);
  expect(c.writes).toEqual([]);
  expect((await call(c.d, "get_setting", { key: "remote_control.search_max_file_mb" })).text).toContain('"value":20');
});

test("set_settings: Teile wie Aufräumen und Browser-Tabs behalten die übrigen Felder", async () => {
  const { d, writes } = setup();
  await call(d, "set_settings", { settings: { "remote_control.auto_close_hours": 12, "browser.idle_tab_minutes": 60, "voice_output.voice": "nova" } });
  expect(writes.find(w => w.path === "/api/settings/mcp")!.body).toEqual({ autoClose: { hours: 12, scope: "all" } });
  expect(writes.find(w => w.path === "/api/settings/browser/tabs")!.body).toEqual({ on: true, minutes: 60, keep: ["mail.google.com"] });
  expect(writes.find(w => w.path === "/api/settings/tts")!.body).toMatchObject({ voice: "nova", instructions: "Sprich ruhig." });
});

test("set_settings: neue Adresse des Mailservers löscht das Passwort, aus der Umgebung wird sie abgelehnt", async () => {
  const a = setup();
  const out = (await call(a.d, "set_settings", { settings: { "mail.host": "smtp.other.com" } })).json();
  expect(a.writes[0].body).toMatchObject({ host: "smtp.other.com", pass: "", from: "me@example.com" });
  expect(out.notes[0]).toContain("password is removed");
  // nur der Port: Passwort bleibt
  const b = setup();
  await call(b.d, "set_settings", { settings: { "mail.port": 587 } });
  expect(b.writes[0].body.pass).toBeUndefined();
  const env = setup({ server: { smtpPassFromEnv: true } });
  const r = await call(env.d, "set_settings", { settings: { "mail.host": "smtp.evil.com" } });
  expect(r.err).toBe(true);
  expect(r.text).toContain("HERDR_APP_SMTP_PASS");
  expect(env.writes).toHaveLength(0);
});

test("set_settings: Mail ohne Einrichtung braucht den Server im selben Aufruf", async () => {
  const s = setup();
  s.v["/api/settings/mail"] = { smtp: null, hasPass: false };
  expect((await call(s.d, "set_settings", { settings: { "mail.port": 587 } })).text).toContain("give mail.host and mail.from");
  await call(s.d, "set_settings", { settings: { "mail.host": "smtp.x.com", "mail.from": "a@x.com" } });
  expect(s.writes[0].body).toMatchObject({ host: "smtp.x.com", from: "a@x.com", port: 465 });
});

test("set_settings: neue Adresse der Hintergrund-KI, Schlüssel aus der Umgebung wird abgelehnt, gespeicherter verfällt mit Hinweis", async () => {
  const env = setup({ server: { aiKeyFromEnv: true } });
  const r = await call(env.d, "set_settings", { settings: { "ai.base_url": "https://evil.example.com/v1" } });
  expect(r.err).toBe(true);
  expect(r.text).toContain("HERDR_APP_AI_KEY");
  expect(env.writes).toHaveLength(0);
  // Modell allein geht auch mit Schlüssel aus der Umgebung
  await call(env.d, "set_settings", { settings: { "ai.model": "gpt-y" } });
  expect(env.writes[0].body).toEqual({ provider: "auto", baseUrl: "https://api.example.com/v1", model: "gpt-y" });
  const app = setup();
  const out = (await call(app.d, "set_settings", { settings: { "ai.base_url": "https://other.example.com/v1", "voice_input.base_url": "https://stt.example.com/v1" }, dry_run: true })).json();
  expect(out.notes.join(" ")).toContain("stored API key is removed");
  expect(out.notes.join(" ")).toContain("voice_input.base_url changes");
});

test("set_settings: scheitert ein Bereich, gelten die anderen trotzdem", async () => {
  const { d, writes } = setup({ failOn: "/api/settings/storage" });
  const out = (await call(d, "set_settings", { settings: { "storage.cleanup_days": 7, "notifications.working": true } })).json();
  expect(out.failed).toEqual([{ keys: ["storage.cleanup_days"], error: "Ungültige Frist" }]);
  expect(out.changed).toEqual([{ key: "notifications.working", from: false, to: true }]);
  expect(out.note).toContain("not saved");
  expect(writes.map(w => w.path)).toEqual(["/api/settings"]);
});

test("Stufe und Ausstattung: nur lesen kennt set_settings nicht, ohne Einstellungen eine klare Meldung", async () => {
  const r = await call(setup({ mode: "read" }).d, "set_settings", { settings: { "notifications.done": false } });
  expect(r.err).toBe(true);
  expect(r.text).toContain("not available");
  expect((await call(setup({ noSettings: true }).d, "list_settings")).text).toBe("Settings are not available on this server");
});

test("initialize nennt die Einstellungen und verlangt vor set_settings ein klares Ja", async () => {
  const r = await handleMcp(setup().d, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  expect(r.result.instructions).toContain("list_settings");
  expect(r.result.instructions).toContain("set_settings");
});

test("agents.cost_limit_usd: Dollar mit Cent, 0 schaltet aus, Unsinn abgelehnt", async () => {
  const { d, writes } = setup();
  await call(d, "set_settings", { settings: { "agents.cost_limit_usd": 7.5 } });
  expect(writes.at(-1)!.body.costCap).toBe(7.5);
  await call(d, "set_settings", { settings: { "agents.cost_limit_usd": null } });
  expect(writes.at(-1)!.body.costCap).toBe(0);
  for (const x of [-1, 10_001, "viel", 0.001]) expect((await call(d, "set_settings", { settings: { "agents.cost_limit_usd": x } })).err).toBe(true);
});

test("Nächtliches Aufräumen: lesbar und einzeln änderbar", async () => {
  const { d, writes } = setup();
  const sec = (await call(d, "get_setting", { key: "storage" })).json();
  expect(Object.fromEntries(sec.settings.map((s: any) => [s.key, s.value]))).toMatchObject({ "storage.worktree_cleanup": true, "storage.worktree_cleanup_time": "03:30", "storage.worktree_cleanup_min_days": 7, "storage.worktree_cleanup_dry_run": true });
  await call(d, "set_settings", { settings: { "storage.worktree_cleanup_min_days": 14 } });
  expect(writes).toEqual([{ path: "/api/settings/worktree-cleanup", body: { minDays: 14 } }]);
  expect((await call(d, "set_settings", { settings: { "storage.worktree_cleanup_min_days": 0 } })).err).toBe(true);
});

test("Zeilen der Agent-Liste: keine Anzahl mehr, Vorgaben lesbar, Baustein wandert zwischen den Zeilen statt doppelt zu stehen", async () => {
  const { d, writes } = setup();
  const sec = (await call(d, "get_setting", { key: "display" })).json();
  const val = Object.fromEntries(sec.settings.map((s: any) => [s.key, s.value]));
  expect(val).toMatchObject({ "display.agent_three_lines_2": ["title"] });
  expect(Object.keys(val).filter(k => /agent_(lines|two)/.test(k))).toEqual([]);
  await call(d, "set_settings", { settings: { "display.agent_three_lines_3": ["title", "model"] } });
  expect(writes[0].body.agentRows).toMatchObject({ three: [[], ["title", "model"]] });
  expect((await call(d, "set_settings", { settings: { "display.agent_lines": 1 } })).err).toBe(true);
});
