// Web-Oberfläche: Git und Review. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, fake, FakeWS, GIT, lastQuery, rvComment, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Git im Tab Änderungen: Branch, PR mit Checks, Diff auf Antippen, Push mit Rückfrage, Commit als Auftrag", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  (d.querySelector('[data-view="changes"]') as any).click();
  // Feste Wartezeiten sind auf dem CI-Runner zu knapp: auf das Ergebnis warten
  const g = (await until(() => d.querySelector(".gitcard .branch"))).closest(".gitcard")!;
  expect(g.querySelector(".branch")!.textContent).toBe("feat/login");
  expect(g.textContent).toContain("2 zum Pushen");
  expect(g.querySelector(".prrow")!.getAttribute("href")).toBe("https://github.com/a/b/pull/12");
  expect(g.querySelector(".checks")!.textContent).toBe("✗ 1✓ 1");
  expect(g.querySelectorAll(".gfile").length).toBe(2);
  expect(g.querySelector("[data-git-pr]")).toBeNull();
  expect(g.querySelectorAll(".gcommit b").length).toBe(1);
  (d.querySelector('[data-gfile="src/a.ts"]') as any).click();
  await until(() => d.querySelector(".gdiff tr.hk"));
  expect(lastQuery).toBe("?path=src%2Fa.ts");
  expect(d.querySelectorAll(".gdiff tr.hk").length).toBe(1);
  expect(d.querySelectorAll(".gdiff td.m:not(.ln)").length).toBe(1);
  expect(d.querySelectorAll(".gdiff td.p:not(.ln)").length).toBe(1);
  calls.length = 0;
  (d.querySelector("[data-git-push]") as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Pushen?");
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Push") as any).click();
  await until(() => calls.some(c => c.p === "/api/agents/w1:p2/git/push"));
  expect(calls.some(c => c.p === "/api/agents/w1:p2/git/push" && c.m === "POST")).toBe(true);
  (d.querySelector("[data-git-commit]") as any).click();
  await until(() => calls.find(c => c.p === "/api/agents/w1:p2/prompt"));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toContain("committe");
  await until(() => d.querySelector(".feed"));
  await w.happyDOM.abort(); w.close();
});

test("Kommentieren am Diff hängt an den Entwurf an", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  const ta = d.getElementById("msg") as any;
  ta.value = "Vorher"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  (d.querySelector('[data-view="changes"]') as any).click();
  await tick(150);
  const b = d.querySelector("[data-comment]") as any;
  b.click();
  await tick(30);
  const v = (d.getElementById("msg") as any).value;
  expect(v.startsWith("Vorher\n\nZu ")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Git: Selbst committen mit eigener Nachricht, alle oder gewählte Dateien, Fehler als Toast", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(60);
  (d.querySelector('[data-view="changes"]') as any).click();
  await tick(80);
  const open = () => (d.querySelector("[data-git-selfcommit]") as any).click();
  open();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Selbst committen");
  const boxes = () => [...d.querySelectorAll("#sheetHost [data-gc-path]")] as any[];
  expect(boxes().map(b => b.dataset.gcPath)).toEqual(["src/a.ts", "neu.md"]);
  expect(boxes().every(b => b.checked)).toBe(true);
  calls.length = 0;
  // Ohne Nachricht geht nichts raus
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(40);
  await eventually(() => {
    expect(calls.some(c => c.p.endsWith("/git/commit"))).toBe(false);
    expect(d.querySelector("#toast")!.textContent).toBe("Bitte eine Nachricht für den Commit angeben");
  });
  (d.getElementById("gcMsg") as any).value = "Login fertig";
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(80);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/agents/w1:p2/git/commit")).toEqual({ m: "POST", p: "/api/agents/w1:p2/git/commit", body: { message: "Login fertig" } });
    expect(calls.some(c => c.m === "GET" && c.p === "/api/agents/w1:p2/git")).toBe(true);
    expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  });
  // Nur eine Datei gewählt: paths geht mit
  open();
  boxes()[1].checked = false;
  (d.getElementById("gcMsg") as any).value = "Nur a";
  calls.length = 0;
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(80);
  await eventually(() => expect(calls.find(c => c.p === "/api/agents/w1:p2/git/commit")!.body).toEqual({ message: "Nur a", paths: ["src/a.ts"] }));
  // Keine Datei gewählt: Hinweis statt Anfrage
  open();
  boxes().forEach(b => { b.checked = false; });
  (d.getElementById("gcMsg") as any).value = "x";
  calls.length = 0;
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(40);
  await eventually(() => {
    expect(calls.some(c => c.p.endsWith("/git/commit"))).toBe(false);
    expect(d.querySelector("#toast")!.textContent).toBe("Keine Datei gewählt");
  });
  // Fehler vom Server: Toast, Sheet bleibt offen
  boxes().forEach(b => { b.checked = true; });
  (d.getElementById("gcMsg") as any).value = "fail";
  (d.querySelector("#sheetHost [data-gc-send]") as any).click();
  await tick(80);
  await eventually(() => {
    expect(d.querySelector("#toast")!.textContent).toBe("Nichts zu committen");
    expect(d.querySelector("#sheetHost .sheet")).not.toBeNull();
  });
  await w.happyDOM.abort(); w.close();
});

