// Web-Oberfläche: Chat: Verlauf, Eingabefeld, Senden, Dialoge, Tipps, Anhänge, Vorlagen. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { join } from "path";
import { eventually, blocks, boot, calls, DIALOG, ev2, fake, FakeWS, key, lastQuery, STATE, tick, TIP, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Erlauben schickt answer mit Hash und Option 1, Ablehnen mit deny", async () => {
  const w = await boot();
  await new Promise(r => setTimeout(r, 800));
  calls.length = 0;
  (w.document.querySelector("[data-approve]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  (w.document.querySelector("[data-deny]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  const a = calls.filter(c => c.p === "/api/agents/w1:p1/answer");
  expect(a[0].body).toEqual({ hash: "abcdef0123456789", option: 1 });
  expect(a[1].body).toEqual({ hash: "abcdef0123456789", option: "esc" });
  await w.happyDOM.abort(); w.close();
});

test("Agent öffnen lädt den Feed, Senden schickt prompt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(d.querySelector(".feed")!.textContent).toContain("Antwort");
  expect(d.querySelector(".planbar")!.textContent).toContain("Plan 1/2");
  (d.getElementById("msg") as any).value = "Weiter so";
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "Weiter so" });
  await w.happyDOM.abort(); w.close();
});

test("Eingabefeld optimieren: Opus vorausgewählt, Modell gemerkt, Text ersetzt, Rückgängig", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  // Kein Auswahlfeld mehr in der Leiste: Knopf mit Kürzel des Modells und Kennung der KI
  expect(d.querySelector(".composer [data-optmodel]")).toBeNull();
  expect(d.querySelector("[data-optimize] .optk .ek")!.textContent).toBe("C");
  // Ganze Liste über das Menü: alle eingerichteten KIs mit ihren Modellen, nach KI gruppiert, Wahl nur fürs Optimieren
  (d.querySelector("[data-optimize]") as any).click();
  const items = () => [...d.querySelectorAll("#ctxHost [data-cm]")] as any[];
  const byText = (s: string) => items().find(b => b.textContent.includes(s));
  expect(items()[0].textContent).toContain("Jetzt optimieren mit");
  byText("Alle Modelle")!.click();
  expect([...d.querySelectorAll("#optList .optgrp")].map((g: any) => g.textContent)).toEqual(["Claude Code", "Codex", "OpenCode"]);
  calls.length = 0;
  (d.querySelector('[data-optset="claude|haiku"]') as any).click();
  expect(d.querySelector("#sheetHost .optsheet")).toBeNull();
  expect(d.querySelector("[data-optimize] .optk")!.textContent).toContain("H");
  // Die Wahl liegt in den Einstellungen des Servers (gilt auf allen Geräten)
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings")!.body.modelDefaults).toEqual({ optimize: { engine: "claude", model: "haiku" } });
  // Favorit im Menü: nur auswählen, das Menü kommt mit dem Haken wieder, kein Optimieren
  (d.querySelector("[data-optimize]") as any).click();
  const radios = () => items().filter(b => b.getAttribute("role") === "menuitemradio");
  expect(radios().find(b => b.getAttribute("aria-checked") === "true")!.textContent).toContain("Haiku");
  const other = radios().find(b => b.getAttribute("aria-checked") === "false")!, otherName = other.textContent;
  calls.length = 0;
  other.click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.some(c => c.p === "/api/optimize")).toBe(false);
  expect(radios().find(b => b.getAttribute("aria-checked") === "true")!.textContent).toBe(otherName);
  // Zurück zu Haiku über die ganze Liste
  byText("Alle Modelle")!.click();
  (d.querySelector('[data-optset="claude|haiku"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  const ta = d.getElementById("msg") as any;
  ta.value = "mach login [Bild 1]"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  calls.length = 0;
  // Menü, oberster Eintrag optimiert mit der Wahl
  (d.querySelector("[data-optimize]") as any).click();
  items()[0].click();
  // Solange optimiert wird: Knopf gesperrt, ganzer Knopf animiert (Klasse optrun: Schimmer und Ladebalken), aria-busy
  const busyBtn = d.querySelector("[data-optimize]") as any;
  expect(busyBtn.disabled).toBe(true);
  expect(busyBtn.getAttribute("aria-busy")).toBe("true");
  expect(busyBtn.classList.contains("optrun")).toBe(true);
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector("[data-optimize]")!.classList.contains("optrun")).toBe(false);
  expect(d.querySelector("[data-optimize]")!.hasAttribute("aria-busy")).toBe(false);
  expect(calls.find(c => c.p === "/api/optimize")!.body).toEqual({ prompt: "mach login [Bild 1]", engine: "claude", model: "haiku", cwd: "/home/alex/src/idlegame", agent: "w1:p2" });
  expect((d.getElementById("msg") as any).value).toBe("Klarer: mach login [Bild 1]");
  (d.querySelector("[data-optimize-undo]") as any).click();
  expect((d.getElementById("msg") as any).value).toBe("mach login [Bild 1]");
  expect(d.querySelector("[data-optimize-undo]")).toBeNull();
  // Leeres Feld: kein Aufruf (Rechtsklick optimiert sofort, ohne Menü)
  (d.getElementById("msg") as any).value = "";
  calls.length = 0;
  (d.querySelector("[data-optimize]") as any).dispatchEvent(new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.p === "/api/optimize")).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Optimieren: frühere Wahl des Geräts wandert in die Einstellungen, Favoriten unter Einstellungen → Modelle", async () => {
  const w = await boot(x => x.localStorage.setItem("herdr:opt", JSON.stringify({ engine: "claude", model: "haiku" })));
  const d = w.document;
  calls.length = 0;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 150));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings")!.body.modelDefaults).toEqual({ optimize: { engine: "claude", model: "haiku" } });
  expect(w.localStorage.getItem("herdr:opt")).toBeNull();
  (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const fav = d.querySelector("#modelDefaultsGroup [data-optsheet]") as any;
  expect(fav.textContent).toContain("3 Modelle");
  fav.click();
  calls.length = 0;
  (d.querySelector('[data-optfav="opencode|ollama/llama"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/settings")!.body.optFavs).toContain("opencode|ollama/llama");
  expect(d.querySelector('[data-optfav="opencode|ollama/llama"]')!.getAttribute("aria-pressed")).toBe("true");
  await w.happyDOM.abort(); w.close();
});

test("Neuer Dialog: Freigabe-Knöpfe sind kurz gesperrt, danach geht der angezeigte Hash raus", async () => {
  const w = await boot();
  const d = w.document;
  await new Promise(r => setTimeout(r, 800));
  const B = { ...DIALOG, hash: "bbbbbbbbbbbbbbbb", detail: "rm -rf x" };
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: [{ ...STATE.agents[0], dialog: B }, STATE.agents[1]] } });
  await new Promise(r => setTimeout(r, 20));
  calls.length = 0;
  (d.querySelector("[data-approve]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.filter(c => c.p.endsWith("/answer")).length).toBe(0);
  expect((d.querySelector("[data-approve]") as any).dataset.hash).toBe("bbbbbbbbbbbbbbbb");
  await new Promise(r => setTimeout(r, 800));
  (d.querySelector("[data-approve]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.p.endsWith("/answer"))!.body).toEqual({ hash: "bbbbbbbbbbbbbbbb", option: 1 });
  await w.happyDOM.abort(); w.close();
});

test("Warteschlange: Verwerfen schickt die ID des Eintrags und holt den Text ins Eingabefeld", async () => {
  const w = await boot();
  const d = w.document;
  const st = { ...STATE, agents: [STATE.agents[0], { ...STATE.agents[1], queue: [{ id: "q-1", text: "Danach Tests" }] }] };
  FakeWS.last!.push({ type: "state", data: st });
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  calls.length = 0;
  (d.querySelector("[data-qdel]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.m === "DELETE")!.p).toBe("/api/agents/w1:p2/queue/q-1");
  const ta = d.getElementById("msg") as any;
  expect(ta.value).toBe("Danach Tests");
  expect(d.activeElement).toBe(ta);
  expect(ta.selectionStart).toBe(ta.value.length);
  await w.happyDOM.abort(); w.close();
});

test("Warteschlange: Verwerfen hängt den Text an schon Getipptes an", async () => {
  const w = await boot();
  const d = w.document;
  const st = { ...STATE, agents: [STATE.agents[0], { ...STATE.agents[1], queue: [{ id: "q-1", text: "Danach Tests" }] }] };
  FakeWS.last!.push({ type: "state", data: st });
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Erst das  "; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  (d.querySelector("[data-qdel]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(ta.value).toBe("Erst das\n\nDanach Tests");
  await w.happyDOM.abort(); w.close();
});

test("Codeblöcke: Kasten mit Kopieren, einzelne !-Zeile mit Senden-Knopf, der genau die Zeile schickt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const blocks = [...d.querySelectorAll(".feed pre.codeblock")];
  expect(blocks.length).toBe(2);
  expect(blocks[0].textContent).toContain("! codex login --device-auth");
  expect(d.querySelector(".feed")!.textContent).not.toContain("```");
  expect(blocks[1].querySelector("code")!.innerHTML).toContain("zeile &lt;zwei&gt;");
  expect(d.querySelectorAll(".feed [data-runline]").length).toBe(1);
  expect(d.querySelectorAll(".feed [data-copy]").length).toBe(2);
  expect([...d.querySelectorAll(".feed .msg-text code")].filter(c => !c.closest("pre")).map(c => c.textContent)).toEqual(["inline", "x-safari-https://a.b/c"]);
  calls.length = 0;
  (d.querySelector(".feed [data-runline]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "! codex login --device-auth", runline: true });
  // Danach steht am Knopf, dass und wann gesendet wurde; ein Tippen schickt nichts, erst das zweite
  const sent = d.querySelector(".feed [data-runline]") as any;
  expect(sent.dataset.sent).toBe("1");
  expect(sent.textContent).toMatch(/^✓ Gesendet \d\d:\d\d$/);
  calls.length = 0;
  sent.click(); await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.p === "/api/agents/w1:p2/prompt")).toBe(false);
  expect(sent.textContent).toBe("Nochmal senden?");
  sent.click(); await new Promise(r => setTimeout(r, 30));
  expect(calls.filter(c => c.p === "/api/agents/w1:p2/prompt").length).toBe(1);
  await w.happyDOM.abort(); w.close();
  // Ein anderes Gerät (frisches Fenster ohne lokalen Speicher) sieht es auch, weil der Server es mitliefert
  const w2 = await boot();
  (w2.document.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect((w2.document.querySelector(".feed [data-runline]") as any).textContent).toContain("✓ Gesendet");
  fake.runsentMock = {};
  await w2.happyDOM.abort(); w2.close();
});

test("Links im Antworttext sind anklickbar und öffnen in neuem Tab", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const a = [...d.querySelectorAll(".feed .msg-text a")].filter(x => !x.closest("pre"));
  expect(a.map(x => x.getAttribute("href"))).toEqual(["https://auth.openai.com/codex/device?x=1&y=2", "https://a.b/c", "https://fett.example/x", "https://q.example/z"]);
  // Nichts darf offen bleiben: kein Code-Tag um den Rest, Fettschrift sauber
  expect(d.querySelector(".feed .msg-text code a")!.textContent).toBe("https://a.b/c");
  expect(d.querySelector(".feed .msg-text strong a")!.textContent).toBe("https://fett.example/x");
  expect(d.querySelector("#msg")!.closest("code, a, strong")).toBeNull();
  expect(a[0].getAttribute("target")).toBe("_blank");
  expect(a[0].getAttribute("rel")).toBe("noopener noreferrer");
  await w.happyDOM.abort(); w.close();
});

test("Tippen auf Inline-Code kopiert ihn", async () => {
  const w = await boot();
  const d = w.document;
  let copied = "";
  Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { copied = v; } } });
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const c = [...d.querySelectorAll(".feed .msg-text code")].find(x => !x.closest("pre") && x.textContent === "inline") as any;
  c.click();
  await new Promise(r => setTimeout(r, 20));
  expect(copied).toBe("inline");
  await w.happyDOM.abort(); w.close();
});

