// herdr App, Teil speicher.js. Speicherplatz-Warnung (server/diskalert.ts): Einstellungen unter Benachrichtigungen
// (an/aus, Schwelle, Kanäle), Testnachricht und der Stand der letzten Meldung.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, CHANNELS: CH, esc, setRow: row, T, toast } = H;
  const URL_SET = "/api/settings/disk-alert", STEPS = [80, 85, 90, 95];
  let v = null, busy = false;

  const failed = l => l.sent.filter(s => s.error).map(s => CH.find(c => c[0] === s.channel)[1] + ": " + T(s.error)).join("; ");
  function lastText() {
    const l = v.last;
    if (busy) return T("Wird gesendet …");
    if (!l) return T("Noch keine");
    const d = new Date(l.at), when = I18N.date(d, { day: "numeric", month: "long" }) + ", " + d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
    const bad = failed(l);
    return when + " (" + (l.test ? T("Test") : l.pct + " %") + ")" + (bad ? ". " + T("Nicht verschickt: {fehler}", { fehler: bad }) : "");
  }
  function setHTML() {
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const steps = STEPS.includes(v.pct) ? STEPS : [...STEPS, v.pct].sort((a, b) => a - b);
    return row(T("Speicherplatz-Warnung"), T("Meldet sich einmal, wenn die Festplatte des Servers voller wird als eingestellt. Kommt auch in der Ruhezeit."),
        '<button type="button" class="switch" role="switch" data-da-on aria-checked="' + v.on + '" aria-label="' + esc(T("Speicherplatz-Warnung")) + '"></button>') +
      row(T("Warnen, wenn mehr belegt ist als"), v.disk ? T("Gerade {p} % belegt", { p: v.disk.pct }) : "",
        '<div class="chips">' + steps.map(n => '<button type="button" data-da-pct="' + n + '" aria-pressed="' + (n === v.pct) + '" data-noi18n>' + n + " %</button>").join("") + "</div>", true) +
      H.chanHTML("da", v, "Erst unter Verbindungen einrichten: {namen}") +
      '<div class="row col"><div class="lbl">' + esc(T("Letzte Meldung")) + '<small role="status" data-noi18n>' + esc(lastText()) + "</small></div>" +
      '<div class="btnrow"><button type="button" class="btn" data-da-test' + (busy || !v.channels.length ? " disabled" : "") + ">" + esc(T("Testnachricht senden")) + "</button></div></div>";
  }
  function paint() { const g = $("#diskAlertGroup"); if (g) g.innerHTML = setHTML(); }
  function got(x) { if (x && x.ready) { v = x; paint(); } }
  const load = () => API.get(URL_SET).then(got).catch(() => {});
  const save = b => API.put(URL_SET, b).then(x => { got(x); toast(T("Gespeichert")); }).catch(e => { toast(e.message); paint(); });
  function test() {
    busy = true; paint();
    API.post(URL_SET + "/test", {}).then(x => { busy = false; got(x); const bad = failed(x.last); toast(bad ? T("Nicht verschickt: {fehler}", { fehler: bad }) : T("Testnachricht gesendet")); })
      .catch(e => { busy = false; paint(); toast(e.message); });
  }
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (t.hasAttribute("data-da-on")) { save({ on: !v.on }); return true; }
    if (t.hasAttribute("data-da-pct")) { save({ pct: Number(t.getAttribute("data-da-pct")) }); return true; }
    if (t.hasAttribute("data-da-test")) { test(); return true; }
    return H.chanClick("da", t, v, save);
  }
  document.addEventListener("change", e => { if (e.target && e.target.id === "daTg") save({ tgChat: e.target.value }); });

  Object.assign(H, { diskAlertHTML: setHTML, diskAlertLoad: load, diskAlertClick: click });
})();
