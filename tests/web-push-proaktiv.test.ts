// Web-Oberfläche: Einstellungen für proaktive Push-Mitteilungen (Frage, Knöpfe, Ruhezeit) und Projekt stummschalten
import { test, expect } from "bun:test";
import { eventually, boot, calls, openSettings, STATE, until, useWebServer, change } from "./helpers/web.ts";

useWebServer();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const lastPut = () => [...calls].reverse().find(c => c.p === "/api/settings" && c.m === "PUT")!.body;

test("Einstellungen: Frage und Knöpfe an (auch wenn sie fehlen), Schalter speichern", async () => {
  const w = await openSettings(); const d = w.document;
  const ask = d.querySelector('[data-sw="ask"]') as any, btn = d.querySelector('[data-sw="buttons"]') as any;
  expect(ask.getAttribute("aria-checked")).toBe("true");
  expect(btn.getAttribute("aria-checked")).toBe("true");
  calls.length = 0;
  btn.click();
  await until(() => calls.find(c => c.p === "/api/settings"));
  expect(btn.getAttribute("aria-checked")).toBe("false");
  expect(lastPut().notify.buttons).toBe(false);
  ask.click();
  await sleep(20);
  await eventually(() => expect(lastPut().notify.ask).toBe(false));
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Ruhezeit mit Von und Bis, auch ganz ohne Freigaben", async () => {
  const w = await openSettings(); const d = w.document;
  const from = d.querySelector('[data-quiet-hour="quietFrom"]') as any, to = d.querySelector('[data-quiet-hour="quietTo"]') as any;
  // happy-dom übernimmt "selected" aus innerHTML nicht in value, darum das Attribut (wie in den anderen Tests)
  expect(from.querySelector("option[selected]").value).toBe("22");
  expect(to.querySelector("option[selected]").value).toBe("7");
  calls.length = 0;
  change(w, from, "21");
  await until(() => calls.find(c => c.p === "/api/settings"));
  expect(lastPut().quietFrom).toBe(21);
  change(w, to, "6");
  await sleep(20);
  await eventually(() => expect(lastPut().quietTo).toBe(6));
  const all = d.querySelector('[data-sw="quietAll"]') as any;
  expect(all.getAttribute("aria-checked")).toBe("false");
  all.click();
  await sleep(20);
  await eventually(() => {
    expect(lastPut().quietAll).toBe(true);
    expect(all.getAttribute("aria-checked")).toBe("true");
  });
  await w.happyDOM.abort(); w.close();
});

test("Projekt stumm: im Menü der Karte, Zeichen in der Liste, in den Einstellungen wieder laut", async () => {
  const st = STATE as any;
  try {
    const w = await boot(); const d = w.document;
    const card = d.querySelector('.card[data-card="w1:p2"]') as any;
    card.querySelector(".title").dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    const item = [...d.querySelectorAll("#ctxHost [data-cm]")].find((b: any) => b.textContent === "Projekt stumm") as any;
    expect(item).toBeTruthy();
    calls.length = 0;
    item.click();
    await until(() => calls.find(c => c.p === "/api/projects/mute"));
    expect(calls.find(c => c.p === "/api/projects/mute")!.body).toEqual({ project: "idlegame", muted: true });
    await w.happyDOM.abort(); w.close();

    // Server meldet das Projekt als stumm: Zeichen an der Karte, Liste in den Einstellungen
    st.agents = st.agents.map((a: any) => a.project === "idlegame" ? { ...a, projectMuted: true } : a);
    st.mutedProjects = ["idlegame"];
    const v = await openSettings(); const e = v.document;
    const mk = e.querySelector('.card[data-card="w1:p2"] .mutemark') as any;
    expect(mk.getAttribute("title")).toBe("Projekt stummgeschaltet");
    const un = e.querySelector('[data-unmute-project="idlegame"]') as any;
    expect(un).toBeTruthy();
    calls.length = 0;
    un.click();
    await until(() => calls.find(c => c.p === "/api/projects/mute"));
    expect(calls.find(c => c.p === "/api/projects/mute")!.body).toEqual({ project: "idlegame", muted: false });
    await until(() => !e.querySelector('[data-unmute-project="idlegame"]'));
    expect(e.getElementById("muteProjGroup")!.textContent).toContain("Keine");
    await v.happyDOM.abort(); v.close();
  } finally {
    st.agents = st.agents.map((a: any) => { const { projectMuted, ...r } = a; return r; });
    delete st.mutedProjects;
  }
});
