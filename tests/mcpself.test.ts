// Der eigene MCP-Server der App bei den Agents: eintragen, wiederherstellen, Fremdes und Abgeschaltetes nicht anfassen
import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { appUrl, selfMcp } from "../server/mcpself.ts";
import { mcpServerRoutes } from "../server/routes/mcpservers.ts";
import type { Run } from "../server/browserctl.ts";
import type { Kind } from "../server/mcpservers.ts";

let home = "", state = "", calls: string[] = [], kinds: Kind[] = [];
const ALL: Kind[] = ["claude", "codex", "agy", "opencode"], CMD = "/u/.local/bin/herdr-mcp";
const F = () => ({ claude: join(home, ".claude.json"), codex: join(home, ".codex/config.toml"), opencode: join(home, ".config/opencode/opencode.json"), agy: join(home, ".gemini/config/mcp_config.json") });
const put = (f: string, t: string) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); };
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const codex = () => (Bun as any).TOML.parse(readFileSync(F().codex, "utf8"));
// claude mcp add/remove/get auf der Datei im Testordner
const run: Run = async cmd => {
  calls.push(cmd.join(" "));
  if (cmd[0] !== "claude") return { code: 1, out: "" };
  const o = existsSync(F().claude) ? json(F().claude) : {}, s = (o.mcpServers ||= {});
  if (cmd[2] === "get") return s[cmd[3]] ? { code: 0, out: "Command: " + s[cmd[3]].command } : { code: 1, out: "" };
  if (cmd[2] === "remove") delete s[cmd[5]];
  if (cmd[2] === "add") {
    const env: any = {}, dd = cmd.indexOf("--"); for (let i = 6; i < dd; i += 2) { const [k, ...r] = cmd[i + 1].split("="); env[k] = r.join("="); }
    s[cmd[5]] = { type: "stdio", command: cmd[dd + 1], args: cmd.slice(dd + 2), env };
  }
  put(F().claude, JSON.stringify(o)); return { code: 0, out: "" };
};
const mk = (o: any = {}) => selfMcp({ home, stateDir: state, run, url: "http://127.0.0.1:7683", kinds: () => kinds, command: () => ({ command: CMD, args: [] }), retryMs: 1, ...o });
const every = (s: string) => Object.fromEntries(kinds.map(k => [k, s]));
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "ms-h-")); state = mkdtempSync(join(tmpdir(), "ms-s-")); calls = []; kinds = [...ALL]; });

test("trägt sich bei allen vier Agent-Arten ein, eigene Einträge bleiben, ein zweiter Lauf ändert nichts", async () => {
  put(F().claude, JSON.stringify({ x: 1, mcpServers: { meins: { command: "a" } } })); put(F().codex, 'model = "m"\n\n[mcp_servers.meins]\ncommand = "a"\n');
  put(F().opencode, JSON.stringify({ mcp: { meins: { type: "local", command: ["a"] } } })); put(F().agy, JSON.stringify({ mcpServers: { meins: { command: "a" } } }));
  const s = mk(); expect(await s.check()).toEqual(every("missing"));
  expect(await s.ensure()).toEqual(every("ok"));
  const env = { HERDR_APP_URL: "http://127.0.0.1:7683", HERDR_APP_STATE: state };
  expect(json(F().claude)).toMatchObject({ x: 1, mcpServers: { meins: { command: "a" }, herdr: { command: CMD, env } } });
  expect(codex()).toMatchObject({ model: "m", mcp_servers: { meins: { command: "a" }, herdr: { command: CMD, env, env_vars: ["HERDR_PANE_ID"] } } });
  expect(json(F().opencode).mcp).toMatchObject({ meins: { command: ["a"] }, herdr: { command: [CMD], environment: env, enabled: true } });
  expect(json(F().agy).mcpServers).toMatchObject({ meins: { command: "a" }, herdr: { command: CMD, env } });
  const before = Object.values(F()).map(f => readFileSync(f, "utf8")); calls = [];
  await s.ensure(); expect(Object.values(F()).map(f => readFileSync(f, "utf8"))).toEqual(before); expect(calls).toEqual([]);
});

test("gelöscht kommt zurück, veraltet wird aktualisiert", async () => {
  const s = mk(); await s.ensure();
  await run(["claude", "mcp", "remove", "--scope", "user", "herdr"]); put(F().codex, 'model = "m"\n'); put(F().opencode, "{}"); put(F().agy, "{}");
  expect(await s.check()).toEqual(every("missing")); expect(await s.ensure()).toEqual(every("ok")); expect(codex().model).toBe("m");
  const n = mk({ url: "http://192.0.2.7:7683" }); expect(await n.ensure()).toEqual(every("ok"));
  for (const t of Object.values(F())) { expect(readFileSync(t, "utf8")).toContain("192.0.2.7"); expect(readFileSync(t, "utf8")).not.toContain("127.0.0.1"); }
});

