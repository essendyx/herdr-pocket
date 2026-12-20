// Web-Oberfläche: Sprachnachricht und Live-Gespräch. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { blocks, boot, calls, ev2, fake, FakeWS, feedVad, FRAME, STATE, useWebServer, voice } from "./helpers/web.ts";

useWebServer();

test("Sprachnachricht: Mikrofon nimmt auf, zweites Tippen schickt an /api/transcribe und setzt den Text ins Feld", async () => {
  const w = await boot();
  const d = w.document;
  const tracks: any[] = [];
  (w as any).navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => { const t = { stopped: false, stop() { this.stopped = true; } }; tracks.push(t); return [t]; } }) };
  class FakeMR {
    static isTypeSupported(t: string) { return t === "audio/mp4"; }
    mimeType = "audio/mp4"; state = "inactive"; ondataavailable: any; onstop: any;
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; this.ondataavailable?.({ data: new (w as any).Blob(["abc"], { type: "audio/mp4" }) }); setTimeout(() => this.onstop?.(), 0); }
  }
  (w as any).MediaRecorder = FakeMR;
  FakeWS.last!.push({ type: "state", data: { ...STATE, voice: true } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.getElementById("msg") as any).value = "Vorher";
  calls.length = 0;
  (d.querySelector("[data-mic]") as any).click();
  await new Promise(r => setTimeout(r, 50));
  expect(d.querySelector("[data-mic]")!.classList.contains("rec")).toBe(true);
  expect((d.getElementById("msg") as any).placeholder).toContain("Aufnahme");
  await new Promise(r => setTimeout(r, 800));
  (d.querySelector("[data-mic]") as any).click();
  await new Promise(r => setTimeout(r, 150));
  expect(calls.some(c => c.p === "/api/transcribe" && c.m === "POST")).toBe(true);
  expect((d.getElementById("msg") as any).value).toBe("Vorher Hallo aus Groq");
  expect(d.querySelector("[data-mic]")!.classList.contains("rec")).toBe(false);
  expect(tracks.every(t => t.stopped)).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Sprachnachricht: Pegel im Eingabefeld, nach 3 s Stille Warnung, mit Ton wieder normal", async () => {
  const w = await boot();
  const d = w.document;
  (w as any).navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) };
  class FakeMR {
    static isTypeSupported(t: string) { return t === "audio/mp4"; }
    mimeType = "audio/mp4"; ondataavailable: any; onstop: any;
    start() {}
    stop() { this.ondataavailable?.({ data: new (w as any).Blob(["abc"], { type: "audio/mp4" }) }); setTimeout(() => this.onstop?.(), 0); }
  }
  (w as any).MediaRecorder = FakeMR;
  let level = 0, closed = false;
  (w as any).AudioContext = class {
    state = "running";
    createAnalyser() { return { fftSize: 0, getFloatTimeDomainData(b: Float32Array) { b.fill(level); } }; }
    createMediaStreamSource() { return { connect() {} }; }
    close() { closed = true; }
  };
  FakeWS.last!.push({ type: "state", data: { ...STATE, voice: true } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-mic]") as any).click();
  await new Promise(r => setTimeout(r, 300));
  const wrap = () => d.getElementById("msg")!.parentNode as any;
  expect(wrap().querySelectorAll(".vu i").length).toBe(18);
  expect(wrap().classList.contains("vumute")).toBe(false);
  await new Promise(r => setTimeout(r, 3000));
  expect(wrap().classList.contains("vumute")).toBe(true);
  expect((d.getElementById("msg") as any).placeholder).toContain("kein Ton vom Mikrofon");
  expect(d.body.textContent).toContain("Ist es stummgeschaltet?");
  level = 0.1;
  await new Promise(r => setTimeout(r, 200));
  expect(wrap().classList.contains("vumute")).toBe(false);
  expect(parseInt((wrap().querySelector(".vu i:last-child") as any).style.height)).toBeGreaterThan(12);
  (d.querySelector("[data-mic]") as any).click();
  await new Promise(r => setTimeout(r, 150));
  expect(wrap().querySelector(".vu")).toBeNull();
  expect(closed).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("Diktieren in Prompt-Feldern: neuer Agent und neuer Auftrag haben den Knopf, der Text kommt hinter das Getippte", async () => {
  const w = await boot();
  const d = w.document;
  (w as any).navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) };
  (w as any).MediaRecorder = class {
    static isTypeSupported(t: string) { return t === "audio/mp4"; }
    mimeType = "audio/mp4"; ondataavailable: any; onstop: any;
    start() {}
    stop() { this.ondataavailable?.({ data: new (w as any).Blob(["abc"], { type: "audio/mp4" }) }); setTimeout(() => this.onstop?.(), 0); }
  };
  FakeWS.last!.push({ type: "state", data: { ...STATE, voice: true } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector("[data-new]") as any).click();
  await new Promise(r => setTimeout(r, 150));
  expect(d.querySelector('[data-dictate="nt"]')).not.toBeNull();
  (d.querySelector("#sheetHost [data-close-btn]") as any)?.click();
  (d.querySelector('.tabbar [data-tab="jobs"]') as any).click();
  await new Promise(r => setTimeout(r, 80));
  (d.querySelector("[data-job-new]") as any).click();
  await new Promise(r => setTimeout(r, 60));
  const ta = d.getElementById("jPrompt") as any;
  ta.value = "Räum auf";
  const b = d.querySelector('[data-dictate="jPrompt"]') as any;
  b.click();
  await new Promise(r => setTimeout(r, 50));
  expect(b.title).toBe("Stopp");
  expect(b.classList.contains("rec")).toBe(true);
  await new Promise(r => setTimeout(r, 800));
  calls.length = 0;
  b.click();
  await new Promise(r => setTimeout(r, 150));
  expect(calls.some(c => c.p === "/api/transcribe")).toBe(true);
  expect(ta.value).toBe("Räum auf Hallo aus Groq");
  expect(b.title).toBe("Diktieren");
  expect(b.querySelector("svg")).not.toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Sprachnachricht: Senden während der Aufnahme beendet sie, wartet auf den Text und schickt alles zusammen", async () => {
  const w = await boot();
  const d = w.document;
  (w as any).navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) };
  class FakeMR {
    static isTypeSupported(t: string) { return t === "audio/mp4"; }
    mimeType = "audio/mp4"; ondataavailable: any; onstop: any;
    start() {}
    stop() { this.ondataavailable?.({ data: new (w as any).Blob(["abc"], { type: "audio/mp4" }) }); setTimeout(() => this.onstop?.(), 0); }
  }
  (w as any).MediaRecorder = FakeMR;
  FakeWS.last!.push({ type: "state", data: { ...STATE, voice: true } });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.getElementById("msg") as any).value = "Vorher";
  (d.querySelector("[data-mic]") as any).click();
  await new Promise(r => setTimeout(r, 800));
  calls.length = 0;
  (d.querySelector("[data-send]") as any).click();
  await new Promise(r => setTimeout(r, 200));
  const order = calls.filter(c => c.p === "/api/transcribe" || c.p === "/api/agents/w1:p2/prompt").map(c => c.p);
  expect(order).toEqual(["/api/transcribe", "/api/agents/w1:p2/prompt"]);
  expect(calls.find(c => c.p === "/api/agents/w1:p2/prompt")!.body).toEqual({ text: "Vorher Hallo aus Groq" });
  expect((d.getElementById("msg") as any).value).toBe("");
  expect(d.querySelector("[data-mic]")!.classList.contains("rec")).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Gespräch: Kopfhörer-Knopf im Chat öffnet die Ansicht, ohne Mikrofon mit klarer Meldung, Beenden schließt", async () => {
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-talk]") as any).click();
  await new Promise(r => setTimeout(r, 30));
  expect(d.querySelector(".talk")).not.toBeNull();
  expect(d.querySelector(".talk .t")!.textContent).toContain("idlegame");
  expect(d.querySelector(".talk .tstatus")!.textContent).toContain("Mikrofon");
  (d.querySelector(".talk [data-talk-close]") as any).click();
  expect(d.querySelector(".talk")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Gespräch: Sätze werden beim Streamen sauber getrennt, Aufnahme wird 16-kHz-WAV", async () => {
  const w = await boot();
  const { takeSentences, wav } = (w as any).HerdrTalk._test;
  expect(takeSentences("Hallo! Wie geht", false)).toEqual([["Hallo!"], " Wie geht"]);
  expect(takeSentences("Version 3.5 ist da", false)).toEqual([[], "Version 3.5 ist da"]);
  expect(takeSentences("Rest ohne Punkt", true)).toEqual([["Rest ohne Punkt"], ""]);
  const b = wav([new (w as any).Float32Array(48000)], 48000);
  expect(b.size).toBe(44 + 16000 * 2);
  await w.happyDOM.abort(); w.close();
});

