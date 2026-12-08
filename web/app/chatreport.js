// herdr App, Teil chatreport.js. Fehler zu einem Chat melden: Beschreibung (auf Wunsch von der KI verbessert), Schwere,
// Screenshots und eingefrorene Ansicht; der Server legt Verlauf, Metadaten und Diagnose dazu (server/chatreport.ts).
// Zwei Schritte: Beschreiben, dann Vorschau genau dessen, was gesendet wird. Eingereicht wird über den Einreichungsdienst
// (Inbox): dessen Prüfseite /pruefen läuft als iframe und reicht ein Turnstile-Token per postMessage herauf, das nur
// einmal gilt. Der Server schickt das Paket, die Antwort ist nur eine Nummer. Ohne Inbox bleibt der Bericht auf dem Server.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, T, toast } = H;
  const SEV = [["low", "Gering"], ["mid", "Mittel"], ["high", "Hoch"], ["block", "Blockiert"]];
  const MAX_SHOTS = 6, MAX_SIDE = 1800;
  let cr = null;   // offener Bericht: { agent, title, text, severity, shots, view, withView, prev, busy, opt, undo, done, token, tries, status, lokal }
  let frame = null;   // iframe der Prüfung im offenen Bericht; nur von seinem Fenster kommt ein Token
  const inboxOrigin = () => (H.S && H.S.inboxOrigin) || "";
  const inboxOn = () => !!(inboxOrigin() && cr && cr.prev && cr.prev.inbox !== false);

  // Ansicht des Chats einfrieren, bevor das Sheet sie verdeckt: HTML mit eingebettetem CSS, ohne Skripte und ohne Sheet
  async function snapshotView() {
    try {
      const doc = document.documentElement.cloneNode(true);
      doc.querySelectorAll("script, template, #sheetHost > *, iframe, link[rel=manifest], link[rel=icon]").forEach(n => n.remove());
      // Eingaben behalten ihren aktuellen Text (value steht nicht im HTML)
      const src = document.querySelectorAll("textarea"), dst = doc.querySelectorAll("textarea");
      src.forEach((t, i) => { if (dst[i]) dst[i].textContent = t.value; });
      let css = "";
      for (const l of [...doc.querySelectorAll("link[rel=stylesheet]")]) {
        try { css += await (await fetch(l.getAttribute("href"), { credentials: "same-origin" })).text() + "\n"; } catch (_) {}
        l.remove();
      }
      const head = doc.querySelector("head");
      if (head) head.insertAdjacentHTML("beforeend", "<style>" + css.replace(/<\/style/gi, "<\\/style") + "</style>");
      const html = "<!doctype html>\n" + doc.outerHTML;
      return html.length < 3.5 * 1024 * 1024 ? html : "";
    } catch (_) { return ""; }
  }
  // Was das Gerät über sich sagt
  function clientInfo() {
    const mq = q => window.matchMedia && window.matchMedia(q).matches;
    return { ua: navigator.userAgent, screen: screen.width + "x" + screen.height + "@" + (window.devicePixelRatio || 1), viewport: innerWidth + "x" + innerHeight,
      theme: document.documentElement.dataset.theme || (mq("(prefers-color-scheme: dark)") ? "dunkel (System)" : "hell (System)"),
      lang: document.documentElement.lang || navigator.language, standalone: mq("(display-mode: standalone)") || !!navigator.standalone,
      online: navigator.onLine, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, url: location.pathname + location.hash, at: new Date().toISOString() };
  }
  // Bild verkleinern (lange Seite höchstens MAX_SIDE) und als JPEG; geht das nicht, das Original
  function readImage(file) {
    return new Promise(res => {
      const fr = new FileReader();
      fr.onload = () => {
        const url = String(fr.result || "");
        const img = new Image();
        img.onload = () => {
          try {
            const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
            if (k === 1 && file.size < 1.5 * 1024 * 1024) return res(url);
            const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            res(c.toDataURL("image/jpeg", 0.85));
          } catch (_) { res(url); }
        };
        img.onerror = () => res(/^data:image\/(png|jpeg|webp);/.test(url) ? url : "");
        img.src = url;
      };
      fr.onerror = () => res("");
      fr.readAsDataURL(file);
    });
  }
  async function addFiles(files) {
    if (!cr) return;
    for (const f of [...files].filter(f => /^image\//.test(f.type))) {
      if (cr.shots.length >= MAX_SHOTS) { toast(T("Höchstens {n} Bilder", { n: String(MAX_SHOTS) })); break; }
      const d = await readImage(f);
      if (d) cr.shots.push(d); else toast(T("Bild ließ sich nicht lesen"));
    }
    cr.prev = null; paint();
  }

  async function open(id) {
    const a = byId(id); if (!a) return;
    const view = await snapshotView();
    cr = { agent: id, title: "", text: "", severity: "mid", shots: [], view, withView: !!view, prev: null, busy: false, opt: false, undo: null, done: null, token: "", tries: 0, status: "", lokal: "" };
    paint();
    setTimeout(() => { const t = $("#crTitle"); if (t) t.focus(); }, 0);
  }
  function read() {
    if (!cr) return;
    const t = $("#crTitle"), x = $("#crText"), v = $("#crView");
    if (t) cr.title = t.value; if (x) cr.text = x.value; if (v) cr.withView = v.checked;
  }
  const sevHTML = () => '<div class="segw cr-sev" role="group" aria-label="' + esc(T("Schwere")) + '">' + SEV.map(([k, l]) => '<button type="button" data-cr-sev="' + k + '" aria-pressed="' + (cr.severity === k) + '">' + esc(T(l)) + '</button>').join("") + '</div>';
  const shotsHTML = () => '<div class="cr-shots">' + cr.shots.map((s, i) => '<div class="cr-shot"><img src="' + esc(s) + '" alt="' + esc(T("Bild {n}", { n: String(i + 1) })) + '"><button type="button" class="iconbtn" data-cr-unshot="' + i + '" title="' + esc(T("Bild entfernen")) + '">×</button></div>').join("") +
    (cr.shots.length < MAX_SHOTS ? '<label class="cr-add"><input type="file" id="crFiles" accept="image/png,image/jpeg,image/webp" multiple hidden><span>+ ' + esc(T("Bild")) + '</span></label>' : "") + '</div>';
  function html() {
    const a = byId(cr.agent), p = cr.prev, head = T("Fehler in diesem Chat melden");
    const wrap = inner => '<div class="sheet-wrap" data-close><div class="sheet gutter report cr" role="dialog" aria-label="' + esc(head) + '"><div class="grab"></div><h2>' + esc(head) + '</h2>' + inner + '</div></div>';
    if (cr.done) {
      const d = cr.done;
      return wrap('<div class="hint">' + (d.nummer ? esc(T("Bericht {nummer} ist eingegangen.", { nummer: d.nummer }))
          : esc(T("Einreichen ist abgeschaltet. Der Bericht liegt auf dem Server unter {pfad}.", { pfad: d.local || "" }))) + '</div>' +
        '<div class="stack"><button type="button" class="btn" data-close-btn>' + esc(T("Schließen")) + '</button></div>');
    }
    if (p) {
      const on = inboxOn();
      return wrap('<div class="hint">' + (on ? esc(T("Geht über den Einreichungsdienst an ein privates Repo, zurück kommt nur eine Nummer.")) :
          esc(T("Einreichen ist abgeschaltet. Der Bericht wird nur auf dem Server gespeichert."))) + ' ' + esc(T("Schlüssel, Tokens und Passwörter sind geschwärzt.")) + '</div>' +
        '<div class="field"><label>' + esc(T("Titel")) + '</label><div class="rp-title" data-noi18n>' + esc(p.title) + '</div></div>' +
        '<div class="field"><label>' + esc(T("Bericht, wie er eingereicht wird")) + '</label><pre class="rp-body" data-noi18n>' + esc(p.body) + '</pre></div>' +
        '<div class="field"><label>' + esc(T("Dateien im Paket")) + '</label><ul class="cr-files" data-noi18n>' + p.files.map(f => '<li><code>' + esc(f.path) + '</code><span>' + (on && f.mark ? '<em class="cr-mark">' + esc(T(f.mark)) + '</em> ' : "") + esc(f.size) + '</span></li>').join("") + '</ul></div>' +
        (on ? '<div class="field"><label>' + esc(T("Prüfung")) + '</label><div id="crCheck" class="cr-check"></div></div>' : "") +
        '<div class="hint cr-status" role="status">' + esc(cr.status) + '</div>' +
        '<div class="stack"><button type="button" class="btn primary" data-cr-send' + (sendOff() ? " disabled" : "") + '>' + esc(sendLabel()) + '</button>' +
        '<button type="button" class="btn" data-cr-edit' + (cr.busy ? " disabled" : "") + '>' + esc(T("Zurück und ändern")) + '</button></div>');
    }
    return wrap('<div class="hint">' + esc(T("Geht mit dem ganzen Verlauf, Metadaten zu Agent, App und Gerät und deinen Bildern an ein privates Repo, damit sich der Fehler beheben lässt.")) + '</div>' +
      (a ? '<div class="cr-agent" data-noi18n>' + esc(a.project + (a.title && a.title !== a.project ? ": " + a.title : "")) + '</div>' : "") +
      '<div class="field"><label for="crTitle">' + esc(T("Titel")) + '</label><input id="crTitle" maxlength="200" placeholder="' + esc(T("Kurz: was geht nicht?")) + '" value="' + esc(cr.title) + '"></div>' +
      '<div class="field"><label for="crText">' + esc(T("Was ist passiert?")) + '</label><textarea id="crText" rows="7" placeholder="' + esc(T("Was hast du gemacht, was hast du erwartet, was kam stattdessen?")) + '">' + esc(cr.text) + '</textarea>' +
        (H.hasAi() ? '<div class="cr-opt"><button type="button" class="opt" data-cr-opt' + (cr.opt ? " disabled" : "") + ' title="' + esc(T("Beschreibung mit Blick auf den Verlauf von der KI gliedern lassen")) + '">' + esc(cr.opt ? T("Verbessere …") : "✨ " + T("Optimieren")) + '</button>' +
          (cr.undo && !cr.opt ? '<button type="button" data-cr-undo>↶ ' + esc(T("Rückgängig")) + '</button>' : "") + '</div>' : "") + '</div>' +
      '<div class="field"><label>' + esc(T("Schwere")) + '</label>' + sevHTML() + '</div>' +
      '<div class="field"><label>' + esc(T("Screenshots")) + '</label>' + shotsHTML() + '<div class="hint">' + esc(T("Bilder auswählen oder einfügen, höchstens {n}.", { n: String(MAX_SHOTS) })) + '</div></div>' +
      (cr.view ? '<label class="rp-diag"><input type="checkbox" id="crView"' + (cr.withView ? " checked" : "") + '> ' + esc(T("Ansicht des Chats mitschicken (so wie sie gerade auf dem Bildschirm war)")) + '</label>' : "") +
      '<div class="stack"><button type="button" class="btn primary" data-cr-preview' + (cr.busy ? " disabled" : "") + '>' + esc(cr.busy ? T("Bereite vor …") : T("Vorschau")) + '</button></div>');
  }
  const sendOff = () => cr.busy || (inboxOn() && !cr.token);
  const sendLabel = () => cr.busy ? T("Sende …") : !inboxOn() ? T("Auf dem Server speichern") : cr.tries ? T("Erneut senden") : T("Jetzt melden");
  // Neue Prüfung: frisches iframe (ein Token gilt nur einmal), bis zum neuen Token ist Senden aus
  function freshCheck() {
    cr.token = "";
    const slot = $("#crCheck");
    if (!slot) { frame = null; return; }
    frame = document.createElement("iframe");
    frame.src = inboxOrigin() + "/pruefen";
    frame.title = T("Prüfung");
    frame.setAttribute("referrerpolicy", "no-referrer");
    // Turnstile braucht Skripte und den eigenen Ursprung, mehr nicht (keine Popups, keine Navigation der App)
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.setAttribute("data-noi18n", "");
    slot.replaceChildren(frame);
  }
  const paint = () => { if (!cr) return; $("#sheetHost").innerHTML = html(); freshCheck(); };
  // Knopf und Hinweis in der Vorschau, ohne das iframe anzufassen (neu einhängen hieße neu laden)
  function paintSend() {
    const b = $("#sheetHost [data-cr-send]"), e = $("#sheetHost [data-cr-edit]"), st = $("#sheetHost .cr-status");
    if (b) { b.disabled = sendOff(); b.textContent = sendLabel(); }
    if (e) e.disabled = cr.busy;
    if (st) st.textContent = cr.status;
  }
  // Sheet geschlossen (Hintergrund, Abbrechen): Bericht vergessen, sonst blieben Bilder im Speicher
  const isOpen = () => !!document.querySelector("#sheetHost .cr");

  async function optimize() {
    read(); if (!cr || cr.opt) return;
    if (cr.text.trim().length < 3) { toast(T("Erst beschreiben, was passiert ist")); return; }
    const before = { title: cr.title, text: cr.text }, me = cr;
    cr.opt = true; paint();
    try {
      const op = H.optPick();
      const r = await API.post("/api/agents/" + encodeURIComponent(cr.agent) + "/report/optimize", { title: cr.title, text: cr.text, engine: op.engine, model: op.model });
      if (cr !== me) return;
      read();
      if (cr.text !== before.text) { toast(T("Text wurde inzwischen geändert, Vorschlag verworfen")); return; }
      cr.title = r.title || cr.title; cr.text = r.text || cr.text; cr.undo = before; cr.prev = null;
    } catch (e) { toast(e.message); }
    finally { if (cr === me) { cr.opt = false; if (isOpen()) paint(); } }
  }
  async function preview() {
    read(); if (!cr || cr.busy) return;
    cr.busy = true; paint();
    const me = cr;
    try {
      const shots = cr.shots.map(s => s.replace(/^data:[^,]*,/, ""));
      const r = await API.post("/api/agents/" + encodeURIComponent(cr.agent) + "/report/preview", { title: cr.title, text: cr.text, severity: cr.severity,
        client: clientInfo(), errors: (window.HerdrApi.errors || []).slice(-50), shots: shots.map(data => ({ data })), view: cr.withView ? cr.view : undefined });
      if (cr === me) { cr.prev = r; cr.tries = 0; cr.status = ""; cr.lokal = ""; }
    } catch (e) { toast(e.message); }
    if (cr === me) { cr.busy = false; if (isOpen()) paint(); }
  }
  // Erster Versuch mit dem Paket der Vorschau. "Erneut senden" über /retry nur, wenn der Server gemeldet hat, dass genau
  // dieses Paket lokal liegt; sonst (Fehler vor dem Speichern) wieder der erste Weg.
  async function send() {
    if (!cr || !cr.prev || sendOff()) return;
    const me = cr, turnstile = inboxOn() ? cr.token : "";
    cr.busy = true; cr.status = ""; paintSend();
    try {
      const id = cr.prev.id, retry = cr.lokal === id;
      const r = await API.post(retry ? "/api/report/chat/retry" : "/api/report/chat", { id, turnstile });
      if (cr !== me) return;
      cr.busy = false; cr.tries++;
      if (r.local && r.id === id) cr.lokal = id;
      if (r.nummer || r.aus) { cr.done = r; paint(); if (r.nummer) toast(T("Gemeldet, danke")); return; }
      cr.status = (r.captcha ? T("Captcha neu lösen, dann erneut senden.") : T("Nicht gesendet, liegt lokal unter {pfad}.", { pfad: r.local || "" })) + (r.fehler ? " " + T(r.fehler) : "");
    } catch (e) {
      if (cr !== me) return;
      cr.busy = false;
      // Vorschau abgelaufen (Neustart, 30 Minuten): zurück zum Formular, dort neu laden
      if (e.status === 409 && cr.lokal !== cr.prev.id) { toast(e.message); cr.prev = null; cr.tries = 0; cr.status = ""; if (isOpen()) paint(); return; }
      cr.tries++; cr.status = e.message;
    }
    if (isOpen()) { freshCheck(); paintSend(); }
  }
  // Token aus dem iframe der Inbox: nur mit passender Herkunft und nur aus dem aktuellen iframe
  window.addEventListener("message", e => {
    if (!cr || !frame || !cr.prev || cr.done || !isOpen()) return;
    const o = inboxOrigin(), m = e.data;
    if (!o || e.origin !== o || e.source !== frame.contentWindow || !m || typeof m !== "object") return;
    if (m.typ === "herdr-inbox-turnstile" && typeof m.token === "string" && m.token && m.token.length <= 4096) cr.token = m.token;
    else if (m.typ === "herdr-inbox-turnstile-abgelaufen") cr.token = "";
    else return;
    paintSend();
  });
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (!cr) return false;
    if (t.hasAttribute("data-cr-preview")) { if (!t.disabled) preview(); return true; }
    if (t.hasAttribute("data-cr-send")) { if (!t.disabled) send(); return true; }
    if (t.hasAttribute("data-cr-edit")) { if (!t.disabled) { cr.prev = null; cr.tries = 0; cr.status = ""; cr.lokal = ""; paint(); } return true; }
    if (t.hasAttribute("data-cr-opt")) { if (!t.disabled) optimize(); return true; }
    if (t.hasAttribute("data-cr-undo")) { read(); if (cr.undo) { cr.title = cr.undo.title; cr.text = cr.undo.text; cr.undo = null; cr.prev = null; paint(); } return true; }
    if (t.dataset.crSev) { read(); cr.severity = t.dataset.crSev; paint(); return true; }
    if (t.dataset.crUnshot != null) { read(); cr.shots.splice(Number(t.dataset.crUnshot), 1); paint(); return true; }
    return false;
  }
  document.addEventListener("change", e => {
    if (e.target && e.target.id === "crFiles") { read(); addFiles(e.target.files || []); }
  });
  // Bild aus der Zwischenablage, solange das Sheet offen ist
  document.addEventListener("paste", e => {
    if (!cr || !isOpen() || !e.clipboardData) return;
    const files = [...e.clipboardData.files].filter(f => /^image\//.test(f.type));
    if (!files.length) return;
    e.preventDefault(); read(); addFiles(files);
  });
  // Für die anderen Teile
  Object.assign(H, { chatReportOpen: open, chatReportClick: click });
})();
