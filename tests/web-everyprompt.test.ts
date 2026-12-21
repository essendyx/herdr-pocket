// Web-Oberfläche: Einstellungen, Bei jeder Nachricht mitschicken. Schalter an/aus behält den Text.
// Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, calls, fake, openSettings, tick, until, useWebServer } from "./helpers/web.ts";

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
