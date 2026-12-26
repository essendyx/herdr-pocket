// Abo-Verbrauch (5 Stunden, Woche). Kommt aus usage.json, die bin/usage-statusline.sh als Statuszeile von Claude Code schreibt.
export type Window = { pct: number; resetsAt: number } | null;
export type Usage = { at: number; five: Window; week: Window };

function win(w: any, nowSec: number): Window {
  if (!w || typeof w.used_percentage !== "number" || !isFinite(w.used_percentage)) return null;
  const r = typeof w.resets_at === "number" ? w.resets_at : 0;
  if (r && r <= nowSec) return null;
  return { pct: Math.round(Math.max(0, Math.min(100, w.used_percentage))), resetsAt: r * 1000 };
}

export function usageView(raw: any, nowSec = Date.now() / 1000): Usage | null {
  const rl = raw?.rate_limits;
  if (!rl) return null;
  const five = win(rl.five_hour, nowSec), week = win(rl.seven_day, nowSec);
  if (!five && !week) return null;
  return { at: (Number(raw.at) || 0) * 1000, five, week };
}

// Innerhalb eines Fensters (gleicher Zeitpunkt des Zurücksetzens) steigt der Verbrauch nur. Claude Code merkt sich den Stand
// aber je Sitzung aus deren letzter Anfrage, und ruhende Sitzungen schreiben diesen alten Stand beim Neuzeichnen der
// Statuszeile erneut (5-Stunden-Anzeige springt z. B. zwischen 4 und 9 %). Deshalb gilt je Fenster der höchste gesehene
// Wert. Für Claude entscheidet UsageTracker zusätzlich, ob das Limit zurückgesetzt wurde.
// prev nur vom selben Konto übergeben; abgelaufene Fenster fallen weg.
const SAME_WINDOW_MS = 10 * 60_000;   // Codex meldet den Zeitpunkt mit ein paar Sekunden Abweichung
export function keepHigher(prev: Usage | null, next: Usage | null, now = Date.now()): Usage | null {
  if (!prev) return next;
  const pick = (p: Window, n: Window): Window => {
    const pv = p && p.resetsAt > now ? p : null;
    if (!n) return pv;
    if (pv && Math.abs(pv.resetsAt - n.resetsAt) < SAME_WINDOW_MS && pv.pct > n.pct) return pv;
    return n;
  };
  const five = pick(prev.five, next?.five ?? null), week = pick(prev.week, next?.week ?? null);
  if (!five && !week) return null;
  return { at: Math.max(prev.at, next?.at ?? 0), five, week };
}

// Claude: höchster Stand je Fenster, erkennt aber auch, wenn Anthropic das Limit zurücksetzt, ohne dass sich das Fenster ändert.
// Woran nicht: an der Änderungszeit des Verlaufs. Eine geweckte Sitzung schreibt ihn schon beim Absenden, meldet bis zur
// ersten Antwort aber noch ihren alten Stand. Verlässlich ist nur, dass sich der Wert einer Sitzung ändert, denn das kommt
// immer aus einer neuen Antwort. Niedriger gilt darum nur bei mindestens MIN_DROP Punkten Abstand (parallele Anfragen
// überholen sich um einen Punkt), und wenn der Wert derselben Sitzung selbst so weit gefallen ist oder sich geändert hat,
// während der höchste Stand schon länger als OLD_MS feststeht. Danach (reset) zählt Höheres nur aus einer Sitzung, deren
// Wert gestiegen ist: Ruhende melden weiter den Stand von vor dem Zurücksetzen.
const MIN_DROP = 3, OLD_MS = 30 * 60_000, MAX_SEEN = 200;
const WINS = ["five", "week"] as const;
type Mark = { since: number; reset?: boolean };
export type TrackerState = { good: Usage | null; marks: { five?: Mark; week?: Mark } };
export class UsageTracker {
  private seen = new Map<string, { five?: Window; week?: Window }>();
  constructor(public state: TrackerState = { good: null, marks: {} }) {}
  // tp: Verlauf der Sitzung, von der der Stand stammt ("": unbekannt)
  take(next: Usage | null, tp: string, now = Date.now()): Usage | null {
    const prev = this.state.good, marks: TrackerState["marks"] = {}, out: { five: Window; week: Window } = { five: null, week: null };
    const mine = (tp && this.seen.get(tp)) || {}, same = (a: Window | undefined, b: Window) => !!a && !!b && Math.abs(a.resetsAt - b.resetsAt) < SAME_WINDOW_MS;
    for (const k of WINS) {
      const p = prev?.[k] && prev[k]!.resetsAt > now ? prev[k] : null, n = next?.[k] ?? null, mark = this.state.marks[k];
      const own = same(mine[k], n) ? mine[k]! : null;
      let take = !!n, reset = false;
      if (p && n && same(p, n)) {
        if (n.pct < p.pct) take = reset = !!own && p.pct - n.pct >= MIN_DROP && (own.pct - n.pct >= MIN_DROP || (own.pct !== n.pct && now - (mark?.since ?? now) >= OLD_MS));
        else { take = n.pct === p.pct || !mark?.reset || (!!own && n.pct > own.pct); reset = !!mark?.reset; }
      // Anderes Fenster: das spätere gilt, das frühere nur, wenn die Sitzung darin gerade neue Werte bekommt
      } else if (p && n) take = n.resetsAt > p.resetsAt || (!!own && own.pct !== n.pct);
      out[k] = take ? n : p;
      if (out[k]) marks[k] = take && !(p && same(p, n) && p.pct === n!.pct) ? { since: now, ...(reset ? { reset } : {}) } : mark ?? { since: now };
    }
    if (tp && next) {
      this.seen.delete(tp); this.seen.set(tp, { five: next.five, week: next.week });
      if (this.seen.size > MAX_SEEN) this.seen.delete(this.seen.keys().next().value!);
    }
    const good = out.five || out.week ? { at: Math.max(prev?.at ?? 0, next?.at ?? 0), ...out } : null;
    this.state = { good, marks };
    return good;
  }
}

