// herdr App, Teil prwaechter.js. PR-Wächter (server/prwatch.ts): eigene Seite mit Status, aktuellen Fällen und Verlauf (Tab prwatch,
// auch Ziel der Push-Nachricht, #prwatch) und die Einstellungen unter Funktionen (an/aus, Kanäle, ausgelassene Repos).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, state, T, PL, toast } = H;
  const URL_SET = "/api/settings/pr-watch";
  let v = null, timer = 0;
  const CH = [["push", "Push"], ["telegram", "Telegram"], ["email", "E-Mail"]];
  const row = (label, sub, inner, col) => '<div class="row' + (col ? " col" : "") + '"><div class="lbl">' + esc(label) + (sub ? "<small>" + esc(sub) + "</small>" : "") + "</div>" + inner + "</div>";
  const field = (id, label, val, ph, attr) => '<div class="row"><div class="field" style="flex:1;margin:0"><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(val) + '" placeholder="' + esc(ph) + '"></div><button type="button" class="btn" ' + attr + ">" + esc(T("Speichern")) + "</button></div>";

  const clock = d => d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
  const when = ts => { const d = new Date(ts); return d.toDateString() === new Date().toDateString() ? clock(d) : I18N.date(d, { day: "numeric", month: "short" }) + ", " + clock(d); };
  // Eine Zeile für die Einstellungen, ausführlich steht der Stand auf der Seite
  function shortText() {
    const l = v.last;
    if (v.running) return T("Prüft gerade …");
    if (!l) return T("Noch nicht geprüft");
    if (l.error) return T("Letzte Prüfung gescheitert");
    return T("Letzte Prüfung {wann}", { wann: when(l.at) }) + ", " + (l.hanging.length ? PL(l.hanging.length, "{n} Fall offen", "{n} Fälle offen") : T("nichts hängt"));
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
    return h + '<div class="row"><div class="lbl">' + esc(T("Status und Verlauf")) + '<small id="prwLast" role="status" data-noi18n>' + esc(shortText()) + '</small></div><button type="button" class="btn" data-tab="prwatch">' + esc(T("Ansehen")) + "</button></div>";
  }
  // Wer gerade in einem Feld tippt, verliert es nicht: dann nur die Zeile mit dem Stand auffrischen
  function paint(force) {
    const g = $("#prwGroup"); if (!g) return;
    const f = document.activeElement;
    if (!force && v && f && (f.id === "prwSkip" || f.id === "prwMail")) { const l = $("#prwLast"); if (l) l.textContent = shortText(); return; }
    g.innerHTML = setHTML();
  }
  // Solange geprüft wird, den Stand nachfragen
  function got(x, force) {
    v = x; paint(force); badge(); rerender();
    clearTimeout(timer);
    if (v.running) timer = setTimeout(load, 1500);
  }
  const load = () => API.get(URL_SET).then(x => { if (x && x.ready) got(x); }).catch(() => {});
  const save = b => API.put(URL_SET, b).then(x => { got(x, true); toast(T("Gespeichert")); }).catch(e => { toast(e.message); paint(true); });

  // ---------- Seite ----------
  // Knopf nur, wo der Wächter etwas tun kann; Zähler: aktuelle Fälle
  function badge() {
    document.querySelectorAll('.iconbtn[data-tab="prwatch"]').forEach(b => { b.hidden = !v.gh && !v.on; });
    const n = v.last ? v.last.hanging.length : 0;
    document.querySelectorAll("[data-prw-badge]").forEach(b => { b.textContent = n > 99 ? "99+" : String(n); b.hidden = !n; });
  }
  const rerender = () => { if (state.tab === "prwatch") H.renderMain(); };
  const where = p => p.repo + (p.main ? " (" + p.main + ")" : " #" + p.number);
  const link = p => (/^https:\/\/github\.com\//.test(p.url || "") ? '<a href="' + esc(p.url) + '" target="_blank" rel="noopener">' + esc(where(p)) + "</a>" : esc(where(p)));
  const small = (t, cls) => (t ? "<small" + (cls ? ' class="' + cls + '"' : "") + ">" + esc(t) + "</small>" : "");
  const sect = (title, inner) => '<section class="prwsec"><h3>' + esc(title) + "</h3>" + inner + "</section>";
  const empty = (b, p) => '<div class="jempty"><b>' + esc(b) + "</b><p>" + esc(p) + "</p></div>";

  function statusHTML() {
    const l = v.last, hang = l ? l.hanging : [], red = hang.filter(h => h.main).length;
    const now = v.running ? T("Prüft gerade …") : !v.on ? (v.gh ? T("Prüft nur, wenn du auf „Jetzt prüfen“ tippst") : T("Braucht die GitHub-Verbindung")) : !v.gh ? T("Keine GitHub-Verbindung eingerichtet") : v.next ? T("Nächste Prüfung gegen {zeit}", { zeit: clock(new Date(v.next)) }) : T("Prüft gleich");
    const tile = (n, label, bad) => '<div class="prwnum' + (bad ? " bad" : "") + '"><b>' + esc(String(n)) + "</b><span>" + esc(label) + "</span></div>";
    return '<div class="group prwstat"><div class="row"><span class="dot' + (v.running ? " working" : v.on ? " done" : "") + '"></span><div class="lbl">' + esc(v.on ? T("Eingeschaltet") : T("Ausgeschaltet")) + small(now) +
        small(v.on && v.quiet ? T("Ruhezeit: Repariert wird weiter, Meldungen kommen erst danach") : "") + '</div><button type="button" class="btn" data-prw-set>' + esc(T("Einstellungen")) + "</button></div>" +
      '<div class="row"><div class="lbl">' + esc(T("Letzte Prüfung")) + small(l && l.at ? when(l.at) : l ? "" : T("Noch nicht geprüft")) +
        small(l && l.error ? T("Fehlgeschlagen: {fehler}", { fehler: T(l.error) }) : "", "derr") +
        small(l && l.mainError ? T("Hauptbranches nicht vollständig geprüft: {fehler}", { fehler: T(l.mainError) }) : "", "derr") + "</div></div>" +
      '<div class="prwnums">' + tile(l && l.at ? l.checked : "?", T("Offene PRs")) + tile(l && l.at ? hang.length - red : "?", T("PRs hängen"), hang.length > red) +
        tile(!v.main ? T("aus") : l && l.at ? red : "?", T("Hauptbranch rot"), red > 0) + "</div></div>";
  }
  const casesHTML = () => {
    const l = v.last ? v.last.hanging : [];
    return l.length ? '<div class="group prwlist">' + l.map(p => '<div class="row"><div class="lbl">' + link(p) + small(p.title) + small(p.text) + "</div></div>").join("") + "</div>"
      : empty(T("Gerade hängt nichts"), T("Hier steht, was nicht von selbst weiterkommt, und was der Wächter schon versucht hat."));
  };
  const BAD = /^(repair-failed|agent-failed|agent-none|agent-limit|send-failed|error|main-error)$/, GOOD = /^(green|solved|closed)$/;
  const logHTML = () => (v.log && v.log.length ? '<div class="group prwlist prwlog">' + v.log.map((e, i) => '<div class="row ' + (BAD.test(e.kind) ? "bad" : GOOD.test(e.kind) ? "good" : "") + '"><time datetime="' + new Date(e.at).toISOString() + '">' + esc(when(e.at)) + '</time><div class="lbl"><b>' + esc(e.text) + (e.n > 1 ? " · " + esc(T("{n}-mal", { n: e.n })) : "") + "</b>" +
      (e.repo ? "<small>" + link(e) + (e.title ? " · " + esc(e.title) : "") + "</small>" : "") + small(e.error ? T(e.error) : "") +
      (e.kind === "agent" && (e.dir || e.pane) ? '<button type="button" class="btn" data-prw-agentof="' + i + '">' + esc(T("Zum Chat")) + "</button>" : "") + "</div></div>").join("") + "</div>"
    : empty(T("Noch keine Ereignisse"), T("Hier steht künftig, was der Wächter gefunden, neu gestartet, gemeldet oder an einen Agent gegeben hat.")));

  function pageHTML() {
    const head = '<div class="topbar gutter"><button type="button" class="iconbtn mobile-only" data-prw-back title="' + esc(T("Zurück")) + '" aria-label="' + esc(T("Zurück")) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg></button>' +
      '<div class="brand"><b style="font-size:20px">' + esc(T("PR-Wächter")) + '</b></div><button type="button" class="btn primary" data-prw-run' + (!v || v.running || !v.gh ? " disabled" : "") + ">" + esc(T("Jetzt prüfen")) + "</button></div>";
    if (!v) return head + '<div class="scroll gutter"><div class="empty">' + esc(T("Lade …")) + "</div></div>";
    return head + '<div class="scroll gutter"><div class="prwpage">' + statusHTML() + sect(T("Aktuelle Fälle"), casesHTML()) + sect(T("Verlauf"), logHTML()) +
      (v.log && v.log.length ? '<p class="hint">' + esc(T("Die letzten 100 Ereignisse, neueste zuerst.")) + "</p>" : "") + "</div></div>";
  }
  let drawn = "";
  function render(m) {
    const h = pageHTML(), old = m.querySelector(".prwpage"), sc = m.querySelector(".scroll"), top = old && sc ? sc.scrollTop : 0;
    if (old && h === drawn) return;
    drawn = h; m.innerHTML = '<div class="prwwrap" data-noi18n>' + h + "</div>";
    const n = m.querySelector(".scroll"); if (n && top) n.scrollTop = top;
  }
  // Chat zum gestarteten Agent. Fensternummern werden wieder vergeben, darum zählt sein Ordner; ist er beendet, die Sitzung
  async function openAgentOf(e) {
    const mine = x => !e.dir || (x.home || x.cwd) === e.dir, a = byId(e.pane);
    const live = a && mine(a) ? a : e.dir && H.S.agents.find(mine);
    if (live) { H.openAgent(live.id); return; }
    let x = null;
    try { x = e.dir && ((await API.get("/api/history")).items || []).find(y => mine(y) && y.sessionId); } catch (_) {}
    if (x) H.openSession({ sessionId: x.sessionId, kind: x.kind, project: x.project, cwd: x.cwd }); else toast("Der Chat ist nicht mehr da");
  }
  const show = () => H.setTab("prwatch");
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
    if (t.hasAttribute("data-prw-back")) { H.setTab(state.list); return true; }
    if (t.hasAttribute("data-prw-set")) { H.setTab("settings"); H.openSec("features"); const g = $("#prwGroup"); if (g && g.scrollIntoView) g.scrollIntoView({ block: "start" }); return true; }
    if (t.dataset.prwAgentof) { const e = v.log[t.dataset.prwAgentof]; if (e) openAgentOf(e); return true; }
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

  Object.assign(H, { prwSetHTML: setHTML, prwLoad: load, prwShow: show, prwRender: render, prwClick: click });
  load();
})();