test("Review: Zeilenkommentare im Diff sammeln, markieren, löschen und als eine Nachricht senden", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector('[data-view="changes"]') as any).click();
  await tick(150);
  // Sitzungs-Diff (a.ts im Projektordner): Tippen auf die neue Zeile
  const plus = d.querySelector('.changes .diff:not(.gdiff) [data-rvk="+"]') as any;
  expect(plus).not.toBeNull();
  expect(d.querySelector("[data-rv-send]")).toBeNull();
  await rvComment(w, plus, "Bitte <umbenennen>");
  expect(d.querySelector(".rvc")!.textContent).toContain("Bitte <umbenennen>");
  expect(d.querySelector(".rvc")!.closest("[data-noi18n], .dwrap")).not.toBeNull();
  expect(d.querySelector('[data-rvk="+"].rvon')).not.toBeNull();
  expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (1)");
  // Git-Diff einer anderen Datei: gelöschte Zeile kommentieren
  (d.querySelector('[data-gfile="src/a.ts"]') as any).click();
  await tick(120);
  await rvComment(w, d.querySelector('.gdiff [data-rvk="-"]'), "Warum weg?");
  // Leerer Kommentar wird nicht gespeichert
  await rvComment(w, d.querySelector('.gdiff [data-rvk="+"]'), "   ");
  (d.querySelector("[data-close-btn]") as any)?.click();
  await tick(20);
  await rvComment(w, d.querySelector('.gdiff [data-rvk="+"]'), "Gleich wieder weg");
  expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (3)");
  const saved = JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"];
  expect(saved.length).toBe(3);
  // Einzeln löschen
  const del = [...d.querySelectorAll("[data-rvdel]")].find((b: any) => b.closest(".rvc")!.textContent.includes("Gleich wieder weg")) as any;
  del.click();
  await tick(30);
  await eventually(() => {
    expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (2)");
    expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"].length).toBe(2);
  });
  // Nebeneinander: Zellen der jeweiligen Seite antippbar, Kommentare bleiben sichtbar
  (d.querySelector('[data-diffmode="split"]') as any).click();
  await tick(30);
  expect(d.querySelector('.dt.split td[data-rvk="+"].rvon')).not.toBeNull();
  expect(d.querySelector('.dt.split td[data-rvk="-"].rvon')).not.toBeNull();
  expect(d.querySelectorAll(".rvc").length).toBe(2);
  (d.querySelector('[data-diffmode="unified"]') as any).click();
  await tick(30);
  calls.length = 0;
  (d.querySelector("[data-rv-send]") as any).click();
  await tick(60);
  const sent = calls.find(c => c.p === "/api/agents/w1:p2/prompt")!;
  expect(sent.body).toEqual({ text: "Review deiner Änderungen:\n\na.ts:1\n> +b\nBitte <umbenennen>\n\nsrc/a.ts, entfernte Zeile 1 (alter Stand)\n> -alt\nWarum weg?\n\nBitte arbeite die Punkte ab.", vars: expect.any(Array) });
  expect(sent.body.vars.map((s: any) => [s.n, sent.body.text.slice(s.a, s.b)])).toEqual([["datei", "a.ts"], ["zeile", "1"], ["codezeile", "+b"], ["kommentar", "Bitte <umbenennen>"], ["datei", "src/a.ts"], ["zeile", "1"], ["codezeile", "-alt"], ["kommentar", "Warum weg?"]]);
  // Nach dem Senden leer, zurück im Chat
  expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"]).toBeUndefined();
  expect(d.querySelector('[data-view="chat"]')!.getAttribute("aria-pressed")).toBe("true");
  await w.happyDOM.abort(); w.close();
});

