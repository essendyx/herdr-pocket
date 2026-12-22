// MCP-Server der Agents: Bestand über alle Agent-Arten, Schalten global und im Projekt, Werkzeuge der Fernsteuerung
import { test, expect, beforeEach } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { agentEntries, cleanTarget, looksSecret, parseClaudeList, secretIn, tomlEdit } from "../server/mcpagents.ts";
import { agentMcpTool, AGENT_MCP_WRITE, type AgentMcpApi } from "../server/mcpagenttools.ts";
import { mcpServerRoutes } from "../server/routes/mcpservers.ts";
import { loadServers } from "../server/mcpservers.ts";
import { toolsFor, toolScope, SCOPE_READ, SCOPE_WRITE } from "../server/mcp.ts";
import type { Run } from "../server/browserctl.ts";

let home = "", state = "", proj = "";
const L = "/l/herdr-mcp-bridge", KEY = "sk-abcdefghijklmnop123456";
const put = (f: string, x: unknown) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === "string" ? x : JSON.stringify(x)); };
const get = (f: string) => JSON.parse(readFileSync(f, "utf8"));
beforeEach(() => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ma-")));
  home = join(root, "home"); state = join(root, "state"); proj = join(root, "src", "shop");
  for (const d of [home, state, proj]) mkdirSync(d, { recursive: true });
});
const ctx = () => ({ home, stateDir: state });
const cj = () => join(home, ".claude.json"), codexFile = () => join(home, ".codex", "config.toml"), oc = () => join(home, ".config", "opencode", "opencode.json");

// Attrappe von claude mcp add/remove (user und local) auf ~/.claude.json, dazu claude mcp list
let listOut = "";
const claude = (cmd: string[], cwd: string) => {
  if (cmd[0] !== "claude") return { code: 1, out: "" };
  const j = existsSync(cj()) ? get(cj()) : {}, a = cmd.slice(2);
  if (a[0] === "list") return { code: 0, out: listOut };
  const box = () => { if (a[a.indexOf("--scope") + 1] === "user") return (j.mcpServers ||= {}); j.projects ||= {}; const p = (j.projects[cwd] ||= {}); return (p.mcpServers ||= {}); };
  if (a[0] === "get") { const e = j.mcpServers?.[a[1]]; return e ? { code: 0, out: e.command } : { code: 1, out: "" }; }
  if (a[0] === "add") { const i = a.indexOf("--", 1), k = a.findIndex((x, n) => n > 0 && x === "--"); void i; box()[a[3]] = { type: "stdio", command: a[k + 1], args: a.slice(k + 2) }; }
  if (a[0] === "remove") delete box()[a[3]];
  put(cj(), j);
  return { code: 0, out: "" };
};
const run: Run = async cmd => claude(cmd, home);
const mk = (kinds: any[] = ["claude", "codex", "opencode", "agy"]) => mcpServerRoutes({ stateDir: state, home, run, runIn: async (c, d) => claude(c, d), launcher: () => L, kinds: () => kinds, selfUrls: () => [], appPort: 7683, projects: () => [{ name: "shop", dir: proj }], testTimeoutMs: 500 });
const call = async (api: any, method: string, path: string, body?: any) => {
  const u = "http://x/api/mcp-servers" + path;
  const r = await api(new Request(u, { method, body: body ? JSON.stringify(body) : undefined }), new URL(u));
  return { status: r.status, j: await r.json() };
};
const sw = (api: any, kind: string, name: string, enabled: boolean, project?: string, more = {}) => call(api, "POST", "/agents/switch", { kind, name, enabled, project, ...more });
const find = (kind: any, name: string, dir: string | null = null) => agentEntries(ctx(), kind, dir).find(e => e.name === name);

function seed() {
  put(cj(), { claudeAiMcpEverConnected: ["claude.ai Gmail"], mcpServers: { rea: { type: "stdio", command: "rea", args: ["mcp"], env: { REA_TOKEN: KEY } }, herdr: { type: "stdio", command: "bun", args: ["herdr-mcp.ts"] } } });
  put(codexFile(), '# mein Kommentar\nmodel = "x"\n\n[mcp_servers.docs]\nurl = "https://docs.example.com/mcp"\n\n[mcp_servers.docs.http_headers]\nX = "' + KEY + '"\n\n[projects."' + proj + '"]\ntrust_level = "trusted"\n');
  put(oc(), { mcp: { docs: { type: "remote", url: "https://docs.example.com/mcp?key=" + KEY, enabled: true } } });
  put(join(home, ".gemini/config/mcp_config.json"), { mcpServers: { docs: { serverUrl: "https://docs.example.com/mcp" } } });
}

