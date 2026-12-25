// Web-Oberfläche: Einstellungen, Bei jeder Nachricht mitschicken. Schalter an/aus behält den Text.
// Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, eventually, calls, fake, openSettings, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Prompt bei jeder Nachricht: speichern, ausschalten behält den Text, wieder an", async () => {
  fake.EVERY = null;
  const w = await openSettings(); const d = w.document;
  const ta = await until(() => d.getElementById("everyPrompt") as any);
  const sw = () => d.querySelector("[data-every-on]") as any;
  // Ohne Text ist der Schalter gesperrt, einen Knopf zum Löschen gibt es nicht
  expect(sw().disabled).toBe(true);
  expect(d.querySelector("[data-every-clear]")).toBeNull();
  ta.value = "Immer Knöpfe";
  calls.length = 0;
  (d.querySelector("[data-every-save]") as any).click();
  await tick(80);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/settings/every-prompt" && c.m === "PUT")!.body).toEqual({ text: "Immer Knöpfe" });
    expect(sw().disabled).toBe(false);
    expect(sw().getAttribute("aria-checked")).toBe("true");
  });
  // Ausschalten schickt nur den Schalter, der Text bleibt im Feld
  calls.length = 0;
  sw().click();
  await tick(80);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/settings/every-prompt" && c.m === "PUT")!.body).toEqual({ on: false });
    expect(sw().getAttribute("aria-checked")).toBe("false");
    expect((d.getElementById("everyPrompt") as any).value).toBe("Immer Knöpfe");
  });
  calls.length = 0;
  sw().click();
  await tick(80);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/settings/every-prompt" && c.m === "PUT")!.body).toEqual({ on: true });
    expect(sw().getAttribute("aria-checked")).toBe("true");
  });
  await w.happyDOM.abort(); w.close();
  fake.EVERY = null;
});

test("Knopf am Eingabefeld: nur wenn der Agent den Zusatz bekommt, schaltet ihn in diesem Chat um, der Entwurf bleibt", async () => {
  const ag = (STATE as any).agents[1];
  try {
    const w = await boot(), d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click(); await until(() => d.getElementById("msg"));
    expect(d.querySelector("[data-every]") === null).toBe(true);
    await w.happyDOM.abort(); w.close();
    ag.every = true;
    const w2 = await boot(), d2 = w2.document;
    (d2.querySelector('[data-agent="w1:p2"]') as any).click();
    const b = () => d2.querySelector(".composer .keys [data-every]") as any;
    await until(b);
    expect([b().textContent, b().getAttribute("aria-pressed")]).toEqual(["Zusatz", "true"]);
    (d2.getElementById("msg") as any).value = "Entwurf";
    // Wie beim echten Server: der neue Wert steht schon im Stand, wenn die App ihn nach dem Umschalten neu holt
    ag.every = false;
    calls.length = 0; b().click();
    expect(b().getAttribute("aria-pressed")).toBe("false");
    await until(() => calls.find(c => c.m === "PUT" && c.p === "/api/agents/w1:p2/every") || null);
    expect(calls.find(c => c.p === "/api/agents/w1:p2/every")!.body).toEqual({ on: false });
    await tick(150);
    expect(b().getAttribute("aria-pressed")).toBe("false");
    expect((d2.getElementById("msg") as any).value).toBe("Entwurf");
    calls.length = 0; b().click();
    await until(() => calls.find(c => c.p === "/api/agents/w1:p2/every") || null);
    expect(calls.find(c => c.p === "/api/agents/w1:p2/every")!.body).toEqual({ on: true });
    await w2.happyDOM.abort(); w2.close();
  } finally { delete ag.every; }
});
