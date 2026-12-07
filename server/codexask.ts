// Codex-Fragen (request_user_input) strukturiert aus dem Sitzungsprotokoll statt vom Bildschirm.
// Codex schreibt den Werkzeugaufruf mit allen Fragen und Optionen als JSON in die Rollout-Datei, sobald das Modell fragt,
// und die Antwort (function_call_output) erst, wenn sie abgeschickt ist. Offen ist also ein Aufruf ohne Ausgabe.
// Text, Optionen und Beschreibungen hängen damit nicht mehr an der Darstellung im Terminal, die sich mit jedem
// Codex-Update ändern kann. Vom Bildschirm braucht es nur noch, welche Frage gerade dran ist und wo der Zeiger steht.
import { createHash } from "crypto";
import { statSync } from "fs";
import type { Dialog } from "./prompt.ts";

export type CxOption = { label: string; description: string };
export type CxQuestion = { id: string; header: string; question: string; options: CxOption[] };
export type CxPending = { callId: string; questions: CxQuestion[] };

const str = (v: unknown) => typeof v === "string" ? v : "";
function questionsOf(args: unknown): CxQuestion[] | null {
  let o: any = args;
  if (typeof o === "string") { try { o = JSON.parse(o); } catch { return null; } }
  if (!o || !Array.isArray(o.questions) || !o.questions.length) return null;
  const qs = o.questions.map((q: any) => ({
    id: str(q?.id), header: str(q?.header), question: str(q?.question),
    options: Array.isArray(q?.options) ? q.options.map((x: any) => ({ label: str(x?.label), description: str(x?.description) })).filter((x: CxOption) => x.label) : [],
  }));
  return qs.every((q: CxQuestion) => q.question) ? qs : null;
}

// Letzter request_user_input-Aufruf ohne Antwort im Protokolltext (JSONL), sonst null
export function pendingQuestion(text: string): CxPending | null {
  const lines = text.split("\n");
  const answered = new Set<string>();
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l.includes('"call_id"')) continue;
    let o: any; try { o = JSON.parse(l); } catch { continue; }
    const p = o?.payload;
    if (!p || typeof p.call_id !== "string") continue;
    if (p.type === "function_call_output") { answered.add(p.call_id); continue; }
    if (p.type !== "function_call" || p.name !== "request_user_input") continue;
    // Der jüngste Aufruf entscheidet: ist er beantwortet, ist keine Frage offen
    if (answered.has(p.call_id)) return null;
    const questions = questionsOf(p.arguments);
    return questions ? { callId: p.call_id, questions } : null;
  }
  return null;
}

// Nur das Ende der Datei lesen (Rollouts werden mehrere MB groß); je Datei nach Größe und Zeit zwischengespeichert
const TAIL = 1 << 20;
const cache = new Map<string, { key: string; val: CxPending | null }>();
export async function pendingQuestionFile(path: string): Promise<CxPending | null> {
  let st; try { st = statSync(path); } catch { return null; }
  const key = st.size + ":" + st.mtimeMs;
  const hit = cache.get(path);
  if (hit && hit.key === key) return hit.val;
  const f = Bun.file(path);
  let text = await f.slice(Math.max(0, st.size - TAIL), st.size).text();
  if (st.size > TAIL) text = text.slice(text.indexOf("\n") + 1);
  const val = pendingQuestion(text);
  if (cache.size > 100) cache.clear();
  cache.set(path, { key, val });
  return val;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
// Kommt ein Text (ggf. umgebrochen) auf dem Bildschirm vor? Verglichen wird der Anfang, Umbrüche zählen als Leerzeichen
function onScreen(flat: string, text: string): boolean {
  const t = norm(text).slice(0, 40);
  return t.length > 0 && flat.includes(t);
}
const OTHER = "None of the above";

// Welche Frage ist dran: deren Text steht auf dem Bildschirm (bei mehreren die letzte, die vorkommt)
function stepOf(p: CxPending, flat: string): number {
  let step = -1;
  p.questions.forEach((q, k) => { if (onScreen(flat, q.question)) step = k; });
  return step;
}

// Zeiger: die Zeile mit der Option beginnt mit einem Zeichen vor der Nummer bzw. dem Text (›, ❯, >, ▸ ...)
function cursorOf(lines: string[], labels: string[]): number | null {
  for (const l of lines) {
    const m = l.match(/^\s*([^\s\w.(\[]{1,2})\s*(?:\d+[.)]\s*)?(.*)$/u);
    if (!m) continue;
    const rest = norm(m[2]);
    const k = labels.findIndex(x => rest.startsWith(norm(x)));
    if (k >= 0) return k + 1;
  }
  return null;
}

// Bildschirm-Dialog mit den Daten aus dem Protokoll zusammenführen.
// d: was parseDialog vom Bildschirm erkannt hat (oder null). Ergebnis null = nichts Verlässliches, dann bleibt es bei d.
export function codexQuestionDialog(p: CxPending, screen: string, d: Dialog | null): Dialog | null {
  // Ein erkanntes Formularfeld (MCP) oder eine Freigabe gehört nicht zu request_user_input
  if (d && (d.kind !== "question" || d.input || (d.title && d.title !== "Codex"))) return null;
  const lines = screen.split("\n");
  const flat = norm(screen);
  // Notizfeld offen: der Bildschirm zeigt nur noch die Notiz, dann gilt der erkannte Dialog bzw. gar keiner
  let step = d?.step ?? stepOf(p, flat);
  if (step < 0 || step >= p.questions.length) return null;
  const q = p.questions[step];
  if (!d && !onScreen(flat, q.question)) return null;
  const labels = [...q.options.map(o => o.label), OTHER];
  const cursor = d?.cursor ?? cursorOf(lines, labels);
  // Ohne bekannten Zeiger keine Knöpfe: Pfeiltasten vom falschen Platz aus würden die falsche Option wählen
  if (cursor == null) return null;
  const n = p.questions.length;
  const out: Dialog = {
    hash: d?.hash ?? createHash("sha256").update(["codex-rui", p.callId, String(step)].join("\n")).digest("hex").slice(0, 16),
    kind: "question", title: q.header || "Codex", question: q.question, detail: "",
    options: labels, descs: [...q.options.map(o => o.description), "Eigene Antwort als Notiz"],
    freeText: labels.length, cursor: Math.min(cursor, labels.length), nav: "list", notes: true,
  };
  if (n > 1) { out.step = step; out.tabs = p.questions.map((x, k) => ({ label: x.header || String(k + 1), done: k < step })); }
  return out;
}