test("Erkennung: Reinreden in die laufende Wiedergabe kommt durch, trotz Silbenpausen und Rest-Echo", async () => {
  const w = await boot();
  const { makeVad } = (w as any).HerdrTalk._test;
  const v = makeVad(FRAME);
  const seq = [
    ...blocks(1000, () => [0.003, false]),                  // Raum still
    ...blocks(2000, i => [0.01 + 0.02 * Math.abs(Math.sin(i / 3)), true]),  // Begrüßung, Rest-Echo
    ...blocks(1000, voice(0.08, true, 0.02)),               // Nutzer redet rein
  ];
  const ev = feedVad(v, seq);
  expect(ev.length).toBe(1);
  const [at, kind] = ev[0].split(":");
  expect(kind).toBe("start");
  // Innerhalb von 400 ms nach Beginn des Reinredens
  expect((Number(at) - Math.round(3000 / FRAME)) * FRAME).toBeLessThan(400);
  await w.happyDOM.abort(); w.close();
});

test("Erkennung: das Echo der eigenen Stimme löst nicht aus und schraubt die Schwelle danach nicht hoch", async () => {
  const w = await boot();
  const { makeVad } = (w as any).HerdrTalk._test;
  const v = makeVad(FRAME);
  // Lautes Sprach-Echo mit Silbenrhythmus, mehrere Sätze mit kurzen Lücken dazwischen
  const echo = blocks(6000, i => [i % 30 < 2 ? 0.004 : 0.03 + 0.09 * Math.abs(Math.sin(i / 2.5)), i % 30 >= 2]);
  expect(feedVad(v, [...blocks(500, () => [0.003, false]), ...echo])).toEqual([]);
  // Nach der Wiedergabe gilt wieder die leise Schwelle: normales Sprechen startet schnell
  const after = feedVad(v, [...blocks(1500, () => [0.003, false]), ...blocks(400, voice(0.05, false))]);
  expect(after[0]).toMatch(/:start$/);
  expect(v.threshold(false)).toBeLessThan(0.02);
  await w.happyDOM.abort(); w.close();
});

