// Prompts aus den Verläufen der Agents in den Prompt-Verlauf übernehmen (promptlog.ts): einmal alles Alte, danach laufend
// das, was ohne die App eingegeben wurde (Terminal, andere Apps). Was die App selbst geschickt hat, erkennt adopt wieder.
//
// Läuft im Hintergrund, Datei für Datei und in kleinen Stücken, der Stand steht je Quelle in der Datenbank. Der Verlauf
// kennt nur den fertigen Text: welche Variablen darin stecken und über welchen Weg er kam, steht nicht drin und wird
// auch nicht geraten.
import { Database } from "bun:sqlite";
import { statSync } from "fs";
import { basename, join } from "path";
import { parseAgy, agyPath, agySummaries } from "./agy.ts";
import { parseCodex, readOpencode } from "./agentlogs.ts";
import { isInternal, userText, type SessionInfo } from "./transcript.ts";
import type { PromptLog } from "./promptlog.ts";

export type ImportDeps = {
  log: PromptLog;
  projectOf: (cwd: string) => string;
  claudeDir?: string; codexDir?: string; agyDir?: string; opencodeDb?: string;
  now?: () => number;
  // Zwischen zwei Stücken Luft lassen, damit die App flüssig bleibt
  pause?: () => Promise<unknown>;
};
// Frisches noch nicht: die App trägt den Prompt vielleicht gerade erst selbst ein
const FRESH_MS = 30_000;
// Codex, Antigravity und opencode werden je Sitzung ganz gelesen: erst wenn sie ruht, spätestens nach zehn Minuten
const QUIET_MS = 60_000, LATEST_MS = 600_000;
const CHUNK = 4 * 1024 * 1024, MAX_LINE = 4_000_000;

type Claude = { text: string; at: number; cwd: string; session: string; script: boolean };
// Eine Zeile aus Claudes Verlauf: Nachricht des Nutzers, Bildquellen zur vorigen Nachricht oder nichts davon
export function claudePrompt(line: string): Claude | { images: string[] } | null {
  let o: any; try { o = JSON.parse(line); } catch { return null; }
  if (!o || o.isSidechain || o.isCompactSummary) return null;
  const att = o.type === "attachment" ? o.attachment : null;
  let text: string | null = null;
  if (att) {
    if (att.type !== "queued_command" || att.commandMode !== "prompt" || att.origin?.kind !== "human") return null;
    text = userText(att.prompt);
  } else if (o.type === "user") {
    const c = o.message?.content;
    if (Array.isArray(c) && c.some((x: any) => x?.type === "tool_result")) return null;
    text = userText(c);
    if (o.isMeta) { const images = [...(text || "").matchAll(/\[Image: source: ([^\]\n]+)\]/g)].map(m => m[1].trim()); return images.length ? { images } : null; }
    if (o.origin && o.origin.kind !== "human") return null;
  }
  if (!text?.trim()) return null;
  // Eigene Befehle und Skills ("/name args") gehen als Prompt ans Modell, eingebaute (/clear, /model) nicht
  const cmd = /^\s*<command-message>[\s\S]*?<command-name>([^<]+)<\/command-name>(?:\s*<command-args>([\s\S]*?)<\/command-args>)?/.exec(text);
  if (cmd) text = (cmd[1].trim() + " " + (cmd[2] || "").trim()).trim();
  else if (isInternal(text) || /^\s*<event\b/.test(text)) return null;
  const at = Date.parse(o.timestamp) || 0;
  return at ? { text: text.trim(), at, cwd: String(o.cwd || ""), session: String(o.sessionId || ""), script: String(o.entrypoint || "").startsWith("sdk") } : null;
}

const parts = (text: string) => [{ k: "user" as const, text }];
const NL = 10;

export class PromptImport {
  private busy = false;
  running = false;
  constructor(private d: ImportDeps) {}
  private now() { return (this.d.now || Date.now)(); }
  private project(cwd: string) { if (!cwd) return ""; try { return this.d.projectOf(cwd) || basename(cwd); } catch { return basename(cwd); } }
  private pause() { return this.d.pause ? this.d.pause() : Bun.sleep(2); }

  // Ein Durchgang über alle Agents; gibt die Zahl neuer Einträge zurück. Läuft schon einer, passiert nichts.
  async run(): Promise<number> {
    if (this.busy) return 0;
    this.busy = this.running = true;
    let n = 0;
    try {
      for (const f of [() => this.claude(), () => this.codex(), () => this.agy(), () => this.opencode()]) { try { n += await f(); } catch (e: any) { console.error("Prompt-Verlauf, Übernahme:", e?.message || e); } }
    } finally { this.busy = this.running = false; }
    return n;
  }

