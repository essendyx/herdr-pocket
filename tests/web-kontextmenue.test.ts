// Web-Oberfläche: eigenes Kontextmenü (Rechtsklick am Rechner, langer Druck am Handy) und Kopieren-Knopf an Antworten
import { test, expect } from "bun:test";
import { eventually, boot, calls, fake, FakeWS, key, SLEEPER, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const items = (d: any) => [...d.querySelectorAll("#ctxHost [data-cm]")] as any[];
const labels = (d: any) => items(d).map(b => b.textContent);
const pick = (d: any, label: string) => items(d).find(b => b.textContent === label);
const rightClick = (w: any, el: any, o: any = {}) => {
  const ev = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100, ...o });
  el.dispatchEvent(ev);
  return ev;
};
const withClipboard = (box: { v: string }) => (win: any) => {
  Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { box.v = v; } } });
};
const FEED = [{ t: "user", v: "Bau das Menü" }, { t: "text", v: "Erledigt, **fertig**.\n\n```\nbun test\n```" }, { t: "bash", cmd: "git status", out: "sauber", at: 1 }];

test("Antwort: Kopieren-Knopf und Rechtsklick kopieren den Text der Antwort, Code einzeln", async () => {
  fake.quickFeed = FEED;
  const box = { v: "" };
  try {
    const w = await boot(withClipboard(box)); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelector("#feedScroll .msg-text[data-qk]"));
    const msg = d.querySelector("#feedScroll .msg-text[data-qk]") as any;
    // Sichtbarer Knopf an der Antwort
    (msg.querySelector("[data-copymsg]") as any).click();
    await sleep(20);
    await eventually(() => {
      expect(box.v).toBe(FEED[1].v);
      expect(d.getElementById("toast")!.textContent).toBe("Antwort kopiert");
    });
    // Rechtsklick auf die Antwort
    box.v = "";
    const ev = rightClick(w, msg.querySelector("strong"));
    expect(ev.defaultPrevented).toBe(true);
    expect(labels(d)).toEqual(["Antwort kopieren", "Zitieren und antworten"]);
    pick(d, "Antwort kopieren").click();
    await sleep(20);
    await eventually(() => {
      expect(box.v).toBe(FEED[1].v);
      expect(d.querySelector("#ctxHost .ctxmenu")).toBeNull();
    });
    // Im Codeblock zuerst der Code, darunter die Antwort
    rightClick(w, msg.querySelector(".codewrap code"));
    expect(labels(d).slice(0, 2)).toEqual(["Code kopieren", "Antwort kopieren"]);
    expect(d.querySelectorAll("#ctxHost .ctxsep").length).toBe(1);
    pick(d, "Code kopieren").click();
    await sleep(20);
    await eventually(() => expect(box.v).toBe("bun test"));
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
});

test("Eigene Nachricht und Befehl: kopieren und wieder ins Eingabefeld", async () => {
  fake.quickFeed = FEED;
  const box = { v: "" };
  try {
    const w = await boot(withClipboard(box)); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelector("#feedScroll .msg-user"));
    const mine = d.querySelector("#feedScroll .msg-user") as any;
    rightClick(w, mine);
    expect(labels(d).slice(0, 2)).toEqual(["Nachricht kopieren", "Wieder ins Eingabefeld"]);
    pick(d, "Nachricht kopieren").click();
    await sleep(20);
    await eventually(() => expect(box.v).toBe("Bau das Menü"));
    rightClick(w, mine);
    pick(d, "Wieder ins Eingabefeld").click();
    expect((d.getElementById("msg") as any).value).toBe("Bau das Menü");
    rightClick(w, d.querySelector("#feedScroll .msg-bash .bash-cmd"));
    expect(labels(d)).toEqual(["Befehl kopieren", "Ausgabe kopieren", "Befehl ins Eingabefeld"]);
    pick(d, "Ausgabe kopieren").click();
    await sleep(20);
    await eventually(() => expect(box.v).toBe("sauber"));
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
});

