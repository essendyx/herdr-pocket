// Web-Oberfläche: Projektliste links und Seite eines Projekts im Hauptbereich (web/app/projekte.js), am Rechner und am Handy,
// mit Adresse und Zurück. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, fake, FakeWS, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const desk = (w: any) => { w.matchMedia = (q: string) => ({ matches: /min-width: (960|1320)px/.test(q), media: q, addEventListener() {}, removeEventListener() {} }); };
const SH = "/home/alex/src/smarthome", ID = "/home/alex/src/ideen";
const kit = (w: any) => {
  const d = w.document as any, H = w.HerdrApp;
  return { d, H, go: async (sel: string) => { d.querySelector(sel).click(); await tick(20); }, page: () => d.querySelector("#p-main .projpage")?.dataset.dir ?? null, chat: () => !!d.querySelector("#p-main .composer") };
};
const root = async (fn: () => Promise<void>) => { const st = STATE as any, was = st.projectsRoot; st.projectsRoot = "/home/alex/src"; try { await fn(); } finally { st.projectsRoot = was; } };

test("Rechner: Klick öffnet die Projektseite neben der Liste, ein Agent darin den Chat, Agents zeigt wieder den vorigen Chat", async () => {
  const w = await boot(desk), { d, H, go, page, chat } = kit(w);
  await go('#listBody [data-agent="w1:p2"]');
  await go('#rail [data-tab="projects"]');
  // Die Liste allein ändert den Hauptbereich nicht
  expect([page(), chat()]).toEqual([null, true]);
  await go('[data-project="' + SH + '"]');
  expect([page(), chat(), H.state.list]).toEqual([SH, false, "projects"]);
  expect(d.querySelectorAll("#listBody [data-project]").length).toBeGreaterThan(1);
  expect([...d.querySelectorAll('.space[aria-current="true"]')].map((b: any) => b.dataset.project)).toEqual([SH]);
  // Zustände vom Server kommen auf der Seite an, ohne sie zu verlassen
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => ({ ...a, title: "Neuer Titel" })) } }); await tick(40);
  expect(page()).toBe(SH);
  expect(d.querySelector("#p-main .projpage").textContent).toContain("Neuer Titel");
  // Anderer Bereich und zurück: Seite steht noch da; Agents zeigt den Chat von vorher
  await go('#rail [data-tab="settings"]'); expect(page()).toBeNull();
  await go('#rail [data-tab="projects"]'); expect(page()).toBe(SH);
  await go('#rail [data-tab="agents"]');
  expect([page(), chat(), H.state.agent]).toEqual([null, true, "w1:p2"]);
  // Agent auf der Seite öffnet seinen Chat, die Projektliste bleibt links
  await go('#rail [data-tab="projects"]'); await go('#p-main [data-agent="w1:p1"]');
  expect([page(), H.state.agent, H.state.list]).toEqual([null, "w1:p1", "projects"]);
  // Nochmal auf Projekte: Seite zu, Chat steht da
  await go('[data-project="' + ID + '"]'); await go('#rail [data-tab="projects"]');
  expect([page(), chat(), H.state.agent]).toEqual([null, true, "w1:p1"]);
  await w.happyDOM.abort(); w.close();
});

test("Handy: Projekt ist die zweite Ebene, Zurück führt vom Agent zur Seite und von dort zur Liste", async () => {
  const w = await boot(), { d, H, go, page } = kit(w);
  const view = () => d.querySelector(".app").dataset.mview;
  await go('.tabbar [data-tab="projects"]'); expect(view()).toBe("list");
  await go('[data-project="' + SH + '"]'); expect([view(), page()]).toEqual(["main", SH]);
  await go('#p-main [data-agent="w1:p1"]'); expect([view(), page()]).toEqual(["main", null]);
  await go("[data-back]"); expect([view(), page()]).toEqual(["main", SH]);
  await go("[data-projects-back]"); expect([view(), H.state.project]).toEqual(["list", null]);
  // Unten auf Projekte getippt: immer zur Liste, auch von einem anderen Bereich aus
  await go('[data-project="' + SH + '"]'); await go('.tabbar [data-tab="agents"]'); await go('.tabbar [data-tab="projects"]');
  expect([view(), H.state.project]).toEqual(["list", null]);
  // Endet der offene Agent, bleibt die Seite seines Projekts
  await go('[data-project="' + SH + '"]'); await go('#p-main [data-agent="w1:p1"]');
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.filter(a => a.id !== "w1:p1") } }); await tick(40);
  expect([view(), page()]).toEqual(["main", SH]);
  await w.happyDOM.abort(); w.close();
});

