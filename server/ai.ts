// Hintergrund-KI: Optimierer, Zusammenfassung, Live-Gespräch und Aufträge über einen wählbaren Anbieter.
// claude: "claude -p". codex: "codex exec" (ChatGPT-Abo). agy: "agy --print" (Antigravity). opencode: "opencode run"
// (lokale KI). openai: jede
// OpenAI-kompatible API (OpenAI, LiteLLM, Ollama, vLLM ...) mit Adresse, Modell und optionalem Schlüssel.
// Das Modell kommt bei jedem Aufruf mit (Katalog in models.ts); ohne Angabe gilt die Vorgabe des Anbieters.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, renameSync, unlinkSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { Proc, StartProc, TalkNote } from "./talk.ts";
import { engineArgs } from "./models.ts";
import { mark, Marked, type Span } from "./spans.ts";
import { askParts, recordPrompt, recorded, type PromptMeta, type PromptPart } from "./promptlog.ts";

export type Provider = "claude" | "codex" | "agy" | "opencode" | "openai";
// Ein gespeicherter Anbieter, den es nicht mehr gibt (z. B. "gemini", die entfernte Gemini CLI), gilt als "auto"
export const PROVIDERS: Provider[] = ["claude", "codex", "agy", "opencode", "openai"];
export type AiSettings = { provider: "auto" | Provider; baseUrl: string; model: string };
export const DEFAULT_AI: AiSettings = { provider: "auto", baseUrl: "", model: "" };
export type Spawn = (cmd: string[], cwd: string, timeoutMs: number, env?: Record<string, string>) => Promise<{ code: number; out: string; err: string }>;
export class AiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// ---------- Einstellungen (Schlüssel getrennt, nur für den Dienst lesbar, nie an die App) ----------
export function loadAi(dir: string): AiSettings {
  try {
    const j = JSON.parse(readFileSync(join(dir, "ai.json"), "utf8"));
    return { provider: ["auto", ...PROVIDERS].includes(j.provider) ? j.provider : "auto", baseUrl: String(j.baseUrl || ""), model: String(j.model || "") };
  } catch { return { ...DEFAULT_AI }; }
}
export function aiKey(dir: string): string {
  if (process.env.HERDR_APP_AI_KEY) return process.env.HERDR_APP_AI_KEY;
  try { return readFileSync(join(dir, "ai-key"), "utf8").trim(); } catch { return ""; }
}
export function validUrl(u: string): boolean {
  try { const x = new URL(u); return (x.protocol === "http:" || x.protocol === "https:") && !x.username && !x.password; } catch { return false; }
}
// key: undefined = unverändert, "" = löschen
export function saveAi(dir: string, b: any): AiSettings {
  const provider = ["auto", ...PROVIDERS].includes(b?.provider) ? b.provider : "auto";
  const baseUrl = String(b?.baseUrl || "").trim().replace(/\/+$/, "");
  const model = String(b?.model || "").trim();
  if (baseUrl && !validUrl(baseUrl)) throw new AiError(400, "Adresse ist ungültig (http:// oder https://, ohne Zugangsdaten)");
  if (model.length > 200 || /\s/.test(model)) throw new AiError(400, "Modellname ist ungültig");
  if (provider === "openai" && (!baseUrl || !model)) throw new AiError(400, "Für eine eigene API braucht es Adresse und Modell");
  const s: AiSettings = { provider, baseUrl, model };
  // Andere Adresse ohne neuen Schlüssel: alten Schlüssel verwerfen, sonst ginge er an einen fremden Host
  if (baseUrl !== loadAi(dir).baseUrl && !(typeof b?.key === "string" && b.key.trim())) { try { unlinkSync(join(dir, "ai-key")); } catch {} }
  const p = join(dir, "ai.json");
  writeFileSync(p + ".tmp", JSON.stringify(s)); renameSync(p + ".tmp", p);
  if (typeof b?.key === "string") {
    const k = join(dir, "ai-key");
    if (!b.key.trim()) { try { unlinkSync(k); } catch {} }
    else { if (/\s/.test(b.key.trim()) || b.key.length > 500) throw new AiError(400, "Schlüssel ist ungültig"); writeFileSync(k, b.key.trim(), { mode: 0o600 }); chmodSync(k, 0o600); }
  }
  return s;
}

