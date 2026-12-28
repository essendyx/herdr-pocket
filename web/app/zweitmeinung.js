// herdr App, Teil zweitmeinung.js. Zweitmeinung: ein anderer Agent prüft headless und nur lesend die Änderungen
// (server/zweitmeinung.ts). Knopf im Tab Änderungen und im Agent-Menü, Wahl von Prüfer und Umfang, Fortschritt mit Abbrechen.
// Das Ergebnis landet als Zeilenkommentare im Review (git.js), gekennzeichnet mit dem Prüfer; einzeln verwerfbar, dann
// wie gewohnt "Review senden". Solange ein Agent offen ist, fragt die App den Stand ab; daran sieht der Server, dass
// keine Push-Nachricht nötig ist.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, PL, state, store, T, toast } = H;
  const renderMain = (...a) => H.renderMain(...a);
  const closeSheet = (...a) => H.closeSheet(...a);
  const NAME = { claude: "Claude", codex: "Codex", agy: "Antigravity", opencode: "OpenCode" };
  const SEV = { high: "hoch", medium: "mittel", low: "niedrig" };
  const name = k => NAME[k] || k || "";
  const st = {};          // pane -> { avail, preferred, job, at }
  const loading = {};
  let sheet = null;       // offenes Sheet: { agent, reviewer, scope, busy }
  // Schon übernommene Ergebnisse (je Gerät), damit ein Ergebnis nicht zweimal im Review landet
  const done = (() => { const v = store.get("zmDone", []); return Array.isArray(v) ? v : []; })();
  const markDone = id => { done.push(id); while (done.length > 100) done.shift(); store.set("zmDone", done); };

  const enc = id => H.enc(id);
  const url = id => "/api/agents/" + enc(id) + "/zweitmeinung";
  const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };

  // Kennzeichen eines Kommentars aus der Zweitmeinung, für Review-Liste und Nachricht an den Agent
  function tag(c) {
    if (!c || !c.by) return "";
    return T("von {agent}", { agent: name(c.by) }) + (c.sev && SEV[c.sev] ? ", " + T(SEV[c.sev]) : "");
  }
  async function load(id) {
    try { st[id] = Object.assign(await API.get(url(id)), { at: Date.now() }); }
    // Der letzte bekannte Stand bleibt, die Karte zeigt den Fehler dazu
    catch (e) { st[id] = Object.assign({ avail: [], job: null }, st[id], { at: Date.now(), error: e.message || "Fehler" }); }
    take(id);
    return st[id];
  }
  // Fertiges Ergebnis ins Review übernehmen: je Hinweis ein Zeilenkommentar, die Gesamteinschätzung als Kommentar ohne Zeile.
  // Ältere, noch nicht gesendete Kommentare desselben Prüfers ersetzt das neue Ergebnis.
  function take(id) {
    const s = st[id], j = s && s.job, a = byId(id);
    if (!j || j.state !== "done" || !a || done.includes(j.id)) return;
    if (j.home !== H.paneHome(a)) { markDone(j.id); return; }
    const mk = (x, i) => ({ id: "z" + j.id + i, f: x.f, k: x.k || "+", n: x.n, line: x.line || "", text: x.text, home: j.home, at: Date.now(), by: j.reviewer, sev: x.sev || "", zm: j.id });
    const list = [];
    if (j.summary) list.push(mk({ f: "", n: null, text: j.summary }, "s"));
    (j.items || []).forEach((x, i) => list.push(mk({ f: x.file || "", k: x.k, n: x.line || null, line: x.text, text: x.comment, sev: x.severity }, i)));
    const keep = H.reviewOf(id).filter(c => c.by !== j.reviewer);
    H.saveReviews(id, keep.concat(list).slice(0, 200));
    markDone(j.id);
    const n = (j.items || []).length;
    toast(n ? T(n === 1 ? "Zweitmeinung: {n} Hinweis von {agent}" : "Zweitmeinung: {n} Hinweise von {agent}", { n, agent: name(j.reviewer) }) : T("Zweitmeinung von {agent}: keine Probleme gefunden", { agent: name(j.reviewer) }));
    if (state.agent === id && state.view === "changes") renderMain();
  }

  // Karte im Tab Änderungen
  function cardHTML(a) {
    const s = st[a.id];
    if (!s) { if (!loading[a.id]) { loading[a.id] = true; load(a.id).finally(() => { loading[a.id] = false; paint(a.id); }); } return '<div class="zmcard"></div>'; }
    const g = (H.gits || {})[a.id];
    if (g && g.repo === false) return '<div class="zmcard"></div>';
    const err = s.error ? '<div class="hint" role="alert" data-noi18n>' + esc(T("Zweitmeinung nicht geladen: {fehler}", { fehler: I18N.tr(s.error) })) + '</div><div class="btnrow"><button type="button" class="btn" data-zm-reload>Neu laden</button></div>' : "";
    if (!s.avail || !s.avail.length) return '<div class="zmcard">' + err + '</div>';
    const j = s.job;
    let body = err;
    if (j && j.state === "running") {
      body += '<div class="zmrow"><span class="spin" aria-hidden="true"></span><span>' + esc(j.phase === "diff" ? T("Sammle Änderungen …") : T("{agent} prüft die Änderungen …", { agent: name(j.reviewer) })) +
        ' <small>' + esc(mmss(j.elapsed)) + (j.files ? " · " + esc(PL(j.files, "{n} Datei", "{n} Dateien")) : "") + '</small></span></div>' +
        '<div class="btnrow"><button type="button" class="btn ghost danger" data-zm-cancel>Abbrechen</button></div>';
    } else {
      if (j && j.state === "error") body += '<div class="hint" data-noi18n>' + esc(T("Zweitmeinung von {agent} ging nicht: {fehler}", { agent: name(j.reviewer), fehler: T(j.error || "") })) + '</div>';
      else if (j && j.state === "done") body += '<div class="hint" data-noi18n>' + esc(T("Letzte Zweitmeinung von {agent}: {n}", { agent: name(j.reviewer), n: PL((j.items || []).length, "{n} Hinweis", "{n} Hinweise") })) + (j.truncated ? " " + esc(T("(Diff gekürzt)")) : "") + '</div>';
      body += '<div class="btnrow"><button type="button" class="btn" data-zm-open>Zweitmeinung</button></div>';
    }
    return '<div class="zmcard">' + body + '</div>';
  }
  function paint(id) {
    if (state.agent !== id || state.view !== "changes") return;
    const el = $(".changes .zmcard"), a = byId(id);
    if (el && a) el.outerHTML = cardHTML(a);
  }
  // Liste der Kommentare aus der Zweitmeinung im Review-Balken: auch die, die zu keiner sichtbaren Diff-Zeile passen
  function listHTML(a, list) {
    const z = list.filter(c => c.by);
    if (!z.length) return "";
    return '<div class="zmlist">' + z.map(c => '<div class="zmitem' + (c.sev ? " sev-" + esc(c.sev) : "") + '"><div class="zmh"><code data-noi18n>' + esc(c.f ? c.f + (c.n ? ":" + c.n : "") : T("Gesamteinschätzung")) + '</code><small>' + esc(tag(c)) + '</small>' +
      '<button type="button" class="rvdel" data-rvdel="' + esc(c.id) + '" title="Kommentar löschen" aria-label="Kommentar löschen">×</button></div><div class="zmt" data-noi18n>' + esc(c.text) + '</div></div>').join("") + '</div>';
  }

  // Sheet: Prüfer und Umfang wählen
  function sheetHTML() {
    const s = st[sheet.agent] || {}, avail = s.avail || [];
    const chip = (k, v, l, cur) => '<button type="button" data-zm-' + k + '="' + esc(v) + '" aria-pressed="' + (v === cur) + '">' + esc(l) + '</button>';
    return '<div class="sheet-wrap" data-close><div class="sheet gutter zmsheet" role="dialog" aria-label="Zweitmeinung"><div class="grab"></div><h2>Zweitmeinung</h2>' +
      '<div class="hint">Ein anderer Agent prüft die Änderungen, nur lesend und ohne Rückfragen. Seine Hinweise landen als Kommentare im Review, dort kannst du einzelne verwerfen und dann senden.</div>' +
      '<div class="field"><label>Wer prüft</label><div class="chips">' + avail.map(k => chip("rev", k, name(k), sheet.reviewer)).join("") + '</div></div>' +
      '<div class="field"><label>Umfang</label><div class="chips">' + chip("scope", "uncommitted", T("Nicht committete Änderungen"), sheet.scope) + chip("scope", "branch", T("Alles seit dem Abzweig (Basis des PR, sonst main)"), sheet.scope) + '</div></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-zm-start style="flex:1"' + (sheet.busy ? " disabled" : "") + '>' + esc(sheet.busy ? T("Starte …") : T("Prüfen lassen")) + '</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
  }
  const paintSheet = () => { const h = $("#sheetHost"); if (sheet && h) h.innerHTML = sheetHTML(); };
  async function open(id) {
    const a = byId(id); if (!a) return;
    const s = st[id] && Date.now() - st[id].at < 10_000 ? st[id] : await load(id);
    if (!s.avail || !s.avail.length) { toast(s.error || "Kein Agent zum Prüfen eingerichtet"); return; }
    if (s.job && s.job.state === "running") { toast("Die Zweitmeinung läuft schon"); return; }
    const g = (H.gits || {})[id];
    const dirty = !g || !g.repo || (g.status && g.status.files && g.status.files.length);
    sheet = { agent: id, reviewer: s.avail.includes(s.preferred) ? s.preferred : s.avail[0], scope: dirty ? "uncommitted" : "branch", busy: false };
    paintSheet();
  }
  async function start() {
    if (!sheet || sheet.busy) return;
    const id = sheet.agent;
    sheet.busy = true; paintSheet();
    try {
      const r = await API.post(url(id), { reviewer: sheet.reviewer, scope: sheet.scope });
      st[id] = Object.assign(st[id] || {}, { job: r.job, at: Date.now() });
      sheet = null; closeSheet();
      if (state.agent === id) { state.view = "changes"; renderMain(); }
    } catch (e) { toast(e.message || "Zweitmeinung ging nicht"); if (sheet) { sheet.busy = false; paintSheet(); } }
  }
  async function cancel() {
    const id = state.agent; if (!id) return;
    try { await API.del(url(id)); } catch (e) { toast(e.message || "Abbrechen ging nicht"); }
    await load(id); paint(id);
  }
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (t.hasAttribute("data-zm-open")) { if (state.agent) open(state.agent); return true; }
    if (t.hasAttribute("data-zm-cancel")) { cancel(); return true; }
    if (t.hasAttribute("data-zm-reload")) { const id = state.agent; if (id) { t.disabled = true; load(id).then(() => paint(id)); } return true; }
    if (!sheet) return false;
    if (t.dataset.zmRev) { sheet.reviewer = t.dataset.zmRev; paintSheet(); return true; }
    if (t.dataset.zmScope) { sheet.scope = t.dataset.zmScope; paintSheet(); return true; }
    if (t.hasAttribute("data-zm-start")) { start(); return true; }
    return false;
  }
  // Stand abfragen, solange ein Agent offen ist: während eines Laufs alle 2 s, sonst alle 30 s
  setInterval(() => {
    const id = state.agent;
    if (!id || state.tab !== "agents" || document.hidden || !byId(id)) return;
    const s = st[id], run = s && s.job && s.job.state === "running";
    if (s && !run && Date.now() - s.at < 30_000) { if (sheet && !$("#sheetHost .zmsheet")) sheet = null; return; }
    load(id).then(() => paint(id));
  }, 2000);
  // Ein Lauf ohne neue Antwort: die Uhr läuft trotzdem weiter
  setInterval(() => {
    const id = state.agent, s = id && st[id];
    if (s && s.job && s.job.state === "running") { s.job.elapsed += 1000; paint(id); }
  }, 1000);

  Object.assign(H, { zmHTML: cardHTML, zmOpen: open, zmClick: click, zmTag: tag, zmListHTML: listHTML });
})();
