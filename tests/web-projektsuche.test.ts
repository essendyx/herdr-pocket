// Web-Oberfläche: Auswahlliste mit Suchfeld im aufgeklappten Menü (picker.js), in "Neuer Agent" und "Projekt zuordnen".
// Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, fake, key, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

const PROJ = {
  root: "/home/alex/src", shown: "~/src",
  projects: ["__TEMP__", "idlegame", "smarthome"], archived: ["steuer"],
  worktrees: [{ name: "idlegame-live", main: "idlegame", branch: "live" }, { name: "BB-wt", main: "idlegame" }, { name: "steuer-wt", main: "steuer", archived: true }],
  repos: ["idlegame", "smarthome", "idlegame-live"],
};
const type = (w: any, el: any, v: string) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };
const shown = (d: any) => [...d.querySelectorAll(".pk-pop:not([hidden]) .pk-opt")].map((o: any) => [...o.children].map((c: any) => c.textContent.trim()).filter(Boolean).join(" "));

test("Neuer Agent: Projektwahl klappt mit Suchfeld auf, filtert, Enter wählt, Escape schließt nur die Liste", async () => {
  const st = STATE as any, was = st.projectsRoot;
  fake.PROJ = PROJ; st.projectsRoot = "/home/alex/src";
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    const btn = await until(() => d.querySelector(".pk-btn") as any);
    const np = d.getElementById("np") as any;
    expect(np.hidden).toBe(true);
    expect(d.querySelector(".pk-pop")!.hasAttribute("hidden")).toBe(true);
    // Kein Suchfeld mehr außerhalb der Liste
    expect(d.getElementById("npQ")).toBeNull();
    btn.click();
    const q = d.querySelector(".pk-q") as any;
    expect(d.querySelector(".pk-pop")!.hasAttribute("hidden")).toBe(false);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    expect(d.activeElement).toBe(q);
    expect(shown(d)).toEqual(["__TEMP__", "idlegame", "idlegame-live live", "BB-wt", "smarthome", "+ Neues Projekt …"]);
    // Branch eines Worktrees: Hauptprojekt bleibt als Rahmen, der Treffer ist markiert
    type(w, q, "LIVE");
    expect(shown(d)).toEqual(["idlegame", "idlegame-live live", "+ Neues Projekt „LIVE“"]);
    expect(d.querySelector(".pk-opt.on")!.textContent).toContain("idlegame-live");
    // Archiv wird beim Suchen mit durchsucht
    type(w, q, "steu");
    expect(shown(d)).toEqual(["steuer", "steuer-wt", "+ Neues Projekt „steu“"]);
    // Enter wählt den markierten Treffer, die Liste geht zu, der Dialog bleibt
    type(w, q, "smart");
    key(w, q, "Enter");
    expect(np.value).toBe("smarthome");
    expect(d.querySelector(".pk-pop")!.hasAttribute("hidden")).toBe(true);
    expect(d.querySelector(".pk-val")!.textContent).toBe("smarthome");
    btn.click();
    key(w, d.querySelector(".pk-q"), "Escape");
    expect(d.querySelector(".pk-pop")!.hasAttribute("hidden")).toBe(true);
    expect(d.querySelector('#sheetHost [aria-label="Neuer Agent"]')).not.toBeNull();
    // Kein Treffer: "+ Neues Projekt „…“" legt den Suchtext als Namen an
    btn.click();
    type(w, d.querySelector(".pk-q"), "mein tool");
    expect(shown(d)).toEqual(["+ Neues Projekt „mein-tool“"]);
    expect(d.querySelector(".pk-none")!.textContent).toBe("Keine Treffer");
    (d.querySelector(".pk-opt.act") as any).click();
    expect(np.value).toBe("__new__");
    expect(d.getElementById("newProjectBox")!.classList.contains("on")).toBe(true);
    expect((d.getElementById("newProjectName") as any).value).toBe("mein-tool");
    // Klick in eine Option wählt sie; Starten schickt das Projekt
    btn.click();
    ([...d.querySelectorAll(".pk-opt")].find((o: any) => o.textContent.trim() === "smarthome") as any).click();
    expect(np.value).toBe("smarthome");
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(80);
    await eventually(() => expect(calls.find(c => c.p === "/api/agents" && c.m === "POST")!.body.project).toBe("smarthome"));
    await w.happyDOM.abort(); w.close();
  } finally { fake.PROJ = null; st.projectsRoot = was; }
});

test("Neuer Agent: wenige Projekte, Liste ohne Suchfeld; Klick daneben schließt", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector("[data-new]") as any).click();
  const btn = await until(() => d.querySelector(".pk-btn") as any);
  btn.click();
  expect(d.querySelector(".pk-search")!.hasAttribute("hidden")).toBe(true);
  expect(shown(d)).toEqual(["idlegame", "smarthome", "+ Neues Projekt …"]);
  (d.querySelector(".na-head h2") as any).click();
  expect(d.querySelector(".pk-pop")!.hasAttribute("hidden")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Projekt zuordnen: Liste mit Suchfeld, Treffer wählen und zuordnen", async () => {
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
    const btn = await until(() => d.querySelector("#sheetHost .pk-btn") as any);
    expect(d.getElementById("sheetInQ")).toBeNull();
    btn.click();
    const q = d.querySelector(".pk-q") as any;
    expect(d.querySelector(".pk-search")!.hasAttribute("hidden")).toBe(false);
    type(w, q, "home");
    expect(shown(d)).toEqual(["smarthome"]);
    type(w, q, "zzz");
    expect(shown(d)).toEqual([]);
    type(w, q, "steuer");
    key(w, q, "Enter");
    expect((d.getElementById("sheetIn") as any).value).toBe("steuerkram");
    calls.length = 0;
    (d.querySelector('#sheetHost [data-act="0"]') as any).click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/chats/project")!.body).toEqual({ session: "t1", project: "steuerkram" }));
    await w.happyDOM.abort(); w.close();
  } finally { fake.PROJ = null; st.projectsRoot = was.r; st.agents = was.a; }
});

test("Neuer Agent am Handy: Projektwahl öffnet ohne Tastatur, Wischen in der Liste bewegt die Seite nicht", async () => {
  const st = STATE as any, was = st.projectsRoot;
  fake.PROJ = PROJ; st.projectsRoot = "/home/alex/src";
  try {
    const w = await boot(); const d = w.document;
    const mm = w.matchMedia.bind(w);
    (w as any).matchMedia = (q: string) => q.includes("pointer: coarse") ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm(q);
    (d.querySelector("[data-new]") as any).click();
    const btn = await until(() => d.querySelector(".pk-btn") as any);
    btn.click();
    const q = d.querySelector(".pk-q") as any;
    expect(d.querySelector(".pk-search")!.hasAttribute("hidden")).toBe(false);
    expect(d.activeElement).not.toBe(q);
    // Suchen geht weiter, wenn man selbst ins Feld tippt
    type(w, q, "smart");
    expect(shown(d)).toEqual(["smarthome", "+ Neues Projekt „smart“"]);
    // Wischen über das Suchfeld: die Geste bleibt in der Liste (kein Scrollen der Seite)
    const touch = (name: string, y: number) => {
      const ev = new w.Event(name, { bubbles: true, cancelable: true }) as any;
      ev.touches = [{ clientX: 50, clientY: y }];
      q.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    touch("touchstart", 300);
    expect(touch("touchmove", 260)).toBe(true);
    await w.happyDOM.abort(); w.close();
  } finally { fake.PROJ = null; st.projectsRoot = was; }
});
