// Web-Oberfläche: Aufträge und Hintergrund-KI. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, calls, STATE, tick, until, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Aufträge: eigener Tab mit Karte, Editor baut den Zeitplan, Speichern schickt alles", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  const card = d.querySelector(".jcard")!;
  expect(card.textContent).toContain("Morgen-Briefing");
  expect(card.textContent).toContain("werktags 07:00");
  expect(card.textContent).toContain("3 neue Mails");
  calls.length = 0;
  (d.querySelector("[data-job-run]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.m === "POST" && c.p === "/api/jobs/j1/run")).toBe(true);
  // Neuer Auftrag: wöchentlich Mo und Mi um 06:30, Haiku, Mail
  (d.querySelector("[data-job-new]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  (d.getElementById("jName") as any).value = "Wochenputz";
  (d.getElementById("jPrompt") as any).value = "Räum auf";
  (d.querySelector('[data-jkind="weekly"]') as any).click();
  (d.getElementById("jTime") as any).value = "06:30";
  (d.querySelector('[data-jday="3"]') as any).click();
  // Agent je Auftrag wählbar, vorgewählt die Hintergrund-KI (Claude); Modelle aus dem Katalog als Liste
  expect([...d.querySelectorAll("[data-jengine]")].map((x: any) => x.dataset.jengine)).toEqual(["claude", "codex", "agy", "opencode"]);
  expect(d.querySelector('[data-jengine][aria-pressed="true"]')!.getAttribute("data-jengine")).toBe("claude");
  (d.querySelector('[data-pick="job"][data-k="model"][data-val="haiku"]') as any).click();
  (d.getElementById("jEmail") as any).value = "ich@example.org";
  // Gruppe: Standard steht mit Namen da, die andere Gruppe ist wählbar
  const sel = d.getElementById("jTgChat") as any;
  expect(sel.options[0].textContent).toBe("Standard (Allgemein)");
  expect([...sel.options].map((o: any) => o.value)).toEqual(["", "-2"]);
  sel.value = "-2";
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  const post = calls.find(c => c.m === "POST" && c.p === "/api/jobs")!;
  expect(post.body).toMatchObject({ name: "Wochenputz", prompt: "Räum auf", cwd: "/home/alex/src/idlegame", cron: "30 6 * * 1,3", engine: "claude", model: "haiku", effort: "medium", email: "ich@example.org", telegram: true, tgChat: "-2" });
  await w.happyDOM.abort(); w.close();
});

test("Bearbeiten erkennt den Zeitplan wieder", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector('[data-job-edit="j1"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector('[data-jkind="weekdays"]')!.getAttribute("aria-pressed")).toBe("true");
  expect((d.getElementById("jTime") as any).value).toBe("07:00");
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/jobs/j1")!.body.cron).toBe("0 7 * * 1-5");
  await w.happyDOM.abort(); w.close();
});

test("Kopieren öffnet den Editor als neuen Auftrag mit allen Feldern", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector('[data-job-copy="j1"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(d.querySelector(".jedit h2")!.textContent).toBe("Auftrag kopieren");
  expect((d.getElementById("jName") as any).value).toBe("Morgen-Briefing (Kopie)");
  expect(d.querySelector("[data-jdel]")).toBeNull();
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.some(c => c.m === "PUT")).toBe(false);
  expect(calls.find(c => c.m === "POST" && c.p === "/api/jobs")!.body).toMatchObject({ name: "Morgen-Briefing (Kopie)", prompt: "Mails sichten", cwd: "/home/alex/src/idlegame", cron: "0 7 * * 1-5", model: "sonnet", effort: "medium", telegram: true, enabled: true });
  await w.happyDOM.abort(); w.close();
});

test("Aufgabe mit KI verbessern: Opus vorausgewählt, Modell wählbar, Rückgängig", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector('[data-job-edit="j1"]') as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect((d.getElementById("jOptModel") as any).value).toBe("");
  (d.getElementById("jPrompt") as any).value = "such radios";
  (d.getElementById("jName") as any).value = "Radios";
  const sel = d.getElementById("jOptModel") as any;
  sel.value = "claude|sonnet"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  calls.length = 0;
  (d.querySelector("[data-jopt]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  expect(calls.find(c => c.p === "/api/jobs/optimize")!.body).toMatchObject({ prompt: "such radios", name: "Radios", optEngine: "claude", optModel: "sonnet", cwd: "/home/alex/src/idlegame", telegram: true });
  expect((d.getElementById("jPrompt") as any).value).toBe("Besser: such radios");
  expect((d.getElementById("jName") as any).value).toBe("Radios");
  expect((d.getElementById("jOptModel") as any).querySelector("option[selected]").value).toBe("claude|sonnet");
  (d.querySelector("[data-jopt-undo]") as any).click();
  expect((d.getElementById("jPrompt") as any).value).toBe("such radios");
  expect(d.querySelector("[data-jopt-undo]")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Löschen auf der Karte fragt einmal nach", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  calls.length = 0;
  const b = d.querySelector('[data-job-del="j1"]') as any;
  b.click();
  await new Promise(r => setTimeout(r, 30));
  expect(b.textContent).toBe("Wirklich löschen?");
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  b.click();
  await new Promise(r => setTimeout(r, 30));
  expect(calls.some(c => c.m === "DELETE" && c.p === "/api/jobs/j1")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Telegram in den Funktionen aus: die Karte nennt Telegram nicht mehr als Ziel", async () => {
  const st = STATE as any, was = st.features;
  const open = async () => {
    const w = await boot();
    (w.document.querySelector('.tabbar [data-tab="jobs"]') as any).click();
    // Auf die Karte warten statt fest 80 ms: unter Last kommt die Liste der Aufträge später
    const text = (await until(() => w.document.querySelector(".jcard"))).textContent || "";
    await w.happyDOM.abort(); w.close();
    return text;
  };
  expect(await open()).toContain("Telegram");
  st.features = { kinds: ["claude", "codex", "agy", "opencode"], localModel: "", telegram: false, mail: true, search: true, gh: true };
  try {
    expect(await open()).not.toContain("Telegram");
    // Formular: neuer Auftrag ohne Telegram-Schalter; ein Auftrag, der es von früher noch an hat, zeigt ihn zum Ausschalten
    const w = await boot();
    const d = w.document;
    (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
    (await until(() => d.querySelector("[data-job-new]") as any)).click();
    await until(() => d.getElementById("jName"));
    expect(!!d.querySelector("[data-jtg]")).toBe(false);
    // Neu und Kopie fangen ohne Telegram an: der Server nähme es bei ausgeschalteter Funktion nicht an
    (d.getElementById("jName") as any).value = "Ohne Telegram";
    (d.getElementById("jPrompt") as any).value = "x";
    calls.length = 0;
    (d.querySelector("[data-jsave]") as any).click();
    expect((await until(() => calls.find(c => c.m === "POST" && c.p === "/api/jobs"))).body.telegram).toBe(false);
    (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
    await until(() => d.querySelector("[data-job-edit]"));
    (d.querySelector("[data-job-edit]") as any).click();
    await until(() => d.querySelector("[data-jtg]"));
    expect(d.querySelector("[data-jtg]")!.getAttribute("aria-checked")).toBe("true");
    expect(d.querySelector(".jrow")!.textContent).toContain("In den Einstellungen unter Funktionen ausgeschaltet, es wird nichts geschickt");
    expect(!!d.getElementById("jTgChat")).toBe(false);
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; }
});

test("Ohne Claude: Aufträge-Tab und Optimieren ausgeblendet", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["codex", "opencode"], localModel: "", telegram: true, mail: false, search: true, gh: true };
  try {
    const w = await boot();
    const d = w.document;
    await new Promise(r => setTimeout(r, 50));
    expect([...d.querySelectorAll('[data-tab="jobs"]')].every((b: any) => b.hidden)).toBe(true);
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector("[data-optimize]")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; }
});

test("Abo-Zeilen: Claude und ChatGPT untereinander, ChatGPT allein auch", async () => {
  const st = STATE as any, wu = st.usage;
  const later = Date.now() + 3 * 3600_000;
  st.usage = { at: 0, five: { pct: 40, resetsAt: later }, week: { pct: 20, resetsAt: later } };
  st.usageCodex = { at: 0, five: { pct: 7, resetsAt: later }, week: { pct: 85, resetsAt: later } };
  try {
    let w = await boot(); let d = w.document;
    await new Promise(r => setTimeout(r, 50));
    const lines = [...d.querySelectorAll("#quota .qline")].map((x: any) => x.textContent);
    expect(lines.length).toBe(2);
    expect(lines[0]).toContain("Claude"); expect(lines[1]).toContain("ChatGPT"); expect(lines[1]).toContain("85 %");
    // 85 % drei Stunden vor dem Zurücksetzen der Woche: hochgerechnet unter 90 %, reicht also
    expect(d.querySelectorAll("#quota .qline")[1].querySelectorAll(".mini")[1].className).toBe("mini ok");
    await w.happyDOM.abort(); w.close();
    st.usage = null;
    w = await boot(); d = w.document;
    await new Promise(r => setTimeout(r, 50));
    expect((d.getElementById("quota") as any).hidden).toBe(false);
    expect([...d.querySelectorAll("#quota .qline")].map((x: any) => x.textContent.slice(0, 7))).toEqual(["ChatGPT"]);
    await w.happyDOM.abort(); w.close();
  } finally { st.usage = wu; delete st.usageCodex; }
});

test("Limit-Ampel: Verbrauch gegen vergangene Zeit, grün, gelb, rot", async () => {
  const w = await boot();
  const P = (w as any).HerdrApp.limitPace, H = 3600_000, D = 24 * H, WEEK = 7 * D, now = Date.parse("2026-12-21T23:48:00");
  // Beispiel: 18 % nach gut zwei Tagen und fünf Stunden, Zurücksetzen Samstag 19 Uhr
  const sat = Date.parse("2026-12-26T19:00:00");
  let p = P({ pct: 18, resetsAt: sat }, WEEK, now);
  expect(p.lv).toBe("ok");
  expect(p.done).toBe(31);
  expect(p.proj).toBe(57);
  // Knapp: hochgerechnet 90 bis 100 %
  expect(P({ pct: 45, resetsAt: now + 3.5 * D }, WEEK, now).lv).toBe("tight");
  // Rot: 60 % nach der halben Woche, Limit wäre nach 5,83 Tagen erreicht, also vor dem Zurücksetzen
  p = P({ pct: 60, resetsAt: now + 3.5 * D }, WEEK, now);
  expect(p.lv).toBe("over");
  expect(Math.round((p.reachAt - (now - 3.5 * D)) / H)).toBe(140);
  expect(P({ pct: 100, resetsAt: now + D }, WEEK, now)).toMatchObject({ lv: "over", reachAt: 0 });
  // Erstes Zehntel des Fensters zählt wie ein Zehntel: 2 % nach einer Stunde der Woche ist noch grün
  expect(P({ pct: 2, resetsAt: now + WEEK - H }, WEEK, now).lv).toBe("ok");
  // 5 Stunden: 70 % nach 2 Stunden ist rot
  expect(P({ pct: 70, resetsAt: now + 3 * H }, 5 * H, now).lv).toBe("over");
  await w.happyDOM.abort(); w.close();
});

test("Limit-Ampel in der Abo-Zeile: Farbe, Zeitstrich und Erklärung", async () => {
  const st = STATE as any, wu = st.usage, D = 86400_000;
  st.usage = { at: 0, five: { pct: 90, resetsAt: Date.now() + 2.5 * 3600_000 }, week: { pct: 18, resetsAt: Date.now() + 4.8 * D } };
  try {
    const w = await boot(), d = w.document;
    await new Promise(r => setTimeout(r, 50));
    const [five, week] = [...d.querySelectorAll("#quota .qline .q")] as any[];
    expect(five.querySelector(".mini").className).toBe("mini over");
    expect(five.getAttribute("title")).toContain("Bei gleichem Tempo ist das Limit");
    expect(week.querySelector(".mini").className).toBe("mini ok");
    expect(week.querySelector(".mini b").getAttribute("style")).toBe("left:31%");
    expect(week.getAttribute("title")).toContain("18 % verbraucht, 31 % der Zeit vergangen.");
    expect(week.getAttribute("title")).toContain("Reicht bei gleichem Tempo bis zum Zurücksetzen.");
    // Tippen zeigt die Erklärung als Sheet (am Handy gibt es keinen Tooltip)
    week.click();
    await new Promise(r => setTimeout(r, 50));
    const sh = d.querySelector("#sheetHost .sheet") as any;
    expect(sh.querySelector("h2").textContent).toBe("Claude · Woche");
    expect(sh.textContent).toContain("18 % verbraucht, 31 % der Zeit vergangen.");
    expect(sh.textContent).toContain("Ampel: grün reicht");
    await w.happyDOM.abort(); w.close();
  } finally { st.usage = wu; }
});

test("Ohne Claude, aber mit Codex als Hintergrund-KI: Aufträge und Optimieren wieder da", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["codex", "opencode"], localModel: "", telegram: true, mail: false, search: true, gh: true };
  st.ai = { provider: "codex", jobs: true };
  try {
    const w = await boot();
    const d = w.document;
    await new Promise(r => setTimeout(r, 50));
    expect([...d.querySelectorAll('[data-tab="jobs"]')].some((b: any) => !b.hidden)).toBe(true);
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector("[data-optimize]")).not.toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; delete st.ai; }
});

test("Auftrag mit Codex oder opencode: Agent wählbar, Modelle und Effort aus deren Katalog, Speichern schickt engine", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector("[data-job-new]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.getElementById("jName") as any).value = "Codex-Lauf";
  (d.getElementById("jPrompt") as any).value = "Prüf was";
  (d.querySelector('[data-jengine="codex"]') as any).click();
  const P = '[data-pick="job"][data-eng="codex"]';
  expect([...d.querySelectorAll(P + '[data-k="model"]')].map((b: any) => b.dataset.val)).toEqual(["", "gpt-6.2-sol", "gpt-6-luna"]);
  expect(d.querySelector(P + '[data-k="model"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("");
  // Effort bei "Standardmodell": das Modell bleibt offen (Vorgabe beim Lauf), nur der Effort wird festgelegt
  (d.querySelector(P + '[data-k="effort"][data-val="high"]') as any).click();
  expect(d.querySelector(P + '[data-k="model"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("");
  expect((d.getElementById("jName") as any).value).toBe("Codex-Lauf");
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.find(c => c.m === "POST" && c.p === "/api/jobs")!.body).toMatchObject({ name: "Codex-Lauf", engine: "codex", model: "", effort: "high" });
  // opencode: Modelle des Anbieters; Effort (Variante) nur bei Modellen mit Varianten, Standard vorgewählt
  (d.querySelector("[data-job-new]") as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.getElementById("jName") as any).value = "Lokal";
  (d.getElementById("jPrompt") as any).value = "x";
  (d.querySelector('[data-jengine="opencode"]') as any).click();
  expect(d.querySelector('[data-pick="job"][data-k="effort"]')).toBeNull();
  (d.querySelector('[data-pick="job"][data-eng="opencode"][data-val="ollama/llama"]') as any).click();
  expect([...d.querySelectorAll('[data-pick="job"][data-k="effort"]')].map((b: any) => b.dataset.val)).toEqual(["default", "high"]);
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  await new Promise(r => setTimeout(r, 40));
  expect(calls.find(c => c.m === "POST" && c.p === "/api/jobs")!.body).toMatchObject({ engine: "opencode", model: "ollama/llama", effort: "default" });
  await w.happyDOM.abort(); w.close();
});

test("Hintergrund-KI Codex: Verbessern startet mit Codex, jede andere KI wählbar; Gespräch ebenso", async () => {
  const st = STATE as any, was = st.ai;
  st.ai = { provider: "codex", jobs: true };
  try {
    // ohne gemerkte Wahl aus anderen Tests
    const w = await boot(x => x.localStorage.removeItem("herdr:opt")); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    // Knopf zeigt die Hintergrund-KI (Codex), jede andere KI über „Alle Modelle“ wählbar
    expect(d.querySelector("[data-optimize] .optk .ek")!.textContent).toBe("X");
    (d.querySelector("[data-optimize]") as any).click();
    const cms = () => [...d.querySelectorAll("#ctxHost [data-cm]")] as any[];
    cms().find(b => b.textContent.includes("Alle Modelle"))!.click();
    (d.querySelector('[data-optset="opencode|ollama/llama"]') as any).click();
    await new Promise(r => setTimeout(r, 30));
    const ta = d.getElementById("msg") as any;
    ta.value = "mach was"; ta.dispatchEvent(new w.Event("input", { bubbles: true }));
    calls.length = 0;
    (d.querySelector("[data-optimize]") as any).click();
    cms()[0].click();
    await new Promise(r => setTimeout(r, 60));
    expect(calls.find(c => c.p === "/api/optimize")!.body).toMatchObject({ engine: "opencode", model: "ollama/llama" });
    (d.querySelector('.tabbar [data-tab="settings"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.getElementById("ttsGroup")!.textContent).toContain("KI und Modell im Gespräch");
    expect((d.getElementById("tPick") as any).querySelector("option[selected]").value.startsWith("codex|")).toBe(true);
    await w.happyDOM.abort(); w.close();
  } finally { st.ai = was; }
});

test("Auftrags-Editor: Tippen auf Zeitplan springt nicht nach oben, Speichern nur einmal", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await tick(100);
  (d.querySelector("[data-job-new]") as any).click();
  await tick(150);
  const sheet = d.querySelector("#sheetHost .sheet.jedit") as any;
  sheet.scrollTop = 200;
  (d.querySelector('[data-jkind="weekly"]') as any).click();
  await tick(20);
  await eventually(() => {
    expect(d.querySelector("#sheetHost .sheet.jedit")).toBe(sheet);
    expect(sheet.scrollTop).toBe(200);
    expect(d.querySelector("[data-jday]")).not.toBeNull();
  });
  (d.getElementById("jName") as any).value = "Test";
  (d.getElementById("jPrompt") as any).value = "Tu was";
  calls.length = 0;
  (d.querySelector("[data-jsave]") as any).click();
  (d.querySelector("[data-jsave]") as any).click();
  await tick(100);
  await eventually(() => expect(calls.filter(c => c.m === "POST" && c.p === "/api/jobs").length).toBe(1));
  await w.happyDOM.abort(); w.close();
});
