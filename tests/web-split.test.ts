// Web-Oberfläche: geteilte Ansicht (web/app/split.js). Außen: öffnen, schließen, tauschen, Zoom, Ablegen, Breite. Im Rahmen
// einer Seite (/?split=a): nur der eigene Agent, alles andere geht an die App außen.
import { test, expect } from "bun:test";
import { boot, calls, eventually, FakeWS, SLEEPER, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const DIR = "/home/alex/src/spiel", B = { ...STATE.agents[1], project: "spiel", cwd: DIR, dialog: null, plan: [], subs: 0, status: "idle" };
const L = [
  { ...B, id: "w1:p1", title: "Speicherstand", sessionId: "a1" },
  { ...B, id: "w1:p2", title: "Weckwort testen", sessionId: "a2", kind: "codex", model: "gpt-5.5" },
  { ...B, id: "w1:p3", title: "Karte zeichnen", sessionId: "a3", kind: "opencode", model: null },
  { ...B, id: "w1:p6", title: "Allein", project: "garten", cwd: "/home/alex/src/garten", sessionId: "a6" },
];
// Bildschirm mit fester Größe: min-width und min-height wie im Browser
const screen = (w: number, h: number) => (win: any) => {
  // Die Rahmen selbst nicht laden: jede Seite hat unten eigene Tests
  win.happyDOM.settings.enableIframePageLoading = false; win.happyDOM.settings.disableIframePageLoading = true;
  win.innerWidth = w; win.innerHeight = h;
  win.matchMedia = (q: string) => ({ matches: [...q.matchAll(/min-(width|height): (\d+)px/g)].every(m => (m[1] === "width" ? w : h) >= Number(m[2])) && q.includes("min-"), media: q, addEventListener() {}, removeEventListener() {} });
};
async function start(size: [number, number] = [1440, 900], agents: any[] = L, pre?: (w: any) => void) {
  const w = await boot(x => { screen(...size)(x); pre?.(x); }) as any, d = w.document as any, H = w.HerdrApp;
  const push = async (l: any[], x: any = {}) => { FakeWS.last!.push({ type: "state", data: { ...STATE, shells: [], agents: l, ...x } }); await tick(); };
  await push(agents);
  const side = (s: string) => d.querySelector(".sside." + s);
  return { w, d, H, push, side, on: () => d.getElementById("app").dataset.split === "on",
    // [links, rechts], die aktive mit Stern
    seen: () => ["left", "right"].map(s => { const el = side(s); return el && H.splitWant(el.dataset.f) + (el.classList.contains("active") ? "*" : ""); }),
    click: async (s: string) => { d.querySelector(s).click(); await tick(); }, end: async () => { await w.happyDOM.abort(); w.close(); } };
}

test("Teilen: Knopf öffnet den zweiten Agent daneben, Aktualisierung lässt die Rahmen stehen, Schließen behält den aktiven", async () => {
  const t = await start(undefined, [L[0], L[1], L[3]]);
  t.H.openAgent("w1:p1"); await tick();
  await t.click("[data-split-toggle]");
  expect(t.on()).toBe(true);
  expect(t.seen()).toEqual(["w1:p1", "w1:p2*"]);
  expect([...t.d.querySelectorAll(".sside iframe")].map((f: any) => f.getAttribute("src"))).toEqual(["/?split=a", "/?split=b"]);
  // Außen gibt es kein zweites Eingabefeld, das beim falschen landen könnte
  expect(t.d.querySelector("#msg")).toBeNull();
  const frames = [...t.d.querySelectorAll(".sside iframe")];
  await t.push([{ ...L[0], status: "working", title: "Neu" }, { ...L[1], ctx: 12 }, L[3]]);
  t.H.renderMain();
  expect([...t.d.querySelectorAll(".sside iframe")].every((f, i) => f === frames[i])).toBe(true);
  expect(t.seen()).toEqual(["w1:p1", "w1:p2*"]);
  // Klick auf den Reiter der anderen Seite macht sie aktiv, Anfassen im Rahmen ebenso
  await t.click('#agTabs [data-agent="w1:p1"]');
  expect(t.seen()).toEqual(["w1:p1*", "w1:p2"]);
  expect(t.d.querySelector('#agTabs [data-key="w1:p2"]').classList.contains("beside")).toBe(true);
  t.H.splitFocus("b");
  expect(t.H.state.agent).toBe("w1:p2");
  expect(t.d.querySelector('#agTabs [aria-selected="true"]').dataset.agent).toBe("w1:p2");
  await t.click("[data-split-toggle]");
  expect(t.on()).toBe(false);
  expect(t.d.querySelector("#splitBox")).toBeNull();
  expect(t.H.state.agent).toBe("w1:p2");
  expect(t.d.querySelector("#msg")).not.toBeNull();
  await t.end();
});

test("Teilen: Tauschen und Zoom behalten die Rahmen, weiterer Agent ersetzt die aktive Seite", async () => {
  const t = await start();
  t.H.openAgent("w1:p1"); await tick();
  t.H.splitOpen("w1:p2", "r"); await tick();
  const a = t.d.querySelector('[data-f="a"]');
  await t.click("[data-split-swap]");
  expect(t.seen()).toEqual(["w1:p2*", "w1:p1"]);
  expect(t.d.querySelector('[data-f="a"]')).toBe(a);
  expect(t.H.splitWant("a")).toBe("w1:p1");
  t.H.splitZoom();
  expect(t.d.querySelector("#splitBox").classList.contains("zoom")).toBe(true);
  expect(t.side("right").hasAttribute("inert")).toBe(true);
  t.H.splitZoom();
  expect(t.side("right").hasAttribute("inert")).toBe(false);
  await t.click('#agTabs [data-agent="w1:p3"]');
  expect(t.seen()).toEqual(["w1:p3*", "w1:p1"]);
  // Anderes Projekt: ein Chat in voller Breite, zurück steht die Teilung wieder da
  t.H.openAgent("w1:p6"); await tick();
  expect(t.on()).toBe(false);
  expect(t.d.querySelector("[data-split-toggle]").getAttribute("aria-disabled")).toBe("true");
  t.H.openAgent("w1:p1"); await tick();
  expect(t.seen()).toEqual(["w1:p3", "w1:p1*"]);
  // Einstellungen blenden nur aus
  const f = t.d.querySelector('[data-f="a"] iframe');
  t.H.setTab("settings"); await tick(); expect(t.on()).toBe(false);
  t.H.setTab("agents"); await tick(); expect(t.on()).toBe(true);
  expect(t.d.querySelector('[data-f="a"] iframe')).toBe(f);
  await t.end();
});

test("Teilen: endet ein Agent, bleibt der andere; Neustart und fehlende Verbindung zu herdr heben sie nicht auf", async () => {
  const t = await start();
  t.H.openAgent("w1:p1"); await tick(); t.H.splitOpen("w1:p2", "r"); await tick();
  await t.push([], { ok: false });
  expect(t.seen()).toEqual(["w1:p1", "w1:p2*"]);
  await t.push(L);
  t.H.halte("w1:p2");
  await t.push([L[0], L[2]]);
  expect(t.seen()).toEqual(["w1:p1", "w1:p2*"]);
  await t.push(L);
  // /clear: neue Sitzung im selben Fenster
  await t.push(L.map(a => a.id === "w1:p2" ? { ...a, sessionId: "neu" } : a));
  expect(t.seen()).toEqual(["w1:p1", "w1:p2*"]);
  await t.push([L[0], L[2], L[3]], { sleeping: [{ ...SLEEPER, sessionId: "neu", cwd: DIR, project: "spiel" }] });
  expect(t.on()).toBe(false);
  expect(t.H.state.agent).toBe("w1:p1");
  await t.end();
});

test("Teilen: gemerkt je Projekt über ein Neuladen; Menü am Reiter bietet Daneben öffnen", async () => {
  const t = await start();
  t.H.openAgent("w1:p1"); await tick();
  const items = (id: string) => t.H.ctxItems(t.d.querySelector('#agTabs [data-key="' + id + '"]'), false).map((x: any) => x.l);
  expect(items("w1:p2").slice(0, 2)).toEqual(["Öffnen", "Daneben öffnen"]);
  expect(items("w1:p1")).not.toContain("Daneben öffnen");
  t.H.splitOpen("w1:p2"); await tick();
  expect(items("w1:p2")).toContain("Seiten tauschen");
  const saved = t.w.localStorage.getItem("herdr:splits");
  await t.end();
  // Neues Fenster nach dem Aufwecken: die Seite findet ihren Agent über die Sitzung
  const u = await start([1440, 900], [L[0], { ...L[1], id: "w1:p9" }], w => w.localStorage.setItem("herdr:splits", saved));
  u.H.openAgent("w1:p1"); await tick();
  expect(u.seen()).toEqual(["w1:p1*", "w1:p9"]);
  await u.end();
});

test("Teilen: Reiter in eine Hälfte des Chats ziehen, die Reihenfolge der Reiter bleibt", async () => {
  const t = await start();
  t.H.openAgent("w1:p1"); await tick();
  const rect = (l: number, y: number, w: number, h: number) => ({ left: l, right: l + w, top: y, bottom: y + h, width: w, height: h });
  t.d.querySelector("#p-main").getBoundingClientRect = () => rect(400, 0, 1000, 900);
  t.d.querySelector("#agTabs").getBoundingClientRect = () => rect(400, 44, 1000, 42);
  const fire = (n: string, el: any, x: number, y: number) => el.dispatchEvent(new t.w.PointerEvent(n, { bubbles: true, cancelable: true, pointerType: "mouse", pointerId: 1, button: 0, buttons: n === "pointerup" ? 0 : 1, clientX: x, clientY: y }));
  const drag = async (id: string, x: number) => { fire("pointerdown", t.d.querySelector('#agTabs [data-key="' + id + '"]'), 420, 60); fire("pointermove", t.d.body, 440, 60); fire("pointermove", t.d.body, x, 400); };
  await drag("w1:p3", 1300);
  expect(t.d.querySelector(".splitdrop").textContent).toBe("Rechts öffnen");
  fire("pointermove", t.d.body, 500, 400);
  expect(t.d.querySelector(".splitdrop").textContent).toBe("Links öffnen");
  fire("pointerup", t.d.body, 500, 400); await tick();
  expect(t.d.querySelector(".splitdrop")).toBeNull();
  expect(t.d.getElementById("app").classList.contains("noframe")).toBe(false);
  expect(t.seen()).toEqual(["w1:p3*", "w1:p1"]);
  expect([...t.d.querySelectorAll("#agTabs .agtab")].map((x: any) => x.dataset.key)).toEqual(["w1:p1", "w1:p2", "w1:p3"]);
  await t.end();
});

test("Teilen: am Handy und quer nicht angeboten, am Tablet schon; Platz schaffen Aktivität und Liste nur für die Dauer", async () => {
  for (const [w, h, on] of [[390, 844, false], [844, 390, false], [768, 1024, true], [1024, 768, true]] as [number, number, boolean][]) {
    const t = await start([w, h]);
    t.H.openAgent("w1:p1"); await tick();
    expect(!!t.d.querySelector("[data-split-toggle]")).toBe(on);
    t.H.splitOpen("w1:p2"); await tick();
    expect(t.on()).toBe(on);
    expect(!!t.d.querySelector("#splitBox")).toBe(on);
    expect(t.H.state.agent).toBe(on ? "w1:p2" : "w1:p1");
    await t.end();
  }
  const t = await start([1180, 820]), app = t.d.getElementById("app");
  t.H.openAgent("w1:p1"); await tick();
  expect(app.dataset.list).toBe("open");
  t.H.splitOpen("w1:p2"); await tick();
  expect(app.dataset.list).toBe("closed");
  t.H.togglePane("list"); expect(app.dataset.list).toBe("open");
  t.H.togglePane("list"); expect(app.dataset.list).toBe("closed");
  t.H.splitClose(); await tick();
  expect(app.dataset.list).toBe("open");
  await t.end();
});

// Der Rahmen einer Seite, mit nachgestellter App außen
async function inner(want: string, agents = L) {
  const out: any[] = [], drafts: any = { "w1:p2": "Schon getippt" };
  const say = (n: string) => (...a: any[]) => { out.push([n, ...a]); };
  const up: any = { drafts, imgs: {}, seenDone: {}, autoRead: {}, state: { agent: want }, isDesk: () => true, splitWant: () => want, splitSpot: () => null, splitZoomed: () => false, splitShows: () => true };
  for (const n of ["openAgent", "setTab", "openShell", "openCosts", "splitFocus", "splitZoom", "splitClose", "splitReady", "draftMarks", "halte", "losgelassen", "togglePane"]) up[n] = say(n);
  const w = await boot(x => {
    screen(470, 800)(x); x.document.documentElement.classList.add("embed");
    Object.defineProperty(x, "parent", { value: { HerdrApp: up }, configurable: true });
  }, "/?split=b") as any;
  const push = async (l: any[], x: any = {}) => { FakeWS.last!.push({ type: "state", data: { ...STATE, shells: [], agents: l, ...x } }); await tick(); };
  await push(agents);
  return { w, d: w.document as any, H: w.HerdrApp, up, out, push, end: async () => { await w.happyDOM.abort(); w.close(); } };
}

for (const id of ["w1:p1", "w1:p2", "w1:p3"]) test("Seite: zeigt und bedient nur ihren Agent (" + L.find(a => a.id === id)!.kind + ")", async () => {
  const t = await inner(id);
  expect(t.H.state.agent).toBe(id);
  expect(t.d.querySelector(".splitwho b").textContent).toBe(L.find(a => a.id === id)!.title);
  expect(t.d.querySelector("#agTabs")).toBeNull();
  expect(t.d.querySelectorAll("#listBody .card").length).toBe(0);
  const ta = t.d.getElementById("msg");
  expect(ta.value).toBe(id === "w1:p2" ? "Schon getippt" : "");
  calls.length = 0;
  ta.value = "Nur für " + id; ta.dispatchEvent(new t.w.Event("input", { bubbles: true }));
  // Dasselbe Objekt wie außen: keine Seite überschreibt den Entwurf der anderen
  expect(t.up.drafts[id]).toBe("Nur für " + id);
  if (id !== "w1:p2") expect(t.up.drafts["w1:p2"]).toBe("Schon getippt");
  t.d.querySelector("[data-send]").click();
  const sent = await until(() => calls.filter(c => c.p.endsWith("/prompt")).length ? calls.filter(c => c.p.endsWith("/prompt")) : null) as any[];
  expect(sent.map(c => c.p)).toEqual(["/api/agents/" + id + "/prompt"]);
  await t.end();
});

test("Seite: springt nie auf einen anderen Agent, Navigation und Knöpfe gehen an die App außen", async () => {
  const t = await inner("w1:p1");
  await t.push([], { ok: false });
  expect(t.H.state.agent).toBe("w1:p1");
  expect(t.d.getElementById("msg")).not.toBeNull();
  await t.push(L);
  const ta = t.d.getElementById("msg"); ta.value = "Angefangen";
  await t.push(L.map(a => ({ ...a, ctx: 50, status: "working" })));
  expect(t.d.getElementById("msg")).toBe(ta);
  expect(ta.value).toBe("Angefangen");
  t.out.length = 0;
  t.H.openAgent("w1:p2"); t.H.setTab("settings"); t.H.goBack();
  expect(t.out).toEqual([["openAgent", "w1:p2"], ["setTab", "settings"]]);
  expect(t.H.state.agent).toBe("w1:p1");
  t.out.length = 0;
  t.d.querySelector("[data-split-zoom]").click(); t.d.querySelector("[data-split-close]").click();
  expect(t.out).toEqual([["splitFocus", "b"], ["splitZoom"], ["splitFocus", "b"], ["splitClose", "b"]]);
  expect(t.w.location.hash).toBe("");
  // Agent beendet: leer, kein fremder Chat
  await t.push(L.slice(1));
  expect(t.H.state.agent).toBeNull();
  expect(t.d.getElementById("msg")).toBeNull();
  await t.end();
});
