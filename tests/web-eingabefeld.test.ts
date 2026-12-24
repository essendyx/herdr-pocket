// Eingabefeld im Chat: Höhe folgt dem Text (Tippen, Einfügen, Optimieren, Senden), Obergrenze je Gerät, Verlauf bleibt
// am Ende, Tastatur am Handy. happy-dom rechnet kein Layout, darum hier ein kleines Ersatz-Layout mit 22px je Zeile.
import { test, expect } from "bun:test";
import { boot, fake, until, useWebServer } from "./helpers/web.ts";

useWebServer();

const HEAD = 100, KEYS = 60;
async function open(o: { h?: number; desk?: boolean; vv?: any } = {}) {
  const L = { main: o.h ?? 700 };
  const w = await boot((w: any) => {
    if (o.desk) w.matchMedia = (q: string) => ({ matches: q.includes("min-width: 960px"), media: q, addEventListener() {}, removeEventListener() {} });
    if (o.vv) Object.defineProperty(w, "visualViewport", { value: o.vv, configurable: true });
    const P = w.HTMLElement.prototype;
    const msgH = (e: any) => { const s = e.style.height; return Math.max(40, s && s !== "auto" ? parseFloat(s) : 40); };
    const msg = () => { const m = w.document.getElementById("msg"); return m ? msgH(m) : 0; };
    const feed = () => L.main - HEAD - KEYS - msg();
    const def = (n: string, f: (e: any) => number) => Object.defineProperty(P, n, { configurable: true, get() { return f(this); } });
    def("offsetHeight", e => !L.main ? 0 : e.id === "msg" ? msgH(e) : e.classList.contains("dhead") ? HEAD : e.classList.contains("composer") ? KEYS + msg() : e.classList.contains("inrow") ? msg() : 0);
    def("clientHeight", e => !L.main ? 0 : e.id === "msg" ? msgH(e) - 2 : e.id === "p-main" ? L.main : e.id === "feedScroll" ? feed() : 0);
    def("scrollHeight", e => !L.main ? 0 : e.id === "msg" ? Math.max(msgH(e) - 2, e.value.split("\n").length * 22 + 16) : e.id === "feedScroll" ? 5000 : 0);
  });
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await until(() => !!d.getElementById("msg"));
  const ta = () => d.getElementById("msg") as any;
  const type = (v: string) => { ta().value = v; ta().dispatchEvent(new w.Event("input", { bubbles: true })); };
  return { w, d, L, ta, type, h: () => parseFloat(ta().style.height) || 40, fs: d.getElementById("feedScroll") as any, close: async () => { await w.happyDOM.abort(); w.close(); } };
}
const lines = (n: number) => Array.from({ length: n }, (_, i) => "Zeile " + (i + 1)).join("\n");

test("Feld wächst beim Tippen mit dem Text und schrumpft wieder", async () => {
  const p = await open();
  p.type(lines(3)); expect(p.h()).toBe(3 * 22 + 18);
  expect(p.ta().style.overflowY).toBe("hidden");
  p.type(lines(9)); expect(p.h()).toBe(9 * 22 + 18);
  p.type(lines(2)); expect(p.h()).toBe(2 * 22 + 18);
  p.type(""); expect(p.h()).toBe(40);
  await p.close();
});

test("Obergrenze lässt am Handy und am Rechner Platz für den Verlauf, längerer Text scrollt im Feld", async () => {
  // Platz für Feld und Verlauf zusammen: 700 - 100 - 60 = 540
  const a = await open();
  // Langer Text am Handy: volle Breite, die Knopfzeile darunter braucht 48
  a.type(lines(80)); expect(a.h()).toBe(Math.round((540 - 48) * 0.55));
  expect(a.ta().style.overflowY).toBe("auto");
  expect(a.fs.clientHeight).toBeGreaterThan(200);
  await a.close();
  const b = await open({ desk: true, h: 900 });
  b.type(lines(80)); expect(b.h()).toBe(370);
  await b.close();
  const c = await open({ desk: true, h: 1600 });
  c.type(lines(80)); expect(c.h()).toBe(480);
  await c.close();
});

