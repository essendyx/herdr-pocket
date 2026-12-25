// Web-Oberfläche: Einstellungen, Übergabe zwischen Agents. Schalter, Liste der offenen Punkte, erledigt und wieder offen.
// Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { calls, eventually, fake, openSettings, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Übergabe: an als Vorgabe, ausschalten geht an den Server, Punkte abhaken und zurückholen", async () => {
  fake.HANDOVER = { on: true, ready: true, points: [
    { id: "0123456789ab", project: "app", kind: "user", text: "PR <b>ansehen</b>", created: 2, done: null, saved: true },
    { id: "0123456789ac", project: "app", kind: "todo", text: "Tests schreiben", created: 1, done: null, saved: false }] };
  const w = await openSettings(), d = w.document;
  const group = () => d.getElementById("handoverGroup") as any;
  const btn = (id: string) => d.querySelector('[data-ho-done="' + id + '"]') as any;
  await until(() => btn("0123456789ab"));
  expect(group().querySelector("b")).toBeNull();
  expect(group().textContent).toContain("PR <b>ansehen</b>");
  calls.length = 0;
  btn("0123456789ab").click();
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/handover/0123456789ab" && c.m === "PUT")!.body).toEqual({ done: true });
    expect(btn("0123456789ab").dataset.hoTo).toBe("0");
  });
  btn("0123456789ab").click();
  await eventually(() => expect(btn("0123456789ab").dataset.hoTo).toBe("1"));
  const sw = () => d.querySelector('[data-sw="handover"]') as any;
  expect(sw().getAttribute("aria-checked")).toBe("true");
  calls.length = 0;
  sw().click();
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")!.body.handover).toBe(false);
    expect(sw().getAttribute("aria-checked")).toBe("false");
  });
  sw().click();
  await eventually(() => expect(sw().getAttribute("aria-checked")).toBe("true"));
  await w.happyDOM.abort(); w.close();
  fake.HANDOVER = null;
});

test("Übergabe: ohne Recollect steht der Hinweis da", async () => {
  fake.HANDOVER = { on: true, ready: false, points: [] };
  const w = await openSettings(), d = w.document;
  await eventually(() => expect((d.getElementById("handoverGroup") as any).textContent).toMatch(/Recollect (fehlt|is missing)/));
  await w.happyDOM.abort(); w.close();
  fake.HANDOVER = null;
});
