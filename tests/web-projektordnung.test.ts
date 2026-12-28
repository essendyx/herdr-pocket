// Web-Oberfläche: Ordnung in der Projektliste. Worktrees unter dem Hauptprojekt, Archiv mit "Archiv anzeigen",
// Chats aus __TEMP__ einem Projekt zuordnen, Hinweis bei vielen alten __TEMP__-Chats. Server-Attrappe in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, change, fake, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

const PROJ = {
  root: "/home/alex/src", shown: "~/src",
  projects: ["__TEMP__", "idlegame", "smarthome"], archived: ["steuer"],
  worktrees: [{ name: "idlegame-live", main: "idlegame", branch: "live" }, { name: "BB-wt", main: "idlegame" }, { name: "steuer-wt", main: "steuer", archived: true }],
  repos: ["idlegame", "smarthome", "idlegame-live"],
};
const DAY = 86400_000;
async function withProj(extra: Record<string, any>, fn: () => Promise<void>) {
  const st = STATE as any, keys = ["projectsRoot", ...Object.keys(extra)], was = Object.fromEntries(keys.map(k => [k, st[k]]));
  fake.PROJ = PROJ; st.projectsRoot = "/home/alex/src"; Object.assign(st, extra);
  try { await fn(); } finally { fake.PROJ = undefined; Object.assign(st, was); }
}
const projTab = async (w: any) => { (w.document.querySelector('#rail [data-tab="projects"]') as any).click(); await tick(120); };

test("Neuer Agent: Worktrees eingerückt unter dem Hauptprojekt, Archiv erst mit „Archiv anzeigen“", async () => {
  await withProj({}, async () => {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    const np = d.getElementById("np") as any;
    // Sichtbar sind Einträge ohne data-more; archivierte stehen nur zum Suchen drin
    const vals = () => [...np.querySelectorAll("option:not([data-more])")].map((o: any) => o.value);
    expect(vals()).toEqual(["__TEMP__", "idlegame", "idlegame-live", "BB-wt", "smarthome", "__new__"]);
    const lv = np.querySelector('option[value="idlegame-live"]');
    expect([lv.textContent, lv.dataset.sub, lv.dataset.hint]).toEqual(["idlegame-live", "1", "live"]);
    const ab = d.querySelector("[data-arch-np]") as any;
    expect(ab.hidden).toBe(false);
    ab.click();
    await tick(30);
    await eventually(() => {
      expect(vals()).toEqual(["__TEMP__", "idlegame", "idlegame-live", "BB-wt", "smarthome", "steuer", "steuer-wt", "__new__"]);
      expect([...np.querySelectorAll("optgroup")].map((g: any) => g.label)).toEqual(["Archiv"]);
    });
    // Worktree wählen und starten: der Ordner des Worktrees geht an den Server
    change(w, np, "idlegame-live");
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(80);
    await eventually(() => expect(calls.find(c => c.p === "/api/agents" && c.m === "POST")!.body.project).toBe("idlegame-live"));
    await w.happyDOM.abort(); w.close();
  });
});

test("Projektliste: Archiv ausgeblendet, „Alle Projekte zeigen“ mit Worktree-Zahl, Archivieren im Projekt schickt nur den Namen", async () => {
  await withProj({ archived: ["/home/alex/src/steuer"], favorites: ["/home/alex/src/steuer"] }, async () => {
    const w = await boot(); const d = w.document;
    await projTab(w);
    // Favorit, aber archiviert und ohne Agent: ausgeblendet
    expect(d.querySelector('[data-project="/home/alex/src/steuer"]')).toBeNull();
    const all = await until(() => d.querySelector("[data-show-all]") as any);
    all.click();
    await tick(40);
    const tile = d.querySelector('.space.dim[data-project="/home/alex/src/__TEMP__"]');
    expect(tile).not.toBeNull();
    expect(d.querySelector('[data-project="/home/alex/src/steuer"]')).toBeNull();
    (d.querySelector("[data-show-arch]") as any).click();
    await tick(40);
    expect(d.querySelector('[data-project="/home/alex/src/steuer"]')!.textContent).toContain("Archiv");
    // Projekt öffnen: Worktrees mit Startknopf, Archivieren schaltet
    (d.querySelector('[data-project="/home/alex/src/idlegame"]') as any).click();
    await tick(60);
    const starts = [...d.querySelectorAll("[data-start-in]")].map((b: any) => b.dataset.startIn);
    expect(starts).toEqual(["idlegame-live", "BB-wt"]);
    calls.length = 0;
    const menu = () => { (d.querySelector("[data-proj-menu]") as any).click(); return [...d.querySelectorAll("#sheetHost [data-act]")] as any[]; };
    menu().find(b => b.textContent === "Archivieren").click();
    await tick(60);
    await eventually(() => {
      expect(calls.find(c => c.p === "/api/projects/archive")!.body).toEqual({ project: "idlegame", on: true });
      expect(d.querySelector(".space-sub")!.textContent).toContain("archiviert");
    });
    expect(menu().map(b => b.textContent)).toContain("Aus dem Archiv holen");
    await w.happyDOM.abort(); w.close();
  });
});

