// Web-Oberfläche: Vorhaben: Plan-Karte und Stand-Karte im Chat des Leitagents, Zeile "Teil von" im Chat eines Teilagents.
// Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { join } from "path";
import { eventually, boot, calls, fake, FakeWS, STATE, tick, until, useWebServer, WEB } from "./helpers/web.ts";

useWebServer();

const task = (id: string, o: any = {}) => ({ id, project: "idlegame", kind: "claude", task: "Aufgabe " + id, state: "proposed", ...o });
const plan = (o: any = {}) => ({ id: "m1", lead: "w1:p2", project: "idlegame", goal: "Login bauen", state: "open", awaiting: true, cost: null,
  tasks: [task("t1", { title: "Maske", model: "sonnet" }), task("t2", { project: "smarthome", kind: "codex" }), task("t3", { autonomous: true, branch: "feat/api", task: "Langer Text " + "x".repeat(200) })], ...o });

// Läuft mit einem Zustand, in dem w1:p2 der Leitagent (und w1:p1 sein Teilagent) ist; stellt alles danach zurück
async function mit(missions: any[], fn: (w: any, d: Document) => Promise<void>, opts: { child?: boolean } = {}) {
  const st = STATE as any, [a1, a2] = st.agents, was = [{ ...a1 }, { ...a2 }];
  try {
    Object.assign(a2, { lead: true, status: "idle" });
    Object.assign(a1, { status: "idle", dialog: null, parent: "w1:p2", task: "t1", origin: "lead" });
    st.missions = missions;
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="' + (opts.child ? "w1:p1" : "w1:p2") + '"]') as any).click();
    await tick(80);
    try { await fn(w, d); } finally { await w.happyDOM.abort(); w.close(); }
  } finally {
    delete st.missions; fake.missionReply = undefined; fake.missionDelay = 0;
    Object.keys(a1).forEach(k => delete a1[k]); Object.keys(a2).forEach(k => delete a2[k]); Object.assign(a1, was[0]); Object.assign(a2, was[1]);
  }
}
const push = async (missions: any[]) => { FakeWS.last!.push({ type: "state", data: { ...STATE, missions } }); await tick(60); };
const q = (d: Document, s: string) => d.querySelector(s) as any;
const decides = () => calls.filter(c => c.p === "/api/missions/m1/decide");

test("Plan-Karte: alle angehakt, Abwählen ändert die Zahl am Knopf, Freigeben schickt Auswahl und Hinweis", async () => {
  await mit([plan()], async (_w, d) => {
    const card = q(d, ".feed .vhcard");
    expect(card.textContent).toContain("Login bauen");
    const ticks = [...d.querySelectorAll("[data-vh-tick]")] as any[];
    expect(ticks.map(t => [t.dataset.vhTick, t.checked])).toEqual([["t1", true], ["t2", true], ["t3", true]]);
    expect(q(d, "[data-vh-go]").textContent).toBe("3 freigeben");
    // Projekt, Art und Modell, Marke und Branch
    expect(card.textContent).toContain("Maske");
    expect(card.textContent).toContain("Codex");
    expect(card.textContent).toContain("Sonnet");
    expect(card.querySelector(".automark")!.textContent).toBe("Autonom");
    expect(card.textContent).toContain("feat/api");
    // Beschriftung für Screenreader: Haken und Hinweisfeld
    expect(ticks[0].closest("label") || d.querySelector('label[for="' + ticks[0].id + '"]') || ticks[0].getAttribute("aria-labelledby")).toBeTruthy();
    expect(d.querySelector('label[for="' + q(d, "[data-vh-note]").id + '"]')!.textContent).toBe("Hinweis an den Leitagent (optional)");
    ticks[1].checked = false; ticks[1].dispatchEvent(new (d.defaultView as any).Event("change", { bubbles: true }));
    expect(q(d, "[data-vh-go]").textContent).toBe("2 freigeben");
    const note = q(d, "[data-vh-note]"); note.value = "ohne Deployment"; note.dispatchEvent(new (d.defaultView as any).Event("input", { bubbles: true }));
    q(d, "[data-vh-go]").click();
    const c = await until(() => decides()[0]);
    // shown: was die Karte zeigt, damit der Server einen inzwischen geänderten Plan ablehnt
    expect(c.body).toEqual({ approve: ["t1", "t3"], note: "ohne Deployment", shown: ["t1", "t2", "t3"] });
  });
});

