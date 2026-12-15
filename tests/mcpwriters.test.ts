import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { entryFor, applyServer, removeServer, takeOver, importClaude } from "../server/mcpwriters.ts";
import { writeSecretHeaders, readSecretHeaders, readSecretEnv, type McpServer } from "../server/mcpservers.ts";
import type { Run } from "../server/browserctl.ts";

const L = "/home/u/.local/bin/herdr-mcp-bridge";
let home = "", state = "";
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "mw-")); state = mkdtempSync(join(tmpdir(), "mws-")); });
const S = (o: Partial<McpServer> = {}): McpServer => ({ name: "obsidian", type: "remote", url: "http://192.0.2.1/mcp", agents: { claude: true, codex: true, opencode: true, agy: true }, managed: {}, ...o });

function fakeRun(answers: Record<string, { code?: number; out: string }[] | { code?: number; out: string }>) {
  const calls: string[][] = [];
  const run: Run = async cmd => {
    calls.push(cmd);
    const k = Object.keys(answers).filter(k => cmd.join(" ").startsWith(k)).sort((a, b) => b.length - a.length)[0];
    if (!k) return { code: 1, out: "unbekannt" };
    const a = answers[k];
    const x = Array.isArray(a) ? (a.length > 1 ? a.shift()! : a[0]) : a;
    return { code: x.code ?? 0, out: x.out };
  };
  return { run, calls };
}
const noRun: Run = async () => { throw new Error("kein Befehl erwartet"); };
const ocFile = () => join(home, ".config/opencode/opencode.json");
const agFile = () => join(home, ".gemini/config/mcp_config.json");
function put(f: string, v: string, mode = 0o600) { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, v, { mode }); }

test("entryFor: entfernt über den Starter, lokal direkt oder mit --local", () => {
  expect(entryFor(S(), L)).toEqual({ command: L, args: ["obsidian"] });
  expect(entryFor(S({ name: "rea", type: "local", command: "rea", args: ["mcp"], env: { A: "1" } }), L)).toEqual({ command: "rea", args: ["mcp"], env: { A: "1" } });
  expect(entryFor(S({ name: "rea", type: "local", command: "rea", args: ["mcp"], secretEnv: ["K"] }), L)).toEqual({ command: L, args: ["--local", "rea"] });
});

test("opencode: neuer Eintrag, Rest der Datei bleibt, Rechte bleiben", async () => {
  put(ocFile(), JSON.stringify({ model: "x", mcp: { anderer: { type: "local", command: ["a"] } } }));
  const s = S();
  expect(await applyServer(noRun, home, "opencode", s, L)).toBe("eingetragen");
  const j = JSON.parse(readFileSync(ocFile(), "utf8"));
  expect(j.model).toBe("x");
  expect(j.mcp.anderer).toEqual({ type: "local", command: ["a"] });
  expect(j.mcp.obsidian).toEqual({ type: "local", command: [L, "obsidian"], enabled: true });
  expect(statSync(ocFile()).mode & 0o777).toBe(0o600);
  expect(s.managed.opencode).toBe(true);
});

test("Antigravity: Eintrag in mcpServers, Datei fehlt vorher", async () => {
  expect(await applyServer(noRun, home, "agy", S(), L)).toBe("eingetragen");
  expect(JSON.parse(readFileSync(agFile(), "utf8")).mcpServers.obsidian).toEqual({ command: L, args: ["obsidian"] });
});

test("fremder Eintrag gleichen Namens: belegt, Datei byteweise gleich", async () => {
  const raw = JSON.stringify({ mcpServers: { obsidian: { command: "fremd" } } });
  put(agFile(), raw);
  expect(await applyServer(noRun, home, "agy", S(), L)).toBe("belegt");
  expect(readFileSync(agFile(), "utf8")).toBe(raw);
});

test("ungültiges JSON oder Kommentare: fehler, Datei unverändert", async () => {
  for (const raw of ["{kaputt", '{ // Kommentar\n "mcp": {} }']) {
    put(ocFile(), raw);
    expect(await applyServer(noRun, home, "opencode", S(), L)).toBe("fehler");
    expect(readFileSync(ocFile(), "utf8")).toBe(raw);
  }
});

test("takeOver ersetzt fremden Eintrag nach Sicherung", async () => {
  put(agFile(), JSON.stringify({ mcpServers: { obsidian: { command: "fremd" } } }));
  const s = S();
  expect(await takeOver(noRun, home, "agy", s, L)).toBe("eingetragen");
  expect(JSON.parse(readFileSync(agFile(), "utf8")).mcpServers.obsidian.command).toBe(L);
  expect(readdirSync(join(home, ".gemini/config")).some(f => f.startsWith("mcp_config.json.bak-herdr-"))).toBe(true);
  expect(s.managed.agy).toBe(true);
});

