// herdr App, Teil prwaechter.js. PR-Wächter (server/prwatch.ts): Einstellungen unter Funktionen (an/aus, Kanäle,
// ausgelassene Repos), „Jetzt prüfen“ und hängende Pull Requests samt roten Hauptbranches als Sheet, das auch die Push-Nachricht öffnet (#prwatch).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, esc, T, PL, toast } = H;
  const URL_SET = "/api/settings/pr-watch";
  let v = null, timer = 0;
  const CH = [["push", "Push"], ["telegram", "Telegram"], ["email", "E-Mail"]];
  const row = (label, sub, inner, col) => '<div class="row' + (col ? " col" : "") + '"><div class="lbl">' + esc(label) + (sub ? "<small>" + esc(sub) + "</small>" : "") + "</div>" + inner + "</div>";
  const field = (id, label, val, ph, attr) => '<div class="row"><div class="field" style="flex:1;margin:0"><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(val) + '" placeholder="' + esc(ph) + '"></div><button type="button" class="btn" ' + attr + ">" + esc(T("Speichern")) + "</button></div>";

  function lastText() {
    const l = v.last;
    if (v.running) return T("Prüft gerade …");
    if (!l) return T("Noch nicht geprüft");
    if (l.error) return T("Fehlgeschlagen: {fehler}", { fehler: T(l.error) });
    const bad = l.sent.filter(s => s.error).map(s => CH.find(c => c[0] === s.channel)[1] + ": " + T(s.error));
    const red = l.hanging.filter(h => h.main).length, stuck = l.hanging.length - red;
    const when = I18N.date(new Date(l.at), { day: "numeric", month: "long" }) + ", " + new Date(l.at).toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
    return when + ": " + PL(l.checked, "{n} offener PR", "{n} offene PRs") + ", " + (stuck ? PL(stuck, "{n} hängt", "{n} hängen") : T("keiner hängt")) + (red ? ", " + PL(red, "{n} Workflow auf dem Hauptbranch rot", "{n} Workflows auf dem Hauptbranch rot") : "") + (l.mainError ? ". " + T("Hauptbranches nicht vollständig geprüft: {fehler}", { fehler: T(l.mainError) }) : "") + (bad.length ? ". " + T("Nicht verschickt: {fehler}", { fehler: bad.join("; ") }) : "");
  }
  function setHTML() {
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const need = CH.filter(c => c[0] !== "push" && !v.ready[c[0]]).map(c => c[1]);
    let h = row(T("PR-Wächter"), v.gh ? T("Prüft alle 10 Minuten alle deine offenen Pull Requests auf GitHub. Du bekommst eine Nachricht, wenn einer nicht von selbst weiterkommt, zum Beispiel weil Tests rot sind, es einen Konflikt gibt oder das automatische Mergen nicht eingeschaltet ist.") : T("Braucht die GitHub-Verbindung"),
      '<button type="button" class="switch" role="switch" data-prw-on aria-checked="' + v.on + '" aria-label="' + esc(T("PR-Wächter")) + '"' + (!v.gh && !v.on ? " disabled" : "") + "></button>");
    h += row(T("Hauptbranch prüfen"), T("Prüft auch die CI auf dem Hauptbranch deiner Repos (main oder master), Läufe der letzten 7 Tage. Gelöschte und abgeschaltete Workflows zählen nicht."),
      '<button type="button" class="switch" role="switch" data-prw-main aria-checked="' + v.main + '" aria-label="' + esc(T("Hauptbranch prüfen")) + '"></button>');
    h += row(T("Selbst reparieren"), T("Startet rote Tests einmal neu, bringt veraltete Branches auf den neuen Stand und setzt hängendes Auto-Merge neu. Der PR kann dadurch gemergt werden. Du bekommst erst eine Nachricht, wenn das nicht hilft."),
      '<button type="button" class="switch" role="switch" data-prw-repair aria-checked="' + v.repair + '" aria-label="' + esc(T("Selbst reparieren")) + '"></button>');
    h += row(T("Agent starten"), T("Startet bei Konflikten und bei Tests, die auch nach dem Neustart rot sind, einen Agent, der das behebt und auf den Branch pusht. Für den Hauptbranch legt er einen eigenen PR an. Höchstens einen je Commit und drei je PR oder Workflow, auch in der Ruhezeit. Verbraucht dein Kontingent."),
      '<button type="button" class="switch" role="switch" data-prw-agent aria-checked="' + v.agent + '" aria-label="' + esc(T("Agent starten")) + '"></button>');
    h += row(T("Schicken per"), H.chHint(need, v.tg, "Erst unter Benachrichtigungen einrichten: {namen}"),
      '<div class="chips">' + CH.map(([k, l]) => { const on = v.channels.includes(k); return '<button type="button" data-prw-ch="' + k + '" aria-pressed="' + on + '"' + (!on && k !== "push" && !v.ready[k] ? " disabled" : "") + ">" + esc(l) + "</button>"; }).join("") + "</div>", true);
    if (v.channels.includes("telegram")) h += H.tgRow("prwTg", v.tg, v.tgChat);
    if (v.channels.includes("email")) h += field("prwMail", T("E-Mail-Empfänger"), v.email, v.sender || "ich@example.com", 'data-prw-mail');
    h += field("prwSkip", T("Repos auslassen"), v.skip.join(", "), T("besitzer/name, mehrere mit Komma"), "data-prw-skip");
    return h + '<div class="row col"><div class="lbl">' + esc(T("Letzte Prüfung")) + '<small id="prwLast" role="status" data-noi18n>' + esc(lastText()) + "</small></div>" +
      '<div class="btnrow"><button type="button" class="btn" data-prw-run' + (v.running || !v.gh ? " disabled" : "") + ">" + esc(T("Jetzt prüfen")) + "</button>" +
      (v.last && v.last.hanging.length ? '<button type="button" class="btn" data-prw-show>' + esc(T("Ansehen")) + "</button>" : "") + "</div></div>";
  }
  // Wer gerade in einem Feld tippt, verliert es nicht: dann nur die Zeile mit dem Stand auffrischen
  function paint(force) {
    const g = $("#prwGroup"); if (!g) return;
    const f = document.activeElement;
    if (!force && v && f && (f.id === "prwSkip" || f.id === "prwMail")) { const l = $("#prwLast"); if (l) l.textContent = lastText(); return; }
    g.innerHTML = setHTML();
  }
  // Solange geprüft wird, den Stand nachfragen
  function got(x, force) {
    v = x; paint(force);
    clearTimeout(timer);
    if (v.running) timer = setTimeout(load, 1500);
  }
  const load = () => API.get(URL_SET).then(x => { if (x && x.ready) got(x); }).catch(() => {});
  const save = b => API.put(URL_SET, b).then(x => { got(x, true); toast(T("Gespeichert")); }).catch(e => { toast(e.message); paint(true); });

  async function show() {
    await load();
    const l = v && v.last ? v.last.hanging : [], title = T(l.some(p => p.main) ? "Hängt auf GitHub" : "Hängende Pull Requests"), name = p => p.repo + (p.main ? " (" + p.main + ")" : " #" + p.number);
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="' + esc(title) + '"><div class="grab"></div><h3>' + esc(title) + "</h3>" +
      (l.length ? '<div class="group prwlist">' + l.map(p => '<div class="row"><div class="lbl" data-noi18n>' + (/^https:\/\/github\.com\//.test(p.url) ? '<a href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(name(p)) + "</a>" : esc(name(p))) + "<small>" + esc(p.title) + "</small><small>" + esc(p.text) + "</small></div></div>").join("") + "</div>" : "<p>" + esc(T("Gerade hängt nichts")) + "</p>") +
      '<div class="stack"><button type="button" class="btn" data-close-btn>' + esc(T("Schließen")) + "</button></div></div></div>";
  }
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (t.hasAttribute("data-prw-on")) { save({ on: !v.on }); return true; }
    if (t.hasAttribute("data-prw-repair")) { save({ repair: !v.repair }); return true; }
    if (t.hasAttribute("data-prw-main")) { save({ main: !v.main }); return true; }
    if (t.hasAttribute("data-prw-agent")) { save({ agent: !v.agent }); return true; }
    if (t.dataset.prwCh) { const k = t.dataset.prwCh; save({ channels: v.channels.includes(k) ? v.channels.filter(x => x !== k) : [...v.channels, k] }); return true; }
    if (t.hasAttribute("data-prw-mail")) { save({ email: $("#prwMail").value.trim() }); return true; }
    if (t.hasAttribute("data-prw-skip")) { save({ skip: $("#prwSkip").value }); return true; }
    if (t.hasAttribute("data-prw-run")) { API.post(URL_SET + "/run", {}).then(x => got(x)).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-prw-show")) { show(); return true; }
    return false;
  }
  document.addEventListener("change", e => { if (e.target && e.target.id === "prwTg") save({ tgChat: e.target.value }); });
  // Direkt-Link aus der Push-Nachricht, beim Start und in der offenen App
  function hash() {
    if (location.hash !== "#prwatch") return;
    history.replaceState(history.state, "", location.pathname);
    const w = setInterval(() => { if (H.loaded) { clearInterval(w); show(); } }, 100);
    setTimeout(() => clearInterval(w), 10000);
  }
  hash();
  window.addEventListener("hashchange", hash);

  Object.assign(H, { prwSetHTML: setHTML, prwLoad: load, prwShow: show, prwClick: click });
})();