test("Plan-Karte: ohne Haken ist Freigeben gesperrt, Ablehnen schickt eine leere Auswahl", async () => {
  calls.length = 0;
  await mit([plan()], async (w, d) => {
    for (const t of [...d.querySelectorAll("[data-vh-tick]")] as any[]) { t.checked = false; t.dispatchEvent(new (w as any).Event("change", { bubbles: true })); }
    expect(q(d, "[data-vh-go]").disabled).toBe(true);
    expect(q(d, "[data-vh-go]").textContent).toBe("Freigeben");
    const note = q(d, "[data-vh-note]"); note.value = "zu groß"; note.dispatchEvent(new (w as any).Event("input", { bubbles: true }));
    q(d, "[data-vh-no]").click();
    const c = await until(() => decides()[0]);
    expect(c.body).toEqual({ approve: [], note: "zu groß", shown: ["t1", "t2", "t3"] });
  });
});

test("Stand-Karte: Zustände in Worten, Tipp öffnet den Teilagent, Alle stoppen fragt nach", async () => {
  calls.length = 0;
  const m = { ...plan({ awaiting: false, cost: 1.5 }), tasks: [
    task("t1", { state: "approved" }), task("t2", { state: "running", agent: "w1:p1", status: "working" }),
    task("t3", { state: "running", agent: "w1:p1", status: "blocked" }), task("t4", { state: "done" }), task("t5", { state: "ended" }), task("t6", { state: "dropped" }), task("t7", { state: "running", agent: "w1:p1", status: "done" })] };
  await mit([m], async (_w, d) => {
    expect(d.querySelector("[data-vh-tick]")).toBeNull();
    const rows = [...d.querySelectorAll(".vhcard .vhrow")].map(r => r.querySelector(".vhstate")!.textContent);
    expect(rows).toEqual(["freigegeben", "läuft", "wartet auf dich", "fertig", "beendet", "abgelehnt", "fertig"]);
    expect(q(d, ".vhcard").textContent).toContain("1,50");
    (d.querySelectorAll(".vhrow[data-vh-open]")[0] as any).click();
    await tick(60);
    await eventually(() => expect(q(d, '#agTabs [aria-selected="true"] .agt').textContent).toBe("Firmware-Update"));
  });
  await mit([m], async (_w, d) => {
    q(d, "[data-vh-stop]").click();
    expect(calls.some(c => c.p.endsWith("/stop"))).toBe(false);
    expect(q(d, "#sheetHost .sheet")).not.toBeNull();
    q(d, "#sheetHost [data-act].danger").click();
    const c = await until(() => calls.find(x => x.p === "/api/missions/m1/stop"));
    expect(c.m).toBe("POST");
  });
});

test("Stand-Karte: ohne bekannte Kosten keine Summe; Plan mit schon laufenden Teilaufgaben zeigt beides", async () => {
  const m = plan({ tasks: [task("t1", { state: "running", agent: "w1:p1", status: "working" }), task("t2"), task("t3")] });
  await mit([m], async (_w, d) => {
    expect([...d.querySelectorAll("[data-vh-tick]")].map((t: any) => t.dataset.vhTick)).toEqual(["t2", "t3"]);
    expect(q(d, "[data-vh-go]").textContent).toBe("2 freigeben");
    expect([...d.querySelectorAll(".vhrow")].map(r => r.textContent)).toEqual([expect.stringContaining("läuft")]);
    expect(q(d, ".vhcard").textContent).not.toContain("Kosten");
  });
});

