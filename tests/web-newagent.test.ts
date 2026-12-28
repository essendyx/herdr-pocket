// Web-Oberfläche: Neuer Agent, Startdialog, Worktrees, Codex und opencode. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { join } from "path";
import { eventually, boot, calls, change, fake, FakeWS, openProject, STATE, tick, until, useWebServer, withWt, WT_AGENT, X_AGENT } from "./helpers/web.ts";

useWebServer();

test("Neuer Agent mit Codex: Modell und Effort aus der Liste von Codex, beim Start als model/effort", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["codex", "claude"], localModel: "", telegram: false, mail: false, search: false, gh: false };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await new Promise(r => setTimeout(r, 150));
    // Codex ist die erste Art: Claude-Felder aus, Felder der Engine an, Vorgabe aus config.toml vorgewählt, als Liste wie bei Claude
    const P = '#engCfg [data-pick="new"][data-eng="codex"]';
    expect((d.getElementById("draftCfg") as any).hidden).toBe(true);
    expect((d.getElementById("engCfg") as any).hidden).toBe(false);
    expect([...d.querySelectorAll(P + '[data-k="model"]')].map((b: any) => b.dataset.val)).toEqual(["", "gpt-6.2-sol", "gpt-6-luna"]);
    expect(d.querySelector(P + '[data-k="model"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("");
    expect(d.getElementById("engCfg")!.textContent).toContain("Schnell und günstig");
    expect(d.querySelector(P + '[data-k="effort"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("medium");
    // Anderes Modell: Effort-Stufen wechseln mit, "ultra" gibt es nur dort; bisheriger Effort bleibt, wenn es ihn gibt
    (d.querySelector(P + '[data-k="model"][data-val="gpt-6.2-sol"]') as any).click();
    expect([...d.querySelectorAll(P + '[data-k="effort"]')].map((b: any) => b.dataset.val)).toContain("ultra");
    expect(d.querySelector(P + '[data-k="effort"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("medium");
    (d.querySelector(P + '[data-k="effort"][data-val="xhigh"]') as any).click();
    expect(d.querySelector(P + '[data-k="effort"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("xhigh");
    // Wechsel auf Claude zeigt dessen Felder, zurück auf Codex wieder die eigenen samt Wahl
    (d.querySelector('#kindChips [data-kind="claude"]') as any).click();
    expect((d.getElementById("draftCfg") as any).hidden).toBe(false);
    expect((d.getElementById("engCfg") as any).hidden).toBe(true);
    (d.querySelector('#kindChips [data-kind="codex"]') as any).click();
    expect(d.querySelector(P + '[data-k="effort"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("xhigh");
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
    expect(post.body).toMatchObject({ agent: "codex", model: "gpt-6.2-sol", effort: "xhigh" });
    expect(post.body.mode).toBeUndefined();
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; }
});

test("Neuer Agent mit Claude: ohne Wahl gilt der Effort des Modells, altes vorbelegtes high wird einmal geleert, eine Wahl bleibt", async () => {
  const open = async (stored?: any) => {
    const w = await boot(w => { if (stored) w.localStorage.setItem("herdr:newDraft", JSON.stringify(stored)); }); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await until(() => d.querySelector("#draftCfg [data-set]"));
    const eff = () => d.querySelector('#draftCfg [data-set="new-effort"][aria-pressed="true"]')!.getAttribute("data-val");
    const tap = (k: string, v: string) => (d.querySelector('#draftCfg [data-set="new-' + k + '"][data-val="' + v + '"]') as any).click();
    const start = async () => {
      calls.length = 0; (d.querySelector("[data-start]") as any).click();
      return (await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents"))).body;
    };
    return { w, eff, tap, start, end: async () => { await w.happyDOM.abort(); w.close(); } };
  };
  // Frisches Gerät: Standardmodell (Opus) mittel, Sonnet hoch; ohne Wahl entscheidet der Server
  let s = await open();
  expect(s.eff()).toBe("medium");
  s.tap("model", "sonnet"); expect(s.eff()).toBe("high");
  s.tap("model", "opus"); expect(s.eff()).toBe("medium");
  expect(await s.start()).toMatchObject({ agent: "claude", model: "opus", effort: "" });
  await s.end();
  // Entwurf von früher mit vorbelegtem high: einmal geleert
  s = await open({ mode: "auto", model: "", effort: "high", eng: {}, v: 2 });
  expect(s.eff()).toBe("medium");
  s.tap("effort", "high"); expect(s.eff()).toBe("high");
  expect((await s.start()).effort).toBe("high");
  await s.end();
  // Bewusste Wahl bleibt: nach der Umstellung auch high, vorher schon jede andere Stufe
  s = await open({ mode: "auto", model: "", effort: "high", eng: {}, v: 3 });
  expect(s.eff()).toBe("high"); await s.end();
  s = await open({ mode: "auto", model: "", effort: "xhigh", eng: {}, v: 2 });
  expect(s.eff()).toBe("xhigh"); await s.end();
});

test("Laufender Codex-Agent: Modell und Effort im Kopf, Wechsel schickt beides zusammen", async () => {
  const st = STATE as any, ag = st.agents[1], was = { ...ag };
  Object.assign(ag, { kind: "codex", model: "gpt-6-luna", effort: "medium", status: "idle", mode: null });
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    // Anzeigename aus der Liste von Codex statt des Kürzels
    const head = [...d.querySelectorAll(".cfgrow .cfg")].map((b: any) => b.textContent).join("|");
    expect(head).toContain("GPT-6-Luna");
    expect(head).toContain("Effortmittel");
    // Jeder Knopf zeigt nur seine Wahl: Modus nur den Modus
    (d.querySelector('.cfgrow [data-cfg="mode"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Modus");
    expect(d.querySelectorAll('#sheetHost [data-set="mode"]').length).toBe(2);
    expect(d.querySelector('#sheetHost [data-pick="cfg"]')).toBeNull();
    (d.querySelector("#sheetHost [data-close-btn]") as any).click();
    (d.querySelector('.cfgrow [data-cfg="effort"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Effort");
    expect(d.querySelector('#sheetHost [data-pick="cfg"][data-k="model"]')).toBeNull();
    // Effort-Stufen des aktuellen Modells, "ultra" gibt es bei Luna nicht
    expect([...d.querySelectorAll('#sheetHost [data-pick="cfg"][data-k="effort"]')].map((b: any) => b.dataset.val)).toEqual(["low", "medium", "high"]);
    (d.querySelector("#sheetHost [data-close-btn]") as any).click();
    (d.querySelector('.cfgrow [data-cfg="model"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(d.querySelector("#sheetHost h2")!.textContent).toBe("Modell");
    expect(d.querySelector('#sheetHost [data-pick="cfg"][data-k="effort"]')).toBeNull();
    const models = [...d.querySelectorAll('#sheetHost [data-pick="cfg"][data-k="model"]')].map((b: any) => b.dataset.val);
    expect(models).toEqual(["gpt-6.2-sol", "gpt-6-luna"]);
    expect(d.querySelector('#sheetHost [data-pick="cfg"][data-k="model"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("gpt-6-luna");
    calls.length = 0;
    (d.querySelector('#sheetHost [data-pick="cfg"][data-k="model"][data-val="gpt-6.2-sol"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    const post = calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/config")!;
    expect(post.body).toEqual({ model: "gpt-6.2-sol", effort: "medium" });
    // Effort allein: Modell geht mit, sonst nähme "codex resume" die Vorgabe
    (d.querySelector('.cfgrow [data-cfg="effort"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    calls.length = 0;
    (d.querySelector('#sheetHost [data-pick="cfg"][data-k="effort"][data-val="high"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/config")!.body).toEqual({ model: "gpt-6-luna", effort: "high" });
    await w.happyDOM.abort(); w.close();
  } finally { for (const k of Object.keys(ag)) delete ag[k]; Object.assign(ag, was); }
});

test("Neuer Agent ohne Projekte: Namensfeld für das neue Projekt ist sofort sichtbar", async () => {
  fake.noProjects = true;
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect((d.querySelector("#np") as any).value).toBe("__new__");
    expect(d.querySelector("#newProjectBox")!.classList.contains("on")).toBe(true);
    await w.happyDOM.abort(); w.close();
  } finally { fake.noProjects = false; }
  const w2 = await boot();
  (w2.document.querySelector("[data-new]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(w2.document.querySelector("#newProjectBox")!.classList.contains("on")).toBe(false);
  await w2.happyDOM.abort(); w2.close();
});

test("Shell: Agent hier starten fragt nach der Art, Codex geht an /agent; nur ein Agent eingerichtet: direkt mit Namen", async () => {
  const w = await boot();
  const d = w.document;
  // Shells stehen in der Ansicht Projekte, im Projekt selbst
  (d.querySelector('#rail [data-tab="projects"]') as any).click();
  (d.querySelector('[data-project="/home/alex/src/ideen"]') as any).click();
  const b = d.querySelector('[data-agent-here="w1:p5"]') as any;
  expect(b.textContent).toBe("Agent hier starten");
  b.click();
  const opts = [...d.querySelectorAll("#sheetHost [data-act]")].map(x => x.textContent);
  expect(opts).toEqual(["Claude Code", "Codex", "Antigravity", "OpenCode", "Abbrechen"]);
  calls.length = 0;
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Codex") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/shells/w1:p5/agent")!.body.agent).toBe("codex");
  FakeWS.last!.push({ type: "state", data: { ...STATE, features: { kinds: ["codex"], localModel: "", telegram: true, mail: true, search: true, gh: true } } });
  await new Promise(r => setTimeout(r, 50));
  const b2 = d.querySelector('[data-agent-here="w1:p5"]') as any;
  expect(b2.textContent).toBe("Codex hier starten");
  calls.length = 0;
  b2.click();
  await new Promise(r => setTimeout(r, 50));
  // Modell und Effort aus dem Katalog (Vorgabe von Codex), nie Claudes Modell
  expect(calls.find(c => c.p === "/api/shells/w1:p5/agent")!.body).toEqual({ agent: "codex" });
  await w.happyDOM.abort(); w.close();
});

test("Laufender opencode-Agent: Modell und Modus im Kopf, Wechsel schickt das Modell bzw. den Modus", async () => {
  const st = STATE as any, ag = st.agents[1], was = { ...ag };
  Object.assign(ag, { kind: "opencode", model: "litellm/qwen", effort: null, status: "idle", mode: null, sessionId: ag.sessionId || "ses_1" });
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 150));
    const head = [...d.querySelectorAll(".cfgrow .cfg")].map((b: any) => b.textContent).join("|");
    expect(head).toContain("Qwen lokal");
    expect(head).not.toContain("Effort");
    // Modus: opencodes Agents aus dem Katalog, ein Tipp schaltet im Agent um
    expect(head).toContain("Build");
    (d.querySelector('.cfgrow [data-cfg="mode"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll('#sheetHost [data-set="mode"]')].map((b: any) => b.textContent)).toEqual(["Build", "Plan", "Review"]);
    calls.length = 0;
    (d.querySelector('#sheetHost [data-set="mode"][data-val="plan"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/config")!.body).toEqual({ mode: "plan" });
    (d.querySelector('.cfgrow [data-cfg="model"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect([...d.querySelectorAll('#sheetHost [data-pick="cfg"][data-k="model"]')].map((b: any) => b.dataset.val)).toEqual(["litellm/qwen", "ollama/llama"]);
    calls.length = 0;
    (d.querySelector('#sheetHost [data-pick="cfg"][data-val="ollama/llama"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    expect(calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/config")!.body).toEqual({ model: "ollama/llama", effort: "default" });
    await w.happyDOM.abort(); w.close();
  } finally { for (const k of Object.keys(ag)) delete ag[k]; Object.assign(ag, was); }
});

test("Neuer Agent in eigenem Worktree: Schalter nur bei bestehendem Projekt, Branch geht als worktree mit, Projekte neu laden", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  const box = d.getElementById("wtBox") as any, sw = d.querySelector("[data-wt]") as any;
  expect(box.hidden).toBe(false);
  // idlegame ist belegt (w1:p2 im Hauptordner), trotzdem ist eigener Worktree anfangs aus
  expect(sw.getAttribute("aria-checked")).toBe("false");
  expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(false);
  // Neues Projekt: kein Worktree
  const np = d.getElementById("np") as any;
  np.value = "__new__"; np.dispatchEvent(new w.Event("change", { bubbles: true }));
  expect(box.hidden).toBe(true);
  np.value = "idlegame"; np.dispatchEvent(new w.Event("change", { bubbles: true }));
  expect(box.hidden).toBe(false);
  // Einschalten und wieder aus: kein worktree im Auftrag
  sw.click();
  expect(sw.getAttribute("aria-checked")).toBe("true");
  expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(true);
  sw.click();
  expect(sw.getAttribute("aria-checked")).toBe("false");
  expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(false);
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await tick(100);
  await eventually(() => expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body.worktree).toBeUndefined());
  // Mit Schalter: Vorschlag agent/<datum-uhrzeit>, eigener Name geht mit
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  await eventually(() => expect(d.querySelector("[data-wt]")!.getAttribute("aria-checked")).toBe("false"));
  (d.querySelector("[data-wt]") as any).click();
  expect(d.querySelector("[data-wt]")!.getAttribute("aria-checked")).toBe("true");
  expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(true);
  const br = d.getElementById("wtBranch") as any;
  expect(br.value).toMatch(/^agent\/\d{8}-\d{4}$/);
  // Ungültiger Name: Hinweis statt Anfrage
  br.value = "-kaputt name";
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await tick(60);
  await eventually(() => {
    expect(calls.some(c => c.m === "POST" && c.p === "/api/agents")).toBe(false);
    expect(d.querySelector("#toast")!.textContent).toBe("Branch-Name ungültig");
  });
  br.value = "feat/login";
  (d.querySelector("[data-start]") as any).click();
  // Auf Anfrage, Toast und Projektliste warten statt fester Zeit (unter Last in der CI zu kurz)
  await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents") || null);
  expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body).toMatchObject({ project: "idlegame", worktree: "feat/login" });
  await until(() => d.querySelector("#toast")!.textContent === "Agent gestartet in idlegame-feat-login" || null);
  await until(() => calls.some(c => c.m === "GET" && c.p === "/api/projects") || null);
  // Fehler vom Server als Toast
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  (d.querySelector("[data-wt]") as any).click();
  (d.getElementById("wtBranch") as any).value = "dup";
  (d.querySelector("[data-start]") as any).click();
  await until(() => d.querySelector("#toast")!.textContent === "Den Ordner idlegame-dup gibt es schon" || null);
  await w.happyDOM.abort(); w.close();
}, 20_000);   // viele Schritte mit Wartezeiten: die üblichen 5 s reichen auf einem ausgelasteten CI-Runner nicht

test("Worktree-Agent steht im Projekt smarthome und zeigt agent/1 in seiner Zeile", async () => {
  await withWt(async () => {
    const w = await boot(); const d = w.document;
    (d.querySelector('#rail [data-tab="projects"]') as any).click();
    await tick(30);
    const names = [...d.querySelectorAll("[data-project] .nm")].map((x: any) => x.textContent).sort();
    expect(names).toEqual(["ideen", "idlegame-x", "smarthome"]);
    (d.querySelector('[data-project="/home/alex/src/smarthome"]') as any).click();
    await tick(30);
    expect(d.querySelector('[data-agent="w1:p1"]')).not.toBeNull();
    expect(d.querySelector('[data-card="w1:p3"] .rline')!.textContent).toContain("agent/1");
    expect(d.querySelector('[data-card="w1:p1"] .rline')!.textContent).not.toContain("agent/");
    expect(d.querySelector('[data-agent="w1:p4"]')).toBeNull();
    await w.happyDOM.abort(); w.close();
  });
});

test("Startdialog: auch ein belegtes Projekt startet ohne eigenen Worktree, bis man ihn einschaltet", async () => {
  await withWt(async () => {
    const w = await boot(); const d = w.document;
    await openProject(w, "/home/alex/src/smarthome");
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    await eventually(() => {
      expect((d.getElementById("np") as any).value).toBe("smarthome");
      expect((d.getElementById("wtBox") as any).hidden).toBe(false);
      expect(d.querySelector("[data-wt]")!.getAttribute("aria-checked")).toBe("false");
      expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(false);
    });
    await w.happyDOM.abort(); w.close();
  });
  // Ein Schläfer im Hauptordner ändert daran nichts, auch nicht beim Wechsel auf das Projekt
  await withWt(async () => {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    const np = d.getElementById("np") as any;
    expect(np.value).toBe("idlegame");
    expect(d.querySelector("[data-wt]")!.getAttribute("aria-checked")).toBe("false");
    change(w, np, "smarthome");
    expect(d.querySelector("[data-wt]")!.getAttribute("aria-checked")).toBe("false");
    await w.happyDOM.abort(); w.close();
  }, { agents: [WT_AGENT], sleeping: [{ sessionId: "s9", project: "smarthome", cwd: "/home/alex/src/smarthome", title: "Schläft", kind: "claude", sleptAt: Date.now(), lastActive: Date.now() }] });
});

test("Startdialog: Projektordner mit Schrägstrich am Ende, Agent im Projekt steht unter Mit Agent zusammen", async () => {
  fake.PROJ = { root: "/home/alex/src/", shown: "~/src/", projects: ["idlegame", "smarthome"], repos: ["idlegame", "smarthome"] };
  try {
    await withWt(async () => {
      const w = await boot(); const d = w.document;
      await openProject(w, "/home/alex/src/smarthome");
      (d.querySelector("[data-new]") as any).click();
      await tick(150);
      await eventually(() => {
        expect((d.getElementById("np") as any).value).toBe("smarthome");
        expect(d.querySelector("[data-wt]")!.getAttribute("aria-checked")).toBe("false");
        expect((d.getElementById("wtWith") as any).hidden).toBe(false);
      });
      await w.happyDOM.abort(); w.close();
    });
  } finally { fake.PROJ = null; }
});

test("Startdialog: freies Projekt (idlegame ohne Agent im Hauptordner) startet ohne Worktree", async () => {
  await withWt(async () => {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    await eventually(() => {
      expect((d.getElementById("np") as any).value).toBe("idlegame");
      expect((d.getElementById("wtBox") as any).hidden).toBe(false);
      expect(d.querySelector("[data-wt]")!.getAttribute("aria-checked")).toBe("false");
      expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(false);
    });
    // Kein Agent im Projekt: keine Auswahl "Mit Agent zusammen"
    expect((d.getElementById("wtWith") as any).hidden).toBe(true);
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(100);
    const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
    expect(post.body.project).toBe("idlegame");
    expect(post.body.worktree).toBeUndefined();
    await w.happyDOM.abort(); w.close();
  });
  // Hauptordner frei, ein Agent läuft im Worktree: Auswahl da, der erste Eintrag folgt dem Schalter
  await withWt(async () => {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    change(w, d.getElementById("np"), "smarthome");
    const sw = d.querySelector("[data-wt]") as any, sel = d.getElementById("wtAgent") as any;
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect((d.getElementById("wtWith") as any).hidden).toBe(false);
    expect([...sel.options].map((o: any) => o.value)).toEqual(["", "w1:p3"]);
    expect(sel.options[0].textContent).toBe("Keiner");
    sw.click();
    expect(sel.options[0].textContent).toBe("Eigener Worktree");
    await w.happyDOM.abort(); w.close();
  }, { agents: [WT_AGENT] });
});

test("Startdialog: „Zusammen mit“ schickt den Ordner des gewählten Agents", async () => {
  await withWt(async () => {
    const w = await boot(); const d = w.document;
    await openProject(w, "/home/alex/src/smarthome");
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    const box = d.getElementById("wtWith") as any, sel = d.getElementById("wtAgent") as any, sw = d.querySelector("[data-wt]") as any;
    expect(box.hidden).toBe(false);
    // Anfangs "Keiner" (Schalter aus), dann alle laufenden Agents des Projekts (Hauptordner und Worktrees), keine Schläfer
    expect(sel.value).toBe("");
    expect([...sel.options].map((o: any) => o.value)).toEqual(["", "w1:p1", "w1:p3"]);
    expect(sel.options[0].textContent).toBe("Keiner");
    // Schalter an: der erste Eintrag heißt dann "Eigener Worktree"
    sw.click();
    expect(sel.options[0].textContent).toBe("Eigener Worktree");
    expect(sel.options[2].textContent).toContain("Login bauen");
    expect(sel.options[2].textContent).toContain("agent/1");
    change(w, sel, "w1:p3");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(sw.disabled).toBe(true);
    expect(d.getElementById("wtNameBox")!.classList.contains("on")).toBe(false);
    // Zurück auf den ersten Eintrag: Schalter wieder frei und wie beim Öffnen aus
    change(w, sel, "");
    expect(sw.disabled).toBe(false);
    expect(sw.getAttribute("aria-checked")).toBe("false");
    change(w, sel, "w1:p3");
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(100);
    const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
    expect(post.body.project).toBe("smarthome-agent-1");
    expect(post.body.worktree).toBeUndefined();
    // Mit dem Agent im Hauptordner: Hauptordner ohne Worktree
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    change(w, d.getElementById("wtAgent"), "w1:p1");
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(100);
    const post2 = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
    expect(post2.body.project).toBe("smarthome");
    expect(post2.body.worktree).toBeUndefined();
    await w.happyDOM.abort(); w.close();
  });
});

test("Startdialog: Projekt ohne Git zeigt keinen Worktree-Schalter", async () => {
  fake.PROJ = { root: "/home/alex/src", shown: "~/src", projects: ["idlegame", "notizen", "smarthome"], repos: ["idlegame", "smarthome"] };
  try {
    await withWt(async () => {
      const w = await boot(); const d = w.document;
      await openProject(w, "/home/alex/src/notizen");
      (d.querySelector("[data-new]") as any).click();
      await tick(150);
      await eventually(() => expect((d.getElementById("np") as any).value).toBe("notizen"));
      // Belegt, aber ohne Git: weder Schalter noch "Mit Agent zusammen"
      expect((d.getElementById("wtBox") as any).hidden).toBe(true);
      expect((d.getElementById("wtWith") as any).hidden).toBe(true);
      calls.length = 0;
      (d.querySelector("[data-start]") as any).click();
      await tick(100);
      const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
      expect(post.body.project).toBe("notizen");
      expect(post.body.worktree).toBeUndefined();
      await w.happyDOM.abort(); w.close();
    }, { agents: [STATE.agents[0], { ...X_AGENT, id: "w1:p6", project: "notizen", cwd: "/home/alex/src/notizen" }] });
  } finally { fake.PROJ = null; }
});

test("Übrig gebliebener Worktree mit Hinweis: Agent darin starten, trotzdem löschen nach Bestätigung", async () => {
  const worktrees = [{ name: "smarthome-alt", main: "/home/alex/src/smarthome", branch: "agent/alt", blocked: "1 Datei geändert" },
    { name: "smarthome-busy", main: "/home/alex/src/smarthome", branch: "agent/busy", blocked: "2 Commits nicht gepusht" },
    { name: "fremd-x", main: "/home/alex/src/fremd", branch: "agent/x", blocked: "Prüfung fehlgeschlagen" }];
  await withWt(async () => {
    const w = await boot(); const d = w.document;
    // Projekt nur mit übrigem Worktree steht in der Übersicht
    (d.querySelector('#rail [data-tab="projects"]') as any).click();
    await tick(30);
    expect(d.querySelector('[data-project="/home/alex/src/fremd"]')).not.toBeNull();
    (d.querySelector('[data-project="/home/alex/src/smarthome"]') as any).click();
    await tick(30);
    const rows = [...d.querySelectorAll(".wtleft")];
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain("agent/alt");
    expect(rows[0].textContent).toContain("1 Datei geändert");
    expect(rows[1].textContent).toContain("2 Commits nicht gepusht");
    // Trotzdem löschen: erst Rückfrage, dann DELETE mit force
    calls.length = 0;
    const del = (i: number) => {
      (d.querySelectorAll(".wtleft")[i].querySelector("[data-wt-menu]") as any).click();
      ([...d.querySelectorAll("#sheetHost [data-act]")].find((x: any) => x.textContent === "Trotzdem löschen") as any).click();
    };
    del(0);
    expect(calls.some(c => c.m === "DELETE")).toBe(false);
    expect(d.querySelector("#sheetHost h2")!.textContent).toContain("agent/alt");
    ([...d.querySelectorAll("#sheetHost [data-act]")].find((x: any) => x.textContent === "Trotzdem löschen") as any).click();
    await tick(80);
    await eventually(() => expect(calls.find(c => c.m === "DELETE")).toMatchObject({ p: "/api/worktrees/smarthome-alt", body: { force: true } }));
    // Fehler des Servers als Toast
    del(1);
    ([...d.querySelectorAll("#sheetHost [data-act]")].find((x: any) => x.textContent === "Trotzdem löschen") as any).click();
    await tick(80);
    await eventually(() => expect(d.querySelector("#toast")!.textContent).toBe("Der Worktree ist noch belegt"));
    // Agent darin starten: Startdialog mit dem Worktree-Ordner, ohne eigenen Worktree
    (d.querySelector('.wtleft [data-wt-start="smarthome-alt"]') as any).click();
    await tick(150);
    await eventually(() => {
      expect((d.getElementById("np") as any).value).toBe("smarthome-alt");
      expect((d.getElementById("wtBox") as any).hidden).toBe(true);
    });
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(100);
    const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
    expect(post.body.project).toBe("smarthome-alt");
    expect(post.body.worktree).toBeUndefined();
    // Der vorgewählte Ordner bleibt nur für diesen einen Start in der Liste
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    await eventually(() => expect([...(d.getElementById("np") as any).options].map((o: any) => o.value)).not.toContain("smarthome-alt"));
    await w.happyDOM.abort(); w.close();
  }, { worktrees });
});

// Die App kennt nur Projekte und Agents; Spaces legt der Server im Hintergrund an (einer je Projekt)
test("Projekte statt Spaces: Übersicht je Ordner, Projekt beenden, Start ohne Space-Auswahl, nirgends das Wort Space", async () => {
  const w = await boot(); const d = w.document;
  await new Promise(r => setTimeout(r, 100));
  const noSpace = () => expect(d.body.textContent!.toLowerCase()).not.toMatch(/\bspaces?\b/);
  expect(d.querySelector('[data-tab="spaces"]')).toBeNull();
  (d.querySelector('#rail [data-tab="projects"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  const names = [...d.querySelectorAll("[data-project] .nm")].map((x: any) => x.textContent).sort();
  expect(names).toEqual(["ideen", "idlegame", "smarthome"]);
  noSpace();
  (d.querySelector('[data-project="/home/alex/src/smarthome"]') as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(d.querySelector("h2.space-h")!.textContent).toBe("smarthome");
  expect(d.querySelector('[data-agent="w1:p1"]')).not.toBeNull();
  expect(d.querySelector('[data-agent="w1:p2"]')).toBeNull();
  noSpace();
  // Projekt beenden: mit Rückfrage, dann an den Server
  calls.length = 0;
  (d.querySelector("[data-proj-menu]") as any).click();
  ([...d.querySelectorAll("#sheetHost [data-act]")].find((x: any) => x.textContent === "Projekt beenden") as any).click();
  expect(d.querySelector("#sheetHost h2")!.textContent).toContain("smarthome");
  ([...d.querySelectorAll("#sheetHost [data-act]")].find((x: any) => x.textContent === "Projekt beenden") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(calls.find(c => c.p === "/api/projects/close")?.body).toEqual({ dir: "/home/alex/src/smarthome" });
  // Neuer Agent: keine Space-Auswahl, nichts zu Spaces an den Server
  (d.querySelector("[data-new]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  expect(d.getElementById("nws")).toBeNull();
  noSpace();
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await new Promise(r => setTimeout(r, 100));
  const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
  expect(post.body.ws).toBeUndefined();
  expect(post.body.newSpace).toBeUndefined();
  await w.happyDOM.abort(); w.close();
});

test("Neuer Agent mit Name: Feld bei Claude und Codex, nicht bei opencode und Shell, geht als name mit", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["claude", "codex", "opencode"], localModel: "", telegram: false, mail: false, search: false, gh: false };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    const box = d.getElementById("nameBox") as any;
    expect(box.hidden).toBe(false);
    (d.querySelector('#kindChips [data-kind="opencode"]') as any).click();
    expect(box.hidden).toBe(true);
    (d.querySelector('#kindChips [data-kind="codex"]') as any).click();
    expect(box.hidden).toBe(false);
    (d.getElementById("nn") as any).value = "  Login bauen ";
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(100);
    await eventually(() => expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body).toMatchObject({ agent: "codex", name: "Login bauen" }));
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; }
});

test("Neuer Agent mit opencode: Modus (opencodes Agents) und Effort (Variante) wählbar, gehen als mode und effort mit", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["opencode"], localModel: "", telegram: false, mail: false, search: false, gh: false };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    const P = '#engCfg [data-pick="new"][data-eng="opencode"]';
    expect([...d.querySelectorAll(P + '[data-k="mode"]')].map((b: any) => b.textContent)).toEqual(["Build", "Plan", "Review"]);
    expect(d.querySelector(P + '[data-k="mode"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("build");
    (d.querySelector(P + '[data-k="mode"][data-val="plan"]') as any).click();
    expect(d.getElementById("engCfg")!.textContent).toContain("Liest und plant, ändert nichts");
    // Modell mit Varianten: Effort-Stufen mit Standard; der Modus bleibt bei der Modellwahl
    (d.querySelector(P + '[data-k="model"][data-val="ollama/llama"]') as any).click();
    expect([...d.querySelectorAll(P + '[data-k="effort"]')].map((b: any) => b.dataset.val)).toEqual(["default", "high"]);
    (d.querySelector(P + '[data-k="effort"][data-val="high"]') as any).click();
    expect(d.querySelector(P + '[data-k="mode"][aria-pressed="true"]')!.getAttribute("data-val")).toBe("plan");
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await tick(100);
    await eventually(() => expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body).toMatchObject({ agent: "opencode", model: "ollama/llama", effort: "high", mode: "plan" }));
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; }
});

test("Claude-Kopf: Modus, Modell und Effort öffnen je nur ihre Wahl, das Agent-Menü alles", async () => {
  const ag = (STATE as any).agents[1], was = ag.status;
  ag.status = "idle";
  try {
  const w = await boot(); const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(150);
  const groups = () => [...d.querySelectorAll('#sheetHost .field[role="group"]')].length;
  for (const [k, h] of [["mode", "Modus"], ["model", "Modell"], ["effort", "Effort"]]) {
    (d.querySelector('.cfgrow [data-cfg="' + k + '"]') as any).click();
    await tick(40);
    await eventually(() => {
      expect(d.querySelector("#sheetHost h2")!.textContent).toBe(h);
      expect(groups()).toBe(1);
    });
    expect(d.querySelector('#sheetHost .field[role="group"] label')).toBeNull();
    (d.querySelector("#sheetHost [data-close-btn]") as any).click();
  }
  (d.querySelector('.cfgrow [data-cfg="mode"]') as any).click();
  await tick(40);
  calls.length = 0;
  (d.querySelector('#sheetHost [data-set="mode"][data-val="plan"]') as any).click();
  await tick(60);
  await eventually(() => {
    expect(calls.find(c => c.m === "POST" && c.p === "/api/agents/w1:p2/config")!.body).toEqual({ mode: "plan" });
    expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  });
  (d.querySelector("[data-agent-menu]") as any).click();
  ([...d.querySelectorAll("#sheetHost [data-act]")].find(x => x.textContent === "Modus, Modell, Effort") as any).click();
  await tick(40);
  await eventually(() => expect(groups()).toBe(3));
  await w.happyDOM.abort(); w.close();
  } finally { ag.status = was; }
});

test("Neuer Agent: Leitung schickt lead true, schließt Autonom aus, verlangt eine erste Nachricht", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  const click = (el: any) => el.dispatchEvent(new (w as any).MouseEvent("click", { bubbles: true }));
  const lead = d.querySelector("[data-lead-new]")!, auto = d.querySelector("[data-autonom-new]")!;
  expect((d.getElementById("leadBox") as any).hidden).toBe(false);
  expect(lead.getAttribute("aria-checked")).toBe("false");
  // Autonom an, dann Leitung an: Autonom geht aus, und umgekehrt
  click(auto); expect(auto.getAttribute("aria-checked")).toBe("true");
  click(lead); expect(lead.getAttribute("aria-checked")).toBe("true"); expect(auto.getAttribute("aria-checked")).toBe("false");
  click(auto); expect(auto.getAttribute("aria-checked")).toBe("true"); expect(lead.getAttribute("aria-checked")).toBe("false");
  click(lead);
  calls.length = 0;
  (d.querySelector("[data-start]") as any).click();
  await tick(50);
  await eventually(() => {
    expect(d.querySelector("#toast")!.textContent).toBe("Leitung braucht eine erste Nachricht");
    expect(calls.find(c => c.m === "POST" && c.p === "/api/agents")).toBeUndefined();
  });
  (d.getElementById("nt") as any).value = "Baue den Export";
  (d.querySelector("[data-start]") as any).click();
  await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents") || null);
  const post = calls.find(c => c.m === "POST" && c.p === "/api/agents")!;
  expect(post.body).toMatchObject({ agent: "claude", project: "idlegame", prompt: "Baue den Export", lead: true });
  expect(post.body.autonomous).toBeUndefined();
  await w.happyDOM.abort(); w.close();
});

test("Neuer Agent: Leitung gibt es auch, wenn nur Codex eingerichtet ist, bei Shell und neuem Projekt nicht", async () => {
  const st = STATE as any, was = st.features;
  st.features = { kinds: ["codex"], localModel: "", telegram: false, mail: false, search: false, gh: false };
  try {
    const w = await boot(); const d = w.document;
    (d.querySelector("[data-new]") as any).click();
    await tick(150);
    await eventually(() => expect((d.getElementById("leadBox") as any).hidden).toBe(false));
    const lead = d.querySelector("[data-lead-new]")!;
    lead.dispatchEvent(new (w as any).MouseEvent("click", { bubbles: true }));
    (d.getElementById("nt") as any).value = "Zerlege das";
    calls.length = 0;
    (d.querySelector("[data-start]") as any).click();
    await until(() => calls.find(c => c.m === "POST" && c.p === "/api/agents") || null);
    expect(calls.find(c => c.p === "/api/agents")!.body).toMatchObject({ agent: "codex", lead: true });
    await w.happyDOM.abort(); w.close();
  } finally { st.features = was; }
  const w2 = await boot(); const d2 = w2.document;
  (d2.querySelector("[data-new]") as any).click();
  await tick(150);
  const box = d2.getElementById("leadBox") as any;
  expect(box.hidden).toBe(false);
  // Shell: kein Schalter Leitung (die Prüfung darf nicht still entfallen)
  const shell = d2.querySelector('#kindChips [data-kind="shell"]') as any;
  expect(shell).not.toBeNull();
  shell.click(); expect(box.hidden).toBe(true);
  (d2.querySelector('#kindChips [data-kind="claude"]') as any).click(); expect(box.hidden).toBe(false);
  // Neues Projekt: auch nicht
  const np = d2.getElementById("np") as any;
  np.value = "__new__"; np.dispatchEvent(new (w2 as any).Event("change", { bubbles: true }));
  expect(box.hidden).toBe(true);
  np.value = "idlegame"; np.dispatchEvent(new (w2 as any).Event("change", { bubbles: true }));
  expect(box.hidden).toBe(false);
  await w2.happyDOM.abort(); w2.close();
});

test("Neuer Agent: der Hinweis am Schalter Leitung sagt, dass eine erste Nachricht nötig ist (wie bei Autonom)", async () => {
  const w = await boot(); const d = w.document;
  (d.querySelector("[data-new]") as any).click();
  await tick(150);
  await eventually(() => {
    expect(d.getElementById("leadBox")!.textContent).toContain("Braucht eine erste Nachricht.");
    expect(d.getElementById("autoBox")!.textContent).toContain("Braucht eine erste Nachricht.");
  });
  await w.happyDOM.abort(); w.close();
});

test("Standard-Effort: Startdialog zeigt ihn je Modell, ein gemerkter Effort zählt nicht, ein Tipp schon", async () => {
  fake.EFFORTS = { claude: { opus: "medium" }, codex: { "gpt-6.2-sol": "low" } };
  try {
    const w = await boot(); const d = w.document;
    const open = async () => { (d.querySelector("[data-new]") as any).click(); await until(() => !!d.getElementById("draftCfg")); };
    const eff = (sel: string) => d.querySelector(sel + '[aria-pressed="true"]')!.getAttribute("data-val");
    const click = (sel: string) => (d.querySelector(sel) as any).click();
    const start = async () => { calls.length = 0; click("[data-start]"); await until(() => calls.some(c => c.m === "POST" && c.p === "/api/agents")); return calls.find(c => c.m === "POST" && c.p === "/api/agents")!.body; };
    const C = '#draftCfg [data-set="new-effort"]';
    await open();
    // Standardmodell ist Opus: der hinterlegte Standard, beim Start entscheidet der Server (kein Effort mitgeschickt)
    expect(eff(C)).toBe("medium");
    click('#draftCfg [data-set="new-model"][data-val="haiku"]');
    expect(eff(C)).toBe("high");
    click('#draftCfg [data-set="new-model"][data-val="opus"]');
    expect(eff(C)).toBe("medium");
    expect(await start()).toMatchObject({ model: "opus", effort: "" });
    // Ausdrücklich gewählt geht vor, gilt aber nur für diesen Start
    await until(() => !d.getElementById("draftCfg"));
    await open();
    click(C + '[data-val="max"]');
    expect(await start()).toMatchObject({ model: "opus", effort: "max" });
    await until(() => !d.getElementById("draftCfg"));
    await open();
    expect(eff(C)).toBe("medium");
    // Codex: Standard des neuen Modells, und er wandert beim Zurückwechseln nicht mit
    click('#kindChips [data-kind="codex"]');
    const P = '#engCfg [data-pick="new"][data-eng="codex"]';
    click(P + '[data-k="model"][data-val="gpt-6.2-sol"]');
    expect(eff(P + '[data-k="effort"]')).toBe("low");
    click(P + '[data-k="model"][data-val="gpt-6-luna"]');
    expect(eff(P + '[data-k="effort"]')).toBe("medium");
    // Hinterlegter Standard-Effort erscheint so, wie gestartet wird, nicht immer als "medium"
    click("[data-close-btn]");
    fake.EFFORTS = { claude: { opus: "max", sonnet: "low" } };
    await open();
    expect(eff(C)).toBe("max");
    click('#draftCfg [data-set="new-model"][data-val="sonnet"]');
    expect(eff(C)).toBe("low");
    await w.happyDOM.abort(); w.close();
  } finally { delete fake.EFFORTS; }
});