test("Adresse: #projects/<Name> öffnet die Seite, #projects die Liste", () => root(async () => {
  const w = await boot(desk), { H, go, page } = kit(w);
  await go('#rail [data-tab="projects"]'); await go('[data-project="' + SH + '"]');
  expect(w.location.hash).toBe("#projects/smarthome");
  H.openRoute("#projects"); await tick(20); expect([page(), H.state.tab]).toEqual([null, "projects"]);
  H.openRoute("#projects/ideen"); await tick(20); expect(page()).toBe(ID);
  H.openRoute("#agent-w1-p2"); await tick(20); expect([page(), H.state.agent]).toEqual([null, "w1:p2"]);
  H.openRoute("#projects/smarthome"); await tick(20); expect(page()).toBe(SH);
  H.openRoute(""); await tick(20); expect([page(), H.state.tab]).toEqual([null, "agents"]);
  await w.happyDOM.abort(); w.close();
}));

test("Liste: Gruppen Favoriten, Aktiv und Ohne Fenster, die Suche zeigt auch zugeklappte Treffer", () => root(async () => {
  const st = STATE as any, was = st.favorites; st.favorites = ["/home/alex/src/zeitplan"];
  try {
    const w = await boot(desk), { d, H, go } = kit(w);
    await go('#rail [data-tab="projects"]');
    H.setProjects({ root: "/home/alex/src", shown: "~/src", projects: ["idlegame", "smarthome", "wetter"], archived: ["steuer"], worktrees: [], repos: [] }); H.renderList();
    const heads = () => [...d.querySelectorAll("#listBody .sec-t")].map((x: any) => x.textContent);
    expect(heads()).toEqual(["Favoriten1", "Aktiv3", "Ohne Fenster1", "Archiv1"]);
    expect(d.querySelector('[data-project$="/wetter"]')).toBeNull();
    const q = d.querySelector("#q"); q.value = "wett"; q.dispatchEvent(new w.Event("input", { bubbles: true })); await tick(40);
    await until(() => d.querySelector('[data-project$="/wetter"]'));
    expect(heads()).toEqual(["Ohne Fenster1"]);
    await w.happyDOM.abort(); w.close();
  } finally { st.favorites = was; }
}));

test("Branches: Agent im innersten Ordner, PRs nach Branch oder Upstream, Fork und PR ohne Ordner in eigener Zeile", () => root(async () => {
  const st = STATE as any, was = st.agents, R = "/home/alex/src/smarthome";
  const wt = (o: any) => ({ main: false, app: false, inRoot: true, missing: false, locked: false, dirty: 0, upstream: null, ahead: 0, behind: 0, pushed: true, merged: false, agents: [], orphan: false, why: null, ...o });
  const pr = (number: number, branch: string, o: any = {}) => ({ number, title: "PR " + number, url: "https://github.com/a/b/pull/" + number, draft: false, branch, ci: "ok", ...o });
  st.agents = [...was, { ...was[0], id: "w1:p8", title: "Im Worktree", cwd: R + "/.claude/worktrees/x/web", proj: R, status: "working", dialog: null }];
  fake.OVERVIEW = { root: "/home/alex/src", projects: [{ name: "smarthome", dir: R, branch: "main", dirty: 0, upstream: "origin/main", ahead: 0, behind: 2, last: null, base: "origin/main", agents: [], worktrees: [
    wt({ main: true, dir: R, branch: "main", upstream: "origin/main", behind: 2 }), wt({ dir: R + "-lokal", branch: "lokal", upstream: "origin/anders" }), wt({ dir: R + "/.claude/worktrees/x", branch: "x" })] }] };
  fake.OV_PRS = { gh: true, projects: { smarthome: { prs: [pr(1, "x", { ci: "run" }), pr(2, "anders"), pr(3, "main", { fork: true }), pr(4, "weg", { draft: true }), pr(5, "weg")] } } };
  try {
    const w = await boot(desk), { d, H, go } = kit(w);
    await go('#rail [data-tab="projects"]'); await go('[data-project="' + SH + '"]');
    await until(() => d.querySelector(".ovpr"));
    const rows = [...d.querySelectorAll(".wtr:not(.wthead)")].map((r: any) => [r.querySelector(".ovbr").textContent, r.querySelector(".ovdir").textContent, [...r.querySelectorAll("[data-agent]")].map((b: any) => b.dataset.agent).join(), [...r.querySelectorAll(".ovpr b")].map((b: any) => b.textContent).join()]);
    expect(rows).toEqual([
      ["main", "Hauptordner", "w1:p1", ""],
      ["x", "x", "w1:p8", "#1"],
      ["lokal", "smarthome-lokal", "", "#2"],
      ["main", "aus einem Fork", "", "#3"],
      ["weg", "ohne lokalen Ordner", "", "#4,#5"],
    ]);
    expect(d.querySelector(".wtr:not(.wthead) .ovtags").textContent).toContain("↓2");
    // Agent in der Zeile öffnet seinen Chat
    await go('.brag [data-agent="w1:p8"]'); expect(H.state.agent).toBe("w1:p8");
    await w.happyDOM.abort(); w.close();
  } finally { st.agents = was; fake.OVERVIEW = undefined; fake.OV_PRS = undefined; }
}));
