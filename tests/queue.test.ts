import { test, expect } from "bun:test";
import { LOCK_LEASE, LOCK_MAX, PromptQueue } from "../server/queue.ts";
import { tmpdir } from "os";
import { join } from "path";

const file = () => join(tmpdir(), `queue-${Math.random().toString(36).slice(2)}.json`);

test("Queue liefert bei done die erste, beim nächsten done die zweite", () => {
  const q = new PromptQueue(file());
  q.push("p1", "eins"); q.push("p1", "zwei");
  expect(q.onStatus("p1", "working")).toBeNull();
  expect(q.onStatus("p1", "done")!.text).toBe("eins");
  expect(q.onStatus("p1", "idle")!.text).toBe("zwei");
  expect(q.onStatus("p1", "done")).toBeNull();
});

test("Einträge haben stabile IDs, Löschen per ID trifft den richtigen", () => {
  const f = file();
  const q = new PromptQueue(f);
  const a = q.push("p1", "A"); const b = q.push("p1", "B");
  q.onStatus("p1", "done");           // A geht automatisch raus
  expect(q.drop("p1", a.id)).toBe(false); // veraltete Ansicht will A verwerfen: B bleibt
  expect(q.list("p1").map(x => x.text)).toEqual(["B"]);
  expect(q.take("p1", b.id)!.text).toBe("B");
  expect(new PromptQueue(f).list("p1")).toEqual([]);
});

test("restore legt eine nicht zugestellte Nachricht vorne wieder hin", () => {
  const q = new PromptQueue(file());
  q.push("p1", "A"); q.push("p1", "B");
  const e = q.onStatus("p1", "done")!;
  q.restore("p1", e);
  expect(q.list("p1").map(x => x.text)).toEqual(["A", "B"]);
});

test("Queue speichert atomar mit 0600, auch wenn die Datei vorher offener war", () => {
  const f = file();
  require("fs").writeFileSync(f, "{}", { mode: 0o644 });
  const q = new PromptQueue(f);
  q.push("p1", "eins");
  expect(require("fs").statSync(f).mode & 0o777).toBe(0o600);
  expect(new PromptQueue(f).list("p1").map(e => e.text)).toEqual(["eins"]);
});

test("due: wartende Nachrichten bei Agents, die schon eine Weile fertig sind (Zustellung war gescheitert)", () => {
  const q = new PromptQueue(file());
  q.push("p1", "eins"); q.push("p2", "zwei"); q.push("p3", "drei");
  const now = 100_000;
  const agents = [
    { id: "p1", status: "done", since: now - 30_000 },     // lange fertig: nochmal versuchen
    { id: "p2", status: "idle", since: now - 5_000 },      // gerade erst fertig: der Statuswechsel kümmert sich
    { id: "p3", status: "working", since: now - 60_000 },  // arbeitet
    { id: "p4", status: "done", since: 0 },                // nichts in der Warteschlange
  ] as any[];
  expect(q.due(agents, now)).toEqual(["p1"]);
});

test("Zeitpunkt: Eintrag wartet bis 'at', auch wenn der Agent vorher fertig wird, und überlebt einen Neustart", () => {
  const f = file();
  const q = new PromptQueue(f);
  const T = 1_000_000;
  const e = q.push("p", "nach dem Limit weiter", T);
  expect(e.at).toBe(T);
  expect(q.onStatus("p", "done", T - 1)).toBeNull();
  expect(q.due([{ id: "p", status: "idle", since: 0 }], T - 1)).toEqual([]);
  expect(new PromptQueue(f).list("p")[0].at).toBe(T);
  expect(q.due([{ id: "p", status: "idle", since: 0 }], T)).toEqual(["p"]);
  expect(q.onStatus("p", "idle", T)?.text).toBe("nach dem Limit weiter");
});

test("Zeitpunkt: ein wartender Eintrag hält spätere ohne Zeit nicht auf", () => {
  const q = new PromptQueue(file());
  q.push("p", "später", 5000);
  q.push("p", "sofort");
  expect(q.onStatus("p", "done", 1000)?.text).toBe("sofort");
  expect(q.list("p").map(e => e.text)).toEqual(["später"]);
});

