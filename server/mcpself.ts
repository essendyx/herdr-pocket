// Der eigene MCP-Server der App ("herdr", bin/herdr-mcp.ts) bei den Agents: Mitteilungen, Übergabe, Leitagents und, solange
// eingeschaltet, WhatsApp. Die App trägt ihn bei jeder eingeschalteten Agent-Art selbst ein und ergänzt ihn, wenn er fehlt
// oder veraltet ist: beim Start, beim Einschalten von WhatsApp und danach regelmäßig. Unberührt bleiben ein fremder Eintrag
// gleichen Namens (taken) und einer, den der Nutzer beim Agent abgeschaltet hat (off, nur repair schaltet ihn wieder ein).
// Ohne Docker zeigt der Eintrag auf einen festen Starter (mcplauncher.ts), im Image auf den festen Pfad.
// docker/pocket-setup.sh ruft dieselbe Logik auf: bun server/mcpself.ts <Adresse der App> <Agent-Art>...
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import { homedir } from "os";
import { dirname, join, resolve } from "path";
import { writeAtomic } from "./atomic.ts";
import { runCmd } from "./proc.ts";
import type { Run } from "./browserctl.ts";
import { type Kind, KINDS_MCP } from "./mcpservers.ts";
import { type AgentCtx, agentEntries, loadGlobals, switchGlobal } from "./mcpagents.ts";
import { type Entry, current, removeServer, sameEntry, writeEntry } from "./mcpwriters.ts";

export type SelfState = "ok" | "missing" | "off" | "taken" | "error";
export type SelfDeps = { home: string; codexHome?: string; stateDir: string; run: Run; url: string; kinds: () => Kind[]; command: () => { command: string; args: string[] }; retryMs?: number };
const NAME = "herdr", START = "# herdr-pocket:herdr:start", END = "# herdr-pocket:herdr:end";
const BLOCK = /(^|\n)# herdr-pocket:herdr:start\n[\s\S]*?\n# herdr-pocket:herdr:end(?=\n|$)/;
// Codex gibt MCP-Servern nur wenige Umgebungswerte weiter, das Werkzeug braucht sein Fenster
const PASS = ["HERDR_PANE_ID"];

// Adresse der App von diesem Rechner aus
export function appUrl(host: string | undefined, port: number | string): string {
  const h = (host || "").replace(/^\[|\]$/g, "");
  return "http://" + (!h || h === "0.0.0.0" || h === "::" ? "127.0.0.1" : h.includes(":") ? "[" + h + "]" : h) + ":" + port;
}