test("__TEMP__: Hinweis bei vielen alten Chats, Chat einem Projekt zuordnen über das Menü", async () => {
  const old = Date.now() - 10 * DAY;
  const temp = (i: number) => ({ id: "w3:p" + i, ws: "w3", tab: "w3:t" + i, project: "__TEMP__", cwd: "/home/alex/src/__TEMP__", title: "Alt " + i, status: "idle", sessionId: "t" + i, since: old, lastActive: old, dialog: null, ctx: 1, model: "claude-opus-5-5", effort: "high", mode: "default", plan: [], subs: 0, queue: [], hasHistory: true });
  const agents = [...(STATE as any).agents, temp(1), temp(2), temp(3)];
  const sleeping = [4, 5].map(i => ({ sessionId: "z" + i, cwd: "/home/alex/src/__TEMP__", project: "__TEMP__", title: "Schlaf " + i, kind: "claude", sleptAt: old, lastActive: old }));
  await withProj({ agents, sleeping }, async () => {
    const w = await boot(); const d = w.document;
    await projTab(w);
    const note = await until(() => d.querySelector(".tempnote") as any);
    expect(note.textContent).toContain("5 Chats");
    // Zuordnen: Menü des Chats, Projekt wählen, Server bekommt Sitzung und Projekt
    (d.querySelector('[data-project="/home/alex/src/__TEMP__"]') as any).click();
    await tick(60);
    const card = d.querySelector('[data-card="w3:p1"]') as any;
    card.dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    await tick(40);
    const item = [...d.querySelectorAll(".ctxmenu [role=menuitem], .ctxmenu button")].find((b: any) => b.textContent.includes("Projekt zuordnen")) as any;
    expect(item).toBeTruthy();
    item.click();
    await tick(40);
    const sel = await until(() => d.getElementById("sheetIn") as any);
    expect([...sel.querySelectorAll("option")].map((o: any) => o.value)).toEqual(["idlegame", "smarthome"]);
    change(w, sel, "smarthome");
    calls.length = 0;
    (d.querySelector('#sheetHost [data-act="0"]') as any).click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/chats/project")!.body).toEqual({ session: "t1", project: "smarthome" }));
    await w.happyDOM.abort(); w.close();
  });
});

test("__TEMP__ mit wenigen alten Chats: kein Hinweis; zugeordneter Chat bietet Aufheben", async () => {
  const old = Date.now() - 10 * DAY;
  const a = { id: "w3:p1", ws: "w3", tab: "w3:t1", project: "smarthome", proj: "/home/alex/src/smarthome", cwd: "/home/alex/src/__TEMP__", title: "Zugeordnet", status: "idle", sessionId: "t1", since: old, lastActive: old, dialog: null, ctx: 1, model: "claude-opus-5-5", effort: "high", mode: "default", plan: [], subs: 0, queue: [], hasHistory: true };
  await withProj({ agents: [...(STATE as any).agents, a] }, async () => {
    const w = await boot(); const d = w.document;
    await projTab(w);
    expect(d.querySelector(".tempnote")).toBeNull();
    (d.querySelector('[data-project="/home/alex/src/smarthome"]') as any).click();
    await tick(60);
    const card = d.querySelector('[data-card="w3:p1"]') as any;
    expect(card).not.toBeNull();
    card.dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    await tick(40);
    const items = [...d.querySelectorAll(".ctxmenu button")].map((b: any) => b.textContent);
    expect(items.some(t => t.includes("Zuordnung aufheben"))).toBe(true);
    const un = [...d.querySelectorAll(".ctxmenu button")].find((b: any) => b.textContent.includes("Zuordnung aufheben")) as any;
    calls.length = 0;
    un.click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/chats/project")!.body).toEqual({ session: "t1", project: null }));
    await w.happyDOM.abort(); w.close();
  });
});
