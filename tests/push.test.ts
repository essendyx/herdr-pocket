import { test, expect } from "bun:test";
import { shouldNotify, PushHub, pushPayload, planPayload } from "../server/push.ts";
import { DEFAULT_SETTINGS, type Settings } from "../server/store.ts";
import { tmpdir } from "os";
import { join } from "path";

const at = (h: number, m = 0) => new Date(2026, 10, 19, h, m);
const S = (o: any = {}): Settings => ({ ...DEFAULT_SETTINGS, notify: { blocked: true, done: true, working: false, ...o.notify }, quiet: o.quiet ?? true });

test("Freigaben kommen auch in der Ruhezeit", () => {
  expect(shouldNotify("blocked", S(), at(23, 30))).toBe(true);
});
test("Fertig kommt in der Ruhezeit nicht", () => {
  expect(shouldNotify("done", S(), at(23, 30))).toBe(false);
  expect(shouldNotify("done", S(), at(6, 59))).toBe(false);
});
test("Fertig kommt tagsüber, auch ohne Ruhezeit nachts", () => {
  expect(shouldNotify("done", S(), at(14))).toBe(true);
  expect(shouldNotify("done", S({ quiet: false }), at(23, 30))).toBe(true);
});
test("Arbeitet ist aus, wenn abgeschaltet; idle nie", () => {
  expect(shouldNotify("working", S(), at(14))).toBe(false);
  expect(shouldNotify("idle", S(), at(14))).toBe(false);
  expect(shouldNotify("blocked", S({ notify: { blocked: false } }), at(14))).toBe(false);
});

test("abgelaufenes Abo (410) wird entfernt, andere bleiben", async () => {
  const dir = join(tmpdir(), "push-" + Math.random().toString(36).slice(2));
  const sent: string[] = [];
  const hub = new PushHub(dir, async (sub: any) => {
    sent.push(sub.endpoint);
    if (sub.endpoint.endsWith("/alt")) { const e: any = new Error("gone"); e.statusCode = 410; throw e; }
  });
  hub.subscribe({ endpoint: "https://push.example/alt", keys: { p256dh: "x", auth: "y" } });
  hub.subscribe({ endpoint: "https://push.example/neu", keys: { p256dh: "x", auth: "y" } });
  hub.subscribe({ endpoint: "https://push.example/neu", keys: { p256dh: "x", auth: "y" } });
  await hub.notifyAll({ title: "t", body: "b", pane: "w1:p1" });
  expect(sent.length).toBe(2);
  expect(hub.count()).toBe(1);
  expect(new PushHub(dir, async () => {}).count()).toBe(1);
});

test("Push-Text enthält Projekt und Status, nicht den Sitzungstitel", async () => {
  const { pushPayload } = await import("../server/push.ts");
  const p = pushPayload({ id: "w1:p1", project: "idlegame", title: "rm -rf geheim" } as any, "blocked");
  expect(p.title).toBe("idlegame wartet auf dich");
  expect(JSON.stringify(p)).not.toContain("geheim");
  expect(p.pane).toBe("w1:p1");
});

test("Push auf Englisch: nur der feste Teil wird übersetzt, der Projektname bleibt", async () => {
  const { pushPayload } = await import("../server/push.ts");
  const p = pushPayload({ id: "w1:p1", project: "Hochzeit" } as any, "blocked", "en");
  expect(p.title).toBe("Hochzeit waiting for you");
  expect(p.body).toBe("Approval needed");
  expect(pushPayload({ id: "w1:p1", project: "x" } as any, "done", "de").title).toBe("x ist fertig");
});

test("pushPayload: Freigaben nie mit Befehl oder Knöpfen, auch mit Einstellung", async () => {
  const { pushPayload } = await import("../server/push.ts");
  const p = pushPayload({ id: "w1:p1", project: "app" } as any, "blocked", "de", true, "rm -rf geheim", "geheim");
  expect(p.body).toBe("Freigabe nötig");
  expect(JSON.stringify(p)).not.toContain("geheim");
  expect("actions" in p || "hash" in p).toBe(false);
});

test("shouldNotify: stummgeschalteter Agent meldet nur noch Freigaben", () => {
  expect(shouldNotify("done", S(), at(12, 0), true)).toBe(false);
  expect(shouldNotify("blocked", S(), at(12, 0), true)).toBe(true);
  expect(shouldNotify("done", S(), at(12, 0), false)).toBe(true);
});

