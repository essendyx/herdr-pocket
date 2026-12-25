// Übernommene Wechsel von Modell und Effort je Sitzung, für den Hinweis im Chat ("Modell geändert: Opus, Effort Mittel").
// Eingetragen wird erst nach der wirklichen Umstellung. Im Verlauf der Agents steht davon nichts, der Chat setzt die Hinweise
// nach ihrer Zeit zwischen die Nachrichten.
import type { CfgWish } from "./queue.ts";

export type CfgNote = CfgWish & { at: number };
const PER_SESSION = 50, SESSIONS = 300;

export class CfgNotes {
  private n: Record<string, CfgNote[]> = {};
  constructor(raw: unknown, private save: (v: Record<string, CfgNote[]>) => void) {
    for (const [sid, l] of Object.entries((raw || {}) as object)) if (Array.isArray(l)) {
      const ok = l.filter((x: any) => x && typeof x.at === "number" && (typeof x.model === "string" || typeof x.effort === "string"));
      if (ok.length) this.n[sid] = ok;
    }
  }
  list(sid: string | null | undefined): CfgNote[] { return (sid && this.n[sid]) || []; }
  add(sid: string, cfg: CfgWish, at = Date.now()) {
    const l = [...this.list(sid), { at, ...(cfg.model ? { model: cfg.model } : {}), ...(cfg.effort ? { effort: cfg.effort } : {}) }].slice(-PER_SESSION);
    this.n[sid] = l;
    // Zu viele Sitzungen: die mit dem ältesten letzten Wechsel fallen weg
    const ids = Object.keys(this.n).sort((a, b) => this.n[b].at(-1)!.at - this.n[a].at(-1)!.at);
    for (const x of ids.slice(SESSIONS)) delete this.n[x];
    this.save(this.n);
  }
}