  private async claude(): Promise<number> {
    if (!this.d.claudeDir) return 0;
    let n = 0;
    // Nur Hauptverläufe: Aufträge an Subagents stammen vom Agent, nicht vom Nutzer
    for (const f of await list("*/*.jsonl", this.d.claudeDir)) {
      let st; try { st = statSync(f); } catch { continue; }
      const m = this.d.log.mark(f);
      if (m && st.size === m.off) continue;
      n += await this.claudeFile(f, m && st.size > m.off ? m.off : 0, st.size, st.mtimeMs);
      await this.pause();
    }
    return n;
  }
  private async claudeFile(path: string, from: number, size: number, mtime: number): Promise<number> {
    let n = 0, off = from, base = from, carry: Uint8Array = new Uint8Array(0);
    // Offene Nachricht: ein Bild darin löst erst die nächste Zeile auf
    let open: { c: Claude; pos: number } | null = null, stop = -1;
    const flush = () => {
      if (!open) return true;
      const { c, pos } = open;
      if (c.at > this.now() - FRESH_MS) { stop = pos; return false; }
      open = null;
      if (this.d.log.adopt({ at: c.at, kind: "claude", project: this.project(c.cwd), session: c.session, parts: parts(c.text), script: c.script })) n++;
      return true;
    };
    const file = Bun.file(path);
    while (off < size && stop < 0) {
      const end = Math.min(size, off + CHUNK), got = new Uint8Array(await file.slice(off, end).arrayBuffer());
      off = end;
      const b = Buffer.concat([carry, got]), nl = b.lastIndexOf(NL);
      if (nl < 0) { carry = b; continue; }
      for (let p = 0; p <= nl && stop < 0;) {
        const e = b.indexOf(NL, p), line = b.subarray(p, e), pos = base + p;
        p = e + 1;
        // Nur Zeilen, in denen etwas stehen kann, wandeln und parsen: Verläufe sind zusammen mehrere Gigabyte groß
        const hit = line.length < MAX_LINE && (line.includes('"queued_command"') || line.includes('"type":"user"') && !line.includes('"type":"tool_result"'));
        const c = hit ? claudePrompt(line.toString("utf8")) : null;
        if (!c) continue;
        if ("images" in c) { if (open) (open as { c: Claude }).c.text = (open as { c: Claude }).c.text.replace(/\[Image #\d+\]/g, m => c.images.shift() ?? m); continue; }
        if (!flush()) break;
        open = { c, pos };
      }
      base += nl + 1; carry = b.subarray(nl + 1);
      await this.pause();
    }
    if (stop < 0) flush();
    this.d.log.setMark(path, stop >= 0 ? stop : base, mtime);
    return n;
  }

  // Übrige Agents: je Sitzung der ganze Verlauf über den Leser der App; Bekanntes überspringt adopt
  private due(key: string, mtime: number): boolean {
    const m = this.d.log.mark(key);
    if (m && m.mtime >= mtime) return false;
    const now = this.now();
    return now - mtime > QUIET_MS || now - (m?.off || 0) > LATEST_MS;
  }
  private take(key: string, kind: string, session: string, cwd: string, info: SessionInfo | null, mtime: number): number {
    let n = 0;
    for (const x of info?.feed || []) {
      const at = x.t === "user" ? Number((x as any).at) || 0 : 0;
      if (x.t !== "user" || !at) continue;
      if (this.d.log.adopt({ at, kind, project: this.project(cwd), session, parts: parts(x.v) })) n++;
    }
    this.d.log.setMark(key, this.now(), mtime);
    return n;
  }
  private async codex(): Promise<number> {
    if (!this.d.codexDir) return 0;
    let n = 0;
    for (const f of await list("sessions/**/rollout-*.jsonl", this.d.codexDir)) {
      let st; try { st = statSync(f); } catch { continue; }
      if (!this.due(f, st.mtimeMs)) continue;
      // Werkzeug-Ausgaben machen fast die ganze Größe aus und werden hier nicht gebraucht
      const lines = (await Bun.file(f).text()).split("\n").filter(l => l.length < MAX_LINE && !/"type":"(?:function_call_output|custom_tool_call_output|reasoning)"/.test(l.slice(0, 400)));
      const cwd = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(lines[0] || "")?.[1] || "";
      n += this.take(f, "codex", /([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/.exec(f)?.[1] || "", cwd, parseCodex(lines.join("\n"), cwd), st.mtimeMs);
      await this.pause();
    }
    return n;
  }
  private async agy(): Promise<number> {
    if (!this.d.agyDir) return 0;
    let n = 0;
    const sums = agySummaries(this.d.agyDir);
    for (const f of await list("brain/*/.system_generated/logs/transcript*.jsonl", this.d.agyDir)) {
      const id = f.split("/").at(-4)!;
      if (agyPath(id, this.d.agyDir) !== f) continue;
      let st; try { st = statSync(f); } catch { continue; }
      if (!this.due(f, st.mtimeMs)) continue;
      const cwd = sums.get(id)?.cwd || "";
      n += this.take(f, "agy", id, cwd, parseAgy(await Bun.file(f).text(), cwd), st.mtimeMs);
      await this.pause();
    }
    return n;
  }
  private async opencode(): Promise<number> {
    const p = this.d.opencodeDb; if (!p) return 0;
    try { statSync(p); } catch { return 0; }
    let list: { id: string; directory: string; t: number }[];
    const db = new Database(p, { readonly: true });
    // Unterhaltungen von Subagents (parent_id) stammen nicht vom Nutzer
    try { list = db.query("select id, directory, time_updated as t from session where parent_id is null order by time_updated").all() as any; } finally { db.close(); }
    let n = 0;
    for (const s of list) {
      const key = "opencode:" + s.id, t = Number(s.t) || 0;
      if (!this.due(key, t)) continue;
      n += this.take(key, "opencode", s.id, s.directory || "", readOpencode(s.id, s.directory || "", p), t);
      await this.pause();
    }
    return n;
  }
}
async function list(glob: string, cwd: string): Promise<string[]> {
  const out: string[] = [];
  try { for await (const f of new Bun.Glob(glob).scan({ cwd, onlyFiles: true, dot: true })) out.push(join(cwd, f)); } catch {}
  return out;
}