test("Erkennung: Ende nach 750 ms Stille, zu kurze Geräusche werden verworfen", async () => {
  const w = await boot();
  const { makeVad } = (w as any).HerdrTalk._test;
  const v = makeVad(FRAME);
  const ev = feedVad(v, [...blocks(500, () => [0.003, false]), ...blocks(1500, voice(0.06, false)), ...blocks(1000, () => [0.003, false])]);
  expect(ev.map(e => e.split(":")[1])).toEqual(["start", "end"]);
  const v2 = makeVad(FRAME);
  const ev2 = feedVad(v2, [...blocks(500, () => [0.003, false]), ...blocks(200, () => [0.08, false]), ...blocks(1000, () => [0.003, false])]);
  expect(ev2.map(e => e.split(":")[1])).toEqual(["start", "short"]);
  await w.happyDOM.abort(); w.close();
});

test("Echo-Abschrift: was nur die eigene Stimme war, wird erkannt", async () => {
  const w = await boot();
  const { isEcho } = (w as any).HerdrTalk._test;
  expect(isEcho("der Agent baut gerade den Login", "Hallo! Der Agent baut gerade den Login und testet ihn.")).toBe(true);
  expect(isEcho("Stopp, sag mir lieber was zu den Tests", "Hallo! Der Agent baut gerade den Login.")).toBe(false);
  expect(isEcho("ja", "")).toBe(false);
  await w.happyDOM.abort(); w.close();
});