test("Bild per Strg+V ins Eingabefeld: wird hochgeladen und als Pfad eingefügt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Schau mal";
  calls.length = 0;
  const file = new (w as any).File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" });
  const ev = new (w as any).Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: { files: [file], items: [{ kind: "file", type: "image/png", getAsFile: () => file }], getData: () => "" } });
  ta.dispatchEvent(ev);
  await new Promise(r => setTimeout(r, 100));
  expect(ev.defaultPrevented).toBe(true);
  expect(calls.some(c => c.p === "/api/agents/w1:p2/image")).toBe(true);
  expect(ta.value).toBe("Schau mal [Bild 1] ");
  // Zweites Bild bekommt die nächste Nummer, beim Senden stehen die echten Pfade drin
  ta.dispatchEvent(ev2(w, file));
  await new Promise(r => setTimeout(r, 100));
  expect(ta.value).toBe("Schau mal [Bild 1] [Bild 2] ");
  // Direkt dahinter getippter Text darf nicht am Pfad kleben
  ta.value += "ist das ok?";
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "Schau mal /home/alex/Bilder/herdr-app-x.png /home/alex/Bilder/herdr-app-x.png ist das ok?", vars: [{ n: "bild 1", a: 10, b: 43 }, { n: "bild 2", a: 44, b: 77 }] });
  await w.happyDOM.abort(); w.close();
});

test("Text einfügen bleibt normales Einfügen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  calls.length = 0;
  const ev = new (w as any).Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: { files: [], items: [{ kind: "string", type: "text/plain" }], getData: () => "hallo" } });
  d.getElementById("msg")!.dispatchEvent(ev);
  await new Promise(r => setTimeout(r, 50));
  expect(ev.defaultPrevented).toBe(false);
  expect(calls.some(c => c.p.endsWith("/image"))).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Markdown-Tabelle im Chat wird als Tabelle gezeigt, seitlich scrollbar, Text drumherum bleibt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const t = d.querySelector(".feed .msg-text .tablewrap table")!;
  expect(t).not.toBeNull();
  expect([...t.querySelectorAll("th")].map(e => e.textContent)).toEqual(["Name", "Wert"]);
  const rows = [...t.querySelectorAll("tbody tr")].map(r => [...r.querySelectorAll("td")].map(c => c.textContent));
  expect(rows).toEqual([["eins", "fett"], ["zwei <b>", "2"]]);
  expect(t.querySelector("td strong")!.textContent).toBe("fett");
  expect((t.querySelectorAll("th")[1] as any).style.textAlign).toBe("center");
  const txt = t.closest(".msg-text")!.textContent!;
  expect(txt).toContain("Übersicht:");
  expect(txt).toContain("Ende.");
  expect(txt).not.toContain("|---");
  await w.happyDOM.abort(); w.close();
});

test("Bildpfade in eigenen Nachrichten erscheinen als [Bild N], nicht als Pfad", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const u = [...d.querySelectorAll(".feed .msg-user")].map(e => e.textContent);
  expect(u).toContain("Schau [Bild 1] und [Bild 2] an");
  await w.happyDOM.abort(); w.close();
});

test("Backspace direkt hinter [Bild N] löscht den ganzen Platzhalter samt Bild", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Schau [Bild 1] und [Bild 2]";
  ta.setSelectionRange(14, 14);
  const ev = new (w as any).KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
  ta.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
  expect(ta.value).toBe("Schau und [Bild 2]");
  expect(ta.selectionStart).toBe(6);
  // Normales Zeichen: Backspace bleibt normal
  ta.value = "abc"; ta.setSelectionRange(3, 3);
  const ev2 = new (w as any).KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true });
  ta.dispatchEvent(ev2);
  expect(ev2.defaultPrevented).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("[Bild N] im Verlauf ist anklickbar und öffnet das Bild groß", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const b = d.querySelector(".feed .msg-user .imgref") as any;
  expect(b.textContent).toBe("[Bild 1]");
  b.click();
  await new Promise(r => setTimeout(r, 20));
  const img = d.querySelector("#sheetHost .lightbox img") as any;
  expect(img.getAttribute("src")).toBe("/api/image?path=" + encodeURIComponent("/home/alex/bilder/herdr-app-2026-11-20T08-15-14-439Z.png"));
  (d.querySelector("#sheetHost .lightbox") as any).click();
  expect(d.querySelector("#sheetHost .lightbox")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Tipp 'Im Chat besprechen': Text landet im Eingabefeld, nichts wird abgeschickt, Tipp gilt als verstanden", async () => {
  fake.withTip = true; fake.tipNow = TIP;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "Meine Notiz";
    calls.length = 0;
    const b = [...d.querySelectorAll("[data-tipkey]")].find(x => x.textContent === "Im Chat besprechen") as any;
    b.click();
    await new Promise(r => setTimeout(r, 50));
    expect(ta.value).toBe("Meine Notiz\n\nZu diesem Hinweis:\n\n> Heads up · Die Grenze verschiebt Stufe 2 auf Tag 9.\n>\n> **Kürzere Abwesenheit**\n> * Bisher 6 Stunden.\n> * Jetzt 2 Stunden.\n\n");
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    expect(calls.filter(c => c.p.endsWith("/tip")).map(c => c.body)).toEqual([{ key: "1" }]);
  } finally { fake.withTip = false; }
});

test("Komprimierung erscheint als kurze Info, Zusammenfassung nur aufklappbar", async () => {
  fake.withCompact = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const c = d.querySelector(".feed details.compact") as any;
    expect(c).not.toBeNull();
    expect(c.open).toBe(false);
    expect(c.querySelector("summary")!.textContent).toContain("Unterhaltung automatisch komprimiert");
    expect(c.querySelector(".msg-text strong")!.textContent).toBe("Ziel:");
    expect([...d.querySelectorAll(".feed .msg-user")].map(e => e.textContent)).toEqual(["Vorher", "Weiter"]);
  } finally { fake.withCompact = false; }
});

test("Bild über den Foto-Knopf: Platzhalter sofort im Eingabefeld, Fokus dort, Cursor hinter Leerzeichen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = ""; (d.body as any).focus?.();
  const inp = d.getElementById("photoInput") as any;
  const file = new (w as any).File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" });
  Object.defineProperty(inp, "files", { value: [file], configurable: true });
  inp.dispatchEvent(new (w as any).Event("change", { bubbles: true }));
  // Noch vor dem Ende des Uploads: Platzhalter steht, Tastatur kann los
  expect(ta.value).toBe("[Bild 1] ");
  expect(d.activeElement).toBe(ta);
  expect(ta.selectionStart).toBe(ta.value.length);
  // Senden während des Uploads schickt keinen rohen Platzhalter
  calls.length = 0;
  ta.value += "schau";
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 150));
  const sent = calls.find(c => c.p === "/api/agents/w1:p2/prompt");
  expect(sent ? sent.body.text : "").not.toContain("[Bild 1]");
  await w.happyDOM.abort(); w.close();
});

test("Foto-Knopf fokussiert das Eingabefeld schon beim Antippen (iOS-Tastatur)", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  let picked = false;
  (d.getElementById("photoInput") as any).click = () => { picked = true; expect(d.activeElement).toBe(ta); };
  (d.querySelector("[data-photo]") as any).click();
  expect(picked).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Chat eines fertigen Agents öffnen: zählt als gesehen, Agent wird 'bereit'", async () => {
  const a = STATE.agents[1] as any, old = a.status;
  a.status = "done";
  try {
    const w = await boot();
    const d = w.document;
    const counts = () => d.getElementById("counts")!.textContent!.replace(/\s+/g, "");
    expect(counts()).toContain("1fertig");
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(counts()).toContain("0fertig");
    expect(counts()).toContain("1bereit");
    // Auf dem Server gespeichert, damit es auf allen Geräten gilt
    expect(calls.filter(c => c.p === "/api/seen").map(c => c.body)).toEqual([{ ids: ["w1:p2"] }]);
    await w.happyDOM.abort(); w.close();
  } finally { a.status = old; }
});

test("Tipp ohne Chat-Option (erste Stufe): 'Im Chat besprechen' gibt es trotzdem, füllt das Feld und blendet den Tipp aus", async () => {
  fake.withTip = true;
  fake.tipNow = { tag: "Heads up", line: "Gesehen gilt nur pro Gerät.", explanation: "", options: [{ key: "1", label: "Learn more" }, { key: "2", label: "Knew this already" }, { key: "3", label: "Dismiss" }] };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "";
    calls.length = 0;
    const b = [...d.querySelectorAll(".tipcard button")].find(x => x.textContent === "Im Chat besprechen") as any;
    expect(b).toBeTruthy();
    b.click();
    await new Promise(r => setTimeout(r, 50));
    expect(ta.value).toBe("Zu diesem Hinweis:\n\n> Heads up · Gesehen gilt nur pro Gerät.\n\n");
    expect(d.activeElement).toBe(ta);
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    expect(calls.filter(c => c.p.endsWith("/tip")).map(c => c.body)).toEqual([{ key: "3" }]);
  } finally { fake.withTip = false; fake.tipNow = null; }
});

test("Tipp mit Erklärung: kein Knopf 'Mehr erfahren', die Erklärung ist aufklappbar", async () => {
  fake.withTip = true;
  fake.tipNow = { tag: "Heads up", line: "Kurz.", explanation: "Lang erklärt.", options: [{ key: "1", label: "Learn more" }, { key: "2", label: "Knew this already" }, { key: "3", label: "Dismiss" }] };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll(".tipcard button")].map(b => b.textContent)).toEqual(["Wusste ich schon", "Im Chat besprechen"]);
    expect(d.querySelector(".tipcard details.tipx")).not.toBeNull();
  } finally { fake.withTip = false; fake.tipNow = null; }
});