test("Aufgabentext wird als Text eingesetzt, nie als HTML", async () => {
  const bad = "<img src=x onerror=alert(1)>";
  const m = plan({ goal: bad, tasks: [task("t1", { task: bad, title: bad, project: bad, model: bad, branch: bad, autonomous: true }), task("t2", { state: "running", task: bad, title: bad })] });
  await mit([m], async (_w, d) => {
    const card = q(d, ".vhcard");
    expect(card.querySelector("img")).toBeNull();
    expect(card.textContent).toContain(bad);
  });
});

test("Chat eines Teilagents: Zeile Teil von mit Tipp zum Leitagent; ohne Vorhaben keine Zeile", async () => {
  await mit([plan()], async (_w, d) => {
    const line = q(d, ".vhparent");
    expect(line.textContent).toBe("Teil von: Login bauen");
    line.click(); await tick(60);
    expect(q(d, '#agTabs [aria-selected="true"] .agt').textContent).toBe("Prio 1");
    expect(d.querySelector(".vhcard")).not.toBeNull();
  }, { child: true });
  await mit([], async (_w, d) => { expect(d.querySelector(".vhparent")).toBeNull(); }, { child: true });
});

test("Zustandsmeldungen lassen Haken, Hinweis, Fokus und aufgeklappten Text stehen; ein neuer Plan beginnt neu", async () => {
  await mit([plan()], async (w, d) => {
    const ev = (el: any, t: string) => el.dispatchEvent(new (w as any).Event(t, { bubbles: true }));
    const t2 = q(d, '[data-vh-tick="t2"]'); t2.checked = false; ev(t2, "change");
    const note = q(d, "[data-vh-note]"); note.focus(); note.value = "bitte vorsichtig"; ev(note, "input");
    q(d, '[data-vh-more="t3"]').click();
    expect(q(d, '[data-vh-task="t3"]').classList.contains("open")).toBe(true);
    const form = q(d, ".vhform");
    // Gleicher Plan, anderes Drumherum (Kosten, anderer Agent-Zustand)
    await push([plan({ cost: 2 })]);
    expect(q(d, ".vhform")).toBe(form);
    expect(q(d, '[data-vh-tick="t2"]').checked).toBe(false);
    expect(q(d, "[data-vh-note]").value).toBe("bitte vorsichtig");
    expect(d.activeElement).toBe(q(d, "[data-vh-note]"));
    expect(q(d, '[data-vh-task="t3"]').classList.contains("open")).toBe(true);
    expect(q(d, "[data-vh-go]").textContent).toBe("2 freigeben");
    // Der Leitagent wechselt den Status: der Chat zeichnet neu (feedParts, chunks), die Karte muss dasselbe Element bleiben
    FakeWS.last!.push({ type: "state", data: { ...STATE, missions: [plan()], agents: (STATE as any).agents.map((x: any) => x.id === "w1:p2" ? { ...x, status: "done" } : x) } });
    await tick(80);
    await eventually(() => {
      expect(q(d, ".vhform")).toBe(form);
      expect(d.activeElement).toBe(q(d, "[data-vh-note]"));
      expect(q(d, "[data-vh-note]").value).toBe("bitte vorsichtig");
    });
    expect(q(d, '[data-vh-tick="t2"]').checked).toBe(false);
    expect(q(d, '[data-vh-task="t3"]').classList.contains("open")).toBe(true);
    // Eine Teilaufgabe läuft schon, der Plan (die vorgeschlagenen) bleibt gleich: Stand erscheint, Eingaben bleiben
    await push([plan({ tasks: [task("t0", { state: "running", agent: "w1:p1", status: "working" }), task("t1", { title: "Maske", model: "sonnet" }), task("t2", { project: "smarthome", kind: "codex" }), task("t3", { autonomous: true, branch: "feat/api" })] })]);
    expect(q(d, "[data-vh-note]").value).toBe("bitte vorsichtig");
    expect(q(d, '[data-vh-tick="t2"]').checked).toBe(false);
    expect(d.querySelectorAll(".vhrow").length).toBe(1);
    // Anderer Plan (andere Menge vorgeschlagener Aufgaben): neu, alles angehakt, Hinweis leer
    await push([plan({ tasks: [task("t1"), task("t2"), task("t4")] })]);
    expect([...d.querySelectorAll("[data-vh-tick]")].map((t: any) => [t.dataset.vhTick, t.checked])).toEqual([["t1", true], ["t2", true], ["t4", true]]);
    expect(q(d, "[data-vh-note]").value).toBe("");
  });
});

