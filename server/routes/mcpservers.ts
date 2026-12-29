// API der MCP-Server, die die App für die Agents verwaltet (Einstellungen, Abschnitt MCP-Server). Antworten nie mit Token.
// Änderungen laufen nacheinander (eine Kette), damit sich CLI-Aufrufe und Dateischreiben nicht überholen.
import type { Route } from "../route.ts";
import { matchRoute } from "../route.ts";
import { json, fail } from "../http.ts";
import type { Run } from "../browserctl.ts";
import { type Kind, type McpServer, KINDS_MCP, McpServerError, RESERVED, loadServers, saveServers, validateServer, publicView, readSecretHeaders, readSecretEnv, writeSecretHeaders, writeSecretEnv, serversReadable } from "../mcpservers.ts";
import { applyServer, removeServer, takeOver, inspect, importClaude, claudeNames, type EntryState } from "../mcpwriters.ts";
import type { SelfMcp } from "../mcpself.ts";
import { withSession, listTools } from "../mcpclient.ts";
import { stdioToolCount } from "../mcpstdio.ts";
import { needsSignIn } from "../mcpsignin.ts";
import { adoptBrowser } from "../mcpbrowser.ts";
import { type AgentCtx, type AgentEntry, type RunIn, type Status, agentEntries, projectOnly, loadGlobals, switchGlobal, switchProject, addToProject, removeFromProject, parseClaudeList } from "../mcpagents.ts";

export type McpServerDeps = { stateDir: string; home: string; run: Run; launcher: () => string; kinds: () => Kind[]; selfUrls: () => string[]; appPort: number; localHosts?: () => string[]; fetchFn?: typeof fetch;
  // Umgebung für "Testen" bei lokalen Servern (PATH mit npx, claude usw.), Vorgabe: die des Prozesses
  toolEnv?: () => Record<string, string>; testTimeoutMs?: number;
  // Projekte für die Sicht je Projekt (mcpagents.ts), Befehle in einem Ordner (claude mcp ...), abweichender Codex-Ordner
  projects?: () => { name: string; dir: string }[]; runIn?: RunIn; codexHome?: string;
  // Der eigene MCP-Server der App (mcpself.ts), wird in derselben Kette abgeglichen
  self?: SelfMcp; whatsapp?: () => boolean };
type Health = { ok: boolean; tools?: number; error?: string; at: number };

