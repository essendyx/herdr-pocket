// Dringend senden (server/urgent.ts): Reihenfolge Unterbrechen, Senden, Verwerfen; Warteschlange angehalten; Rennen
import { test, expect } from "bun:test";
import { sendUrgent, type UrgentDeps } from "../server/urgent.ts";
import { PromptQueue } from "../server/queue.ts";
import { Doppelsperre } from "../server/doppelt.ts";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

function setup(o: { working?: boolean; cleared?: string; interruptErr?: any; sendErr?: any } = {}) {
  const queue = new PromptQueue(join(mkdtempSync(join(tmpdir(), "urgent-")), "queue.json"));
  const sperre = new Doppelsperre();
  const log: string[] = [];
  let held = false, working = o.working ?? true;
  const d: UrgentDeps = {
    async interrupt(id) {
      log.push("interrupt " + id + (held ? " (held)" : ""));
      if (o.interruptErr) throw o.interruptErr;
      if (!working) return { result: "idle" };
      working = false;
      return { result: "interrupted", ...(o.cleared ? { cleared: o.cleared } : {}) };
    },
    async send(id, text) {
      log.push("send " + id + " " + text + (held ? " (held)" : ""));
      if (o.sendErr) throw o.sendErr;
      working = true;
    },
    async settle(id) { log.push("settle " + id + (held ? " (held)" : "")); },
    queue,
    async hold(id) { log.push("hold " + id); held = true; return () => { held = false; log.push("release " + id); }; },
    firstTime: (id, text) => sperre.erstmals(id, text),
    forget: (id, text) => sperre.vergessen(id, text),
    deliverNext: id => log.push("deliverNext " + id),
  };
  return { d, queue, log };
}

test("force: unterbricht, sendet als nächste Eingabe, alles bei angehaltener Warteschlange; Eingereihtes bleibt", async () => {
  const { d, queue, log } = setup();
  queue.push("w1:p1", "Danach bitte die Tests");
  const r = await sendUrgent(d, "w1:p1", { mode: "force", text: " STOPP, nicht drucken ", dropQueued: false });
  expect(r).toEqual({ result: "interrupted_and_sent", interrupted: true, dropped: [], queued: 1 });
  // settle: erst wenn der Agent wieder arbeitet, darf die Warteschlange weiter (sonst käme Eingereihtes direkt hinterher)
  expect(log).toEqual(["hold w1:p1", "interrupt w1:p1 (held)", "send w1:p1 STOPP, nicht drucken (held)", "settle w1:p1 (held)", "release w1:p1"]);
  expect(queue.list("w1:p1").map(e => e.text)).toEqual(["Danach bitte die Tests"]);
});

test("force bei einem Agent, der nicht (mehr) arbeitet: kein Esc nötig, normal gesendet", async () => {
  const { d, log } = setup({ working: false });
  const r = await sendUrgent(d, "w1:p1", { mode: "force", text: "Korrektur", dropQueued: false });
  expect(r.result).toBe("sent");
  expect(r.interrupted).toBe(false);
  expect(log).toContain("send w1:p1 Korrektur (held)");
});

test("force mit drop_queued: verwirft Eingereihtes erst nach erfolgreichem Senden und meldet die Texte", async () => {
  const { d, queue } = setup();
  queue.push("w1:p1", "Alt 1");
  queue.push("w1:p1", "Alt 2", Date.now() + 3600_000);
  queue.push("w2:p1", "Anderer Agent");
  const r = await sendUrgent(d, "w1:p1", { mode: "force", text: "Neu", dropQueued: true });
  expect(r.result).toBe("interrupted_and_sent");
  expect(r.dropped.map(x => x.text)).toEqual(["Alt 1", "Alt 2"]);
  expect(r.dropped[1].at).toBeGreaterThan(Date.now());
  expect(r.queued).toBe(0);
  expect(queue.list("w2:p1")).toHaveLength(1);
});

test("cancel: bricht ab, verwirft Eingereihtes, nichts wird zugestellt", async () => {
  const { d, queue, log } = setup({ cleared: "Drucke die Rechnung" });
  queue.push("w1:p1", "Und dann drucken");
  const r = await sendUrgent(d, "w1:p1", { mode: "cancel", dropQueued: true });
  expect(r).toEqual({ result: "cancelled", interrupted: true, dropped: [{ text: "Und dann drucken" }], queued: 0, cleared: "Drucke die Rechnung" });
  expect(log.some(l => l.startsWith("send") || l.startsWith("deliverNext"))).toBe(false);
});

