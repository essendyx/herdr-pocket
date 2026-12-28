// Agent-Liste (settings.json, agentRows): immer drei Zeilen. Zeile 1 (Projekt, Marken, Zeit) ist fest, die Zeilen 2 und 3
// bestehen aus Bausteinen (three). Steht der Titel in keiner davon, bleibt er in Zeile 1. Gezeichnet in web/app/list.js,
// dort steht dieselbe Liste und Vorgabe (tests/web-agentrows.test.ts vergleicht).
export const ROW_PARTS = ["title", "kind", "model", "mode", "effort", "branch", "plan", "ctx", "cost"] as const;
export type RowPart = (typeof ROW_PARTS)[number];
// lines und two wertet diese Version nicht aus. Bis 2.93 war die Anzahl der Zeilen wählbar (1, 2 oder 3): sie stehen nur
// noch da, damit eine ältere Version nach einem Rücksprung dieselbe Liste zeigt.
export type AgentRows = { lines: 3; two: RowPart[]; three: [RowPart[], RowPart[]] };
export const ROWS_DEFAULT: AgentRows = { lines: 3, two: [], three: [["title"], ["kind", "model", "mode", "effort", "branch"]] };

const parts = (v: any[]) => ROW_PARTS.filter(p => v.includes(p));
// Gespeichertes oder Gesendetes lesen: Unbekanntes fällt weg, ein Baustein steht nur in einer Zeile. Alte Werte (ein- oder
// zweizeilig) und Unlesbares ergeben die Vorgabe bzw. fallback.
export function rowsOf(raw: any, fallback: AgentRows = ROWS_DEFAULT): AgentRows {
  const t = raw?.three;
  if (!Array.isArray(t) || t.length !== 2 || !t.every(Array.isArray)) return fallback;
  const a = parts(t[0]);
  return { lines: 3, two: [], three: [a, parts(t[1]).filter(p => !a.includes(p))] };
}
// Aus einer Anfrage: Gültiges übernehmen, sonst gilt der bisherige Stand (auch "nicht gesetzt")
export function cleanRows(raw: any, prev: unknown): AgentRows | undefined {
  const cur = prev ? rowsOf(prev) : undefined;
  return raw && typeof raw === "object" ? rowsOf(raw, cur ?? ROWS_DEFAULT) : cur;
}
