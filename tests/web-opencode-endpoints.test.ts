// Web-Oberfläche: Einstellungen, eigene API-Endpunkte für opencode. Server-Attrappe in helpers/web.ts
import { test, expect, afterEach } from "bun:test";
import { openSettings, calls, fake, STATE, useWebServer } from "./helpers/web.ts";

useWebServer();
const st = STATE as any, was = st.features;
afterEach(() => { fake.OCEP = null; st.features = was; });
const tick = (ms = 80) => new Promise(r => setTimeout(r, ms));
const feats = (kinds: string[]) => ({ kinds, localModel: "", telegram: false, mail: false, search: false, gh: false });
const BASE = "/api/opencode-endpoints";

test("Endpunkte: Liste, anlegen, ändern ohne Schlüssel, Schlüssel entfernen, löschen mit zweitem Tipp", async () => {
  st.features = feats(["claude", "opencode"]);
  fake.OCEP = { endpoints: [{ id: "custom-a", name: "A <b>", baseUrl: "https://a.example.com/v1", models: [{ id: "x", name: "X groß" }, { id: "y" }], hasKey: true, state: "gesperrt" }] };
  const w = await openSettings(); await tick();
  const d = w.document, g = () => d.getElementById("ocepGroup")!, click = (s: string) => (g().querySelector(s) as any).click(), set = (id: string, v: string) => { (d.getElementById(id) as any).value = v; };
  expect(g().querySelector(".mcpl-name")!.textContent).toBe("A <b>");
  expect(g().textContent).toContain("2 Modelle");
  expect(g().querySelector(".mcpl-prob")!.textContent).toContain("enabled_providers");
  click("[data-ocep-new]");
  set("ocepName", "Neu"); set("ocepUrl", "https://n.example.com/v1"); set("ocepKey", "sk-1"); set("ocepModels", "org/m = Modell M\n\n z ");
  expect((d.getElementById("ocepKey") as any).type).toBe("password");
  calls.length = 0;
  click("[data-ocep-save]"); await tick();
  expect(calls.find(c => c.m === "POST" && c.p === BASE)!.body).toEqual({ name: "Neu", baseUrl: "https://n.example.com/v1", key: "sk-1", models: [{ id: "org/m", name: "Modell M" }, { id: "z" }] });
  expect(calls.some(c => c.p === "/api/models")).toBe(true);
  expect(d.getElementById("ocepKey")).toBeNull();
  click('[data-ocep-edit="custom-a"]');
  expect((d.getElementById("ocepKey") as any).value).toBe("");
  expect((d.getElementById("ocepModels") as any).value).toBe("x = X groß\ny");
  calls.length = 0;
  click("[data-ocep-save]"); await tick();
  expect(calls.find(c => c.m === "PUT")).toMatchObject({ p: BASE + "/custom-a", body: { name: "A <b>", models: [{ id: "x", name: "X groß" }, { id: "y" }] } });
  expect("key" in calls.find(c => c.m === "PUT")!.body).toBe(false);
  click('[data-ocep-edit="custom-a"]'); calls.length = 0;
  click("[data-ocep-keydel]"); await tick();
  expect(calls.find(c => c.m === "PUT")!.body.key).toBeNull();
  calls.length = 0;
  click("[data-ocep-del]");
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  click("[data-ocep-del]"); await tick();
  expect(calls.find(c => c.m === "DELETE")!.p).toBe(BASE + "/custom-a");
  await w.happyDOM.abort(); w.close();
});

test("Ohne opencode gibt es den Abschnitt nicht", async () => {
  st.features = feats(["claude"]);
  const w = await openSettings(); await tick();
  expect(w.document.getElementById("ocepGroup")).toBeNull();
  await w.happyDOM.abort(); w.close();
});
