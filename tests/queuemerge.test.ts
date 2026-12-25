// Wartende Nachrichten zusammenfassen (server/queuemerge.ts): Sperre, Entwurf, Übernahme, Abbruch, Rennen
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { PromptQueue, type QueueEntry } from "../server/queue.ts";
import { isCommand, mergeGroup, mergeInput, missingRefs, queueMerge, RemoteMerge, REMOTE_LEASE, smallModel, type MergeDeps } from "../server/queuemerge.ts";

function setup(o: Partial<MergeDeps> = {}) {
  const queue = new PromptQueue(join(mkdtempSync(join(tmpdir(), "merge-")), "queue.json"));
  const log: string[] = [];
  const d: MergeDeps = {
    queue, delivering: () => false, dropStale: () => {}, changed: () => {}, sleep: async () => {},
    freed: id => { log.push("frei " + id); },
    ask: async (_s, user) => { log.push(user); return "Zusammen"; }, ...o,
  };
  const texts = () => queue.list("p").map(e => e.text);
  const err = (op: any, b: any) => queueMerge(d, "p", op, b).then(() => null, e => e.status);
  return { d, queue, log, texts, err, run: (op: any, b: any = {}) => queueMerge(d, "p", op, b) as Promise<any> };
}
const E = (text: string, at?: number): QueueEntry => ({ id: text, text, ...(at ? { at } : {}) });

test("Ablauf: sperren, Entwurf, übernehmen; Neues während der Sperre bleibt dahinter", async () => {
  const { queue, log, texts, run } = setup();
  queue.push("p", "Knopf rot"); queue.push("p", "doch blau");
  const l = await run("lock");
  expect(l.entries.map((e: any) => e.text)).toEqual(["Knopf rot", "doch blau"]);
  expect(queue.onStatus("p", "done")).toBeNull();
  const r = await run("draft", { token: l.token });
  expect(r.text).toBe("Zusammen");
  expect(log[0].indexOf("Knopf rot")).toBeLessThan(log[0].indexOf("doch blau"));
  expect(texts()).toEqual(["Knopf rot", "doch blau"]);
  queue.push("p", "und Tests");
  await run("commit", { token: l.token, ids: r.entries.map((e: any) => e.id), text: " Knopf blau " });
  expect(texts()).toEqual(["Knopf blau", "und Tests"]);
  expect(queue.locked("p")).toBe(false);
  expect(log.at(-1)).toBe("frei p");
});

test("Neuer Entwurf nimmt inzwischen Eingereihtes mit", async () => {
  const { queue, run } = setup();
  queue.push("p", "a"); queue.push("p", "b");
  const { token } = await run("lock");
  queue.push("p", "c");
  expect((await run("draft", { token })).entries.map((e: any) => e.text)).toEqual(["a", "b", "c"]);
});

test("Abbruch: Sperre weg, Warteschlange unverändert, Zustellung geht sofort weiter", async () => {
  const { queue, log, texts, run } = setup();
  queue.push("p", "a"); queue.push("p", "b");
  const { token } = await run("lock");
  await run("release", { token: "fremd" });
  expect(queue.locked("p")).toBe(true);
  expect(log).toEqual([]);
  await run("release", { token });
  expect(queue.locked("p")).toBe(false);
  expect(log).toEqual(["frei p"]);
  expect(texts()).toEqual(["a", "b"]);
});

test("Modell scheitert: Sperre sofort weg, Warteschlange unverändert", async () => {
  const { queue, log, texts, run } = setup({ ask: async () => { throw new Error("Limit"); } });
  queue.push("p", "a"); queue.push("p", "b");
  const { token } = await run("lock");
  await expect(run("draft", { token })).rejects.toThrow("Limit");
  expect(queue.locked("p")).toBe(false);
  expect(log).toEqual(["frei p"]);
  expect(texts()).toEqual(["a", "b"]);
});

test("Zweites Fenster: gesperrt; weder Entwurf noch Übernahme ohne die eigene Sperre", async () => {
  const { queue, texts, run, err } = setup();
  const a = queue.push("p", "a"), b = queue.push("p", "b");
  const { token } = await run("lock");
  expect(await err("lock", {})).toBe(409);
  expect(await err("draft", { token: "x" })).toBe(410);
  expect(await err("renew", { token: "x" })).toBe(410);
  expect(await err("commit", { token: "x", ids: [a.id, b.id], text: "neu" })).toBe(409);
  expect(texts()).toEqual(["a", "b"]);
  expect(queue.holds("p", token)).toBe(true);
});

