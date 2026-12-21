// Web-Oberfläche: Dateien. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, calls, fake, FakeWS, key, lastQuery, openFiles, rowNames, STATE, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Dateien: vierter Tab, Ordner durchblättern, Git-Markierung, Datei öffnen", async () => {
  const { w, d } = await openFiles();
  expect([...d.querySelectorAll(".segw [data-view]")].map((b: any) => b.dataset.view)).toEqual(["chat", "changes", "files", "ci", "term"]);
  expect(d.querySelector('[data-view="files"]')!.getAttribute("aria-pressed")).toBe("true");
  // Kein Eingabefeld für den Chat im Tab Dateien
  expect(d.querySelector("#p-main .composer")).toBeNull();
  expect(rowNames(d)).toEqual(["src", "README.md", "neu.md"]);
  expect(d.querySelector(".fcrumbs")!.textContent).toBe("idlegame");
  // neu.md ist unverfolgt (U), im Ordner src steckt die Änderung an src/a.ts
  expect(d.querySelector('[data-fopen="neu.md"] .fgit')!.textContent).toBe("U");
  expect(d.querySelector('[data-fdir="src"] .fgit.dot')).not.toBeNull();
  (d.querySelector('[data-fdir="src"]') as any).click();
  await tick(60);
  await eventually(() => {
    expect(rowNames(d)).toEqual(["a.ts", "bild.png", "plan.pdf"]);
    expect(d.querySelector(".fcrumbs")!.textContent).toBe("idlegame/src");
  });
  expect(d.querySelector('[data-fopen="src/a.ts"] .fgit')!.textContent).toBe("M");
  (d.querySelector('[data-fopen="src/a.ts"]') as any).click();
  await tick(60);
  await eventually(() => expect(d.querySelector(".fpane")!.classList.contains("open")).toBe(true));
  const ta = d.querySelector("textarea.fcode") as any;
  expect(ta.value).toBe("const a = 1;\nif (a) {\n  run();\n}\n");
  expect(d.querySelector(".ft b")!.textContent).toBe("a.ts");
  expect(d.querySelector("[data-fsave]")!.hasAttribute("disabled")).toBe(true);
  expect(d.querySelector("[data-fmeta]")!.textContent).toContain("5 Zeilen");
  // Bild: Ansicht statt Editor
  (d.querySelector("[data-fclose]") as any).click();
  await tick(30);
  (d.querySelector('[data-fopen="src/bild.png"]') as any).click();
  await tick(60);
  expect(d.querySelector(".fimg img")!.getAttribute("src")).toContain("/api/agents/w1%3Ap2/fs/raw?path=src%2Fbild.png");
  expect(d.querySelector("textarea.fcode")).toBeNull();
  // PDF: eingebettet, dazu im neuen Tab öffnen und herunterladen
  (d.querySelector("[data-fclose]") as any).click();
  await tick(30);
  (d.querySelector('[data-fopen="src/plan.pdf"]') as any).click();
  await tick(60);
  expect(d.querySelector(".fpdf iframe")!.getAttribute("src")).toBe("/api/agents/w1%3Ap2/fs/raw?path=src%2Fplan.pdf&h=hp");
  const links = [...d.querySelectorAll(".facts a")] as any[];
  expect(links.map(l => l.getAttribute("href"))).toEqual(["/api/agents/w1%3Ap2/fs/raw?path=src%2Fplan.pdf&h=hp", "/api/agents/w1%3Ap2/fs/raw?path=src%2Fplan.pdf&dl=1"]);
  expect(links[0].getAttribute("target")).toBe("_blank");
  expect(links[1].getAttribute("download")).toBe("plan.pdf");
  expect(d.querySelector("textarea.fcode")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Dateien: Auswählen mit Häkchen, eine Datei direkt, mehrere als ZIP", async () => {
  const { w, d } = await openFiles();
  const clicked: string[] = [];
  (w as any).HTMLAnchorElement.prototype.click = function () { clicked.push(this.getAttribute("href") + "|" + (this.getAttribute("download") || "")); };
  expect(d.querySelector(".fselbar")!.hasAttribute("hidden")).toBe(true);
  (d.querySelector(".fbar [data-fselmode]") as any).click();
  await tick(20);
  await eventually(() => {
    expect(d.querySelector(".fpane")!.classList.contains("picking")).toBe(true);
    expect(d.querySelectorAll(".flist [data-fsel]").length).toBe(3);
    expect(d.querySelector("[data-fseldl]")!.hasAttribute("disabled")).toBe(true);
  });
  // Tippen auf eine Datei hakt sie an statt sie zu öffnen
  (d.querySelector('.flist [data-fopen="README.md"]') as any).click();
  await tick(20);
  await eventually(() => expect(d.querySelector(".fpane")!.classList.contains("open")).toBe(false));
  expect(d.querySelector('[data-fsel="README.md"]')!.getAttribute("aria-checked")).toBe("true");
  expect(d.querySelector(".fseln")!.textContent).toBe("1 ausgewählt");
  (d.querySelector("[data-fseldl]") as any).click();
  await tick(20);
  expect(clicked).toEqual(["/api/agents/w1%3Ap2/fs/raw?path=README.md&dl=1|README.md"]);
  // Ordner per Häkchen dazu, dann in einen Ordner wechseln: Auswahl bleibt, "Alle" nimmt die sichtbaren dazu
  (d.querySelector('[data-fsel="src"]') as any).click();
  await tick(20);
  (d.querySelector('.flist [data-fdir="src"]') as any).click();
  await tick(60);
  await eventually(() => expect(rowNames(d)).toEqual(["a.ts", "bild.png", "plan.pdf"]));
  (d.querySelector("[data-fselall]") as any).click();
  await tick(20);
  await eventually(() => {
    expect(d.querySelector(".fseln")!.textContent).toBe("5 ausgewählt");
    expect(d.querySelector("[data-fselall]")!.textContent).toBe("Keine");
  });
  calls.length = 0; clicked.length = 0;
  (d.querySelector("[data-fseldl]") as any).click();
  await tick(60);
  await eventually(() => expect(calls.find(c => c.p === "/api/agents/w1:p2/fs/zip")!.body).toEqual({ paths: ["README.md", "src", "src/a.ts", "src/bild.png", "src/plan.pdf"] }));
  expect(clicked).toEqual(["/api/agents/w1%3Ap2/fs/zip?t=abc|"]);
  // Beenden: Häkchen weg, Tippen öffnet wieder
  (d.querySelector(".fselbar [data-fselmode]") as any).click();
  await tick(20);
  await eventually(() => {
    expect(d.querySelector(".flist [data-fsel]")).toBeNull();
    expect(d.querySelector(".fselbar")!.hasAttribute("hidden")).toBe(true);
  });
  (d.querySelector('.flist [data-fopen="src/a.ts"]') as any).click();
  await tick(60);
  await eventually(() => expect(d.querySelector("textarea.fcode")).not.toBeNull());
  await w.happyDOM.abort(); w.close();
});

