// Web-Oberfläche: Fenster "Nachrichten zusammenfassen" (web/app/queuemerge.js)
import { expect, test } from "bun:test";
import { boot, calls, fake, FakeWS, STATE, useWebServer } from "./helpers/web.ts";

useWebServer();
const wait = (ms = 40) => new Promise(r => setTimeout(r, ms));
const Q = [{ id: "q1", text: "Knopf rot" }, { id: "q2", text: "doch blau" }];
const push = (extra: any) => FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [STATE.agents[0], { ...STATE.agents[1], queue: Q, qmerge: 2, ...extra }] } });
const ops = () => calls.filter(c => c.p.includes("/queue-merge/")).map(c => c.p.split("/").pop());
async function start() {
  fake.QM = { lock: { token: "t1", entries: Q, rest: [] }, draft: { text: "Knopf blau", missing: ["/a/b.png"], entries: Q, rest: [] } };
  const w = await boot(), d = w.document;
  push({});
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await wait(100);
  calls.length = 0;
  const click = async (s: string) => { (d.querySelector(s) as any).click(); await wait(); };
  return { w, d, click, end: async () => { await w.happyDOM.abort(); w.close(); } };
}

test("Knopf erst ab zwei passenden Nachrichten und nicht bei gesperrter Warteschlange", async () => {
  const { d, end } = await start();
  expect(d.querySelector("[data-qmerge]")!.textContent).toContain("2");
  push({ qmerge: undefined }); await wait();
  expect(d.querySelector("[data-qmerge]")).toBeNull();
  push({ qlock: true }); await wait();
  expect(d.querySelector("[data-qmerge]")).toBeNull();
  expect(d.querySelector("[data-qnow]")).toBeNull();
  expect(d.querySelector(".queued")!.textContent).toContain("Angehalten");
  await end();
});

test("Öffnen sperrt, kleines Modell als Vorgabe, bearbeiteter Entwurf wird übernommen", async () => {
  const { w, d, click, end } = await start();
  await click("[data-qmerge]");
  expect(ops()).toEqual(["lock"]);
  expect(d.querySelectorAll(".qmlist li").length).toBe(2);
  expect(d.querySelector("#qmModel option")!.textContent).toContain("Haiku");
  await click("[data-qmdraft]");
  expect(calls.find(c => c.p.endsWith("/draft"))!.body).toEqual({ token: "t1", engine: "claude", model: "haiku" });
  const ta = d.getElementById("qmText") as any;
  expect(ta.value).toBe("Knopf blau");
  expect(d.querySelector(".qmsheet")!.textContent).toContain("/a/b.png");
  ta.value = "Knopf hellblau"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  // Neue Nachricht während des Fensters: Hinweis, der bearbeitete Text bleibt
  push({ queue: [...Q, { id: "q3", text: "neu" }], qlock: true }); await wait();
  expect(d.getElementById("qmNote")!.textContent).toContain("1 neue Nachricht");
  expect((d.getElementById("qmText") as any).value).toBe("Knopf hellblau");
  await click("[data-qmsave]");
  expect(calls.find(c => c.p.endsWith("/commit"))!.body).toEqual({ token: "t1", ids: ["q1", "q2"], text: "Knopf hellblau" });
  expect(d.querySelector(".qmsheet")).toBeNull();
  expect(ops()).toEqual(["lock", "draft", "commit"]);
  await end();
});

test("Abbrechen gibt die Sperre sofort frei und übernimmt nichts", async () => {
  const { d, click, end } = await start();
  await click("[data-qmerge]"); await click("[data-qmdraft]"); await click(".qmsheet [data-close-btn]");
  expect(ops()).toEqual(["lock", "draft", "release"]);
  expect(calls.at(-1)!.body).toEqual({ token: "t1" });
  expect(d.querySelector(".qmsheet")).toBeNull();
  await end();
});

test("Fehler beim Entwurf: Meldung im Fenster, der nächste Versuch sperrt neu", async () => {
  const { d, click, end } = await start();
  const ok = fake.QM.draft;
  fake.QM.draft = { __status: 502, error: "Limit erreicht" };
  await click("[data-qmerge]"); await click("[data-qmdraft]");
  expect(d.querySelector(".qmerr")!.textContent).toBe("Limit erreicht");
  fake.QM.draft = ok;
  await click("[data-qmdraft]");
  expect(ops()).toEqual(["lock", "draft", "release", "lock", "draft"]);
  expect((d.getElementById("qmText") as any).value).toBe("Knopf blau");
  await end();
});

test("Sperren geht nicht: Fenster schließt mit Meldung", async () => {
  const { d, click, end } = await start();
  fake.QM.lock = { __status: 409, error: "Die Warteschlange wird gerade schon zusammengefasst" };
  await click("[data-qmerge]");
  expect(d.querySelector(".qmsheet")).toBeNull();
  expect(d.getElementById("toast")!.textContent).toContain("schon zusammengefasst");
  await end();
});

test("Eigene Modellwahl bleibt gemerkt", async () => {
  const { w, d, click, end } = await start();
  await click("[data-qmerge]");
  const s = d.getElementById("qmModel") as any;
  s.value = "codex|gpt-6-luna"; s.dispatchEvent(new w.Event("change", { bubbles: true }));
  await click("[data-qmdraft]");
  expect(calls.find(c => c.p.endsWith("/draft"))!.body).toMatchObject({ engine: "codex", model: "gpt-6-luna" });
  expect([...d.querySelectorAll("#qmModel option[selected]")].map((o: any) => o.getAttribute("value"))).toEqual(["codex|gpt-6-luna"]);
  await end();
});
