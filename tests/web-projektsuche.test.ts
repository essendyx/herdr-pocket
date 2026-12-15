// Web-Oberfläche: Suchfeld über der Projektwahl (Neuer Agent, Projekt zuordnen). Server-Attrappe in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, change, fake, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

const PROJ = {
  root: "/home/alex/src", shown: "~/src",
  projects: ["__TEMP__", "idlegame", "smarthome"], archived: ["steuer"],
  worktrees: [{ name: "idlegame-live", main: "idlegame", branch: "live" }, { name: "BB-wt", main: "idlegame" }, { name: "steuer-wt", main: "steuer", archived: true }],
  repos: ["idlegame", "smarthome", "idlegame-live"],
};
const type = (w: any, el: any, v: string) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };

test("Neuer Agent: Suchfeld filtert die Projektwahl, findet Worktrees und Archiv, ohne Treffer neues Projekt", async () => {
  const st = STATE as any, was = st.projectsRoot;
  fake.PROJ = PROJ; st.projectsRoot = "/home/alex/src";
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    const q = await until(() => d.getElementById("npQ") as any);
    const np = d.getElementById("np") as any;
    const vals = () => [...np.querySelectorAll("option")].map((o: any) => o.value);
    // Worktree per Branch: Hauptprojekt bleibt als Eltern stehen, gewählt wird der Treffer selbst
    type(w, q, "LIVE");
    expect(vals()).toEqual(["idlegame", "idlegame-live", "__new__"]);
    expect(np.value).toBe("idlegame-live");
    // Archiv wird beim Suchen mit durchsucht, auch ohne "Archiv anzeigen"
    type(w, q, "steu");
    expect(vals()).toEqual(["steuer", "steuer-wt", "__new__"]);
    expect([...np.querySelectorAll("optgroup")].map((g: any) => g.label)).toEqual(["Archiv"]);
    // Kein Treffer: "+ Neues Projekt" mit dem Suchtext als Namen
    type(w, q, "mein tool");
    expect(vals()).toEqual(["__new__"]);
    expect(np.value).toBe("__new__");
    expect(d.getElementById("newProjectBox")!.classList.contains("on")).toBe(true);
    expect((d.getElementById("newProjectName") as any).value).toBe("mein-tool");
    // Suchtext leer: alles wieder da (Archiv wieder zu), Wahl bleibt
    type(w, q, "smart");
    expect(np.value).toBe("smarthome");
    expect(d.getElementById("newProjectBox")!.classList.contains("on")).toBe(false);
    type(w, q, "");
    expect(vals()).toEqual(["__TEMP__", "idlegame", "idlegame-live", "BB-wt", "smarthome", "__new__"]);
    expect(np.value).toBe("smarthome");
    // Von Hand "+ Neues Projekt" gewählt: Tippen springt nicht auf einen Treffer zurück
    change(w, np, "__new__");
    type(w, q, "idle");
    expect(np.value).toBe("__new__");
    type(w, q, "");
    change(w, np, "smarthome");
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(80);
    expect(calls.find(c => c.p === "/api/agents" && c.m === "POST")!.body.project).toBe("smarthome");
    await w.happyDOM.abort(); w.close();
  } finally { fake.PROJ = null; st.projectsRoot = was; }
});

test("Neuer Agent: bei wenigen Projekten kein Suchfeld", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector("[data-new]") as any).click();
  await until(() => d.getElementById("np"));
  expect(d.getElementById("npQ")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Projekt zuordnen: Suchfeld filtert, ohne Treffer ist Zuordnen gesperrt", async () => {
  const st = STATE as any, was = { r: st.projectsRoot, a: st.agents };
  const temp = { id: "w3:p1", ws: "w3", tab: "w3:t1", project: "__TEMP__", cwd: "/home/alex/src/__TEMP__", title: "Alt", status: "idle", sessionId: "t1", since: 1, lastActive: 1, dialog: null, ctx: 1, model: "claude-opus-5-5", effort: "high", mode: "default", plan: [], subs: 0, queue: [], hasHistory: true };
  fake.PROJ = { ...PROJ, projects: ["__TEMP__", "alpha", "beta", "gamma", "idlegame", "smarthome", "steuerkram"] };
  st.projectsRoot = "/home/alex/src"; st.agents = [...st.agents, temp];
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('#listSeg [data-tab="projects"]') as any).click();
    await tick(120);
    (d.querySelector('[data-project="/home/alex/src/__TEMP__"]') as any).click();
    await tick(60);
    (d.querySelector('[data-card="w3:p1"]') as any).dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    await tick(40);
    ([...d.querySelectorAll(".ctxmenu button")].find((b: any) => b.textContent.includes("Projekt zuordnen")) as any).click();
    const q = await until(() => d.getElementById("sheetInQ") as any);
    const sel = d.getElementById("sheetIn") as any, btn = d.querySelector('#sheetHost [data-act="0"]') as any;
    type(w, q, "home");
    expect([...sel.querySelectorAll("option")].map((o: any) => o.value)).toEqual(["smarthome"]);
    expect(sel.value).toBe("smarthome");
    type(w, q, "zzz");
    expect(sel.querySelectorAll("option").length).toBe(0);
    expect(btn.disabled).toBe(true);
    type(w, q, "steuer");
    expect(btn.disabled).toBe(false);
    calls.length = 0;
    btn.click();
    await tick(60);
    expect(calls.find(c => c.p === "/api/chats/project")!.body).toEqual({ session: "t1", project: "steuerkram" });
    await w.happyDOM.abort(); w.close();
  } finally { fake.PROJ = null; st.projectsRoot = was.r; st.agents = was.a; }
});