test("Gespräch: Reinreden in die Begrüßung stoppt die Wiedergabe und hört zu", async () => {
  let proc: any = null, paused = 0;
  const w = await boot(win => {
    // Mikrofon, Audio-Kontext und Lautsprecher als Attrappen
    win.AudioContext = class { sampleRate = 48000; state = "running"; destination = {}; resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
      createMediaStreamSource() { return { connect() {} }; }
      createScriptProcessor() { proc = { connect() {}, onaudioprocess: null }; return proc; }
      createGain() { return { gain: { value: 1 }, connect() {} }; } };
    Object.defineProperty(win.navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) }, configurable: true });
    win.Audio = class { src = ""; onplaying: any; onended: any; onerror: any; setAttribute() {} play() { setTimeout(() => this.onplaying && this.onplaying(), 1); return Promise.resolve(); } pause() { paused++; } };
    win.URL.createObjectURL = () => "blob:x"; win.URL.revokeObjectURL = () => {};
  });
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await new Promise(r => setTimeout(r, 100));
  (d.querySelector("[data-talk]") as any).click();
  // Begrüßung kommt an und wird vorgelesen
  for (let i = 0; i < 40 && d.querySelector(".talk")!.getAttribute("data-state") !== "speaking"; i++) await new Promise(r => setTimeout(r, 20));
  expect(d.querySelector(".talk")!.getAttribute("data-state")).toBe("speaking");
  expect(proc && proc.onaudioprocess).toBeTruthy();
  await new Promise(r => setTimeout(r, 20));
  const frame = (lvl: number) => ({ inputBuffer: { getChannelData: () => new (w as any).Float32Array(2048).fill(lvl) } });
  // Rest-Echo der Begrüßung, dann redet der Nutzer rein (mit Silbenpausen)
  for (let i = 0; i < 25; i++) proc.onaudioprocess(frame(0.015 + (i % 3) * 0.005));
  expect(d.querySelector(".talk")!.getAttribute("data-state")).toBe("speaking");
  for (let i = 0; i < 12; i++) proc.onaudioprocess(frame(i % 4 === 3 ? 0.02 : 0.09));
  expect(d.querySelector(".talk")!.getAttribute("data-state")).toBe("hearing");
  expect(paused).toBeGreaterThan(0);
  expect(d.querySelector(".tline.ai.cut")).not.toBeNull();
  (d.querySelector(".talk [data-talk-close]") as any).click();
  await w.happyDOM.abort(); w.close();
});

test("Gespräch: Auftrag nach fremdem Verlauf erscheint als Vorschlag, erst der Knopf schickt ihn an den Agent", async () => {
  fake.talkConfirm = "Tests laufen lassen";
  try {
    const w = await boot(win => {
      win.AudioContext = class { sampleRate = 48000; state = "running"; destination = {}; resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createMediaStreamSource() { return { connect() {} }; }
        createScriptProcessor() { return { connect() {}, onaudioprocess: null }; }
        createGain() { return { gain: { value: 1 }, connect() {} }; } };
      Object.defineProperty(win.navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) }, configurable: true });
      win.Audio = class { src = ""; onplaying: any; onended: any; onerror: any; setAttribute() {} play() { return Promise.resolve(); } pause() {} };
      win.URL.createObjectURL = () => "blob:x"; win.URL.revokeObjectURL = () => {};
    });
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await new Promise(r => setTimeout(r, 100));
    calls.length = 0;
    (d.querySelector("[data-talk]") as any).click();
    for (let i = 0; i < 40 && !d.querySelector(".tline.confirm"); i++) await new Promise(r => setTimeout(r, 20));
    const line = d.querySelector(".tline.confirm") as any;
    expect(line).not.toBeNull();
    expect(line.textContent).toContain("Tests laufen lassen");
    // Noch nichts an den Agent
    expect(calls.some(c => c.p.endsWith("/forward") || c.p.endsWith("/prompt"))).toBe(false);
    const btn = line.querySelector("button");
    expect(btn.textContent).toBe("An Agent senden");
    btn.click();
    await new Promise(r => setTimeout(r, 60));
    const c = calls.find(c => c.p === "/api/talk/w1:p2/forward")!;
    expect(c.body).toEqual({ text: "Tests laufen lassen" });
    expect(d.querySelector(".tline.confirm")).toBeNull();
    expect(d.querySelector(".tline.handoff")!.textContent).toContain("→ An den Agent: Tests laufen lassen");
    (d.querySelector(".talk [data-talk-close]") as any).click();
    await w.happyDOM.abort(); w.close();
  } finally { fake.talkConfirm = ""; }
});