test("Doppeltes Absenden: nach dem Tippen sind die Knöpfe gesperrt, bis die Antwort da ist", async () => {
  calls.length = 0; fake.missionDelay = 150;
  await mit([plan()], async (_w, d) => {
    q(d, "[data-vh-go]").click();
    expect(q(d, "[data-vh-go]").disabled).toBe(true);
    expect(q(d, "[data-vh-no]").disabled).toBe(true);
    q(d, "[data-vh-go]").click(); q(d, "[data-vh-no]").click();
    await until(() => decides().length);
    await tick(250);
    await eventually(() => expect(decides().length).toBe(1));
  });
});

test("Fehler vom Server (409, Plan geändert): Hinweis als Toast, Karte bleibt bedienbar", async () => {
  calls.length = 0; fake.missionReply = { status: 409, body: { error: "Der Plan hat sich geändert, bitte neu ansehen" } };
  await mit([plan()], async (_w, d) => {
    q(d, "[data-vh-go]").click();
    await until(() => decides().length);
    await until(() => q(d, "#toast").textContent.includes("Der Plan hat sich geändert"));
    await until(() => !q(d, "[data-vh-go]").disabled);
    expect(q(d, "[data-vh-no]").disabled).toBe(false);
    expect([...d.querySelectorAll("[data-vh-tick]")].every((t: any) => t.checked)).toBe(true);
  });
});

test("englische Oberfläche: alle Texte der Karte sind übersetzt", async () => {
  fake.LANG = "en";
  try {
    const m = { ...plan(), tasks: [...plan().tasks, task("t4", { state: "running", agent: "w1:p1", status: "blocked" }), task("t5", { state: "done" })], cost: 0.5 };
    await mit([m], async (w, d) => {
      (w as any).I18N.apply();
      const text = q(d, ".vhcard").textContent as string;
      for (const de of ["Hinweis an den Leitagent", "freigeben", "Ablehnen", "wartet auf dich", "fertig", "Alle stoppen", "Mehr", "Autonom ", "Kosten"]) expect(text).not.toContain(de);
      expect(text).toContain("Approve 3"); expect(text).toContain("Autonomous"); expect(text).toContain("Stop all");
      expect(q(d, "[data-vh-note]").id).toBeTruthy();
      expect(d.querySelector('label[for="' + q(d, "[data-vh-note]").id + '"]')!.textContent).toBe("Note for the lead agent (optional)");
      expect(text).toContain("waiting for you");
    });
    await mit([m], async (_w, d) => { expect(d.querySelector(".vhparent")!.textContent).toBe("Part of: Login bauen"); }, { child: true });
  } finally { fake.LANG = "de"; }
});

test("Karte entsperrt sich wieder, wenn der Plan nach dem Freigeben noch dasteht", async () => {
  calls.length = 0;
  await mit([plan()], async (w, d) => {
    (w as any).HerdrApp.vhUnlockMs = 100;
    q(d, "[data-vh-go]").click();
    await until(() => decides().length);
    expect(q(d, "[data-vh-go]").disabled).toBe(true);
    await until(() => !q(d, "[data-vh-go]").disabled, 1500);
    expect(q(d, "[data-vh-no]").disabled).toBe(false);
  });
});