test("Einträge der Docker-Einrichtung gelten weiter, ohne Neuschreiben", async () => {
  const bun = "/opt/herdr-pocket/bin/herdr-mcp.ts", env = { HERDR_APP_URL: "http://127.0.0.1:7683", HERDR_APP_STATE: state };
  put(F().codex, '# herdr-pocket:herdr:start\n[mcp_servers.herdr]\ncommand = "bun"\nargs = ["' + bun + '"]\nenv = { HERDR_APP_URL = "' + env.HERDR_APP_URL + '", HERDR_APP_STATE = "' + state + '" }\nenv_vars = ["HERDR_PANE_ID"]\n# herdr-pocket:herdr:end\n');
  put(F().opencode, JSON.stringify({ mcp: { herdr: { type: "local", command: ["bun", bun], environment: env, enabled: true } } })); put(F().agy, JSON.stringify({ mcpServers: { herdr: { command: "bun", args: [bun], env, disabled: false } } }));
  put(F().claude, JSON.stringify({ mcpServers: { herdr: { type: "stdio", command: "bun", args: [bun], env } } }));
  const before = Object.values(F()).map(f => readFileSync(f, "utf8"));
  expect(await mk({ command: () => ({ command: "bun", args: [bun] }) }).ensure()).toEqual(every("ok"));
  expect(Object.values(F()).map(f => readFileSync(f, "utf8"))).toEqual(before); expect(calls).toEqual([]);
});

test("fremder Eintrag namens herdr und zweite Installation bleiben unberührt", async () => {
  put(F().claude, JSON.stringify({ mcpServers: { herdr: { command: "eigenes" } } })); put(F().codex, '[mcp_servers.herdr]\ncommand = "eigenes"\n');
  put(F().opencode, JSON.stringify({ mcp: { herdr: { type: "remote", url: "https://example.org" } } })); put(F().agy, JSON.stringify({ mcpServers: { herdr: { command: CMD, env: { HERDR_APP_STATE: "/andere" } } } }));
  const before = Object.values(F()).map(f => readFileSync(f, "utf8")), s = mk();
  expect(await s.ensure()).toEqual(every("taken")); expect(await s.repair()).toEqual(every("taken")); for (const k of ALL) await s.remove(k);
  expect(Object.values(F()).map(f => readFileSync(f, "utf8"))).toEqual(before);
});

test("beim Agent abgeschaltet bleibt aus, erst Reparieren schaltet ein", async () => {
  const s = mk(); await s.ensure();
  put(join(home, ".claude/settings.json"), JSON.stringify({ deniedMcpServers: [{ serverName: "herdr" }] }));
  put(F().codex, readFileSync(F().codex, "utf8").replace("\nargs", "\nenabled = false\nargs"));
  const o = json(F().opencode); o.mcp.herdr.enabled = false; put(F().opencode, JSON.stringify(o)); const a = json(F().agy); a.mcpServers.herdr.disabled = true; put(F().agy, JSON.stringify(a));
  expect(await s.ensure()).toEqual(every("off")); expect(await s.repair()).toEqual(every("ok")); expect(await s.check()).toEqual(every("ok"));
});

test("kaputte Dateien werden nicht überschrieben", async () => {
  put(F().claude, "{kaputt"); put(F().codex, "= kaputt"); put(F().opencode, "{kaputt"); put(F().agy, "{kaputt");
  const r = await mk().ensure(); expect(Object.values(r)).not.toContain("ok");
  expect(Object.values(F()).map(f => readFileSync(f, "utf8"))).toEqual(["{kaputt", "= kaputt", "{kaputt", "{kaputt"]);
});

test("Agent-Art abgewählt oder aufgeräumt: nur der eigene Eintrag geht", async () => {
  const s = mk(); put(F().codex, 'model = "m"\n'); await s.ensure();
  kinds = ["claude", "agy", "opencode"]; await s.ensure(); expect(codex()).toEqual({ model: "m" });
  for (const k of kinds) await s.remove(k); expect(await s.check()).toEqual(every("missing"));
});

test("über die App: Stand abfragen und reparieren", async () => {
  kinds = ["opencode"];
  const api = mcpServerRoutes({ stateDir: state, home, run, launcher: () => "/l", kinds: () => kinds, selfUrls: () => [], appPort: 7683, self: mk() });
  const call = async (m: string, p: string) => { const u = new URL("http://x/api/mcp-servers" + p); return (await api(new Request(u, { method: m }), u))!.json(); };
  expect(await call("GET", "/self")).toEqual({ agents: { opencode: "missing" } }); expect(await call("POST", "/self/repair")).toEqual({ agents: { opencode: "ok" } });
  expect(await call("GET", "")).toMatchObject({ servers: [], self: { agents: { opencode: "ok" }, whatsapp: false } });
  put(F().opencode, "{}"); await api.syncAll(); expect(await call("GET", "/self")).toEqual({ agents: { opencode: "ok" } });
});

test("Adresse der App von diesem Rechner aus", () => {
  expect([undefined, "", "0.0.0.0", "::", "[::]", "192.0.2.1", "::1"].map(h => appUrl(h, 1))).toEqual([...Array(5).fill("http://127.0.0.1:1"), "http://192.0.2.1:1", "http://[::1]:1"]);
});