test("Eintrag mit Ordner geht nur an einen Agent im selben Ordner (Pane-ID neu vergeben)", () => {
  const f = join(tmpdir(), `q-cwd-${Date.now()}.json`);
  const q = new PromptQueue(f);
  q.push("w1:p2", "für A", undefined, "/home/a/src/a");
  // Anderer Agent unter derselben Pane-ID: nichts zustellen, Eintrag verwerfen und melden
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/a/src/b")).toBeNull();
  expect(q.stale("w1:p2", "/home/a/src/b").map(e => e.text)).toEqual(["für A"]);
  expect(q.list("w1:p2")).toEqual([]);
  // Richtiger Ordner: zustellen; Einträge ohne Ordner (alt) gelten weiter
  q.push("w1:p2", "für A", undefined, "/home/a/src/a");
  q.push("w1:p2", "alt");
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/a/src/a")!.text).toBe("für A");
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/a/src/b")!.text).toBe("alt");
  // Ordner überlebt Speichern und Laden
  q.push("w1:p3", "x", Date.now() + 60_000, "/home/a/src/c");
  expect(new PromptQueue(f).list("w1:p3")[0].cwd).toBe("/home/a/src/c");
});

test("Übergabe an einen neuen Chat: der Eintrag bleibt liegen und ist für alles andere tabu, die übrigen laufen weiter", () => {
  const f = file(), q = new PromptQueue(f), agents = [{ id: "p", status: "idle", since: 0 }] as any[];
  const a = q.push("p", "A", undefined, "/x"), b = q.push("p", "B", undefined, "/x");
  expect(q.moveStart("p", "fehlt")).toBeNull();
  expect(q.moveStart("p", a.id)!.text).toBe("A");
  expect(q.moveStart("p", a.id)).toBeNull();
  expect(q.take("p", a.id)).toBeNull();
  expect(q.drop("p", a.id)).toBe(false);
  expect(q.replace("p", [a.id, b.id], "AB")).toBeNull();
  expect(q.stale("p", "/y").map(e => e.text)).toEqual(["B"]);
  // Absturz mitten in der Übergabe: die Nachricht steht noch in der Datei
  expect(new PromptQueue(f).list("p").map(e => e.text)).toEqual(["A"]);
  expect(q.due(agents)).toEqual([]);
  q.push("p", "C");
  expect(q.onStatus("p", "done")!.text).toBe("C");
  expect(q.onStatus("p", "done")).toBeNull();
  q.moveEnd("p", a.id);
  expect(new PromptQueue(f).list("p")).toEqual([]);
});

test("Übergabe gescheitert: Eintrag bleibt an seinem Platz, mit Fehler, und geht nicht von selbst raus, auch nach einem Neustart", () => {
  const f = file(), q = new PromptQueue(f);
  const a = q.push("p", "A"); q.push("p", "B");
  q.moveStart("p", a.id); q.moveEnd("p", a.id, "kaputt");
  for (const x of [q, new PromptQueue(f)]) expect(x.list("p").map(e => [e.text, e.err])).toEqual([["A", "kaputt"], ["B", undefined]]);
  expect(q.onStatus("p", "done")!.text).toBe("B");
  expect(q.onStatus("p", "done")).toBeNull();
  expect(q.due([{ id: "p", status: "idle", since: 0 }])).toEqual([]);
  // Von Hand geht alles: noch einmal übergeben, senden, verwerfen
  expect(q.moveStart("p", a.id)!.text).toBe("A"); q.moveEnd("p", a.id, "wieder");
  expect(q.take("p", a.id)!.text).toBe("A");
});

test("Ordnerbindung ist streng: Unter- und Oberordner sind andere Agents, auch / und Home", () => {
  const q = new PromptQueue(join(tmpdir(), `q-strict-${Date.now()}.json`));
  q.push("w1:p2", "a", undefined, "/home/dennis");
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/dennis/src/x")).toBeNull();
  expect(q.stale("w1:p2", "/home/dennis/src/x").map(e => e.text)).toEqual(["a"]);
  q.push("w1:p2", "b", undefined, "/");
  expect(q.stale("w1:p2", "/home").map(e => e.text)).toEqual(["b"]);
  q.push("w1:p2", "c", undefined, "/home/dennis/src/app/");
  expect(q.onStatus("w1:p2", "idle", Date.now(), "/home/dennis/src/app")!.text).toBe("c");
});

