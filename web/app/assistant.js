// herdr App, Teil assistant.js. Gespräch mit dem persönlichen Assistenten: Gesicht, Mikrofon und Ton. Verstehen, Antworten und
// Sprechen passieren beim Dienst (server/assistant.ts reicht durch), hier ist nur das Gerät. Es läuft weiter, wenn man in der
// App woanders hingeht. Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { API, state } = H;
  const T = H.asstT;
  const KEY = "herdr-assistant"; // { device, token }: Zugang dieses Geräts beim Dienst
  const HINTS = {
    idle: "Tippe auf das Gesicht, um zu reden.",
    listening: "Ich höre zu.",
    thinking: "Ich denke nach.",
    speaking: "Rede einfach los, um mich zu unterbrechen.",
    error: "Da hat etwas nicht geklappt.",
  };
  const RETRY_MS = [1000, 2000, 5000];
  const phone = () => /Android|iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  // Im Test ersetzbar
  let modules = () => Promise.all(["connection", "face", "gate", "player"].map(f => import("/assistant/" + f + ".js"))).then(l => Object.assign({}, ...l));

  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (_) { return null; } };
  const keep = v => { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (_) {} };
  let name = (() => { try { return localStorage.getItem(KEY + "-name") || ""; } catch (_) { return ""; } })();
  const called = () => name || T("Assistent");

  let device = null; // solange eingeschaltet: { stream, audio, player, socket, ... }
  let topic = false; // sobald verbunden, mit dem Gespräch über die Agents beginnen
  let mood = "idle", wake = false, answer = null, face = null, page = null, els = {};

  // ---------- Seite ----------
  function build() {
    page = document.createElement("div");
    page.className = "asst-page";
    page.setAttribute("data-noi18n", "");
    page.innerHTML = '<div class="topbar gutter"><div class="brand"><b data-el="title"></b></div><button type="button" class="btn small" data-el="admin"></button></div>' +
      '<div class="asst-body"><div class="asst-head"><div class="asst-device"><button type="button" class="asst-screen" data-el="screen"><canvas width="640" height="480" data-el="canvas"></canvas><span class="asst-boot" data-el="boot"></span></button></div>' +
      '<div class="asst-controls"><button type="button" class="btn" data-el="power"></button><button type="button" class="btn" data-el="talk"></button></div>' +
      '<div class="asst-hint" role="status" data-el="hint"></div><div class="asst-notice" role="alert" data-el="notice"></div></div>' +
      '<div class="scroll asst-scroll" data-el="scroll"><form class="group asst-start" data-el="start" hidden></form><div class="asst-log" aria-live="polite" data-el="log"></div></div></div>';
    page.querySelectorAll("[data-el]").forEach(e => { els[e.dataset.el] = e; });
    els.admin.textContent = T("Verwaltung");
    els.screen.setAttribute("aria-label", T("Gesicht, Tippen startet oder unterbricht das Gespräch"));
    els.admin.addEventListener("click", () => { H.setTab("settings"); H.openSec("assistant"); });
    els.power.addEventListener("click", () => (device ? powerOff() : powerOn()));
    els.talk.textContent = T("Über alle Agents sprechen");
    els.talk.addEventListener("click", asstAgents);
    els.screen.addEventListener("click", () => (device ? send({ type: "tap" }) : read() ? powerOn() : els.start.querySelector("input")?.focus()));
    els.start.addEventListener("submit", e => {
      e.preventDefault();
      const from = els.start.querySelector("select")?.value;
      void powerOn({ name: els.start.querySelector("input").value.trim(), phone: phone(), ...(from && { from }) });
    });
    const ctx = els.canvas.getContext && els.canvas.getContext("2d");
    if (ctx) ctx.scale(2, 2);
    els.ctx = ctx;
    paint();
  }
  function asstRender(m) {
    if (!page) build();
    // Beim Öffnen ganz nach unten, zur letzten Nachricht (nur beim Einhängen, nicht bei jedem Neuzeichnen)
    if (m.firstChild !== page || m.childNodes.length > 1) { m.replaceChildren(page); toLast(); }
    if (!device && !read() && !els.start.childNodes.length) void offer();
    paint();
  }
  // Was vom Zustand abhängt: Titel, Knöpfe und Reiter
  function paint() {
    if (!page) return;
    els.title.textContent = called();
    els.power.textContent = T(device ? "Ausschalten" : "Einschalten");
    els.power.className = "btn" + (device ? "" : " primary");
    els.power.hidden = !device && !read();
    els.talk.hidden = !(H.S && H.S.agents.length);
    els.power.parentElement.hidden = els.power.hidden && els.talk.hidden;
    els.start.hidden = !!device || !!read();
    page.dataset.power = device ? "on" : "off";
    asstMini();
  }
  function asstNav() {
    const on = !!(H.S && H.S.assistant);
    // Ohne Assistent führt derselbe Knopf zum bisherigen Gespräch über alle Agents, wenn es eins geben kann
    const label = on ? called() : T("Gespräch");
    document.querySelectorAll("[data-assistant-only]").forEach(b => {
      b.hidden = !on && !canTalk(); b.classList.toggle("asst-live", !!device);
      if (b.classList.contains("rl")) b.title = on ? called() : H.T("Gespräch über alle Agents");
    });
    document.querySelectorAll("[data-assistant-name]").forEach(b => { b.textContent = label; });
    if (!on && device) powerOff();
  }
  // Gespräch über alle Agents: mit Assistent führt er es (Knopf auf seiner Seite), sonst das bisherige mit einer KI für Gespräche
  const canTalk = () => !!(H.S && H.S.agents.length && H.hasAi() && window.HerdrTalk);
  const asstTalk = () => { if (canTalk()) window.HerdrTalk.openAll(H.S.agents); };
  function begin() { topic = false; send({ type: "start", topic: "agents" }); }
  function asstAgents() {
    if (!page) build();
    topic = true;
    H.setTab("assistant");
    if (device) { if (device.ready) begin(); }
    else if (read()) void powerOn();
    else notice(T("Verbinde zuerst dieses Gerät, dann geht es los."));
  }
  const secure = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  // "Hier sprechen": Wer an der App angemeldet ist, braucht keine Nummer
  async function offer() {
    const row = (label, el, hint) => { const d = document.createElement("div"); d.className = "field"; const l = document.createElement("label"); l.textContent = T(label); l.htmlFor = el.id; d.append(l, el); if (hint) { const s = document.createElement("small"); s.textContent = T(hint); d.append(s); } return d; };
    const head = document.createElement("b"); head.textContent = T("Mit {name} hier sprechen", { name: called() });
    if (!secure()) {
      const p = document.createElement("p");
      p.textContent = T("Der Browser gibt das Mikrofon nur über https frei. Öffne die App über ihre https-Adresse, zum Beispiel über Cloudflare oder Tailscale.");
      return els.start.replaceChildren(head, p);
    }
    const input = document.createElement("input");
    input.id = "asstName"; input.maxLength = 60; input.required = true; input.value = H.asstBrowserName(navigator.userAgent);
    const go = document.createElement("button"); go.className = "btn primary"; go.textContent = T("Hier sprechen");
    els.start.replaceChildren(head, row("Name dieses Geräts", input), go);
    const data = await API.get("/assistant/api/state").catch(e => { notice(T(e.message)); return null; });
    if (!data) return;
    setName(data.defaults.name);
    head.textContent = T("Mit {name} hier sprechen", { name: called() });
    const others = data.devices.filter(d => d.kind === "browser" && !d.blocked);
    if (others.length) {
      const from = document.createElement("select"); from.id = "asstFrom";
      const opt = (text, value) => { const o = document.createElement("option"); o.value = value; o.textContent = text; return o; };
      from.append(opt(T("Nichts übernehmen, ohne Werkzeuge anfangen"), ""), ...others.map(d => opt(d.name, d.id)));
      go.before(row("Einstellungen übernehmen von", from, "Mit Stimme und Werkzeugen. Der Assistent erkennt nicht, wer spricht. Das andere Gerät bleibt, wie es ist."));
    }
    if (phone()) { const s = document.createElement("small"); s.textContent = T("Am Handy hört er zunächst nicht auf seinen Namen, das schont Akku und Datenmenge. Einschalten lässt es sich in der Verwaltung beim Gerät."); go.before(s); }
  }

  // ---------- Anzeige ----------
  const hint = text => { els.hint.textContent = text; };
  const notice = text => { els.notice.textContent = text; };
  const boot = text => { els.boot.textContent = text; els.boot.hidden = !text; };
  function setName(n) {
    if (!n) return;
    name = n;
    try { localStorage.setItem(KEY + "-name", n); } catch (_) {}
    paint(); asstNav();
  }
  function frame(now) {
    if (!device || !face) return;
    // Nur zeichnen, wenn das Gesicht zu sehen ist
    if (page.isConnected && !document.hidden) { face.mouthLevel = device.player.level(); face.update(now); }
    requestAnimationFrame(frame);
  }
  function setMood(next) {
    if (next === "listening" && mood === "idle") { device.player.newConversation(); notice(""); }
    if (next !== "idle" || mood !== "idle") device.gate.reset();
    mood = next;
    page.dataset.state = next;
    if (face) face.setState(next);
    hint(next === "idle" && wake ? T("Ich höre auf meinen Namen. Sag „{name}“ oder tippe auf das Gesicht.", { name: called() }) : T(HINTS[next]));
    asstMini();
  }
  // Ganz nach unten, zur letzten Zeile (der Browser begrenzt den Wert selbst; so stimmt er auch ohne Layout)
  const toLast = () => { const s = els.scroll; s.scrollTop = Math.max(0, s.scrollHeight - s.clientHeight); };
  // Neue Zeilen nachführen, solange man unten ist; wer hochgescrollt hat, liest in Ruhe weiter
  function followBottom(change) {
    const s = els.scroll;
    const stick = s.scrollHeight - s.scrollTop - s.clientHeight < 80;
    change();
    if (stick) toLast();
  }
  // Kleines Pop-up, solange das Gespräch läuft und ein Agent (oder Terminal) offen ist: zeigt den Stand, ein Klick führt zurück
  const MINI = { idle: "Bereit", listening: "Hört zu", thinking: "Denkt nach", speaking: "Spricht", error: "Fehler" };
  let mini = null;
  function miniEl() {
    if (!mini) {
      mini = document.createElement("button");
      mini.type = "button"; mini.className = "asst-mini"; mini.hidden = true;
      mini.innerHTML = '<span class="asst-mini-dot" aria-hidden="true"></span><span class="asst-mini-text"></span>';
      mini.addEventListener("click", () => H.setTab("assistant"));
      document.getElementById("app").appendChild(mini);
    }
    return mini;
  }
  function asstMini() {
    if (!device && !mini) return;
    const m = miniEl(), show = !!device && state.tab !== "assistant" && !!(state.agent || state.shell);
    m.hidden = !show;
    if (!show) return;
    const status = T(MINI[mood] || "Bereit");
    m.dataset.state = mood;
    m.querySelector(".asst-mini-text").textContent = called() + " · " + status;
    m.setAttribute("aria-label", T("Zurück zu {name}", { name: called() }) + " (" + status + ")");
  }
  function addLine(who, text) {
    const p = document.createElement("p");
    p.className = who;
    p.textContent = text;
    followBottom(() => els.log.append(p));
    return p;
  }

  // Neue Sitzung (Einschalten nach dem Ausschalten): der Assistent kennt nur, was ab jetzt gesagt wird. Was in der
  // Textansicht noch darüber steht, wird gedimmt und mit Trennlinie und Zeitpunkt abgesetzt.
  function newSession() {
    const old = [...els.log.children].filter(c => c.tagName === "P");
    answer = null;
    if (!old.length) return;
    old.forEach(p => p.classList.add("old"));
    const sep = document.createElement("div");
    sep.className = "asst-sep";
    sep.setAttribute("role", "separator");
    const span = document.createElement("span");
    span.textContent = T("Neue Sitzung, {zeit}: Der Assistent kennt die Nachrichten darüber nicht.", { zeit: new Date().toLocaleString(I18N.dtlocale(), { dateStyle: "medium", timeStyle: "short" }) });
    sep.append(span);
    followBottom(() => els.log.append(sep));
  }

  // ---------- Verbindung ----------
  const send = m => device && device.socket && device.socket.send(m);
  function onMessage(d, m) {
    switch (m.type) {
      case "token":
        keep({ device: d.id, token: m.token });
        d.renew = true;
        return mood === "idle" ? connect(d) : undefined;
      case "settings":
        wake = m.wake;
        setName(m.assistant);
        return setMood(mood);
      case "welcome":
        d.tries = 0;
        d.id = m.device;
        d.ready = true;
        boot("");
        wake = m.wake;
        setName(m.assistant);
        setMood(m.state);
        if (topic) begin();
        return;
      case "denied": return denied(d, m.reason);
      case "state":
        setMood(m.state);
        if (m.state === "idle" && d.renew) connect(d);
        return;
      case "heard": answer = null; return void addLine("user", m.text);
      case "sentence":
        if (m.index === 0 || !answer) answer = addLine("claude", m.text);
        else followBottom(() => { answer.textContent += " " + m.text; });
        return;
      case "audio": return d.player.begin(m);
      case "audioEnd": return d.player.end();
      case "flush": return d.player.flush();
      case "notice": return notice(m.text);
    }
  }
  function denied(d, reason) {
    d.refused = true;
    d.player.flush();
    if (reason === "wait") {
      boot(T("Zu viele Fehlversuche. Neuer Versuch in einer Minute."));
      d.timer = setTimeout(() => connect(d), 61000);
      return;
    }
    powerOff();
    if (reason === "code") {
      keep(null);
      els.start.replaceChildren();
      void offer(); paint();
      notice(T("Dieses Gerät ist nicht mehr freigegeben. Du kannst es neu verbinden."));
    } else notice(T(reason === "blocked" ? "Dieses Gerät ist in der Verwaltung gesperrt." : "Diese Seite ist veraltet, bitte neu laden."));
  }
  // Es gibt immer nur eine Verbindung: eine neue schließt die alte, und was von der alten noch kommt, zählt nicht mehr
  async function connect(d) {
    if (device !== d) return;
    clearTimeout(d.timer);
    if (d.socket) d.socket.close();
    d.socket = null;
    d.refused = d.renew = d.ready = false;
    const run = ++d.run, current = () => device === d && d.run === run;
    const lost = () => {
      if (!current() || d.refused) return;
      d.socket = null;
      d.ready = false;
      d.player.flush();
      setMood("error");
      boot(T("Keine Verbindung. Ich versuche es weiter …"));
      hint("");
      d.timer = setTimeout(() => connect(d), RETRY_MS[Math.min(d.tries++, RETRY_MS.length - 1)]);
    };
    boot(T("Verbinde …"));
    let socket;
    try {
      socket = await d.m.openSocket(location.origin.replace("http", "ws") + "/assistant/ws", {
        onMessage: m => { if (current()) onMessage(d, m); },
        onAudio: data => { if (current()) d.player.push(data); },
        onLost: lost,
      });
    } catch (_) { return lost(); }
    if (!current()) return socket.close();
    d.socket = socket;
    const own = read();
    if (!own) return denied(d, "code");
    d.id = own.device;
    send({ type: "hello", protocol: 1, device: own.device, token: own.token, kind: "browser", audio: { in: true, out: true } });
  }

  // ---------- Ein und aus ----------
  async function openMic(d) {
    // "all" rechnet allen Ton des Rechners heraus, sonst unterbricht er sich selbst. Ältere Browser lesen es als true.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: { ideal: "all" }, noiseSuppression: true, autoGainControl: true } });
    if (device !== d) return stream.getTracks().forEach(t => t.stop());
    if (d.stream) d.stream.getTracks().forEach(t => t.stop());
    if (d.source) d.source.disconnect();
    d.stream = stream;
    d.source = d.audio.createMediaStreamSource(stream);
    d.source.connect(d.node);
  }
  async function powerOn(join) {
    if (device) return;
    notice("");
    if (!secure()) return notice(T("Der Browser gibt das Mikrofon nur über https frei. Öffne die App über ihre https-Adresse, zum Beispiel über Cloudflare oder Tailscale."));
    // Sofort anlegen: das iPhone erlaubt Ton nur direkt nach dem Antippen
    const d = device = { audio: new AudioContext(), stream: null, source: null, node: null, player: null, gate: null, socket: null, tries: 0, refused: false, renew: false, run: 0, timer: 0, lock: null, id: "" };
    const stop = text => { if (device !== d) return; powerOff(); notice(T(text)); };
    d.audio.resume && d.audio.resume().catch(() => {});
    boot(T("Starte Mikrofon …"));
    paint(); asstNav();
    try {
      d.m = await modules();
      if (device !== d) return;
      d.player = d.m.createPlayer({ ctx: d.audio, rate: 24000, onStarted: turn => send({ type: "audioStarted", turn }), onPlayed: (turn, index) => send({ type: "played", turn, index }) });
      d.gate = d.m.createGate(send);
      await d.audio.audioWorklet.addModule("/assistant/capture-worklet.js");
      if (device !== d) return;
      d.node = new AudioWorkletNode(d.audio, "capture");
      d.node.port.onmessage = e => { if (device !== d) return; if (mood !== "idle") send(e.data); else if (wake) d.gate.push(e.data); };
    } catch (_) { return stop("Das Mikrofon ließ sich nicht starten."); }
    try { await openMic(d); } catch (e) { return stop(e.name === "NotFoundError" ? "Ich finde kein Mikrofon." : "Bitte erlaube das Mikrofon im Browser."); }
    if (device !== d) return;
    // Erst wenn das Mikrofon geht, sonst bliebe ein unbrauchbares Gerät in der Liste
    if (join) try { keep(await API.post("/assistant/api/here", join)); } catch (e) { return stop(e.message); }
    if (device !== d) return;
    if (els.ctx) { face = face || new d.m.Face(els.ctx); requestAnimationFrame(frame); }
    void lockScreen(d);
    newSession();
    paint();
    await connect(d);
  }
  function powerOff() {
    const d = device; if (!d) return;
    device = null; topic = false;
    clearTimeout(d.timer);
    if (d.socket) d.socket.close();
    if (d.stream) d.stream.getTracks().forEach(t => t.stop());
    if (d.lock) d.lock.release().catch(() => {});
    d.audio.close().catch(() => {});
    mood = "idle";
    page.dataset.state = "idle";
    boot(""); hint("");
    if (face) { face.setState("idle"); face.mouthLevel = -1; }
    paint(); asstNav();
  }

  // Bildschirm wach halten; das System gibt die Sperre im Hintergrund frei, beim Zurückkommen neu holen
  async function lockScreen(d) {
    if (!navigator.wakeLock || device !== d) return;
    try { const l = await navigator.wakeLock.request("screen"); if (device === d) d.lock = l; else l.release().catch(() => {}); } catch (_) {}
  }
  // Zurück aus dem Hintergrund oder vom gesperrten Bildschirm: Ton, Mikrofon und Verbindung wieder aufnehmen
  async function resume() {
    const d = device; if (!d || !d.node || document.visibilityState !== "visible") return;
    if (!d.lock || d.lock.released) void lockScreen(d);
    if (d.audio.state !== "running") await d.audio.resume().catch(() => {});
    if (device !== d) return;
    const track = d.stream && d.stream.getAudioTracks()[0];
    if (!track || track.readyState === "ended") try { await openMic(d); } catch (_) { if (device === d) { powerOff(); notice(T("Das Mikrofon ist aus. Bitte wieder einschalten.")); } return; }
    if (device === d && !d.socket && !d.refused) { d.tries = 0; void connect(d); }
  }
  document.addEventListener("visibilitychange", () => { void resume(); });
  document.addEventListener("keydown", e => {
    if (e.code !== "Space" || e.repeat || !device || state.tab !== "assistant" || (e.target.closest && e.target.closest("select, input, textarea, button, a"))) return;
    e.preventDefault();
    send({ type: "tap" });
  });

  H.share({ asstRender, asstNav, asstMini, asstTalk, get asstModules() { return modules; }, set asstModules(v) { modules = v; } });
})();
