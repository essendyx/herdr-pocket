// Neues Projekt samt Auftrag, Ende zu Ende: echter Server, Fernsteuerung über /mcp mit lokalem Anmeldeserver, dahinter ein
// nachgebildetes herdr. Dessen Agents fragen nach dem Ordner-Vertrauen wie die echten (nachgemessen mit Claude Code 2.1.358
// und Codex 0.174): Claude erbt es vom Elternordner nur ohne eigenes Git, Codex fragt bei jedem Git-Repo.
import { test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { generateKeyPair, exportJWK, SignJWT } from "jose";

const home = realpathSync(mkdtempSync(join(tmpdir(), "neuproj-"))), src = join(home, "src"), state = join(home, "state"), sock = join(home, "h.sock");
const shot = (n: string) => readFileSync(join(import.meta.dir, "fixtures", n), "utf8");
type Pane = { pane_id: string; tab_id: string; workspace_id: string; cwd: string; agent?: string; agent_status?: string; screen: string };
const panes: Pane[] = [], spaces: { workspace_id: string; label: string; number: number }[] = [];
const asked: string[] = [], keys: string[] = [], prompts: { cwd: string; text: string }[] = [], lost: string[] = [];

function trusted(kind: string, dir: string): boolean {
  const git = existsSync(join(dir, ".git"));
  if (kind === "claude") {
    let p: any = {}; try { p = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8")).projects || {}; } catch {}
    if (p[dir]?.hasTrustDialogAccepted) return true;
    for (let d = dirname(dir); !git && d !== "/"; d = dirname(d)) if (p[d]?.hasTrustDialogAccepted) return true;
    return false;
  }
  if (kind === "codex") { if (!git) return true; try { return (Bun.TOML.parse(readFileSync(join(home, ".codex", "config.toml"), "utf8")) as any).projects[dir].trust_level === "trusted"; } catch { return false; } }
  return true;
}
function herdr(m: string, p: any): any {
  const pane = panes.find(x => x.pane_id === (p.pane_id || p.target));
  const open = (cwd: string, ws: string) => { const n = panes.length + 1; panes.push({ pane_id: ws + ":p" + n, tab_id: ws + ":t" + n, workspace_id: ws, cwd, screen: "$ " }); return { tab_id: ws + ":t" + n }; };
  switch (m) {
    case "pane.list": return { panes };
    case "workspace.list": return { workspaces: spaces };
    case "workspace.create": { const id = "w" + (spaces.length + 1); spaces.push({ workspace_id: id, label: p.label, number: spaces.length + 1 }); return { workspace: { workspace_id: id }, tab: open(p.cwd, id) }; }
    case "tab.create": return { tab: open(p.cwd, p.workspace_id) };
    case "agent.start": {
      const ok = trusted(p.kind, pane!.cwd);
      if (!ok) asked.push(p.kind + " " + pane!.cwd);
      Object.assign(pane!, { agent: p.kind, agent_status: ok ? "idle" : "blocked", screen: ok ? "" : p.kind === "codex" ? shot("dialogs/cx-trust.txt") : shot("screens/screen-trust-2.1.358.txt").replace("/home/alex/src/neu", pane!.cwd) });
      return {};
    }
    case "agent.get": return { agent: { agent_status: pane!.agent_status, interactive_ready: pane!.agent_status === "idle" } };
    case "agent.prompt": if (pane!.agent_status === "blocked") lost.push(p.text); else prompts.push({ cwd: pane!.cwd, text: p.text }); return {};
    case "pane.read": return { read: { text: pane?.screen || "" }, text: pane?.screen || "" };
    case "pane.get": return { pane };
    case "pane.send_input": (pane as any).typed = ((pane as any).typed || "") + p.text; return {};
    case "pane.send_keys":
      keys.push(pane!.cwd + " " + p.keys.join(" "));
      if (pane!.agent_status === "idle" && p.keys.includes("enter") && (pane as any).typed) { prompts.push({ cwd: pane!.cwd, text: (pane as any).typed }); (pane as any).typed = ""; }
      return {};
  }
  return {};
}

let idp: any, hsrv: any, app: any, base = "", token = "", log = "";
beforeAll(async () => {
  for (const d of [src, state, join(home, ".config")]) mkdirSync(d, { recursive: true });
  // Wie im Alltag: der Ordner mit den Projekten ist vertraut, das reicht bei Git-Projekten aber nicht
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true }));
  writeFileSync(join(state, "features.json"), JSON.stringify({ kinds: ["claude", "codex"], telegram: false, mail: false, gh: false, browser: false, agentTips: false }));
  writeFileSync(join(state, "mcp.json"), JSON.stringify({ mode: "full" }));
  hsrv = Bun.listen<{ buf: string }>({ unix: sock, socket: {
    open(s) { s.data = { buf: "" }; },
    data(s, c) {
      s.data.buf += c.toString();
      const nl = s.data.buf.indexOf("\n"); if (nl < 0) return;
      const q = JSON.parse(s.data.buf.slice(0, nl)); s.data.buf = "";
      let out: any; try { out = { id: q.id, result: herdr(q.method, q.params) }; } catch (e: any) { out = { id: q.id, error: { code: "error", message: String(e?.message || e) } }; }
      s.write(JSON.stringify(out) + "\n");
    },
  } });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k", alg: "RS256", use: "sig" };
  idp = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: r => Response.json(r.url.endsWith("/jwks") ? { keys: [jwk] } : { issuer: iss(), jwks_uri: iss() + "/jwks", authorization_endpoint: iss() + "/a", token_endpoint: iss() + "/t" }) });
  const iss = () => "http://127.0.0.1:" + idp.port;
  const aud = "https://mcp.example.com/mcp";
  token = await new SignJWT({ scope: "alfred:read alfred:write" }).setProtectedHeader({ alg: "RS256", kid: "k" }).setIssuer(iss()).setAudience(aud).setSubject("u").setIssuedAt().setExpirationTime("10m").sign(privateKey);
  const free = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() }), port = free.port; await free.stop(true);
  base = "http://127.0.0.1:" + port;
  app = Bun.spawn([process.execPath, join(import.meta.dir, "../server/main.ts")], { cwd: home, stdout: "pipe", stderr: "pipe", env: {
    PATH: "/usr/bin:/bin", HOME: home, HOST: "127.0.0.1", PORT: String(port), HERDR_APP_DEV: "1", HERDR_APP_STATE: state, HERDR_APP_PROJECTS: src, HERDR_SOCKET: sock,
    HERDR_APP_MCP_URL: aud, HERDR_APP_MCP_OIDC_ISSUER: iss(), HERDR_APP_MCP_OIDC_AUDIENCE: aud } });
  for (const s of [app.stdout, app.stderr]) void (async () => { for await (const c of s) log += new TextDecoder().decode(c); })();
  for (let i = 0; i < 100; i++) { if (await fetch(base + "/api/health").then(async r => (await r.json() as any).herdr, () => false)) return; await Bun.sleep(100); }
  throw new Error("Server startet nicht: " + log);
}, 20000);
afterAll(async () => { app?.kill(); await app?.exited; hsrv?.stop(true); idp?.stop(true); rmSync(home, { recursive: true, force: true }); });