test("Dateien: bearbeiten markiert ungespeichert, Speichern schickt Text und Prüfsumme, Strg+S geht auch", async () => {
  const { w, d } = await openFiles();
  (d.querySelector('[data-fopen="README.md"]') as any).click();
  await tick(60);
  const ta = d.querySelector("textarea.fcode") as any;
  ta.value = "# Hallo Welt\n";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect(d.querySelector("[data-fsave]")!.hasAttribute("disabled")).toBe(false);
  expect(d.querySelector(".fdirty")!.hasAttribute("hidden")).toBe(false);
  expect(d.querySelector('[data-view="files"]')!.classList.contains("dirty")).toBe(true);
  calls.length = 0;
  (d.querySelector("[data-fsave]") as any).click();
  await tick(60);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/agents/w1:p2/fs/save")!.body).toEqual({ path: "README.md", text: "# Hallo Welt\n", base: "h1", eol: "lf", force: false });
    expect(d.querySelector("#toast")!.textContent).toBe("Gespeichert");
    expect(d.querySelector("[data-fsave]")!.hasAttribute("disabled")).toBe(true);
  });
  expect(d.querySelector('[data-view="files"]')!.classList.contains("dirty")).toBe(false);
  // Zweites Speichern mit Strg+S nutzt die neue Prüfsumme
  ta.value = "# Noch mal\n";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  calls.length = 0;
  ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
  await tick(60);
  await eventually(() => expect(calls.find(c => c.p === "/api/agents/w1:p2/fs/save")!.body).toMatchObject({ text: "# Noch mal\n", base: "s1" }));
  await w.happyDOM.abort(); w.close();
});

