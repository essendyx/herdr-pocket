// Nachricht, die ein Plugin-Hook verworfen hat (z. B. cache-tax bei kaltem Cache). Claude Code behält den Text nicht,
// darum merkt sich die App, was sie zuletzt geschickt hat, und bietet "Trotzdem senden" oder "Nicht senden" an.

export type DropView = { title: string; text: string; cost: string | null };

const num = (s: string) => Number(s.replace(/,/g, ""));
const de = (n: number) => n.toLocaleString("de-DE");
const usd = (n: number) => n.toFixed(2).replace(".", ",") + " $";

export function describeDrop(reason: string): DropView {
  const m = /went cold (\S+) ago\. Sending this re-writes up to ([\d,]+) tokens .*?= \$([\d.]+)(?: \(a warm turn would have cost \$([\d.]+)\))?/.exec(reason);
  if (!m) return { title: "Nachricht von einem Plugin angehalten", text: reason, cost: null };
  const hold = /hold the cache for (\S+?)\.?\s/.exec(reason);
  const cost = usd(Number(m[3]));
  const text = "Seit " + m[1] + " keine Antwort mehr, der Zwischenspeicher ist abgelaufen. Senden schreibt bis zu " + de(num(m[2])) + " Tokens neu, etwa " + cost + " zu API-Preisen" +
    (m[4] ? " (warm wären es " + usd(Number(m[4])) + ")" : "") + "." + (hold ? " Danach hält keepwarm den Cache " + hold[1] + " warm." : "");
  return { title: "Cache ist kalt, Nachricht nicht gesendet", text, cost };
}

// Die App-Nachricht gehört zum Verwerfen, wenn sie kurz davor (oder wegen Uhrzeit-Unschärfe kurz danach) raus ging
export function matchSent(sent: { text: string; at: number } | undefined, dropAt: number): string | null {
  if (!sent) return null;
  return sent.at >= dropAt - 120_000 && sent.at <= dropAt + 10_000 ? sent.text : null;
}

// Angehaltene Nachricht heißt: der Agent wartet auf deine Entscheidung (senden oder verwerfen), auch wenn herdr "fertig"
// meldet. Liste, Zähler, MCP und Mitteilung behandeln ihn darum wie eine offene Freigabe.
export function heldStatus<S extends string>(status: S, held: boolean): S | "blocked" {
  return held && status !== "working" && status !== "blocked" ? "blocked" : status;
}

// Merkt je Agent die offene angehaltene Nachricht. update meldet true genau einmal je Nachricht, und nur wenn sie frisch
// ist: nach einem Neustart der App sollen nicht alle alten noch einmal eine Mitteilung bringen.
export const DROP_FRESH_MS = 10 * 60_000;
export class HeldDrops {
  private open = new Map<string, string>();
  private told = new Set<string>();
  constructor(private now = () => Date.now()) {}
  update(pane: string, drop: { id: string; at: number } | null): boolean {
    if (!drop) { this.open.delete(pane); return false; }
    this.open.set(pane, drop.id);
    if (this.told.has(drop.id) || this.now() - drop.at >= DROP_FRESH_MS) return false;
    this.told.add(drop.id);
    if (this.told.size > 200) this.told.delete(this.told.values().next().value!);
    return true;
  }
  has(pane: string) { return this.open.has(pane); }
  is(pane: string, id: string) { return this.open.get(pane) === id; }
  keepOnly(panes: Set<string>) { for (const k of [...this.open.keys()]) if (!panes.has(k)) this.open.delete(k); }
}

export function pruneDismissed(d: Record<string, number>, now = Date.now()): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(d)) if (now - v < 7 * 86_400_000) out[k] = v;
  return out;
}
