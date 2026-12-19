// Web-Oberfläche: Projekt-Übersicht unter Aktivität. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, fake, until, useWebServer } from "./helpers/web.ts";

useWebServer();

const wt = (o: any) => ({ dir: "/home/alex/src/idlegame-x", branch: "x", main: false, app: false, inRoot: true, missing: false, locked: false, dirty: 0, upstream: "origin/x", ahead: 0, behind: 0, pushed: true, merged: false, agents: [], orphan: true, why: null, ...o });

test("Projekt-Übersicht: Grunddaten, Agents antippbar, PRs mit CI und Fehler je Projekt, Neuer Agent hier, Aufräumen mit Bestätigung", async () => {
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
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('.tabbar [data-tab="activity"]') as any).click();
    await new Promise(r => setTimeout(r, 30));
    (d.querySelector('[data-actview="projects"]') as any).click();
    await until(() => d.querySelector(".ovproj"));
    const projs = [...d.querySelectorAll(".ovproj")];
    expect(projs.length).toBe(2);
    expect(projs[0].textContent).toContain("3 Dateien geändert");
    expect(projs[0].textContent).toContain("↑2");
    expect(projs[0].textContent).toContain("↓1");
    expect(projs[1].textContent).toContain("ohne Upstream");
    await until(() => d.querySelector(".ovpr"));
    expect(d.querySelector(".ovpr .cic.bad")).not.toBeNull();
    expect(d.querySelector(".ovpr a")!.getAttribute("href")).toBe("https://github.com/a/b/pull/12");
    expect(d.querySelectorAll(".ovproj")[1].textContent).toContain("HTTP 401 nicht angemeldet");
    // Worktrees: zwei verwaist mit Knopf, einer nicht gepusht ohne
    expect(d.querySelectorAll("[data-ov-clean]").length).toBe(2);
    expect(d.querySelector("[data-ov-clean-all]")!.textContent).toContain("(2)");
    expect(d.body.textContent).toContain("1 ungepusht");
    // Neuer Agent hier: Projekt vorgewählt
    (d.querySelectorAll("[data-ov-new]")[1] as any).click();
    await until(() => d.querySelector("#np"));
    expect((d.querySelector("#np") as any).value).toBe("smarthome");
    (d.querySelector("#sheetHost [data-close-btn]") as any).click();
    // Alle verwaisten: zweimal tippen (das erste macht nur scharf), Ergebnis mit Grund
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
    // Agent antippen öffnet ihn
    (d.querySelector('[data-ov-agent="w1:p2"]') as any).click();
    await until(() => d.querySelector(".feed"));
    await w.happyDOM.abort(); w.close();
  } finally { fake.OVERVIEW = undefined; fake.OV_PRS = undefined; }
});
