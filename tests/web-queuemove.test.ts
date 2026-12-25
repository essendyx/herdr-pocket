// Web-Oberfläche: wartende Nachricht in einen neuen Chat (moveQueued in web/app/actions.js)
import { expect, test } from "bun:test";
import { boot, calls, fake, FakeWS, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const TEXT = "Schau /home/alex/bilder/a.png an\nund den Rest";
const Q = [{ id: "q1", text: TEXT }, { id: "q2", text: "Danach Tests" }];
const wait = (ms = 60) => new Promise(r => setTimeout(r, ms));
const starts = () => calls.filter(c => c.m === "POST" && (c.p === "/api/agents" || c.p.endsWith("/newchat")));
async function open(agent: any = {}, queue: any[] = Q) {
  const w = await boot(), d = w.document;
  const push = (q: any[]) => FakeWS.last!.push({ type: "state", data: { ...STATE, features: { kinds: ["claude", "codex", "opencode"], localModel: "" }, agents: [STATE.agents[0], { ...STATE.agents[1], ...agent, queue: q }] } });
  push(queue);
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await until(() => d.querySelector(".queued"));
  calls.length = 0;
  const toast = () => d.getElementById("toast")!.textContent;
  return { w, d, push, toast, end: async () => { await w.happyDOM.abort(); w.close(); } };
}

for (const kind of ["claude", "codex", "opencode"]) test("In neuen Chat (" + kind + "): Dialog vorbelegt, Start schickt Text und Eintrag mit", async () => {
  const { d, toast, end } = await open({ kind });
  const cards = [...d.querySelectorAll(".queued")] as any[];
  expect(cards.map(c => [...c.querySelectorAll("button")].map((b: any) => b.textContent))).toEqual(Array(2).fill(["Jetzt senden", "In neuen Chat", "Verwerfen"]));
  cards[0].querySelector("[data-qmove]").click();
  const nt = await until(() => d.getElementById("nt") as any);
  await until(() => d.getElementById("naTitle")!.textContent === "In neuen Chat");
  expect(nt.value).toBe(TEXT);
  expect((d.getElementById("np") as any).value).toBe("idlegame");
  expect(d.querySelector('#kindChips [aria-pressed="true"]')!.getAttribute("data-kind")).toBe(kind);
  expect(d.querySelector('#kindChips [data-kind="shell"]')).toBeNull();
  expect(starts()).toHaveLength(0);
  (d.querySelector(".na-foot [data-start]") as any).click();
  await until(() => starts().length);
  expect(starts()[0].body).toMatchObject({ agent: kind, project: "idlegame", prompt: TEXT });
  expect(starts()[0].p).toBe("/api/agents/w1:p2/queue/q1/newchat");
  await until(() => toast()!.includes("übergeben"));
  // Aus der Warteschlange nimmt sie nur der Server
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  await end();
});

test("Leerer Text startet nichts, Abbrechen lässt alles stehen, ein normaler neuer Agent danach nimmt den Eintrag nicht mit", async () => {
  const { d, toast, end } = await open();
  (d.querySelector("[data-qmove]") as any).click();
  await until(() => d.getElementById("naTitle")?.textContent === "In neuen Chat");
  (d.getElementById("nt") as any).value = " ";
  (d.querySelector(".na-foot [data-start]") as any).click(); await wait();
  expect(toast()).toContain("Nachricht fehlt");
  expect(starts()).toHaveLength(0);
  (d.querySelector(".na-foot [data-close-btn]") as any).click(); await wait();
  expect(d.querySelectorAll(".queued").length).toBe(2);
  (d.querySelector("[data-new]") as any).click();
  await until(() => d.getElementById("nt"));
  (d.querySelector(".na-foot [data-start]") as any).click();
  await until(() => starts().length);
  expect(starts()[0].p).toBe("/api/agents");
  await end();
});

test("Fehler: Meldung sofort, danach an der Nachricht mit allen Aktionen; unterwegs ohne Aktionen", async () => {
  const { d, push, toast, end } = await open();
  fake.newAgentFail = { status: 502, error: "Agent im Tab starten: kein Platz" };
  try {
    (d.querySelector("[data-qmove]") as any).click();
    await until(() => d.getElementById("naTitle")?.textContent === "In neuen Chat");
    (d.querySelector(".na-foot [data-start]") as any).click();
    await until(() => toast()!.includes("kein Platz"));
  } finally { fake.newAgentFail = null; }
  push([{ ...Q[0], moving: true }, Q[1]]); await wait();
  let c = d.querySelectorAll(".queued") as any;
  expect(c[0].textContent).toContain("Wird an einen neuen Chat übergeben");
  expect(c[0].querySelectorAll("button").length).toBe(0);
  expect(c[1].querySelectorAll("button").length).toBe(3);
  push([{ ...Q[0], err: "kein Platz <b>" }, Q[1]]); await wait();
  c = d.querySelectorAll(".queued") as any;
  expect(c[0].querySelector('[role="alert"]').textContent).toContain("kein Platz <b>");
  expect(c[0].querySelectorAll("button").length).toBe(3);
  expect(c[1].querySelector('[role="alert"]')).toBeNull();
  await end();
});