test("pushPayload: fertig mit letzter Antwort als Text, Markdown entfernt, nur wenn gewünscht", async () => {
  const { pushPayload, plainReply } = await import("../server/push.ts");
  expect(plainReply("## Fertig\n\n**Alle** Tests sind `grün`. Siehe [PR](https://x/1).\n\n```js\ncode()\n```")).toBe("Fertig Alle Tests sind grün. Siehe PR.");
  const p = pushPayload({ id: "w1:p1", project: "app" } as any, "done", "de", true, "Alles erledigt");
  expect(p.body).toBe("Alles erledigt");
  expect(pushPayload({ id: "w1:p1", project: "app" } as any, "done", "de", false, "geheim").body).toBe("");
});

test("pushPayload trägt den Status mit, waitingCount zählt die wartenden Agents samt dem neuen", async () => {
  const { pushPayload, waitingCount } = await import("../server/push.ts");
  expect(pushPayload({ id: "w1:p1", project: "x" } as any, "blocked", "de").status).toBe("blocked");
  expect(pushPayload({ id: "w1:p1", project: "x" } as any, "done", "de").status).toBe("done");
  const ag = [{ id: "a", status: "blocked" }, { id: "b", status: "working" }, { id: "c", status: "blocked" }] as any;
  // c wechselt gerade auf wartend: zählt einmal, egal ob der Schnappschuss schon nachgezogen ist
  expect(waitingCount(ag, "c", "blocked")).toBe(2);
  expect(waitingCount(ag, "b", "blocked")).toBe(3);
  // a ist nicht mehr wartend
  expect(waitingCount(ag, "a", "done")).toBe(1);
});

import { oneLiner, cleanOneLiner, oneLinerPrompt, ONELINER_MAX } from "../server/push.ts";
test("Einzeiler: KI-Text ersetzt bei fertig den Antwortanfang", () => {
  const p = pushPayload({ id: "w1:p1", project: "app" }, "done", "de", true, "Lange Antwort …", "Frage: Soll ich pushen?");
  expect(p.body).toBe("Frage: Soll ich pushen?");
  expect(pushPayload({ id: "w1:p1", project: "app" }, "done", "de", true, "Antwort", "").body).toBe("Antwort");
});
test("Einzeiler wird gesäubert und gekürzt", () => {
  expect(cleanOneLiner("„Tests repariert — alles grün“\nzweite Zeile")).toBe("Tests repariert, alles grün");
  expect(cleanOneLiner("**Login** gebaut")).toBe("Login gebaut");
  expect(cleanOneLiner("x".repeat(300)).length).toBe(ONELINER_MAX);
});
test("Einzeiler: Fehler oder Zeitüberschreitung ergeben leer, damit der Antwortanfang greift", async () => {
  expect(await oneLiner(async () => { throw new Error("weg"); }, "app", "a", "b")).toBe("");
  expect(await oneLiner(() => new Promise(() => {}), "app", "a", "b", "de", 20)).toBe("");
  expect(await oneLiner(async () => "Push-Zusammenfassung eingebaut", "app", "", "b")).toBe("Push-Zusammenfassung eingebaut");
  expect(await oneLiner(async () => "x", "app", "a", "  ")).toBe("");
});
test("Einzeiler-Prompt enthält Auftrag, Antwort und Fragenregel", () => {
  const s = oneLinerPrompt("app", "Bau X", "Fertig. Soll ich committen?");
  expect(s).toContain("Bau X");
  expect(s).toContain("Soll ich committen?");
  expect(s).toContain("Frage: ");
  expect(oneLinerPrompt("app", "", "r", "en")).toContain("Question: ");
  // Sprache kommt aus dem Chat, die App-Sprache ist nur Rückfall
  expect(s).toContain("Sprache: die des Chats");
  expect(oneLinerPrompt("app", "", "r", "en")).toContain("Ist sie nicht erkennbar, schreibe auf Englisch");
  expect(s).toContain("Ist sie nicht erkennbar, schreibe auf Deutsch");
});

