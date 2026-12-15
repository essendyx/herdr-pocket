// API der MCP-Server, die die App für die Agents verwaltet (Einstellungen, Abschnitt MCP-Server). Antworten nie mit Token.
// Änderungen laufen nacheinander (eine Kette), damit sich CLI-Aufrufe und Dateischreiben nicht überholen.
import type { Route } from "../route.ts";
import { matchRoute } from "../route.ts";
import { json, fail } from "../http.ts";
import type { Run } from "../browserctl.ts";
import { type Kind, type McpServer, KINDS_MCP, McpServerError, loadServers, saveServers, validateServer, publicView, readSecretHeaders, readSecretEnv, writeSecretHeaders, writeSecretEnv, serversReadable } from "../mcpservers.ts";
import { applyServer, removeServer, takeOver, inspect, importClaude, claudeNames, type EntryState } from "../mcpwriters.ts";
import { withSession, listTools } from "../mcpclient.ts";
import { stdioToolCount } from "../mcpstdio.ts";
import { adoptBrowser } from "../mcpbrowser.ts";

export type McpServerDeps = { stateDir: string; home: string; run: Run; launcher: () => string; kinds: () => Kind[]; selfUrls: () => string[]; appPort: number; localHosts?: () => string[]; fetchFn?: typeof fetch;
  // Umgebung für "Testen" bei lokalen Servern (PATH mit npx, claude usw.), Vorgabe: die des Prozesses
  toolEnv?: () => Record<string, string>; testTimeoutMs?: number };
type Health = { ok: boolean; tools?: number; error?: string; at: number };

export function mcpServerRoutes(d: McpServerDeps): Route & { syncAll(): Promise<void> } {
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  const kinds = () => d.kinds().filter(k => KINDS_MCP.includes(k));
  const ctx = (editing?: string) => ({ existing: loadServers(d.stateDir), selfUrls: d.selfUrls(), appPort: d.appPort, editing, localHosts: d.localHosts ? d.localHosts() : [] });
  const BROKEN = "mcp-servers.json ist beschädigt, bitte prüfen";

  // Einträge eines Servers an seine Haken angleichen (nur eingeschaltete Agent-Arten): Haken gesetzt trägt ein, Haken weg
  // entfernt den Eintrag der App. Fremde Einträge gleichen Namens bleiben in beiden Fällen unberührt.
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
      if (await adoptBrowser(d.run, d.home, d.stateDir, kinds())) console.log("MCP-Server: browser in die Liste übernommen");
      const list = loadServers(d.stateDir);
      for (const s of list) await reconcile(s);
      saveServers(d.stateDir, list);
    });
  }
  // Testen: entfernte Server per HTTP (initialize, tools/list mit Token), lokale per stdio mit ihren Variablen. Das Ergebnis
  // merkt sich nur die Oberfläche.
  async function check(s: McpServer): Promise<Health> {
    const ms = d.testTimeoutMs ?? 20_000;
    try {
      let n: number;
      if (s.type === "remote") {
        if (!s.url) throw new Error("Adresse fehlt");
        n = await withSession({ url: s.url, headers: readSecretHeaders(d.stateDir, s.name) }, async call => (await listTools(call, ms)).length, d.fetchFn);
      } else {
        if (!s.command) throw new Error("Befehl fehlt");
        const base = d.toolEnv ? d.toolEnv() : Object.fromEntries(Object.entries(process.env).filter(([, v]) => typeof v === "string")) as Record<string, string>;
        n = await stdioToolCount({ command: s.command, args: s.args || [], env: { ...base, ...(s.env || {}), ...readSecretEnv(d.stateDir, s.name) }, cwd: d.home }, ms);
      }
      return { ok: true, tools: n, at: Date.now() };
    } catch (e: any) { return { ok: false, error: String(e?.message || e).slice(0, 200), at: Date.now() }; }
  }
  async function view(s: McpServer) {
    const state: Partial<Record<Kind, EntryState>> = {};
    for (const k of kinds()) state[k] = await inspect(d.run, d.home, k, s);
    return { ...publicView(d.stateDir, s), state };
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