test("Übernehmen nach abgelaufener Sperre: geht, solange alle Originale warten, sonst bleibt alles", async () => {
  const { queue, texts, run, err } = setup();
  const a = queue.push("p", "a"), b = queue.push("p", "b"), c = queue.push("p", "c");
  await run("commit", { token: "", ids: [a.id, b.id], text: "ab" });
  expect(texts()).toEqual(["ab", "c"]);
  expect(queue.onStatus("p", "done")!.text).toBe("ab");
  expect(await err("commit", { token: "", ids: [a.id, c.id], text: "ac" })).toBe(409);
  expect(texts()).toEqual(["c"]);
  expect(await err("commit", { token: "", ids: [a.id, c.id], text: "  " })).toBe(400);
  expect(await err("commit", { token: "", ids: [c.id], text: "c" })).toBe(400);
});

test("Laufende Zustellung: erst sperren, dann abwarten; scheitert sie, ist die Nachricht dabei", async () => {
  let n = 0;
  const s = setup({ delivering: () => n < 3, sleep: async () => { expect(s.queue.locked("p")).toBe(true); if (++n === 3) s.queue.restore("p", E("a")); } });
  s.queue.push("p", "b");
  expect((await s.run("lock")).entries.map((e: any) => e.text)).toEqual(["a", "b"]);
  const hang = setup({ delivering: () => true });
  hang.queue.push("p", "a"); hang.queue.push("p", "b");
  expect(await hang.err("lock", {})).toBe(409);
  expect(hang.queue.locked("p")).toBe(false);
});

test("Weniger als zwei Nachrichten: Fehler ohne Sperre", async () => {
  const { queue, err } = setup();
  queue.push("p", "a");
  expect(await err("lock", {})).toBe(409);
  expect(queue.locked("p")).toBe(false);
});

test("mergeGroup: Befehle trennen, Zeitpunkte bleiben unter sich", () => {
  const ids = (l: QueueEntry[]) => mergeGroup(l, 1000).map(e => e.text), H = 3_600_000;
  expect(ids([E("a"), E("b"), E("c")])).toEqual(["a", "b", "c"]);
  expect(ids([E("a"), E("/compact"), E("b"), E("c")])).toEqual(["b", "c"]);
  expect(ids([E("a"), E("/compact"), E("b")])).toEqual([]);
  expect(ids([E("a"), E("s", H), E("b")])).toEqual(["a", "b"]);
  expect(ids([E("a"), E("s", H), E("t", H + 10)])).toEqual(["s", "t"]);
  expect(ids([E("a"), E("fällig", 500)])).toEqual(["a", "fällig"]);
  expect(["/compact", "/commit-commands:commit jetzt", "! ls"].every(isCommand)).toBe(true);
  expect(["/home/a/b.png anschauen", "mach /compact", "a/b"].some(isCommand)).toBe(false);
});

test("missingRefs: fehlende Links und Pfade; mergeInput lehnt Überlanges ab", () => {
  const l = [E("Schau /home/a/bild.png an."), E("Siehe https://example.org/x?y=1, und src/a.ts")];
  expect(missingRefs(l, "Schau /home/a/bild.png an")).toEqual(["https://example.org/x?y=1"]);
  expect(missingRefs(l, "/home/a/bild.png https://example.org/x?y=1")).toEqual([]);
  expect(() => mergeInput([E("a"), E("x".repeat(120_000))])).toThrow("zu lang");
});

test("main.ts: jede Stelle, die sonst direkt senden würde, reiht bei gesperrter Warteschlange ein", () => {
  const src = readFileSync(join(import.meta.dir, "../server/main.ts"), "utf8");
  expect(src).toContain('const holdsBack = (a: Agent) => a.status === "working" || queue.locked(a.id) || delivery.waits(a.id) || atCap(a.id);');
  expect(src.match(/holdsBack\((a|cur)\)/g)!.length).toBe(5);
  expect(src).toContain('((a.status === "working" || delivery.waits(a.id)) && !b.now) || queue.locked(a.id) || delivery.applying(a.id) || atCap(a.id)');
  expect(src).toMatch(/queue\.expire\(\)\) \{ scheduleState\(\); deliverQueued\(id\); \}/);
});