test("HiddenQuestions: Frage ohne 'wartet' von herdr meldet einmal beim Erscheinen, gilt als wartend", async () => {
  const { HiddenQuestions } = await import("../server/push.ts");
  let now = 1000;
  const h = new HiddenQuestions(2000, () => now);
  // Kurz nach dem Start: schon offene Frage merken, aber nicht melden
  expect(h.update("p1", false, "a")).toBe(false);
  expect(h.status({ id: "p1", status: "done" })).toBe("blocked");
  now = 5000;
  expect(h.update("p1", false, "a")).toBe(false);
  // Neue Frage bei einem anderen Agent: melden; nächste Teilfrage (neuer Hash) nicht noch einmal
  expect(h.update("p2", false, "x")).toBe(true);
  expect(h.update("p2", false, "y")).toBe(false);
  // Beantwortet: wieder "fertig"; die nächste Frage meldet erneut
  expect(h.update("p2", false, null)).toBe(false);
  expect(h.status({ id: "p2", status: "done" })).toBe("done");
  expect(h.update("p2", false, "z")).toBe(true);
  // Meldet herdr selbst "wartet", übernimmt die normale Mitteilung
  expect(h.update("p2", true, "z")).toBe(false);
  expect(h.has("p2")).toBe(false);
  expect(h.status({ id: "p3", status: "working" })).toBe("working");
  h.keepOnly([]);
  expect(h.has("p1")).toBe(false);
});

test("shownStatus: bloßer Verdacht (offenes Werkzeug, Codex fertig) ist nicht wartend, nur eine gesehene Frage oder herdr 'wartet'", async () => {
  const { HiddenQuestions, shownStatus } = await import("../server/push.ts");
  const h = new HiddenQuestions(0, () => 1000);
  // Fertiger Agent mit offenem Werkzeug im Verlauf, aber ohne Frage auf dem Bildschirm (MCP meldete fälschlich blocked)
  expect(h.update("p1", false, null)).toBe(false);
  expect(shownStatus({ id: "p1", status: "done" }, true, h)).toBe("done");
  expect(shownStatus({ id: "p1", status: "idle" }, true, h)).toBe("idle");
  // Ohne Verdacht bleibt der Status von herdr
  expect(shownStatus({ id: "p2", status: "done" }, false, h)).toBe("done");
  expect(shownStatus({ id: "p2", status: "working" }, false, h)).toBe("working");
  // herdr meldet "wartet": wartend
  expect(shownStatus({ id: "p3", status: "blocked" }, false, h)).toBe("blocked");
  // Frage wirklich auf dem Bildschirm: wartend, obwohl herdr "fertig" meldet
  expect(h.update("p4", false, "hash")).toBe(true);
  expect(shownStatus({ id: "p4", status: "done" }, true, h)).toBe("blocked");
  // Frage beantwortet (kein Hash mehr): wieder fertig
  h.update("p4", false, null);
  expect(shownStatus({ id: "p4", status: "done" }, true, h)).toBe("done");
  // Nicht mehr verdächtig: eine alte Merkung zählt nicht
  h.update("p5", false, "x");
  expect(shownStatus({ id: "p5", status: "done" }, false, h)).toBe("done");
});

test("planPayload: Projekt als Titel, Ziel gekürzt, Zahl der Teilaufgaben, englisch übersetzt", () => {
  const p = planPayload({ id: "p1", project: "shop", title: "" }, "Z".repeat(200), 3, "de");
  expect(p.title).toBe("shop"); expect(p.body).toContain("(3 Teilaufgaben)"); expect(p.body.length).toBeLessThan(180); expect(p.pane).toBe("p1");
  expect(planPayload({ id: "p1", project: "shop", title: "" }, "Goal", 1, "en").body).toMatch(/Plan waits for approval/);
});
test("planPayload: eigenes Tag je Leitagent, keine Knöpfe, das Ziel selbst bleibt unübersetzt", () => {
  const p = planPayload({ id: "w1:p4", project: "shop", title: "Leitung" }, "Tests und Doku für den Warenkorb", 2, "en");
  expect(p.tag).toBe("plan:w1:p4");
  // Wie eine Freigabe: Zustand blocked, damit der Service Worker einen zweiten Vorschlag erneut meldet (renotify)
  expect(p.status).toBe("blocked");
  expect(p.body).toBe("Plan waits for approval: Tests und Doku für den Warenkorb (2 sub-tasks)");
  expect("actions" in p || "hash" in p).toBe(false);
  expect(planPayload({ id: "w1:p4", project: "shop", title: "" }, "Ziel", 1, "de").body).toBe("Plan wartet auf Freigabe: Ziel (1 Teilaufgabe)");
});