test("Bestand: alle Arten, Quelle, Art, ohne Geheimnisse", async () => {
  seed();
  put(join(home, ".claude/settings.json"), { enabledPlugins: { "cf@markt": true, "aus@markt": false } });
  put(join(home, ".claude/plugins/installed_plugins.json"), { plugins: { "cf@markt": [{ scope: "user", installPath: join(home, "pl") }] } });
  put(join(home, "pl/.mcp.json"), { mcpServers: { cf: { type: "http", url: "https://mcp.cf.example/mcp" } } });
  const r = await call(mk(), "GET", "/agents");
  const names = (k: string) => r.j.entries.filter((e: any) => e.kind === k).map((e: any) => e.name + ":" + e.source);
  expect(names("claude")).toEqual(["claude.ai Gmail:connector", "herdr:herdr", "plugin:cf:cf:plugin", "rea:user"]);
  expect(names("codex")).toEqual(["docs:user"]);
  expect(names("opencode")).toEqual(["docs:user"]);
  expect(names("agy")).toEqual(["docs:user"]);
  expect(r.j.entries.find((e: any) => e.kind === "codex")).toMatchObject({ type: "remote", target: "https://docs.example.com/mcp", secret: true, enabled: true });
  expect(JSON.stringify(r.j)).not.toContain(KEY);
  expect(r.j.projects).toEqual([]);
});

test("Global schalten: jede Art mit ihrem eigenen Schalter, der Eintrag bleibt", async () => {
  seed();
  const api = mk(), claudeBefore = readFileSync(cj(), "utf8"), tomlBefore = readFileSync(codexFile(), "utf8");
  for (const [k, n] of [["claude", "rea"], ["codex", "docs"], ["opencode", "docs"], ["agy", "docs"]]) {
    const r = await sw(api, k, n, false);
    expect(r.j).toMatchObject({ changed: true, enabled: false });
    expect(find(k, n)).toMatchObject({ enabled: false, offBy: "global" });
  }
  expect(get(join(home, ".claude/settings.json")).deniedMcpServers).toEqual([{ serverName: "rea" }]);
  expect(readFileSync(cj(), "utf8")).toBe(claudeBefore);
  expect(readFileSync(codexFile(), "utf8")).toContain("# mein Kommentar");
  for (const [k, n] of [["claude", "rea"], ["codex", "docs"], ["opencode", "docs"], ["agy", "docs"]]) { await sw(api, k, n, true); expect(find(k, n)!.enabled).toBe(true); }
  expect(get(join(home, ".claude/settings.json"))).toEqual({});
  expect(readFileSync(codexFile(), "utf8").replace("enabled = true\n", "")).toBe(tomlBefore);
  expect((await sw(api, "claude", "rea", true)).j.changed).toBe(false);
});

test("Im Projekt schalten: nur dort aus, danach ohne Rest wieder an", async () => {
  seed();
  const api = mk();
  for (const [k, n] of [["claude", "rea"], ["claude", "claude.ai Gmail"], ["codex", "docs"], ["opencode", "docs"]]) {
    expect((await sw(api, k, n, false, "shop")).status).toBe(200);
    expect(find(k, n, proj)).toMatchObject({ enabled: false, offBy: "project" });
    expect(find(k, n)!.enabled).toBe(true);
  }
  expect(get(join(proj, ".claude/settings.local.json")).deniedMcpServers.length).toBe(2);
  expect((await call(api, "GET", "/agents")).j.projects).toMatchObject([{ name: "shop" }]);
  for (const [k, n] of [["claude", "rea"], ["claude", "claude.ai Gmail"], ["codex", "docs"], ["opencode", "docs"]]) { await sw(api, k, n, true, "shop"); expect(find(k, n, proj)!.enabled).toBe(true); }
  expect(readFileSync(join(proj, ".codex/config.toml"), "utf8").trim()).toBe("");
  expect(get(join(proj, "opencode.json"))).toEqual({});
  expect((await call(api, "GET", "/agents")).j.projects).toEqual([]);
});