test("Gespräch über alle Agents: Knopf oben in der Liste, Vorschläge mit Ziel, erst der Tipp schickt ab", async () => {
  fake.talkAll = [
    { t: "propose", v: { kind: "task", agent: "w1:p2", label: "A2", name: "idlegame · Prio 1", text: "Tests laufen lassen" } },
    { t: "propose", v: { kind: "answer", agent: "w1:p1", label: "A1", name: "smarthome · Firmware-Update", hash: "abcdef0123456789", option: 1, optionText: "Yes" } },
    { t: "error", v: "Kein laufender Agent zugeordnet: {text}", vars: { text: "A9: x" } },
  ];
  try {
    const w = await boot(win => {
      win.AudioContext = class { sampleRate = 48000; state = "running"; destination = {}; resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
        createMediaStreamSource() { return { connect() {} }; }
        createScriptProcessor() { return { connect() {}, onaudioprocess: null }; }
        createGain() { return { gain: { value: 1 }, connect() {} }; } };
      Object.defineProperty(win.navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) }, configurable: true });
      win.Audio = class { src = ""; onplaying: any; onended: any; onerror: any; setAttribute() {} play() { return Promise.resolve(); } pause() {} };
      win.URL.createObjectURL = () => "blob:x"; win.URL.revokeObjectURL = () => {};
    });
    const d = w.document;
    const btn = d.querySelector("[data-talkall]") as any;
    expect(btn.hidden).toBe(false);
    calls.length = 0;
    btn.click();
    for (let i = 0; i < 40 && d.querySelectorAll(".tline.confirm").length < 2; i++) await new Promise(r => setTimeout(r, 20));
    expect(d.querySelector(".talk #talkTitle")!.textContent).toBe("Alle Agents");
    expect(calls.find(c => c.p === "/api/talkall")!.body).toEqual({ event: "start" });
    const [task, ans] = [...d.querySelectorAll(".tline.confirm")] as any[];
    expect(task.textContent).toContain("Auftrag an idlegame · Prio 1: Tests laufen lassen");
    expect(ans.textContent).toContain("Antwort an smarthome · Firmware-Update: 1) Yes");
    expect(d.querySelector(".tline.err")!.textContent).toContain("Kein laufender Agent zugeordnet: A9: x");
    // Noch nichts an einen Agent
    expect(calls.some(c => c.p.endsWith("/forward") || c.p.endsWith("/answer") || c.p.endsWith("/prompt"))).toBe(false);
    task.querySelector("button.primary").click();
    ans.querySelector("button.primary").click();
    await new Promise(r => setTimeout(r, 60));
    expect(calls.find(c => c.p === "/api/talkall/forward")!.body).toEqual({ agent: "w1:p2", text: "Tests laufen lassen" });
    expect(calls.find(c => c.p === "/api/agents/w1:p1/answer")!.body).toEqual({ hash: "abcdef0123456789", option: 1 });
    expect(d.querySelector(".tlog")!.textContent).toContain("In der Warteschlange von idlegame · Prio 1: Tests laufen lassen");
    expect(d.querySelectorAll(".tline.confirm").length).toBe(0);
    (d.querySelector(".talk [data-talk-close]") as any).click();
    await w.happyDOM.abort(); w.close();
  } finally { fake.talkAll = undefined; }
});