test("Claude: add und get, Token nie in den Befehlen", async () => {
  writeSecretHeaders(state, "obsidian", { Authorization: "Bearer geheim" });
  const { run, calls } = fakeRun({ "claude mcp add": { out: "ok" }, "claude mcp get obsidian": { out: "obsidian:\n  Command: " + L + "\n  Args: obsidian\n" } });
  expect(await applyServer(run, home, "claude", S(), L)).toBe("eingetragen");
  expect(calls.map(c => c.join(" "))).toEqual(["claude mcp add --scope user obsidian -- " + L + " obsidian", "claude mcp get obsidian"]);
  expect(JSON.stringify(calls)).not.toContain("geheim");
});

test("Claude: eigener Eintrag wird ersetzt, bei Fehler alter Eintrag zurück", async () => {
  put(join(home, ".claude.json"), JSON.stringify({ mcpServers: { obsidian: { type: "stdio", command: "/alt/uv", args: ["run", "x"], env: { A: "1" } } } }));
  const s = S({ managed: { claude: true } });
  const { run, calls } = fakeRun({ "claude mcp remove": { out: "" }, "claude mcp add": { out: "" }, "claude mcp get obsidian": { code: 1, out: "No MCP server" } });
  expect(await applyServer(run, home, "claude", s, L)).toBe("fehler");
  const j = calls.map(c => c.join(" "));
  expect(j[0]).toBe("claude mcp remove --scope user obsidian");
  expect(j).toContain("claude mcp add --scope user obsidian -e A=1 -- /alt/uv run x");
});

test("Claude: fremder Eintrag in ~/.claude.json gilt als belegt", async () => {
  put(join(home, ".claude.json"), JSON.stringify({ mcpServers: { obsidian: { command: "x" } } }));
  expect(await applyServer(noRun, home, "claude", S(), L)).toBe("belegt");
});

test("Codex: add mit --env, Prüfung per get --json", async () => {
  const s = S({ name: "rea", type: "local", command: "rea", args: ["mcp"], env: { A: "1" } });
  const { run, calls } = fakeRun({ "codex mcp get rea --json": [{ code: 1, out: "Error: No MCP server" }, { out: JSON.stringify({ name: "rea", enabled: true, transport: { type: "stdio", command: "rea", args: ["mcp"] } }) }], "codex mcp add": { out: "" } });
  expect(await applyServer(run, home, "codex", s, L)).toBe("eingetragen");
  expect(calls.map(c => c.join(" "))).toContain("codex mcp add rea --env A=1 -- rea mcp");
});

test("removeServer lässt fremde Einträge stehen und entfernt eigene", async () => {
  const raw = JSON.stringify({ mcpServers: { obsidian: { command: "fremd" } } });
  put(agFile(), raw);
  await removeServer(noRun, home, "agy", S());
  expect(readFileSync(agFile(), "utf8")).toBe(raw);
  const s = S({ managed: { agy: true } });
  await removeServer(noRun, home, "agy", s);
  expect(JSON.parse(readFileSync(agFile(), "utf8")).mcpServers.obsidian).toBeUndefined();
  expect(s.managed.agy).toBeUndefined();
});

test("importClaude: Standby-Proxy und http als entfernt, Kopfzeilen nach mcp-secrets, browser wie jeder andere", async () => {
  const hf = join(home, "hdr"); writeFileSync(hf, "Authorization: Bearer abc\n");
  put(join(home, ".claude.json"), JSON.stringify({ mcpServers: {
    obsidian: { type: "stdio", command: "/u/uv", args: ["run", "--script", "/x/mcp_standby_proxy.py", "--name", "obsidian", "--url", "http://192.0.2.12:8092/mcp", "--header-file", hf] },
    web: { type: "http", url: "https://x.example/mcp", headers: { Authorization: "Bearer xyz" } },
    rea: { type: "stdio", command: "/n/node", args: ["/r/rea", "mcp"], env: {} },
    browser: { type: "stdio", command: "npx", args: ["@playwright/mcp"] },
  } }));
  const list = await importClaude(home, state);
  expect(list.map(s => s.name).sort()).toEqual(["browser", "obsidian", "rea", "web"]);
  expect(list.find(s => s.name === "obsidian")).toMatchObject({ type: "remote", url: "http://192.0.2.12:8092/mcp", agents: { claude: true } });
  expect(list.find(s => s.name === "rea")).toMatchObject({ type: "local", command: "/n/node", args: ["/r/rea", "mcp"] });
  expect(readSecretHeaders(state, "obsidian")).toEqual({ Authorization: "Bearer abc" });
  expect(readSecretHeaders(state, "web")).toEqual({ Authorization: "Bearer xyz" });
});