test("Ordner-Vertrauen erscheint als Karte mit deutschen Knöpfen, 'Ja' schickt Option 2", async () => {
  const a = STATE.agents[0] as any, old = a.dialog;
  a.dialog = { hash: "trust000000000000", kind: "trust", title: "", question: "Diesem Ordner vertrauen?", detail: "/home/alex/src/neu", options: ["No, exit", "Yes, I trust this folder"], descs: ["", ""], freeText: null, cursor: 1 };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .perm.trust") as any;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("/home/alex/src/neu");
    const btns = [...card.querySelectorAll("button[data-opt]")] as any[];
    expect(btns.map(b => b.textContent)).toEqual(["Ja, vertrauen", "Nein, beenden"]);
    await new Promise(r => setTimeout(r, 750));
    calls.length = 0;
    btns[0].click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/answer"))!.body).toMatchObject({ hash: "trust000000000000", option: 2 });
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; }
});

test("MCP-Anmeldung: Karte mit Link, eingefügte Adresse geht an die Anmeldung, nicht in die Warteschlange", async () => {
  fake.withAuth = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .authcard") as any;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("higgsfield");
    expect(card.querySelector("a").getAttribute("href")).toBe("https://example.ai/oauth?a=1&redirect_uri=http%3A%2F%2Flocalhost%3A5%2Fcallback");
    const ta = d.getElementById("msg") as any;
    ta.value = "http://localhost:5/callback?code=1";
    calls.length = 0;
    (d.querySelector("[data-send]") as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.filter(c => c.p.endsWith("/auth")).map(c => c.body)).toEqual([{ text: "http://localhost:5/callback?code=1" }]);
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    await w.happyDOM.abort(); w.close();
  } finally { fake.withAuth = false; }
});

test("Offenes Terminal-Menü (/mcp) erscheint im Chat, Knöpfe schicken Pfeil, Enter, Esc", async () => {
  fake.withPanel = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .panelcard") as any;
    expect(card).not.toBeNull();
    expect(card.querySelector("pre").textContent).toBe("Manage MCP servers\n❯ 1. higgsfield");
    calls.length = 0;
    for (const k of ["down", "enter", "esc"]) (card.querySelector('[data-pkey="' + k + '"]') as any).click();
    for (let i = 0; i < 100 && calls.filter(c => c.p === "/api/panes/w1:p2/keys").length < 3; i++) await new Promise(r => setTimeout(r, 20));
    expect(calls.filter(c => c.p === "/api/panes/w1:p2/keys").map(c => c.body.keys)).toEqual([["down"], ["enter"], ["esc"]]);
    await w.happyDOM.abort(); w.close();
  } finally { fake.withPanel = false; }
});

test("Enter schickt ab, Shift+Enter macht eine neue Zeile", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Hallo";
  calls.length = 0;
  const se = key(w, ta, "Enter", { shiftKey: true });
  expect(se.defaultPrevented).toBe(false);
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
  const ev = key(w, ta, "Enter");
  expect(ev.defaultPrevented).toBe(true);
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "Hallo" });
  await w.happyDOM.abort(); w.close();
});

test("Pfeiltasten im leeren Feld holen frühere eigene Nachrichten, eigener Text wird nie überschrieben", async () => {
  fake.withHist = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "";
    expect(key(w, ta, "ArrowUp").defaultPrevented).toBe(true);
    expect(ta.value).toBe("dritte");
    key(w, ta, "ArrowUp"); expect(ta.value).toBe("zweite\nmit Zeile");
    key(w, ta, "ArrowUp"); expect(ta.value).toBe("erste");
    key(w, ta, "ArrowUp"); expect(ta.value).toBe("erste");
    key(w, ta, "ArrowDown"); expect(ta.value).toBe("zweite\nmit Zeile");
    key(w, ta, "ArrowDown"); key(w, ta, "ArrowDown"); expect(ta.value).toBe("");
    // Eigener Text: Pfeil bleibt normale Cursorbewegung
    ta.value = "mein Text";
    expect(key(w, ta, "ArrowUp").defaultPrevented).toBe(false);
    expect(ta.value).toBe("mein Text");
    // Geholte Nachricht bearbeitet: dann auch nicht mehr blättern
    ta.value = ""; key(w, ta, "ArrowUp"); ta.value += " geändert";
    expect(key(w, ta, "ArrowUp").defaultPrevented).toBe(false);
    expect(ta.value).toBe("dritte geändert");
    await w.happyDOM.abort(); w.close();
  } finally { fake.withHist = false; }
});

test("Offenes Terminal-Menü: Pfeile, Enter und Esc der Tastatur gehen ans Menü, solange das Feld leer ist", async () => {
  fake.withPanel = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "";
    calls.length = 0;
    for (const k of ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Enter", "Escape"]) expect(key(w, ta, k).defaultPrevented).toBe(true);
    // Die Tasten gehen asynchron raus: warten, bis alle sechs angekommen sind (feste Wartezeit ist unter Last zu kurz)
    await until(() => calls.filter(c => c.p === "/api/panes/w1:p2/keys").length >= 6 || null);
    expect(calls.filter(c => c.p === "/api/panes/w1:p2/keys").map(c => c.body.keys)).toEqual([["down"], ["up"], ["right"], ["left"], ["enter"], ["esc"]]);
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    expect(ta.value).toBe("");
    await w.happyDOM.abort(); w.close();
  } finally { fake.withPanel = false; }
});

test("Autovervollständigung bei '/': Vorschläge, Pfeile wählen, Tab/Enter übernimmt, Esc schließt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  const typeIn = async (v: string) => { ta.value = v; ta.dispatchEvent(new (w as any).Event("input", { bubbles: true })); await new Promise(r => setTimeout(r, 60)); };
  const names = () => [...d.querySelectorAll(".slash [data-slash]")].map((e: any) => e.dataset.slash);
  await typeIn("/c");
  expect(names()).toEqual(["clear", "compact", "commit-commands:commit", "mcp"]);
  await typeIn("/com");
  expect(names()).toEqual(["compact", "commit-commands:commit"]);
  key(w, ta, "ArrowDown");
  expect((d.querySelector(".slash .on") as any).dataset.slash).toBe("commit-commands:commit");
  calls.length = 0;
  expect(key(w, ta, "Enter").defaultPrevented).toBe(true);
  expect(ta.value).toBe("/commit-commands:commit ");
  expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
  expect(d.querySelector(".slash")).toBeNull();
  // Teil mitten im Namen passt auch, Klick übernimmt
  await typeIn("/mc");
  (d.querySelector('.slash [data-slash="mcp"]') as any).click();
  expect(ta.value).toBe("/mcp ");
  // Esc schließt, normaler Text zeigt nichts
  await typeIn("/cl");
  key(w, ta, "Escape");
  expect(d.querySelector(".slash")).toBeNull();
  await typeIn("hallo /c");
  expect(d.querySelector(".slash")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Autovervollständigung: vollständig getippter Befehl bleibt sichtbar, Enter schickt ihn dann direkt ab", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "/mcp"; ta.dispatchEvent(new (w as any).Event("input", { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  expect([...d.querySelectorAll(".slash [data-slash]")].map((e: any) => e.dataset.slash)).toEqual(["mcp"]);
  calls.length = 0;
  key(w, ta, "Enter");
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "/mcp" });
  expect(d.querySelector(".slash")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Autovervollständigung: nur '/' zeigt alle Befehle", async () => {
  fake.manyCmds = true;
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "/"; ta.dispatchEvent(new (w as any).Event("input", { bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  expect([...d.querySelectorAll(".slash [data-slash]")].length).toBe(20);
  fake.manyCmds = false;
  await w.happyDOM.abort(); w.close();
});

test("Senden, während im Terminal etwas blockt: Hinweis erscheint lange genug, Text bleibt im Feld", async () => {
  fake.blockSend = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const ta = d.getElementById("msg") as any;
    ta.value = "Wichtige Nachricht";
    key(w, ta, "Enter");
    await new Promise(r => setTimeout(r, 2600));
    const t = d.getElementById("toast") as any;
    expect(t.textContent).toContain("Menü offen");
    expect(t.classList.contains("show")).toBe(true);
    expect(ta.value).toBe("Wichtige Nachricht");
    await w.happyDOM.abort(); w.close();
  } finally { fake.blockSend = false; }
});

test("Arbeitender Agent: Dauer läuft sichtbar mit, Tokens stehen dabei, letzte Gruppe heißt 'Arbeitet gerade'", async () => {
  fake.withSpinner = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const t = d.querySelector(".feed .thinking") as any;
    expect(t.textContent).toContain("10 Min 47 s");
    expect(t.textContent).toContain("11,2k Tokens");
    expect(t.textContent).toContain("denkt nach");
    const sums = [...d.querySelectorAll(".feed details.work summary b")].map((x: any) => x.textContent);
    expect(sums).toEqual(["Hat gearbeitet", "Arbeitet gerade"]);
    // Eingereihte Nachricht: sichtbar, als wartend markiert, nach der Statuszeile
    const pend = d.querySelector(".feed .msg-user.pending") as any;
    expect(pend.textContent).toContain("Und das <hier> bitte auch");
    expect(pend.textContent).toContain("wartet");
    // Systemereignisse von Claude Code: eine dezente Zeile, keine Nachricht
    expect(d.querySelectorAll(".feed .msg-user.pending").length).toBe(1);
    const sys = d.querySelectorAll(".feed .msg-sys") as any;
    expect(sys.length).toBe(1);
    expect(sys[0].textContent).toContain("2 Systemmeldungen: repl-eval");
    expect(d.querySelector(".feed")!.textContent).not.toContain("<event");
    expect(d.querySelector(".feed")!.innerHTML.indexOf("pending")).toBeGreaterThan(d.querySelector(".feed")!.innerHTML.indexOf("thinking"));
    await new Promise(r => setTimeout(r, 2100));
    expect((d.querySelector(".feed .thinking") as any).textContent).not.toContain("10 Min 47 s");
    await w.happyDOM.abort(); w.close();
  } finally { fake.withSpinner = false; }
});

test("Verbrauch: Kosten-Chip im Agent, Tipp zeigt Input, Output und Kosten je Modell", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const chip = d.querySelector("[data-usage]") as any;
  expect(chip.textContent).toContain("80,23 $");
  chip.click();
  const sh = d.querySelector("#sheetHost .sheet") as any;
  const t = sh.textContent;
  expect(t).toContain("80,23 $");
  expect(t).toContain("241,7 Mio");   // Input gesamt
  expect(t).toContain("239,6 Mio");   // davon aus dem Cache
  expect(t).toContain("818k");        // Output
  expect(t).toContain("Opus 5.5");
  expect(t).toContain("Haiku 5.5");
  expect(t).toContain("30");          // Subagent-Antworten
  await w.happyDOM.abort(); w.close();
});