export function selfMcp(d: SelfDeps) {
  const ctx: AgentCtx = { home: d.home, codexHome: d.codexHome, stateDir: d.stateDir };
  const codexFile = join(d.codexHome || join(d.home, ".codex"), "config.toml");
  const want = (): Entry => ({ ...d.command(), env: { HERDR_APP_URL: d.url, HERDR_APP_STATE: d.stateDir } });
  // Eintrag dieser App; einer mit anderem Zustandsordner gehört einer zweiten Installation
  const ours = (e: Entry | null) => !!e && [e.command, ...e.args].some(x => /(^|\/)herdr-mcp(\.ts)?$/.test(x)) && (!e.env?.HERDR_APP_STATE || e.env.HERDR_APP_STATE === d.stateDir);
  const codexText = () => (existsSync(codexFile) ? readFileSync(codexFile, "utf8") : "");
  const codexDef = (t: string) => ((Bun as any).TOML.parse(t) as any)?.mcp_servers?.[NAME];

  async function look(kind: Kind): Promise<{ state: SelfState; stale?: boolean }> {
    const g = loadGlobals(ctx), e = agentEntries(ctx, kind, null, g).find(x => x.name === NAME);
    const file = kind === "claude" ? join(d.home, ".claude.json") : kind === "codex" ? codexFile : "";
    if (file && g.unreadable.includes(file)) return { state: "error" };
    let cur: Entry | null, passes = true;
    if (kind === "codex") {
      const c = codexDef(codexText());
      cur = typeof c?.command === "string" ? { command: c.command, args: (c.args || []).map(String), env: c.env } : null;
      passes = PASS.every(v => c?.env_vars?.includes?.(v));
    } else cur = await current(d.run, d.home, kind, NAME);
    if (!e && !cur) return { state: "missing" };
    if (!ours(cur)) return { state: "taken" };
    if (e && !e.enabled) return { state: "off" };
    return { state: "ok", stale: !sameEntry(cur, want()) || !passes };
  }

  async function writeCodex(): Promise<boolean> {
    const w = want(), q = JSON.stringify;
    // Eigener Eintrag ohne Markierung, z. B. nach codex mcp add
    if (!BLOCK.test(codexText()) && codexDef(codexText())) await d.run(["codex", "mcp", "remove", NAME], 30_000);
    const rest = codexText().replace(BLOCK, "");
    if (codexDef(rest)?.command) return false;
    const body = [START, "[mcp_servers." + NAME + "]", "command = " + q(w.command), "args = " + q(w.args),
      "env = { " + Object.entries(w.env!).map(([k, v]) => k + " = " + q(v)).join(", ") + " }", "env_vars = " + q(PASS), END].join("\n");
    const next = (rest.trim() ? rest.trimEnd() + "\n\n" : "") + body + "\n";
    if (codexDef(next)?.command !== w.command) return false;
    mkdirSync(dirname(codexFile), { recursive: true });
    if (existsSync(codexFile)) copyFileSync(codexFile, codexFile + ".bak-herdr-pocket");
    writeAtomic(codexFile, next, 0o600);
    return true;
  }
  const put = (kind: Kind) => (kind === "codex" ? writeCodex() : writeEntry(d.run, d.home, kind, NAME, want(), d.stateDir));

  async function one(kind: Kind): Promise<SelfState> {
    try {
      const s = await look(kind);
      if (s.state !== "missing" && !s.stale) return s.state;
      if (await put(kind)) return "ok";
      // Beim allerersten Aufruf richtet sich Claude Code erst ein und kann dabei scheitern
      if (kind === "claude") { await Bun.sleep(d.retryMs ?? 2000); if (await put(kind)) return "ok"; }
      return "error";
    } catch (e: any) { console.error("MCP-Server herdr, " + kind + ":", e?.message || e); return "error"; }
  }
  type States = Partial<Record<Kind, SelfState>>;
  const each = async (fn: (k: Kind) => Promise<SelfState>): Promise<States> => { const out: States = {}; for (const k of d.kinds().filter(k => KINDS_MCP.includes(k))) out[k] = await fn(k); return out; };
  let said = "";
  return {
    entry: want,
    check: () => each(k => look(k).then(s => s.state, () => "error" as const)),
    async ensure(): Promise<States> {
      const out = await each(one);
      // Codex abgewählt: nur der markierte eigene Block geht
      if (!d.kinds().includes("codex") && BLOCK.test(codexText())) writeAtomic(codexFile, codexText().replace(BLOCK, "").trimEnd() + "\n", 0o600);
      const line = JSON.stringify(out);
      if (line !== said) { said = line; console.log("MCP-Server herdr: " + Object.entries(out).map(([k, s]) => k + " " + s).join(", ")); }
      return out;
    },
    // Ausdrücklicher Wunsch des Nutzers: auch einen abgeschalteten Eintrag wieder einschalten
    async repair(): Promise<States> {
      await each(async k => {
        try { const s = (await look(k)).state; if (s === "off") switchGlobal(ctx, k, NAME, true); return s; }
        catch (e: any) { console.error("MCP-Server herdr, " + k + ":", e?.message || e); return "error"; }
      });
      return this.ensure();
    },
    async remove(kind: Kind): Promise<void> {
      const s = await look(kind).catch(() => null);
      if (!s || (s.state !== "ok" && s.state !== "off")) return;
      if (kind === "codex" && BLOCK.test(codexText())) writeAtomic(codexFile, codexText().replace(BLOCK, "").trimEnd() + "\n", 0o600);
      else await removeServer(d.run, d.home, kind, { name: NAME, type: "local", agents: {}, managed: { [kind]: true } });
    },
  };
}
export type SelfMcp = ReturnType<typeof selfMcp>;

if (import.meta.main) {
  const [url, ...kinds] = process.argv.slice(2);
  if (!url) { console.error("Aufruf: bun server/mcpself.ts <Adresse> <Agent-Art>..."); process.exit(2); }
  const run: Run = async (cmd, timeoutMs) => { const r = await runCmd(cmd, { timeoutMs }); return { code: r.code, out: r.out + r.err }; };
  const st = await selfMcp({ home: homedir(), codexHome: process.env.CODEX_HOME || undefined, stateDir: process.env.HERDR_APP_STATE || join(homedir(), ".config", "herdr-app"), run, url,
    kinds: () => kinds as Kind[], command: () => ({ command: "bun", args: [resolve(import.meta.dir, "..", "bin", "herdr-mcp.ts")] }) }).ensure();
  process.exit(Object.values(st).includes("error") ? 1 : 0);
}