// Warnung, wenn ein Fenster 80 bzw. 95 Prozent erreicht: je Fenster und Zurücksetzen nur die höchste neu erreichte Schwelle.
// sent: bereits gemeldete Schlüssel "fenster:resetsAt:schwelle"; Einträge vergangener Fenster fallen weg.
export const LIMIT_THRESHOLDS = [80, 95];
export type LimitAlert = { win: "five" | "week"; pct: number; threshold: number; resetsAt: number };
export function limitAlerts(u: Usage | null, sent: string[]): { alerts: LimitAlert[]; sent: string[] } {
  const alerts: LimitAlert[] = [], keep: string[] = [];
  for (const win of ["five", "week"] as const) {
    const w = u?.[win];
    if (!w) continue;
    // Codex meldet den Zeitpunkt je Ereignis mit ein paar Sekunden Abweichung: bis 10 Minuten gilt als dasselbe Fenster
    const mine = sent.filter(k => { const [kw, ts] = k.split(":"); return kw === win && Math.abs(Number(ts) - w.resetsAt) < 10 * 60_000; });
    keep.push(...mine);
    const done = new Set(mine.map(k => Number(k.split(":")[2])));
    const hit = LIMIT_THRESHOLDS.filter(t => w.pct >= t);
    const top = hit[hit.length - 1];
    if (top === undefined || done.has(top)) continue;
    alerts.push({ win, pct: w.pct, threshold: top, resetsAt: w.resetsAt });
    for (const t of hit) if (!done.has(t)) keep.push(`${win}:${w.resetsAt}:${t}`);
  }
  return { alerts, sent: keep };
}

// Wann eine Nachricht zugestellt werden soll: fester Zeitpunkt (höchstens 30 Tage voraus) oder eine Minute nach dem
// Zurücksetzen des 5-Stunden-Fensters bzw. des Wochenlimits. undefined: sofort bzw. sobald der Agent frei ist.
export function sendAt(b: { at?: unknown; afterReset?: unknown }, u: Usage | null, now = Date.now()): number | undefined {
  if (b.afterReset === "five" || b.afterReset === "week") {
    const w = u?.[b.afterReset];
    if (!w || !w.resetsAt || w.resetsAt <= now) throw new Error("Kein bekannter Zeitpunkt für das Zurücksetzen des Limits");
    return w.resetsAt + 60_000;
  }
  if (b.at === undefined || b.at === null || b.at === "") return undefined;
  const t = Number(b.at);
  if (!Number.isFinite(t) || t <= now || t > now + 30 * 86_400_000) throw new Error("Zeitpunkt ungültig (in der Zukunft, höchstens 30 Tage)");
  return t;
}

// Abo der Agent-Art: Claude aus usage.json (Statuszeile), Codex aus seinen Sitzungsdateien; Antigravity und
// opencode schreiben keine Grenzen mit
export function usageFor(kind: string | undefined, src: { claude: () => Usage | null; codex: () => Usage | null }): Usage | null {
  if (kind === "codex") return src.codex();
  if (!kind || kind === "claude") return src.claude();
  return null;
}