test("cancel, der die Warteschlange behält: danach geht die nächste eingereihte Nachricht raus", async () => {
  const { d, queue, log } = setup();
  queue.push("w1:p1", "Nächster Schritt");
  const r = await sendUrgent(d, "w1:p1", { mode: "cancel", dropQueued: false });
  expect(r.result).toBe("cancelled");
  expect(r.queued).toBe(1);
  // erst nach der Freigabe, sonst bliebe die Zustellung an der eigenen Sperre hängen
  expect(log.slice(-2)).toEqual(["release w1:p1", "deliverNext w1:p1"]);
});

test("cancel mit Text: wie force, Ergebnis interrupted_and_sent", async () => {
  const { d } = setup();
  const r = await sendUrgent(d, "w1:p1", { mode: "cancel", text: "Mach stattdessen X", dropQueued: true });
  expect(r.result).toBe("interrupted_and_sent");
});

test("cancel bei einem untätigen Agent: nothing_to_cancel, verwirft aber auf Wunsch Eingereihtes", async () => {
  const { d, queue } = setup({ working: false });
  queue.push("w1:p1", "Später", Date.now() + 60_000);
  const r = await sendUrgent(d, "w1:p1", { mode: "cancel", dropQueued: true });
  expect(r.result).toBe("nothing_to_cancel");
  expect(r.dropped).toHaveLength(1);
});

test("Wiederholter Aufruf mit derselben Nachricht: nicht doppelt zugestellt, kein zweites Esc", async () => {
  const { d, log } = setup();
  await sendUrgent(d, "w1:p1", { mode: "force", text: "STOPP", dropQueued: false });
  const n = log.length;
  const r = await sendUrgent(d, "w1:p1", { mode: "force", text: "STOPP", dropQueued: false });
  expect(r.result).toBe("duplicate");
  expect(log.length).toBe(n);
});

test("Unterbrechen scheitert (z. B. wartet auf Freigabe, Agent weg): Fehler, nichts gesendet oder verworfen, Sperre frei", async () => {
  const err = Object.assign(new Error("Der Agent wartet auf eine Antwort"), { status: 409 });
  const { d, queue, log } = setup({ interruptErr: err });
  queue.push("w1:p1", "Bleibt");
  const e: any = await sendUrgent(d, "w1:p1", { mode: "force", text: "Korrektur", dropQueued: true }).catch(e => e);
  expect(e.status).toBe(409);
  expect(queue.list("w1:p1")).toHaveLength(1);
  expect(log.at(-1)).toBe("release w1:p1");
  expect(log.some(l => l.startsWith("send"))).toBe(false);
  // Der neue Versuch derselben Nachricht gilt nicht als doppelt
  const ok = setup();
  ok.d.firstTime = d.firstTime; ok.d.forget = d.forget;
  expect((await sendUrgent(ok.d, "w1:p1", { mode: "force", text: "Korrektur", dropQueued: false })).result).toBe("interrupted_and_sent");
});

test("Senden scheitert nach dem Unterbrechen: klarer Fehler, dass abgebrochen, aber nicht zugestellt wurde", async () => {
  const { d, queue } = setup({ sendErr: Object.assign(new Error("Im Terminal ist ein Menü offen"), { status: 409 }) });
  queue.push("w1:p1", "Bleibt");
  const e: any = await sendUrgent(d, "w1:p1", { mode: "force", text: "Korrektur", dropQueued: true }).catch(e => e);
  expect(e.status).toBe(409);
  expect(e.message).toContain("interrupted, but the message could not be delivered");
  expect(e.message).toContain("Menü offen");
  expect(queue.list("w1:p1")).toHaveLength(1);
});

test("Anhalten der Warteschlange scheitert (Zustellung hängt): nichts passiert", async () => {
  const { d, log } = setup();
  d.hold = async () => { throw Object.assign(new Error("Gerade geht eine eingereihte Nachricht an diesen Agent"), { status: 409 }); };
  const e: any = await sendUrgent(d, "w1:p1", { mode: "force", text: "X", dropQueued: false }).catch(e => e);
  expect(e.status).toBe(409);
  expect(log).toEqual([]);
});

test("force ohne Text: Fehler", async () => {
  const { d } = setup();
  expect(((await sendUrgent(d, "w1:p1", { mode: "force", text: "  ", dropQueued: false }).catch(e => e)) as any).status).toBe(400);
});
