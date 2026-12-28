// Web-Oberfläche: Git-Stand und Worktrees in der Projektliste. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, fake, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();

const wt = (o: any) => ({ dir: "/home/alex/src/idlegame-x", branch: "x", main: false, app: false, inRoot: true, missing: false, locked: false, dirty: 0, upstream: "origin/x", ahead: 0, behind: 0, pushed: true, merged: false, agents: [], orphan: true, why: null, ...o });

test("Projekte: Git-Stand, PRs mit CI und Worktrees im Projekt, Aufräumen mit zweitem Tipp, alte Adresse", async () => {
  fake.OVERVIEW = { root: "/home/alex/src", projects: [
    { name: "idlegame", dir: "/home/alex/src/idlegame", branch: "main", dirty: 3, upstream: "origin/main", ahead: 2, behind: 1, last: Date.now() - 5 * 60_000, base: "origin/main", agents: ["w1:p2"], worktrees: [
      wt({ main: true, dir: "/home/alex/src/idlegame", branch: "main", orphan: false, agents: ["w1:p2"] }),
      wt({ dir: "/home/alex/src/idlegame-fertig", branch: "fertig", merged: true }),
      wt({ dir: "/home/alex/src/idlegame-wip", branch: "wip", pushed: false, ahead: 1, orphan: false, why: "Nicht gepusht" }),
      wt({ dir: "/home/alex/src/idlegame-nein", branch: "nein" }),
    ] },
    { name: "smarthome", dir: "/home/alex/src/smarthome", branch: "dev", dirty: 0, upstream: null, ahead: 0, behind: 0, last: null, base: null, agents: [], worktrees: [wt({ main: true, orphan: false })] },
  ] };
  fake.OV_PRS = { gh: true, projects: { idlegame: { prs: [{ number: 12, title: "Neue Stufe", url: "https://github.com/a/b/pull/12", draft: false, branch: "wip", ci: "fail" }] }, smarthome: { error: "HTTP 401 nicht angemeldet" } } };
  (STATE as any).projectsRoot = "/home/alex/src";
  try {
    const w = await boot();
    const d = w.document;
    // Frühere Adresse der Übersicht unter Aktivität führt zur Projektliste
    (w as any).location.hash = "#activity/projects"; (w as any).HerdrApp.restoreView();
    await until(() => d.querySelector("#projOpts.note"));
    expect(w.location.hash).toBe("#projects");
    expect((d.querySelector("#projOpts") as any).title).toContain("2 verwaiste Worktrees");
    // Zeile: Kurzstand statt Pfad
    const row = d.querySelector('[data-project="/home/alex/src/idlegame"]') as any;
    await until(() => row.querySelector(".st").textContent.includes("1 PR"));
    expect(row.querySelector(".st").textContent).toBe("3 geändert · ↑2 ↓1 · 1 PR");
    expect(row.title).toContain("~/src/idlegame");
    expect(d.querySelector('[data-project="/home/alex/src/smarthome"] .st')!.textContent).toBe("ohne Upstream");
    // Projekt öffnen: Git-Stand, PRs und Worktrees an einer Stelle
    (d.querySelector('[data-project="/home/alex/src/idlegame"]') as any).click();
    await until(() => d.querySelector(".ovpr"));
    const head = d.querySelector("#p-main .projhead")!.textContent;
    for (const s of ["main", "3 Dateien geändert", "↑2", "↓1"]) expect(head).toContain(s);
    // Je Branch eine Zeile: Hauptordner mit seinem Agent, der PR mit CI steht bei seinem Branch, Verwaistes unten
    const rows = () => [...d.querySelectorAll(".wtr:not(.wthead)")] as any[];
    expect(rows().map(r => r.querySelector(".ovbr").textContent)).toEqual(["main", "wip", "fertig", "nein"]);
    expect(rows()[0].querySelector('[data-agent="w1:p2"]')).not.toBeNull();
    expect(rows()[0].querySelector("[data-wt-menu]")).toBeNull();
    expect(rows()[1].querySelector(".ovpr .cic.bad")).not.toBeNull();
    expect(d.querySelectorAll(".ovpr").length).toBe(1);
    expect(d.querySelector(".ovpr a")!.getAttribute("href")).toBe("https://github.com/a/b/pull/12");
    // Worktrees: zwei verwaist mit Knopf, einer nicht gepusht ohne
    expect(d.querySelectorAll("[data-ov-clean]").length).toBe(2);
    expect(d.getElementById("p-main")!.textContent).toContain("1 ungepusht");
    // Alle verwaisten des Projekts: zweimal tippen (das erste macht nur scharf), Ergebnis mit Grund
    calls.length = 0;
    (d.querySelector("[data-ov-clean-all]") as any).click();
    expect(d.querySelector("#sheetHost h2")).toBeNull();
    expect(d.getElementById("toast")!.textContent).toContain("Nochmal tippen: 2 verwaiste Worktrees aufräumen");
    expect(calls.some(c => c.p === "/api/overview/cleanup")).toBe(false);
    (d.querySelector("[data-ov-clean-all]") as any).click();
    await until(() => calls.some(c => c.p === "/api/overview/cleanup"));
    const c = calls.find(c => c.p === "/api/overview/cleanup")!;
    expect(c.body.items).toEqual([{ project: "idlegame", dir: "/home/alex/src/idlegame-fertig" }, { project: "idlegame", dir: "/home/alex/src/idlegame-nein" }]);
    await until(() => d.getElementById("toast")!.textContent!.includes("1 aufgeräumt"));
    expect(d.getElementById("toast")!.textContent).toContain("idlegame-nein (1 Datei geändert)");
    // Alle Projekte zusammen: im Menü neben der Suche, mit Rückfrage
    (d.querySelector("[data-projects-back]") as any).click();
    calls.length = 0;
    (d.querySelector("#projOpts") as any).click();
    ([...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "2 verwaiste Worktrees aufräumen") as any).click();
    expect(calls.some(c => c.p === "/api/overview/cleanup")).toBe(false);
    ([...d.querySelectorAll("#sheetHost [data-act]")].find((b: any) => b.textContent === "Aufräumen") as any).click();
    await until(() => calls.some(c => c.p === "/api/overview/cleanup"));
    expect(calls.find(c => c.p === "/api/overview/cleanup")!.body.items.length).toBe(2);
    await w.happyDOM.abort(); w.close();
  } finally { delete (STATE as any).projectsRoot; fake.OVERVIEW = undefined; fake.OV_PRS = undefined; }
});