test("Antwortknopf: Rechtsklick übernimmt den Text ins Eingabefeld, kopiert oder sendet sofort", async () => {
  fake.quickFeed = [{ t: "user", v: "Los" }, { t: "text", v: "Soll ich deployen?", opts: [{ label: "Ja", text: "Ja, deploye auf Staging." }, { label: "Nein", text: "Nein, noch nicht deployen." }] }, { t: "user", v: "Moment" }];
  const box = { v: "" };
  try {
    const w = await boot(withClipboard(box)); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    const btn = await until(() => d.querySelector('#feedScroll [data-quick="Ja, deploye auf Staging."]') as any);
    rightClick(w, btn);
    expect(labels(d)).toEqual(["Ins Eingabefeld übernehmen", "Text kopieren", "Sofort senden"]);
    // Nur Aufrufe ab hier zählen, Nachzügler aus dem Laden stören sonst
    calls.length = 0;
    pick(d, "Ins Eingabefeld übernehmen").click();
    // Ältere Antwort: mit Verweis auf sie, wie beim Antippen
    expect((d.getElementById("msg") as any).value).toBe("> Soll ich deployen?\n\nJa, deploye auf Staging.");
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    rightClick(w, btn);
    pick(d, "Text kopieren").click();
    await sleep(20);
    await eventually(() => expect(box.v).toBe("> Soll ich deployen?\n\nJa, deploye auf Staging."));
    calls.length = 0;
    rightClick(w, d.querySelector('#feedScroll [data-quick="Nein, noch nicht deployen."]'));
    pick(d, "Sofort senden").click();
    await until(() => calls.find(c => c.p.endsWith("/prompt")));
    expect(calls.find(c => c.p.endsWith("/prompt"))!.body.text).toBe("> Soll ich deployen?\n\nNein, noch nicht deployen.");
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
});

test("Karte in der Liste: Rechtsklick bietet die Aktionen des Agents, Stummschalten geht an den Server", async () => {
  const box = { v: "" };
  const w = await boot(withClipboard(box)); const d = w.document;
  const card = d.querySelector('.card[data-card="w1:p2"]') as any;
  rightClick(w, card.querySelector(".title"));
  const l = labels(d);
  expect(l[0]).toBe("Öffnen");
  for (const x of ["Stoppen", "Mitteilungen aus", "Kopieren …", "Agent beenden"]) expect(l).toContain(x);
  // Arbeitet gerade: schlafen legen und neue Anfrage gibt es nicht
  expect(l).not.toContain("Schlafen legen");
  expect(l).not.toContain("Neue Anfrage (Verlauf leeren)");
  // Angeheftete Agents gibt es nicht mehr
  expect(l).not.toContain("Anheften");
  expect(pick(d, "Agent beenden").className).toBe("danger");
  calls.length = 0;
  pick(d, "Mitteilungen aus").click();
  await until(() => calls.find(c => c.p === "/api/agents/w1:p2/mute"));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/mute")!.body).toEqual({ muted: true });
  rightClick(w, card);
  pick(d, "Kopieren …").click();
  expect(labels(d)).toEqual(["Verlauf als Markdown kopieren", "Ordner kopieren", "Sitzungs-ID kopieren"]);
  pick(d, "Ordner kopieren").click();
  await sleep(20);
  await eventually(() => expect(box.v).toBe("/home/alex/src/idlegame"));
  // Projekt und Shell (Shells stehen im Projekt)
  (d.querySelector('#rail [data-tab="projects"]') as any).click();
  const space = await until(() => d.querySelector('.space[data-project="/home/alex/src/ideen"]')) as any;
  rightClick(w, space);
  expect(labels(d)).toContain("Ordner kopieren");
  pick(d, "Öffnen").click();
  const shell = await until(() => d.querySelector(".shell"));
  rightClick(w, shell);
  expect(labels(d)).toEqual(["Öffnen", "Agent hier starten", "Ordner kopieren", "Shell schließen"]);
  await w.happyDOM.abort(); w.close();
});

test("Bedienung: Pfeiltasten und Escape, Klick daneben schließt, Eingabefelder behalten das Menü des Browsers", async () => {
  const w = await boot(); const d = w.document;
  const card = d.querySelector('.card[data-card="w1:p2"]') as any;
  rightClick(w, card);
  const menu = d.querySelector("#ctxHost .ctxmenu") as any;
  expect(menu.getAttribute("role")).toBe("menu");
  key(w, menu, "ArrowDown");
  expect(d.activeElement).toBe(items(d)[0]);
  key(w, d.activeElement, "ArrowUp");
  expect(d.activeElement).toBe(items(d)[items(d).length - 1]);
  key(w, d.activeElement, "Escape");
  expect(d.querySelector("#ctxHost .ctxmenu")).toBeNull();
  // Klick daneben
  rightClick(w, card);
  expect(d.querySelector("#ctxHost .ctxmenu")).not.toBeNull();
  d.body.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
  expect(d.querySelector("#ctxHost .ctxmenu")).toBeNull();
  // Suchfeld: Einfügen und Rechtschreibung kommen vom Browser
  const ev = rightClick(w, d.querySelector(".search input"));
  expect(ev.defaultPrevented).toBe(false);
  expect(d.querySelector("#ctxHost .ctxmenu")).toBeNull();
  // Umschalt+Rechtsklick lässt das Menü des Browsers durch
  expect(rightClick(w, card, { shiftKey: true, button: 2 }).defaultPrevented).toBe(false);
  // Freie Fläche: das Allgemeine
  rightClick(w, d.getElementById("listScroll"));
  expect(labels(d)).toEqual(["Neuer Agent", "Einstellungen", "Neu laden"]);
  await w.happyDOM.abort(); w.close();
});

test("Handy: langer Druck auf eine Karte öffnet das Menü als Sheet und löst keinen Klick aus, Wischen bricht ab", async () => {
  const w = await boot(); const d = w.document;
  const hit = d.querySelector('.card[data-card="w1:p2"] .cardhit') as any;
  const pe = (type: string, o: any = {}) => new (w as any).PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 1, clientX: 50, clientY: 50, ...o });
  // Wischen: kein Menü
  hit.dispatchEvent(pe("pointerdown"));
  hit.dispatchEvent(pe("pointermove", { clientY: 90 }));
  await sleep(620);
  await eventually(() => expect(d.querySelector("#sheetHost .sheet")).toBeNull());
  hit.dispatchEvent(pe("pointerup"));
  // Halten: Sheet mit denselben Aktionen
  hit.dispatchEvent(pe("pointerdown"));
  await sleep(620);
  const sheet = d.querySelector("#sheetHost .sheet") as any;
  expect(sheet.querySelector("h2").textContent).toBe("idlegame");
  expect(sheet.textContent).toContain("Mitteilungen aus");
  expect(d.querySelector("#ctxHost .ctxmenu")).toBeNull();
  hit.dispatchEvent(pe("pointerup"));
  hit.click();
  await sleep(30);
  // Der Klick nach dem Loslassen öffnet den Agent nicht und schließt das Sheet nicht
  expect(d.querySelector("#sheetHost .sheet")).not.toBeNull();
  expect(d.getElementById("msg")).toBeNull();
  // Antworten bleiben markierbar: dort kein Menü per langem Druck
  d.querySelector("#sheetHost")!.innerHTML = "";
  await sleep(450);
  hit.click();
  await until(() => d.querySelector("#feedScroll"));
  await w.happyDOM.abort(); w.close();
});

