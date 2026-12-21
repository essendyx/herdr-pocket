// Web-Oberfläche: Kontext-Füllstand im Agent-Kopf und "Ab hier neu" (Zurückspulen) an eigenen Nachrichten
import { test, expect } from "bun:test";
import { eventually, boot, calls, fake, FakeWS, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const menuText = (d: any) => (d.querySelector("#ctxHost .ctxmenu") || { textContent: "" }).textContent as string;
const menuItem = (d: any, label: string) => [...d.querySelectorAll("#ctxHost [data-cm]")].find((x: any) => x.textContent === label) as any;
const withAgent = (id: string, patch: any) => ({ ...STATE, agents: STATE.agents.map(a => a.id === id ? { ...a, ...patch } : a) });

test("Kontext: Ring nur mit Fenstergröße, ab 80 % gelb, ab 90 % rot mit Knopf, der /compact ins Eingabefeld legt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await sleep(100);
  // Ohne Fenstergröße (ältere Server, Antigravity) keine Anzeige
  expect(d.querySelector("[data-ctx]")).toBeNull();
  FakeWS.last!.push({ type: "state", data: withAgent("w1:p2", { ctx: 85, ctxTok: 170_000, ctxWin: 200_000 }) });
  await until(() => !!d.querySelector("[data-ctx]"));
  expect(d.querySelector("[data-ctx]")!.className).toContain("warn");
  expect(d.querySelector("[data-ctxcompact]")).toBeNull();
  // Tippen zeigt die Token-Zahlen
  (d.querySelector("[data-ctx]") as any).click();
  await sleep(30);
  await eventually(() => expect(d.querySelector("#sheetHost")!.textContent).toContain("170k von 200k Token"));
  (d.querySelector("#sheetHost [data-close]") as any)?.click?.();
  d.querySelector("#sheetHost")!.innerHTML = "";
  FakeWS.last!.push({ type: "state", data: withAgent("w1:p2", { ctx: 93, ctxTok: 186_000, ctxWin: 200_000 }) });
  await until(() => !!d.querySelector("[data-ctxcompact]"));
  expect(d.querySelector("[data-ctx]")!.className).toContain("hot");
  const ta = d.getElementById("msg") as any;
  ta.value = "";
  calls.length = 0;
  (d.querySelector("[data-ctxcompact]") as any).click();
  await sleep(30);
  await eventually(() => expect(ta.value).toBe("/compact "));
  // Nichts abgeschickt: man kann noch eine Anweisung ergänzen
  expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Kontext: Codex bekommt /compact ohne Leerzeichen, gleiche Anzeige", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await sleep(100);
  FakeWS.last!.push({ type: "state", data: withAgent("w1:p2", { kind: "codex", ctx: 95, ctxTok: 250_000, ctxWin: 258_400 }) });
  await until(() => !!d.querySelector("[data-ctxcompact]"));
  (d.getElementById("msg") as any).value = "";
  (d.querySelector("[data-ctxcompact]") as any).click();
  await sleep(30);
  await eventually(() => expect((d.getElementById("msg") as any).value).toBe("/compact"));
  await w.happyDOM.abort(); w.close();
});

test("Ab hier neu: langer Druck auf eigene Nachricht, Bestätigung, Nachricht landet im Eingabefeld", async () => {
  fake.quickFeed = [{ t: "user", v: "Erste" }, { t: "text", v: "Eins" }, { t: "user", v: "Zweite" }, { t: "text", v: "Zwei" }];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await sleep(100);
    FakeWS.last!.push({ type: "state", data: withAgent("w1:p2", { status: "idle" }) });
    await sleep(60);
    const msgs = d.querySelectorAll("#feedScroll .msg-user");
    expect(msgs.length).toBe(2);
    msgs[0].dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await sleep(30);
    // Rechtsklick öffnet das Kontextmenü, "Ab hier neu" ist ein Eintrag darin
    menuItem(d, "Ab hier neu").click();
    await sleep(30);
    const sheet = d.querySelector("#sheetHost")!;
    expect(sheet.textContent).toContain("Ab hier neu");
    expect(sheet.textContent).toContain("Dateien bleiben");
    const btns = [...sheet.querySelectorAll("button")] as any[];
    calls.length = 0;
    btns.find(b => /Gespräch und Code/.test(b.textContent))!.click();
    await until(() => calls.some(c => c.p.endsWith("/rewind")));
    expect(calls.find(c => c.p.endsWith("/rewind"))!.body).toEqual({ text: "Erste", back: 2, code: true });
    await until(() => (d.getElementById("msg") as any).value === "Erste");
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
});

test("Ab hier neu: nicht bei anderen Agents und nicht vor einer Kompaktierung", async () => {
  fake.quickFeed = [{ t: "user", v: "Alt" }, { t: "compact", trigger: "auto", v: "Zusammenfassung" }, { t: "user", v: "Neu" }];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await sleep(100);
    FakeWS.last!.push({ type: "state", data: withAgent("w1:p2", { status: "idle" }) });
    await sleep(60);
    const msgs = d.querySelectorAll("#feedScroll .msg-user");
    msgs[0].dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await sleep(30);
    // Kopieren geht bei jeder eigenen Nachricht, zurückspulen nur nach der Kompaktierung
    expect(menuText(d)).toContain("Nachricht kopieren");
    expect(menuText(d)).not.toContain("Ab hier neu");
    msgs[1].dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await sleep(30);
    await eventually(() => expect(menuText(d)).toContain("Ab hier neu"));
    FakeWS.last!.push({ type: "state", data: withAgent("w1:p2", { status: "idle", kind: "opencode" }) });
    await sleep(60);
    d.querySelectorAll("#feedScroll .msg-user")[1].dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await sleep(30);
    await eventually(() => {
      expect(menuText(d)).toContain("Nachricht kopieren");
      expect(menuText(d)).not.toContain("Ab hier neu");
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
});
