// Agents für den persönlichen Assistenten: Überblick, Stand, offene Fragen, Antworten und Aufträge. Erreichbar nur über einen
// Socket für den eigenen Benutzer, nie über das Netz. Ob etwas hinausgehen darf (gesprochenes Ja), entscheidet der Dienst.
import { chmodSync, rmSync } from "fs";
import { overview, type OvAgent, type OvBrief } from "./talkall.ts";

type Question = { hash: string; kind: string; title: string; question: string; detail: string; options: string[]; freeText: number | null; multi?: boolean };
export type AgentDeps = {
  on: () => boolean; // Schalter in den Einstellungen
  agents: () => Promise<OvAgent[]>;
  brief: () => Promise<OvBrief | null>;
  dialog: (id: string) => Promise<Question | null>;
  answer: (id: string, hash: string, option: number) => Promise<unknown>;
  answerText: (id: string, hash: string, text: string) => Promise<unknown>;
  forward: (id: string, text: string) => Promise<boolean>; // true: in der Warteschlange
};
const MAX = 16_000; // wird vorgelesen, da zählt die Antwortzeit
const STATUS: Record<string, string> = { blocked: "wartet auf eine Antwort", working: "arbeitet", done: "ist fertig", idle: "ist fertig" };
const nameOf = (a: OvAgent) => a.project + (a.title && a.title !== a.project ? ", " + a.title : "");
const own = { of: (id: string) => id }; // Kennungen statt Marken: sie gelten über das Gespräch hinaus

export function assistantAgents(d: AgentDeps) {
  const awake = async (id: unknown) => {
    const a = (await d.agents()).find(x => x.id === id && x.status !== "sleep");
    if (!a) throw new Error("Agent nicht gefunden");
    return a;
  };
  return async (tool: string, args: any): Promise<any> => {
    if (tool === "overview") return { text: overview(await d.agents(), await d.brief().catch(() => null), own, Date.now(), MAX) };
    if (tool === "state") return (await d.agents()).filter(a => a.status !== "sleep").map(a => ({ id: a.id, name: nameOf(a), status: a.status, since: a.since, hash: a.dialog?.hash ?? null,
      line: `${nameOf(a)} ${STATUS[a.status] || a.status}` + (a.dialog ? ": " + [a.dialog.title, a.dialog.question].filter(Boolean).join(". ").slice(0, 600) + " Möglichkeiten: " + a.dialog.options.map((o, i) => `${i + 1}) ${o.slice(0, 120)}`).join(", ") : "") }));
    if (tool === "dialog") {
      const a = await awake(args.agent), q = await d.dialog(a.id);
      return q && { name: nameOf(a), hash: q.hash, kind: q.kind, title: q.title, question: q.question, detail: q.detail, options: q.options, freeText: q.freeText, multi: !!q.multi };
    }
    const text = typeof args.text === "string" ? args.text.trim() : "";
    if (tool === "answer") {
      const a = await awake(args.agent), hash = String(args.hash || "");
      if (text) await d.answerText(a.id, hash, text);
      else if (Number.isInteger(args.option)) await d.answer(a.id, hash, args.option);
      else throw new Error("Leere Nachricht");
      return { ok: true };
    }
    if (tool === "send") {
      if (!text) throw new Error("Leere Nachricht");
      if (text.length > 20_000) throw new Error("Der Auftrag ist zu lang");
      return { queued: await d.forward((await awake(args.agent)).id, text) };
    }
    throw new Error("Unbekannt");
  };
}

export function serveAssistantAgents(path: string, d: AgentDeps) {
  const call = assistantAgents(d);
  rmSync(path, { force: true });
  const s = Bun.serve({ unix: path, async fetch(req) {
    if (!d.on()) return Response.json({ error: "Der Assistent ist nicht eingeschaltet" }, { status: 503 });
    try {
      const b = await req.json() as any;
      return Response.json(await call(String(b.tool), b.args ?? {}));
    } catch (e: any) { return Response.json({ error: String(e?.message || "Fehler").slice(0, 300) }, { status: 400 }); }
  } });
  chmodSync(path, 0o600);
  return s;
}
