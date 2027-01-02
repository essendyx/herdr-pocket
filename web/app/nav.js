// herdr App, Teil nav.js. Navigation und Laden: Tabs, Agent öffnen, zurück, Feed, Änderungen, Aktivität, Bildschirm, Seitenleiste.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, app, byId, costsHTML, feeds, fmtDur, hasChat, hasJobs, IOS_APP, isDesk, loadCosts, loadGit, mmss,
    morph, renderMain, scrollTerm, state, store, tlHTML, toast } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const renderAll = (...a) => H.renderAll(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ navCount, goBack, loadActivity, loadChanges, loadFeed, loadOlder, markSeen, markTabs, openAgent, openShell, pollScreen, showProjects, lastAgentBack,
    postSeen, renderSide, setHash, setTab, openRoute, restoreView, syncHash });
  // Navigation
  const isListTab = t => t === "agents" || t === "projects";
  function markTabs() {
    // Untere Leiste (Handy) und Symbolleiste (Rechner). Das Backlog ist ein Reiter der Seite Aufträge
    const cur = state.tab === "backlog" ? "jobs" : state.tab;
    document.querySelectorAll(".tabbar [data-tab], #rail [data-tab]").forEach(b => { b.removeAttribute("aria-current"); if (b.dataset.tab === cur) b.setAttribute("aria-current", "page"); });
  }
  // Zähler einer Seite an allen ihren Knöpfen (attr)
  function navCount(n, attr) {
    document.querySelectorAll("[" + attr + "]").forEach(b => { b.textContent = n > 99 ? "99+" : String(n); b.hidden = !n; });
  }
  // Welche Liste links steht, folgt allein aus dem Bereich: Projekte zeigt die Projekte, alles andere die Agents.
  // Wechselt sie, beginnt sie oben.
  function syncList() {
    const l = state.tab === "projects" ? "projects" : "agents";
    if (state.list !== l) { state.list = l; $("#listScroll").scrollTop = 0; }
  }
  // Bereich Projekte ohne eigenes Neuzeichnen, für die Projektseite (projekte.js)
  function showProjects() { state.tab = "projects"; syncList(); markTabs(); }
  // Am Rechner nach der Projektseite wieder den Agent zeigen, der davor offen war
  function lastAgentBack() {
    if (state.agent || state.shell || !byId(state.lastAgent)) return;
    state.agent = state.lastAgent; loadFeed(state.agent);
  }
  // Im Rahmen der geteilten Ansicht (H.up) wechselt immer die App außen, der Rahmen zeigt nur seinen Agent
  function setTab(t) {
    if (H.up) { H.up.setTab(t); return; }
    if (isListTab(t)) {
      // Nochmal auf Projekte: zurück zur Liste. Am Handy beginnt der Bereich immer mit ihr
      if (t === "projects" && (state.tab === t || !isDesk())) state.project = null;
      state.tab = t; syncList();
      if (!isDesk()) { state.agent = null; state.shell = null; }
      // Am Rechner steht die zuletzt offene Projektseite wieder da, sonst der Chat
      else if (t === "projects" && state.project) { if (state.agent) state.lastAgent = state.agent; state.agent = null; state.shell = null; }
      else lastAgentBack();
      app.dataset.mview = isDesk() ? "main" : "list";
      $("#listScroll").scrollTop = 0;
    } else {
      // Ohne Assistent öffnet sein Knopf das bisherige Gespräch über alle Agents, ohne geplante Läufe bleibt das Backlog
      if (t === "assistant" && !H.S.assistant) { if (!routing) H.asstTalk(); return; }
      if (t === "jobs" && !hasJobs()) t = "backlog";
      if (t === "browser" && !H.S.browser) return;
      if (t === "bugs" && !H.bugsOn()) return;
      state.tab = t; syncList();
      app.dataset.mview = "main";
      if (t === "activity") { loadActivity(); if (state.actView === "costs") loadCosts(); if (state.actView === "prompts") H.loadPrompts(); }
      if (t === "jobs" && window.HerdrJobs) window.HerdrJobs.load();
      if (t === "prwatch") H.prwLoad();
      if (t === "points") H.ptLoad();
      if (t === "bugs") H.bugsLoad(true);
      if (t === "backlog" && window.HerdrBacklog) window.HerdrBacklog.load();
    }
    markTabs(); renderAll(); syncHash();
  }
  // Offene Ansicht in der Adresse, damit Neuladen und Links passen. Nicht in der iPhone-App vom Home-Bildschirm:
  // dort nimmt iOS bei jeder Änderung der Adresse die Mikrofon-Erlaubnis zurück (WebKit-Bug 215884).
  // Dort merkt sich die App die Ansicht nur für ein Neuladen (sessionStorage).
  function setHash(h) { if (IOS_APP || H.up) return; try { history.replaceState(null, "", h); } catch (_) {} }
  // Adresse der offenen Ansicht: #settings/agents, #activity/costs, #jobs, #agent-w1-p2 ... Die Agentliste hat keine.
  const TABS = ["settings", "jobs", "activity", "points", "prwatch", "bugs", "backlog", "assistant", "browser", "projects"];
  const ACT_VIEWS = ["tl", "costs", "prompts"];
  function viewHash() {
    if (isListTab(state.tab) && state.agent) return "#agent-" + state.agent.replace(/:/g, "-");
    if (H.projOpen()) return "#projects/" + encodeURIComponent(H.canFav(state.project) ? H.projName(state.project) : state.project);
    if (state.tab === "settings") return "#settings" + (H.setSecId ? "/" + H.setSecId : "");
    if (state.tab === "activity") return "#activity" + (state.actView && state.actView !== "tl" ? "/" + state.actView : "");
    return TABS.includes(state.tab) ? "#" + state.tab : "";
  }
  // Nach jedem Wechsel der Ansicht: neuer Eintrag im Verlauf, damit Zurück im Browser zur vorigen Ansicht führt. Zwei
  // Wechsel in einem Zug (Einstellungen öffnen und dort gleich ein Bereich) sind ein Eintrag
  let routing = false, pushedAt = 0;
  function syncHash() {
    if (routing || H.up) return;
    const h = viewHash();
    if (IOS_APP) { try { sessionStorage.setItem("herdr-view", h); } catch (_) {} return; }
    if (h === location.hash) return;
    try { history[Date.now() - pushedAt < 100 ? "replaceState" : "pushState"](null, "", h || location.pathname + location.search); } catch (_) {}
    pushedAt = Date.now();
  }
  // Ansicht zu einer Adresse öffnen; false, wenn sie zu keiner Ansicht gehört (z. B. #new)
  function openRoute(hash) {
    const [name, sub] = String(hash || "").replace(/^#/, "").split("/");
    if (name && !name.startsWith("agent-") && !TABS.includes(name)) return false;
    routing = true;
    try {
      if (name.startsWith("agent-")) {
        const id = name.slice(6).replace(/^([^-]+)-/, "$1:");
        if (byId(id)) { if (state.agent !== id || !isListTab(state.tab)) openAgent(id); return true; }
      }
      if (name === "settings") { if (state.tab !== "settings") setTab("settings"); H.openSec(sub || null); }
      else if (name === "activity" && sub === "projects") { setTab("projects"); setHash("#projects"); }   // frühere Adresse der Projekt-Übersicht
      else if (name === "activity") { state.actView = ACT_VIEWS.includes(sub) ? sub : "tl"; setTab("activity"); }
      else if (name === "projects") {
        // #projects/<name> öffnet die Seite eines Projekts, außerhalb des Projektordners steht dort der ganze Pfad
        let p = ""; try { p = decodeURIComponent(sub || ""); } catch (_) {}
        if (p) H.projShow(p.startsWith("/") ? p : H.rootDir() + "/" + p);
        else { if (state.tab !== name) setTab(name); if (state.project) H.projClose(); }
      }
      else if (TABS.includes(name)) { if (state.tab !== name) setTab(name); }
      else if (state.tab !== "agents") setTab("agents");
      else if (state.agent || state.shell) goBack();
    } finally { routing = false; }
    return true;
  }
  // Beim Start: Ansicht aus der Adresse, in der iPhone-App die gemerkte
  function restoreView() {
    let h = location.hash;
    if (!h && IOS_APP) { try { h = sessionStorage.getItem("herdr-view") || ""; } catch (_) {} }
    if (h && h !== "#") openRoute(h);
  }
  window.addEventListener("popstate", () => { if (H.loaded) openRoute(location.hash); });
  // here: im Rahmen selbst öffnen (split.js), sonst öffnet ihn die App außen
  function openAgent(id, here) {
    if (H.up && !here) { H.up.openAgent(id); return; }
    if (!byId(id)) { toast("Agent läuft nicht mehr"); return; }
    if (!H.up) H.splitShow(id);
    // Am Handy führt Zurück auf die Projektseite, am Rechner steht der Chat an ihrer Stelle
    if (isDesk()) state.project = null;
    state.shell = null; state.agent = id; state.view = hasChat(byId(id)) ? "chat" : "term"; state.planOpen = false; H.feedStick = true; dropOlder(id);
    if (!isListTab(state.tab)) state.tab = state.list;
    markTabs(); app.dataset.mview = "main";
    renderAll(); syncHash(); loadFeed(id);
    // Am Rechner gleich lostippen können; am Handy nicht, dort schöbe die Tastatur den Chat weg
    if (isDesk() && !H.up) setTimeout(() => { if (H.splitOn()) { if (state.agent === id) H.splitFocusMsg(); return; } const ta = $("#msg"); if (ta && state.agent === id && !ta.closest("[inert]")) try { ta.focus({ preventScroll: true }); } catch (_) {} }, 0);
  }
  function openShell(id) {
    if (H.up) { H.up.openShell(id); return; }
    state.shell = id; state.agent = null; if (isDesk()) state.project = null;
    if (!isListTab(state.tab)) state.tab = state.list;
    markTabs(); app.dataset.mview = "main"; renderAll(); syncHash(); pollScreen();
  }
  function goBack() {
    // Im Rahmen: ist sein Agent weg, schließt die App außen die Seite
    if (H.up) return;
    // Am Handy aus einem Agent der Projektseite zurück auf diese Seite
    state.agent = null; state.shell = null; app.dataset.mview = H.projOpen() ? "main" : "list";
    renderAll(); syncHash();
  }

  // Daten laden
  // Chat zeigt den Bildschirm, obwohl ein Verlauf da sein müsste (fallback vom Server, chatfallback.ts): bald nachfragen,
  // dann liest der Server den Verlauf neu ein und der Chat kehrt von selbst zurück. Höchstens 6 Versuche, immer seltener.
  const fbTries = {};
  function retryFallback(id, r) {
    if (!r || !r.fallback) { delete fbTries[id]; return; }
    const n = (fbTries[id] = (fbTries[id] || 0) + 1);
    if (n <= 6) setTimeout(() => { if (state.agent === id) loadFeed(id); }, 1500 * n);
  }
  // Der Server schickt nur die letzten Einträge (300) und nennt mit from ihre Stelle im ganzen Verlauf. Beim Hochscrollen
  // bis zum Anfang oder per Knopf holt loadOlder die Seite davor (?before=), so oft, bis der Anfang da ist. Danach kommt
  // vom Server weiter nur das Ende: withOlder setzt es an das Nachgeladene. Beim Öffnen gilt wieder nur das Ende.
  const FEED_STEP = 300;
  let olderBusy = false;
  const itemKey = x => x && JSON.stringify([x.t, x.k, x.v, x.a, x.f, x.cmd, x.at]);
  function withOlder(prev, r) {
    const k = prev && prev.older ? r.from - prev.from : 0;
    // Nur, wenn beide sich überlappen und dort derselbe Eintrag steht; sonst (anderer Verlauf, zu viel Neues) nur das Ende
    if (!(k > 0 && k < prev.feed.length) || itemKey(prev.feed[k]) !== itemKey(r.feed[0])) return r;
    return Object.assign(r, { feed: prev.feed.slice(0, k).concat(r.feed), from: prev.from, more: prev.from > 0, older: true });
  }
  function dropOlder(id) {
    const F = feeds[id]; if (!F || !F.older) return;
    const cut = Math.max(0, F.feed.length - FEED_STEP);
    feeds[id] = Object.assign({}, F, { feed: F.feed.slice(cut), from: F.from + cut, more: F.from + cut > 0, older: false });
  }
  async function loadOlder(id) {
    const F = feeds[id];
    if (olderBusy || !id || !F || !F.more) return;
    olderBusy = H.olderBusy = true;
    renderMain();
    let r = null;
    try { r = await API.get("/api/agents/" + encodeURIComponent(id) + "/feed?before=" + F.from); } catch (e) { toast(e.message || "Fehler"); }
    olderBusy = H.olderBusy = false;
    const cur = feeds[id];
    // Nur anfügen, wenn der Chat noch an derselben Stelle beginnt (nicht inzwischen neu geöffnet oder geleert)
    if (r && cur && cur.from === F.from && itemKey(cur.feed[0]) === itemKey(F.feed[0])) {
      feeds[id] = Object.assign({}, cur, { feed: r.feed.concat(cur.feed), from: r.from, more: r.more, older: true });
      // Scrollstand halten: nach dem Neuzeichnen um die neu hinzugekommene Höhe weiter unten (main.js, keepComposer)
      const fs = $("#feedScroll"); if (state.agent === id && fs && fs.clientHeight > 0) H.feedAnchor = { h: fs.scrollHeight, top: fs.scrollTop };
    }
    if (state.agent === id) renderMain();
    H.feedAnchor = null;
  }
  async function loadFeed(id) {
    // Geteilte Ansicht: jede Seite lädt ihren Verlauf selbst
    if (!H.up && H.splitOn()) return;
    let prev = feeds[id], sig;
    try {
      const r = await API.get("/api/agents/" + encodeURIComponent(id) + "/feed");
      retryFallback(id, r); sig = JSON.stringify(r);
      prev = feeds[id];   // inzwischen kann eine ältere Seite dazugekommen sein
      if (prev && prev.sig === sig) return;
      feeds[id] = withOlder(prev, r); feeds[id].sig = sig;
    } catch (_) { return; }
    // Beginn der laufenden Runde aus der Statuszeile; kleine Abweichungen beim Nachladen nicht übernehmen, sonst springt die Uhr
    const sp = feeds[id].spinner;
    if (sp && sp.secs != null) {
      const start = Date.now() - sp.secs * 1000;
      feeds[id].startAt = prev && prev.startAt && Math.abs(prev.startAt - start) < 3000 ? prev.startAt : start;
    }
    if (state.agent === id) renderMain();
  }
  // Anmeldefenster u. Ä. stehen nur im Terminal und ändern den Verlauf nicht: bei offenem, laufendem Agent regelmäßig nachsehen
  // Laufzeit im Chat jede Sekunde weiterzählen, ohne den Verlauf neu zu zeichnen
  setInterval(() => {
    document.querySelectorAll(".thinking .dur").forEach(el => { el.textContent = fmtDur((Date.now() - Number(el.dataset.start)) / 1000); });
    document.querySelectorAll(".autoblock .cd").forEach(el => { el.textContent = mmss(Math.max(0, Math.round((Number(el.dataset.end) - Date.now()) / 1000))); });
  }, 1000);
  setInterval(() => {
    const a = state.agent && byId(state.agent);
    if (a && state.view === "chat" && document.visibilityState === "visible" && (a.status === "working" || (feeds[a.id] || {}).auth || (feeds[a.id] || {}).panel)) loadFeed(a.id);
  }, 4000);
  async function loadChanges(id) {
    loadGit(id);
    try { H.changes[id] = (await API.get("/api/agents/" + encodeURIComponent(id) + "/changes")).changes; }
    // Bisher geladene Änderungen bleiben stehen, der Fehler steht darüber (changesHTML)
    catch (e) { H.changes[id] = Object.assign((H.changes[id] || []).slice(), { error: e.message || "Fehler" }); }
    if (state.agent === id && state.view === "changes") renderMain();
  }
  async function loadActivity() {
    if (H.up) return;
    try { H.activity = (await API.get("/api/activity")).entries; } catch (_) {}
    renderSide(); if (state.tab === "activity") renderMain();
  }
  // Genau eine Abfrageschleife: jeder Aufruf startet eine neue Generation, ältere Läufe enden nach ihrem await
  let screenTimer = null, screenGen = 0;
  async function pollScreen() {
    clearTimeout(screenTimer);
    const gen = ++screenGen;
    const id = state.shell || (state.view === "term" && (H.up || !H.splitOn()) ? state.agent : null);
    if (!id || document.visibilityState !== "visible") { screenTimer = setTimeout(pollScreen, 1500); return; }
    try {
      const r = await API.get("/api/panes/" + encodeURIComponent(id) + "/screen?source=" + (state.shell ? "recent" : "visible"));
      if (gen !== screenGen) return;
      if (H.screens[id] !== r.text) {
        H.screens[id] = r.text;
        const t = $("#term");
        if (t && (state.shell === id || state.agent === id)) { t.textContent = r.text; scrollTerm(); }
      }
    } catch (_) {}
    if (gen !== screenGen) return;
    screenTimer = setTimeout(pollScreen, 1000);
  }
  // Rechte Spalte (breite Bildschirme): Zeitleiste oder Kosten
  function renderSide() {
    const c = state.sideView === "costs";
    $("#sideTl").hidden = c; $("#sideCosts").hidden = !c;
    document.querySelectorAll("#sideSeg [data-sideview]").forEach(b => b.setAttribute("aria-pressed", String((b.dataset.sideview === "costs") === c)));
    // Zeitleiste: neue Einträge kommen oben dazu, die übrigen bleiben stehen
    if (c) $("#sideCosts").innerHTML = costsHTML(); else morph($("#sideTl"), tlHTML());
  }
  // Geöffneter Chat zählt als gesehen, wie das Fokussieren in herdr: "fertig" wird "bereit"
  function markSeen() {
    // Ausgeblendete Teilung: was dort fertig wird, hat niemand gesehen
    if (H.up && !H.up.splitShows(state.agent)) return;
    const a = state.agent && isListTab(state.tab) && document.visibilityState !== "hidden" && byId(state.agent);
    if (a && a.status === "done" && !a.seen && H.seenDone[a.id] !== a.since) { H.seenDone[a.id] = a.since; store.set("seenDone", H.seenDone); postSeen([a.id]); }
  }
  function postSeen(ids) { if (ids.length) API.post("/api/seen", { ids }).catch(() => {}); }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { isListTab });
})();