test("Frage mit Teilfragen: Fortschritt und Reiter statt roher Reiterzeile, Frage vollständig", async () => {
  const a = STATE.agents[0] as any, old = a.dialog;
  a.dialog = { hash: "multi000000000000", kind: "question", title: "Conda-Envs", question: "In Miniconda gibt es zwei Umgebungen. Brauchst du die noch?", detail: "", options: ["Können weg", "Als venv nachbauen", "Type something.", "Chat about this"], descs: ["Miniconda weg.", "Neu bauen.", "", ""], freeText: 3,
    tabs: [{ label: "Codex", done: true }, { label: "Conda-Envs", done: false }, { label: "ComfyUI", done: false }], step: 1 };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .perm.ask-q") as any;
    expect(card.querySelector(".q").textContent).toContain("In Miniconda gibt es zwei Umgebungen. Brauchst du die noch?");
    expect(card.querySelector(".qstep").textContent).toContain("Frage 2 von 3");
    const tabs = [...card.querySelectorAll(".qtabs span")].map((x: any) => x.className + ":" + x.textContent);
    expect(tabs).toEqual(["done:✓ Codex", "cur:Conda-Envs", ":ComfyUI"]);
    expect(card.textContent).not.toContain("Submit");
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; }
});

test("Mehrfachauswahl: Kästchen, Absenden-Knopf, Umschalten bei gleichem Hash wird neu gezeichnet", async () => {
  const a = STATE.agents[0] as any, old = a.dialog;
  const dlg = { hash: "msel000000000000", kind: "question", title: "Farben", question: "Welche Farben magst du?", detail: "", options: ["Rot", "Gruen", "Blau", "Type something", "Chat about this"], descs: ["Warm", "Frisch", "Ruhig", "", ""], freeText: 4,
    multi: true, checked: [false, true, false, false, false], submitAt: 4, cursor: 1, tabs: [{ label: "Farben", done: true }], step: 0 };
  a.dialog = dlg;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = () => d.querySelector(".feed .perm.ask-q") as any;
    const on = () => [...card().querySelectorAll("button[data-opt].on")].map((x: any) => x.dataset.opt);
    expect(on()).toEqual(["2"]);
    expect(card().textContent).not.toContain("Type something");
    const sub = card().querySelector('button[data-opt="submit"]');
    expect(sub.textContent).toContain("Auswahl absenden");
    FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map((x: any) => x.id === "w1:p1" ? { ...x, dialog: { ...dlg, checked: [true, true, false, false, false] } } : x) } });
    await new Promise(r => setTimeout(r, 800));
    expect(on()).toEqual(["1", "2"]);
    calls.length = 0;
    card().querySelector('button[data-opt="submit"]').click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/answer"))?.body).toEqual({ hash: "msel000000000000", option: "submit" });
    await w.happyDOM.abort(); w.close();
  } finally { a.dialog = old; }
});

test("Verworfene Nachricht (cache-tax): Karte mit Trotzdem senden und Nicht senden", async () => {
  fake.withDrop = "msg";
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  const card = await until(() => d.querySelector(".dropcard"));
  expect(card.textContent).toContain("Cache ist kalt");
  expect(card.textContent).toContain("Hallo nochmal");
  expect(card.querySelector("[data-dropsend]")!.textContent).toContain("1,03 $");
  (card.querySelector("[data-dropsend]") as any).click();
  // Auf den Aufruf warten statt fest 50 ms: der CI-Runner ist manchmal langsamer
  expect(await until(() => calls.find(c => c.p.endsWith("/dropped")))).toEqual({ m: "POST", p: "/api/agents/w1:p2/dropped", body: { id: "d1", send: true } });
  await until(() => !d.querySelector(".dropcard"));
  fake.withDrop = false;
  await w.happyDOM.abort(); w.close();
});

test("Verworfene Nachricht: Nicht senden holt den Text ins Eingabefeld zurück", async () => {
  fake.withDrop = "msg";
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  calls.length = 0;
  (d.querySelector(".dropcard [data-dropno]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p.endsWith("/dropped"))!.body).toEqual({ id: "d1", send: false });
  expect((d.getElementById("msg") as any).value).toContain("Hallo nochmal");
  fake.withDrop = false;
  await w.happyDOM.abort(); w.close();
});

test("Verworfene Nachricht ohne bekannten Text: nur Hinweis und Ausblenden", async () => {
  fake.withDrop = "nomsg";
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const card = d.querySelector(".dropcard")!;
  expect(card.querySelector("[data-dropsend]")).toBeNull();
  expect(card.textContent).toContain("nochmal");
  expect(card.querySelector("[data-dropno]")!.textContent).toContain("Ausblenden");
  fake.withDrop = false;
  await w.happyDOM.abort(); w.close();
});

test("Agent arbeitet und der Chat wird neu gezeichnet: das Eingabefeld bleibt dasselbe Element und behält den Fokus (iOS-Tastatur bleibt offen)", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 120));
  const ta = d.getElementById("msg") as any;
  ta.focus(); ta.value = "Ich tippe gerade"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
  let blurs = 0; ta.addEventListener("blur", () => blurs++);
  // Neuer Zustand während der Arbeit: Kontext und Plan ändern sich, Chat wird neu gezeichnet
  const next = { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, ctx: 72, plan: [["A", "done"], ["B", "done"]] } : a) };
  FakeWS.last!.push({ type: "state", data: next });
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector(".planbar")!.textContent).toContain("Plan 2/2");
  expect(d.getElementById("msg") === ta).toBe(true);
  expect(d.activeElement === ta).toBe(true);
  expect(ta.value).toBe("Ich tippe gerade");
  expect(blurs).toBe(0);
  // Wechsel zu einem anderen Agent baut das Feld dagegen neu
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 120));
  expect(d.getElementById("msg") === ta).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Neue Sitzung ohne Nachricht: aufgeräumte Startkarte statt Terminaltext, Modell aus dem Startbildschirm", async () => {
  fake.withWelcome = true;
  try {
    const w = await boot();
    const d = w.document;
    const W = { version: "2.1.330", model: "Haiku 5.5", modelId: "claude-haiku-5-5", effort: "low", plan: "Claude Ultra", cwd: "~/src/neu" };
    const next = { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "idle", title: "", project: "neu", cwd: "/home/alex/src/neu", hasHistory: false, welcome: W, model: "claude-haiku-5-5", effort: "low", plan: [], subs: 0, usage: null } : a) };
    FakeWS.last!.push({ type: "state", data: next });
    await new Promise(r => setTimeout(r, 30));
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    const card = d.querySelector(".welcomecard")!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("neu");
    expect(card.textContent).toContain("Haiku 5.5");
    expect(card.textContent).toContain("Claude Code 2.1.330");
    expect(card.textContent).toContain("erste Nachricht");
    expect(d.querySelector(".screenfeed")).toBeNull();
    expect(d.querySelector(".feed")!.textContent).not.toContain("reflect");
    expect(d.querySelector(".dhead b")!.textContent).toBe("neu");
    await w.happyDOM.abort(); w.close();
  } finally { fake.withWelcome = false; }
});

test("Tipp mit 'Verstanden': kein zusätzliches 'Ausblenden', das macht dasselbe", async () => {
  fake.withTip = true;
  fake.tipNow = TIP;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll(".tipcard button")].map(b => b.textContent)).toEqual(["Verstanden", "Im Chat besprechen"]);
  } finally { fake.withTip = false; fake.tipNow = null; }
});

