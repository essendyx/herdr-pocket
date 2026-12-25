// Wechsel von Modell und Effort über die Warteschlange (server/queuedeliver.ts): Einreihen, Reihenfolge, Hinweis, Fehlschlag
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { CfgBusy, QueueDelivery } from "../server/queuedeliver.ts";
import { CfgNotes } from "../server/cfgnotes.ts";
import { PromptQueue, type CfgWish } from "../server/queue.ts";
import { mergeGroup } from "../server/queuemerge.ts";
import type { Status } from "../server/model.ts";

function setup(status: Status = "working") {
  const file = join(mkdtempSync(join(tmpdir(), "deliver-")), "queue.json");
  const queue = new PromptQueue(file), delivering = new Set<string>(), log: string[] = [];
  const s = { status, model: "sonnet", fail: null as Error | null, gate: null as Promise<void> | null };
  const notes = new CfgNotes({}, () => {});
  const d = new QueueDelivery({
    queue, delivering, agent: () => ({ status: s.status, home: "/p" }), changed: () => {},
    // Eine Nachricht startet einen Zug, erst sein Ende liefert die nächste
    send: async (_id, text) => { log.push(s.model + ": " + text); s.status = "working"; },
    apply: async (_id, cfg: CfgWish) => { if (s.gate) await s.gate; if (s.fail) throw s.fail; if (cfg.model) s.model = cfg.model; log.push("Wechsel " + [cfg.model, cfg.effort].filter(Boolean).join(" ")); notes.add("sid", cfg); },
  });
  const done = async () => { s.status = "done"; await d.next("p", "done"); };
  return { file, queue, delivering, log, s, notes, d, done };
}

test("Während der Arbeit eingereiht: nichts wird umgestellt, kein Hinweis; danach gilt die Reihenfolge", async () => {
  const { queue, log, notes, d, done } = setup();
  queue.push("p", "davor", undefined, "/p");
  expect(await d.change("p", { model: "opus", effort: "medium" }, true)).toBe(true);
  queue.push("p", "danach", undefined, "/p");
  expect(log).toEqual([]);
  expect(notes.list("sid")).toEqual([]);
  expect(d.waits("p")).toBe(true);
  await done();
  expect(log).toEqual(["sonnet: davor"]);
  expect(notes.list("sid")).toEqual([]);
  await done(); // stellt um und macht selbst mit der nächsten Nachricht weiter
  expect(log).toEqual(["sonnet: davor", "Wechsel opus medium", "opus: danach"]);
  expect(notes.list("sid")).toMatchObject([{ model: "opus", effort: "medium" }]);
  expect(d.waits("p")).toBe(false);
});

test("Mehrere Wechsel hintereinander werden einer, eine Nachricht dazwischen trennt sie", () => {
  const { queue } = setup();
  queue.pushCfg("p", { model: "opus" }); queue.pushCfg("p", { effort: "medium" });
  expect(queue.list("p").map(e => e.cfg)).toEqual([{ model: "opus", effort: "medium" }]);
  queue.push("p", "x"); queue.pushCfg("p", { effort: "low" });
  expect(queue.list("p").map(e => e.cfg)).toEqual([{ model: "opus", effort: "medium" }, undefined, { effort: "low" }]);
});

test("Freier Agent: sofort umgestellt; während der Umstellung stellt sich alles dahinter an", async () => {
  const { queue, log, s, d } = setup("idle");
  let open!: () => void;
  s.gate = new Promise(r => { open = r; });
  const p = d.change("p", { effort: "low" }, false);
  expect(d.applying("p")!.cfg).toEqual({ effort: "low" });
  expect(d.waits("p")).toBe(true);
  queue.push("p", "danach", undefined, "/p");
  await d.next("p");
  expect(log).toEqual([]);
  open();
  expect(await p).toBe(false);
  await Bun.sleep(0);
  expect(log).toEqual(["Wechsel low", "sonnet: danach"]);
});

test("Gescheitert: Eintrag bleibt mit Grund, Nachrichten dahinter warten; erneut versuchen geht weiter", async () => {
  const { queue, log, s, notes, d, done } = setup();
  await d.change("p", { model: "opus" }, true);
  queue.push("p", "danach", undefined, "/p");
  s.fail = new Error("Agent hat sich nicht beendet");
  await done();
  expect(queue.list("p")[0].err).toBe("Agent hat sich nicht beendet");
  expect(notes.list("sid")).toEqual([]);
  await done();
  expect(queue.due([{ id: "p", status: "done", since: 0 }])).toEqual([]);
  expect(log).toEqual([]);
  s.fail = null;
  expect(queue.retryCfg("p", queue.list("p")[0].id)).toBe(true);
  await d.next("p");
  expect(log).toEqual(["Wechsel opus", "opus: danach"]);
});

test("Gescheitert und verworfen: die Nachricht dahinter geht mit dem alten Modell raus", async () => {
  const { queue, log, s, d, done } = setup();
  await d.change("p", { model: "opus" }, true);
  queue.push("p", "danach", undefined, "/p");
  s.fail = new Error("x");
  await done();
  queue.take("p", queue.list("p")[0].id);
  await d.next("p");
  expect(log).toEqual(["sonnet: danach"]);
});

test("Gerade nicht möglich (Frage offen): der Wechsel wartet ohne Fehler vorn weiter", async () => {
  const { queue, log, s, d, done } = setup();
  await d.change("p", { model: "opus" }, true);
  queue.push("p", "danach", undefined, "/p");
  s.fail = new CfgBusy("x");
  await done();
  expect(queue.list("p").map(e => [e.text, e.err, !!e.cfg])).toEqual([["", undefined, true], ["danach", undefined, false]]);
  expect(log).toEqual([]);
});

test("Datei: Wechsel übersteht einen Neustart; ohne text, damit ältere Versionen ihn weglassen statt leer zu senden", () => {
  const { file, queue } = setup();
  queue.push("p", "a"); queue.pushCfg("p", { model: "opus" });
  expect(JSON.parse(readFileSync(file, "utf8")).p.map((e: any) => typeof e.text)).toEqual(["string", "undefined"]);
  expect(new PromptQueue(file).list("p").map(e => [e.text, e.cfg])).toEqual([["a", undefined], ["", { model: "opus" }]]);
});

test("Zusammenfassen: ein Wechsel trennt die Nachrichten davor und danach; in einen neuen Chat geht er nicht", () => {
  const { queue } = setup();
  queue.push("p", "a"); const c = queue.pushCfg("p", { effort: "low" }); queue.push("p", "b"); queue.push("p", "c");
  expect(mergeGroup(queue.list("p")).map(e => e.text)).toEqual(["b", "c"]);
  expect(queue.moveStart("p", c.id)).toBeNull();
});

test("Hinweise: je Sitzung gespeichert, Kaputtes fällt beim Laden weg", () => {
  let saved: any;
  const n = new CfgNotes({ a: [{ at: 1, model: "opus" }, { at: "x" }], b: 3 }, v => { saved = v; });
  n.add("a", { effort: "low" }, 5);
  expect(saved).toEqual({ a: [{ at: 1, model: "opus" }, { at: 5, effort: "low" }] });
  expect(n.list("b")).toEqual([]);
  expect(n.list(null)).toEqual([]);
});
