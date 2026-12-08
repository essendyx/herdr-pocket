// Web-Oberfläche: Wischen nach rechts in den Einstellungen am Handy schließt nur den offenen Bereich
import { test, expect } from "bun:test";
import { boot, useWebServer } from "./helpers/web.ts";

useWebServer();

function wisch(w: any, el: any, dx: number) {
  const t = (x: number) => ({ clientX: x, clientY: 300, identifier: 1, target: el });
  const ev = (typ: string, x: number) => {
    const e = new w.Event(typ, { bubbles: true, cancelable: true });
    Object.defineProperty(e, "touches", { value: typ === "touchend" ? [] : [t(x)] });
    el.dispatchEvent(e);
  };
  ev("touchstart", 20); ev("touchmove", 20 + dx / 2); ev("touchmove", 20 + dx); ev("touchend", 20 + dx);
}

test("Wischen in einem Einstellungsbereich: zurück zur Übersicht, Einstellungen bleiben offen", async () => {
  const w = await boot();
  const d = w.document, H = (w as any).HerdrApp;
  (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector('.snav[data-sset]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(d.querySelector(".setwrap")!.classList.contains("insec")).toBe(true);
  wisch(w, d.querySelector(".setwrap .ssec.on") || d.querySelector(".setwrap"), 300);
  await new Promise(r => setTimeout(r, 260));
  expect(H.state.tab).toBe("settings");
  expect(d.querySelector(".setwrap")).not.toBe(null);
  expect(d.querySelector(".setwrap")!.classList.contains("insec")).toBe(false);
  await w.happyDOM.abort(); w.close();
});
