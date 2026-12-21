// Web-Oberfläche: langer Chat zeigt erst das Ende, ältere Einträge per Knopf oder beim Hochscrollen (nav.js, loadOlder)
import { test, expect } from "bun:test";
import { boot, fake, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const LONG = Array.from({ length: 700 }, (_, i) => i % 2 ? { t: "text", v: "Antwort " + i } : { t: "user", v: "Frage " + i });

test("Langer Verlauf: Knopf lädt ältere Nachrichten bis zum Anfang, beim Öffnen wieder nur das Ende", async () => {
  fake.longFeed = LONG; fake.feedNs = [];
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelector("#feedScroll .msg-user"));
    const text = () => d.getElementById("feedScroll")!.textContent || "";
    expect(text()).toContain("Antwort 699");
    expect(text()).not.toContain("Frage 398 ");
    expect(d.querySelector("[data-feedmore]")).toBeTruthy();
    (d.querySelector("[data-feedmore]") as any).click();
    await until(() => text().includes("Frage 100"));
    expect(fake.feedNs.at(-1)).toBe(600);
    await new Promise(r => setTimeout(r, 50));
    const b2 = d.querySelector("[data-feedmore]") as any;
    expect(b2.disabled).toBe(false);
    b2.click();
    await until(() => text().includes("Frage 0"));
    expect(fake.feedNs.at(-1)).toBe(900);
    // Alles da: kein Knopf mehr
    expect(d.querySelector("[data-feedmore]")).toBeNull();
    // Neu geöffnet: wieder nur das Ende
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => fake.feedNs.at(-1) === 300 && d.querySelector("[data-feedmore]"));
  } finally { fake.longFeed = null; }
});

test("Kurzer Verlauf: kein Knopf für ältere Nachrichten", async () => {
  fake.longFeed = LONG.slice(0, 20); fake.feedNs = [];
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelector("#feedScroll .msg-user"));
    expect(d.querySelector("[data-feedmore]")).toBeNull();
    expect(fake.feedNs).toEqual(fake.feedNs.map(() => 300));
  } finally { fake.longFeed = null; }
});