test("Optimierter Text macht das Feld sofort groß und steht am Anfang, Rückgängig macht es wieder klein", async () => {
  const p = await open();
  const long = lines(8);
  p.type("kurz");
  const f = (p.w as any).HerdrApp.API.post;
  (p.w as any).HerdrApp.API.post = (u: string, b: any) => u === "/api/optimize" ? Promise.resolve({ prompt: long }) : f(u, b);
  (p.d.querySelector("[data-optimize]") as any).dispatchEvent(new p.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await until(() => p.ta().value === long);
  await until(() => !!p.d.querySelector("[data-optimize-undo]"));
  expect(p.h()).toBe(8 * 22 + 18);
  expect(p.ta().scrollTop).toBe(0);
  (p.d.querySelector("[data-optimize-undo]") as any).click();
  expect(p.ta().value).toBe("kurz");
  expect(p.h()).toBe(40);
  await p.close();
});

test("Langer Text am Handy bekommt die volle Breite, kurzer und der Rechner nicht", async () => {
  const a = await open(), row = () => a.d.querySelector(".inrow")!.classList.contains("wide");
  a.type(lines(4)); expect(row()).toBe(false);
  a.type(lines(5)); expect(row()).toBe(true);
  a.type("kurz"); expect(row()).toBe(false);
  await a.close();
  const b = await open({ desk: true, h: 900 });
  b.type(lines(9)); expect(b.d.querySelector(".inrow")!.classList.contains("wide")).toBe(false);
  await b.close();
});

test("Nach dem Senden ist das Feld wieder einzeilig", async () => {
  const p = await open();
  p.type(lines(7)); expect(p.h()).toBe(7 * 22 + 18);
  (p.d.querySelector("[data-send]") as any).click();
  await until(() => p.ta().value === "");
  expect(p.h()).toBe(40);
  await p.close();
});

test("Verlauf: am Ende bleibt das Neueste sichtbar, hochgescrollt bleibt die Stelle", async () => {
  const p = await open();
  const end = () => { p.fs.scrollTop = 5000 - p.fs.clientHeight; p.fs.dispatchEvent(new p.w.Event("scroll")); };
  end(); p.type(lines(8));
  expect(p.fs.scrollTop).toBe(5000);
  // Bereich wird niedriger (Fenster, Tastatur): zählt nicht als Hochscrollen
  end(); p.L.main = 500; (p.w as any).HerdrApp.renderMain();
  expect(p.fs.scrollTop).toBe(5000);
  p.L.main = 700; p.fs.scrollTop = 1000; p.fs.dispatchEvent(new p.w.Event("scroll"));
  p.type(lines(12));
  expect(p.fs.scrollTop).toBe(1000);
  await p.close();
});

test("Ausgeblendeter Chat: Höhe bleibt stehen und stimmt, sobald neu gemessen wird", async () => {
  const p = await open();
  p.type(lines(6)); const h = p.h();
  p.L.main = 0; p.type(lines(10)); expect(p.h()).toBe(h);
  p.L.main = 700; (p.w as any).HerdrApp.autoGrow(p.ta()); expect(p.h()).toBe(10 * 22 + 18);
  await p.close();
});

test("Bildschirmtastatur: App endet über der Tastatur, Zoomen zählt nicht als Tastatur", async () => {
  const on: Record<string, any> = {};
  const vv = { height: 844, scale: 1, offsetTop: 0, addEventListener: (k: string, f: any) => { (on[k] = on[k] || []).push(f); }, removeEventListener() {} };
  const p = await open({ vv });
  const app = p.d.getElementById("app") as any, fire = () => on.resize.forEach((f: any) => f());
  p.ta().focus();
  vv.height = 422; vv.scale = 2; fire();
  expect(app.classList.contains("msgkbd")).toBe(false);
  vv.height = 500; vv.scale = 1; fire();
  expect(app.classList.contains("msgkbd")).toBe(true);
  expect(app.style.getPropertyValue("--msgkb")).toBe("344px");
  vv.height = 844; fire();
  expect(app.classList.contains("msgkbd")).toBe(false);
  await p.close();
});