type Api = Route & { syncAll(): Promise<void>; ensureSelf(): Promise<void> };
export function mcpServerRoutes(d: McpServerDeps): Api {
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
      await d.self?.ensure();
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
  const signIn = (s: McpServer) => needsSignIn(d.home, s, readSecretHeaders(d.stateDir, s.name), { fetchFn: d.fetchFn, ms: d.testTimeoutMs });
  const actx: AgentCtx = { home: d.home, codexHome: d.codexHome, stateDir: d.stateDir };
  function projectDir(raw: unknown): { name: string; dir: string } | null {
    const n = String(raw ?? "").trim();
    if (!n) return null;
    const p = (d.projects ? d.projects() : []).find(x => x.name.toLowerCase() === n.toLowerCase());
    if (!p) throw new McpServerError(404, "Projekt nicht gefunden: " + n);
    return p;
  }
  // Status je Eintrag: Server der App selbst testen (die Brücke meldet sich auch bei totem Backend), sonst fragt Claude Code
  // seine Server ab (samt Plugins und Connectors), Codex kennt nur die Anmeldung. Nichts davon startet Server aus fremden
  // Projektdateien: Claude Code prüft nur freigegebene in vertrauten Ordnern.
  const running = new Map<string, Promise<{ health: Map<string, Health>; claude: Map<string, Status>; codex: Map<string, Status> }>>();
  function probe(dir: string | null, entries: AgentEntry[]) {
    const key = dir || "";
    const cur = running.get(key);
    if (cur) return cur;
    const p = (async () => {
      const list = loadServers(d.stateDir), names = new Set(entries.filter(e => e.source === "app").map(e => e.name));
      const [health, claude, codex] = await Promise.all([
        Promise.all(list.filter(s => names.has(s.name)).map(async s => [s.name, await check(s)] as const)).then(x => new Map(x)),
        kinds().includes("claude") && d.runIn ? d.runIn(["claude", "mcp", "list"], dir || d.home, 60_000).then(r => parseClaudeList(r.out), () => new Map<string, Status>()) : new Map<string, Status>(),
        entries.some(e => e.kind === "codex" && e.source !== "app") ? d.run(["codex", "mcp", "list", "--json"], 30_000).then(r => {
          const j = JSON.parse(r.out.slice(r.out.indexOf("[")));
          return new Map<string, Status>(j.filter((x: any) => x?.auth_status === "not_logged_in").map((x: any) => [String(x.name), "needs_auth"]));
        }).catch(() => new Map<string, Status>()) : new Map<string, Status>(),
      ]);
      return { health, claude, codex };
    })().finally(() => running.delete(key));
    running.set(key, p);
    return p;
  }
  type Row = AgentEntry & { status?: Status; tools?: number; error?: string };
  async function withStatus(dir: string | null, entries: AgentEntry[]): Promise<Row[]> {
    const r = await probe(dir, entries);
    const rows: Row[] = entries.map(e => {
      if (!e.enabled) return { ...e, status: e.offBy === "approval" ? "pending_approval" : "disabled" };
      const h = e.source === "app" ? r.health.get(e.name) : undefined;
      if (h) return h.ok ? { ...e, status: "connected", tools: h.tools } : { ...e, status: /HTTP 40[13]\b/.test(h.error || "") ? "needs_auth" : "failed", error: h.error };
      return { ...e, status: (e.kind === "claude" ? r.claude : e.kind === "codex" ? r.codex : new Map<string, Status>()).get(e.name) || "not_checked" };
    });
    // Connectors, die Claude Code kennt, aber noch nie verbunden hat, stehen in keiner Datei
    for (const [name, status] of r.claude) if (name.startsWith("claude.ai ") && !rows.some(x => x.kind === "claude" && x.name === name))
      rows.push({ kind: "claude", name, scope: "global", source: "connector", type: "remote", target: "", file: "", secret: false, enabled: status !== "disabled", offBy: status === "disabled" ? "menu" : undefined, switchable: status !== "disabled", status });
    return rows;
  }
  async function agentsView(project: { name: string; dir: string } | null, withCheck: boolean) {
    const g = loadGlobals(actx), ks = kinds();
    const entries = ks.flatMap(k => agentEntries(actx, k, project ? project.dir : null, g));
    const all = d.projects ? d.projects() : [];
    return {
      kinds: ks, project: project?.name ?? null, entries: withCheck ? await withStatus(project ? project.dir : null, entries) : entries,
      projects: project ? undefined : all.map(p => ({ name: p.name, entries: ks.flatMap(k => projectOnly(agentEntries(actx, k, p.dir, g))) })).filter(p => p.entries.length),
      projectNames: all.map(p => p.name), unreadable: g.unreadable.length ? g.unreadable : undefined,
    };
  }
  const WHY: Record<string, string> = {
    global: "Der Server ist für Claude Code global ausgeschaltet, das lässt sich im Projekt nicht überstimmen", shared: "Der Server ist in .claude/settings.json des Projekts gesperrt, bitte dort ändern",
    menu: "Der Server ist in Claude Code über /mcp ausgeschaltet, bitte dort wieder einschalten", untrusted: "Codex vertraut diesem Projekt nicht, seine Server gelten dort nicht",
    approval: "Der Server kommt aus .mcp.json des Projekts und ist noch nicht freigegeben. Freigeben geht nur in Claude Code selbst", connectors: "Alle claude.ai-Connectors sind in Claude Code ausgeschaltet",
  };
  // Ein Schalter für alles, was ein Agent sieht. Einträge der App folgen dem Haken der Liste, alles andere dem eigenen Schalter
  // des Agents. Läuft in der Kette; dryRun prüft nur.
  async function switchServer(b: any) {
    const kind = b.kind as Kind, name = String(b.name ?? "").trim(), on = b.enabled, dry = b.dryRun === true;
    if (!KINDS_MCP.includes(kind)) throw new McpServerError(400, "Unbekannte Agent-Art");
    if (!kinds().includes(kind)) throw new McpServerError(400, "Agent-Art ist nicht eingeschaltet");
    if (typeof on !== "boolean" || !name) throw new McpServerError(400, "Name und enabled fehlen");
    if (RESERVED.includes(name)) throw new McpServerError(400, "Der MCP-Server der App selbst lässt sich nicht schalten");
    const p = projectDir(b.project), dir = p ? p.dir : null;
    const list = loadServers(d.stateDir), s = list.find(x => x.name === name);
    const now = () => agentEntries(actx, kind, dir).filter(e => e.name === name).pop();
    const e = now();
    const known = e || s || (kind === "claude" && /^claude\.ai \S/.test(name));
    if (!known) throw new McpServerError(404, "MCP-Server nicht gefunden: " + name);
    const done = (changed: boolean, file?: string) => ({ name, kind, project: p?.name ?? null, enabled: on, changed, file, dryRun: dry || undefined });
    // Haken gesetzt, aber beim Agent (noch) kein Eintrag: Ausschalten muss trotzdem den Haken wegnehmen
    const ticked = !dir && !!s?.agents[kind];
    if (e ? e.enabled === on : !on && !ticked && !/^claude\.ai /.test(name)) return done(false);
    if (e && !e.enabled && !e.switchable) throw new McpServerError(409, WHY[e.offBy || ""] || "Antigravity: Server lassen sich nur global schalten");
    if (dir && kind === "agy") throw new McpServerError(400, "Antigravity: Server lassen sich nur global schalten");
    if (dry) return done(true);
    let file: string | undefined;
    if (dir) {
      if (!on) {
        // Eintrag der App nur für dieses Projekt: weg damit. Steht der Server auch global, braucht es noch den Schalter.
        if (e?.source === "app" && e.scope === "project" && await removeFromProject(actx, d.runIn, kind, dir, name)) file = e.file;
        if (!file || now()?.enabled) file = switchProject(actx, kind, dir, name, false);
      } else if (e || !s) file = switchProject(actx, kind, dir, name, true);
      else file = await addToProject(actx, d.runIn, kind, dir, s, d.launcher());
    } else if (s && (!e || e.source === "app")) {
      if (on && e && !e.enabled) file = switchGlobal(actx, kind, name, true);
      s.agents[kind] = on;
      saveServers(d.stateDir, list);
      const st = await reconcile(s);
      saveServers(d.stateDir, list);
      if (on && st[kind] !== "eingetragen") {
        // Haken zurück, sonst trüge der nächste Abgleich den Server doch noch still ein
        s.agents[kind] = false; saveServers(d.stateDir, list);
        throw new McpServerError(409, "Eintragen beim Agent ging nicht");
      }
      // Eine alte Sperre in Claude Code würde den neuen Eintrag verdecken
      if (on && now()?.enabled === false) file = switchGlobal(actx, kind, name, true);
    } else file = switchGlobal(actx, kind, name, on);
    const after = now();
    if (after ? after.enabled !== on : on && !name.startsWith("claude.ai ")) throw new McpServerError(409, "Die Änderung wirkt nicht, eine andere Einstellung des Agents geht vor");
    return done(true, file);
  }
  // Einträge der App in Projekten entfernen (Server gelöscht oder Agent-Art aufgeräumt)
  async function dropFromProjects(name: string, ks: Kind[]) {
    for (const p of d.projects ? d.projects() : []) for (const k of ks)
      await removeFromProject(actx, d.runIn, k, p.dir, name).catch(e => console.error("MCP-Server " + name + " aus Projekt " + p.name + " entfernen:", e?.message || e));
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
    // Eigener Server der App: Stand je Agent-Art, reparieren auf Wunsch des Nutzers
    if (p === "/api/mcp-servers/self" && req.method === "GET") return json({ agents: (await d.self?.check()) || {} });
    if (p === "/api/mcp-servers/self/repair" && req.method === "POST") return json({ agents: (await serial(async () => d.self?.repair())) || {} });
    if (p === "/api/mcp-servers/herdr/check" && req.method === "POST" && d.self) return json({ health: await check({ name: "herdr", type: "local", ...d.self.entry(), agents: {}, managed: {} }) });
    if (req.method !== "GET" && !serversReadable(d.stateDir)) return fail(409, BROKEN);
    try {
      if (req.method === "GET" && p === "/api/mcp-servers") {
        const list = loadServers(d.stateDir);
        const names = new Set(list.map(s => s.name));
        return json({ servers: await Promise.all(list.map(view)), kinds: kinds(), importable: claudeNames(d.home).filter(n => !names.has(n)), broken: !serversReadable(d.stateDir) || undefined,
          self: d.self ? { agents: await d.self.check(), whatsapp: !!d.whatsapp?.() } : undefined });
      }
      if (req.method === "GET" && p === "/api/mcp-servers/agents") return json(await agentsView(projectDir(url.searchParams.get("project")), url.searchParams.get("check") === "1"));
      if (req.method === "POST" && p === "/api/mcp-servers/agents/switch") {
        const b = await body();
        return json(await serial(() => switchServer(b)));
      }
      if (req.method === "POST" && p === "/api/mcp-servers") {
        const b = await body();
        return json(await serial(async () => {
          const s = validateServer(b, ctx());
          if (b.dryRun === true) return { ...publicView(d.stateDir, s), dryRun: true };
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
          const done: string[] = [], login: string[] = [];
          const found = await importClaude(d.home, d.stateDir, names.filter(n => !have.has(n)));
          // Server mit eigener Anmeldung bleiben, wie sie sind, bis der Nutzer ausdrücklich zustimmt (force)
          const need = b.force === true ? [] : await Promise.all(found.map(signIn));
          for (const [i, s] of found.entries()) {
            if (need[i]) { writeSecretHeaders(d.stateDir, s.name, null); login.push(s.name); continue; }
            let v: McpServer;
            try { v = validateServer({ ...s, agents: Object.fromEntries(kinds().map(k => [k, true])) }, ctx()); }
            catch { writeSecretHeaders(d.stateDir, s.name, null); writeSecretEnv(d.stateDir, s.name, null); continue; }
            list.push(v); saveServers(d.stateDir, list);
            for (const k of kinds()) await (k === "claude" ? takeOver(d.run, d.home, k, v, d.launcher(), d.stateDir) : applyServer(d.run, d.home, k, v, d.launcher(), d.stateDir));
            saveServers(d.stateDir, list);
            done.push(v.name);
          }
          return { imported: done, signIn: login };
        }));
      }
      if (req.method === "POST" && p === "/api/mcp-servers/remove-kind") {
        const b = await body();
        if (!KINDS_MCP.includes(b.kind)) return fail(400, "Unbekannte Agent-Art");
        return json(await serial(async () => {
          const list = loadServers(d.stateDir);
          for (const s of list) { await removeServer(d.run, d.home, b.kind, s); await dropFromProjects(s.name, [b.kind]); }
          saveServers(d.stateDir, list);
          await d.self?.remove(b.kind);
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
          if (b.force !== true && await signIn(s!)) return { state: await inspect(d.run, d.home, b.kind, s!), signIn: true, server: await view(s!) };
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
          await dropFromProjects(name, KINDS_MCP);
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
  }) as Api;
  api.syncAll = syncAll;
  api.ensureSelf = () => serial(async () => { await d.self?.ensure(); });
  return api;
}
