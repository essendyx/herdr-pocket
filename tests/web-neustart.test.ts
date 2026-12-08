// Web-Oberfläche: Agent startet neu (Modell, Effort) und fehlt dabei kurz in der Liste. Der Chat bleibt offen.
import { test, expect } from "bun:test";
import { boot, STATE, useWebServer } from "./helpers/web.ts";

useWebServer();

const ohne = (id: string) => ({ ...STATE, agents: STATE.agents.filter(a => a.id !== id) });

test("Neustart: offener Agent fehlt kurz, Ansicht bleibt; ohne Neustart schließt sie", async () => {
  const w = await boot();
  const d = w.document, H = (w as any).HerdrApp;
  (d.querySelector('.cardhit[data-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(H.state.agent).toBe("w1:p1");
  expect(d.getElementById("app")!.dataset.mview).toBe("main");
  // Im Neustart: weg und wieder da, der Chat bleibt die ganze Zeit offen
  H.halte("w1:p1");
  H.onState(ohne("w1:p1"));
  expect(H.state.agent).toBe("w1:p1");
  expect(d.getElementById("app")!.dataset.mview).toBe("main");
  H.onState({ ...STATE });
  expect(H.state.agent).toBe("w1:p1");
  expect(H.haelt("w1:p1")).toBe(false);
  // Ohne Neustart verschwunden: zurück zur Liste
  H.onState(ohne("w1:p1"));
  expect(H.state.agent).toBe(null);
  expect(d.getElementById("app")!.dataset.mview).toBe("list");
  await w.happyDOM.abort(); w.close();
});
