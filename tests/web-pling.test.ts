// Web-Oberfläche: Ton, wenn ein Agent fertig ist (je Gerät, standardmäßig an), und weiterer Agent im selben Projekt
import { test, expect } from "bun:test";
import { eventually, boot, fake, FakeWS, openSettings, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Attrappe für WebAudio: zählt gespielte Töne
function withAudio(box: { tones: number[] }) {
  return (w: any) => {
    w.AudioContext = class {
      state = "running"; currentTime = 0; destination = {};
      resume() { return Promise.resolve(); }
      createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
      createOscillator() {
        const o: any = { type: "", frequency: { value: 0, setValueAtTime(v: number) { o.frequency.value = v; } }, connect() {}, stop() {} };
        o.start = () => box.tones.push(o.frequency.value);
        return o;
      }
    };
  };
}
// Nachtruhe aus, sonst hängt das Ergebnis von der Uhrzeit des Testlaufs ab (eigener Test unten)
const noQuiet = (w: any) => { w.HerdrApp.settings = { ...w.HerdrApp.settings, quiet: false }; };
const done = (pane: string, project = "idlegame") => ({ type: "activity", entry: { t: Date.now(), s: "done", pane, project, w: "fertig", d: "" } });

test("Pling: ein Agent wird fertig, ein Ton; gleich danach ein zweiter, kein weiterer Ton", async () => {
  const box = { tones: [] as number[] };
  const w = await boot(withAudio(box));
  noQuiet(w);
  FakeWS.last!.push(done("w1:p2"));
  await sleep(20);
  await eventually(() => expect(box.tones.length).toBeGreaterThan(0));
  const n = box.tones.length;
  FakeWS.last!.push(done("w1:p1", "smarthome"));
  await sleep(20);
  await eventually(() => expect(box.tones.length).toBe(n));
  // Wartet ein Agent, ist er nicht fertig: kein Ton
  await sleep(1600);
  FakeWS.last!.push({ type: "activity", entry: { ...done("w1:p1").entry, s: "blocked" } });
  await sleep(20);
  await eventually(() => expect(box.tones.length).toBe(n));
  await w.happyDOM.abort(); w.close();
});

test("Pling: kein Ton bei stummgeschaltetem Agent und wenn er auf diesem Gerät aus ist", async () => {
  const box = { tones: [] as number[] };
  const w = await boot(withAudio(box));
  noQuiet(w);
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, muted: true } : a) } });
  await sleep(20);
  FakeWS.last!.push(done("w1:p2"));
  await sleep(20);
  await eventually(() => expect(box.tones).toEqual([]));
  w.localStorage.setItem("herdr-pling", "0");
  FakeWS.last!.push(done("w1:p1", "smarthome"));
  await sleep(20);
  await eventually(() => expect(box.tones).toEqual([]));
  await w.happyDOM.abort(); w.close();
});

test("Pling: in der Nachtruhe (22 bis 7 Uhr) still, sonst laut; ohne Nachtruhe immer", async () => {
  const w = await boot(withAudio({ tones: [] }));
  const P = (w as any).HerdrPling;
  const at = (h: number) => new Date(2026, 11, 13, h, 30);
  expect(P.allowed({ muted: false }, { quiet: true }, at(23))).toBe(false);
  expect(P.allowed({ muted: false }, { quiet: true }, at(6))).toBe(false);
  expect(P.allowed({ muted: false }, { quiet: true }, at(7))).toBe(true);
  expect(P.allowed({ muted: false }, { quiet: false }, at(23))).toBe(true);
  expect(P.allowed({ muted: true }, { quiet: false }, at(12))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Pling: eigene Ruhezeit wie beim Push, stummes Projekt bleibt still", async () => {
  const w = await boot(withAudio({ tones: [] }));
  const P = (w as any).HerdrPling;
  const at = (h: number) => new Date(2026, 11, 13, h, 30);
  expect(P.allowed({}, { quiet: true, quietFrom: 12, quietTo: 14 }, at(13))).toBe(false);
  expect(P.allowed({}, { quiet: true, quietFrom: 12, quietTo: 14 }, at(23))).toBe(true);
  expect(P.allowed({}, { quiet: true, quietFrom: 20, quietTo: 6 }, at(21))).toBe(false);
  expect(P.allowed({ projectMuted: true }, { quiet: false }, at(12))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Ton bei „fertig“ ist an, abschaltbar je Gerät, Probehören spielt ihn", async () => {
  const box = { tones: [] as number[] };
  const w = await openSettings();
  withAudio(box)(w);
  const d = w.document;
  (d.querySelector('[data-sset="notify"]') as any).click();
  await sleep(20);
  const sw = () => d.querySelector("[data-pling-sw]") as any;
  expect(sw().closest(".ssec").getAttribute("data-sec")).toBe("notify");
  expect(sw().getAttribute("aria-checked")).toBe("true");
  (d.querySelector("[data-pling-test]") as any).click();
  await sleep(20);
  await eventually(() => expect(box.tones.length).toBeGreaterThan(0));
  sw().click();
  await sleep(20);
  await eventually(() => {
    expect(sw().getAttribute("aria-checked")).toBe("false");
    expect(w.localStorage.getItem("herdr-pling")).toBe("0");
  });
  sw().click();
  await sleep(20);
  await eventually(() => expect(w.localStorage.getItem("herdr-pling")).toBe("1"));
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü: Weiterer Agent im Projekt öffnet „Neuer Agent“ mit diesem Projekt", async () => {
  const w = await boot(); const d = w.document;
  const card = d.querySelector('.card[data-card="w1:p1"]') as any;
  card.dispatchEvent(new (w as any).MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
  const item = [...d.querySelectorAll("#ctxHost [data-cm]")].find((b: any) => b.textContent === "Weiterer Agent im Projekt") as any;
  expect(item).toBeTruthy();
  item.click();
  await until(() => d.querySelector('#sheetHost [aria-label="Neuer Agent"]'));
  await until(() => (d.getElementById("np") as any)?.value === "smarthome");
  expect((d.getElementById("np") as any).value).toBe("smarthome");
  await w.happyDOM.abort(); w.close();
});