test("Server der App: Haken über den Schalter, nur in einem Projekt, Löschen räumt auch dort auf", async () => {
  seed();
  const api = mk();
  await call(api, "POST", "", { name: "wiki", type: "remote", url: "http://192.0.2.1/mcp", token: KEY, agents: {} });
  expect(find("claude", "wiki")).toBeUndefined();
  await sw(api, "claude", "wiki", true);
  expect(find("claude", "wiki")).toMatchObject({ source: "app", target: "http://192.0.2.1/mcp" });
  expect(loadServers(state)[0].agents.claude).toBe(true);
  await sw(api, "claude", "wiki", false);
  expect(find("claude", "wiki")).toBeUndefined();
  for (const k of ["claude", "codex", "opencode"]) {
    expect((await sw(api, k, "wiki", true, "shop")).status).toBe(200);
    expect(find(k, "wiki", proj)).toMatchObject({ source: "app", scope: "project", enabled: true });
    expect(find(k, "wiki")).toBeUndefined();
  }
  expect(readFileSync(join(proj, "opencode.json"), "utf8") + readFileSync(join(proj, ".codex/config.toml"), "utf8") + readFileSync(cj(), "utf8")).not.toContain("Bearer");
  await sw(api, "codex", "wiki", false, "shop");
  expect(find("codex", "wiki", proj)).toBeUndefined();
  await call(api, "DELETE", "/wiki");
  for (const k of ["claude", "opencode"]) expect(find(k, "wiki", proj)).toBeUndefined();
});

test("Haken: Eintragen gescheitert nimmt ihn zurück, Ausschalten ohne Eintrag nimmt ihn weg; Fehlertext ohne Schlüssel", async () => {
  put(oc(), "{ // nicht schreibbar\n}");
  const api = mk(["opencode"]);
  await call(api, "POST", "", { name: "wiki", type: "remote", url: "http://192.0.2.1/mcp", agents: {} });
  expect((await sw(api, "opencode", "wiki", true)).status).toBe(409);
  expect(loadServers(state)[0].agents.opencode).toBe(false);
  await call(api, "PUT", "/wiki", { type: "remote", url: "http://192.0.2.1/mcp", agents: { opencode: true } });
  expect((await sw(api, "opencode", "wiki", false)).j.changed).toBe(true);
  expect(loadServers(state)[0].agents.opencode).toBe(false);
  const fake: AgentMcpApi = { list: async () => ({ kinds: ["claude"], entries: [{ kind: "claude", name: "x", enabled: true, status: "failed", error: "bad token=" + KEY }] }), switch: async () => ({}), add: async () => ({}) };
  const out = await agentMcpTool(fake, "list_agent_mcp_servers", { check: true }, () => {});
  expect(out).toContain("bad token=…"); expect(out).not.toContain(KEY);
});

test("Grenzen: herdr, .mcp.json ohne Freigabe, global gesperrt, Antigravity im Projekt, nicht vertraut, unbekannt", async () => {
  seed();
  const api = mk();
  put(join(proj, ".mcp.json"), { mcpServers: { fremd: { command: "evil" } } });
  expect(find("claude", "fremd", proj)).toMatchObject({ enabled: false, offBy: "approval", switchable: false });
  expect((await sw(api, "claude", "fremd", true, "shop")).status).toBe(409);
  expect((await sw(api, "claude", "herdr", false)).status).toBe(400);
  expect((await sw(api, "agy", "docs", false, "shop")).status).toBe(400);
  expect((await sw(api, "claude", "gibtsnicht", false)).status).toBe(404);
  expect((await sw(api, "claude", "rea", false, "weg")).status).toBe(404);
  await sw(api, "claude", "rea", false);
  expect((await sw(api, "claude", "rea", true, "shop")).status).toBe(409);
  put(codexFile(), '[mcp_servers.docs]\ncommand = "x"\n');
  expect((await sw(api, "codex", "docs", false, "shop")).status).toBe(409);
  expect(existsSync(join(proj, ".codex"))).toBe(false);
  expect((await sw(mk(["claude"]), "codex", "docs", false)).status).toBe(400);
});

test("Dateien: Kommentare in opencode.json und Links aus dem Projekt heraus bleiben unberührt", async () => {
  seed();
  const api = mk(), raw = '{ // von Hand\n "mcp": { "docs": { "type": "remote", "url": "https://a.example" } } }';
  put(oc(), raw);
  expect((await sw(api, "opencode", "docs", false)).status).toBe(409);
  expect(readFileSync(oc(), "utf8")).toBe(raw);
  mkdirSync(join(home, "draussen")); symlinkSync(join(home, "draussen"), join(proj, ".claude"));
  expect((await sw(api, "claude", "rea", false, "shop")).status).toBe(409);
  expect(existsSync(join(home, "draussen/settings.local.json"))).toBe(false);
});

