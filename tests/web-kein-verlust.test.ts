// Web-Oberfläche: Eingaben gehen nicht verloren und landen nicht am falschen Ort. Server-Attrappe in helpers/web.ts
import { test, expect } from "bun:test";
import { boot, calls, fake, openFiles, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const done = async (w: any) => { delete fake.FAIL; delete fake.DELAY; await w.happyDOM.abort(); w.close(); };
const type = (w: any, el: any, v: string) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); };

test("Vorlagen: ohne geladene Liste kein Anlegen, der Server ersetzt sonst alle", async () => {
  const w = await boot(), d = w.document;
  try {
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    fake.FAIL = { "GET /api/snippets": "kaputt" };
    ((await until(() => d.querySelector(".composer [data-snippets]"))) as any).click();
    await until(() => d.querySelector(".snsheet")!.textContent!.includes("kaputt"));
    expect(d.querySelector("[data-snip-new]")).toBeNull();
    delete fake.FAIL;
    (d.querySelector(".snsheet [data-snippets]") as any).click();
    await until(() => d.querySelector("[data-snip-new]"));
  } finally { await done(w); }
});

test("Dateien: beim Speichern Weitergetipptes bleibt ungespeichert markiert", async () => {
  const { w, d } = await openFiles();
  try {
    (d.querySelector('[data-fopen="README.md"]') as any).click();
    const ta = (await until(() => d.querySelector("textarea.fcode"))) as any;
    type(w, ta, "eins");
    fake.DELAY = { "POST /api/agents/w1:p2/fs/save": 80 };
    calls.length = 0;
    (d.querySelector("[data-fsave]") as any).click();
    await until(() => calls.some(c => c.p.endsWith("/fs/save")));
    type(w, ta, "eins zwei");
    await tick(200);
    expect(calls.find(c => c.p.endsWith("/fs/save"))!.body.text).toBe("eins");
    expect((d.querySelector("textarea.fcode") as any).value).toBe("eins zwei");
    expect((d.querySelector("[data-fsave]") as any).disabled).toBe(false);
  } finally { await done(w); }
});

test("Neuer Agent: scheitert der Start, bleibt der Text stehen; das Fenster ist sofort da", async () => {
  const w = await boot(), d = w.document;
  try {
    fake.DELAY = { "GET /api/projects": 60 };
    (d.querySelector("[data-new]") as any).click();
    expect(d.querySelector("#sheetHost .na-wait")).not.toBeNull();
    (d.querySelector("[data-new]") as any).click();
    const nt = (await until(() => d.getElementById("nt"))) as any;
    nt.value = "Langer Auftrag";
    await tick(120);
    expect((d.getElementById("nt") as any).value).toBe("Langer Auftrag");
    fake.FAIL = { "POST /api/agents": "Kein Platz" };
    (d.querySelector("[data-start]") as any).click();
    await until(() => !(d.querySelector("[data-start]") as any).disabled && calls.some(c => c.m === "POST" && c.p === "/api/agents"));
    expect((d.getElementById("nt") as any).value).toBe("Langer Auftrag");
  } finally { await done(w); }
});

test("Aufträge: Anderer Ordner bleibt gewählt, ohne Ordner oder Wochentag wird nicht gespeichert", async () => {
  const w = await boot(), d = w.document;
  try {
    (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
    ((await until(() => d.querySelector("[data-job-new]"))) as any).click();
    const sel = (await until(() => d.getElementById("jProj"))) as any;
    sel.value = "__other__"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
    (d.querySelector('[data-jkind="weekly"]') as any).click();
    // happy-dom übernimmt selected beim Tausch von innerHTML nicht in value: das Attribut prüfen und die Wahl nachziehen
    const pick = () => { const s = d.getElementById("jProj") as any; expect(s.querySelector("option[selected]").value).toBe("__other__"); s.value = "__other__"; };
    pick();
    calls.length = 0;
    (d.querySelector("[data-jsave]") as any).click();
    await tick(40);
    expect(calls.some(c => c.m === "POST" && c.p === "/api/jobs")).toBe(false);
    (d.getElementById("jCwd") as any).value = "/srv/x";
    (d.querySelector('[data-jday="1"]') as any).click();
    pick();
    (d.querySelector("[data-jsave]") as any).click();
    await tick(40);
    expect(calls.some(c => c.m === "POST" && c.p === "/api/jobs")).toBe(false);
    expect((d.getElementById("jCwd") as any).value).toBe("/srv/x");
  } finally { await done(w); }
});

test("PR-Kommentare: nur was ganz in die Nachricht passt, zählt als gesendet", async () => {
  const w = await boot();
  try {
    const H = (w as any).HerdrApp, c = (id: string) => ({ id, kind: "kommentar", author: "a", body: "x".repeat(3900), path: null, line: null, state: "" });
    const list = ["1", "2", "3", "4", "5"].map(c), fit = H.prcFit(list);
    expect(fit.map((x: any) => x.id)).toEqual(["1", "2", "3"]);
    expect(H.prcText({ number: 1 }, fit).text).not.toContain("…");
  } finally { await done(w); }
});

test("Offenes Terminal-Menü: Enter im Dialog der App geht nicht an den Agent", async () => {
  const w = await boot(), d = w.document;
  fake.quickFeed = [{ t: "user", v: "Hallo" }];
  fake.quickFeedExtra = { panel: { text: "❯ 1. Yes\n  2. No", footer: "", unknown: true, ver: "2.1.341" } };
  try {
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelector(".feed .panelcard"));
    const enter = () => d.body.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }) as any);
    d.getElementById("sheetHost")!.innerHTML = '<div class="sheet"></div>';
    calls.length = 0; enter(); await tick(30);
    expect(calls.some(c => c.p.endsWith("/keys"))).toBe(false);
    d.getElementById("sheetHost")!.innerHTML = "";
    enter(); await tick(30);
    expect(calls.some(c => c.p.endsWith("/keys"))).toBe(true);
  } finally { fake.quickFeed = null; fake.quickFeedExtra = {}; await done(w); }
});