test("Fix: Claude-Rücksprung für http-Einträge mit Kopfzeilen", async () => {
  put(join(home, ".claude.json"), JSON.stringify({ mcpServers: { obsidian: { type: "http", url: "https://x.example/mcp", headers: { Authorization: "Bearer alt" } } } }));
  const s = S({ managed: { claude: true } });
  const { run, calls } = fakeRun({ "claude mcp remove": { out: "" }, "claude mcp add": { out: "" }, "claude mcp get obsidian": { code: 1, out: "No MCP server" } });
  expect(await applyServer(run, home, "claude", s, L, state)).toBe("fehler");
  expect(calls.map(c => c.join(" "))).toContain("claude mcp add --scope user --transport http obsidian https://x.example/mcp -H Authorization: Bearer alt");
});

test("Fix: Codex-Rücksprung für url-Einträge", async () => {
  const s = S({ managed: { codex: true } });
  const { run, calls } = fakeRun({ "codex mcp get obsidian --json": [{ out: JSON.stringify({ name: "obsidian", transport: { type: "streamable_http", url: "https://x.example/mcp" } }) }, { out: JSON.stringify({ name: "obsidian", transport: { type: "streamable_http", url: "https://x.example/mcp" } }) }, { out: JSON.stringify({ name: "obsidian", transport: { type: "streamable_http", url: "https://x.example/mcp" } }) }, { code: 1, out: "nein" }], "codex mcp remove": { out: "" }, "codex mcp add": { out: "" } });
  expect(await applyServer(run, home, "codex", s, L, state)).toBe("fehler");
  expect(calls.map(c => c.join(" "))).toContain("codex mcp add obsidian --url https://x.example/mcp");
});

test("Fix: Altzustand wird vor dem Ersetzen gesichert (600)", async () => {
  put(join(home, ".claude.json"), JSON.stringify({ mcpServers: { obsidian: { type: "http", url: "https://x.example/mcp", headers: { Authorization: "Bearer alt" } } } }));
  const { run } = fakeRun({ "claude mcp remove": { out: "" }, "claude mcp add": { out: "" }, "claude mcp get obsidian": { out: "obsidian:\n  Command: " + L } });
  expect(await takeOver(run, home, "claude", S(), L, state)).toBe("eingetragen");
  const dir = join(state, "mcp-backup");
  const f = readdirSync(dir).find(x => x.startsWith("claude-obsidian-"))!;
  expect(JSON.parse(readFileSync(join(dir, f), "utf8")).url).toBe("https://x.example/mcp");
  expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600);
});

test("Fix: stimmt der Eintrag schon, wird nichts geschrieben", async () => {
  put(join(home, ".claude.json"), JSON.stringify({ mcpServers: { obsidian: { type: "stdio", command: L, args: ["obsidian"], env: { HERDR_APP_STATE: state } } } }));
  put(ocFile(), JSON.stringify({ mcp: { obsidian: { type: "local", command: [L, "obsidian"], enabled: true, environment: { HERDR_APP_STATE: state } } } }));
  const before = statSync(ocFile()).mtimeMs;
  const s = S({ managed: { claude: true, opencode: true } });
  expect(await applyServer(noRun, home, "claude", s, L, state)).toBe("eingetragen");
  await Bun.sleep(20);
  expect(await applyServer(noRun, home, "opencode", s, L, state)).toBe("eingetragen");
  expect(statSync(ocFile()).mtimeMs).toBe(before);
});

test("Fix: Brücken-Einträge tragen den Zustandsordner mit", () => {
  expect(entryFor(S(), L, "/st")).toEqual({ command: L, args: ["obsidian"], env: { HERDR_APP_STATE: "/st" } });
});

test("Fix: Import legt env als Geheimnis ab, nicht im Klartext", async () => {
  put(join(home, ".claude.json"), JSON.stringify({ mcpServers: { rea: { type: "stdio", command: "rea", args: ["mcp"], env: { API_KEY: "sk-geheim" } } } }));
  const [s] = await importClaude(home, state);
  expect(s.env).toEqual({});
  expect(s.secretEnv).toEqual(["API_KEY"]);
  expect(readSecretEnv(state, "rea")).toEqual({ API_KEY: "sk-geheim" });
});