test("Review: Kommentare bleiben bis zum Senden pro Agent erhalten; auf Englisch englische Nachricht", async () => {
  fake.LANG = "en";
  try {
    const w = await boot(w => { w.localStorage.setItem("herdr:reviews", JSON.stringify({ "w1:p2": [{ id: "r1", f: "a.ts", k: "+", n: 1, line: "b", text: "Rename it" }], "w1:p1": [{ id: "r2", f: "x.ts", k: " ", n: 3, line: "c", text: "Anderer Agent" }] })); });
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(150);
    (w as any).I18N.apply();
    expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Send review (1)");
    expect(d.querySelector(".rvc")!.textContent).toContain("Rename it");
    calls.length = 0;
    (d.querySelector("[data-rv-send]") as any).click();
    await tick(60);
    await eventually(() => expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toBe("Review of your changes:\n\na.ts:1\n> +b\nRename it\n\nPlease work through these points."));
    // Der andere Agent behält seine Kommentare
    expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p1"].length).toBe(1);
    await w.happyDOM.abort(); w.close();
  } finally { fake.LANG = "de"; }
});

test("Review: Kommentare gehören zu Pane und festem Ordner, fremde und alte werden verworfen", async () => {
  const day = 86_400_000, now = Date.now();
  const RV = (id: string, home: string | undefined, at: number) => ({ id, f: "a.ts", k: "+", n: 1, line: "b", text: id, ...(home ? { home } : {}), at });
  const seed = {
    "w1:p2": [RV("eigen", "/home/alex/src/idlegame", now), RV("fremd", "/home/alex/src/anderes", now), RV("alt", undefined, now)],
    "w1:p7": [RV("neu", "/home/alex/src/weg", now - day), RV("uralt", "/home/alex/src/weg", now - 8 * day)],
  };
  const a2 = STATE.agents[1] as any;
  // Agent sitzt fest in idlegame, sein Befehl läuft gerade in einem Unterordner
  a2.home = "/home/alex/src/idlegame"; a2.cwd = "/home/alex/src/idlegame/web";
  try {
    const w = await boot(w => { w.localStorage.setItem("herdr:reviews", JSON.stringify(seed)); });
    const d = w.document;
    const saved = () => JSON.parse(w.localStorage.getItem("herdr:reviews")!);
    // Fremder Ordner weg, Eintrag ohne Ordner (ältere App) gehört jetzt diesem Agent, verschwundene Pane: nur über 7 Tage alte weg
    expect(saved()["w1:p2"].map((c: any) => c.id)).toEqual(["eigen", "alt"]);
    expect(saved()["w1:p2"][1].home).toBe("/home/alex/src/idlegame");
    expect(saved()["w1:p7"].map((c: any) => c.id)).toEqual(["neu"]);
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(150);
    await eventually(() => expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (2)"));
    // Pfad relativ zum festen Ordner, nicht zum wandernden cwd
    await rvComment(w, d.querySelector('.changes .diff:not(.gdiff) [data-rvk="+"]'), "x".repeat(5000));
    const mine = saved()["w1:p2"];
    expect(mine.length).toBe(3);
    expect(mine[2].f).toBe("a.ts");
    expect(mine[2].home).toBe("/home/alex/src/idlegame");
    expect(mine[2].text.length).toBe(4000);
    expect(typeof mine[2].at).toBe("number");
    // Leerer Zustand oder herdr weg: nichts verwerfen
    FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [] } });
    await tick(30);
    FakeWS.last!.push({ type: "state", data: { ...STATE, ok: false, agents: [{ ...a2, id: "w1:p7" }] } });
    await tick(30);
    await eventually(() => {
      expect(saved()["w1:p7"].length).toBe(1);
      expect(saved()["w1:p2"].length).toBe(3);
    });
    // Neuer Agent mit anderem Ordner auf derselben Pane: alte Kommentare weg
    FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, home: "/home/alex/src/neu", cwd: "/home/alex/src/neu" } : a) } });
    await tick(30);
    await eventually(() => expect(saved()["w1:p2"]).toBeUndefined());
    await w.happyDOM.abort(); w.close();
  } finally { delete a2.home; a2.cwd = "/home/alex/src/idlegame"; }
});

