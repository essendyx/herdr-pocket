// herdr App, Teil pruefung.js. Prüfung des Einreichungsdienstes (Inbox) für Chat-Berichte, Meldungen und Ideen: dessen
// Seite /pruefen läuft als iframe, der Nutzer bestätigt dort (Turnstile), und das Token kommt per postMessage herauf.
// Ein Token gilt nur einmal, daher nach jedem Sendeversuch ein frisches iframe.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { esc, T } = H;
  const inboxOrigin = () => (H.S && H.S.inboxOrigin) || "";
  // Feld für die Vorschau: Platz für das iframe (id für neu()) und ein kurzer Hinweis
  const pruefungHTML = id => '<div class="field pruefung"><label>' + esc(T("Prüfung")) + '</label><div id="' + esc(id) + '" class="cr-check"></div>' +
    '<div class="hint">' + esc(T("Zum Senden kurz bestätigen, dass du ein Mensch bist.")) + '</div></div>';
  // Eine Prüfung je Ablauf. aktiv(): darf gerade ein Token ankommen, geaendert(): Token kam an oder ist verfallen.
  // Token nur mit der Herkunft der Inbox und nur aus dem Fenster des aktuellen iframes.
  // Meldet sich die Seite nicht als bereit (Dienst beim Laden nicht erreichbar, Rahmen bleibt leer), lädt der Rahmen
  // nach NEU_LADEN ms von selbst neu, solange er zu sehen ist.
  const NEU_LADEN = 10000;
  function pruefung(aktiv, geaendert) {
    let frame = null, bereit = false, uhr = 0;
    const p = {
      token: "",
      // Frisches iframe in slot (oder keins, wenn slot fehlt oder die Inbox aus ist), bis zum neuen Token kein Senden
      neu(slot) {
        p.token = ""; frame = null; bereit = false; clearTimeout(uhr);
        if (!slot || !inboxOrigin()) return;
        const f = frame = document.createElement("iframe");
        const nochmal = () => {
          if (frame !== f || !f.isConnected || bereit) return;
          if (aktiv()) f.src = inboxOrigin() + "/pruefen";
          uhr = setTimeout(nochmal, NEU_LADEN);
        };
        uhr = setTimeout(nochmal, NEU_LADEN);
        frame.src = inboxOrigin() + "/pruefen";
        frame.title = T("Prüfung");
        frame.setAttribute("referrerpolicy", "no-referrer");
        // Turnstile braucht Skripte und den eigenen Ursprung, mehr nicht (keine Popups, keine Navigation der App)
        frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
        frame.setAttribute("data-noi18n", "");
        slot.replaceChildren(frame);
      },
    };
    window.addEventListener("message", e => {
      if (!frame || !frame.isConnected || !aktiv()) return;
      const o = inboxOrigin(), m = e.data;
      if (!o || e.origin !== o || e.source !== frame.contentWindow || !m || typeof m !== "object") return;
      if (m.typ === "herdr-inbox-bereit") { bereit = true; return; }
      if (m.typ === "herdr-inbox-turnstile" && typeof m.token === "string" && m.token && m.token.length <= 4096) { p.token = m.token; bereit = true; }
      else if (m.typ === "herdr-inbox-turnstile-abgelaufen") p.token = "";
      else return;
      geaendert();
    });
    return p;
  }
  // Statuszeile nach einem gescheiterten Sendeversuch. fehler ist ein fester Text des Servers mit Platzhaltern, die
  // Werte (Minuten, Text des Dienstes) kommen getrennt in werte, so bleibt er übersetzbar. Bei abgelehnter Prüfung
  // nur der Hinweis zum neuen Bestätigen, sonst davor, was mit dem Bericht ist (vorweg).
  function sendeFehler(r, vorweg) {
    const f = r.fehler ? T(r.fehler, r.werte || {}) : "";
    if (r.captcha) return f || T("Captcha neu lösen, dann erneut senden.");
    return vorweg + (f ? " " + f : "");
  }
  // Gemeinsamer Rahmen der beiden Meldungen (sheets.js allgemein, p "report", und chatreport.js zu einem Chat, p "cr")
  const meldeSheet = (head, inner, cls) => '<div class="sheet-wrap" data-close><div class="sheet gutter report' + (cls ? " " + cls : "") + '" role="dialog" aria-label="' + esc(head) + '"><div class="grab"></div><h2>' + esc(head) + '</h2>' + inner + '</div></div>';
  const meldeFertig = text => '<div class="hint">' + esc(text) + '</div><div class="stack"><button type="button" class="btn" data-close-btn>' + esc(T("Schließen")) + '</button></div>';
  // Fuß der Vorschau: Statuszeile, Senden (nur mit label) und Zurück. s: { label, off, busy, status }
  const meldeFuss = (p, s) => '<div class="hint cr-status" role="status">' + esc(s.status) + '</div>' +
    '<div class="stack">' + (s.label ? '<button type="button" class="btn primary" data-' + p + '-send' + (s.off ? " disabled" : "") + '>' + esc(s.label) + '</button>' : "") +
    '<button type="button" class="btn" data-' + p + '-edit' + (s.busy ? " disabled" : "") + '>' + esc(T("Zurück und ändern")) + '</button></div>';
  // Denselben Fuß nachführen, ohne das iframe anzufassen (neu einhängen hieße neu laden)
  function meldeStand(p, s) {
    const q = x => document.querySelector("#sheetHost " + x), b = q("[data-" + p + "-send]"), e = q("[data-" + p + "-edit]"), st = q(".report .cr-status");
    if (b) { b.disabled = s.off; b.textContent = s.label; }
    if (e) e.disabled = s.busy;
    if (st) st.textContent = s.status;
  }
  Object.assign(H, { inboxOrigin, meldeFertig, meldeFuss, meldeSheet, meldeStand, pruefung, pruefungHTML, sendeFehler });
})();