test("Mehr: ohne Messmöglichkeit immer da, mit Messung genau bei gekürzten Texten, auch nach einem Neuaufbau", async () => {
  await mit([plan()], async (w, d) => {
    // happy-dom legt nichts aus (Höhe 0): lieber Mehr zeigen als still kürzen
    expect([...d.querySelectorAll("[data-vh-more]")].map((b: any) => b.hidden)).toEqual([false, false, false]);
    expect(d.querySelector('[data-vh-task="t1"] .vhtext')!.textContent).toBe("Aufgabe t1");
    // Messung nachgebaut: drei Zeilen sind 60 px hoch, gekürzt ist, was mehr als 60 px bräuchte (hier: über 40 Zeichen)
    const P = (w as any).HTMLElement.prototype;
    Object.defineProperty(P, "clientHeight", { configurable: true, get() { return this.classList.contains("vhtext") ? 60 : 0; } });
    Object.defineProperty(P, "scrollHeight", { configurable: true, get() { return this.classList.contains("vhtext") ? (this.textContent.length > 40 ? 120 : 40) : 0; } });
    await push([plan({ tasks: [task("t4"), task("t5", { task: "y".repeat(41) }), task("t6", { task: "kurz" })] })]);
    expect([...d.querySelectorAll("[data-vh-more]")].map((b: any) => b.dataset.vhMore + ":" + b.hidden)).toEqual(["t4:true", "t5:false", "t6:true"]);
    // Aufklappen und wieder zuklappen: Mehr bleibt bei dem gekürzten
    q(d, '[data-vh-more="t5"]').click(); q(d, '[data-vh-more="t5"]').click();
    expect(q(d, '[data-vh-more="t5"]').hidden).toBe(false);
  });
});

test("Modellname je Art: Codex zeigt sein Modell wie angegeben, nicht als Claude-Name", async () => {
  await mit([plan({ tasks: [task("t1", { kind: "codex", model: "sonnet" })] })], async (_w, d) => {
    expect(q(d, '[data-vh-task="t1"] .vhmeta').textContent).toContain("sonnet");
    expect(q(d, '[data-vh-task="t1"] .vhmeta').textContent).not.toContain("Sonnet");
  });
});

test("Alle stoppen: zweiter Tipp auf die Rückfrage schickt nur eine Anfrage", async () => {
  calls.length = 0; fake.missionDelay = 150;
  const m = { ...plan({ awaiting: false }), tasks: [task("t1", { state: "running", agent: "w1:p1", status: "working" })] };
  await mit([m], async (_w, d) => {
    q(d, "[data-vh-stop]").click();
    const b = q(d, "#sheetHost [data-act].danger"); b.click(); b.click();
    await tick(350);
    await eventually(() => expect(calls.filter(c => c.p === "/api/missions/m1/stop").length).toBe(1));
  });
});