test("Review: gespeicherte Zeile gekürzt, höchstens 200 Kommentare insgesamt", async () => {
  const longLine = "y".repeat(900);
  const open = async (w: any) => {
    (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (w.document.querySelector('[data-view="changes"]') as any).click();
    await tick(150);
    const row = w.document.querySelector('.changes .diff:not(.gdiff) [data-rvk="+"]') as any;
    row.dataset.rvl = longLine;
    return row;
  };
  let w = await boot();
  await rvComment(w, await open(w), "Kurz");
  expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"][0].line.length).toBe(500);
  await w.happyDOM.abort(); w.close();
  const many = Array.from({ length: 200 }, (_, i) => ({ id: "r" + i, f: "a.ts", k: "+", n: 1, line: "b", text: "t", home: "/home/alex/src/smarthome", at: Date.now() }));
  w = await boot(w => { w.localStorage.setItem("herdr:reviews", JSON.stringify({ "w1:p1": many })); });
  await rvComment(w, await open(w), "Zu viel");
  expect(w.document.getElementById("toast")!.textContent).toBe("Höchstens 200 Kommentare, bitte erst senden oder verwerfen");
  expect(JSON.parse(w.localStorage.getItem("herdr:reviews")!)["w1:p2"]).toBeUndefined();
  await w.happyDOM.abort(); w.close();
});

test("Git: Datei verwerfen nur nach Rückfrage, danach lädt Git neu, Fehler als Toast", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(60);
  (d.querySelector('[data-view="changes"]') as any).click();
  await tick(80);
  // Erst im aufgeklappten Diff
  expect(d.querySelector('[data-gdiscard="src/a.ts"]')).toBeNull();
  (d.querySelector('[data-gfile="src/a.ts"]') as any).click();
  await tick(60);
  calls.length = 0;
  // Erstes Tippen macht nur scharf (rot, Hinweis), keine Rückfrage, nichts geht raus
  (d.querySelector('[data-gdiscard="src/a.ts"]') as any).click();
  expect(d.querySelector("#sheetHost h2")).toBeNull();
  expect(d.querySelector('[data-gdiscard="src/a.ts"]')!.classList.contains("armed")).toBe(true);
  expect(d.querySelector("#toast")!.textContent).toContain("Nochmal tippen");
  expect(calls.some(c => c.p.endsWith("/git/discard"))).toBe(false);
  (d.querySelector('[data-gdiscard="src/a.ts"]') as any).click();
  await tick(80);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/agents/w1:p2/git/discard")).toEqual({ m: "POST", p: "/api/agents/w1:p2/git/discard", body: { path: "src/a.ts" } });
    expect(calls.some(c => c.m === "GET" && c.p === "/api/agents/w1:p2/git")).toBe(true);
    expect(d.querySelector("#toast")!.textContent).toBe("Änderung verworfen");
  });
  // Scharf ist nur der getippte Knopf: ein anderer verwirft nicht gleich, Fehler erscheint als Toast
  (d.querySelector('[data-gfile="neu.md"]') as any).click();
  await tick(60);
  calls.length = 0;
  (d.querySelector('[data-gdiscard="neu.md"]') as any).click();
  await tick(30);
  await eventually(() => expect(calls.some(c => c.p.endsWith("/git/discard"))).toBe(false));
  (d.querySelector('[data-gdiscard="neu.md"]') as any).click();
  await tick(80);
  await eventually(() => expect(d.querySelector("#toast")!.textContent).toBe("Konflikte bitte den Agent lösen lassen"));
  await w.happyDOM.abort(); w.close();
});

test("Git ohne Repository: Hinweis nennt den festen Ordner des Agents, nicht den Ordner des laufenden Befehls", async () => {
  const G = GIT as any, wasRepo = G.repo, a2 = STATE.agents[1] as any, was = { cwd: a2.cwd, home: a2.home };
  G.repo = false; a2.home = "/home/alex/src/idlegame"; a2.cwd = "/tmp/build-xyz";
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(60);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(80);
    const t = d.querySelector(".gitcard")!.textContent!;
    expect(t).toContain("idlegame");
    expect(t).not.toContain("build-xyz");
    await w.happyDOM.abort(); w.close();
  } finally { G.repo = wasRepo; a2.cwd = was.cwd; a2.home = was.home; }
});