test("Eingabefeld leeren mit Rückgängig, Knopf „Zum Neuesten“ zunächst verborgen", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await until(() => d.getElementById("msg"));
  const ta = d.getElementById("msg") as any;
  expect((d.querySelector("[data-tobottom]") as any).hidden).toBe(true);
  ta.value = "Langer Entwurf";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  await sleep(20);
  (d.querySelector("[data-clear-msg]") as any).click();
  expect(ta.value).toBe("");
  expect((d.getElementById("undo") as any).hidden).toBe(false);
  expect(d.getElementById("undoText")!.textContent).toBe("Eingabe geleert");
  (d.getElementById("undoBtn") as any).click();
  await sleep(20);
  await eventually(() => expect((d.getElementById("msg") as any).value).toBe("Langer Entwurf"));
  await w.happyDOM.abort(); w.close();
});

test("Shell schließen fragt erst nach", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector('#rail [data-tab="projects"]') as any).click();
  ((await until(() => d.querySelector('.space[data-project="/home/alex/src/ideen"]'))) as any).click();
  const btn = (await until(() => d.querySelector("[data-close-shell]"))) as any;
  calls.length = 0;
  btn.click();
  await sleep(30);
  await eventually(() => {
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Shell schließen?");
    expect(calls.some(c => c.m === "DELETE")).toBe(false);
  });
  ([...d.querySelectorAll("#sheetHost button")] as any[]).find(b => b.textContent === "Shell schließen").click();
  await until(() => calls.find(c => c.m === "DELETE" && c.p === "/api/panes/w1:p5"));
  await w.happyDOM.abort(); w.close();
});