test("Sperre: nichts wird zugestellt, Neues kommt trotzdem in die Warteschlange, danach geht es weiter", () => {
  const q = new PromptQueue(file()), T = 1_000_000;
  q.push("p", "eins"); q.push("anderer", "x");
  const t = q.lock("p", T)!;
  expect(q.lock("p", T)).toBeNull();
  q.push("p", "zwei");
  expect(q.onStatus("p", "done", T + 1)).toBeNull();
  expect(q.due([{ id: "p", status: "idle", since: 0 }, { id: "anderer", status: "idle", since: 0 }], T + 1)).toEqual(["anderer"]);
  expect(q.unlock("p", "falsch")).toBe(false);
  expect(q.onStatus("p", "done", T + 1)).toBeNull();
  expect(q.unlock("p", t)).toBe(true);
  expect(q.onStatus("p", "done", T + 1)!.text).toBe("eins");
  expect(q.list("p").map(e => e.text)).toEqual(["zwei"]);
});

test("Sperre läuft ohne Verlängerung ab, mit Verlängerung spätestens nach LOCK_MAX", () => {
  const q = new PromptQueue(file()), T = 1_000_000;
  q.push("p", "eins");
  const t = q.lock("p", T)!;
  expect(q.expire(T + LOCK_LEASE - 1)).toEqual([]);
  expect(q.renew("p", t, T + LOCK_LEASE - 1)).toBe(true);
  expect(q.locked("p", T + LOCK_LEASE)).toBe(true);
  for (let n = T; n < T + LOCK_MAX; n += 20_000) q.renew("p", t, n);
  expect(q.locked("p", T + LOCK_MAX - 1)).toBe(true);
  expect(q.locked("p", T + LOCK_MAX)).toBe(false);
  expect(q.renew("p", t, T + LOCK_MAX)).toBe(false);
  expect(q.expire(T + LOCK_MAX)).toEqual(["p"]);
  expect(q.expire(T + LOCK_MAX)).toEqual([]);
  expect(q.onStatus("p", "done", T + LOCK_MAX)!.text).toBe("eins");
});

test("replace: ersetzt genau die genannten Einträge am Platz des ersten, Ordner und Zeitpunkt bleiben", () => {
  const f = file(), q = new PromptQueue(f), T = 1_000_000;
  const cmd = q.push("p", "/compact"), a = q.push("p", "A", T + 1000, "/h/x"), b = q.push("p", "B", T + 2000, "/h/x"), n = q.push("p", "neu");
  expect(q.replace("p", [a.id, "weg"], "AB", T)).toBeNull();
  expect(q.replace("p", [], "AB", T)).toBeNull();
  expect(q.list("p").map(e => e.id)).toEqual([cmd.id, a.id, b.id, n.id]);
  expect(q.replace("p", [a.id, b.id], "AB", T)).toMatchObject({ text: "AB", at: T + 2000, cwd: "/h/x" });
  expect(new PromptQueue(f).list("p").map(e => e.text)).toEqual(["/compact", "AB", "neu"]);
});

test("paused (Kostendeckel erreicht): nichts wird zugestellt, bis es weitergeht", () => {
  const q = new PromptQueue(file());
  let on = true;
  q.paused = () => on;
  q.push("w1:p1", "weiter");
  expect(q.onStatus("w1:p1", "done")).toBeNull();
  expect(q.due([{ id: "w1:p1", status: "done", since: 0 }], 60_000)).toEqual([]);
  on = false;
  expect(q.due([{ id: "w1:p1", status: "done", since: 0 }], 60_000)).toEqual(["w1:p1"]);
  expect(q.onStatus("w1:p1", "done")!.text).toBe("weiter");
});
