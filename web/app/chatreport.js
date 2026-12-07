// herdr App, Teil chatreport.js. Fehler zu einem Chat melden: Beschreibung (auf Wunsch von der KI verbessert), Schwere,
// Screenshots und eingefrorene Ansicht; der Server legt Verlauf, Metadaten und Diagnose dazu (server/chatreport.ts).
// Zwei Schritte: Beschreiben, dann Vorschau genau dessen, was gesendet wird. Ziel ist ein privates Repo, sonst bleibt der
// Bericht auf dem Server.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, T, toast, webUrl } = H;
  const SEV = [["low", "Gering"], ["mid", "Mittel"], ["high", "Hoch"], ["block", "Blockiert"]];
  const MAX_SHOTS = 6, MAX_SIDE = 1800;
  let cr = null;   // offener Bericht: { agent, title, text, severity, shots, view, withView, prev, busy, opt, undo, done }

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
    cr = { agent: id, title: "", text: "", severity: "mid", shots: [], view, withView: !!view, prev: null, busy: false, opt: false, undo: null, done: null };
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
      const d = cr.done, url = webUrl(d.url);
      return wrap((d.via === "gh" ? '<div class="hint">' + esc(T("Gemeldet. Issue und Paket liegen im privaten Repo, der Branch {b} enthält alle Dateien.", { b: d.branch || "" })) + '</div>'
          : '<div class="hint">' + esc(T("Nicht an GitHub gesendet ({why}). Der Bericht liegt auf dem Server unter {pfad}.", { why: d.why || "?", pfad: d.local || "" })) + '</div>') +
        '<div class="stack">' + (url ? '<a class="btn primary" href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(T("Issue öffnen")) + '</a>' : "") +
        '<button type="button" class="btn" data-close-btn>' + esc(T("Schließen")) + '</button></div>');
    }
    if (p) {
      return wrap('<div class="hint">' + (p.via === "gh" ? esc(T("Wird als Issue im privaten Repo {repo} angelegt, mit allen Dateien in einem eigenen Branch.", { repo: p.repo })) :
          esc(T("GitHub geht gerade nicht ({why}). Der Bericht wird auf dem Server gespeichert.", { why: p.why || "?" }))) + ' ' + esc(T("Schlüssel, Tokens und Passwörter sind geschwärzt.")) + '</div>' +
        '<div class="field"><label>' + esc(T("Titel")) + '</label><div class="rp-title" data-noi18n>' + esc(p.title) + '</div></div>' +
        '<div class="field"><label>' + esc(T("Issue, wie es angelegt wird")) + '</label><pre class="rp-body" data-noi18n>' + esc(p.body) + '</pre></div>' +
        '<div class="field"><label>' + esc(T("Dateien im Paket")) + '</label><ul class="cr-files" data-noi18n>' + p.files.map(f => '<li><code>' + esc(f.path) + '</code><span>' + esc(f.size) + '</span></li>').join("") + '</ul></div>' +
        '<div class="stack"><button type="button" class="btn primary" data-cr-send' + (cr.busy ? " disabled" : "") + '>' + esc(cr.busy ? T("Sende …") : p.via === "gh" ? T("Jetzt melden") : T("Auf dem Server speichern")) + '</button>' +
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
  const paint = () => { if (cr) $("#sheetHost").innerHTML = html(); };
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
      if (cr === me) cr.prev = r;
    } catch (e) { toast(e.message); }
    if (cr === me) { cr.busy = false; if (isOpen()) paint(); }
  }
  async function send() {
    if (!cr || !cr.prev || cr.busy) return;
    cr.busy = true; paint();
    const me = cr;
    try {
      const r = await API.post("/api/report/chat", { id: cr.prev.id });
      if (cr !== me) return;
      cr.done = r; cr.busy = false; paint();
      if (r.via === "gh") toast(T("Gemeldet, danke"));
    } catch (e) {
      toast(e.message);
      // Vorschau abgelaufen (Neustart, 30 Minuten): zurück zum Formular, dort neu laden
      if (cr === me) { if (e.status === 409) cr.prev = null; cr.busy = false; if (isOpen()) paint(); }
    }
  }
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (!cr) return false;
    if (t.hasAttribute("data-cr-preview")) { if (!t.disabled) preview(); return true; }
    if (t.hasAttribute("data-cr-send")) { if (!t.disabled) send(); return true; }
    if (t.hasAttribute("data-cr-edit")) { if (!t.disabled) { cr.prev = null; paint(); } return true; }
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