test("Namen mit KI neu setzen: Eintrag im Kontextmenü und im Umbenennen-Dialog, nicht solange der Agent arbeitet", async () => {
  const w = await boot(); const d = w.document;
  const card = () => d.querySelector('.card[data-card="w1:p2"]') as any;
  const push = async (patch: any) => { FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(x => x.id === "w1:p2" ? { ...x, kind: "claude", ...patch } : x) } }); await sleep(60); };
  // Arbeitet: Hinweis, kein Aufruf
  await push({});
  calls.length = 0;
  rightClick(w, card());
  pick(d, "Namen mit KI neu setzen").click();
  await sleep(40);
  await eventually(() => {
    expect(d.getElementById("toast")!.textContent).toBe("Geht nur, wenn der Agent nicht arbeitet");
    expect(calls.some(c => c.p.endsWith("/rename-ai"))).toBe(false);
  });
  // Frei: der Server bildet den Namen und setzt ihn
  await push({ status: "idle" });
  rightClick(w, card());
  pick(d, "Namen mit KI neu setzen").click();
  expect(d.getElementById("toast")!.textContent).toBe("Die KI sucht einen Namen …");
  await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/rename-ai"));
  await until(() => d.getElementById("toast")!.textContent!.startsWith("Umbenannt"));
  // Auch im Dialog Umbenennen
  rightClick(w, card());
  pick(d, "Umbenennen").click();
  await sleep(30);
  calls.length = 0;
  ([...d.querySelectorAll("#sheetHost button")] as any[]).find(b => b.textContent === "Namen mit KI neu setzen").click();
  await until(() => calls.find(c => c.p === "/api/agents/w1:p2/rename-ai"));
  expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Karte in der Liste: untätiger Agent bietet im Menü die neue Anfrage, mit Rückfrage vor dem Senden", async () => {
  const w = await boot(); const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((a: any) => a.id === "w1:p2" ? { ...a, kind: "codex", status: "idle" } : a) } });
  await until(() => d.querySelector('.card[data-card="w1:p2"] [data-newchat]'));
  rightClick(w, d.querySelector('.card[data-card="w1:p2"]'));
  expect(labels(d)).toContain("Neue Anfrage (Verlauf leeren)");
  calls.length = 0;
  pick(d, "Neue Anfrage (Verlauf leeren)").click();
  await until(() => d.querySelector("#sheetHost h2"));
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Neue Anfrage?");
  // Nennt den Agent, der hier läuft, nicht fest Claude
  expect(d.querySelector("#sheetHost .hint")!.textContent).toContain("Codex fängt im selben Ordner neu an");
  expect(calls.some(c => c.p.endsWith("/newchat"))).toBe(false);
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Verlauf leeren") as any).click();
  await until(() => calls.find(c => c.p === "/api/agents/w1:p2/newchat"));
  // Der wartende Agent bietet es nicht
  rightClick(w, d.querySelector('.card[data-card="w1:p1"]'));
  expect(labels(d)).not.toContain("Neue Anfrage (Verlauf leeren)");
  await w.happyDOM.abort(); w.close();
});

const Z2 = { ...SLEEPER, sessionId: "s8", title: "Zweite Sitzung" };
const ANDERE = { ...SLEEPER, sessionId: "s7", cwd: "/home/alex/src/neu", project: "neu", title: "Anderes Projekt" };
test("Sammelkarte nur mit Schlafenden: alle auf einmal entfernen, mit Rückfrage, andere Projekte bleiben", async () => {
  const w = await boot(); const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [SLEEPER, Z2, ANDERE] } });
  const card = await until(() => d.querySelector(".card.sleeping .pcount")?.closest(".card")) as any;
  calls.length = 0;
  rightClick(w, card);
  expect(labels(d)).not.toContain("Aus der Liste entfernen");
  pick(d, "Alle schlafenden entfernen").click();
  await until(() => d.querySelector("#sheetHost h2"));
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("2 schlafende Agents entfernen?");
  for (const t of ["Alte Sitzung", "Zweite Sitzung"]) expect(d.querySelector("#sheetHost .hint")!.textContent).toContain(t);
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  ([...d.querySelectorAll("#sheetHost button")] as any[]).find(b => b.textContent === "Alle entfernen").click();
  await eventually(() => expect(calls.filter(c => c.m === "DELETE").map(c => c.p).sort()).toEqual(["/api/sleeping/s8", "/api/sleeping/s9"]));
  expect(calls.some(c => c.p.endsWith("/wake"))).toBe(false);
  // Einzelne Karte: wie bisher, ohne den Eintrag für alle
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [ANDERE] } });
  rightClick(w, await until(() => d.querySelector('.card[data-card="zz:s7"]')));
  expect(labels(d)).toContain("Aus der Liste entfernen");
  expect(labels(d)).not.toContain("Alle schlafenden entfernen");
  await w.happyDOM.abort(); w.close();
});

test("Sammelkarte mit laufendem Agent: schlafende entfernen steht auch in dessen Menü", async () => {
  const w = await boot(); const d = w.document;
  const cwd = "/home/alex/src/idlegame", a = { ...SLEEPER, cwd, project: "idlegame" }, b = { ...Z2, cwd, project: "idlegame" };
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [a, b] } });
  const card = await until(() => d.querySelector('.card[data-card="w1:p2"] .pcount')?.closest(".card")) as any;
  rightClick(w, card);
  expect(labels(d)).toContain("Alle schlafenden entfernen");
  expect(labels(d)).toContain("Agent beenden");
  // Nur einer schläft: eigener Wortlaut und die gewohnte Rückfrage
  FakeWS.last!.push({ type: "state", data: { ...STATE, sleeping: [a] } });
  await until(() => d.querySelector('.card[data-card="w1:p2"] .pcount')?.textContent === "2");
  rightClick(w, d.querySelector('.card[data-card="w1:p2"]'));
  pick(d, "Schlafenden Agent entfernen").click();
  await until(() => d.querySelector("#sheetHost h2"));
  expect(d.querySelector("#sheetHost .hint")!.textContent).toContain("Alte Sitzung");
  await w.happyDOM.abort(); w.close();
});