// Welcher Anbieter gilt: ausdrücklich gewählt (wenn nutzbar), sonst automatisch Claude, Codex, Antigravity, eigene API, opencode
// (eine eingetragene API ist bewusst eingerichtet und geht der lokalen KI vor)
export function pickProvider(s: AiSettings, kinds: string[]): Provider | null {
  const api = !!(s.baseUrl && s.model);
  const ok = (p: Provider) => (p === "openai" ? api : kinds.includes(p));
  if (s.provider !== "auto") return ok(s.provider) ? s.provider : null;
  return (["claude", "codex", "agy", "openai", "opencode"] as Provider[]).find(ok) ?? null;
}
// Aufträge brauchen einen Agent mit Werkzeugen; jeder Auftrag wählt seinen eigenen (Claude, Codex, Antigravity oder opencode)
export const JOB_ENGINES = ["claude", "codex", "agy", "opencode"];
export const canRunJobs = (kinds: string[]) => kinds.some(k => JOB_ENGINES.includes(k));

// ---------- Einmalige Antwort ----------
// model: Modell aus dem Katalog des Anbieters (claudeModel: ältere Schreibweise, nur für Claude)
export type Ask = { system: string; user: string; model?: string; effort?: string; claudeModel?: string; cwd?: string; timeoutMs?: number;
  // Für den Prompt-Verlauf (promptlog.ts): wofür der Aufruf ist und wo eingesetzte Werte stehen
  log?: PromptMeta; vars?: { system?: Span[]; user?: Span[] } };
export type Ctx = { provider: Provider; settings: AiSettings; key: string; spawn: Spawn; fetch?: typeof fetch };

// Ausgabe von "claude -p --output-format json"
function claudeResult(out: string): { text: string; ok: boolean } {
  const line = out.trim().split("\n").reverse().find(l => l.startsWith("{"));
  try { const o = JSON.parse(line || ""); return { text: String(o.result ?? ""), ok: !o.is_error }; } catch { return { text: "", ok: false }; }
}

export function codexExecArgs(prompt: string, outFile: string, opts: { write?: boolean; cwd?: string; model?: string; effort?: string } = {}): string[] {
  return ["codex", "exec", "--skip-git-repo-check", "--color", "never", ...engineArgs("codex", { model: opts.model, effort: opts.effort }),
    ...(opts.write ? ["--sandbox", "workspace-write", "-c", "sandbox_workspace_write.network_access=true"] : ["--sandbox", "read-only", "--ephemeral"]),
    ...(opts.cwd ? ["-C", opts.cwd] : []), "-o", outFile, "--", prompt];
}

