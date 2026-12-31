// Web-Oberfläche: Reiter je Agent im Chat, schlanker Kopf, Plus für einen weiteren Agent, eine Karte je Projekt in der Liste
import { test, expect } from "bun:test";
import { boot, calls, eventually, FakeWS, SLEEPER, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const DIR = "/home/alex/src/spiel", B = { ...STATE.agents[1], project: "spiel", cwd: DIR, dialog: null, plan: [], subs: 0, status: "idle" };
const now = Date.now();
const FOUR = [
  { ...B, id: "w1:p1", title: "Speicherstand", status: "working", sessionId: "a1" },
  { ...B, id: "w1:p2", title: "Weckwort testen", status: "blocked", sessionId: "a2", since: now - 5000, kind: "codex", model: "gpt-5.5", dialog: STATE.agents[0].dialog },
  { ...B, id: "w1:p3", title: "Karte zeichnen", status: "done", sessionId: "a3", kind: "opencode", model: null },
  { ...B, id: "w1:p4", title: "Im Worktree", sessionId: "a4", cwd: DIR + "-x", proj: DIR },
  { ...B, id: "w1:p6", title: "Allein", project: "garten", cwd: "/home/alex/src/garten", sessionId: "a6" },
];
const desk = (w: any) => { w.matchMedia = (q: string) => ({ matches: q.includes("min-width: 960px"), media: q, addEventListener() {}, removeEventListener() {} }); };
async function start(agents: any[] = FOUR, extra: any = {}, pre?: any) {
  const w = await boot(pre) as any, d = w.document as any;
  const push = async (l: any[], x: any = {}) => { FakeWS.last!.push({ type: "state", data: { ...STATE, shells: [], agents: l, ...extra, ...x } }); await tick(); };
  await push(agents);
  return { w, d, H: w.HerdrApp, push, tabs: () => [...d.querySelectorAll("#agTabs .agtab")] as any[], cards: () => [...d.querySelectorAll("#listBody .card")] as any[],
    end: async () => { await w.happyDOM.abort(); w.close(); } };
}

test("Liste: eine Karte je Projekt mit dem wichtigsten Agent, Anzahl und Übersicht; einzelne bleiben wie gehabt", async () => {
  const t = await start();
  expect(t.cards().map(c => c.dataset.card)).toEqual(["w1:p2", "w1:p6"]);
  const [g, one] = t.cards();
  expect(g.querySelector(".pcount").textContent).toBe("4");
  expect([...g.querySelectorAll(".rline")].map((x: any) => x.textContent)).toEqual(["Wartet: Weckwort testen", "4 Agents: 1 wartet, 1 arbeitet, 1 fertig, 1 bereit"]);
  expect(g.querySelector("[data-approve]").dataset.approve).toBe("w1:p2");
  expect(g.querySelector(".rownew")).toBeNull();
  for (const id of g.querySelector(".cardhit").getAttribute("aria-labelledby").split(" ")) expect(t.d.getElementById(id)).not.toBeNull();
  expect(one.querySelector(".pcount")).toBeNull();
  expect(one.querySelector(".rline").textContent).toBe("Allein");
  // Beantwortet: der fertige rückt nach
  await t.push(FOUR.map(a => a.id === "w1:p2" ? { ...a, status: "working", dialog: null } : a));
  expect(t.cards()[0].dataset.card).toBe("w1:p3");
  expect(t.cards()[0].querySelector(".rline").textContent).toBe("Fertig: Karte zeichnen");
  await t.end();
});

test("Liste: rückt nach einer Antwort der nächste wartende nach, sind seine Knöpfe kurz gesperrt (Doppeltipp)", async () => {
  const D = STATE.agents[0].dialog!, two = [{ ...FOUR[1], since: now - 9000 }, { ...FOUR[0], status: "blocked", since: now - 1000, dialog: { ...D, hash: "ffff0123456789ab" } }];
  const t = await start(two);
  await tick(800);
  expect(t.cards()[0].dataset.card).toBe("w1:p2");
  await t.push([{ ...two[0], status: "working", dialog: null }, two[1]]);
  calls.length = 0;
  t.d.querySelector('[data-approve="w1:p1"]').click(); await tick();
  expect(calls.some(c => c.p.endsWith("/answer"))).toBe(false);
  await tick(750);
  t.d.querySelector('[data-approve="w1:p1"]').click(); await tick();
  expect(calls.filter(c => c.p.endsWith("/answer")).length).toBe(1);
  await t.end();
});

test("Liste: Statusfilter und Suche zeigen jeden Agent einzeln", async () => {
  const t = await start();
  t.d.querySelector('[data-filter="working"]').click(); await tick(20);
  expect(t.cards().map(c => c.dataset.card)).toEqual(["w1:p1"]);
  t.d.querySelector('[data-filter="working"]').click();
  t.H.state.q = "spiel"; t.H.renderList();
  expect(t.cards().length).toBe(4);
  expect(t.d.querySelector("#listBody .pcount")).toBeNull();
  await t.end();
});

test("Liste: schlafende im selben Projekt zählen mit, die Karte öffnet einen laufenden", async () => {
  const t = await start(FOUR.slice(3, 4), { sleeping: [{ ...SLEEPER, cwd: DIR, project: "spiel" }] });
  expect(t.cards().length).toBe(1);
  expect(t.cards()[0].querySelector(".cardhit").dataset.agent).toBe("w1:p4");
  expect(t.cards()[0].querySelectorAll(".rline")[1].textContent).toBe("2 Agents: 1 bereit, 1 schläft");
  t.cards()[0].querySelector(".cardhit").click(); await tick();
  expect(t.tabs().map(x => x.dataset.wake || x.dataset.agent)).toEqual(["w1:p4", "s9"]);
  await t.end();
});

test("Reiter: alle Agents des Projekts in fester Reihenfolge, Kopf nur mit Projektname, Wechsel per Klick", async () => {
  const t = await start(FOUR, {}, desk);
  t.H.openAgent("w1:p4"); await tick();
  expect(t.tabs().map(x => x.dataset.agent)).toEqual(["w1:p1", "w1:p2", "w1:p3", "w1:p4"]);
  expect(t.tabs().map(x => x.getAttribute("aria-selected"))).toEqual(["false", "false", "false", "true"]);
  expect(t.tabs()[1].title).toBe("Weckwort testen (Codex, wartet)");
  expect(t.tabs()[1].querySelector(".agk.kind-codex .dot.blocked")).not.toBeNull();
  expect(t.d.querySelector("#p-main .dhead .t").textContent).toBe("spiel");
  expect(t.d.querySelector("[data-agpath]").dataset.agpath).toBe("~/src/spiel-x");
  expect(t.d.querySelector("#listBody .card.cur")).not.toBeNull();
  // Ein anderer Agent ändert sich: der Reiter folgt, ohne dass der offene Chat sich ändert
  await t.push(FOUR.map(a => a.id === "w1:p1" ? { ...a, status: "blocked", title: "Neuer Titel" } : a));
  expect(t.tabs()[0].classList.contains("blocked")).toBe(true);
  expect(t.tabs()[0].querySelector(".agt").textContent).toBe("Neuer Titel");
  await t.push(FOUR);
  expect(t.tabs()[0].querySelector(".agt").textContent).toBe("Speicherstand");
  t.tabs()[0].click(); await tick();
  expect(t.H.state.agent).toBe("w1:p1");
  expect(t.tabs()[0].getAttribute("aria-selected")).toBe("true");
  // Auch bei nur einem Agent steht die Leiste da
  t.H.openAgent("w1:p6"); await tick();
  expect(t.tabs().length).toBe(1);
  expect(t.d.querySelectorAll("[data-agplus]").length).toBe(1);
  await t.end();
});

test("Entwurf: der ganze Eintrag blinkt nach dem Wechsel, auch auf der Projektkarte und am Reiter, bis er gesendet oder geleert ist", async () => {
  const t = await start(FOUR, {}, desk);
  const card = (id: string) => t.d.querySelector('#listBody .card:has([data-agent="' + id + '"])'), blink = (el: any) => el.classList.contains("hasdraft");
  const type = (v: string) => { const ta = t.d.getElementById("msg"); ta.value = v; ta.dispatchEvent(new t.w.Event("input", { bubbles: true })); };
  const openIt = async (id: string) => { t.H.openAgent(id); await tick(); };
  // Einzelner Agent: solange sein Chat zu sehen ist, blinkt nichts, die Marke steht aber da
  await openIt("w1:p6"); type("Noch nicht weg");
  expect(blink(card("w1:p6"))).toBe(false);
  expect(card("w1:p6").querySelector(".draftmark.still")).not.toBeNull();
  await openIt("w1:p4");
  expect(blink(card("w1:p6"))).toBe(true);
  // Zurück: der Text ist noch da, Senden beendet den Hinweis
  await openIt("w1:p6");
  expect(t.d.getElementById("msg").value).toBe("Noch nicht weg");
  t.d.querySelector("[data-send]").click();
  await eventually(() => expect(t.H.drafts["w1:p6"]).toBeUndefined());
  await openIt("w1:p3"); type("Karte größer");
  expect(blink(card("w1:p6"))).toBe(false);
  // Mehrere Agents im Projekt: die Karte blinkt für alle, der Reiter zeigt, bei wem
  expect(t.tabs().some(blink)).toBe(false);
  await openIt("w1:p4");
  expect(blink(t.cards()[0])).toBe(true);
  expect(t.tabs().filter(blink).map(x => x.dataset.agent)).toEqual(["w1:p3"]);
  // Andere Seite offen: auch der zuletzt offene Agent blinkt
  await openIt("w1:p6"); type("Rest");
  t.H.setTab("settings"); await tick();
  expect(blink(card("w1:p6"))).toBe(true);
  t.H.setTab("agents"); await tick();
  await openIt("w1:p6"); type("");
  await openIt("w1:p3"); type("");
  await openIt("w1:p4");
  expect(t.d.querySelectorAll(".hasdraft, .draftmark").length).toBe(0);
  await t.end();
});

for (const kind of ["claude", "codex", "opencode"]) test("Entwurf übersteht Schlafenlegen und Aufwecken (" + kind + "): Karte und Reiter blinken, danach steht er im neuen Fenster", async () => {
  const one = { ...FOUR[4], kind }, nap = { ...SLEEPER, sessionId: "a6", kind, cwd: one.cwd, project: "garten", title: "Allein" };
  const t = await start([FOUR[3], one], {}, desk);
  const blink = () => [...t.d.querySelectorAll("#listBody .hasdraft")].map((c: any) => c.dataset.card);
  t.H.openAgent("w1:p6"); await tick();
  const ta = t.d.getElementById("msg"); ta.value = "Beet [Bild 1]"; ta.dispatchEvent(new t.w.Event("input", { bubbles: true }));
  t.H.imgs["w1:p6"] = { 1: "/x/beet.png" };
  // Das Fenster ist weg, bevor der Server den Schlafenden nennt
  await t.push([FOUR[3]]); await t.push([FOUR[3]], { sleeping: [nap] });
  expect(blink()).toEqual(["zz:a6"]);
  expect(t.d.querySelector('[data-card="zz:a6"] .draftmark').textContent).toBe("Entwurf");
  expect(t.H.drafts).toEqual({ "zz:a6": "Beet [Bild 1]" });
  // Aufgeweckt, hier oder an einem anderen Gerät: neues Fenster, erst ohne bekannte Sitzung
  await t.push([FOUR[3], { ...one, id: "w1:p8", sessionId: null }]);
  await t.push([FOUR[3], { ...one, id: "w1:p8" }]);
  expect(t.H.drafts).toEqual({ "w1:p8": "Beet [Bild 1]" });
  expect(t.H.imgs).toEqual({ "w1:p8": { 1: "/x/beet.png" } });
  expect(blink()).toEqual(["w1:p8"]);
  t.H.openAgent("w1:p8"); await tick();
  expect(t.d.getElementById("msg").value).toBe("Beet [Bild 1]");
  await t.end();
});

test("Entwurf: App war beim Schlafenlegen zu, das alte Fenster gehört jetzt einem anderen; Tippen weckt mit Text", async () => {
  const pre = (w: any) => { desk(w); w.localStorage.setItem("herdr:drafts", JSON.stringify({ "w1:p5": "Von gestern" })); w.localStorage.setItem("herdr:draftSids", JSON.stringify({ "w1:p5": "a6" })); };
  const nap = { ...SLEEPER, sessionId: "a6", cwd: DIR, project: "spiel" }, other = { ...FOUR[0], id: "w1:p5", sessionId: "neu" };
  const t = await start([other], { sleeping: [nap] }, pre);
  expect(t.H.drafts).toEqual({ "zz:a6": "Von gestern" });
  // Karte des Projekts und der Reiter des Schlafenden
  expect(t.cards()[0].classList.contains("hasdraft")).toBe(true);
  t.H.openAgent("w1:p5"); await tick();
  expect(t.d.getElementById("msg").value).toBe("");
  const tab = t.tabs().find(x => x.dataset.wake);
  expect(tab.classList.contains("hasdraft")).toBe(true);
  await t.push([other, { ...FOUR[1], sessionId: null, status: "idle", dialog: null }], { sleeping: [nap] });
  t.tabs().find(x => x.dataset.wake).click();
  await eventually(() => expect(t.H.state.agent).toBe("w1:p2"));
  expect(t.d.getElementById("msg").value).toBe("Von gestern");
  expect(t.H.drafts).toEqual({ "w1:p2": "Von gestern" });
  await t.end();
});

test("Projektname: der volle Pfad erscheint beim Antippen und verschwindet wieder", async () => {
  const t = await start();
  t.H.openAgent("w1:p4"); await tick();
  t.d.querySelector("[data-agpath]").click();
  expect(t.d.querySelector(".agtip").textContent).toBe("~/src/spiel-x");
  t.d.querySelector("[data-agpath]").click();
  expect(t.d.querySelector(".agtip")).toBeNull();
  await t.end();
});

test("Plus startet genau einen Agent im Projekt mit Art, Modell und Modus des offenen und öffnet ihn; Rechtsklick öffnet den Dialog", async () => {
  const t = await start();
  t.H.openAgent("w1:p4"); await tick();
  const post = t.H.API.post, sent: any[] = [];
  t.H.API.post = async (p: string, b: any) => { if (p !== "/api/agents") return post(p, b); sent.push(b); return { pane: "w1:p9" }; };
  const plus = () => t.d.querySelector("[data-agplus]");
  plus().click(); plus().click();
  await until(() => sent.length || null);
  expect(sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ agent: "claude", project: "spiel", mode: "auto", model: "sonnet", prompt: "" });
  await t.push([...FOUR, { ...B, id: "w1:p9", title: "", sessionId: "a9" }]);
  await eventually(() => expect(t.H.state.agent).toBe("w1:p9"));
  expect(t.tabs().length).toBe(5);
  await until(() => !plus().classList.contains("busy") || null);
  plus().dispatchEvent(new t.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await until(() => t.d.querySelector("#sheetHost .sheet.na"));
  expect(sent.length).toBe(1);
  await t.end();
});

test("Reiter: das Mausrad schiebt sie seitlich, wenn sie nicht hineinpassen", async () => {
  const t = await start(FOUR, {}, desk);
  t.H.openAgent("w1:p1"); await tick();
  const el = t.d.querySelector(".agscroll");
  const wheel = () => { const e = new t.w.WheelEvent("wheel", { deltaY: 90, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e; };
  Object.defineProperty(el, "clientWidth", { value: 300, configurable: true }); Object.defineProperty(el, "scrollWidth", { value: 300, configurable: true });
  expect(wheel().defaultPrevented).toBe(false);
  Object.defineProperty(el, "scrollWidth", { value: 900, configurable: true });
  expect(wheel().defaultPrevented).toBe(true);
  expect(el.scrollLeft).toBe(90);
  await t.end();
});

// happy-dom kennt keine Maße: jeder Reiter ist hier 100 breit, nach seiner Stelle in der Leiste
function dragger(t: any) {
  const el = () => t.d.querySelector(".agscroll"), rect = (l: number, w: number) => ({ left: l, right: l + w, width: w, top: 0, bottom: 35, height: 35 });
  const lay = () => { el().getBoundingClientRect = () => rect(0, 1000); t.tabs().forEach((x: any) => { x.getBoundingClientRect = () => rect(t.tabs().indexOf(x) * 100, 100); }); };
  const fire = (n: string, target: any, x: number, o: any = {}) => target.dispatchEvent(new t.w.PointerEvent(n, { bubbles: true, cancelable: true, pointerType: "mouse", pointerId: 1, button: 0, buttons: n === "pointerup" ? 0 : 1, clientX: x, ...o }));
  return {
    fire, lay, ids: () => t.tabs().map((x: any) => x.dataset.key),
    drag: (from: number, to: number, o: any = {}) => { lay(); const b = t.tabs()[from]; fire("pointerdown", b, from * 100 + 50, o); fire("pointermove", el(), (from + to) * 50 + 50, o); fire("pointermove", el(), to * 100 + 50 + (to > from ? 5 : -5), o); fire("pointerup", el(), to * 100 + 50, o); b.click(); },
  };
}

test("Reiter ziehen: zwei tauschen in beide Richtungen, die Reihenfolge bleibt bei Aktualisierung und Neuladen, ein Klick wechselt weiter", async () => {
  const two = FOUR.slice(2, 4), t = await start(two, {}, desk), g = dragger(t);
  t.H.openAgent("w1:p3"); await tick();
  expect(g.ids()).toEqual(["w1:p3", "w1:p4"]);
  g.drag(0, 1);
  expect(g.ids()).toEqual(["w1:p4", "w1:p3"]);
  await t.push(two.map(a => ({ ...a, title: a.title + " 2" })));
  expect(g.ids()).toEqual(["w1:p4", "w1:p3"]);
  expect(t.d.querySelector(".agtab.dragging")).toBeNull();
  g.drag(0, 1);
  expect(g.ids()).toEqual(["w1:p3", "w1:p4"]);
  g.drag(1, 0);
  expect(g.ids()).toEqual(["w1:p4", "w1:p3"]);
  // Das Loslassen hat nichts geöffnet, ein Klick (auch mit leichtem Wackeln) schon
  expect(t.H.state.agent).toBe("w1:p3");
  await tick();
  const b = t.tabs()[0];
  g.lay(); g.fire("pointerdown", b, 50); g.fire("pointermove", b, 53); g.fire("pointerup", b, 53); b.click(); await tick();
  expect(t.H.state.agent).toBe("w1:p4");
  expect(g.ids()).toEqual(["w1:p4", "w1:p3"]);
  const saved = t.w.localStorage.getItem("herdr:tabOrder");
  await t.end();
  // Neu geladen: der eine schläft inzwischen, der andere hat eine neue Sitzung, ein neuer steht hinten
  const u = await start([{ ...two[0], sessionId: "neu" }, { ...FOUR[0], status: "idle" }], { sleeping: [{ ...SLEEPER, sessionId: "a4", cwd: DIR, project: "spiel" }] }, (w: any) => { desk(w); w.localStorage.setItem("herdr:tabOrder", saved); });
  u.H.openAgent("w1:p3"); await tick();
  expect(u.tabs().map((x: any) => x.dataset.wake || x.dataset.agent)).toEqual(["a4", "w1:p3", "w1:p1"]);
  await u.end();
});

test("Reiter ziehen: Aktualisierung mittendrin setzt nichts zurück, Abbruch schon; der Finger wischt nur", async () => {
  const t = await start(FOUR, {}, desk), g = dragger(t), all = ["w1:p1", "w1:p2", "w1:p3", "w1:p4"];
  t.H.openAgent("w1:p1"); await tick();
  g.drag(0, 2, { pointerType: "touch" }); await tick();
  expect(g.ids()).toEqual(all);
  g.lay(); g.fire("pointerdown", t.tabs()[0], 50); g.fire("pointermove", t.d.body, 255);
  expect(g.ids()).toEqual(["w1:p2", "w1:p3", "w1:p1", "w1:p4"]);
  await t.push(FOUR.map(a => a.id === "w1:p1" ? { ...a, title: "Neu" } : a));
  expect(g.ids()).toEqual(["w1:p2", "w1:p3", "w1:p1", "w1:p4"]);
  expect(t.d.querySelector(".agtab.dragging").dataset.key).toBe("w1:p1");
  g.fire("pointercancel", t.d.body, 255);
  expect(g.ids()).toEqual(all);
  await t.end();
});
