// Zeilen je Agent in der Seitenleiste (settings.json, agentRows): 1, 2 oder 3. Zeile 1 (Punkt, Projekt, Marken, Zeit) ist fest,
// die Zeilen darunter bestehen aus Bausteinen. Steht der Titel in keiner davon, bleibt er in Zeile 1. Gezeichnet in
// web/app/list.js, dort steht dieselbe Liste und Vorgabe (tests/web-agentrows.test.ts vergleicht).
export const ROW_PARTS = ["title", "kind", "model", "mode", "effort", "branch", "plan", "ctx", "cost"] as const;
export type RowPart = (typeof ROW_PARTS)[number];
// two: Zeile 2 bei zwei Zeilen; three: Zeile 2 und 3 bei drei Zeilen
export type AgentRows = { lines: 1 | 2 | 3; two: RowPart[]; three: [RowPart[], RowPart[]] };
export const ROWS_DEFAULT: AgentRows = { lines: 1, two: ["kind", "model", "mode", "effort", "branch"], three: [["title"], ["kind", "model", "mode", "effort", "branch"]] };

// Aus einer Anfrage: Gültiges übernehmen, sonst gilt der bisherige Stand (auch "nicht gesetzt")
export function cleanRows(raw: any, prev: AgentRows | undefined): AgentRows | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return prev;
  const cur = prev || ROWS_DEFAULT;
  const parts = (v: any[]) => ROW_PARTS.filter(p => v.includes(p));
  let three = cur.three;
  if (Array.isArray(raw.three) && raw.three.length === 2 && raw.three.every(Array.isArray)) {
    const a = parts(raw.three[0]);
    three = [a, parts(raw.three[1]).filter(p => !a.includes(p))];
  }
  return { lines: [1, 2, 3].includes(raw.lines) ? raw.lines : cur.lines, two: Array.isArray(raw.two) ? parts(raw.two) : cur.two, three };
}