async function viaCodex(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, write = false, m: { model?: string; effort?: string } = {}): Promise<{ code: number; text: string; err: string }> {
  const dir = mkdtempSync(join(tmpdir(), "herdr-codex-"));
  try {
    const f = join(dir, "last.txt");
    const r = await spawn(codexExecArgs(prompt, f, { write, cwd: write ? cwd : undefined, ...m }), write ? cwd : dir, timeoutMs);
    let text = ""; try { text = readFileSync(f, "utf8").trim(); } catch {}
    return { code: r.code, text, err: r.err };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// opencode: "opencode run --format json", Text der letzten Runde und Kosten aus den Ereignissen.
// Effort als Variante (--variant, gibt es nur bei "run"); "default" heißt ohne Variante.
export function opencodeRunArgs(prompt: string, model?: string, effort?: string): string[] {
  const variant = effort && effort !== "default" && /^[a-z]{2,12}$/.test(effort) ? ["--variant", effort] : [];
  return ["opencode", "run", "--format", "json", ...engineArgs("opencode", { model }), ...variant, "--", prompt];
}
export function parseOpencodeRun(out: string): { text: string; cost: number } {
  let parts: string[] = [], cost = 0;
  for (const l of out.split("\n")) {
    let e: any; try { e = JSON.parse(l); } catch { continue; }
    if (e?.type === "step_start") parts = [];
    else if (e?.type === "text" && typeof e.part?.text === "string") parts.push(e.part.text);
    else if (e?.type === "step_finish") cost += Number(e.part?.cost) || 0;
  }
  return { text: parts.join("\n").trim(), cost };
}
async function viaOpencode(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, model?: string, effort?: string): Promise<{ code: number; text: string; cost: number; err: string }> {
  const r = await spawn(opencodeRunArgs(prompt, model, effort), cwd, timeoutMs);
  const res = parseOpencodeRun(r.out);
  return { code: r.code, text: res.text, cost: res.cost, err: r.err };
}

// Antigravity: "agy -p … --output-format json" antwortet mit {conversation_id, status: SUCCESS|ERROR, response, error, usage}.
// write: Auftrag, Werkzeuge ohne Rückfrage (--dangerously-skip-permissions); sonst Modus "plan" (liest nur, ändert nichts).
// Der Auftrag steht als eigenes Argument hinter "--prompt=", damit ein führender Bindestrich nicht als Schalter gilt.
export function agyRunArgs(prompt: string, opts: { model?: string; effort?: string; write?: boolean } = {}): string[] {
  return ["agy", "--output-format", "json", ...engineArgs("agy", { model: opts.model, effort: opts.effort }),
    ...(opts.write ? ["--dangerously-skip-permissions"] : ["--mode", "plan"]), "--print=" + prompt];
}
export function parseAgyRun(out: string): { text: string; error: string } {
  const a = out.indexOf("{"), b = out.lastIndexOf("}");
  let j: any = null; if (a >= 0 && b > a) { try { j = JSON.parse(out.slice(a, b + 1)); } catch {} }
  const err = j && (j.status === "ERROR" || j.error) ? String(j.error?.message || j.error || "Fehler").slice(0, 300) : "";
  return { text: typeof j?.response === "string" && !err ? j.response.trim() : "", error: err };
}
async function viaAgy(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, o: { model?: string; effort?: string; write?: boolean } = {}): Promise<{ code: number; text: string; err: string }> {
  const r = await spawn(agyRunArgs(prompt, o), cwd, timeoutMs);
  const res = parseAgyRun(r.out);
  return { code: r.code, text: res.text, err: res.error || r.err };
}

function apiHeaders(key: string): Record<string, string> {
  return { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) };
}

export async function complete(c: Ctx, a: Ask): Promise<string> {
  if (!a.log) return completeNow(c, a);
  const model = c.provider === "openai" ? c.settings.model : a.model || (c.provider === "claude" ? a.claudeModel || "sonnet" : "");
  return recorded({ ...a.log, kind: c.provider, model, parts: askParts(c.provider, a.system, a.user, a.vars) }, () => completeNow(c, a));
}
async function completeNow(c: Ctx, a: Ask): Promise<string> {
  const timeoutMs = a.timeoutMs ?? 180_000;
  if (c.provider === "claude") {
    const r = await c.spawn(["claude", "-p", "--model", a.model || a.claudeModel || "sonnet", "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config",
      "--system-prompt", a.system, "--output-format", "json", "--", a.user], a.cwd || "/tmp", timeoutMs);
    const res = claudeResult(r.out);
    if (r.code !== 0 || !res.ok || !res.text.trim()) throw new AiError(502, (r.err || res.text || "").trim().slice(0, 300) || "Claude hat nicht geantwortet");
    return res.text.trim();
  }
  if (c.provider === "codex") {
    const r = await viaCodex(c.spawn, a.system + "\n\n" + a.user, a.cwd || "/tmp", timeoutMs, false, { model: a.model, effort: a.effort });
    if (!r.text) throw new AiError(502, r.err.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "Codex hat nicht geantwortet");
    return r.text;
  }
  if (c.provider === "agy") {
    const r = await viaAgy(c.spawn, a.system + "\n\n" + a.user, a.cwd || "/tmp", timeoutMs, { model: a.model, effort: a.effort });
    if (!r.text) throw new AiError(502, r.err.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "Antigravity hat nicht geantwortet");
    return r.text;
  }
  if (c.provider === "opencode") {
    const r = await viaOpencode(c.spawn, a.system + "\n\n" + a.user, a.cwd || "/tmp", timeoutMs, a.model, a.effort);
    if (!r.text) throw new AiError(502, r.err.trim().split("\n").slice(-3).join(" ").slice(0, 300) || "opencode hat nicht geantwortet");
    return r.text;
  }
  const f = c.fetch || fetch;
  const res = await f(c.settings.baseUrl + "/chat/completions", {
    method: "POST", headers: apiHeaders(c.key), signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model: c.settings.model, messages: [{ role: "system", content: a.system }, { role: "user", content: a.user }] }),
  }).catch(e => { throw new AiError(502, "API nicht erreichbar: " + (e?.message || e)); });
  const j: any = await res.json().catch(() => null);
  const text = String(j?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!res.ok || !text) throw new AiError(502, String(j?.error?.message || ("API antwortet mit " + res.status)).slice(0, 300));
  return text;
}