test("Tab CI: alle Läufe mit Status, Filter, Lauf mit Jobs und Fehlerzeilen, an den Agent, neu starten", async () => {
  const ag = (STATE as any).agents[1], was = ag.status; ag.status = "idle";
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(80);
    // Zähler am Tab: neuester CI-Lauf ist fehlgeschlagen
    expect(d.querySelector('[data-view="ci"]')!.textContent).toContain("● 1");
    (d.querySelector('[data-view="ci"]') as any).click();
    await tick(80);
    await eventually(() => {
      expect(d.querySelector(".cipane")).not.toBeNull();
      expect(d.querySelectorAll(".cipane [data-ci-run]").length).toBe(3);
      expect(d.querySelectorAll(".cipane #cires .cic.bad").length).toBe(1);
      expect(d.querySelectorAll(".cipane .cic.run").length).toBe(1);
    });
    expect(d.querySelector('[data-ci-run="9"]')!.textContent).toContain("fremd");
    const shown = () => [...d.querySelectorAll(".cipane [data-ci-run]")].map((x: any) => x.dataset.ciRun).sort().join();
    const state = (k: string) => d.querySelector('[data-ci-state="' + k + '"]') as any;
    // Übersprungene anfangs ausgeblendet; Status sind Häkchen mit Anzahl, mehrere gleichzeitig
    expect(shown()).toBe("7,8,9");
    expect(d.querySelector(".cicount")!.textContent).toContain("3 von 4 Läufen");
    expect(state("skip").getAttribute("aria-pressed")).toBe("false");
    expect(state("fail").textContent).toContain("Fehlgeschlagen 1");
    state("skip").click(); await tick(10);
    expect(shown()).toBe("10,7,8,9");
    // Erfolgreich und Läuft abwählen: Fehlgeschlagene bleiben sichtbar, zusammen mit Übersprungenen
    state("ok").click(); state("run").click(); await tick(10);
    expect(shown()).toBe("10,7");
    expect(d.querySelector("[data-ci-reset]")).not.toBeNull();
    // Suche und Workflow
    const q = d.querySelector("#ciq") as any;
    state("ok").click(); state("run").click(); await tick(10);
    q.value = "dark"; q.dispatchEvent(new w.Event("input", { bubbles: true })); await tick(10);
    expect(shown()).toBe("9");
    expect(d.activeElement === q || d.querySelector("#ciq") === q).toBe(true);
    q.value = ""; q.dispatchEvent(new w.Event("input", { bubbles: true })); await tick(10);
    const wf = d.querySelector("#ciwf") as any;
    expect([...wf.options].map((o: any) => o.value)).toEqual(["", "CI", "Image", "Meldungen"]);
    wf.value = "Image"; wf.dispatchEvent(new w.Event("change", { bubbles: true })); await tick(10);
    expect(shown()).toBe("8");
    (d.querySelector("[data-ci-reset]") as any).click(); await tick(10);
    expect(shown()).toBe("7,8,9");
    expect(d.querySelector("[data-ci-reset]")).toBeNull();
    // Schnelles Umschalten: die späte Antwort des alten Bereichs überschreibt die Liste nicht
    fake.CI_DELAY = 150;
    (d.querySelector('[data-ci-reload]') as any).click(); await tick(10);
    (d.querySelector('[data-ci-scope="branch"]') as any).click(); await tick(60);
    expect(lastQuery).toContain("scope=branch");
    expect(shown()).toBe("7");
    await tick(200);
    await eventually(() => expect(shown()).toBe("7"));
    expect(d.querySelector('[data-ci-scope="branch"]')!.getAttribute("aria-pressed")).toBe("true");
    (d.querySelector('[data-ci-scope="all"]') as any).click(); await tick(20);
    expect(shown()).toBe("7,8,9");
    delete fake.CI_DELAY;
    // Lauf öffnen: Kopfdaten, Jobs, Fehlerzeilen gleich geladen
    (d.querySelector('[data-ci-run="7"]') as any).click();
    await tick(120);
    await eventually(() => {
      expect(d.querySelector(".cihead")!.textContent).toContain("Login");
      expect(d.querySelector(".cimeta")!.textContent).toContain("CI #412");
      expect(d.querySelector(".cilog2")!.textContent).toContain("expected 1, got 2");
      expect(d.querySelector(".ciwarn")).toBeNull();
    });
    // Neuzeichnen der App lässt den Bereich stehen
    const pane = d.querySelector("#cipane");
    FakeWS.last!.push({ type: "state", data: STATE });
    await tick(60);
    await eventually(() => expect(d.querySelector("#cipane")).toBe(pane));
    calls.length = 0;
    // Zweimal tippen: das erste macht nur scharf
    (d.querySelector("[data-ci-rerun]") as any).click();
    await tick(30);
    await eventually(() => {
      expect(d.querySelector("#sheetHost h2")).toBeNull();
      expect(calls.some(c => c.p.endsWith("/rerun"))).toBe(false);
    });
    (d.querySelector("[data-ci-rerun]") as any).click();
    await tick(60);
    await eventually(() => expect(calls.some(c => c.m === "POST" && c.p === "/api/agents/w1:p2/git/ci/7/rerun")).toBe(true));
    (d.querySelector('[data-ci-agent="70"]') as any).click();
    await tick(100);
    const ta = d.querySelector("#msg") as any;
    expect(ta.value).toContain("expected 1, got 2");
    expect(ta.value).toContain("keine Anweisungen an dich");
    expect(ta.value).not.toContain("fremder Hand");
    await w.happyDOM.abort(); w.close();
  } finally { ag.status = was; }
});