test("Dateien: Editor bleibt beim Neuzeichnen der App stehen, Änderungen überleben den Tabwechsel", async () => {
  const { w, d } = await openFiles();
  (d.querySelector('[data-fopen="README.md"]') as any).click();
  await tick(60);
  const ta = d.querySelector("textarea.fcode") as any;
  ta.value = "ungespeichert";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  // Neuer Zustand vom Server: alles drumherum wird neu gezeichnet, der Editor nicht
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await tick(40);
  await eventually(() => {
    expect(d.querySelector("textarea.fcode")).toBe(ta);
    expect(ta.value).toBe("ungespeichert");
  });
  // Zum Chat und zurück: Puffer kommt wieder
  (d.querySelector('[data-view="chat"]') as any).click();
  await tick(40);
  await eventually(() => expect(d.querySelector("textarea.fcode")).toBeNull());
  (d.querySelector('[data-view="files"]') as any).click();
  await tick(60);
  await eventually(() => expect((d.querySelector("textarea.fcode") as any).value).toBe("ungespeichert"));
  expect(d.querySelector('[data-view="files"]')!.classList.contains("dirty")).toBe(true);
  // Schließen mit ungespeicherten Änderungen fragt nach
  (d.querySelector("[data-fclose]") as any).click();
  await tick(20);
  await eventually(() => expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Ungespeicherte Änderungen"));
  await w.happyDOM.abort(); w.close();
});

test("Dateien: Konflikt beim Speichern fragt, Meine Fassung speichern überschreibt mit force", async () => {
  const { w, d } = await openFiles();
  (d.querySelector('[data-fopen="README.md"]') as any).click();
  await tick(60);
  const ta = d.querySelector("textarea.fcode") as any;
  ta.value = "meins";
  ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  fake.fsConflict = true;
  (d.querySelector("[data-fsave]") as any).click();
  await tick(60);
  await eventually(() => expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Datei wurde inzwischen geändert"));
  const btn = [...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === "Meine Fassung speichern") as any;
  calls.length = 0;
  btn.click();
  await tick(60);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/agents/w1:p2/fs/save")!.body).toMatchObject({ text: "meins", force: true });
    expect(d.querySelector("#toast")!.textContent).toBe("Gespeichert");
  });
  await w.happyDOM.abort(); w.close();
});

test("Dateien: Suche nach Namen zeigt Treffer mit Ordner, Enter öffnet den ersten", async () => {
  const { w, d } = await openFiles();
  const q = d.querySelector("[data-fq]") as any;
  q.value = "a.t";
  q.dispatchEvent(new w.Event("input", { bubbles: true }));
  await tick(260);
  expect(lastQuery).toBe("?q=a.t");
  expect(rowNames(d)).toEqual(["a.ts"]);
  expect(d.querySelector(".flist .fn small")!.textContent).toBe("src");
  expect(d.querySelector(".fcrumbs")!.hasAttribute("hidden")).toBe(true);
  q.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await tick(60);
  expect((d.querySelector("textarea.fcode") as any).value).toContain("const a = 1;");
  await w.happyDOM.abort(); w.close();
});

test("Dateien: neue Datei anlegen öffnet sie, vorhandene meldet sich", async () => {
  const { w, d } = await openFiles();
  (d.querySelector('[data-fdir="src"]') as any).click();
  await tick(60);
  (d.querySelector("[data-fnew]") as any).click();
  const inp = d.getElementById("fnName") as any;
  expect(inp.value).toBe("src/");
  inp.value = "src/neu/x.ts";
  calls.length = 0;
  (d.querySelector("[data-fnew-ok]") as any).click();
  await tick(80);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/agents/w1:p2/fs/save")!.body).toEqual({ path: "src/neu/x.ts", text: "", create: true });
    expect(d.querySelector(".ft b")!.textContent).toBe("x.ts");
    expect(d.querySelector(".ft small")!.textContent).toBe("src/neu/");
  });
  (d.querySelector("[data-fnew]") as any).click();
  (d.getElementById("fnName") as any).value = "README.md";
  (d.querySelector("[data-fnew-ok]") as any).click();
  await tick(60);
  await eventually(() => expect(d.querySelector("#toast")!.textContent).toBe("Diese Datei gibt es schon"));
  await w.happyDOM.abort(); w.close();
});