async function mcp(name: string, args: any) {
  const r = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + token }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const t = await r.text(), d: any = JSON.parse(t.startsWith("{") ? t : t.split("\n").filter(l => l.startsWith("data:")).pop()!.slice(5));
  if (!d.result || d.result.isError) throw new Error(t);
  return JSON.parse(d.result.content[0].text);
}
const LONG = "Baue eine kleine App.\n\n" + Array.from({ length: 60 }, (_, i) => (i + 1) + ". Punkt mit Umlauten äöü und \"Zeichen\"").join("\n");

for (const kind of ["claude", "codex"]) test("Fernsteuerung, " + kind + ": neues Projekt mit git init und Auftrag läuft ohne Rückfrage los, der Auftrag kommt vollständig an", async () => {
  const project = "neu-" + kind, dir = join(src, project);
  await mcp("create_project", { name: project, git_init: true });
  const r = await mcp("start_agent", { project, kind, prompt: LONG });
  expect(asked.filter(a => a.endsWith(dir))).toEqual([]);
  expect(r.first_message).toBe("sent");
  expect(prompts.filter(p => p.cwd === dir).map(p => p.text)).toEqual([LONG]);
}, 30000);

test("App: neues Projekt mit Auftrag läuft ohne Rückfrage los", async () => {
  const r = await fetch(base + "/api/agents", { method: "POST", headers: { "content-type": "application/json", origin: base, "x-herdr-app": "1" }, body: JSON.stringify({ agent: "claude", newProject: "app-neu", project: "app-neu", mode: "auto", model: "opus", effort: "high", prompt: LONG }) });
  expect(r.status).toBe(200);
  const dir = join(src, "app-neu");
  expect(asked.filter(a => a.endsWith(dir))).toEqual([]);
  expect(prompts.filter(p => p.cwd === dir).map(p => p.text)).toEqual([LONG]);
}, 30000);

test("Bestehendes Projekt: die Abfrage bleibt, die App beantwortet sie nicht, der Auftrag wartet", async () => {
  const dir = join(src, "fremd"); mkdirSync(join(dir, ".git"), { recursive: true });
  const r = await mcp("start_agent", { project: "fremd", kind: "claude", prompt: "Hallo" });
  expect(asked).toContain("claude " + dir);
  expect(r.first_message).toBe("queued");
  await Bun.sleep(2500);
  expect(keys.filter(k => k.startsWith(dir + " "))).toEqual([]);
  expect(lost).toEqual([]);
}, 30000);