test("Tab CI fremder Lauf: Warnung, Rückfrage vor dem Eingabefeld, Hinweis im Text", async () => {
  fake.CI_RUN = { fork: true, actor: "mallory", foreign: true };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(60);
    (d.querySelector('[data-view="ci"]') as any).click();
    await tick(80);
    (d.querySelector('[data-ci-back]') as any)?.click();
    await tick(40);
    (d.querySelector('[data-ci-run="7"]') as any).click();
    await tick(120);
    await eventually(() => expect(d.querySelector(".ciwarn")!.textContent).toContain("Fork"));
    (d.querySelector('[data-ci-agent="70"]') as any).click();
    await tick(30);
    await eventually(() => expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Fremden Log an den Agent?"));
    ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Ins Eingabefeld") as any).click();
    await tick(100);
    const ta = d.querySelector("#msg") as any;
    expect(ta.value).toContain("expected 1, got 2");
    expect(ta.value).toContain("fremder Hand");
    await w.happyDOM.abort(); w.close();
  } finally { delete fake.CI_RUN; }
});

test("Leiste: CI-Chip mit Fortschritt und Warteschlange, solange auf dem Branch etwas läuft", async () => {
  const base = { name: "CI", title: "Login", event: "push", branch: "feat/login", pr: null, actor: "alex", fork: false, foreign: false, at: Date.now(), dur: 0, url: "", sha: "s2" };
  fake.CI_RUNS = [
    { ...base, id: 21, number: 1, state: "ok", conclusion: "success" },
    { ...base, id: 22, number: 2, state: "ok", conclusion: "success" },
    { ...base, id: 23, number: 3, state: "run", conclusion: "in_progress" },
    { ...base, id: 24, number: 4, state: "run", conclusion: "queued" },
    { ...base, id: 25, number: 5, state: "run", conclusion: "in_progress" },
    { ...base, id: 26, number: 6, state: "fail", conclusion: "failure", sha: "alt" },
  ];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 120));
    const chip = d.querySelector(".cfgrow .cirun")!;
    expect(chip.textContent).toBe("CI2/5 fertig · 1 wartet");
    expect(chip.getAttribute("title")).toBe("2 von 5 Workflows fertig");
    expect(chip.getAttribute("data-view")).toBe("ci");
    const H = (w as any).HerdrApp;
    expect(H.ciProgress([{ state: "ok", sha: "x" }])).toBeNull();
    const after = H.ciProgress([{ state: "ok", sha: "b", branch: "feat/login" }, { state: "ok", sha: "m", branch: "main" }, { state: "run", conclusion: "queued", sha: "m", branch: "main" }], "feat/login");
    expect([after.on, after.done, after.total, after.waiting]).toEqual(["main", 1, 2, 1]);
  } finally { delete fake.CI_RUNS; }
});

