// Was fest im Kontext mitfährt und wie viel es kostet: der Zusatz bei jeder Nachricht (everyprompt.ts) und die MCP-Server.
// Claude Code schreibt beides mit Zeitpunkt in den Verlauf. Ein Text kostet bei der ersten Anfrage den Schreibpreis des
// Caches und danach bei JEDER weiteren Anfrage den Lesepreis, bis /clear oder eine Komprimierung ihn entfernt. Ist der
// Cache abgelaufen, wird er neu geschrieben. Ob gelesen oder geschrieben, ergibt sich aus der Stelle im Kontext:
// alles vor cache_read_input_tokens kam aus dem Cache.
// Die Verläufe nennen nur die Token der ganzen Anfrage, einzelne Texte sind darum aus ihrer Länge geschätzt.
import type { Rates } from "./cost.ts";
import { EVERY_PROMPT_FILE } from "./everyprompt.ts";

// Zeichen je Token, gemessen an rund 4.500 Anfragen mit genau einem neuen Text (Dezember 2026, Claude 5.5 und 5.6)
const EN = /\b(?:the|and|to|of|is|for|a|in|or|with)\b/gi;
export function estTokens(s: string): number {
  if (!s) return 0;
  const head = s.slice(0, 4000), c = head.trimStart()[0];
  if (c === "{" || c === "[") return Math.ceil(s.length / 1.84);
  const words = head.match(/[\p{L}]+/gu)?.length || 0;
  return Math.ceil(s.length / (words && (head.match(EN)?.length || 0) / words > 0.12 ? 2.55 : 2.03));
}
const IMAGE = 1100;       // Bild in einem Ergebnis, Median aus 641 Bildern
const WRAP = 75;          // Zeichen, die Claude Code um die Ausgabe eines Hooks setzt

// every: Zusatz, answer: die davon verlangten Antwortknöpfe, sonst "fix|server" (mitgeschickt) oder "use|server" (Ergebnisse)
export type Costs = Map<string, number>;
type Item = { key: string; t: number; pos: number };
const add = (m: Costs, k: string, v: number) => m.set(k, (m.get(k) || 0) + v);
// Der Server heißt in Werkzeugnamen anders als in den Einstellungen: "claude.ai Gmail" wird mcp__claude_ai_Gmail__…
export const serverId = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, "_");
const serverOf = (tool: string) => /^mcp__(.+?)__/.exec(tool)?.[1] || "";
const BUTTONS = "```antworten";

const ATT = /"type":\s*"(?:mcp_instructions_delta|deferred_tools_delta|deferred_tools_record|repl_mcp_servers|prompt_snapshot)"/;

// Kontext einer Verlaufsdatei, Zeile für Zeile
export class ContextParts {
  private items: Item[] = [];
  private fresh: Omit<Item, "pos">[] = [];
  private tools: Item[] = [];                       // Definitionen vorn in der Anfrage, ersetzen sich bei jedem neuen Stand
  private defs = new Map<string, number>();         // Werkzeug -> Token seiner Definition, für nachgeladene
  private calls = new Map<string, string>();        // tool_use-ID -> Server
  private total = 0;                                // Token der letzten Anfrage samt Antwort davor
  private sends = 0;
  constructor(private names: Map<string, string> = new Map()) {}

  // Zählt die Zeile für die Rechnung? Alles andere muss gar nicht erst zerlegt werden (Verläufe haben viele MB)
  wants(l: string): boolean {
    if (l.includes('"attachment"') && (l.includes(EVERY_PROMPT_FILE) || ATT.test(l))) return true;
    if (l.includes('"tool_result"')) { if (l.includes('"tool_reference"')) return true; for (const id of this.calls.keys()) if (l.includes(id)) return true; }
    return l.includes('"compact_boundary"');
  }

  private put(key: string, t: number) { if (t > 0) this.fresh.push({ key, t }); }