test("Suche in allen Verläufen: Knopf ab 3 Zeichen, Enter sucht, Treffer markiert, beendete Sitzung wird fortgesetzt", async () => {
  const w = await boot();
  const d = w.document;
  const q = d.getElementById("q") as any;
  q.value = "tu"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect(d.querySelector("[data-tsearch]")).toBeNull();
  q.value = "tunnel"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  expect(d.querySelector("[data-tsearch]")!.textContent).toContain("„tunnel“ in allen Verläufen suchen");
  q.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await new Promise(r => setTimeout(r, 60));
  expect(lastQuery).toBe("?q=tunnel");
  const hits = [...d.querySelectorAll(".tshit")];
  expect(hits.length).toBe(2);
  expect(hits[0].querySelector("mark")!.textContent).toBe("Tunnel");
  // Snippet wird escaped
  expect(hits[0].querySelector(".tsx")!.innerHTML).toContain("&lt;b&gt;");
  expect(hits[1].textContent).toContain("läuft");
  calls.length = 0;
  (hits[0] as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Sitzung fortsetzen?");
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Fortsetzen") as any).click();
  await new Promise(r => setTimeout(r, 80));
  expect(calls.find(c => c.p === "/api/sessions/s7/resume")!.body).toEqual({ cwd: "/home/alex/src/web", kind: "claude" });
  await w.happyDOM.abort(); w.close();
});

test("Vorlesen: Knopf an der Antwort liest bereinigten Text, Schalter liest automatisch, wenn der Agent fertig ist", async () => {
  const spoken: string[] = [];
  const w = await boot(w => {
    w.SpeechSynthesisUtterance = class { text: string; constructor(t: string) { this.text = t; } };
    w.speechSynthesis = { speak(u: any) { spoken.push(u.text); }, cancel() {}, getVoices: () => [] };
  });
  const d = w.document;
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  const btns = [...d.querySelectorAll(".feed [data-speak]")];
  // Nur die letzte Antwort der Runde hat einen Knopf
  expect(btns.length).toBe(1);
  (btns[0] as any).click();
  expect(spoken.join(" ")).toContain("Übersicht:");
  expect(spoken.join(" ")).not.toContain("|");
  expect(d.querySelector(".feed [data-speak]")!.classList.contains("on")).toBe(true);
  spoken.length = 0;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  (d.querySelector("[data-autoread]") as any).click();
  expect(d.querySelector("[data-autoread]")!.getAttribute("aria-pressed")).toBe("true");
  expect(spoken[0]).toContain("Vorlesen an");
  spoken.length = 0;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
  await new Promise(r => setTimeout(r, 80));
  expect(spoken.join(" ")).toContain("idlegame.");
  expect(spoken.join(" ")).toContain("Übersicht:");
  await w.happyDOM.abort(); w.close();
});

test("Dateien anhängen: kein Bild wird [Datei N], beim Senden der Pfad, im Verlauf der Name zum Herunterladen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  const ta = d.getElementById("msg") as any;
  ta.value = "Lies";
  calls.length = 0;
  const inp = d.getElementById("photoInput") as any;
  expect(inp.hasAttribute("accept")).toBe(false);
  expect(inp.multiple).toBe(true);
  const pdf = new (w as any).File([new Uint8Array([37, 80, 68, 70])], "Rechnung März.pdf", { type: "application/pdf" });
  const png = new (w as any).File([new Uint8Array([137, 80, 78, 71])], "a.png", { type: "image/png" });
  Object.defineProperty(inp, "files", { value: [pdf, png], configurable: true });
  inp.dispatchEvent(new (w as any).Event("change", { bubbles: true }));
  await new Promise(r => setTimeout(r, 150));
  expect(ta.value).toBe("Lies [Datei 1] [Bild 2] ");
  expect([...new Set(calls.map(c => c.p).filter(p => /\/(file|image)$/.test(p)))]).toEqual(["/api/agents/w1:p2/file", "/api/agents/w1:p2/image"]);
  // Backspace hinter [Datei 1] löscht den Platzhalter als Ganzes
  ta.value = "Lies [Datei 1] und";
  ta.setSelectionRange(14, 14);
  ta.dispatchEvent(new (w as any).KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
  expect(ta.value).toBe("Lies und");
  ta.value = "Lies [Datei 1] [Bild 2] bitte";
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toBe("Lies [Datei 1] /home/alex/Bilder/herdr-app-x.png bitte");
  await w.happyDOM.abort(); w.close();
});

test("Geteilter Inhalt: Agent wählen, dann stehen Text und Anhänge im Eingabefeld und gehen als Pfade raus", async () => {
  const w = await boot(undefined, "/?share=abc");
  const d = w.document;
  await new Promise(r => setTimeout(r, 120));
  const picks = [...d.querySelectorAll("[data-share-to]")];
  expect(picks.length).toBe(2);
  (d.querySelector('[data-share-to="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 120));
  const ta = d.getElementById("msg") as any;
  expect(ta.value).toBe("Schau dir das an\nhttps://example.org/x [Bild 1] [Datei 2] ");
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body.text).toBe("Schau dir das an\nhttps://example.org/x /home/alex/bilder/herdr-app-1.png /home/alex/.config/herdr-app/uploads/2026-11-26T10-00-00-000Z/plan.pdf");
  await w.happyDOM.abort(); w.close();
});

test("!-Befehle stehen im Chat an ihrer Stelle: rechts, mit Uhrzeit, Ausgabe aufklappbar, laufende ohne Ausgabe", async () => {
  fake.withBash = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const order = [...d.querySelectorAll(".feed .msg-text, .feed .msg-bash")].map(e => e.className.split(" ")[0]);
    expect(order).toEqual(["msg-text", "msg-bash", "msg-bash", "msg-text"]);
    const [b1, b2] = [...d.querySelectorAll(".feed .msg-bash")];
    expect(b1.querySelector(".bash-cmd code")!.textContent).toBe("! ping -c 1 gw");
    expect(b1.querySelector(".bash-cmd small")!.textContent).toMatch(/\d\d:\d\d$/);
    expect(b1.querySelector("details.bash-out")!.hasAttribute("open")).toBe(true);
    expect(b1.querySelector("pre")!.textContent).toBe("PING gw\n1 received");
    expect(b1.querySelector("pre.err")!.innerHTML).toBe("warn &lt;x&gt;");
    expect(b1.querySelector("summary")!.textContent).toBe("Ausgabe, 3 Zeilen");
    expect(b2.querySelector(".bash-run")!.textContent).toBe("läuft …");
    await w.happyDOM.abort(); w.close();
  } finally { fake.withBash = false; }
});

test("!-Befehl von heute zeigt nur die Uhrzeit, ein älterer auch das Datum", async () => {
  const today = new Date(); today.setHours(9, 5, 0, 0);
  fake.quickFeed = [{ t: "bash", cmd: "alt", at: new Date(2026, 10, 30, 18, 42).getTime(), out: "ok" }, { t: "bash", cmd: "neu", at: today.getTime(), out: "ok" }];
  try {
    const w = await boot(), d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelectorAll(".feed .msg-bash").length === 2);
    const [a, b] = [...d.querySelectorAll(".feed .msg-bash .bash-cmd small")].map(e => e.textContent);
    expect(a).toMatch(/30.*11.*18:42|11.*30.*18:42/);
    expect(b).toBe("09:05");
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null as any; }
});

test("Ja/Nein-Frage am Ende der Antwort bekommt Knöpfe, die als Nachricht senden", async () => {
  const ag = STATE.agents[1] as any, was = ag.status;
  ag.status = "idle";
  try {
    const open = async (feed: any[]) => {
      fake.quickFeed = feed;
      const w = await boot();
      (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
      await new Promise(r => setTimeout(r, 100));
      return w;
    };
    let w = await open([{ t: "user", v: "mach" }, { t: "text", v: "Fertig, Tests grün.\n\nNoch nicht committet. **Soll ich committen und pushen?**" }]);
    const btns = [...w.document.querySelectorAll(".feed .quick button")] as any[];
    expect(btns.map(b => b.textContent)).toEqual(["Ja", "Nein"]);
    calls.length = 0;
    btns[0].click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "Ja (zu: „Soll ich committen und pushen?“)" });
    expect(btns[1].disabled).toBe(true);
    await w.happyDOM.abort(); w.close();
    // antworten-Block aus der Antwort: eigene Knöpfe mit eigenem Text, auch ohne Fragezeichen
    w = await open([{ t: "text", v: "Wenn du willst, räume ich auf:\n1. A\n2. B", opts: [{ label: "Beides", text: "Ja, räum A und B auf." }, { label: "Nur 1", text: "Nur A." }, { label: "Nein", text: "Nein, lass es." }] }]);
    const ob = [...w.document.querySelectorAll(".feed .quick button")] as any[];
    expect(ob.map(b => b.textContent)).toEqual(["Beides", "Nur 1", "Nein"]);
    calls.length = 0;
    ob[1].click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "Nur A." });
    await w.happyDOM.abort(); w.close();
    // keine Ja/Nein-Frage, Frage mitten im Text, oder schon beantwortet: keine Knöpfe
    for (const f of [
      [{ t: "text", v: "Welche Farbe hättest du gern?" }],
      [{ t: "text", v: "Soll ich das machen?\n\nIch mache es einfach." }],
      [{ t: "text", v: "Soll ich?" }, { t: "user", v: "Ja" }],
    ]) {
      w = await open(f);
      expect(w.document.querySelector(".feed .quick")).toBeNull();
      await w.happyDOM.abort(); w.close();
    }
  } finally { ag.status = was; fake.quickFeed = null; }
});

test("Antwortknöpfe auch, wenn nur noch Hintergrund-Agents laufen (Runde beendet), und sie senden sofort", async () => {
  const ag = STATE.agents[1] as any, was = ag.status;
  ag.status = "working";
  const feed = [{ t: "text", v: "Soll ich den Cache leeren?", opts: [{ label: "Ja", text: "Ja, leeren." }, { label: "Nein", text: "Nein, lassen." }] }];
  try {
    const open = async (extra: any) => {
      fake.quickFeed = feed; fake.quickFeedExtra = extra;
      const w = await boot();
      (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
      await new Promise(r => setTimeout(r, 100));
      return w;
    };
    // Agent arbeitet wirklich: keine Knöpfe
    let w = await open({});
    expect(w.document.querySelector(".feed .quick")).toBeNull();
    await w.happyDOM.abort(); w.close();
    w = await open({ turnDone: true });
    const btns = [...w.document.querySelectorAll(".feed .quick button")] as any[];
    expect(btns.map(b => b.textContent)).toEqual(["Ja", "Nein"]);
    calls.length = 0;
    btns[0].click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "Ja, leeren.", now: true });
    await w.happyDOM.abort(); w.close();
  } finally { ag.status = was; fake.quickFeed = null; fake.quickFeedExtra = {}; }
});

