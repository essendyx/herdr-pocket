// Dringend senden: send_message mit mode force oder cancel (server/mcp.ts). Statt die Nachricht nur einzureihen, wird der
// laufende Schritt unterbrochen (Esc, actions.interrupt), danach geht die Nachricht als nächste Eingabe raus.
//
// Rennen und wie sie gelöst sind:
// - Meldet herdr nach dem Esc "fertig", stellt main.ts sonst sofort die nächste eingereihte Nachricht zu; die dringende käme
//   dann hinter ihr an. hold() hält die Warteschlange für den ganzen Vorgang an (wie eine laufende Zustellung).
// - Läuft gerade eine Zustellung aus der Warteschlange, wartet hold() sie ab; danach arbeitet der Agent an ihr und wird unterbrochen.
// - Nach dem Senden meldet herdr den Agent noch einen Moment als fertig. Würde die Warteschlange gleich frei, ginge die
//   nächste eingereihte Nachricht direkt hinterher. Darum bleibt sie angehalten, bis der Agent wieder arbeitet (settle).
// - Zwei dringende Aufrufe für denselben Agent laufen über hold() nacheinander, nie verschränkt.
// - Wird der Agent gerade fertig: interrupt() fragt den Status frisch ab und drückt kein Esc, wenn er nicht mehr arbeitet.
//   Die Nachricht geht dann normal raus (sent), bei cancel gibt es nichts abzubrechen (nothing_to_cancel).
// - Wartet der Agent auf eine Antwort (Frage, Freigabe) oder gibt es ihn nicht mehr: Fehler, nichts verändert.
// - Dieselbe Nachricht kurz hintereinander (wiederholter Aufruf): nur einmal zustellen (duplicate). Scheitert die Zustellung,
//   zählt sie nicht, ein neuer Versuch geht durch.
// - Eingereihte Nachrichten: force behält sie, sie kommen nach der dringenden, wenn der Agent wieder fertig ist. cancel verwirft
//   sie in der Vorgabe (mcp.ts), denn nach einem Notstopp ließe die nächste eingereihte Nachricht den Agent sofort weiterarbeiten.
//   dropQueued legt es ausdrücklich fest. Verworfene Texte kommen im Ergebnis zurück, damit nichts unbemerkt verloren geht.
//   Verworfen wird erst, wenn Unterbrechen und Senden geklappt haben; bei einem Fehler bleibt die Warteschlange unverändert.
import type { QueueEntry } from "./queue.ts";

export type UrgentMode = "force" | "cancel";
export type UrgentResult = "sent" | "interrupted_and_sent" | "cancelled" | "nothing_to_cancel" | "duplicate";
export type Urgent = {
  result: UrgentResult;
  interrupted: boolean;
  // Verworfene eingereihte Nachrichten (at: geplanter Zeitpunkt in ms) und wie viele noch warten
  dropped: { text: string; at?: number }[];
  queued: number;
  // Claude hatte die abgebrochene Nachricht zurück ins Eingabefeld gelegt; die App hat sie dort entfernt
  cleared?: string;
};
export type UrgentDeps = {
  interrupt(id: string): Promise<{ result: "interrupted" | "idle"; cleared?: string }>;
  send(id: string, text: string): Promise<unknown>;
  // Nach dem Senden: warten, bis herdr den Agent als arbeitend meldet (mit Obergrenze), erst dann die Warteschlange freigeben
  settle?(id: string): Promise<void>;
  queue: { list(id: string): QueueEntry[]; take(id: string, qid: string): QueueEntry | null };
  // Warteschlange des Agents anhalten (wartet eine laufende Zustellung ab); gibt die Freigabe zurück
  hold(id: string): Promise<() => void>;
  // Doppelsperre (doppelt.ts): firstTime false = dieselbe Nachricht gerade schon gesendet
  firstTime(id: string, text: string): boolean;
  forget(id: string, text: string): void;
  // Nach cancel, der die Warteschlange behält: nächste eingereihte Nachricht jetzt zustellen
  deliverNext?(id: string): void;
};

export class UrgentError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function sendUrgent(d: UrgentDeps, id: string, o: { mode: UrgentMode; text?: string; dropQueued: boolean }): Promise<Urgent> {
  const text = (o.text || "").trim();
  if (o.mode === "force" && !text) throw new UrgentError(400, "text is missing");
  if (text && !d.firstTime(id, text)) return { result: "duplicate", interrupted: false, dropped: [], queued: d.queue.list(id).length };
  let release: (() => void) | null = null;
  let interrupted = false, cleared: string | undefined;
  const dropped: { text: string; at?: number }[] = [];
  try {
    release = await d.hold(id);
    const r = await d.interrupt(id);
    interrupted = r.result === "interrupted";
    cleared = r.cleared;
    if (text) {
      try { await d.send(id, text); }
      catch (e: any) {
        if (!interrupted) throw e;
        throw new UrgentError(e?.status || 502, `The current step was interrupted, but the message could not be delivered: ${e?.message || e}. It was not queued; the agent is idle now.`);
      }
      await d.settle?.(id).catch(() => {});
    }
    if (o.dropQueued) for (const e of d.queue.list(id)) if (!e.cfg && d.queue.take(id, e.id)) dropped.push({ text: e.text, ...(e.at ? { at: e.at } : {}) });
  } catch (e) {
    if (text) d.forget(id, text);
    throw e;
  } finally {
    release?.();
  }
  const queued = d.queue.list(id).length;
  if (o.mode === "cancel" && !text && interrupted && queued) d.deliverNext?.(id);
  const result: UrgentResult = text ? (interrupted ? "interrupted_and_sent" : "sent") : (interrupted ? "cancelled" : "nothing_to_cancel");
  return { result, interrupted, dropped, queued, ...(cleared ? { cleared } : {}) };
}
