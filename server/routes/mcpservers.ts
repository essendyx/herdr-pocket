// API der MCP-Server, die die App für die Agents verwaltet (Einstellungen, Abschnitt MCP-Server). Antworten nie mit Token.
// Änderungen laufen nacheinander (eine Kette), damit sich CLI-Aufrufe und Dateischreiben nicht überholen.
import type { Route } from "../route.ts";
import { matchRoute } from "../route.ts";
import { json, fail } from "../http.ts";
import type { Run } from "../browserctl.ts";
import { type Kind, type McpServer, KINDS_MCP, McpServerError, loadServers, saveServers, validateServer, publicView, readSecretHeaders, writeSecretHeaders, writeSecretEnv, serversReadable } from "../mcpservers.ts";
import { applyServer, removeServer, takeOver, inspect, importClaude, claudeNames, type EntryState } from "../mcpwriters.ts";
import { withSession, listTools } from "../mcpclient.ts";

export type McpServerDeps = { stateDir: string; home: string; run: Run; launcher: () => string; kinds: () => Kind[]; selfUrls: () => string[]; appPort: number; localHosts?: () => string[]; fetchFn?: typeof fetch };
type Health = { ok: boolean; tools?: number; error?: string; at: number };

export function mcpServerRoutes(d: McpServerDeps): Route & { syncAll(): Promise<void> } {
  const health = new Map<string, Health>();
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const kinds = () => d.kinds().filter(k => KINDS_MCP.includes(k));
  const ctx = (editing?: string) => ({ existing: loadServers(d.stateDir), selfUrls: d.selfUrls(), appPort: d.appPort, editing, localHosts: d.localHosts ? d.localHosts() : [] });
  const BROKEN = "mcp-servers.json ist beschädigt, bitte prüfen";

  // Einträge eines Servers an seine Schalter angleichen (nur eingeschaltete Agent-Arten, fremde Einträge bleiben)
  async function reconcile(s: McpServer): Promise<Partial<Record<Kind, EntryState>>> {
    const out: Partial<Record<Kind, EntryState>> = {};
    for (const k of kinds()) {
      if (s.agents[k]) out[k] = await applyServer(d.run, d.home, k, s, d.launcher(), d.stateDir);
      else if (s.managed[k]) { await removeServer(d.run, d.home, k, s); out[k] = "fehlt"; }
    }
    return out;
  }
  async function syncAll() {
    await serial(async () => {
      if (!serversReadable(d.stateDir)) { console.error("MCP-Server: " + BROKEN); return; }
      const list = loadServers(d.stateDir);
      for (const s of list) await reconcile(s);
      saveServers(d.stateDir, list);
    });
  }
  async function check(s: McpServer): Promise<Health> {
    let h: Health;
    if (s.type !== "remote" || !s.url) h = { ok: true, at: Date.now() };
    else try {
      const n = await withSession({ url: s.url, headers: readSecretHeaders(d.stateDir, s.name) }, async call => (await listTools(call, 10_000)).length, d.fetchFn);
      h = { ok: true, tools: n, at: Date.now() };
    } catch (e: any) { h = { ok: false, error: String(e?.message || e).slice(0, 200), at: Date.now() }; }
    health.set(s.name, h);
    return h;
  }
  async function view(s: McpServer) {
    const state: Partial<Record<Kind, EntryState>> = {};
    for (const k of kinds()) state[k] = await inspect(d.run, d.home, k, s);
    return { ...publicView(d.stateDir, s), state, health: health.get(s.name) };
  }
  function secrets(s: McpServer, b: any) {
    if (s.type === "remote") {
      if (b.token === null) writeSecretHeaders(d.stateDir, s.name, null);
      else if (typeof b.token === "string" && b.token.trim()) writeSecretHeaders(d.stateDir, s.name, { Authorization: "Bearer " + b.token.trim() });
    } else if (b.secretEnvValues && typeof b.secretEnvValues === "object") {
      writeSecretEnv(d.stateDir, s.name, Object.keys(b.secretEnvValues).length ? b.secretEnvValues : null);
    }
  }

  const api = (async (req: Request, url: URL) => {
    const p = url.pathname;
    if (!p.startsWith("/api/mcp-servers")) return null;
    const body = async () => { try { return await req.json(); } catch { return {}; } };
    if (req.method !== "GET" && !serversReadable(d.stateDir)) return fail(409, BROKEN);
    try {
      if (req.method === "GET" && p === "/api/mcp-servers") {
        const list = loadServers(d.stateDir);
        const names = new Set(list.map(s => s.name));
        return json({ servers: await Promise.all(list.map(view)), kinds: kinds(), importable: claudeNames(d.home).filter(n => !names.has(n)), broken: !serversReadable(d.stateDir) || undefined });
      }
      if (req.method === "POST" && p === "/api/mcp-servers") {
        const b = await body();
        return json(await serial(async () => {
          const s = validateServer(b, ctx());
          const list = loadServers(d.stateDir);
          list.push(s); saveServers(d.stateDir, list);
          secrets(s, b);
          await reconcile(s); saveServers(d.stateDir, list);
          return view(s);
        }));
      }
      if (req.method === "POST" && p === "/api/mcp-servers/import") {
        const b = await body();
        const names: string[] = Array.isArray(b.names) ? b.names.map(String) : [];
        return json(await serial(async () => {
          const list = loadServers(d.stateDir);
          const have = new Set(list.map(s => s.name));
          const done: string[] = [];
          for (const s of await importClaude(d.home, d.stateDir, names.filter(n => !have.has(n)))) {
            let v: McpServer;
            try { v = validateServer({ ...s, agents: Object.fromEntries(kinds().map(k => [k, true])) }, ctx()); }
            catch { writeSecretHeaders(d.stateDir, s.name, null); writeSecretEnv(d.stateDir, s.name, null); continue; }
            list.push(v); saveServers(d.stateDir, list);
            for (const k of kinds()) await (k === "claude" ? takeOver(d.run, d.home, k, v, d.launcher(), d.stateDir) : applyServer(d.run, d.home, k, v, d.launcher(), d.stateDir));
            saveServers(d.stateDir, list);
            done.push(v.name);
          }
          return { imported: done };
        }));
      }
      if (req.method === "POST" && p === "/api/mcp-servers/remove-kind") {
        const b = await body();
        if (!KINDS_MCP.includes(b.kind)) return fail(400, "Unbekannte Agent-Art");
        return json(await serial(async () => {
          const list = loadServers(d.stateDir);
          for (const s of list) await removeServer(d.run, d.home, b.kind, s);
          saveServers(d.stateDir, list);
          return { ok: true };
        }));
      }
      const m = matchRoute(p, /^\/api\/mcp-servers\/([a-z0-9_-]+)(?:\/(check|takeover))?$/);
      if (!m) return fail(404, "Unbekannt");
      const name = m[1], sub = m[2];
      const find = () => { const list = loadServers(d.stateDir); return { list, s: list.find(x => x.name === name) }; };
      if (!find().s) return fail(404, "MCP-Server " + name + " gibt es nicht");
      if (req.method === "POST" && sub === "check") return json({ health: await check(find().s!) });
      if (req.method === "POST" && sub === "takeover") {
        const b = await body();
        if (!kinds().includes(b.kind)) return fail(400, "Agent-Art ist nicht eingeschaltet");
        return json(await serial(async () => {
          const { list, s } = find();
          const st = await takeOver(d.run, d.home, b.kind, s!, d.launcher(), d.stateDir);
          saveServers(d.stateDir, list);
          return { state: st, server: await view(s!) };
        }));
      }
      if (req.method === "PUT" && !sub) {
        const b = await body();
        return json(await serial(async () => {
          const { list, s } = find();
          const v = validateServer({ ...b, name }, ctx(name));
          v.managed = s!.managed;
          // Variablen eines lokalen Servers bleiben, wenn die Eingabe sie nicht nennt (Oberfläche sieht nur maskierte Werte)
          if (v.type === "local" && s!.type === "local") {
            if (b.env === undefined) v.env = s!.env || {};
            if (b.secretEnv === undefined && s!.secretEnv) v.secretEnv = s!.secretEnv;
          }
          list[list.indexOf(s!)] = v; saveServers(d.stateDir, list);
          secrets(v, b);
          await reconcile(v); saveServers(d.stateDir, list);
          return view(v);
        }));
      }
      if (req.method === "DELETE" && !sub) {
        return json(await serial(async () => {
          const { list, s } = find();
          for (const k of KINDS_MCP) await removeServer(d.run, d.home, k, s!);
          saveServers(d.stateDir, list.filter(x => x !== s));
          writeSecretHeaders(d.stateDir, name, null); writeSecretEnv(d.stateDir, name, null);
          health.delete(name);
          return { ok: true };
        }));
      }
      return fail(405, "Nicht erlaubt");
    } catch (e) {
      if (e instanceof McpServerError) return fail(e.status, e.message);
      throw e;
    }
  }) as Route & { syncAll(): Promise<void> };
  api.syncAll = syncAll;
  return api;
}