test("Antwortknöpfe bleiben an ihrer Antwort, zeigen die Wahl und senden später mit Verweis", async () => {
  const ag = STATE.agents[1] as any, was = ag.status;
  ag.status = "idle";
  const t1 = { t: "text", v: "Erledigt.\n\n**Soll ich A machen?**", opts: [{ label: "Ja", text: "Ja, mach A." }, { label: "Nein", text: "Nein, lass A." }] };
  const t2 = { t: "text", v: "A ist fertig. Noch B?", opts: [{ label: "Ja", text: "Ja, mach B." }, { label: "Nein", text: "Nein, lass B." }] };
  const open = async (feed: any[]) => {
    fake.quickFeed = feed;
    const w = await boot();
    (w.document.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    return w;
  };
  try {
    let w = await open([t1, { t: "user", v: "Ja, mach A." }, t2]);
    let q = [...w.document.querySelectorAll(".feed .quick")] as any[];
    expect(q.length).toBe(2);
    expect(q[0].dataset.qref).toBe("Soll ich A machen?");
    expect([...q[0].querySelectorAll("button")].map((b: any) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(q[1].dataset.qref).toBeUndefined();
    expect(q[1].querySelector("button")!.classList.contains("primary")).toBe(true);
    calls.length = 0;
    (q[0].querySelectorAll("button")[1] as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/prompt"))!.body).toEqual({ text: "> Soll ich A machen?\n\nNein, lass A.", vars: [{ n: "zitat", a: 2, b: 20 }] });
    await w.happyDOM.abort(); w.close();
    // Die nachträgliche Antwort steht mit Verweis im Chat und markiert den Knopf an der alten Antwort
    w = await open([t1, { t: "user", v: "Ja, mach A." }, t2, { t: "user", v: "> Soll ich A machen?\n\nNein, lass A." }]);
    q = [...w.document.querySelectorAll(".feed .quick")] as any[];
    expect([...q[0].querySelectorAll("button")].map((b: any) => b.getAttribute("aria-pressed"))).toEqual(["true", "true"]);
    expect([...q[1].querySelectorAll("button")].map((b: any) => b.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
    expect(q[1].dataset.qref).toBe("A ist fertig. Noch B?");
    const u = [...w.document.querySelectorAll(".feed .msg-user")].pop() as any;
    expect(u.querySelector(".uref")!.textContent).toBe("Soll ich A machen?");
    expect(u.textContent).toContain("Nein, lass A.");
    await w.happyDOM.abort(); w.close();
  } finally { ag.status = was; fake.quickFeed = null; }
});

test("Zitieren: ganze Antwort oder markierter Teil landet als Zitat im Eingabefeld", async () => {
  const long = "Erster Absatz.\n" + "x".repeat(700);
  fake.quickFeed = [{ t: "text", v: "Soll ich A oder B machen?\nZweite Zeile." }, { t: "user", v: "weiter" }, { t: "text", v: long }];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const qb = [...d.querySelectorAll(".feed [data-quote]")] as any[];
    expect(qb.length).toBe(2);
    const ta = d.getElementById("msg") as any;
    ta.value = "";
    qb[0].click();
    expect(ta.value).toBe("> Soll ich A oder B machen?\n> Zweite Zeile.\n\n");
    ta.value += "Nimm B.";
    qb[1].click();
    expect(ta.value.startsWith("> Soll ich A oder B machen?\n> Zweite Zeile.\n\nNimm B.\n\n> Erster Absatz.\n> xxx")).toBe(true);
    expect(ta.value.endsWith(" …\n\n") || ta.value.endsWith("…\n\n")).toBe(true);
    expect(ta.value.length).toBeLessThan(700);
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
});

test("Eigene Tipps (Codex, opencode): Karte, Wusste ich schon merkt auf dem Server, Besprechen zitiert", async () => {
  fake.quickFeed = [{ t: "user", v: "Hallo" }, { t: "text", v: "OK" }];
  fake.quickTip = { tag: "opencode-Tipp", line: "`/undo` nimmt zurück.", explanation: "Mehr dazu.", id: "oc-undo", own: true, options: [{ key: "known", label: "Knew this already" }, { key: "later", label: "Dismiss" }] };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector(".tipcard .tiph")!.textContent).toContain("opencode-Tipp");
    calls.length = 0;
    (d.querySelector('.tipcard [data-tipkey="known"]') as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p.endsWith("/tip"))!.body).toEqual({ key: "known", own: true, id: "oc-undo" });
    await new Promise(r => setTimeout(r, 800));
    calls.length = 0;
    (d.querySelector(".tipcard [data-tipchat]") as any).click();
    await new Promise(r => setTimeout(r, 50));
    expect((d.getElementById("msg") as any).value).toContain("> opencode-Tipp · `/undo` nimmt zurück.");
    expect(calls.find(c => c.p.endsWith("/tip"))!.body).toEqual({ key: "known", own: true, id: "oc-undo" });
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; fake.quickTip = null; }
});

// ---------- Senden ----------
test("Senden: Doppeltipp schickt einmal, Weitergetipptes bleibt, Fehler bringt den Text zurück", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  const ta = d.getElementById("msg") as any;
  fake.promptDelay = 150;
  try {
    ta.value = "Eins";
    calls.length = 0;
    (d.querySelector("[data-send]") as any).click();
    (d.querySelector("[data-send]") as any).click();
    await tick(20);
    // Feld ist sofort leer, Tippen während der Anfrage
    expect(ta.value).toBe("");
    ta.value = "Zwei";
    await tick(250);
    await eventually(() => {
      expect(calls.filter(c => c.p === "/api/agents/w1:p2/prompt").length).toBe(1);
      expect(ta.value).toBe("Zwei");
    });
  } finally { fake.promptDelay = 0; }
  fake.blockSend = true;
  try {
    ta.value = "Drei";
    (d.querySelector("[data-send]") as any).click();
    await tick(150);
    await eventually(() => expect(ta.value).toBe("Drei"));
  } finally { fake.blockSend = false; }
  await w.happyDOM.abort(); w.close();
});

test("Senden während eines Uploads geht an den Agent, der beim Tippen offen war", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  const ta = d.getElementById("msg") as any;
  ta.value = "";
  fake.uploadDelay = 200;
  try {
    const inp = d.getElementById("photoInput") as any;
    const file = new (w as any).File([new Uint8Array([1, 2, 3])], "plan.pdf", { type: "application/pdf" });
    Object.defineProperty(inp, "files", { value: [file], configurable: true });
    inp.dispatchEvent(new (w as any).Event("change", { bubbles: true }));
    ta.value += "für B"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
    calls.length = 0;
    (d.querySelector("[data-send]") as any).click();
    await tick(30);
    // Wechsel zum anderen Agent, dort steht schon ein Entwurf
    (d.querySelector('#listBody [data-agent="w1:p1"]') as any).click();
    await tick(60);
    const ta2 = d.getElementById("msg") as any;
    ta2.value = "Entwurf A"; ta2.dispatchEvent(new w.Event("input", { bubbles: true }));
    await tick(300);
    const sent = calls.filter(c => c.p.endsWith("/prompt"));
    expect(sent.length).toBe(1);
    expect(sent[0].p).toBe("/api/agents/w1:p2/prompt");
    expect(sent[0].body.text).toContain("für B");
    expect(sent[0].body.text).toContain("Rechnung_März.pdf");
    expect((d.getElementById("msg") as any).value).toBe("Entwurf A");
  } finally { fake.uploadDelay = 0; }
  await w.happyDOM.abort(); w.close();
});

test("Terminal: mehrfaches Umschalten startet keine weiteren Abfrageschleifen", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  for (let i = 0; i < 4; i++) { (d.querySelector('[data-view="term"]') as any).click(); await tick(2); }
  calls.length = 0;
  await tick(2100);
  const n = calls.filter(c => c.p === "/api/panes/w1:p2/screen").length;
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(3);
  await w.happyDOM.abort(); w.close();
});

test("Live-Update im Chat: aufgeklappte Schritte bleiben offen, Fokus bleibt auf dem Knopf", async () => {
  fake.quickFeed = [{ t: "user", v: "a" }, { t: "tool", k: "Bash", a: "x", s: "ok" }, { t: "tool", k: "Bash", a: "y", s: "ok" }, { t: "text", v: "Zwischenstand" }, { t: "user", v: "b" }];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(150);
    const det = d.querySelector("details.work") as any;
    expect(det.open).toBe(false);
    (det.querySelector("summary") as any).click();
    det.open = true;
    const q = d.querySelector("[data-quote]") as any;
    q.focus();
    fake.quickFeed = [...fake.quickFeed, { t: "text", v: "Neu" }];
    FakeWS.last!.push({ type: "feed", pane: "w1:p2" });
    await tick(150);
    await eventually(() => {
      expect(d.querySelector(".feed")!.textContent).toContain("Neu");
      expect((d.querySelector("details.work") as any).open).toBe(true);
      expect((d.activeElement as any).dataset.quote).toBe(q.dataset.quote);
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; }
});

test("Vorlagen: Knopf am Eingabefeld, Einfügen an der Cursorposition oder hinten, Anlegen, Bearbeiten, Löschen, Entwurf speichern", async () => {
  fake.SNIPS = [{ id: "s1", title: "Tests", text: "Bitte alle Tests laufen lassen." }, { id: "s2", title: "Review <b>", text: "Mach ein Review." }];
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  const ta = d.getElementById("msg") as any;
  const openSn = async (focus = false) => {
    const b = d.querySelector("[data-snippets]") as any;
    if (focus) b.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
    b.click(); await tick(60);
  };
  await openSn();
  expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Vorlagen");
  const uses = () => [...d.querySelectorAll("#sheetHost [data-snip-use]")] as any[];
  expect(uses().length).toBe(2);
  // Titel ist Nutzerinhalt: maskiert und nicht übersetzt
  expect(uses()[1].querySelector("b[data-noi18n]").textContent).toBe("Review <b>");
  // Ohne Cursor im Feld: hinten anhängen
  ta.value = "Hallo";
  uses()[0].click();
  await tick(30);
  await eventually(() => {
    expect(ta.value).toBe("Hallo\nBitte alle Tests laufen lassen.");
    expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  });
  // Mit Cursor im Feld: an der Stelle einfügen
  ta.value = "AB"; ta.focus(); ta.setSelectionRange(1, 1);
  await openSn(true);
  uses()[1].click();
  await tick(30);
  await eventually(() => expect(ta.value).toBe("AMach ein Review.B"));
  // Neue Vorlage anlegen
  await openSn();
  (d.querySelector("#sheetHost [data-snip-new]") as any).click();
  await tick(20);
  (d.getElementById("snTitle") as any).value = "Deploy";
  (d.getElementById("snText") as any).value = "Bitte deployen.";
  calls.length = 0;
  (d.querySelector("#sheetHost [data-snip-save]") as any).click();
  await tick(60);
  const put = calls.find(c => c.p === "/api/snippets" && c.m === "PUT")!;
  expect(put.body.snippets.length).toBe(3);
  expect(put.body.snippets[2]).toMatchObject({ title: "Deploy", text: "Bitte deployen." });
  expect(uses().length).toBe(3);
  // Bearbeiten
  (d.querySelector('#sheetHost [data-snip-edit="s1"]') as any).click();
  await tick(20);
  await eventually(() => expect((d.getElementById("snText") as any).value).toBe("Bitte alle Tests laufen lassen."));
  (d.getElementById("snText") as any).value = "Nur die schnellen Tests.";
  calls.length = 0;
  (d.querySelector("#sheetHost [data-snip-save]") as any).click();
  await tick(60);
  await eventually(() => expect(calls.find(c => c.p === "/api/snippets")!.body.snippets[0]).toEqual({ id: "s1", title: "Tests", text: "Nur die schnellen Tests." }));
  // Leerer Text wird nicht gespeichert
  (d.querySelector("#sheetHost [data-snip-new]") as any).click();
  await tick(20);
  calls.length = 0;
  (d.querySelector("#sheetHost [data-snip-save]") as any).click();
  await tick(40);
  await eventually(() => {
    expect(calls.some(c => c.p === "/api/snippets" && c.m === "PUT")).toBe(false);
    expect(d.querySelector("#toast")!.textContent).toBe("Bitte einen Text für die Vorlage angeben");
  });
  (d.querySelector("#sheetHost [data-snip-back]") as any).click();
  await tick(20);
  // Löschen
  (d.querySelector('#sheetHost [data-snip-edit="s2"]') as any).click();
  await tick(20);
  calls.length = 0;
  (d.querySelector("#sheetHost [data-snip-del]") as any).click();
  await tick(60);
  await eventually(() => {
    expect(calls.find(c => c.p === "/api/snippets")!.body.snippets.map((x: any) => x.id)).not.toContain("s2");
    expect(uses().length).toBe(2);
  });
  // Entwurf als Vorlage speichern
  ta.value = "Mein Entwurf";
  (d.querySelector("#sheetHost [data-snip-draft]") as any).click();
  await tick(20);
  await eventually(() => expect((d.getElementById("snText") as any).value).toBe("Mein Entwurf"));
  await w.happyDOM.abort(); w.close();
});

test("Agent-Menü: Verlauf als Markdown kopieren und teilen", async () => {
  fake.quickFeed = [{ t: "user", v: "Mach X" }, { t: "tool", k: "Bash", a: "ls -la\n  | grep `x`", s: "ok" }, { t: "text", v: "Erledigt **fett**" }, { t: "diff", f: "/home/alex/src/idlegame/a.ts", add: 1, del: 2, lines: ["@@ -1 +1 @@", "-a", "+b"] }, { t: "user", v: "Danke" }];
  try {
    let copied = "", shared: any = null;
    const w = await boot(win => {
      Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { copied = v; } } });
      (win as any).navigator.share = async (o: any) => { shared = o; };
    });
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    const item = (label: string) => [...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === label) as any;
    (d.querySelector("[data-agent-menu]") as any).click();
    item("Kopieren …").click();
    item("Verlauf als Markdown kopieren").click();
    await tick(60);
    await eventually(() => {
      expect(copied.startsWith("# idlegame: Prio 1\n")).toBe(true);
      expect(copied).toContain("- Agent: Claude (Sonnet 5.5)");
      expect(copied).toContain("- Ordner: ~/src/idlegame");
      expect(copied).toMatch(/- Datum: \S/);
      expect(copied).toContain("## Du\n\nMach X\n\n## Claude\n\n- Werkzeug Bash: `` ls -la | grep `x` ``\n\nErledigt **fett**\n\n- Bearbeitet: a.ts (+1 −2)\n\n## Du\n\nDanke");
      expect(d.getElementById("toast")!.textContent).toBe("Verlauf als Markdown kopiert");
    });
    (d.querySelector("[data-agent-menu]") as any).click();
    item("Verlauf als Markdown teilen").click();
    await tick(60);
    await eventually(() => {
      expect(shared.title).toBe("idlegame: Prio 1");
      expect(shared.text).toBe(copied.replace(/- Datum: .*/, shared.text.match(/- Datum: .*/)[0]));
    });
    await w.happyDOM.abort(); w.close();
    // Ohne navigator.share kein Teilen im Menü
    const w2 = await boot(win => { (win as any).navigator.share = undefined; });
    (w2.document.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    (w2.document.querySelector("[data-agent-menu]") as any).click();
    const labels = [...w2.document.querySelectorAll("#sheetHost button")].map((b: any) => b.textContent);
    expect(labels).toContain("Kopieren …");
    expect(labels).not.toContain("Verlauf als Markdown teilen");
    await w2.happyDOM.abort(); w2.close();
  } finally { fake.quickFeed = null; }
});

