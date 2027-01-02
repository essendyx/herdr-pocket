// herdr App, Teil start.js. Start: Live-Daten vom Server, HerdrUI für jobs.js, files.js und talk.js, Gesten, erstes Zeichnen.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, ago, aiProv, API, app, appVoice, areaPick, autoSpeak, banner, briefSetHTML, byId, catOf, closeSheet, commentOn,
    confirmSheet, copyText, engModelName, esc, feat, feeds, focusSel, gits, goBack, hasJobs, integ, isDesk, KIND_CHIP,
    loadActivity, loadBrief, loadChanges, loadFeed, loadGit, loadModels, loadPr, loadShare, loadUpd, markTabs, mdText,
    modelDefaultsHTML, normPick, noteDialogs, openAgent, openBrowser, openModal, openSheet, optPick, optSelect,
    pickFields, pickOf, pollScreen, prAlive, pruneReviews, renderAll, renderBrowser, renderConn, renderList,
    renderMain, renderSide, saveFeat, saveTtsSet, setHash, setTab, setUpd, shellById, showName, splitPick, state,
    store, syncAppIcon, T, tipOpen, toast, trustSetHTML, usd, wtSync, wtWithSync } = H;
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ onState, refreshState });
  // Live-Daten
  function refreshState() { API.get("/api/state").then(onState).catch(() => {}); }
  // Zähler am App-Symbol: so viele Agents warten auf dich (nur wo der Browser das kann)
  function appBadge() {
    const n = H.S.agents.filter(a => a.status === "blocked" || ((a.held || a.leadPlan) && a.status !== "working")).length;
    try {
      if (n && navigator.setAppBadge) navigator.setAppBadge(n).catch(() => {});
      else if (!n && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
    } catch (_) {}
  }
  function onState(next) {
    const prev = H.S;
    H.S = next; H.loaded = true;
    // Ohne Verbindung zu herdr fehlen alle Agents, das heißt nichts
    if (next.ok) H.followDrafts();
    pruneReviews(next);
    if (!H.up) appBadge();
    if (prev.agents.length) autoSpeak(prev);
    // Claude Code nimmt hinter einem Alias jetzt eine andere Version (Update): Modellliste mit den echten Namen neu laden
    if (H.MC && prev.claudeNames !== undefined && next.claudeNames !== prev.claudeNames) H.loadModels(true);
    noteDialogs();
    // Ein Agent ist weg: Ansicht schließen
    if (state.agent && byId(state.agent) && !prev.agents.some(a => a.id === state.agent)) H.losgelassen(state.agent);
    // Modell oder Effort wird gerade umgestellt (auch aus der Warteschlange): der Agent fehlt gleich kurz, sein Chat bleibt offen
    if (state.agent && ((byId(state.agent) || {}).queue || []).some(q => q.applying)) H.halte(state.agent);
    if (!H.up) H.splitGone();
    // Fehlt nur die Verbindung zu herdr, bleibt die geteilte Ansicht stehen
    const wait = !next.ok && (H.up || H.splitOn());
    if (state.agent && !wait && !byId(state.agent) && prev.agents.some(a => a.id === state.agent) && !H.haelt(state.agent)) { state.agent = null; if (!isDesk() && !H.projOpen()) app.dataset.mview = "list"; }
    // Tipp im offenen Agent neu aufgetaucht oder verschwunden: Karte nachladen
    if (state.agent) { const o = prev.agents.find(a => a.id === state.agent), n = byId(state.agent); if (n && (o ? o.tip && o.tip.line : null) !== (n.tip ? n.tip.line : null)) loadFeed(state.agent); }
    H.asstSecs(prev, next); H.bugsSync();
    if (state.tab === "bugs" && !H.bugsOn()) { setTab(state.list); return; }
    if ((state.tab === "browser" && !H.S.browser) || (state.tab === "assistant" && !H.S.assistant)) { setTab(state.list); return; }
    if (state.tab === "jobs" && !hasJobs()) { setTab("backlog"); return; }
    renderConn(); renderList(); renderBrowser();
    const a = byId(state.agent);
    // Karte des Vorhabens im Chat nachführen (vorhaben.js); erscheint oder verschwindet sie, wird der Chat neu gezeichnet
    if (H.vorhabenSync && H.vorhabenSync() && (state.tab === "agents" || state.tab === "projects")) renderMain();
    const pa = prev.agents.find(x => x.id === state.agent);
    const keyOf = x => x ? JSON.stringify([x.status, x.ctx, x.mode, x.model, x.effort, x.plan, x.subs, x.bg, x.queue, x.qmerge, x.qlock, x.title, x.dialog && x.dialog.hash, x.dialog && x.dialog.checked, x.dialog && x.dialog.options]) : "";
    // Die Projektseite führt renderList mit (projekte.js, projSync)
    if ((state.tab === "agents" || state.tab === "projects") && !(H.projOpen() && $("#p-main .projpage"))) {
      if (!a || keyOf(a) !== keyOf(pa) || (state.shell && !shellById(state.shell))) renderMain();
    }
    if (H.up) H.splitFollow(); else { const was = H.splitOn(); if (H.splitSync() !== was) renderMain(); }
    H.agSync();
    if (a && pa && a.status !== pa.status) loadFeed(a.id);
    if (H.qmState) H.qmState();
    prAlive();
  }
  function onMessage(m) {
    // Eine Seite der geteilten Ansicht braucht nur ihren Chat, den Rest zeigt und meldet die App außen
    if (H.up && m.type !== "state" && m.type !== "feed") return;
    if (m.type === "state") { onState(m.data); if (window.HerdrTalk) window.HerdrTalk.onState(m.data); }
    else if (m.type === "update") setUpd(m.data);
    else if (m.type === "prompts") H.promptsChanged();
    else if (m.type === "jobs") { if (window.HerdrJobs) window.HerdrJobs.load(); }
    else if (m.type === "backlog") { if (window.HerdrBacklog) window.HerdrBacklog.load(); }
    else if (m.type === "prwatch") H.prwLoad();
    else if (m.type === "bugs") H.bugsLoad();
    else if (m.type === "webhooks") H.whLoad();
    else if (m.type === "whatsapp") H.waLoad();
    else if (m.type === "handover") H.ptLoad();
    else if (m.type === "feed") { if (m.pane === state.agent) { loadFeed(m.pane); if (state.view === "changes") loadChanges(m.pane); if (state.view === "files" && window.HerdrFiles) { HerdrFiles.onFeed(m.pane); loadGit(m.pane); } } else delete feeds[m.pane]; }
    else if (m.type === "activity") {
      H.activity.unshift(m.entry); renderSide(); if (state.tab === "activity" && state.actView !== "costs") renderMain();
      if (m.entry.s === "done" || m.entry.s === "blocked") { clearTimeout(H.briefT); H.briefT = setTimeout(loadBrief, 3000); }
      // Fertig und lesbar: kurzer Ton (pling.js, je Gerät abschaltbar)
      if (m.entry.s === "done" && window.HerdrPling) window.HerdrPling.onDone(byId(m.entry.pane), H.settings);
      if ((m.entry.s === "blocked" || m.entry.s === "done") && document.visibilityState === "visible" && ((m.entry.pane !== state.agent && !H.splitShows(m.entry.pane)) || !H.isListTab(state.tab))) {
        banner(T(m.entry.s === "blocked" ? "{projekt} wartet auf dich" : "{projekt} ist fertig", { projekt: m.entry.project }), m.entry.d, m.entry.pane);
      }
    }
  }
  // Nach einer Trennung fehlen die feed- und activity-Nachrichten dazwischen: offenen Chat und Zeitleiste neu holen
  let wsSeen = false;
  API.connect(onMessage, online => {
    H.wsOnline = online; renderConn();
    if (!online) return;
    if (H.up) { if (state.agent) loadFeed(state.agent); return; }
    loadUpd();
    API.post("/api/update/probe").catch(() => {});   // App geöffnet: gleich nach einem neuen Release sehen
    if (wsSeen) { if (state.agent) loadFeed(state.agent); loadActivity(); H.promptsChanged(); H.prwLoad(); H.waLoad(); H.ptLoad(); if (window.HerdrJobs && hasJobs()) window.HerdrJobs.load(); if (window.HerdrBacklog) window.HerdrBacklog.load(); }
    wsSeen = true;
  });
  API.get("/api/settings").then(s => { H.settings = s; H.store.set("agentRows", s.agentRows || null); if (s.agentRows) renderList(); if (s.mount && H.state.agent) H.renderMain(); showName(s.name); syncAppIcon(); const g = $("#trustGroup"); if (g) g.innerHTML = trustSetHTML();
    if (H.up) return;
    // Anzeige-Einstellungen noch nie beim Server: die dieses Geräts übertragen, ab dann gelten sie überall
    if (s.clock === undefined) H.savePrefs({});
    // Zusammenfassung über der Liste: ohne Angabe aus, darum erst laden, wenn die Einstellungen da sind
    const bg = $("#briefGroup"); if (bg) bg.innerHTML = briefSetHTML();
    const rg = $("#rowsGroup"); if (rg) rg.innerHTML = H.rowsSetHTML();
    loadBrief(); }).catch(() => {});
  if (!H.up) { loadActivity(); H.waLoad(); loadShare(); }
  // Für jobs.js und talk.js: was sie von der App brauchen
  // Name und Abo der Hintergrund-KI (Aufträge, Live-Gespräch): Claude, Codex, Antigravity, lokale KI oder eigene API
  const aiName = () => ({ claude: "Claude", codex: "Codex", agy: "Antigravity" })[aiProv()] || "die KI";
  const aiPlan = () => ({ claude: "dein Claude-Abo", codex: "dein ChatGPT-Abo", agy: "dein Google-Konto", opencode: "OpenCode", openai: "deine eigene API" })[aiProv()] || "deine KI";
  window.HerdrUI = { API, esc, modal: openModal, focusSel, voice: () => ("speechSynthesis" in window ? appVoice() : null), features: feat, toast, mdText, usd, aiName, aiPlan, aiProv, loadModels, catOf, areaPick, normPick, switchModel: H.switchModel, pickOf, pickFields, engModelName, optSelect, optPick, KIND_CHIP, rerender: () => { if (state.tab === "jobs") renderMain(); }, agent: id => byId(id), feedOf: id => feeds[id], ago, closeSheet, comment: commentOn, confirm: confirmSheet, copy: copyText, git: id => gits[id], loadGit };
  if (!H.up) setInterval(() => { if (document.visibilityState === "visible") loadBrief(); }, 5 * 60_000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { loadBrief(); API.post("/api/update/probe").catch(() => {}); if (state.tab === "settings" && H.upd && !H.upd.docker) loadPr(); } });
  if (!H.up && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
    navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.type === "open") { if (e.data.view === "dayreport") H.dayShow(); else if (e.data.view === "prwatch") H.prwShow(); else if (e.data.view === "whatsapp") H.waShow(); else if (e.data.pane) openAgent(e.data.pane); } });
  }
  // App-Kurzbefehle (lange auf das App-Symbol drücken): #waiting zeigt nur wartende Agents, #new öffnet "Neuer Agent",
  // #idea eine neue Idee im Backlog. Beim Start und, falls die App schon offen war, beim Wechsel des Hashes.
  function shortcutHash() {
    if (location.hash !== "#waiting" && location.hash !== "#new" && location.hash !== "#idea") return;
    const sc = location.hash.slice(1);
    setHash(location.pathname);
    const ws = setInterval(() => {
      if (!H.loaded) return;
      clearInterval(ws);
      if (sc === "new") { openSheet(); return; }
      if (sc === "idea") { if (window.HerdrBacklog) window.HerdrBacklog.openNew({ tab: true }); return; }
      if (state.agent && !isDesk()) goBack();
      state.filter = "blocked"; if (state.tab !== "agents") setTab("agents"); else renderList();
    }, 100);
    setTimeout(() => clearInterval(ws), 10000);
  }
  shortcutHash();
  window.addEventListener("hashchange", shortcutHash);
  // Ansicht aus der Adresse: nach dem Neuladen, aus Lesezeichen und aus der Push-Nachricht (#agent-w8-p3)
  { const h0 = location.hash, wv = setInterval(() => { if (H.loaded) { clearInterval(wv); if (location.hash === h0) H.restoreView(); } }, 100); setTimeout(() => clearInterval(wv), 10000); }
  // Aufgeklappte Erklärung beim Neuzeichnen offen lassen
  document.addEventListener("toggle", e => { const d = e.target; if (d && d.dataset && d.dataset.tipx) tipOpen[d.dataset.tipx] = d.open; }, true);
  document.addEventListener("change", e => {
    if (e.target?.dataset?.modelDefault) {
      const key = e.target.dataset.modelDefault, pick = e.target.value ? splitPick(e.target.value) : null;
      API.put("/api/settings", { modelDefaults: { [key]: pick } }).then(s => { H.settings = s; toast("Gespeichert"); H.repaintModels(); }, err => { toast(err.message); H.repaintModels(); }); return;
    }
    if (e.target?.dataset?.ocepPick) { H.ocepPick(e.target.dataset.ocepPick, e.target.checked); return; }
    if (e.target?.dataset?.ocDef) { API.put("/api/opencode-endpoints/_defaults", { [e.target.dataset.ocDef]: e.target.value }).then(d => { integ.ocep.defaults = d; toast("Gespeichert"); loadModels(true).then(H.repaintModels); }, err => { toast(err.message); H.loadInteg(); }); return; }
    if (e.target?.dataset?.effortDefault) { H.saveEffort(e.target.dataset.effortDefault, e.target.value); return; }
    if (e.target && e.target.matches && e.target.matches("[data-optmodel]")) { H.optSave(e.target.value ? splitPick(e.target.value) : null); return; }
    if (e.target.id === "tVoice") { integ.tts.voice = e.target.value; saveTtsSet().catch(err => toast(err.message)); return; }
    if (e.target.id === "np") { wtSync(); H.favSync(); }
    if (e.target.id === "wtAgent") { wtWithSync(); return; }
    if (e.target.id === "np") { $("#newProjectBox").classList.toggle("on", e.target.value === "__new__"); if (e.target.value === "__new__") $("#newProjectName").focus(); }
  });
  // Fenster (Neuer Agent, Einstellungen ...) nach unten wegwischen, wie der Strich oben andeutet
  (() => {
    let g = null;
    document.addEventListener("touchstart", e => {
      g = null;
      const sh = e.target.closest && e.target.closest(".sheet");
      if (!sh || e.touches.length !== 1 || e.target.closest("input, textarea, select, .pk-pop")) return;
      // Nur vom Strich aus oder wenn das Fenster ganz oben steht, sonst scrollt man nur darin
      if (!e.target.closest(".grab, h2") && sh.scrollTop > 0) return;
      g = { sh, y: e.touches[0].clientY, x: e.touches[0].clientX, t0: Date.now(), dy: 0, on: false, off: false };
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (!g || g.off) return;
      const dy = e.touches[0].clientY - g.y, dx = e.touches[0].clientX - g.x;
      if (!g.on) {
        if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
        if (dy > 0 && dy > Math.abs(dx) && g.sh.scrollTop <= 0) { g.on = true; g.sh.style.transition = "none"; }
        else { g.off = true; return; }
      }
      e.preventDefault();
      g.dy = Math.max(0, dy);
      g.sh.style.transform = "translateY(" + g.dy + "px)";
    }, { passive: false });
    const end = () => {
      if (!g || !g.on) { g = null; return; }
      const { sh, dy, t0 } = g; g = null;
      const fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.5;
      sh.style.transition = "transform 0.2s ease-out";
      if (dy > Math.min(140, sh.getBoundingClientRect().height * 0.3) || fast) {
        sh.style.transform = "translateY(100%)";
        setTimeout(closeSheet, 200);
      } else {
        sh.style.transform = "translateY(0)";
        setTimeout(() => { sh.style.transition = ""; sh.style.transform = ""; }, 200);
      }
    };
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });
  })();
  // Wischgeste zurück wie in anderen iOS-Apps: nach rechts ziehen, die Ansicht folgt dem Finger
  (() => {
    const NO = ".keys, .cfgrow, .agtabs, .tablewrap, .lightbox, .panelcard pre, .term, .diff pre, textarea, input, select, .sheet-wrap";
    let g = null;
    const target = () => {
      if (isDesk() || H.up || H.splitOn()) return null;
      // Einstellungen am Handy: aus einem Bereich zurück zur Übersicht, nicht aus den ganzen Einstellungen
      if (state.tab === "settings" && $(".setwrap.insec:not(.wide)")) return { el: $("#p-main"), back: () => H.openSec(null) };
      if (app.dataset.mview === "main" && (state.agent || state.shell)) return { el: $("#p-main"), back: goBack };
      if (app.dataset.mview === "main" && H.projOpen()) return { el: $("#p-main"), back: H.projClose };
      return null;
    };
    const reset = el => { el.style.transition = ""; el.style.transform = ""; el.style.boxShadow = ""; };
    document.addEventListener("touchstart", e => {
      g = null;
      if (e.touches.length !== 1 || (e.target.closest && e.target.closest(NO))) return;
      const t = target(); if (!t || !t.el) return;
      const p = e.touches[0];
      g = { ...t, x: p.clientX, y: p.clientY, t0: Date.now(), dx: 0, on: false, off: false };
    }, { passive: true });
    document.addEventListener("touchmove", e => {
      if (!g || g.off) return;
      const p = e.touches[0], dx = p.clientX - g.x, dy = p.clientY - g.y;
      if (!g.on) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (dx > 0 && dx > Math.abs(dy) * 1.5) { g.on = true; g.el.style.transition = "none"; g.el.style.boxShadow = "-8px 0 24px rgb(0 0 0 / 0.35)"; }
        else { g.off = true; return; }
      }
      e.preventDefault();
      g.dx = Math.max(0, dx);
      g.el.style.transform = "translateX(" + g.dx + "px)";
    }, { passive: false });
    const end = () => {
      if (!g || !g.on) { g = null; return; }
      const { el, back, dx, t0 } = g; g = null;
      const w = el.getBoundingClientRect().width || innerWidth;
      const fast = dx > 50 && dx / Math.max(1, Date.now() - t0) > 0.5;
      el.style.transition = "transform 0.2s ease-out";
      if (dx > w * 0.33 || fast) {
        el.style.transform = "translateX(" + w + "px)";
        setTimeout(() => { reset(el); back(); }, 200);
      } else {
        el.style.transform = "translateX(0)";
        setTimeout(() => reset(el), 200);
      }
    };
    document.addEventListener("touchend", end, { passive: true });
    document.addEventListener("touchcancel", end, { passive: true });
  })();
  if (isDesk()) app.dataset.mview = "main";
  markTabs(); renderAll(); pollScreen();
  // Für die anderen Teile: Konstanten
  Object.assign(H, { aiName, aiPlan });
})();
// iOS schiebt die Seite beim Öffnen der Tastatur nach oben und lässt sie dort stehen: immer zurück auf 0
(() => {
  const typing = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName); };
  const reset = () => { if (typing()) return; if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; } };
  window.addEventListener("scroll", reset, { passive: true });
  document.addEventListener("focusout", () => setTimeout(reset, 50));
  if (window.visualViewport) window.visualViewport.addEventListener("resize", () => setTimeout(reset, 50));
})();