  line(o: any): void {
    if (o?.type === "system") { if (o.subtype === "compact_boundary") { this.items = []; this.fresh = []; this.total = 0; } return; }
    if (o?.type === "user") { this.results(o.message?.content); return; }
    const a = o?.type === "attachment" ? o.attachment : null;
    if (!a) return;
    if (a.type === "hook_success") {
      if (a.hookEvent !== "UserPromptSubmit" || typeof a.content !== "string" || !a.content || !String(a.command || "").includes(EVERY_PROMPT_FILE)) return;
      this.put("every", estTokens(a.content) + Math.ceil(WRAP / 2.55)); this.sends++;
      if (a.content.includes(BUTTONS)) this.buttons = true;
    } else if (a.type === "mcp_instructions_delta") {
      for (const n of a.addedNames || []) this.names.set(serverId(String(n)), String(n));
      for (const b of a.addedBlocks || []) { const n = /^## (.+)/.exec(String(b))?.[1]; if (n) this.put("fix|" + serverId(n.trim()), estTokens(String(b))); }
    } else if (a.type === "deferred_tools_delta") {
      const hidden = new Set<string>(a.wireHiddenNames || []);
      const by = new Map<string, number>();
      for (const l of a.addedLines || []) { const n = String(l).split(":")[0].trim(), s = serverOf(n); if (s && !hidden.has(n)) by.set(s, (by.get(s) || 0) + String(l).length + 1); }
      for (const [s, len] of by) this.put("fix|" + s, Math.ceil(len / 2.1));
      for (const d of a.surfacedDefinitions || []) { const s = serverOf(String(d?.name || "")); if (s) this.put("fix|" + s, estTokens(JSON.stringify(d.definition || ""))); }
    } else if (a.type === "deferred_tools_record") {
      for (const d of a.entries || []) if (serverOf(String(d?.name || ""))) this.defs.set(d.name, estTokens(JSON.stringify(d)));
    } else if (a.type === "repl_mcp_servers") this.put("fix|", estTokens(String(a.content || "")));
    else if (a.type === "prompt_snapshot" && Array.isArray(a.tools)) {
      this.tools = [];
      for (const d of a.tools) {
        const s = serverOf(String(d?.name || "")); if (!s) continue;
        const t = estTokens(JSON.stringify(d.schema || d));
        this.defs.set(d.name, t); this.tools.push({ key: "fix|" + s, t, pos: -1 });
      }
    }
  }
  private buttons = false;

  private results(content: any): void {
    if (!Array.isArray(content)) return;
    for (const c of content) {
      if (c?.type !== "tool_result") continue;
      const s = this.calls.get(c.tool_use_id);
      if (s !== undefined) this.calls.delete(c.tool_use_id);
      let t = typeof c.content === "string" ? estTokens(c.content) : 0;
      for (const x of Array.isArray(c.content) ? c.content : []) {
        if (x?.type === "text") t += estTokens(String(x.text || ""));
        else if (x?.type === "image") t += IMAGE;
        // ToolSearch: die Definition kommt an dieser Stelle in den Kontext
        else if (x?.type === "tool_reference") { const n = String(x.tool_name || ""), v = serverOf(n); if (v) this.put("fix|" + v, this.defs.get(n) || 0); }
      }
      if (s) this.put("use|" + s, t);
    }
  }

  // Neue Anfrage (erste Zeile einer Antwort): Kosten je Teil. n: wie oft der Zusatz neu dazukam
  request(u: any, r: Rates): { costs: Costs; sends: number } {
    const num = (x: any) => (typeof x === "number" && isFinite(x) ? x : 0);
    const cr = num(u.cache_read_input_tokens), cw = num(u.cache_creation_input_tokens);
    // Erste Anfrage nach Start oder Komprimierung: was dazukam, steht hinter dem schon gecachten Anfang
    const pos = this.total || cr;
    for (const x of this.fresh) this.items.push({ ...x, pos });
    this.fresh = [];
    const costs: Costs = new Map(), miss = cw ? r.cw : r.in;
    for (const list of [this.tools, this.items]) for (const x of list) add(costs, x.key, x.t * (x.pos < cr ? r.cr : miss));
    this.total = num(u.input_tokens) + cr + cw;
    const sends = this.sends; this.sends = 0;
    return { costs, sends };
  }

  // Jede Zeile einer Antwort: Aufrufe merken, Antwortknöpfe zählen. Liefert die Kosten der Knöpfe beim Schreiben
  answer(content: any, r: Rates): number {
    let out = 0;
    for (const c of Array.isArray(content) ? content : []) {
      if (c?.type === "tool_use") { const s = serverOf(String(c.name || "")); if (s) this.calls.set(c.id, s); }
      else if (this.buttons && c?.type === "text" && typeof c.text === "string") {
        const at = c.text.lastIndexOf(BUTTONS); if (at < 0) continue;
        const t = Math.ceil((c.text.length - at) / 1.94);
        out += t * r.out; this.put("answer", t);
      }
    }
    return out;
  }
}