test("Verlauf als Markdown: ohne Steuerzeichen, Geheimnisse maskiert, Hinweis bei gekürztem Verlauf", async () => {
  const md = async (feed: any[], extra: any = {}) => {
    fake.quickFeed = feed; fake.quickFeedExtra = extra;
    let copied = "";
    const w = await boot(win => { Object.defineProperty(win.navigator, "clipboard", { configurable: true, value: { writeText: async (v: string) => { copied = v; } } }); });
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    (d.querySelector("[data-agent-menu]") as any).click();
    for (const l of ["Kopieren …", "Verlauf als Markdown kopieren"]) ([...d.querySelectorAll("#sheetHost button")].find((b: any) => b.textContent === l) as any).click();
    await tick(60);
    await w.happyDOM.abort(); w.close();
    return copied;
  };
  const OLD = "(Ältere Nachrichten sind nicht enthalten.)";
  try {
    const secrets = [
      "curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123' https://x.test/?token=supersecret123&q=1",
      "Schlüssel sk-ant-api03-abcdefghijklmnopqrstuv und sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX",
      "gh ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 und github_pat_11ABCDEFGHIJKLMNOPQRSTUV",
      "slack xoxb-1234567890-abcdefghij aws AKIAABCDEFGHIJKLMNOP",
      "password=hunter2hunter api_key: 'k3y-geheim-123'",
    ];
    let out = await md([{ t: "user", v: "Farbe \x1b[31mrot\x1b[0m\x07 Ende" }, { t: "text", v: secrets.join("\n") }, { t: "bash", cmd: "export TOKEN=abcdef123456 \x1b[?25l" }]);
    expect(out).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
    expect(out).toContain("Farbe rot Ende");
    for (const leak of ["abcdefghijklmnopqrstuvwxyz0123", "supersecret123", "sk-ant-api03", "sk-proj-", "ghp_", "github_pat_", "xoxb-", "AKIAABCDEFGHIJKLMNOP", "hunter2hunter", "k3y-geheim-123", "abcdef123456"]) expect(out).not.toContain(leak);
    expect(out).toContain("Authorization: Bearer <geheim>");
    expect(out).toContain("&q=1");
    expect(out).not.toContain(OLD);
    // Verlauf beginnt mitten in der Sitzung: Hinweis unter dem Kopf
    out = await md([{ t: "text", v: "Antwort" }, { t: "user", v: "Danke" }]);
    expect(out).toMatch(/- Datum: [^\n]*\n\n\(Ältere Nachrichten sind nicht enthalten\.\)\n\n## Claude/);
    // Server sagt es ausdrücklich
    out = await md([{ t: "user", v: "Hallo" }], { truncated: true });
    expect(out).toContain(OLD);
    out = await md([{ t: "text", v: "Hallo" }], { truncated: false });
    expect(out).not.toContain(OLD);
  } finally { fake.quickFeed = null; fake.quickFeedExtra = {}; }
});

test("Stopp-Knopf mit Hintergrund-Agents: zweimal tippen stoppt alles, erst Hintergrund-Agents, dann Hauptagent", async () => {
  const w = await boot(); const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, bg: 2 } : a) } });
  await tick(30);
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  calls.length = 0;
  (d.querySelector(".dhead [data-stop]") as any).click();
  await tick(20);
  expect(d.querySelector("#sheetHost h2")).toBeNull();
  expect(d.getElementById("toast")!.textContent).toBe("Nochmal tippen: alles stoppen, mit 2 Hintergrund-Agents");
  // Nur Aufrufe zählen, die etwas tun: ein noch laufendes Nachladen des Verlaufs (GET) vom Öffnen ist kein Stopp
  const acts = () => calls.filter(c => c.m !== "GET" && c.p.startsWith("/api/agents/w1:p2/")).map(c => c.p);
  expect(acts()).toEqual([]);
  (d.querySelector(".dhead [data-stop]") as any).click();
  await until(() => acts().length >= 2);
  expect(acts()).toEqual(["/api/agents/w1:p2/stop-background", "/api/agents/w1:p2/interrupt"]);
  expect(d.getElementById("toast")!.textContent).toBe("Gestoppt, dazu 2 Hintergrund-Agents");
  // Nur Hauptagent (Menü „Stoppen“): kein stop-background, Hinweis, dass sie weiterlaufen
  fake.interrupt = { ok: true, result: "interrupted", bg: 1 };
  try {
    calls.length = 0;
    await (w as any).HerdrApp.stopAgent("w1:p2");
    await tick(60);
    expect(calls.some(c => c.p.endsWith("/stop-background"))).toBe(false);
    expect(d.getElementById("toast")!.textContent).toBe("Unterbrochen, 1 Hintergrund-Agent läuft weiter");
  } finally { delete fake.interrupt; }
  await w.happyDOM.abort(); w.close();
});

test("Stopp-Knopf: nur solange der Agent arbeitet, nach zweitem Tippen unterbricht der Server (gleiche Logik wie MCP force/cancel)", async () => {
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p1"]') as any).click();
    await tick(100);
    await eventually(() => expect(d.querySelector(".dhead [data-stop]")).toBeNull());
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    const stop = d.querySelector(".dhead [data-stop]") as any;
    expect(stop.textContent).toBe("Stopp");
    calls.length = 0;
    stop.click();
    await tick(20);
    // Erstes Tippen: scharf, keine Rückfrage, nichts geht raus; bleibt scharf beim Neuzeichnen
    expect(d.querySelector("#sheetHost h2")).toBeNull();
    expect(d.getElementById("toast")!.textContent).toBe("Nochmal tippen: Agent unterbrechen");
    expect(calls.some(c => c.p.endsWith("/interrupt"))).toBe(false);
    FakeWS.last!.push({ type: "state", data: STATE });
    await tick(30);
    await eventually(() => expect(d.querySelector(".dhead [data-stop]")!.classList.contains("armed")).toBe(true));
    (d.querySelector(".dhead [data-stop]") as any).click();
    await tick(60);
    // Esc drückt der Server (actions.interrupt), nicht mehr die Seite
    expect(calls.filter(c => c.p === "/api/agents/w1:p2/interrupt").map(c => c.m)).toEqual(["POST"]);
    expect(calls.some(c => c.p.endsWith("/keys"))).toBe(false);
    expect(d.getElementById("toast")!.textContent).toBe("Unterbrochen");
    // Agent hört auf: Knopf weg
    FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done" } : a) } });
    await tick(30);
    await eventually(() => expect(d.querySelector(".dhead [data-stop]")).toBeNull());
    await w.happyDOM.abort(); w.close();
  } finally { delete fake.interrupt; }
});

test("Stopp-Knopf: Server meldet idle (inzwischen fertig), geleertes Eingabefeld oder Fehler", async () => {
  const confirmStop = async (d: any) => {
    (d.querySelector(".dhead [data-stop]") as any).click();
    await tick(20);
    (d.querySelector(".dhead [data-stop]") as any).click();
    await tick(80);
  };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    fake.interrupt = { ok: true, result: "idle" };
    await confirmStop(d);
    expect(d.getElementById("toast")!.textContent).toBe("Der Agent arbeitet nicht mehr");
    fake.interrupt = { ok: true, result: "interrupted", cleared: "Drucke die Rechnung" };
    await confirmStop(d);
    expect(d.getElementById("toast")!.textContent).toBe("Unterbrochen, Nachricht aus dem Eingabefeld entfernt");
    fake.interrupt = { error: "Der Agent wartet auf eine Antwort auf eine Frage oder Freigabe und arbeitet gerade nicht." };
    await confirmStop(d);
    expect(d.getElementById("toast")!.textContent).toContain("wartet auf eine Antwort");
    await w.happyDOM.abort(); w.close();
  } finally { delete fake.interrupt; }
});