// ---------- Live-Gespräch ----------
// Für codex und openai wird ein Prozess nachgebildet, der dieselben Zeilen liefert wie "claude -p --output-format stream-json":
// stream_event mit text_delta, zum Schluss result. So bleibt talk.ts unverändert.
type Msg = { role: "system" | "user" | "assistant"; content: string; vars?: Span[] };
function fakeProc(turn: (history: Msg[], emit: (delta: string) => void, note?: TalkNote) => Promise<string>, system: string, sysVars?: Span[]): Proc {
  const history: Msg[] = [{ role: "system", content: system, vars: sysVars }];
  const queue: string[] = [];
  let wake: (() => void) | null = null, closed = false, chain = Promise.resolve();
  const push = (o: any) => { queue.push(JSON.stringify(o)); wake?.(); };
  async function* lines() {
    while (true) {
      while (queue.length) yield queue.shift()!;
      if (closed) return;
      await new Promise<void>(r => (wake = r));
      wake = null;
    }
  }
  return {
    write(line: string, note?: TalkNote) {
      let text = ""; try { text = String(JSON.parse(line)?.message?.content ?? ""); } catch { return; }
      history.push({ role: "user", content: text, vars: note?.vars });
      chain = chain.then(async () => {
        try {
          const full = await turn(history, d => push({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: d } } }), note);
          history.push({ role: "assistant", content: full });
          push({ type: "result", result: full });
        } catch (e: any) {
          const msg = "Das ging gerade nicht: " + String(e?.message || e).slice(0, 200);
          history.push({ role: "assistant", content: msg });
          push({ type: "result", result: msg });
        }
      });
    },
    lines: lines(),
    kill() { closed = true; wake?.(); },
  };
}

// OpenAI-kompatibel mit Streaming (Server-Sent Events); ohne Streaming-Unterstützung kommt die Antwort am Stück
async function apiTurn(c: Ctx, all: Msg[], emit: (d: string) => void): Promise<string> {
  const f = c.fetch || fetch, history = all.map(({ role, content }) => ({ role, content }));
  const res = await f(c.settings.baseUrl + "/chat/completions", {
    method: "POST", headers: apiHeaders(c.key), signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({ model: c.settings.model, messages: history, stream: true }),
  });
  if (!res.ok) throw new Error("API antwortet mit " + res.status);
  const type = res.headers.get("content-type") || "";
  if (!type.includes("event-stream")) {
    const j: any = await res.json();
    const t = String(j?.choices?.[0]?.message?.content ?? "");
    emit(t); return t;
  }
  const dec = new TextDecoder(); let buf = "", full = "", think = false;
  for await (const chunk of res.body as any as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l.startsWith("data:")) continue;
      const data = l.slice(5).trim();
      if (data === "[DONE]") continue;
      let d = ""; try { d = String(JSON.parse(data)?.choices?.[0]?.delta?.content ?? ""); } catch { continue; }
      // Denkblöcke lokaler Modelle (<think>…</think>) nicht vorlesen
      if (d.includes("<think>")) think = true;
      if (think) { if (d.includes("</think>")) { think = false; d = d.split("</think>").pop() || ""; } else continue; }
      if (d) { full += d; emit(d); }
    }
  }
  return full;
}