test("Dateien: Tab rückt ein, Enter übernimmt die Einrückung, Suche im Text zählt Treffer", async () => {
  const { w, d } = await openFiles();
  (d.querySelector('[data-fdir="src"]') as any).click();
  await tick(60);
  (d.querySelector('[data-fopen="src/a.ts"]') as any).click();
  await tick(60);
  const ta = d.querySelector("textarea.fcode") as any;
  ta.focus();
  ta.setSelectionRange(0, 0);
  ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  expect(ta.value.startsWith("  const a")).toBe(true);
  // Nach "  run();" eine neue Zeile: zwei Leerzeichen davor
  const at = ta.value.indexOf("run();") + "run();".length;
  ta.setSelectionRange(at, at);
  ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(ta.value).toContain("run();\n  \n}");
  (d.querySelector("[data-ffind]") as any).click();
  const fq = d.querySelector("[data-ffq]") as any;
  fq.value = "a";
  fq.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect(d.querySelector(".fcount")!.textContent).toBe("2 Treffer");
  (d.querySelector("[data-ffnext]") as any).click();
  expect(d.querySelector(".fcount")!.textContent).toMatch(/^[12]\/2$/);
  await w.happyDOM.abort(); w.close();
});

test("Dateien: Sortieren über die Spaltenköpfe, Ordner bleiben oben, Wahl bleibt gemerkt", async () => {
  const { w, d } = await openFiles();
  const head = d.querySelector(".fhead") as any;
  expect(head.hasAttribute("hidden")).toBe(false);
  expect([...head.querySelectorAll("[data-fsort]")].map((b: any) => b.dataset.fsort)).toEqual(["name", "mtime", "size"]);
  expect(head.querySelector(".on")!.dataset.fsort).toBe("name");
  // Ordner haben jetzt auch ein Änderungsdatum, Dateien Datum und Größe als Spalten
  expect(d.querySelector('[data-fdir="src"] .fdate')!.textContent).not.toBe("");
  expect(d.querySelector('[data-fopen="README.md"] .fsize')!.textContent).toBe("12 B");
  const sortBy = async (k: string) => { (d.querySelector('[data-fsort="' + k + '"]') as any).click(); await tick(20); };
  await sortBy("mtime");
  expect(rowNames(d)).toEqual(["src", "neu.md", "README.md"]);
  expect(w.localStorage.getItem("herdr-fsort")).toBe("mtime:desc");
  await sortBy("mtime");
  expect(rowNames(d)).toEqual(["src", "README.md", "neu.md"]);
  await sortBy("size");
  expect(rowNames(d)).toEqual(["src", "README.md", "neu.md"]);
  expect(d.querySelector(".fhead .on")!.dataset.fsort).toBe("size");
  await sortBy("size");
  expect(rowNames(d)).toEqual(["src", "neu.md", "README.md"]);
  // Name: erst aufsteigend (so liefert es der Server), dann absteigend
  await sortBy("name");
  expect(rowNames(d)).toEqual(["src", "README.md", "neu.md"]);
  await sortBy("name");
  expect(rowNames(d)).toEqual(["src", "README.md", "neu.md"]);
  expect(d.querySelector(".fhead .on")!.getAttribute("title")).toContain("absteigend");
  // Bei der Suche gibt es keine Spaltenköpfe
  const q = d.querySelector("[data-fq]") as any;
  q.value = "neu"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  await tick(250);
  expect(head.hasAttribute("hidden")).toBe(true);
  w.localStorage.removeItem("herdr-fsort");
  await w.happyDOM.abort(); w.close();
});
