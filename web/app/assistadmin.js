// herdr App, Teil assistadmin.js. Verwaltung des persönlichen Assistenten in den Einstellungen: Name, Geräte mit Freigabe,
// Sprache, Gedächtnis, KI-Dienste und Messwerte. Die Daten liegen beim Dienst des Assistenten (server/assistant.ts reicht durch).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { API, state } = H;
  const T = H.asstT;
  const TABS = { overview: "Übersicht", assistant: "Assistent", devices: "Geräte", speech: "Sprache", memory: "Gedächtnis", providers: "KI-Dienste", stats: "Messwerte" };
  const STATES = { idle: "bereit", listening: "hört zu", thinking: "denkt nach", speaking: "spricht", error: "Fehler" };
  const COSTS = { free: "kostenlos", subscription: "im Abo", metered: "nach Verbrauch" };
  const EFFORTS = { low: "niedrig (schnell)", medium: "mittel", high: "hoch (langsam)" };
  const LEVELS = { none: "keine", house: "nur Haus", all: "alles Eingerichtete" };
  const SENSITIVITY = { low: "niedrig (laute Umgebung)", normal: "normal", high: "hoch (leise Stimme, weit weg)" };
  const PAUSES = { 400: "sehr kurz (0,4 s)", 600: "kurz (0,6 s)", 900: "mittel (0,9 s)", 1400: "lang (1,4 s)" };
  const TEMPLATES = [
    { name: "LiteLLM", baseUrl: "", cost: "free", destination: "Heimnetz" },
    { name: "Ollama", baseUrl: "", cost: "free", destination: "Heimnetz" },
    { name: "OpenAI", baseUrl: "https://api.openai.com/v1", cost: "metered", destination: "OpenAI" },
    { name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", cost: "metered", destination: "Google" },
    { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", cost: "metered", destination: "OpenRouter und Anbieter des Modells" },
  ];
  let data = null, tab = "overview", days = 7, timer, shown = "", pressed = false, root = null, els = {};
  // Zwischen Drücken und Loslassen nicht neu zeichnen, sonst geht der Klick verloren
    addEventListener("pointerdown", () => { pressed = true; });
    for (const e of ["pointerup", "pointercancel"]) addEventListener(e, () => setTimeout(() => { pressed = false; }));

  // ---------- Hilfen ----------
  // Baut Elemente. Alle Texte kommen als Text in die Seite, nie als HTML, und laufen durch T: feste Texte werden übersetzt,
  // Namen und Eingaben des Nutzers stehen nicht im Wörterbuch und bleiben. Der Beobachter von i18n.js lässt den Bereich aus.
  function h(tag, props = {}, ...children) {
    const [name, ...classes] = tag.split(".");
    const e = document.createElement(name);
    if (name === "button") e.className = ["btn", ...classes.map((c) => (c === "main" ? "primary" : c))].join(" ");
    else if (classes.length) e.className = classes.map((c) => "as-" + c).join(" ");
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (["placeholder", "aria-label", "label"].includes(k)) e.setAttribute(k, T(v));
      else if (k in e) e[k] = v;
      else if (v !== undefined && v !== null) e.setAttribute(k, v);
    }
    e.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false).map((c) => (typeof c === "string" ? T(c) : c)));
    return e;
  }
  const option = (text, value, chosen) => h("option", { value: String(value), selected: !!chosen }, String(text));
  const ask = (text, vars) => confirm(T(text, vars));
  const facts = (rows) => h("dl", {}, rows.filter(Boolean).flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
  const button = (text, onclick, cls = "") => h("button" + cls, { type: "button", onclick }, text);
  const message = (text, cls = "bad") => { els.message.textContent = T(text); els.message.className = "as-" + cls; };
  const provider = (id) => data.providers.find((p) => p.id === id);
  const modelName = (id) => data.claudeModels.find((m) => m.id === id)?.name ?? id;
  const using = (s) => `${provider(s.provider)?.name ?? "?"}, ${modelName(s.model)}`;
  const voiceName = (id) => data.voices.find((v) => v.id === id)?.name ?? id;
  const pauseName = (ms) => PAUSES[ms] ?? seconds(ms);
  const seconds = (ms) => (ms === null ? "?" : I18N.num(ms / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " s");
  function ago(at) {
    if (!at) return "noch nie";
    const s = Math.max(0, (Date.now() - at) / 1000);
    if (s < 60) return "gerade eben";
    if (s < 3600) return T("vor {n} min", { n: Math.floor(s / 60) });
    if (s < 86400) return T("vor {n} h", { n: Math.floor(s / 3600) });
    return I18N.date(at);
  }
  function browserName(agent) {
    const b = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Browser";
    const o = /Android/.test(agent) ? "Android" : /iPhone|iPad/.test(agent) ? "iPhone oder iPad" : /Windows/.test(agent) ? "Windows" : /Mac OS/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "";
    return o ? T("{b} auf {o}", { b: T(b), o: T(o) }) : T(b);
  }

  const api = (method, path, body) => API[{ GET: "get", POST: "post", PATCH: "patch", DELETE: "del" }[method]]("/assistant/api" + path, body);
  // Führt eine Aktion aus und zeigt danach den neuen Stand
  async function act(run, done) {
    message("");
    try {
      const r = await run();
      if (done) message(typeof done === "function" ? done(r) : done, "good");
      await refresh();
      return r;
    } catch (e) {
      message(e.message);
    }
  }

  // ---------- Dialog ----------
  function openForm(title, fields, save, done, closable = true) {
    const error = h("div.bad", { role: "alert" });
    const ok = h("button.main", {}, "Speichern");
    const form = h("form", { onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = "";
      ok.disabled = true;
      try {
        await save();
        els.dialog.close();
        message(done, "good");
        await refresh();
      } catch (x) { error.textContent = T(x.message); }
      ok.disabled = false;
    } }, h("h3", {}, title), fields, error, h("div.row", {}, ok, closable && button("Abbrechen", () => els.dialog.close())));
    openDialog(form, closable);
  }
  function openDialog(content, closable = true) {
    const d = els.dialog;
    d.oncancel = (e) => { if (!closable) e.preventDefault(); };
    d.replaceChildren(content);
    if (!d.open) d.showModal();
  }

  // ---------- Geräte ----------
  const inherit = (own, text) => (own ? [option(T("Standard ({x})", { x: T(text) }), "", true, true)] : []);
  function choice(own, options, current, standardText) {
    const s = h("select", {}, inherit(own, standardText), options.map(([v, t]) => option(t, v)));
    s.value = current ?? "";
    return s;
  }
  // Spielt einen Beispielsatz der Stimme hier im Browser ab
  let player;
  async function listen(voice) {
    player?.pause();
    const r = await fetch(`/assistant/api/voices/${encodeURIComponent(voice)}/sample`, { method: "POST", headers: { "content-type": "application/json", "X-Herdr-App": "1" }, body: "{}" }).catch(() => null);
    if (!r?.ok) throw new Error((await r?.json().catch(() => null))?.error ?? "Keine Verbindung zum Server");
    const url = URL.createObjectURL(await r.blob());
    player = new Audio(url);
    player.onended = () => URL.revokeObjectURL(url);
    await player.play();
  }
  // Spracherkennung und Sprachausgabe, dieselben Felder für den Standard und für ein Gerät
  function speechFields(own) {
    const d = data.defaults, s = own ?? d;
    const options = Object.entries(PAUSES);
    if (s.pauseMs && !PAUSES[s.pauseMs]) options.push([String(s.pauseMs), seconds(s.pauseMs)]);
    const pause = choice(own, options, s.pauseMs, pauseName(d.pauseMs));
    const sensitivity = choice(own, Object.entries(SENSITIVITY), s.sensitivity, SENSITIVITY[d.sensitivity]);
    const voice = choice(own, data.voices.map((v) => [v.id, v.name]), s.voice, voiceName(d.voice));
    const status = h("span.small", { role: "status" });
    const play = button("Anhören", async () => {
      play.disabled = true;
      status.textContent = T("Wird gesprochen …");
      try { await listen(voice.value || d.voice); status.textContent = ""; } catch (e) { status.textContent = T(e.message); }
      play.disabled = false;
    });
    const none = own ? null : undefined;
    return {
      hear: [
        h("label", {}, "Wartezeit nach dem letzten Wort", pause, h("span.dim.small", {}, "Länger: Der Assistent fällt dir bei Denkpausen nicht ins Wort. Kürzer: Er antwortet schneller.")),
        h("label", {}, "Empfindlichkeit des Mikrofons", sensitivity, h("span.dim.small", {}, "Hoch hört auch leise Sätze, reagiert aber eher auf Geräusche. Gilt auch für das Aktivierungswort.")),
      ],
      out: [h("label", {}, "Stimme", voice), h("div.row", {}, play, status)],
      read: () => ({ pauseMs: pause.value ? Number(pause.value) : none, sensitivity: sensitivity.value || none, voice: voice.value || none }),
    };
  }
  const namesOf = (s) => [s.name, ...s.words].map((w) => `„${w}“`).join(", ");
  const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);
  // Nimmt kurz auf: 16 kHz, 16 Bit, als Base64
  async function record(ms) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch(() => { throw new Error("Bitte erlaube das Mikrofon im Browser."); });
    const audio = new AudioContext();
    try {
      await audio.audioWorklet.addModule("/assistant/capture-worklet.js");
      const parts = [];
      const node = new AudioWorkletNode(audio, "capture");
      node.port.onmessage = (e) => parts.push(new Uint8Array(e.data));
      audio.createMediaStreamSource(stream).connect(node);
      await new Promise((ok) => setTimeout(ok, ms));
      return btoa(parts.map((p) => Array.from(p, (b) => String.fromCharCode(b)).join("")).join(""));
    } finally {
      stream.getTracks().forEach((t) => t.stop());
      void audio.close();
    }
  }
  // Name und Aktivierungswörter mit Sprechprobe, für den Standard und für ein Gerät
  function nameFields(own) {
    const d = data.defaults, s = own ?? d;
    const name = h("input", { value: s.name ?? "", maxLength: 30, required: !own, placeholder: own ? T("Standard ({x})", { x: d.name }) : "" });
    const words = h("textarea", { value: (s.words ?? []).join("\n"), placeholder: own ? (d.words.length ? T("Standard ({x})", { x: d.words.join(", ") }) : "Standard") : "ein Wort je Zeile, höchstens fünf" });
    const result = h("div.small", { role: "status" });
    const which = h("select", { "aria-label": "Wort für die Probe" });
    const fill = () => {
      const old = which.value, all = [name.value.trim() || d.name, ...lines(words.value)];
      which.replaceChildren(...all.map((w) => option(w, w)));
      if (all.includes(old)) which.value = old;
    };
    name.addEventListener("input", fill);
    words.addEventListener("input", fill);
    fill();
    const run = button("Dreimal ausprobieren", async () => {
      const word = which.value, heard = [];
      run.disabled = true;
      try {
        for (let i = 1; i <= 3; i++) {
          result.textContent = T("Sag jetzt „{word}“ ({i} von 3)", { word, i });
          const audio = await record(2500);
          result.textContent = T("Ich werte aus …");
          heard.push(await api("POST", "/word", { word, audio }));
        }
        const missed = [...new Set(heard.filter((x) => !x.woke).map((x) => x.text.replace(/[^\p{L}\p{N} -]/gu, "").trim()).filter(Boolean))];
        result.replaceChildren(h("div" + (heard.every((x) => x.woke) ? ".good" : ".warn"), {}, T("{n} von 3 erkannt. Verstanden: {x}", { n: heard.filter((x) => x.woke).length, x: heard.map((x) => `„${x.text || T("nichts")}“`).join(", ") })),
          ...missed.map((m) => button(T("„{x}“ auch gelten lassen", { x: m }), (e) => { words.value = [...lines(words.value), m].join("\n"); fill(); e.target.remove(); })));
      } catch (e) { result.textContent = T(e.message); }
      run.disabled = false;
    });
    return {
      fields: [
        h("label", {}, "Name", name, h("span.dim.small", {}, own ? "Leer lassen für den Standard. Gedächtnis und Regeln bleiben gemeinsam." : "So stellt er sich vor, und darauf hört er.")),
        h("label", {}, "Weitere Aktivierungswörter", words, h("span.dim.small", {}, "Zum Beispiel ein zweiter Name oder eine Schreibweise, die die Spracherkennung öfter versteht.")),
        h("div.row", {}, which, run), result,
      ],
      read: () => ({ name: name.value.trim() || (own ? null : ""), words: lines(words.value).length || !own ? lines(words.value) : null }),
    };
  }
  // own: Abweichungen eines Geräts. Ohne own wird der Standard bearbeitet.
  function settingFields(own) {
    const d = data.defaults, s = own ?? d;
    const model = h("select", {}, inherit(own, using(d)), data.providers.filter((p) => p.enabled || p.id === s.provider).map((p) =>
      h("optgroup", { label: T("{name} (Text geht an: {to}, {cost})", { name: p.name, to: p.destination, cost: T(COSTS[p.cost]) }) }, p.models.map((m) => option(modelName(m), JSON.stringify([p.id, m]))))));
    model.value = s.model ? JSON.stringify([s.provider, s.model]) : "";
    const hint = h("span.dim.small");
    const effort = choice(own, Object.entries(EFFORTS), s.effort, EFFORTS[d.effort]);
    const effortLabel = h("label", {}, "Gründlichkeit", effort);
    const update = () => {
      const [p, m] = model.value ? JSON.parse(model.value) : [d.provider, d.model];
      const c = data.claudeModels.find((x) => x.id === m);
      hint.textContent = T("Der Gesprächstext geht an: {to}. Kosten: {cost}.", { to: provider(p)?.destination, cost: T(COSTS[provider(p)?.cost]) }) + (c ? ` ${c.name}: ${T(c.hint)}.` : "");
      effortLabel.hidden = p !== "claude";
    };
    model.addEventListener("change", update);
    update();
    const speech = speechFields(own);
    const names = nameFields(own);
    const barge = choice(own, [["true", "an"], ["false", "aus, nur per Tipp"]], s.bargeIn === undefined ? "" : String(s.bargeIn), d.bargeIn ? "an" : "aus");
    const wake = choice(own, [["true", "an"], ["false", "aus, nur per Tipp"]], s.wake === undefined ? "" : String(s.wake), d.wake ? "an" : "aus");
    const tools = choice(own, Object.entries(LEVELS), s.tools, LEVELS[d.tools]);
    const idle = h("input", { type: "number", min: 15, max: 600, value: s.idleSeconds ?? "", placeholder: own ? T("Standard ({x})", { x: d.idleSeconds }) : "", required: !own });
    const text = h("textarea", { maxLength: 1000, value: s.instructions ?? "", placeholder: own && d.instructions ? T("Standard ({x})", { x: d.instructions }) : "z. B. Antworte sehr kurz." });
    const none = own ? null : undefined;
    return {
      fields: [
        h("label", {}, "KI-Dienst und Modell", model, hint), effortLabel,
        h("fieldset", {}, h("legend", {}, "Name und Aktivierungswörter"), names.fields),
        h("fieldset", {}, h("legend", {}, "Spracherkennung"), speech.hear), h("fieldset", {}, h("legend", {}, "Sprachausgabe"), speech.out),
        h("label", {}, "Unterbrechen durch Losreden", barge),
        h("label", {}, "Startet, wenn der Name fällt", wake, h("span.dim.small", {}, "Dafür hört das Mikrofon dauernd mit. Was nach Sprache klingt, geht an den Dienst des Assistenten, Sätze ohne den Namen werden dort sofort verworfen.")),
        h("label", {}, "Werkzeuge", tools, h("span.dim.small", {}, "Der Assistent erkennt nicht, wer spricht. „Alles“ heißt: Jeder am Gerät kommt an Mails, Kalender, Dokumente und den angemeldeten Browser. Nur mit Claude.")),
        h("label", {}, "Gesprächsende nach Stille (Sekunden)", idle), h("label", {}, "Zusätzliche Anweisung", text),
        h("div.dim.small", {}, "Aktivierungswörter, Spracherkennung, Sprachausgabe und Unterbrechen gelten sofort, alles andere ab dem nächsten Gespräch."),
      ],
      read: () => {
        const [p, m] = model.value ? JSON.parse(model.value) : [none, none];
        return {
          provider: p, model: m, effort: effort.value || none, ...speech.read(), ...names.read(), bargeIn: barge.value ? barge.value === "true" : none,
          wake: wake.value ? wake.value === "true" : none, tools: tools.value || none,
          idleSeconds: idle.value ? Number(idle.value) : none, instructions: text.value.trim() || (own ? null : ""),
        };
      },
    };
  }

  function editDefaults() {
    const s = settingFields(null);
    openForm("Standard für alle Geräte", s.fields, () => api("PATCH", "/defaults", s.read()), "Standard gespeichert.");
  }
  function editName() {
    const n = nameFields(null);
    openForm("Name und Aktivierungswörter", n.fields, () => api("PATCH", "/defaults", n.read()), "Gespeichert.");
  }
  function editPerson() {
    const p = data.profile;
    const owner = h("input", { value: p.owner, maxLength: 40 });
    const purpose = h("input", { value: p.purpose, maxLength: 200, placeholder: "z. B. für Haus und Projekte" });
    const character = h("textarea", { value: p.character, maxLength: 500 });
    const about = h("textarea", { value: p.about, maxLength: 4000, placeholder: "z. B. Familie, Wohnort, laufende Vorhaben. Keine Kennwörter." });
    openForm("Du und dein Assistent", [
      h("label", {}, "Wie soll er dich nennen? (freiwillig)", owner), h("label", {}, "Wofür ist er da?", purpose), h("label", {}, "Charakter", character),
      h("label", {}, "Über mich", about, h("span.dim.small", {}, "Geht mit jedem Gespräch an Claude, aber nur an Geräten mit der Werkzeugstufe „alles Eingerichtete“.")),
    ], () => api("PATCH", "/profile", { owner: owner.value, purpose: purpose.value, character: character.value, about: about.value }), "Gespeichert, gilt ab dem nächsten Gespräch.");
  }
  function editRules() {
    const p = data.profile;
    const blinds = h("textarea", { value: p.blinds.join("\n"), placeholder: "ein Namensteil je Zeile" });
    const own = h("textarea", { value: p.own.join("\n"), placeholder: "z. B. herdr.example.net oder 10.0.0.5:8080" });
    openForm("Regeln", [
      h("label", {}, "Rollos, die ohne Rückfrage fahren", blinds, h("span.dim.small", {}, "Teile der Namen aus Home Assistant. Alles mit rollo, jalousie, raffstore, markise oder vorhang fährt ohnehin direkt. Tore und Türen fragen immer.")),
      h("label", {}, "Weitere eigene Adressen, die für ihn tabu sind", own, h("span.dim.small", {}, "Damit ihn keine fremde Webseite dazu bringt, deine eigene Anlage zu bedienen.", data.ownFixed.length > 0 && " " + T("Fest gesperrt: {x}", { x: data.ownFixed.join(", ") }))),
    ], () => api("PATCH", "/profile", { blinds: lines(blinds.value), own: lines(own.value) }), "Gespeichert, gilt ab dem nächsten Gespräch.");
  }
  function editServer(s) {
    const id = h("input", { value: s?.id ?? "", maxLength: 40, required: true, placeholder: "wie am MCP-Gateway" });
    const kind = h("select", {}, Object.entries(data.kinds).map(([v, t]) => option(t, v)));
    kind.value = s?.kind ?? "other";
    const about = h("input", { value: s?.about ?? "", maxLength: 200, placeholder: "Was kann er dort finden?" });
    const read = h("textarea", { value: s?.read.join("\n") ?? "", placeholder: "ein Werkzeug je Zeile" });
    const readRow = h("label", {}, "Diese Werkzeuge laufen ohne Rückfrage", read, h("span.dim.small", {}, "Nur solche, die bloß lesen. Alles andere fragt, Löschen bleibt gesperrt."));
    const update = () => { readRow.hidden = kind.value !== "other"; };
    kind.addEventListener("change", update);
    update();
    openForm(s ? s.id : "Werkzeug-Server freigeben", [
      h("label", {}, "Name", id), h("label", {}, "Art", kind, h("span.dim.small", {}, "Sie bestimmt die Regeln. Wähle sie nur, wenn es wirklich dieser Dienst ist.")), h("label", {}, "Beschreibung", about), readRow,
    ], () => api("PATCH", "/profile", { servers: [...data.profile.servers.filter((x) => x.id !== s?.id), { id: id.value.trim(), kind: kind.value, about: about.value, read: lines(read.value) }] }), "Gespeichert, gilt ab dem nächsten Gespräch.");
  }
  function editMemory(m) {
    const text = h("textarea", { maxLength: 200, required: true, value: m?.text ?? "", placeholder: "z. B. Trinkt Kaffee schwarz." });
    openForm(m ? "Eintrag ändern" : "Eintrag hinzufügen", [h("label", {}, "Was der Assistent wissen soll", text, h("span.dim.small", {}, "Ein kurzer Satz, höchstens 200 Zeichen. Keine Kennwörter."))],
      () => (m ? api("PATCH", "/memories/" + m.id, { text: text.value }) : api("POST", "/memories", { text: text.value })), "Gespeichert, gilt ab dem nächsten Gespräch.");
  }
  // Nur Spracherkennung oder nur Sprachausgabe, für den Standard (ohne Gerät) oder ein Gerät
  function editSpeech(part, d) {
    const s = speechFields(d ? d.settings : null);
    const keys = part === "hear" ? ["pauseMs", "sensitivity"] : ["voice"];
    const values = () => { const all = s.read(); return Object.fromEntries(keys.map((k) => [k, all[k]])); };
    openForm(T(part === "hear" ? "Spracherkennung" : "Sprachausgabe") + ": " + (d ? d.name : T("Standard für alle Geräte")), [s[part], h("div.dim.small", {}, "Gilt sofort, auch im laufenden Gespräch.")],
      () => (d ? api("PATCH", "/devices/" + d.id, { settings: values() }) : api("PATCH", "/defaults", values())), "Gespeichert, gilt ab sofort.");
  }
  function editDevice(d) {
    const name = h("input", { value: d.name, maxLength: 60, required: true });
    const s = settingFields(d.settings);
    if (d.kind !== "esp32") return openForm(d.name, [h("label", {}, "Name", name), s.fields], () => api("PATCH", "/devices/" + d.id, { name: name.value, settings: s.read() }), "Gespeichert.");
    const follows = h("select", {}, option("automatisch (das laufende Gespräch)", ""), data.devices.filter((x) => x.kind === "browser").map((x) => option(x.name, x.id)));
    follows.value = d.follows ?? "";
    const light = h("input", { type: "range", min: 5, max: 100, value: d.brightness });
    const value = h("span", {}, d.brightness + " %");
    light.addEventListener("input", () => { value.textContent = light.value + " %"; });
    openForm(d.name, [
      h("label", {}, "Name", name), h("label", {}, "Zeigt das Gespräch von", follows), h("label", {}, h("span", {}, "Helligkeit ", value), light),
      h("details", {}, h("summary", {}, "Einstellungen für eigene Gespräche"), h("p.dim.small", {}, "Gelten erst, wenn das Display Mikrofon und Lautsprecher hat."), h("div.cards", {}, s.fields)),
    ], () => api("PATCH", "/devices/" + d.id, { name: name.value, follows: follows.value || null, brightness: Number(light.value), settings: s.read() }), "Gespeichert.");
  }
  function renew(d) {
    if (!ask(d.online ? "{name} bekommt einen neuen Zugangscode und meldet sich damit selbst wieder an. Fortfahren?" : "{name} ist nicht verbunden. Der alte Code gilt sofort nicht mehr, der neue wird nur einmal angezeigt. Fortfahren?", { name: d.name })) return;
    void act(() => api("POST", `/devices/${d.id}/code`, {}), (r) => (r.sent ? "Der neue Code ist unterwegs zum Gerät." : "Neuer Code erzeugt.")).then((r) => {
      if (r?.code) openDialog(h("div", {}, h("h3", {}, T("Neuer Zugangscode für {name}", { name: d.name })), h("p", {}, h("code", {}, r.code)), h("p.dim", {}, "Er wird nur jetzt angezeigt. Bitte am Gerät eingeben."), button("Fertig", () => els.dialog.close(), ".main")));
    });
  }

  function deviceCard(d) {
    const s = { ...data.defaults, ...d.settings };
    const own = Object.keys(d.settings).length;
    const patch = (body, done) => act(() => api("PATCH", "/devices/" + d.id, body), done);
    return h("section.card", {},
      h("div.head", {}, h("h3", {}, d.name), h("span" + (d.blocked ? ".bad" : d.online ? ".good" : ".dim"), {}, d.blocked ? "gesperrt" : d.online ? "online, " + T(STATES[d.state]) : "offline")),
      facts([
        ["Art", d.kind === "esp32" ? "ESP32-Display" : "Browser"], ["Kennung", d.id],
        !d.online && ["Zuletzt", ago(d.lastSeen)],
        d.kind === "browser" && ["Antwortet", using(s)], d.kind === "browser" && ["Stimme", voiceName(s.voice)],
        d.kind === "browser" && ["Einstellungen", own ? "teils eigene" : "wie Standard"],
        d.kind === "browser" && ["Werkzeuge", LEVELS[s.tools]], d.kind === "browser" && ["Hört auf", s.wake ? namesOf(s) : "nur auf Tippen"],
        d.kind === "browser" && s.name !== data.defaults.name && ["Heißt hier", s.name],
        d.kind === "esp32" && ["Zeigt", d.follows ? data.devices.find((x) => x.id === d.follows)?.name ?? "?" : "das laufende Gespräch"],
        d.kind === "esp32" && ["Helligkeit", d.brightness + " %"],
        d.kind === "esp32" && ["Firmware", h("span", {}, d.version ?? "unbekannt", " ", d.latest && h("span" + (d.version === d.latest ? ".good" : ".warn"), {}, d.version === d.latest ? "(aktuell)" : "(Update steht an)"))],
        d.signal !== undefined && ["WLAN", `${d.signal} dBm, ` + T(d.signal > -67 ? "gut" : d.signal > -78 ? "mittel" : "schwach")],
        d.heap !== undefined && ["Freier Speicher", Math.round(d.heap / 1024) + " KB"],
        d.renewing && ["Zugangscode", "wird erneuert, sobald sich das Gerät neu anmeldet"],
      ]),
      h("div.row", {},
        button("Bearbeiten", () => editDevice(d)),
        d.kind === "esp32" && h("button", { type: "button", disabled: !d.online, onclick: () => act(() => api("POST", `/devices/${d.id}/identify`, {}), T("{name} blinkt jetzt fünf Sekunden.", { name: d.name })) }, "Erkennen"),
        d.kind === "esp32" && h("button", { type: "button", disabled: !d.online, onclick: () => act(() => api("POST", `/devices/${d.id}/restart`, {}), "Das Display startet neu.") }, "Neustart"),
        h("button", { type: "button", disabled: d.kind === "esp32" && !d.online, onclick: () => renew(d) }, "Code erneuern"),
        button(d.blocked ? "Entsperren" : "Sperren", () => patch({ blocked: !d.blocked }, d.blocked ? "Entsperrt." : "Gesperrt und getrennt.")),
        button("Löschen", () => { if (ask("{name} löschen? Das Gerät muss danach neu freigegeben werden.", { name: d.name })) void act(() => api("DELETE", "/devices/" + d.id, {}), "Gelöscht."); }, ".danger")));
  }

  function pairCard(p) {
    const esp = p.kind === "esp32";
    const name = h("input", { placeholder: esp ? "Name, z. B. Display Küche" : "Name, z. B. Handy", maxLength: 60, required: true, "aria-label": "Name des neuen Geräts" });
    return h("form.card.ask", { "data-number": p.number, onsubmit: (e) => { e.preventDefault(); void act(() => api("POST", `/pairs/${p.number}/approve`, { name: name.value }), "Freigegeben."); } },
      h("h3", {}, esp ? "Neues ESP32-Display möchte sich anmelden" : "Neues Gerät möchte sich anmelden"), h("div.number", {}, p.number.slice(0, 3) + " " + p.number.slice(3)),
      h("div.dim", {}, esp ? "ESP32-Display" + (p.hardware ? " " + p.hardware : "") : browserName(p.agent), ". ", "Gib es nur frei, wenn dort dieselbe Nummer steht."), name,
      h("div.row", {}, h("button.main", {}, "Freigeben"), button("Ablehnen", () => act(() => api("POST", `/pairs/${p.number}/reject`, {}), "Abgelehnt."))));
  }

  // ---------- KI-Dienste ----------
  function editProvider(p) {
    const name = h("input", { value: p?.name ?? "", maxLength: 40, required: true });
    const url = h("input", { type: "url", value: p?.baseUrl ?? "", required: true, placeholder: "z. B. http://localhost:11434/v1" });
    const key = h("input", { type: "password", autocomplete: "off", placeholder: p?.hasKey ? "hinterlegt, leer lassen zum Behalten" : "falls nötig" });
    const models = h("textarea", { value: p?.models.join("\n") ?? "", required: true, placeholder: "ein Modell je Zeile" });
    const place = h("input", { value: p?.destination ?? "", maxLength: 60, required: true, placeholder: "Heimnetz oder Name des Anbieters" });
    const cost = h("select", {}, Object.entries(COSTS).map(([v, t]) => option(t, v)));
    cost.value = p?.cost ?? "metered";
    const limit = h("input", { type: "number", min: 1, max: 10000, value: p ? p.dailyLimit ?? "" : 100 });
    const yes = h("input", { type: "checkbox" });
    const confirmRow = h("label.check.warn", {}, yes, "Ich weiß, dass jede Antwort dieses Dienstes Geld kosten kann.");
    const update = () => { confirmRow.hidden = cost.value !== "metered" || p?.cost === "metered"; limit.required = cost.value === "metered"; };
    cost.addEventListener("change", update);
    update();
    const template = h("select", {}, option("eigene Angaben", ""), TEMPLATES.map((t, i) => option(t.name, i)));
    template.addEventListener("change", () => {
      const t = TEMPLATES[template.value];
      if (!t) return;
      name.value = t.name; url.value = t.baseUrl; place.value = t.destination; cost.value = t.cost;
      limit.value = t.cost === "metered" ? 100 : "";
      update();
    });
    const found = h("div.row");
    const fetchModels = button("Verfügbare Modelle abrufen", async () => {
      found.textContent = T("Frage den Dienst …");
      try {
        const r = await api("POST", `/providers/${p.id}/models`, {});
        found.replaceChildren(...(r.models.length ? r.models.map((m) => button("+ " + m, () => { if (!models.value.split("\n").includes(m)) models.value = (models.value.trim() + "\n" + m).trim(); })) : [T("Der Dienst nennt keine Modelle.")]));
      } catch (e) { found.textContent = T(e.message); }
    });
    openForm(p ? p.name : "KI-Dienst hinzufügen", [
      !p && h("label", {}, "Vorlage", template),
      h("label", {}, "Name", name), h("label", {}, "Adresse (OpenAI-kompatibel)", url), h("label", {}, "Schlüssel, wird nie wieder angezeigt", key),
      h("label", {}, "Modelle", models), p ? h("div", {}, fetchModels, found) : h("div.dim.small", {}, "Nach dem Speichern lassen sich unter Bearbeiten die verfügbaren Modelle abrufen."),
      h("label", {}, "Der Gesprächstext geht an", place), h("label", {}, "Kosten", cost), h("label", {}, "Höchstens Antworten am Tag", limit), confirmRow,
    ], () => {
      const body = {
        name: name.value, baseUrl: url.value, models: models.value.split("\n").map((m) => m.trim()).filter(Boolean), destination: place.value, cost: cost.value,
        dailyLimit: limit.value ? Number(limit.value) : null, confirmMetered: yes.checked, ...(key.value && { key: key.value }),
      };
      return p ? api("PATCH", "/providers/" + p.id, body) : api("POST", "/providers", body);
    }, "Gespeichert. Am besten gleich testen.");
  }
  const results = {}; // letzter Test je Dienst, bleibt beim Aktualisieren stehen
  const chosen = {};
  function lastAnswer(p) {
    if (!p.last) return "noch keine";
    return h("span" + (p.last.outcome === "error" ? ".bad" : ""), {}, ago(p.last.at) + (p.last.outcome === "error" ? T(", Fehler ({x})", { x: T(p.last.error ?? "unbekannt") }) : ""));
  }
  function providerCard(p) {
    const model = h("select", { "aria-label": "Modell für den Test", onchange: () => { chosen[p.id] = model.value; } }, p.models.map((m) => option(modelName(m), m)));
    model.value = chosen[p.id] ?? p.models[0];
    const run = async () => {
      results[p.id] = { text: "Teste …", cls: "dim" };
      render(true);
      try {
        const r = await api("POST", `/providers/${p.id}/test`, { model: model.value });
        results[p.id] = r.ok ? { text: T("{model}: erstes Wort nach {s}", { model: modelName(model.value), s: seconds(r.firstTextMs) }), cls: "good" } : { text: T(r.error) + (r.detail ? " (" + r.detail + ")" : ""), cls: "bad" };
      } catch (e) { results[p.id] = { text: e.message, cls: "bad" }; }
      await refresh();
      render(true);
    };
    return h("section.card", {},
      h("div.head", {}, h("h3", {}, p.name), h("span" + (p.enabled ? ".good" : ".dim"), {}, p.enabled ? "an" : "aus")),
      facts([
        ["Text geht an", p.destination], ["Kosten", h("span" + (p.cost === "metered" ? ".warn" : ""), {}, COSTS[p.cost])],
        !p.builtin && ["Heute", p.dailyLimit ? T("{n} von {m} Antworten", { n: p.usedToday, m: p.dailyLimit }) : T("{n} Antworten", { n: p.usedToday })],
        !p.builtin && ["Schlüssel", p.hasKey ? "hinterlegt" : "keiner"], ["Letzte Antwort", lastAnswer(p)],
      ]),
      results[p.id] && h("div." + results[p.id].cls, { role: "status" }, results[p.id].text),
      h("div.row", {}, model, button("Testen", run)),
      p.builtin ? h("div.dim.small", {}, "Standard. Nutzt die Claude-Anmeldung auf diesem Rechner und zählt auf die Abo-Limits.") : h("div.row", {},
        button("Bearbeiten", () => editProvider(p)),
        button(p.enabled ? "Ausschalten" : "Einschalten", () => act(() => api("PATCH", "/providers/" + p.id, { enabled: !p.enabled }))),
        button("Löschen", () => { if (ask("{name} samt Schlüssel löschen?", { name: p.name })) void act(() => api("DELETE", "/providers/" + p.id, {}), "Gelöscht."); }, ".danger")));
  }

  // ---------- Ansichten ----------
  const VIEWS = {
    overview() {
      const on = data.devices.filter((d) => d.online);
      const ok = (v) => h("span" + (v ? ".good" : ".bad"), {}, v ? "läuft" : "antwortet nicht");
      return [
        h("h2", {}, "Geräte"),
        h("div.card", {}, facts(data.devices.map((d) => [d.name, h("span" + (d.online ? ".good" : ".dim"), {}, d.online ? T(STATES[d.state]) : "offline, " + ago(d.lastSeen))])), h("div.dim", {}, T("{n} von {m} online", { n: on.length, m: data.devices.length }))),
        h("h2", {}, "Dienste"),
        h("div.card", {}, facts([["Spracherkennung", h("span", {}, data.speech.stt, ", ", ok(data.health.stt))], ["Sprachausgabe", h("span", {}, data.speech.tts, ", ", ok(data.health.tts))], ...data.providers.map((p) => [p.name, p.enabled ? h("span", {}, "letzte Antwort: ", lastAnswer(p)) : "ausgeschaltet"])])),
      ];
    },
    devices() {
      const d = data.defaults;
      return [
        h("h2", {}, "Standard für alle Geräte"),
        h("section.card", {}, facts([["Antwortet", using(d)], d.provider === "claude" && ["Gründlichkeit", EFFORTS[d.effort]], ["Stimme", voiceName(d.voice)], ["Unterbrechen", d.bargeIn ? "durch Losreden" : "nur per Tipp"], ["Name", d.name], ["Hört auf", d.wake ? namesOf(d) : "nur auf Tippen"], ["Werkzeuge", LEVELS[d.tools]], ["Gesprächsende", T("nach {n} s Stille", { n: d.idleSeconds })], d.instructions && ["Anweisung", d.instructions]]), h("div.row", {}, button("Bearbeiten", editDefaults))),
        h("h2", {}, "Geräte"), h("div.cards", {}, data.devices.map(deviceCard)),
        h("h2", {}, "Neues Gerät verbinden"),
        h("section.card", {}, h("div", {}, h("strong", {}, "In der App angemeldet:"), " ", "dort „Assistent“ öffnen und „Hier sprechen“ antippen, fertig."),
          h("div", {}, h("strong", {}, "Browser ohne Anmeldung an der App:"), " ", "im selben Netz diese Adresse öffnen und einschalten. Er zeigt eine Nummer.", " ", h("code", {}, H.S.assistant?.url ?? "")),
          h("div", {}, h("strong", {}, "ESP32-Display:"), " ", "zeigt seine Nummer selbst, sobald es im WLAN ist."),
          h("div.dim", {}, "Die Anfrage erscheint dann hier oben zum Freigeben.")),
      ];
    },
    assistant() {
      const d = data.defaults, p = data.profile, none = h("span.dim", {}, "keine Angabe");
      const special = data.devices.filter((x) => x.kind === "browser" && ("name" in x.settings || "words" in x.settings));
      return [
        h("h2", {}, "Name"),
        h("section.card", {}, facts([["Heißt", d.name], ["Hört auf", d.wake ? namesOf(d) : "nur auf Tippen"], ...special.map((x) => [T("Am Gerät {name}", { name: x.name }), namesOf({ ...d, ...x.settings })])]),
          h("div.row", {}, button("Ändern", editName, ".main")), h("div.dim.small", {}, "Ein anderer Name für ein einzelnes Gerät steht unter Geräte, Bearbeiten.")),
        h("h2", {}, "Du und dein Assistent"),
        h("section.card", {}, facts([["Nennt dich", p.owner || none], ["Ist da", p.purpose || none.cloneNode(true)], ["Charakter", p.character || none.cloneNode(true)], ["Über mich", p.about || none.cloneNode(true)]]), h("div.row", {}, button("Ändern", editPerson))),
        h("h2", {}, "Werkzeuge"),
        h("p.dim", {}, "Diese Server darf er benutzen, an Geräten mit der passenden Werkzeugstufe."),
        p.servers.length ? h("div.cards", {}, p.servers.map((s) => h("section.card", {}, h("h3", {}, s.id), facts([["Art", data.kinds[s.kind]], s.about && ["Beschreibung", s.about], s.read.length > 0 && ["Ohne Rückfrage", s.read.join(", ")]]),
          h("div.row", {}, button("Ändern", () => editServer(s)), button("Entfernen", () => { if (ask("{name} nicht mehr benutzen?", { name: s.id })) void act(() => api("PATCH", "/profile", { servers: p.servers.filter((x) => x.id !== s.id) }), "Entfernt."); }, ".danger"))))) : h("p", {}, "Noch keine."),
        h("div.row", {}, button("Server freigeben", () => editServer(null))),
        h("h2", {}, "Regeln"),
        h("section.card", {}, facts([["Ohne Rückfrage", "Lesen, Licht, Rollos und Heizung"], ["Nur nach deinem Ja", "Termine, Entwürfe, Notizen, Agents und alles Unbekannte"], ["Nie", "Mails abschicken, Löschen, Schlösser, Alarmanlage, Kaufen"],
          ["Weitere Rollos", p.blinds.join(", ") || none.cloneNode(true)], ["Gesperrte Adressen", [...data.ownFixed, ...p.own].join(", ") || h("span.warn", {}, "keine bekannt, darum bleibt der Browser aus")]]), h("div.row", {}, button("Ändern", editRules))),
      ];
    },
    speech() {
      const d = data.defaults;
      const ok = (v) => h("span" + (v ? ".good" : ".bad"), {}, v ? "läuft" : "antwortet nicht");
      const where = ["Läuft", "auf deinem eigenen Rechner, kostenlos und ohne Limit"];
      const only = h("span.dim", {}, "keins eingebaut");
      // Zeile je Gerät mit Mikrofon: was dort wirklich gilt
      const rows = (part, keys, show) => {
        const list = data.devices.filter((x) => x.kind === "browser");
        return list.map((x) => {
          const own = keys.some((k) => k in x.settings);
          return h("div.row.device", {}, h("strong", {}, x.name), h("span", {}, show({ ...d, ...x.settings })), h("span.dim", {}, own ? "eigene Einstellung" : "wie Standard"),
            h("button", { type: "button", "aria-label": T(part === "hear" ? "Spracherkennung für {name} ändern" : "Sprachausgabe für {name} ändern", { name: x.name }), onclick: () => editSpeech(part, x) }, "Ändern"));
        });
      };
      return [
        h("h2", {}, "Spracherkennung: macht aus deinem Ton Text"),
        h("section.card", {}, facts([["Modell", data.speech.stt], ["Zustand", ok(data.health.stt)], where, ["Anderes Modell", only], ["Wartezeit (Standard)", pauseName(d.pauseMs)], ["Empfindlichkeit (Standard)", SENSITIVITY[d.sensitivity]]]),
          h("div.row", {}, button("Standard ändern", () => editSpeech("hear"), ".main")), rows("hear", ["pauseMs", "sensitivity"], (s) => T("Wartezeit {p}, Empfindlichkeit {s}", { p: T(pauseName(s.pauseMs)), s: T(SENSITIVITY[s.sensitivity]).split(" (")[0] }))),
        h("h2", {}, "Sprachausgabe: spricht die Antworten"),
        h("section.card", {}, facts([["Modell", data.speech.tts], ["Zustand", ok(data.health.tts)], where, ["Anderes Modell", only.cloneNode(true)], ["Stimme (Standard)", voiceName(d.voice)]]),
          h("div.row", {}, button("Standard ändern", () => editSpeech("out"), ".main")), rows("out", ["voice"], (s) => T("Stimme {x}", { x: voiceName(s.voice) }))),
        h("p.dim", {}, "Der Standard gilt für jedes Gerät ohne eigene Einstellung. ESP32-Displays fehlen hier, solange sie kein Mikrofon und keinen Lautsprecher haben."),
      ];
    },
    memory() {
      const list = data.memories;
      const where = (m) => (m.device === null ? "in der Verwaltung" : T("über {x}", { x: data.devices.find((x) => x.id === m.device)?.name ?? T("ein gelöschtes Gerät") }));
      return [
        h("p.dim", {}, "Das weiß der Assistent in jedem neuen Gespräch, an allen Geräten mit der Werkzeugstufe „alles“. Die Sätze gehen dabei an Claude. Ein laufendes Gespräch kennt noch den alten Stand."),
        h("div.row", {}, button("Eintrag hinzufügen", () => editMemory(null), ".main"),
          list.length > 0 && button("Alles löschen", () => { if (ask("Wirklich alle {n} Einträge löschen? Das lässt sich nicht rückgängig machen.", { n: list.length })) void act(() => api("DELETE", "/memories", {}), "Alles gelöscht."); }, ".danger"),
          h("span.dim", {}, T("{n} von 100 Einträgen", { n: list.length }))),
        list.length === 0 && h("p", {}, "Noch leer. Sag im Gespräch zum Beispiel „Merk dir, dass ich Kaffee schwarz trinke“."),
        h("div.memories", {}, [...list].reverse().map((m) => h("section.card", {},
          h("div", {}, m.text),
          h("div.small", {}, h("span" + (m.source === "self" ? ".warn" : ".good"), {}, m.source === "self" ? "Selbst gemerkt" : "Von dir gesagt"), h("span.dim", {}, `, ${T(where(m))}, ${I18N.dt(m.at, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}`)),
          h("div.row", {}, button("Ändern", () => editMemory(m)),
            button("Löschen", () => { if (ask("Löschen: {x}", { x: m.text })) void act(() => api("DELETE", "/memories/" + m.id, {}), "Gelöscht."); }, ".danger"))))),
      ];
    },
    providers: () => [h("div.row", { style: "margin: 1rem 0" }, button("KI-Dienst hinzufügen", () => editProvider(null), ".main")), h("div.cards", {}, data.providers.map(providerCard))],
    stats() {
      const pick = h("select", { "aria-label": "Zeitraum", onchange: () => { days = Number(pick.value); void refresh(); } }, [[1, "24 Stunden"], [7, "7 Tage"], [30, "30 Tage"]].map(([v, t]) => option(t, v)));
      pick.value = String(days);
      const name = (id) => data.devices.find((d) => d.id === id)?.name ?? T("{x} (gelöscht)", { x: id });
      return [
        h("div.row", { style: "margin: 1rem 0" }, pick, h("span.dim", {}, "Zeit vom Satzende bis zum ersten Ton. Gesprächstexte werden nie gespeichert.")),
        data.stats.length ? h("div.scroll", {}, h("table", {}, h("thead", {}, h("tr", {}, ["Gerät", "Modell"].map((t) => h("th", {}, t)), ["Antworten", "Mitte", "Längste", "Bis 2,5 s", "Fehler"].map((t) => h("th.num", {}, t)))),
          h("tbody", {}, data.stats.map((s) => h("tr", {}, h("td", {}, name(s.device)), h("td", {}, using(s)), [s.answers, seconds(s.medianStartMs), seconds(s.maxStartMs), s.measured ? T("{n} von {m}", { n: s.inTime, m: s.measured }) : "?", s.errors].map((v) => h("td.num", {}, String(v)))))))) : h("p.dim", {}, "In diesem Zeitraum gab es noch keine Antworten."),
      ];
    },
  };

  function render(force) {
    if (!data || (pressed && !force)) return;
    // Vorhandene Anfragen stehen lassen, sonst geht der eingetippte Name verloren
    const cards = new Map([...els.pairs.children].map((c) => [c.dataset.number, c]));
    for (const [number, card] of cards) if (!data.pairs.some((p) => p.number === number)) card.remove();
    for (const p of data.pairs) if (!cards.has(p.number)) els.pairs.append(pairCard(p));
    // Nur bei Änderungen neu zeichnen, sonst verschwindet der Fokus
    const now = JSON.stringify([tab, days, data, Math.floor(Date.now() / 60_000)]);
    if (!force && now === shown) return;
    if (!force && els.view.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return;
    shown = now;
    const focus = [...els.view.querySelectorAll("button, select")].indexOf(document.activeElement);
    els.view.replaceChildren(...VIEWS[tab]().filter(Boolean));
    if (focus >= 0) els.view.querySelectorAll("button, select")[focus]?.focus();
    els.tabs.replaceChildren(...Object.entries(TABS).map(([id, text]) => h("button", { type: "button", role: "tab", "aria-selected": String(id === tab), onclick: () => { tab = id; message(""); void refresh(); } }, text)));
  }

  // Nur solange der Bereich zu sehen ist
  const visible = () => !!root && root.isConnected && state.tab === "settings" && !!root.closest(".ssec.on, .searching .ssec") && !document.hidden;
  async function refresh() {
    clearTimeout(timer);
    const mine = root;
    if (visible()) try {
      const next = await api("GET", "/state");
      const view = tab;
      next.stats = view === "stats" ? await api("GET", "/stats?days=" + days) : [];
      next.memories = view === "memory" ? await api("GET", "/memories") : [];
      if (mine !== root) return;
      if (view !== tab) return void refresh(); // inzwischen umgeschaltet
      data = next;
      if (els.message.dataset.lost) { delete els.message.dataset.lost; message(""); }
      render();
    } catch (e) {
      if (mine !== root) return;
      message(e.message);
      els.message.dataset.lost = "1";
    }
    clearTimeout(timer);
    timer = setTimeout(refresh, 3000);
  }

  // Aus settings.js, sobald die Einstellungen neu aufgebaut sind
  function asstMount() {
    root = document.getElementById("asstAdmin");
    if (!root) return clearTimeout(timer);
    shown = "";
    els = { tabs: h("nav.tabs", { role: "tablist" }), message: h("div", { role: "alert" }), pairs: h("div.pairs"), view: h("div.view"), dialog: h("dialog.dialog") };
    root.replaceChildren(els.tabs, els.message, els.pairs, els.view, els.dialog);
    if (data?.stats) render(true); else els.view.textContent = T("Lade …");
    void refresh();
  }
  H.share({ asstMount, asstRefresh: refresh, asstBrowserName: browserName });
})();