test("Stand-Zeile: Titel und Zustand sind getrennte Elemente (.vhname, .vhstate), auf denen die Umbruch-Regeln im CSS beruhen", async () => {
  const m = { ...plan({ awaiting: false }), tasks: [task("t1", { state: "running", agent: "w1:p1", status: "working", title: "Sehr langer Titel ".repeat(10) })] };
  await mit([m], async (_w, d) => {
    const row = q(d, ".vhrow");
    expect([...row.children].map((c: any) => c.className.split(" ")[0])).toEqual(["vhname", "vhstate"]);
    expect(row.querySelector(".vhstate").textContent).toBe("läuft");
  });
  const css = await Bun.file(join(WEB, "app.css")).text();
  expect(css).toMatch(/\.vhcard \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  expect(css).toMatch(/\.vhname \{[^}]*min-width: 0/);
  expect(css).toMatch(/\.vhstate \{[^}]*flex: none/);
});

test("Plan zur Freigabe steht am Ende des Verlaufs (dort öffnet der Chat), der Stand nach der Entscheidung oben", async () => {
  await mit([plan()], async (_w, d) => {
    const feed = q(d, ".feed");
    const host = q(d, "[data-vh-host]");
    expect(host.dataset.vhAt).toBe("end");
    // Nach jeder Nachricht des Verlaufs (unter Last kommt der Verlauf etwas später)
    await until(() => feed.querySelectorAll(".msg-user, .msg-text").length > 0);
    const msgs = [...feed.querySelectorAll(".msg-user, .msg-text")];
    expect(q(d, "[data-vh-host]")).toBe(host);
    expect(msgs.every((m: any) => m.compareDocumentPosition(host) & 4)).toBe(true);
    // Schon gefüllt, wenn renderMain fertig ist (nicht erst in einem späteren Microtask)
    expect(host.querySelector(".vhform")).not.toBeNull();
    // Entschieden: die Stand-Karte steht oben über dem Verlauf
    await push([{ ...plan({ awaiting: false }), tasks: [task("t1", { state: "approved" })] }]);
    const top = q(d, "[data-vh-host]");
    expect(top.dataset.vhAt).toBe("top");
    expect(feed.firstElementChild).toBe(top);
    expect(top.querySelector(".vhstatus")).not.toBeNull();
  });
});

test("Neuer Vorschlag ersetzt das Formular: Hinweis, Knöpfe kurz gesperrt, ein Tipp in der Zeit schickt nichts", async () => {
  calls.length = 0;
  await mit([plan()], async (w, d) => {
    (w as any).HerdrApp.vhHoldMs = 150;
    const ev = (el: any, t: string) => el.dispatchEvent(new (w as any).Event(t, { bubbles: true }));
    const t2 = q(d, '[data-vh-tick="t2"]'); t2.checked = false; ev(t2, "change");
    expect(q(d, ".vhcard").textContent).not.toContain("Neuer Vorschlag");
    await push([plan({ tasks: [task("t4"), task("t5")] })]);
    expect(q(d, ".vhcard").textContent).toContain("Neuer Vorschlag");
    expect(q(d, "[data-vh-go]").disabled).toBe(true);
    expect(q(d, "[data-vh-no]").disabled).toBe(true);
    q(d, "[data-vh-go]").click(); q(d, "[data-vh-no]").click();
    await tick(30);
    await eventually(() => expect(decides().length).toBe(0));
    await until(() => !q(d, "[data-vh-go]").disabled, 1500);
    q(d, "[data-vh-go]").click();
    const c = await until(() => decides()[0]);
    expect(c.body).toEqual({ approve: ["t4", "t5"], note: "", shown: ["t4", "t5"] });
  });
});

test("Karte zeigt einen anderen Plan als der Zustand: Freigeben und Ablehnen schicken nichts", async () => {
  calls.length = 0;
  await mit([plan()], async (w, d) => {
    // Zustand schon neu, Karte noch nicht nachgeführt
    (w as any).HerdrApp.S.missions = [plan({ tasks: [task("t7")] })];
    q(d, "[data-vh-no]").click(); q(d, "[data-vh-go]").click();
    await tick(60);
    await eventually(() => expect(decides().length).toBe(0));
  });
});

test("Fehler beim Entscheiden lädt den Zustand neu", async () => {
  calls.length = 0; fake.missionReply = { status: 409, body: { error: "Der Plan hat sich geändert, bitte neu ansehen" } };
  await mit([plan()], async (w, d) => {
    let n = 0; (w as any).HerdrApp.refreshState = () => { n++; };
    q(d, "[data-vh-no]").click();
    await until(() => n > 0);
  });
});

test("Alle stoppen nur, wenn etwas freigegeben ist oder läuft", async () => {
  const only = (tasks: any[]) => ({ ...plan({ awaiting: false }), tasks });
  await mit([only([task("t1", { state: "dropped" }), task("t2", { state: "ended" })])], async (_w, d) => { expect(d.querySelector("[data-vh-stop]")).toBeNull(); });
  await mit([plan({ tasks: [task("t1", { state: "dropped" }), task("t2")] })], async (_w, d) => { expect(d.querySelector("[data-vh-stop]")).toBeNull(); });
  for (const s of ["approved", "running", "done"])
    await mit([only([task("t1", { state: s, ...(s === "approved" ? {} : { agent: "w1:p1" }) })])], async (_w, d) => { expect(d.querySelector("[data-vh-stop]")).not.toBeNull(); });
});

test("Teilaufgabe: fett der Titel oder Teilaufgabe n, Projekt immer in der Zeile darunter, mit Modus und Effort; Haken mit Namen und Projekt", async () => {
  const m = plan({ tasks: [task("t3", { title: "blog", project: "webshop", mode: "acceptEdits", effort: "high" }), task("t4", { project: "webshop", kind: "codex", mode: "plan" })] });
  await mit([m], async (_w, d) => {
    const head = [...d.querySelectorAll(".vhhead2 b")].map(b => b.textContent);
    expect(head).toEqual(["blog", "Teilaufgabe 2"]);
    const meta = [...d.querySelectorAll(".vhmeta")].map(b => b.textContent);
    expect(meta[0]).toBe("webshop · Claude Code · Edits auto · hoch");
    expect(meta[1]).toBe("webshop · Codex · Plan");
    const ticks = [...d.querySelectorAll("[data-vh-tick]")].map((t: any) => t.getAttribute("aria-label"));
    expect(ticks).toEqual(["blog, Projekt webshop", "Teilaufgabe 2, Projekt webshop"]);
  });
});

test("Stand-Karte: auch eine fertige Zeile mit offenem Teilagent öffnet ihn; Rückfrage nennt auch fertige", async () => {
  const m = { ...plan({ awaiting: false }), tasks: [task("t1", { state: "done", agent: "w1:p1" }), task("t2", { state: "ended" })] };
  await mit([m], async (_w, d) => {
    expect([...d.querySelectorAll(".vhrow")].map((r: any) => r.tagName + ":" + (r.dataset.vhOpen || ""))).toEqual(["BUTTON:w1:p1", "DIV:"]);
    q(d, "[data-vh-stop]").click();
    expect(q(d, "#sheetHost").textContent).toContain("auch fertige");
    q(d, "#sheetHost [data-act]:not(.danger)").click();
    q(d, 'button.vhrow[data-vh-open="w1:p1"]').click(); await tick(60);
    expect(q(d, '#agTabs [aria-selected="true"] .agt').textContent).toBe("Firmware-Update");
  });
});

test("englische Oberfläche: neue Texte der Karte und Fehler des Servers sind übersetzt", async () => {
  fake.LANG = "en";
  try {
    await mit([plan({ tasks: [task("t1", { mode: "plan", effort: "high" })] })], async (w, d) => {
      const tr = (s: string) => (w as any).I18N.tr(s);
      for (const s of ["Vorhaben nicht gefunden", "Kein Plan wartet auf eine Entscheidung", "Angezeigte Teilaufgaben müssen eine Liste sein", "Neuer Vorschlag"]) expect(tr(s)).not.toBe(s);
      expect(q(d, ".vhhead2 b").textContent).toBe("Sub-task 1");
      expect(q(d, "[data-vh-tick]").getAttribute("aria-label")).toBe("Sub-task 1, project idlegame");
      expect(q(d, ".vhmeta").textContent).toContain("high");
    });
    await mit([{ ...plan({ awaiting: false }), tasks: [task("t1", { state: "running", agent: "w1:p1" })] }], async (_w, d) => {
      q(d, "[data-vh-stop]").click();
      expect(q(d, "#sheetHost").textContent).toContain("also finished ones");
    });
  } finally { fake.LANG = "de"; }
});
