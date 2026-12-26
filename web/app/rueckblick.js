// herdr App, Teil rueckblick.js. Tagesrückblick (server/dayreport.ts): Einstellungen unter Benachrichtigungen (an/aus, Uhrzeit,
// Kanäle), „Jetzt senden“ und der letzte Rückblick als Sheet, das auch die Push-Nachricht öffnet (#dayreport).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, esc, T, toast } = H;
  const URL_SET = "/api/settings/day-report";
  let v = null, timer = 0;
  const CH = [["push", "Push"], ["telegram", "Telegram"], ["email", "E-Mail"]];
  const row = (label, sub, inner, col) => '<div class="row' + (col ? " col" : "") + '"><div class="lbl">' + esc(label) + (sub ? "<small>" + esc(sub) + "</small>" : "") + "</div>" + inner + "</div>";

  function lastText() {
    const l = v.last;
    if (v.running) return T("Wird gerade erstellt …");
    if (!l) return T("Noch keiner. „Jetzt senden“ fasst den heutigen Tag bis jetzt zusammen.");
    if (l.error) return T("Fehlgeschlagen: {fehler}", { fehler: T(l.error) });
    const bad = l.sent.filter(s => s.error).map(s => CH.find(c => c[0] === s.channel)[1] + ": " + T(s.error));
    const when = I18N.date(new Date(l.at), { day: "numeric", month: "long" }) + ", " + new Date(l.at).toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
    if (!l.agents) return when + ". " + T("An dem Tag war kein Agent aktiv, darum nichts verschickt.");
    return when + (bad.length ? ". " + T("Nicht verschickt: {fehler}", { fehler: bad.join("; ") }) : "");
  }
  function setHTML() {
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const need = CH.filter(c => c[0] !== "push" && !v.ready[c[0]]).map(c => c[1]);
    let h = row(T("Tagesrückblick"), T("Am Tagesende eine Zusammenfassung, was jeder Agent gemacht hat: Projekt, Aufgabe, Ergebnis, Offenes, Kosten."),
      '<button type="button" class="switch" role="switch" data-day-on aria-checked="' + v.on + '" aria-label="' + esc(T("Tagesrückblick")) + '"></button>');
    h += row(T("Uhrzeit"), T("Umfasst den Tag bis zu dieser Uhrzeit. Von 00:00 bis 04:59 den ganzen Vortag."), '<input type="time" id="dayTime" value="' + esc(v.time) + '" aria-label="' + esc(T("Uhrzeit")) + '">');
    h += row(T("Schicken per"), H.chHint(need, v.tg, "Erst weiter unten einrichten: {namen}"),
      '<div class="chips">' + CH.map(([k, l]) => { const on = v.channels.includes(k); return '<button type="button" data-day-ch="' + k + '" aria-pressed="' + on + '"' + (!on && k !== "push" && !v.ready[k] ? " disabled" : "") + ">" + esc(l) + "</button>"; }).join("") + "</div>", true);
    if (v.channels.includes("telegram")) h += H.tgRow("dayTg", v.tg, v.tgChat);
    if (v.channels.includes("email")) h += '<div class="row"><div class="field" style="flex:1;margin:0"><label for="dayMail">' + esc(T("E-Mail-Empfänger")) + '</label><input id="dayMail" type="text" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(v.email) + '" placeholder="' + esc(v.sender || "ich@example.com") + '"></div><button type="button" class="btn" data-day-mail>' + esc(T("Speichern")) + "</button></div>";
    return h + '<div class="row col"><div class="lbl">' + esc(T("Letzter Rückblick")) + '<small id="dayLast" role="status" data-noi18n>' + esc(lastText()) + "</small></div>" +
      '<div class="btnrow"><button type="button" class="btn" data-day-run' + (v.running ? " disabled" : "") + ">" + esc(T("Jetzt senden")) + "</button>" +
      (v.last && v.last.text ? '<button type="button" class="btn" data-day-show>' + esc(T("Ansehen")) + "</button>" : "") + "</div></div>";
  }
  // Beim Tippen in der Uhrzeit bleibt das Feld stehen, sonst ginge der Fokus verloren
  function paint() {
    const g = $("#dayGroup"); if (!g) return;
    if (v && document.activeElement && document.activeElement.id === "dayTime") { const l = $("#dayLast"); if (l) l.textContent = lastText(); return; }
    g.innerHTML = setHTML();
  }
  // Solange einer erstellt wird, den Stand nachfragen
  function got(x) {
    const was = v && v.running;
    v = x; paint();
    clearTimeout(timer);
    if (v.running) timer = setTimeout(load, 2000);
    else if (was) toast(v.last && !v.last.error && v.last.agents && !v.last.sent.some(s => s.error) ? T("Tagesrückblick verschickt") : lastText());
  }
  const load = () => API.get(URL_SET).then(x => { if (x && x.ready) got(x); }).catch(() => {});
  const save = b => API.put(URL_SET, b).then(x => { got(x); toast(T("Gespeichert")); }).catch(e => { toast(e.message); paint(); });

  async function show() {
    await load();
    const text = v && v.last && v.last.text;
    if (!text) { toast(T("Noch kein Tagesrückblick da")); return; }
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="' + esc(T("Tagesrückblick")) + '"><div class="grab"></div>' +
      '<div class="msg-text" data-noi18n>' + H.mdText(text) + '</div><div class="stack"><button type="button" class="btn" data-close-btn>' + esc(T("Schließen")) + "</button></div></div></div>";
  }
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (t.hasAttribute("data-day-on")) { save({ on: !v.on }); return true; }
    if (t.dataset.dayCh) { const k = t.dataset.dayCh; save({ channels: v.channels.includes(k) ? v.channels.filter(x => x !== k) : [...v.channels, k] }); return true; }
    if (t.hasAttribute("data-day-mail")) { save({ email: $("#dayMail").value.trim() }); return true; }
    if (t.hasAttribute("data-day-run")) { API.post(URL_SET + "/run", {}).then(got).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-day-show")) { show(); return true; }
    return false;
  }
  document.addEventListener("change", e => { if (e.target && e.target.id === "dayTg") save({ tgChat: e.target.value }); });
  // Browser melden beim Tippen jede Teilangabe: erst speichern, wenn kurz nichts mehr kommt
  let timeT = 0;
  document.addEventListener("change", e => {
    if (!e.target || e.target.id !== "dayTime") return;
    const time = e.target.value;
    clearTimeout(timeT);
    if (time) timeT = setTimeout(() => { if (v && time !== v.time) save({ time }); }, 800);
  });
  // Direkt-Link aus der Push-Nachricht, beim Start und in der offenen App
  function hash() {
    if (location.hash !== "#dayreport") return;
    history.replaceState(history.state, "", location.pathname);
    const w = setInterval(() => { if (H.loaded) { clearInterval(w); show(); } }, 100);
    setTimeout(() => clearInterval(w), 10000);
  }
  hash();
  window.addEventListener("hashchange", hash);

  Object.assign(H, { daySetHTML: setHTML, dayLoad: load, dayShow: show, dayClick: click });
})();