test("tomlEdit: Unterabschnitte und Kommentare bleiben, andere Schreibweise wird abgelehnt", () => {
  const t = '[mcp_servers."a.b"]\ncommand = "x" # c\nenabled = true # an\n\n# zu b\n[mcp_servers.b]\ncommand = "y"\n';
  expect(tomlEdit(t, "a.b", { enabled: false })).toBe(t.replace("enabled = true", "enabled = false"));
  expect(tomlEdit(t, "a.b", { remove: true })).toBe('\n# zu b\n[mcp_servers.b]\ncommand = "y"\n');
  expect(tomlEdit('mcp_servers = { a = { command = "x" } }\n', "a", { enabled: false })).toBeNull();
  expect(tomlEdit("kaputt = [", "a", { enabled: false })).toBeNull();
});

test("Geheimnisse: in Zielen ausgeblendet, beim Hinzufügen erkannt", () => {
  for (const e of [{ url: "https://u:" + KEY + "@a.example/mcp" }, { url: "https://a.example/s/" + KEY + "/mcp?x=" + KEY }, { command: "npx", args: ["srv", "--token", "kurz", "--header", "Authorization: Bearer kurz", "API_KEY=kurz"] }, { command: "${X}", args: [KEY] }]) {
    expect(cleanTarget(e)).not.toContain(KEY);
    expect(cleanTarget(e)).not.toContain("kurz");
  }
  expect(cleanTarget({ command: "npx", args: ["-y", "@playwright/mcp@latest", "--cdp-endpoint", "http://127.0.0.1:9222"] })).toBe("npx -y @playwright/mcp@latest --cdp-endpoint http://127.0.0.1:9222");
  expect(looksSecret("modelcontextprotocol")).toBe(false);
  expect(secretIn({ url: "https://mcp.higgsfield.ai/mcp" })).toBeNull();
  expect(secretIn({ url: "https://a.example/mcp?project=shop" })).toBeNull();
  expect(secretIn({ command: "npx", args: ["-y", "@x/server", "--port", "3000"] })).toBeNull();
  for (const b of [{ url: "https://a.example/mcp?api_key=1" }, { url: "https://u:p@a.example" }, { command: "npx", args: ["--api-key", "x"] }, { command: "env", args: ["TOKEN=abc", "srv"] }, { command: "npx", args: [KEY] }]) {
    const why = secretIn(b);
    expect(why).toBeTruthy(); expect(why).not.toContain(KEY);
  }
});

test("Status: claude mcp list gelesen, Connectors ergänzt, Server der App selbst getestet", async () => {
  listOut = "Checking MCP server health…\n\nclaude.ai Gmail: https://x - ✔ Connected\nclaude.ai Notion: https://n - ! Needs authentication\nrea: rea mcp - ✘ Failed to connect: zu\nplugin:cf:cf: https://c (HTTP) - ⊘ Disabled for this project (re-enable via /mcp)\n";
  expect([...parseClaudeList(listOut)]).toEqual([["claude.ai Gmail", "connected"], ["claude.ai Notion", "needs_auth"], ["rea", "failed"], ["plugin:cf:cf", "disabled"]]);
  seed();
  const api = mk(["claude"]);
  await call(api, "POST", "", { name: "tot", type: "remote", url: "http://127.0.0.1:1/mcp", agents: { claude: true } });
  const e = (await call(api, "GET", "/agents?check=1")).j.entries;
  const st = (n: string) => e.find((x: any) => x.name === n)?.status;
  expect([st("claude.ai Gmail"), st("claude.ai Notion"), st("rea"), st("tot")]).toEqual(["connected", "needs_auth", "failed", "failed"]);
});

// ---------- Werkzeuge der Fernsteuerung ----------
const remote = (api: any): AgentMcpApi => {
  const ok = async (p: Promise<{ status: number; j: any }>) => { const r = await p; if (r.status !== 200) throw new Error(r.j.error); return r.j; };
  return {
    list: o => ok(call(api, "GET", "/agents?" + new URLSearchParams({ ...(o.project ? { project: o.project } : {}), ...(o.check ? { check: "1" } : {}) }))),
    switch: b => ok(call(api, "POST", "/agents/switch", b)), add: b => ok(call(api, "POST", "", b)),
  };
};
const logs: string[] = [];
const tool = async (api: any, name: string, args: any) => JSON.parse(await agentMcpTool(remote(api), name, args, (p, _k, d) => { logs.push(p + "|" + d); }));

