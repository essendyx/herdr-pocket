// Adressen der Ansichten (nav.js): Bereich in der URL, Zurück im Browser, unbekannte Adressen; dazu Uhrzeitfeld und Klappgruppen
import { test, expect } from "bun:test";
import { boot, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Einstellungen, Aktivität und PR-Wächter haben eigene Adressen und öffnen sich daraus wieder", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp, hash = () => w.location.hash;
  H.setTab("settings"); H.openSec("conn");
  expect(hash()).toBe("#settings/conn");
  H.setTab("prwatch"); expect(hash()).toBe("#prwatch");
  expect(H.openRoute("#activity/costs")).toBe(true);
  expect(H.state.tab).toBe("activity"); expect(H.state.actView).toBe("costs");
  H.openRoute("#settings/agents"); await tick();
  expect(H.state.tab).toBe("settings"); expect(d.querySelector(".ssec.on")!.getAttribute("data-sec")).toBe("agents");
  // Alte Bezeichnung und Unbekanntes
  H.openRoute("#settings/help"); expect(d.querySelector(".ssec.on")!.getAttribute("data-sec")).toBe("system");
  H.openRoute("#settings/gibtsnicht"); expect(d.querySelectorAll(".ssec.on").length).toBeLessThan(2);
  expect(H.openRoute("#new")).toBe(false);
  const id = H.S.agents[0].id;
  H.openRoute("#agent-" + id.replace(/:/g, "-")); expect(H.state.agent).toBe(id);
  await w.happyDOM.abort(); w.close();
});

test("Uhrzeitfeld: Stunde und Minute ergeben HH:MM, krumme Minuten bleiben wählbar", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp;
  const box = d.createElement("div"); d.body.appendChild(box); box.innerHTML = H.timeField("tProbe", "06:37", "Uhrzeit");
  const f = d.getElementById("tProbe") as any; let n = 0; f.addEventListener("change", () => n++);
  expect(f.value).toBe("06:37"); expect(box.querySelectorAll("[data-tm] option").length).toBe(13);
  const m = box.querySelector("[data-tm]") as any; m.value = "05"; m.dispatchEvent(new w.Event("change", { bubbles: true }));
  expect(f.value.slice(3)).toBe("05"); expect(n).toBe(1);
  await w.happyDOM.abort(); w.close();
});
