// Web-Oberfläche: Lieblingsprojekte (Neuer Agent, Projektliste) und Prompts fürs Optimieren in den Einstellungen.
// Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, change, fake, openProject, openSettings, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

const withFavs = async (favs: string[], fn: () => Promise<void>) => {
  const st = STATE as any, was = { f: st.favorites, r: st.projectsRoot };
  st.favorites = favs; st.projectsRoot = "/home/alex/src";
  try { await fn(); } finally { st.favorites = was.f; st.projectsRoot = was.r; }
};

test("Neuer Agent: Favoriten oben als eigene Gruppe und vorgewählt, Stern schaltet und sortiert neu", async () => {
  await withFavs(["/home/alex/src/smarthome"], async () => {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    const np = d.getElementById("np") as any;
    const groups = [...np.querySelectorAll("optgroup")].map((g: any) => [g.label, [...g.querySelectorAll("option")].map((o: any) => o.value)]);
    expect(groups).toEqual([["Favoriten", ["smarthome"]], ["Weitere Projekte", ["idlegame"]]]);
    expect(np.value).toBe("smarthome");
    const star = d.querySelector("[data-fav-np]") as any;
    expect(star.getAttribute("aria-pressed")).toBe("true");
    // Anderes Projekt: Stern aus, antippen merkt es, Auswahl bleibt auf dem Projekt
    change(w, np, "idlegame");
    expect(star.getAttribute("aria-pressed")).toBe("false");
    calls.length = 0;
    star.click();
    await tick(60);
    await eventually(() => {
      expect(calls.find(c => c.p === "/api/projects/favorite")).toEqual({ m: "PUT", p: "/api/projects/favorite", body: { project: "idlegame", on: true } });
      expect(star.getAttribute("aria-pressed")).toBe("true");
      expect(np.value).toBe("idlegame");
      expect([...np.querySelectorAll("optgroup")].map((g: any) => g.label)).toEqual(["Favoriten"]);
    });
    // Neues Projekt: kein Stern
    change(w, np, "__new__");
    expect(star.hidden).toBe(true);
    await w.happyDOM.abort(); w.close();
  });
});

test("Agent-Ansicht: Agents eines Lieblingsprojekts tragen den Stern vor dem Projektnamen", async () => {
  await withFavs(["/home/alex/src/smarthome"], async () => {
    const w = await boot(); const d = w.document;
    const proj = (id: string) => d.querySelector('.card[data-card="' + id + '"] .proj') as any;
    expect(proj("w1:p1").querySelector(".favmark")).toBeTruthy();
    expect(proj("w1:p1").textContent).toBe("smarthome");
    expect(proj("w1:p2").querySelector(".favmark")).toBeNull();
    await w.happyDOM.abort(); w.close();
  });
});

test("Neuer Agent ohne Favoriten: Liste wie bisher, ohne Gruppen", async () => {
  await withFavs([], async () => {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    await eventually(() => {
      expect(d.querySelectorAll("#np optgroup").length).toBe(0);
      expect([...d.querySelectorAll("#np option")].map((o: any) => o.value)).toEqual(["idlegame", "smarthome", "__new__"]);
    });
    await w.happyDOM.abort(); w.close();
  });
});

test("Projektliste: Favoriten oben mit Stern, auch ohne offenes Fenster; Stern in der Projektansicht schaltet", async () => {
  await withFavs(["/home/alex/src/zeitplan"], async () => {
    const w = await boot(); const d = w.document;
    (d.querySelector('#listSeg [data-tab="projects"]') as any).click();
    await tick(40);
    const cards = [...d.querySelectorAll("[data-project]")].map((b: any) => b.dataset.project);
    expect(cards[0]).toBe("/home/alex/src/zeitplan");
    expect(d.querySelector('[data-project="/home/alex/src/zeitplan"] .favmark')).not.toBeNull();
    expect(d.querySelector('[data-project="/home/alex/src/smarthome"] .favmark')).toBeNull();
    (d.querySelector('[data-project="/home/alex/src/smarthome"]') as any).click();
    await tick(40);
    const star = await until(() => d.querySelector('[data-fav="/home/alex/src/smarthome"]') as any);
    expect(star.getAttribute("aria-pressed")).toBe("false");
    calls.length = 0;
    star.click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/projects/favorite")!.body).toEqual({ project: "smarthome", on: true }));
    expect(d.querySelector('[data-fav="/home/alex/src/smarthome"]')!.getAttribute("aria-pressed")).toBe("true");
    await w.happyDOM.abort(); w.close();
  });
});

test("Projekt außerhalb des Projektordners: kein Stern", async () => {
  const st = STATE as any, was = st.projectsRoot;
  st.projectsRoot = "/anderswo";
  try {
    const w = await boot();
    await openProject(w, "/home/alex/src/smarthome");
    expect(w.document.querySelector("[data-fav]")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { st.projectsRoot = was; }
});

test("Einstellungen: Prompts als kompakte Zeilen, Bearbeiten im Dialog mit Variablen, speichern und auf Standard zurück", async () => {
  fake.OPT = null;
  const w = await openSettings(); const d = w.document;
  const edit = await until(() => d.querySelector('[data-pedit="agent"]') as any);
  // Kein großes Textfeld mehr in der Liste, nur Zeilen mit Stand
  expect(d.querySelector("#optGroup textarea, #statusGroup textarea")).toBeNull();
  expect(d.querySelectorAll("#optGroup [data-pedit]").length).toBe(2);
  expect(edit.closest(".row")!.textContent).toContain("Standard");
  edit.click();
  const ta = await until(() => d.getElementById("peText") as any);
  expect(ta.value).toBe("Standard Agent");
  // Ohne Variablen: Hinweis sichtbar; Variable an der Cursorposition einfügen blendet ihn aus
  const hint = d.querySelector("[data-pehint]") as any;
  expect(hint.hidden).toBe(false);
  ta.setSelectionRange(8, 8);
  (d.querySelector('[data-pvar="verlauf"]') as any).click();
  expect(ta.value).toBe("Standard{{verlauf}} Agent");
  expect(hint.hidden).toBe(true);
  expect(d.querySelector("[data-pe-reset]")).toBeNull();
  calls.length = 0;
  (d.querySelector("[data-pe-save]") as any).click();
  await tick(80);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/settings/optimize-prompts" && c.m === "PUT")!.body).toEqual({ agent: "Standard{{verlauf}} Agent" });
    expect(d.getElementById("peText")).toBeNull();
    expect(d.querySelector('[data-pedit="agent"]')!.closest(".row")!.textContent).toContain("Angepasst");
    expect(d.querySelector('[data-pedit="job"]')!.closest(".row")!.textContent).toContain("Standard");
  });
  // Wieder öffnen: Standard wiederherstellen
  (d.querySelector('[data-pedit="agent"]') as any).click();
  const reset = await until(() => d.querySelector("[data-pe-reset]") as any);
  calls.length = 0;
  reset.click();
  await tick(80);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/settings/optimize-prompts" && c.m === "PUT")!.body).toEqual({ agent: "" });
    expect(d.querySelector('[data-pedit="agent"]')!.closest(".row")!.textContent).toContain("Standard");
  });
  await w.happyDOM.abort(); w.close();
  fake.OPT = null;
});