test("Fernsteuerung: Entwurf hält die Warteschlange 5 Minuten, apply ersetzt, auch mit eigenem Text", async () => {
  const { d, queue, texts } = setup(), r = new RemoteMerge(d);
  queue.push("p", "a"); queue.push("p", "b"); queue.push("p", "/compact");
  const x = await r.draft("p");
  expect(x).toMatchObject({ text: "Zusammen", separate: 1, messages: [{ text: "a" }, { text: "b" }] });
  expect(queue.locked("p", Date.now() + REMOTE_LEASE - 5000)).toBe(true);
  expect(queue.locked("p", Date.now() + REMOTE_LEASE + 5000)).toBe(false);
  queue.push("p", "c");
  expect(await r.apply("p", x.mergeId)).toBe("Zusammen");
  expect(texts()).toEqual(["Zusammen", "/compact", "c"]);
  expect(queue.locked("p")).toBe(false);
  await expect(r.apply("p", x.mergeId)).rejects.toThrow("nicht mehr");
  const { d: d2, queue: q2, texts: t2 } = setup(), r2 = new RemoteMerge(d2);
  q2.push("p", "a"); q2.push("p", "b");
  await r2.apply("p", (await r2.draft("p")).mergeId, " eigener ");
  expect(t2()).toEqual(["eigener"]);
});

test("Fernsteuerung: neuer Entwurf nimmt Neues mit und macht den alten ungültig; Abbruch lässt alles", async () => {
  const { d, queue, texts, log } = setup(), r = new RemoteMerge(d);
  queue.push("p", "a"); queue.push("p", "b");
  const one = await r.draft("p");
  queue.push("p", "c");
  const two = await r.draft("p");
  expect(two.messages.map(m => m.text)).toEqual(["a", "b", "c"]);
  await expect(r.apply("p", one.mergeId)).rejects.toThrow("nicht mehr");
  await expect(r.cancel("p", one.mergeId)).rejects.toThrow("nicht mehr");
  expect(queue.locked("p")).toBe(true);
  await r.cancel("p", two.mergeId);
  expect(queue.locked("p")).toBe(false);
  expect(log.at(-1)).toBe("frei p");
  expect(texts()).toEqual(["a", "b", "c"]);
});

test("Fernsteuerung: offenes Fenster geht vor, Fehler und zu langsames Modell geben sofort frei", async () => {
  const s = setup();
  s.queue.push("p", "a"); s.queue.push("p", "b");
  const { token } = await s.run("lock");
  await expect(new RemoteMerge(s.d).draft("p")).rejects.toThrow("gerade schon");
  expect(s.queue.holds("p", token)).toBe(true);
  for (const ask of [async () => { throw new Error("Limit"); }, () => new Promise<string>(() => {})]) {
    const t = setup({ ask });
    t.queue.push("p", "a"); t.queue.push("p", "b");
    await expect(new RemoteMerge(t.d, 20).draft("p")).rejects.toThrow(/Limit|zu lange/);
    expect(t.queue.locked("p")).toBe(false);
    expect(t.log.at(-1)).toBe("frei p");
    expect(t.texts()).toEqual(["a", "b"]);
  }
});

test("Fernsteuerung: Übernahme nach abgelaufener Sperre nur, solange alle Originale warten", async () => {
  const { d, queue, texts } = setup(), r = new RemoteMerge(d);
  queue.push("p", "a"); queue.push("p", "b");
  const one = await r.draft("p");
  expect(queue.expire(Date.now() + REMOTE_LEASE + 5000)).toEqual(["p"]);
  expect(queue.onStatus("p", "done")!.text).toBe("a");
  await expect(r.apply("p", one.mergeId)).rejects.toThrow("schon zugestellt");
  expect(texts()).toEqual(["b"]);
  queue.push("p", "c");
  const two = await r.draft("p");
  queue.expire(Date.now() + REMOTE_LEASE + 5000);
  await r.apply("p", two.mergeId);
  expect(texts()).toEqual(["Zusammen"]);
});

test("smallModel: kleines Modell als Vorgabe, dieselbe Regel wie im Fenster", () => {
  const m = (id: string) => ({ id, name: id });
  expect(smallModel([m("opus"), m("haiku")])).toBe("haiku");
  expect(smallModel([m("minimax-m2")])).toBeUndefined();
  const rule = /const SMALL = (.+);/;
  const read = (f: string) => readFileSync(join(import.meta.dir, f), "utf8").match(rule)![1];
  expect(read("../server/queuemerge.ts")).toBe(read("../web/app/queuemerge.js"));
});