test("Später senden: langes Drücken am Senden-Knopf, nach dem Limit oder zur Uhrzeit, Warteschlange zeigt die Zeit", async () => {
  const st = STATE as any, wasU = st.usage, a2 = st.agents[1], wasQ = a2.queue;
  const five = Date.now() + 2 * 3600_000, week = Date.now() + 3 * 86400_000;
  st.usage = { five: { pct: 90, resetsAt: five }, week: { pct: 40, resetsAt: week } };
  const at = Date.now() + 5 * 3600_000;
  a2.queue = [{ id: "q1", text: "Später bitte", at }];
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    // Warteschlange mit Zeitpunkt
    const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    // wie whenShort in der App: liegt der Zeitpunkt nicht mehr heute (abends plus einige Stunden), steht der Wochentag davor
    const when = (ms: number) => (new Date(ms).toDateString() === new Date().toDateString() ? "" : new Date(ms).toLocaleDateString("de-DE", { weekday: "short" }) + " ") + hhmm(ms);
    expect(d.querySelector(".queued small")!.textContent).toContain("Wird um " + when(at) + " gesendet");
    const longPress = async () => {
      const b = d.querySelector("[data-send]") as any;
      b.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
      await tick(650);
      b.dispatchEvent(new w.Event("pointerup", { bubbles: true }));
      b.click();
      await tick(30);
    };
    // Ohne Text: Hinweis, kein Menü
    await longPress();
    expect(d.querySelector("#sheetHost .sheet")).toBeNull();
    (d.getElementById("msg") as any).value = "Weiter mit Prio 2";
    calls.length = 0;
    await longPress();
    // Langes Drücken sendet nicht sofort
    expect(calls.some(c => c.p.endsWith("/prompt"))).toBe(false);
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Später senden");
    const five_b = d.querySelector('#sheetHost [data-later="five"]') as any;
    expect(five_b.textContent).toBe("Wenn das 5-Stunden-Limit zurückgesetzt ist (um " + when(five) + ")");
    expect(d.querySelector('#sheetHost [data-later="week"]')).not.toBeNull();
    five_b.click();
    await tick(80);
    await eventually(() => {
      expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "Weiter mit Prio 2", afterReset: "five" });
      expect((d.getElementById("msg") as any).value).toBe("");
      expect(d.querySelector("#toast")!.textContent).toContain("Wird um");
    });
    // Uhrzeit: heute, oder morgen, wenn schon vorbei
    (d.getElementById("msg") as any).value = "Abends";
    await longPress();
    (d.getElementById("laterTime") as any).value = "23:59";
    calls.length = 0;
    (d.querySelector('#sheetHost [data-later="at"]') as any).click();
    await tick(80);
    const b = calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body;
    expect(b.text).toBe("Abends");
    const t = new Date(b.at);
    expect([t.getHours(), t.getMinutes()]).toEqual([23, 59]);
    expect(b.at).toBeGreaterThan(Date.now());
    expect(b.at - Date.now()).toBeLessThan(86400_000);
    await w.happyDOM.abort(); w.close();
    // Ohne Limit in der Zukunft: nur die Uhrzeit
    st.usage = { five: { pct: 10, resetsAt: Date.now() - 1000 } };
    const w2 = await boot(); const d2 = w2.document;
    (d2.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(120);
    (d2.getElementById("msg") as any).value = "x";
    const b2 = d2.querySelector("[data-send]") as any;
    b2.dispatchEvent(new w2.Event("contextmenu", { bubbles: true, cancelable: true }));
    await tick(30);
    expect(d2.querySelector('#sheetHost [data-later="five"]')).toBeNull();
    expect(d2.querySelector('#sheetHost [data-later="week"]')).toBeNull();
    expect(d2.querySelector('#sheetHost [data-later="at"]')).not.toBeNull();
    await w2.happyDOM.abort(); w2.close();
  } finally { st.usage = wasU; a2.queue = wasQ; }
});

test("Am Rechner weitermachen: Menüeintrag nur mit handoff, Befehl im Codeblock, Kopieren", async () => {
  const a2 = STATE.agents[1] as any;
  let w = await boot(), d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(100);
  (d.querySelector("[data-agent-menu]") as any).click();
  expect([...d.querySelectorAll("#sheetHost [data-act]")].some(x => x.textContent === "Am Rechner weitermachen")).toBe(false);
  await w.happyDOM.abort(); w.close();
  const cmd = "cd '/home/alex/src/idlegame' && claude --resume s2";
  a2.handoff = cmd;
  try {
    let copied = "";
    w = await boot(win => { Object.defineProperty(win.navigator, "clipboard", { value: { writeText: async (v: string) => { copied = v; } }, configurable: true }); }); d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d.querySelector("[data-agent-menu]") as any).click();
    ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Am Rechner weitermachen") as any).click();
    await tick(20);
    await eventually(() => expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Am Rechner weitermachen"));
    const code = d.querySelector("#sheetHost pre[data-noi18n] code")!;
    expect(code.textContent).toBe(cmd);
    expect(d.querySelector("#sheetHost .hint")!.textContent).toBe("Vorher den Agent hier schlafen legen oder beenden, sonst arbeiten zwei Programme an derselben Sitzung.");
    (d.querySelector("#sheetHost [data-handoff-copy]") as any).click();
    await tick(20);
    await eventually(() => expect(copied).toBe(cmd));
    await w.happyDOM.abort(); w.close();
  } finally { delete a2.handoff; }
});

test("Später senden bei Codex: Knöpfe nach dem Zurücksetzen aus Codex' eigenem Abo, nicht aus Claudes", async () => {
  const st = STATE as any, ag = st.agents[1], was = { ...ag }, wasU = st.usage, wasC = st.usageCodex;
  const five = Date.now() + 3 * 3600_000;
  Object.assign(ag, { kind: "codex", model: "gpt-6-luna", effort: "medium", status: "idle", mode: null });
  st.usage = { five: { pct: 10, resetsAt: Date.now() + 3600_000 }, week: null };
  st.usageCodex = { five: { pct: 95, resetsAt: five }, week: null };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(150);
    (d.getElementById("msg") as any).value = "Später weiter";
    (d.querySelector("[data-send]") as any).dispatchEvent(new w.Event("contextmenu", { bubbles: true, cancelable: true }));
    await tick(30);
    const b = d.querySelector('#sheetHost [data-later="five"]') as any;
    expect(b).not.toBeNull();
    const hhmm = new Date(five).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    expect(b.textContent).toContain(hhmm);
    expect(d.querySelector('#sheetHost [data-later="week"]')).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally {
    // Felder, die es vorher nicht gab (kind), wieder entfernen: sonst bleibt der Agent für spätere Dateien ein Codex-Agent
    for (const k of Object.keys(ag)) if (!(k in was)) delete ag[k];
    Object.assign(ag, was); st.usage = wasU; st.usageCodex = wasC;
  }
});

// Jede Nachricht zeigt ihre Zeit: deine und die des Agents; von heute nur die Uhrzeit, ältere mit Datum
test("Chat: Nachrichten zeigen ihre Zeit, ältere mit Datum, ohne Zeit nichts", async () => {
  const today = new Date(); today.setHours(9, 5, 0, 0);
  const old = new Date(2026, 10, 30, 18, 42);
  fake.quickFeed = [{ t: "user", v: "Hallo", at: today.getTime() }, { t: "text", v: "Antwort", at: today.getTime() + 60_000 }, { t: "user", v: "alt", at: old.getTime() }, { t: "text", v: "ohne Zeit" }];
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const users = [...d.querySelectorAll(".feed .msg-user")] as any[];
    const texts = [...d.querySelectorAll(".feed .msg-text")] as any[];
    expect(users[0].querySelector(".msgtime").textContent).toBe("09:05");
    expect(texts[0].querySelector(".msgtime").textContent).toBe("09:06");
    expect(users[1].querySelector(".msgtime").textContent).toMatch(/30.*11.*18:42|11.*30.*18:42/);
    expect(texts[1].querySelector(".msgtime")).toBeNull();
    // Die Zeit ist nicht Teil des Texts, den man zitiert
    (texts[0].querySelector("[data-quote]") as any).click();
    expect((d.getElementById("msg") as any).value).toBe("> Antwort\n\n");
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null as any; }
});

test("Unbekannte Codex-Ansicht (Auffangnetz): Karte mit Bildschirmausschnitt und Tasten", async () => {
  fake.quickFeed = [{ t: "user", v: "Hallo" }];
  fake.quickFeedExtra = { panel: { text: "Neue Abfrage\n◉ Ja\n○ Nein", footer: "enter wählen · esc abbrechen", codex: true } };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .panelcard") as any;
    expect(card.querySelector(".q").textContent).toContain("Codex wartet auf eine Eingabe");
    expect(card.querySelector("pre").textContent).toBe("Neue Abfrage\n◉ Ja\n○ Nein");
    expect([...card.querySelectorAll("[data-pkey]")].map((b: any) => b.dataset.pkey)).toEqual(["left", "up", "down", "right", "enter", "tab", "esc"]);
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null; fake.quickFeedExtra = {}; }
});

test("Unbekannte Ansicht (Agent wartet): Karte bietet Melden an, Knopf öffnet den ausgefüllten Bericht in der Vorschau", async () => {
  fake.quickFeed = [{ t: "user", v: "Hallo" }];
  fake.quickFeedExtra = { panel: { text: "Do you want to proceed?\n❯ 1. Yes\n  2. No", footer: "", unknown: true, ver: "2.1.341" } };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .panelcard") as any;
    const btn = card.querySelector("[data-panelreport]") as any;
    expect(btn).not.toBeNull();
    calls.length = 0;
    btn.click();
    for (let i = 0; i < 100 && !calls.some(c => c.p === "/api/agents/w1:p2/report/preview"); i++) await new Promise(r => setTimeout(r, 20));
    const body = calls.find(c => c.p === "/api/agents/w1:p2/report/preview")!.body;
    expect(body.title).toContain("Ansicht nicht erkannt");
    expect(body.title).toContain("2.1.341");
    expect(body.text).toContain("Do you want to proceed?");
    expect(body.severity).toBe("high");
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null as any; fake.quickFeedExtra = {}; }
});

test("Brief von Claude Code: eigene Karte mit Umdrehen und Schließen statt Pfeiltasten", async () => {
  fake.quickFeed = [{ t: "user", v: "Hallo" }];
  fake.quickFeedExtra = { panel: { text: "Dear Dennis,\n\nThank you.", footer: "esc to close", letter: true } };
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const card = d.querySelector(".feed .panelcard") as any;
    expect(card.querySelector(".q").textContent).toContain("Brief von Claude Code");
    expect(card.querySelector("pre").textContent).toContain("Dear Dennis");
    expect([...card.querySelectorAll("[data-pkey]")].map((b: any) => b.dataset.pkey + ":" + b.textContent)).toEqual(["enter:Umdrehen", "esc:Schließen"]);
    calls.length = 0;
    card.querySelector('[data-pkey="esc"]').click();
    await new Promise(r => setTimeout(r, 50));
    expect(calls.find(c => c.p === "/api/panes/w1:p2/keys")!.body).toEqual({ keys: ["esc"] });
    await w.happyDOM.abort(); w.close();
  } finally { fake.quickFeed = null as any; fake.quickFeedExtra = {}; }
});

test("Menü ohne wartenden Agent (z. B. /mcp): Melden geht trotzdem, mit passendem Hinweis", async () => {
  fake.withPanel = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector(".feed .panelcard")).not.toBeNull();
    expect(d.querySelector("[data-panelreport]")).not.toBeNull();
    expect(d.querySelector(".panelreport")!.textContent).toContain("gehört hier keine Karte hin");
    await w.happyDOM.abort(); w.close();
  } finally { fake.withPanel = false; }
});

test("Angehaltene Nachricht (Cache kalt): Liste zeigt den Agent als wartend, mit Hinweis und Knopf", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: { ...STATE, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, status: "done", held: { title: "Cache ist kalt, Nachricht nicht gesendet" } } : a) } });
  await new Promise(r => setTimeout(r, 30));
  const card = d.querySelector('.card[data-card="w1:p2"]')!;
  expect(card.classList.contains("is-blocked")).toBe(true);
  expect(card.querySelector(".dot")!.classList.contains("blocked")).toBe(true);
  expect(card.textContent).toContain("Cache ist kalt");
  expect(card.querySelector('.ask [data-agent="w1:p2"]')).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});
