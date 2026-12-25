// Zustellung aus der Warteschlange (queue.ts): Nachrichten gehen an den Agent, ein Eintrag mit cfg stellt Modell oder Effort um.
// Beides läuft über dieselbe Reihenfolge und dieselbe Sperre (delivering), es ist je Agent immer nur ein Eintrag unterwegs.
//
// Kein Agent kann mitten in einem Schritt das Modell wechseln: Claude, Codex und Antigravity setzen die Sitzung dafür neu
// gestartet fort, opencode ebenso (nur sein Effort geht ohne Neustart). Darum wartet die Umstellung auf das Ende des Zuges.
// - Nach einer Umstellung gibt es keinen Arbeitszug, dessen Ende den nächsten Eintrag auslöst: next macht selbst weiter.
// - Kann gerade nicht umgestellt werden (CfgBusy: Agent arbeitet wieder, Frage offen), wartet der Eintrag vorn weiter.
// - Scheitert sie, bleibt der Eintrag mit err stehen und hält alles dahinter auf: diese Nachrichten sollten mit dem neuen
//   Modell laufen. Der Nutzer versucht es erneut oder verwirft die Umstellung.
import { metaOf, type CfgWish, type PromptQueue, type QueueEntry, type SendMeta } from "./queue.ts";
import type { Status } from "./model.ts";

export class CfgBusy extends Error {}
export type DeliverDeps = {
  queue: PromptQueue;
  // Agents, an die gerade etwas zugestellt wird (auch von anderen Stellen in main.ts gesetzt)
  delivering: Set<string>;
  agent(id: string): { status: Status; home?: string } | undefined;
  send(id: string, text: string, meta: SendMeta): Promise<unknown>;
  // Stellt um und kehrt erst zurück, wenn der Agent mit den neuen Werten bereit ist
  apply(id: string, cfg: CfgWish): Promise<unknown>;
  changed(): void;
  log?(msg: string): void;
};

export class QueueDelivery {
  private running = new Map<string, QueueEntry>();
  constructor(private d: DeliverDeps) {}

  // Umstellung, die gerade läuft (für die Anzeige)
  applying(id: string): QueueEntry | undefined { return this.running.get(id); }
  // Neue Nachrichten müssen sich hinter einer Umstellung anstellen, auch wenn der Agent gerade nichts tut
  waits(id: string): boolean { return this.running.has(id) || this.d.queue.list(id).some(e => e.cfg); }

  // Nächsten fälligen Eintrag zustellen, wenn nichts anderes unterwegs ist. status: frischer als der Snapshot
  async next(id: string, status?: Status): Promise<void> {
    const { queue, delivering } = this.d;
    if (delivering.has(id)) return;
    const a = this.d.agent(id);
    const e = a && queue.onStatus(id, status ?? a.status, Date.now(), a.home);
    if (!e) return;
    delivering.add(id);
    if (e.cfg) {
      const ok = await this.run(id, e).then(() => true, err => {
        // Nichts geht verloren: wieder vorn einreihen, bei einem echten Fehler mit Grund
        queue.restore(id, err instanceof CfgBusy ? e : { ...e, err: reason(err) });
        this.d.log?.(reason(err));
        return false;
      });
      this.done(id);
      if (ok) await this.next(id);
      return;
    }
    try { await this.d.send(id, e.text, metaOf(e)); }
    catch (err) { queue.restore(id, e); this.d.log?.(reason(err)); }
    finally { this.done(id); }
  }

  // Modell oder Effort wechseln: ist der Agent frei und wartet nichts davor, sofort (Fehler gehen an den Aufrufer), sonst
  // über die Warteschlange. true: eingereiht
  async change(id: string, cfg: CfgWish, busy: boolean): Promise<boolean> {
    const { queue, delivering } = this.d, a = this.d.agent(id);
    const now = Date.now(), ahead = queue.locked(id) || queue.list(id).some(e => e.cfg || !e.err && !(e.at && e.at > now));
    const enqueue = () => { queue.pushCfg(id, cfg, a?.home); this.d.changed(); void this.next(id); return true; };
    if (busy || ahead || delivering.has(id)) return enqueue();
    delivering.add(id);
    try { await this.run(id, { id: crypto.randomUUID(), text: "", cfg }); }
    catch (err) {
      this.done(id);
      if (err instanceof CfgBusy) return enqueue();
      void this.next(id);
      throw err;
    }
    this.done(id);
    void this.next(id);
    return false;
  }

  private async run(id: string, e: QueueEntry) {
    this.running.set(id, e); this.d.changed();
    try { await this.d.apply(id, e.cfg!); } finally { this.running.delete(id); }
  }
  private done(id: string) { this.d.delivering.delete(id); this.d.changed(); }
}
const reason = (err: any) => String(err?.message || err || "Fehler").slice(0, 500);