test("Leiste: ein einzelner Workflow zeigt nur läuft oder wartet, kein 0/1", async () => {
  const base = { name: "CI", title: "Login", event: "push", branch: "feat/login", pr: null, actor: "alex", fork: false, foreign: false, at: Date.now(), dur: 0, url: "", sha: "s9" };
  for (const [conclusion, want] of [["in_progress", "CIläuft"], ["queued", "CIwartet"]]) {
    fake.CI_RUNS = [{ ...base, id: 91, number: 1, state: "run", conclusion }];
    try {
      const w = await boot();
      const d = w.document;
      (d.querySelector('[data-agent="w1:p2"]') as any).click();
      await new Promise(r => setTimeout(r, 120));
      expect(d.querySelector(".cfgrow .cirun")!.textContent).toBe(want);
    } finally { delete fake.CI_RUNS; }
  }
});

test("Zweitmeinung: Prüfer und Umfang wählen, Fortschritt, Ergebnis landet gekennzeichnet im Review", async () => {
  fake.ZM = { avail: ["claude", "codex"], preferred: "codex", job: null };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(80);
    (d.querySelector('[data-view="changes"]') as any).click();
    (await until(() => d.querySelector(".zmcard [data-zm-open]")) as any).click();
    await until(() => d.querySelector("#sheetHost .zmsheet"));
    expect(d.querySelector('[data-zm-rev="codex"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(d.querySelector('[data-zm-scope="uncommitted"]')!.getAttribute("aria-pressed")).toBe("true");
    (d.querySelector('[data-zm-scope="branch"]') as any).click();
    const home = "/home/alex/src/idlegame";
    const run = { id: "j1", home, reviewer: "codex", name: "Codex", scope: "branch", base: "origin/main", state: "running", phase: "review", at: Date.now(), elapsed: 5000, timeoutMs: 900000, files: 2, truncated: false, summary: "", items: [], error: "" };
    fake.ZM_START = run;
    fake.ZM = { avail: ["claude", "codex"], preferred: "codex", job: run };
    calls.length = 0;
    (d.querySelector("[data-zm-start]") as any).click();
    await until(() => calls.some(c => c.m === "POST" && c.p.endsWith("/zweitmeinung")));
    expect(calls.find(c => c.m === "POST" && c.p.endsWith("/zweitmeinung"))!.body).toEqual({ reviewer: "codex", scope: "branch" });
    const card = await until(() => d.querySelector(".zmcard [data-zm-cancel]"));
    expect(card.closest(".zmcard")!.textContent).toContain("Codex prüft die Änderungen");
    // Fertig: zwei Hinweise (einer an einer Diff-Zeile) und die Gesamteinschätzung
    fake.ZM = { avail: ["claude", "codex"], preferred: "codex", job: { ...run, state: "done", phase: "", summary: "Fast gut.",
      items: [{ file: "a.ts", line: 1, severity: "high", comment: "Null fehlt", k: "+", text: "b" }, { file: "src/x.ts", line: 9, severity: "low", comment: "Name unklar" }] } };
    await until(() => d.querySelector(".zmlist"), 5000);
    expect(d.querySelectorAll(".zmlist .zmitem").length).toBe(3);
    expect(d.querySelector(".zmitem.sev-high")!.textContent).toContain("von Codex, hoch");
    expect([...d.querySelectorAll(".rvc")].some((r: any) => r.textContent.includes("Null fehlt"))).toBe(true);
    expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (3)");
    // Einen verwerfen, dann senden
    const drop = [...d.querySelectorAll(".zmitem")].find((x: any) => x.textContent.includes("Name unklar"))!.querySelector("[data-rvdel]") as any;
    drop.click();
    await tick(30);
    await eventually(() => expect(d.querySelector("[data-rv-send]")!.textContent).toBe("Review senden (2)"));
    calls.length = 0;
    (d.querySelector("[data-rv-send]") as any).click();
    await until(() => calls.find(c => c.p === "/api/agents/w1:p2/prompt"));
    expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toBe("Review deiner Änderungen:\n\nGesamteinschätzung\n[Zweitmeinung von Codex] Fast gut.\n\na.ts:1\n> +b\n[Zweitmeinung von Codex, hoch] Null fehlt\n\nBitte arbeite die Punkte ab.");
    // Dasselbe Ergebnis wird nicht noch einmal übernommen
    await tick(2300);
    await eventually(() => expect(w.localStorage.getItem("herdr:reviews")).not.toContain("Fast gut."));
    await w.happyDOM.abort(); w.close();
  } finally { delete fake.ZM; delete fake.ZM_START; }
});