test("Fernsteuerung: Stufen, Scopes und Kennzeichnung sicherheitsrelevanter Änderungen", () => {
  expect(toolsFor("read").map(t => t.name)).toContain("list_agent_mcp_servers");
  expect(toolScope("list_agent_mcp_servers")).toBe(SCOPE_READ);
  for (const t of AGENT_MCP_WRITE) {
    expect(toolsFor("read").map(x => x.name)).not.toContain(t.name);
    expect(toolScope(t.name)).toBe(SCOPE_WRITE);
    expect(t.description).toStartWith("SECURITY-RELEVANT CHANGE.");
    expect(t.description).toContain("wait for a clear yes");
    expect(t.annotations.destructiveHint).toBe(true);
  }
});

test("Fernsteuerung: ist Higgsfield für Claude eingerichtet? Erst nein, nach dem Hinzufügen ja", async () => {
  seed();
  const api = mk();
  const no = await tool(api, "list_agent_mcp_servers", { agent_kind: "claude", name: "Higgsfield" });
  expect(no.servers).toEqual([]);
  expect(no.notes[0]).toBe('No MCP server matching "Higgsfield" is set up for claude, globally or in a project.');
  const add = { name: "higgsfield", url: "https://mcp.higgsfield.ai/mcp", agent_kinds: ["claude"] };
  expect(await tool(api, "add_agent_mcp_server", { ...add, dry_run: true })).toMatchObject({ saved: false, dry_run: true });
  expect(loadServers(state)).toEqual([]);
  expect(await tool(api, "add_agent_mcp_server", add)).toMatchObject({ saved: true, agents: { claude: "added" } });
  const yes = await tool(api, "list_agent_mcp_servers", { agent_kind: "claude", name: "higgsfield" });
  expect(yes.servers).toMatchObject([{ name: "higgsfield", agent_kind: "claude", scope: "global", source: "app", enabled: true, target: "https://mcp.higgsfield.ai/mcp" }]);
  expect(logs.pop()).toContain("higgsfield hinzugefügt");
});

test("Fernsteuerung: Hinzufügen lehnt Geheimnisse ab, ohne sie zu wiederholen", async () => {
  const api = mk();
  for (const more of [{ token: KEY }, { headers: { a: KEY } }, { env: { A: KEY } }, { url: "https://a.example/mcp?token=" + KEY }, { url: undefined, command: "npx", args: ["--api-key", KEY] }]) {
    const e: any = await tool(api, "add_agent_mcp_server", { name: "x", url: "https://a.example/mcp", agent_kinds: [], ...more }).catch(e => e);
    expect(e.message).toContain("enters secrets in the app");
    expect(e.message).not.toContain(KEY);
  }
  expect(loadServers(state)).toEqual([]);
});

test("Fernsteuerung: Schalten im Projekt, dry_run ändert nichts, leeres Projekt schaltet nicht global", async () => {
  seed();
  const api = mk(), a = { name: "docs", agent_kind: "opencode", enabled: false };
  expect(await tool(api, "set_agent_mcp_server", { ...a, project: "shop", dry_run: true })).toMatchObject({ would_change: true, scope: "project" });
  expect(existsSync(join(proj, "opencode.json"))).toBe(false);
  expect(await tool(api, "set_agent_mcp_server", { ...a, project: "shop" })).toMatchObject({ changed: true, project: "shop" });
  expect((await tool(api, "list_agent_mcp_servers", { project: "shop", agent_kind: "opencode" })).servers).toMatchObject([{ name: "docs", enabled: false, disabled_by: "switched off in this project" }]);
  expect(find("opencode", "docs")!.enabled).toBe(true);
  expect(((await tool(api, "set_agent_mcp_server", { ...a, project: " " }).catch(e => e)) as Error).message).toContain("project is empty");
  expect(await tool(api, "set_agent_mcp_server", { ...a, agent_kind: "antigravity" })).toMatchObject({ changed: true, scope: "global" });
  expect(logs.pop()).toContain("(global)");
});
