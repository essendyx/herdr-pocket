// Web-Oberfläche: langer Chat zeigt erst das Ende, ältere Einträge per Knopf oder beim Hochscrollen (nav.js, loadOlder)
import { test, expect } from "bun:test";
import { boot, fake, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const items = (n: number) => Array.from({ length: n }, (_, i) => i % 2 ? { t: "text", v: "Antwort " + i + "." } : { t: "user", v: "Frage " + i + "." });
const open = async () => {
  const w = await boot(), d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await until(() => d.querySelector("#feedScroll .msg-user"));
  const text = () => d.getElementById("feedScroll")!.textContent || "";
  const more = () => d.querySelector("[data-feedmore]") as any;
  const older = async (want: string) => { more().click(); await until(() => text().includes(want) && !more()?.disabled); };
  return { w, d, text, more, older };
};
const nums = (s: string) => [...s.matchAll(/(?:Frage|Antwort) (\d+)\./g)].map(m => Number(m[1]));
const seq = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);

test("Langer Verlauf: Knopf lädt Seite für Seite bis zum Anfang, beim Öffnen wieder nur das Ende", async () => {
  fake.longFeed = items(700); fake.feedBefore = [];
  try {
    const { d, text, more, older } = await open();
    expect(nums(text())).toEqual(seq(400, 700));
    await older("Frage 100.");
    expect(fake.feedBefore.filter((x: any) => x !== null)).toEqual(["400"]);
    expect(nums(text())).toEqual(seq(100, 700));
    await older("Frage 0.");
    expect(fake.feedBefore.filter((x: any) => x !== null)).toEqual(["400", "100"]);
    expect(nums(text())).toEqual(seq(0, 700));
    // Alles da: kein Knopf mehr
    expect(more()).toBeNull();
    // Neu geöffnet: wieder nur das Ende
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => more() && nums(text()).length === 300);
    expect(nums(text())).toEqual(seq(400, 700));
  } finally { fake.longFeed = null; }
});

test("Nachgeladenes bleibt stehen, wenn unten Neues dazukommt, ohne Lücke und ohne Doppeltes", async () => {
  fake.longFeed = items(700); fake.feedBefore = [];
  try {
    const { w, text, older } = await open();
    await older("Frage 100.");
    fake.longFeed = items(750);
    await w.HerdrApp.loadFeed("w1:p2");
    await until(() => text().includes("Antwort 749."));
    expect(nums(text())).toEqual(seq(100, 750));
    // Regelmäßiges Nachfragen holt nur das Ende, nicht alles bisher Geladene
    expect(fake.feedBefore.at(-1)).toBeNull();
    await older("Frage 0.");
    expect(nums(text())).toEqual(seq(0, 750));
  } finally { fake.longFeed = null; }
});

test("Anderer Verlauf (Neue Anfrage) oder zu viel Neues: Nachgeladenes fällt weg, statt falsch zusammenzuwachsen", async () => {
  fake.longFeed = items(700); fake.feedBefore = [];
  try {
    const { w, text, more, older } = await open();
    await older("Frage 100.");
    fake.longFeed = items(1500);
    await w.HerdrApp.loadFeed("w1:p2");
    await until(() => text().includes("Antwort 1499."));
    expect(nums(text())).toEqual(seq(1200, 1500));
    expect(more()).toBeTruthy();
    await older("Frage 900.");
    fake.longFeed = [{ t: "user", v: "Ganz neu" }];
    await w.HerdrApp.loadFeed("w1:p2");
    await until(() => text().includes("Ganz neu"));
    expect(nums(text())).toEqual([]);
    expect(more()).toBeNull();
  } finally { fake.longFeed = null; }
});

test("Kurzer Verlauf: kein Knopf für ältere Nachrichten", async () => {
  fake.longFeed = items(20); fake.feedBefore = [];
  try {
    const { more } = await open();
    expect(more()).toBeNull();
    expect(fake.feedBefore.every((x: any) => x === null)).toBe(true);
  } finally { fake.longFeed = null; }
});
