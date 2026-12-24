// Prompts mit Markierung der eingesetzten Variablen: Jede Stelle, die einen Prompt zusammensetzt, merkt sich beim
// Einsetzen, von wo bis wo der Wert steht und wie die Variable heißt. So zeigt der Prompt-Verlauf (promptlog.ts), was
// woher kam, ohne den fertigen Text nachträglich abzusuchen. Positionen zählen wie String.length (UTF-16).
export type Span = { n: string; a: number; b: number };
export class Marked {
  constructor(public text: string, public vars: Span[] = []) {}
  toString() { return this.text; }
}
type Var = { n: string; x: string | Marked };
type Piece = string | number | Marked | Var | null | undefined | false;
// Wert einer Variablen; steckt in ihm schon etwas Markiertes, gilt der äußere Name
export const v = (n: string, x: unknown): Var => ({ n, x: x instanceof Marked ? x : String(x ?? "") });
export const shift = (vars: Span[] | undefined, by: number): Span[] => (vars || []).map(s => ({ n: s.n, a: s.a + by, b: s.b + by }));

export function mark(...parts: Piece[]): Marked {
  let text = ""; const vars: Span[] = [];
  for (const p of parts) {
    if (p === null || p === undefined || p === false) continue;
    if (p instanceof Marked) { vars.push(...shift(p.vars, text.length)); text += p.text; continue; }
    if (typeof p === "object") {
      const t = String(p.x), a = text.length;
      text += t;
      if (t) vars.push({ n: p.n, a, b: text.length });
      continue;
    }
    text += p;
  }
  return new Marked(text, vars);
}
// Als Schablone: tpl`Projekt: ${v("projekt", name)}`. Werte ohne v() sind fester Text.
export const tpl = (s: TemplateStringsArray, ...vals: Piece[]): Marked => mark(...s.flatMap((x, i) => i < vals.length ? [x, vals[i]] : [x]));
export const joinMarked = (list: Piece[], sep: string): Marked => mark(...list.flatMap((x, i) => i ? [sep, x] : [x]));

// Angaben von außen (Oberfläche, gespeicherte Warteschlange) prüfen: nur Stellen, die es im Text gibt, der Reihe nach
// und ohne Überschneidung. by: Verschiebung, wenn der Text vorne gekürzt wurde.
export const MAX_SPANS = 500;
export function cleanSpans(raw: unknown, text: string, by = 0): Span[] {
  if (!Array.isArray(raw)) return [];
  const ok = raw.slice(0, MAX_SPANS).filter(s => s && typeof s.n === "string" && s.n.trim() && Number.isInteger(s.a) && Number.isInteger(s.b))
    .map(s => ({ n: s.n.trim().slice(0, 60), a: Math.max(0, s.a + by), b: Math.min(text.length, s.b + by) }))
    .filter(s => s.b > s.a).sort((x, y) => x.a - y.a);
  let end = 0;
  return ok.filter(s => { if (s.a < end) return false; end = s.b; return true; });
}