// Codex, Antigravity und opencode im Gespräch: ganzer Verlauf als ein Aufruf, Antwort am Stück
const cliPrompt = (history: Msg[]): Marked => mark(...history.flatMap(m => [m.role === "system" ? "" : m.role === "user" ? "NUTZER: " : "DU: ", new Marked(m.content, m.vars), "\n\n"]), "DU:");
async function cliTurn(c: Ctx, model: string | undefined, prompt: string, emit: (d: string) => void): Promise<string> {
  const r = c.provider === "opencode" ? await viaOpencode(c.spawn, prompt, "/tmp", 120_000, model)
    : c.provider === "agy" ? await viaAgy(c.spawn, prompt, "/tmp", 120_000, { model })
      : await viaCodex(c.spawn, prompt, "/tmp", 120_000, false, { model });
  const who = ({ opencode: "opencode", agy: "Antigravity" } as Record<string, string>)[c.provider] || "Codex";
  if (!r.text) throw new Error(r.err.trim().split("\n").pop() || who + " hat nicht geantwortet");
  emit(r.text); return r.text;
}

// model: Modell fürs Gespräch aus dem Katalog des Anbieters (bei der eigenen API das eingestellte)
// log: Eintrag je Runde im Prompt-Verlauf, mit allem, was in dieser Runde rausgeht. Claude behält das Gespräch selbst
// und bekommt nur die neue Nachricht (beim ersten Mal mit Systemprompt), die übrigen jedes Mal alles bisher Gesagte.
export function talkStarter(c: Ctx, claudeStart: StartProc, log?: PromptMeta): StartProc {
  const entry = (model: string, note: TalkNote | undefined, parts: PromptPart[]) => log
    ? { ...log, kind: c.provider, model: c.provider === "openai" ? c.settings.model : model, auto: note?.auto, ask: note?.ask, parts } : null;
  if (c.provider === "claude") {
    if (!log) return claudeStart;
    return (model, system, sysVars) => {
      const p = claudeStart(model, system, sysVars); let first = true;
      return { ...p, write(line, note) {
        const e = entry(model, note, [...(first ? [{ k: "system" as const, text: system, vars: sysVars }] : []), { k: "user", text: String(JSON.parse(line)?.message?.content ?? ""), vars: note?.vars }]);
        first = false;
        const done = e && recordPrompt(e);
        p.write(line, note);
        done?.(p.error);
      } };
    };
  }
  return (model, system, sysVars) => fakeProc(async (h, emit, note) => {
    const api = c.provider === "openai", whole = api ? null : cliPrompt(h);
    const e = entry(model, note, whole ? [{ k: "user", text: whole.text, vars: whole.vars }] : h.map(m => ({ k: m.role, text: m.content, vars: m.vars })));
    const run = () => whole ? cliTurn(c, model || undefined, whole.text, emit) : apiTurn(c, h, emit);
    return e ? recorded(e, run) : run();
  }, system, sysVars);
}

// ---------- Aufträge ----------
export type JobOut = { code: number; text: string; cost: number; ok: boolean; err: string };
// Codex-Auftrag: darf im Ordner schreiben und ins Netz, sonst nichts. Mails schickt die App selbst (mail.ts)
export async function runCodexJob(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, m: { model?: string; effort?: string } = {}): Promise<JobOut> {
  const r = await viaCodex(spawn, prompt, cwd, timeoutMs, true, m);
  return { code: r.code, text: r.text, cost: 0, ok: r.code === 0 && !!r.text, err: r.err };
}
// Antigravity-Auftrag: im Ordner des Auftrags, Werkzeuge ohne Rückfrage
export async function runAgyJob(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, m: { model?: string; effort?: string } = {}): Promise<JobOut> {
  const r = await viaAgy(spawn, prompt, cwd, timeoutMs, { ...m, write: true });
  return { code: r.code, text: r.text, cost: 0, ok: r.code === 0 && !!r.text, err: r.err };
}
// opencode-Auftrag: läuft im Ordner des Auftrags mit dem gewählten Modell
export async function runOpencodeJob(spawn: Spawn, prompt: string, cwd: string, timeoutMs: number, model?: string, effort?: string): Promise<JobOut> {
  const r = await viaOpencode(spawn, prompt, cwd, timeoutMs, model, effort);
  return { code: r.code, text: r.text, cost: r.cost, ok: r.code === 0 && !!r.text, err: r.err };
}
