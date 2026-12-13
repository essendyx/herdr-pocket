// herdr App, Teil list.js. Agent-Liste: Karten, Shells, schlafende Agents, Projekte, Verbindungshinweis.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, countText, EFF, esc, GLOBE_SVG, home, isClaude, isDesk, KIND_NAME, MODE, modelName, morph, MUTE_SVG,
    PIN_SVG, PL, RANK, SHORT, ST, state, store, T, TERM_SVG, usesBrowser } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const autoBlockHTML = (...a) => H.autoBlockHTML(...a);
  const briefHTML = (...a) => H.briefHTML(...a);
  const hashStr = (...a) => H.hashStr(...a);
  const hereLabel = (...a) => H.hereLabel(...a);
  const keepFocus = (...a) => H.keepFocus(...a);
  const openAgent = (...a) => H.openAgent(...a);
  const previewsOf = (...a) => H.previewsOf(...a);
  const refreshState = (...a) => H.refreshState(...a);
  const tsearchHTML = (...a) => H.tsearchHTML(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ act, ago, renderConn, renderList, toast, wake });
  // Statuszahlen: am Handy seitlich wischen, am PC schiebt das Mausrad die Reihe seitlich (nur wenn sie überläuft)
  { const c = $("#counts");
    if (c) c.addEventListener("wheel", e => {
      if (c.scrollWidth <= c.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const max = c.scrollWidth - c.clientWidth, x = c.scrollLeft;
      if ((e.deltaY < 0 && x <= 0) || (e.deltaY > 0 && x >= max - 1)) return;
      e.preventDefault(); c.scrollLeft = x + e.deltaY;
    }, { passive: false }); }
  // Lieblingsprojekte: volle Pfade vom Server (S.favorites). Markieren lassen sich nur Ordner direkt im Projektordner,
  // denn der Server merkt sich den Ordnernamen.
  const STAR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>';
  const favDirs = () => H.S.favorites || [];
  const isFav = d => favDirs().includes(d);
  const canFav = d => { const r = String(H.S.projectsRoot || "").replace(/\/+$/, ""); return !!r && d.startsWith(r + "/") && !d.slice(r.length + 1).includes("/"); };
  const favBtn = (attr, on) => '<button type="button" class="iconbtn favbtn" ' + attr + ' aria-pressed="' + on + '" aria-label="' + (on ? "Favorit entfernen" : "Als Favorit merken") + '">' + STAR_SVG + '</button>';
  // Sofort umschalten, der Server bestätigt mit dem nächsten Zustand; bei Fehler zurück
  function toggleFav(dir, on) {
    const prev = favDirs();
    const paint = () => { renderList(); if (H.favSync) H.favSync(); };
    H.S.favorites = prev.filter(d => d !== dir).concat(on ? [dir] : []);
    paint();
    API.put("/api/projects/favorite", { project: projName(dir), on }).then(() => toast(on ? "Als Favorit gemerkt" : "Favorit entfernt"), e => { H.S.favorites = prev; paint(); toast(e.message); });
  }
  const byId = id => H.S.agents.find(a => a.id === id);
  const shellById = id => H.S.shells.find(x => x.id === id);
  // Projekt = fester Ordner des Agents (home, sonst cwd) bzw. der Shell. Spaces gibt es in der App nicht, der Server legt
  // sie im Hintergrund an (einer je Projekt). Agents in App-Worktrees gehören zum Hauptprojekt (proj vom Server).
  const projDir = x => x.proj || x.home || x.cwd || "";
  const projName = d => d.split("/").filter(Boolean).pop() || d;
  // Letzte Nachricht, bei neuen Agents ohne Nachricht die Startzeit
  const recency = a => a.lastActive || a.since || 0;
  // "fertig" gilt als gesehen, wenn der Server es meldet (alle Geräte) oder hier gerade markiert wurde
  const shown = a => (a.status === "done" && (a.seen || H.seenDone[a.id] === a.since) ? "idle" : a.status);

  function ago(ms, status) {
    if (!ms) return "";
    const m = Math.round((Date.now() - ms) / 60000);
    const since = status === "working";
    if (m < 1) return T("gerade");
    if (m < 60) return T(since ? "seit {n} Min" : "vor {n} Min", { n: m });
    const h = Math.round(m / 60);
    if (h < 24) return T(since ? "seit {n} Std" : "vor {n} Std", { n: h });
    const d = new Date(ms);
    if (h < 48) return T("gestern");
    return I18N.date(d, { weekday: "short" }).replace(".", "");
  }

  function toast(t) { const el = $("#toast"); t = T(String(t)); el.textContent = t; el.classList.add("show"); clearTimeout(H.toastT); H.toastT = setTimeout(() => el.classList.remove("show"), Math.min(8000, Math.max(2200, String(t).length * 65))); }
  async function act(fn, okText) {
    try { const r = await fn(); if (okText) toast(okText); return r; }
    catch (e) { toast(e.message || "Fehler"); throw e; }
  }

  // Karten und Listen
  // Nadel zum An- und Abheften, direkt auf der Karte
  function pinHTML(a) {
    return '<button type="button" class="pintg" ' + (a.sleeping ? 'data-pin-session="' + esc(a.sessionId) + '"' : 'data-pin-agent="' + esc(a.id) + '"') +
      ' aria-pressed="' + !!a.pinned + '" title="' + (a.pinned ? "Nicht mehr anheften" : "Anheften") + '" aria-label="' + (a.pinned ? "Nicht mehr anheften" : "Anheften") + '">' + PIN_SVG + '</button>';
  }
  // Karten: ein div mit einem Knopf über die ganze Fläche (öffnen bzw. aufwecken) und daneben eigenen Knöpfen
  // (Nadel, Erlauben, Ablehnen ...), statt Knöpfen im Knopf. Beschriftet über Titel und Zeile darunter.
  const cardId = id => "c" + hashStr(String(id));
  // Schlafender Agent: gestrichelt und ausgegraut, Tippen weckt ihn auf und öffnet den Chat
  function sleepCardHTML(a, inGroup) {
    const cfg = [a.model ? modelName(a.model).split(" ")[0] : "", a.effort ? EFF[a.effort] || a.effort : ""].filter(Boolean).join(" · ");
    const cid = cardId(a.id);
    return '<div class="card sleeping" data-card="' + esc(a.id) + '">' +
      '<button type="button" class="cardhit" data-wake="' + esc(a.sessionId) + '" title="Schläft, tippen zum Aufwecken" aria-labelledby="' + cid + 't ' + cid + 'm"></button>' +
      (inGroup ? "" : '<span class="proj" data-noi18n>' + esc(a.project) + '</span>') +
      '<span class="dot sleep"></span>' +
      '<span class="title" id="' + cid + 't">' + esc(a.title || a.project) + '</span>' +
      '<span class="time">' + pinHTML(a) + esc(ago(a.lastActive || a.sleptAt)) + '</span>' +
      '<span class="meta" id="' + cid + 'm"><b class="zz">Schläft</b> · <span data-noi18n>' + esc(a.project) + (cfg ? " · " + esc(cfg) : "") + '</span></span>' +
      '<button type="button" class="cfgmini forget" data-forget="' + esc(a.sessionId) + '" title="Aus der Liste entfernen">Entfernen</button></div>';
  }
  function cardHTML(a, inGroup) {
    if (a.sleeping) return sleepCardHTML(a, inGroup);
    const st = shown(a), cid = cardId(a.id);
    const cur = state.agent === a.id && isDesk();
    let ask = "";
    if (a.status === "blocked" && a.dialog && a.dialog.kind === "question") {
      ask = '<div class="ask"><code>' + esc(a.dialog.question) + '</code><div class="btnrow"><button type="button" class="btn primary" data-agent="' + esc(a.id) + '">' + esc(I18N.t("Beantworten")) + '</button></div></div>';
    } else if (a.status === "blocked" && a.dialog && a.dialog.kind === "trust") {
      // Ordner vertrauen: im Chat entscheiden, dort steht, was es bedeutet
      ask = '<div class="ask"><code>' + esc(a.dialog.detail || a.dialog.question || "") + '</code><div class="btnrow"><button type="button" class="btn primary" data-agent="' + esc(a.id) + '">' + esc(I18N.t("Diesem Ordner vertrauen?")) + '</button></div></div>';
    } else if (a.status === "blocked" && a.dialog) {
      const hh = ' data-hash="' + esc(a.dialog.hash) + '"', al = a.dialog.always;
      ask = '<div class="ask"><code>' + esc(a.dialog.detail || a.dialog.question) + '</code>' + autoBlockHTML(a.dialog) + '<div class="btnrow"><button type="button" class="btn primary" data-approve="' + esc(a.id) + '"' + hh + '>' + esc(I18N.t("Erlauben")) + '</button>' +
        // Option des Agents, die eine Regel anlegt ("Yes, and don't ask again ...", "Allow always"), als eigener Knopf
        (al ? '<button type="button" class="btn" data-always="' + esc(a.id) + '" data-n="' + Number(al.n) + '"' + hh + ' title="' + esc(a.dialog.options[al.n - 1] || "") + '">' + esc(I18N.t(al.scope === "persist" ? "Immer erlauben" : "Für die Sitzung erlauben")) + '</button>' : "") +
        '<button type="button" class="btn" data-deny="' + esc(a.id) + '"' + hh + '>' + esc(I18N.t("Ablehnen")) + '</button></div></div>';
    }
    return '<div class="card' + (a.status === "blocked" ? " is-blocked" : "") + (st === "working" ? " is-working" : "") + (cur ? " cur" : "") + '" data-card="' + esc(a.id) + '">' +
      '<button type="button" class="cardhit" data-agent="' + esc(a.id) + '"' + (cur ? ' aria-current="true"' : "") + ' aria-labelledby="' + cid + 't ' + cid + 's"></button>' +
      (inGroup ? "" : '<span class="proj" data-noi18n>' + esc(a.project) + '</span>') +
      '<span class="dot ' + esc(st) + '"></span>' +
      '<span class="title" id="' + cid + 't">' + (a.tip ? '<span class="tipmark" title="' + esc(I18N.t("Offener Tipp")) + '">✦</span> ' : "") + esc(a.title || a.project) + '</span>' +
      '<span class="time">' + (a.muted ? '<span class="mutemark" role="img" title="Mitteilungen aus" aria-label="Mitteilungen aus">' + MUTE_SVG + '</span>' : "") + pinHTML(a) + '<span id="' + cid + 's">' + esc(ago(st === "working" ? a.since : a.lastActive || a.since, st)) + '</span></span>' +
      '<span class="meta" data-noi18n>' + esc(home(projDir(a))) + (a.branch ? ' · <code>' + esc(a.branch) + '</code>' : "") + '</span>' +
      (isClaude(a) ? '<span class="cfgmini" title="Modell, Modus und Effort">' + esc(modelName(a.model).split(" ")[0]) + ' · ' + esc((MODE[a.mode] || MODE.default).s.split(" ")[0]) + ' · ' + esc(EFF[a.effort] || a.effort || "?") + '</span>'
        : '<span class="cfgmini kind-' + esc(a.kind) + '">' + esc(KIND_NAME[a.kind] || a.kind) + '</span>') +
      (usesBrowser(a) && H.S.browser ? '<button type="button" class="bmark" data-open-browser title="Browser live ansehen">' + GLOBE_SVG + 'Browser</button>' : "") +
      (a.prNew > 0 ? '<span class="bmark prcmark" title="' + esc(T("Neue Kommentare zum Pull Request")) + '">' + esc(PL(a.prNew, "{n} neuer PR-Kommentar", "{n} neue PR-Kommentare")) + '</span>' : "") +
      previewsOf(a).slice(0, 1).map(p => '<button type="button" class="bmark pmark" data-preview="' + Number(p.port) + '" title="Dev-Server ansehen">Vorschau :' + Number(p.port) + '</button>').join("") +
      (H.watchCard ? H.watchCard(a) : "") + ask + '</div>';
  }

  function shellHTML(x) {
    const cur = state.shell === x.id && isDesk() ? ' aria-current="true"' : "";
    return '<div class="shell"' + cur + '><button type="button" class="shell-main" data-shell="' + esc(x.id) + '"><span class="sh-ic">' + TERM_SVG + '</span><span class="sh-t"><b>Shell</b><code>' + esc(home(x.cwd)) + '</code></span></button>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-agent-here="' + esc(x.id) + '">' + esc(hereLabel(true)) + '</button><button type="button" class="btn" data-close-shell="' + esc(x.id) + '">Schließen</button></div></div>';
  }

  // Übrig gebliebener App-Worktree: nicht aufgeräumt, weil darin noch ungesicherte Arbeit liegt (Grund vom Server)
  const wtReason = s => {
    const m = /^(\d+) (ignorierte )?(Datei|Dateien|Commit|Commits) /.exec(s || "");
    if (!m) return T(s || "");
    if (m[2]) return PL(+m[1], "{n} ignorierte Datei nicht gesichert", "{n} ignorierte Dateien nicht gesichert");
    return m[3].startsWith("Datei") ? PL(+m[1], "{n} Datei geändert", "{n} Dateien geändert") : PL(+m[1], "{n} Commit nicht gepusht", "{n} Commits nicht gepusht");
  };
  function wtLeftHTML(x) {
    return '<div class="shell wtleft"><div class="shell-main"><span class="sh-ic">' + TERM_SVG + '</span><span class="sh-t"><b>Worktree <span data-noi18n>' + esc(x.branch) + '</span></b>' +
      '<span class="wtwhy" data-noi18n>' + esc(wtReason(x.blocked)) + '</span></span></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-wt-start="' + esc(x.name) + '">Agent darin starten</button><button type="button" class="btn danger" data-wt-del="' + esc(x.name) + '">Trotzdem löschen</button></div></div>';
  }
  // Schlafende Agents (beendet, um RAM zu sparen) stehen als Karten zwischen den anderen, sortiert nach letzter Nachricht
  const sleepers = () => (H.S.sleeping || []).map(x => ({ ...x, id: "zz:" + x.sessionId, sleeping: true, kind: x.kind || "claude", status: "idle", since: x.sleptAt }));
  const waitMs = ms => new Promise(r => setTimeout(r, ms));
  async function wake(sid, card) {
    const z = card && card.querySelector(".zz");
    if (card) { if (card.classList.contains("waking")) return; card.classList.add("waking"); if (z) z.textContent = "Wecke auf …"; }
    try {
      const r = await API.post("/api/sleeping/" + H.enc(sid) + "/wake");
      // Bis herdr den Agent meldet, dauert es einen Moment
      for (let i = 0; i < 40 && !byId(r.pane); i++) { if (i % 4 === 3) refreshState(); await waitMs(250); }
      if (byId(r.pane)) openAgent(r.pane); else toast("Aufgeweckt, erscheint gleich in der Liste");
    } catch (e) { toast(e.message || "Aufwecken ging nicht"); if (card) { card.classList.remove("waking"); if (z) z.textContent = "Schläft"; } }
  }

  function renderConn() {
    const bar = $("#connbar");
    const msg = !H.wsOnline && H.loaded ? "Verbinde neu …" : !H.S.ok && H.loaded ? "Keine Verbindung zu herdr" : "";
    bar.textContent = msg;
    bar.hidden = !msg;
  }

  function renderList() {
    const c = { blocked: 0, working: 0, done: 0, idle: 0 };
    H.S.agents.forEach(a => c[shown(a)]++);
    const countsHTML = ["blocked", "working", "done", "idle"].map(s =>
      '<button type="button" class="count" data-filter="' + s + '" aria-pressed="' + (state.filter === s) + '"><span class="dot ' + s + '"></span><span class="n">' + c[s] + '</span>' + SHORT[s] + '</button>').join("");
    keepFocus($("#counts"), () => { if ($("#counts").innerHTML !== countsHTML) $("#counts").innerHTML = countsHTML; });
    // Gespräch über alle Agents: braucht die Hintergrund-KI und mindestens einen Agent
    const tall = $("[data-talkall]"); if (tall) tall.hidden = !(H.hasAi() && H.S.agents.length);
    // Abo-Verbrauch wie im Entwurf: 5 Stunden und Woche, mit Zeitpunkt des Zurücksetzens
    const U = H.S.usage, qw = (label, w) => {
      if (!w) return "";
      const d = new Date(w.resetsAt), soon = w.resetsAt - Date.now() < 86400000;
      const when = soon ? d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" }) : I18N.date(d, { weekday: "short" }) + " " + d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
      return '<span class="q" title="Zurückgesetzt ' + esc(when) + '">' + label + ' <span class="mini' + (w.pct >= 80 ? " hot" : "") + '"><i style="width:' + w.pct + '%"></i></span>' + w.pct + ' %<small>' + esc(when) + '</small></span>';
    };
    // Je Abo eine Zeile: Claude (Statuszeile) und ChatGPT (aus den Codex-Verläufen)
    const C = H.S.usageCodex, line = (name, u) => '<div class="qline"><span>' + name + '</span>' + (qw("5 h", u.five) || '<span class="q"></span>') + (qw("Woche", u.week) || '<span class="q"></span>') + '</div>';
    // Nach einem Kontowechsel: Sitzungen mit vorherigem Konto (ihr Abo-Stand zählt nicht mehr), Neustart auf Nachfrage
    const old = H.oldAcctHTML ? H.oldAcctHTML() : "";
    const qh = (U ? line("Claude", U) : "") + (C ? line("ChatGPT", C) : "") + old;
    if ($("#quota").innerHTML !== qh) $("#quota").innerHTML = qh;
    $("#quota").hidden = !qh;
    if ($("#tabBadge").textContent !== String(c.blocked)) $("#tabBadge").textContent = c.blocked;
    $("#tabBadge").hidden = !c.blocked;
    // Eingeklappte Seitenleiste: wartende Agents am Agents-Knopf
    const rb = $("#railBadge"); if (rb) { rb.textContent = c.blocked; rb.hidden = !c.blocked; }
    $("#counts").hidden = state.list === "projects";
    // Am Rechner stehen wartende und arbeitende Agents fest oben in der Seitenleiste und bleiben beim Scrollen stehen: so
    // sieht man sie auch, wenn die angeheftete Liste lang ist. Zwei getrennte Felder, oben wer auf dich wartet. Je Feld
    // steht oben, wer am längsten wartet bzw. läuft (neue kommen unten dazu, nichts springt). Was nicht mehr hineinpasst,
    // führt über den Filter. Ist der Filter schon gesetzt, steht dasselbe in der Liste und das Feld entfällt.
    const live = $("#liveBar");
    if (live) {
      const liveBox = (st, label, max, one, other) => {
        const g = H.S.agents.filter(a => shown(a) === st).sort((x, y) => (x.since || 0) - (y.since || 0) || String(x.id).localeCompare(String(y.id)));
        if (!g.length || state.filter === st) return "";
        const more = g.length - max;
        return '<div class="live-box ' + st + '" data-k="live-' + st + '"><div class="live-h"><span class="dot ' + st + '"></span><span>' + label + '</span><b class="live-n">' + g.length + '</b></div>' +
          '<div class="live-list" role="list">' + g.slice(0, max).map(a => {
            const t = a.title || a.project;
            return '<button type="button" class="live-row" role="listitem" data-live="' + esc(a.id) + '"' + (state.agent === a.id && isDesk() ? ' aria-current="true"' : "") + '>' +
              '<span class="live-t" data-noi18n>' + esc(t) + '</span>' + (a.project && a.project !== t ? '<span class="live-p" data-noi18n>' + esc(a.project) + '</span>' : "") +
              '<span class="live-s">' + esc(ago(a.since, "working")) + '</span></button>';
          }).join("") + '</div>' +
          (more > 0 ? '<button type="button" class="live-more" data-filter="' + st + '">' + esc(PL(more, one, other)) + '</button>' : "") + '</div>';
      };
      const lh = liveBox("blocked", "Wartet auf dich", 4, "{n} weiterer Agent wartet", "{n} weitere Agents warten") +
        liveBox("working", "Arbeitet gerade", 6, "{n} weiterer Agent arbeitet", "{n} weitere Agents arbeiten");
      // Wie die Liste nur Geändertes anpassen: Zeilen bleiben dieselben Elemente
      keepFocus(live, () => morph(live, lh));
      live.hidden = !lh;
    }
    $("#q").placeholder = state.list === "projects" ? "Projekt suchen" : "Projekt oder Thema suchen";

    const q = state.q.toLowerCase();
    const textMatch = a => !q || (a.title + " " + a.project + " " + projDir(a)).toLowerCase().includes(q);
    let h = "";
    if (!H.loaded) h = '<div class="loading">Lade …</div>';
    else if (state.list === "projects" && state.project) {
      const dir = state.project;
      const all = H.S.agents.filter(a => projDir(a) === dir);
      const g = all.filter(textMatch).sort((x, y) => RANK[shown(x)] - RANK[shown(y)]).concat(sleepers().filter(x => projDir(x) === dir && textMatch(x)).sort((x, y) => recency(y) - recency(x)));
      const sh = H.S.shells.filter(x => projDir(x) === dir);
      h += '<div class="crumb"><button type="button" data-projects-back><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg>Alle Projekte</button></div>' +
        '<div class="space-hrow"><h2 class="space-h" data-noi18n>' + esc(projName(dir)) + '</h2>' + (canFav(dir) ? favBtn('data-fav="' + esc(dir) + '"', isFav(dir)) : "") + '</div><div class="space-sub"><span data-noi18n>' + esc(home(dir)) + '</span> · ' + esc(countText(all.length, sh.length)) + '</div>';
      if (g.length) h += '<div class="section-h"><span>Agents</span></div><div class="list">' + g.map(a => cardHTML(a)).join("") + '</div>';
      if (all.length && !g.length) h += '<div class="empty" data-noi18n>' + esc(T("Kein Agent passt zu „{q}“.", { q: state.q })) + '</div>';
      if (sh.length) h += '<div class="section-h"><span>Shells</span></div><div class="list">' + sh.map(shellHTML).join("") + '</div>';
      const wl = (H.S.worktrees || []).filter(x => x.main === dir);
      if (wl.length) h += '<div class="section-h"><span>Übrige Worktrees</span></div><div class="list">' + wl.map(wtLeftHTML).join("") + '</div>';
      if (!all.length && !sh.length) h += '<div class="emptyspace">' + TERM_SVG + '<b>Hier läuft nichts mehr</b><span>In diesem Projekt ist kein Fenster offen.</span><div class="btnrow"><button type="button" class="btn primary" data-new>Agent starten</button></div></div>';
      else h += '<div class="space-actions"><button type="button" class="btn ghost danger" data-close-project="' + esc(dir) + '">Projekt beenden</button></div>';
    } else if (state.list === "projects") {
      // Projekte mit übrig gebliebenem Worktree stehen auch ohne Fenster da, sonst käme man nicht an den Hinweis
      // Lieblingsprojekte stehen immer da, auch ohne Fenster, und oben
      const dirs = [...new Set([...H.S.agents, ...H.S.shells, ...sleepers()].map(projDir).concat((H.S.worktrees || []).map(x => x.main), favDirs()).filter(Boolean))];
      const rank = d => { const g = H.S.agents.filter(a => projDir(a) === d); return g.length ? Math.min(...g.map(a => RANK[shown(a)])) : (H.S.shells.some(x => projDir(x) === d) ? 8 : 9); };
      const ids = dirs.filter(d => !q || d.toLowerCase().includes(q) || H.S.agents.some(a => projDir(a) === d && textMatch(a)));
      ids.sort((x, y) => Number(isFav(y)) - Number(isFav(x)) || rank(x) - rank(y) || projName(x).localeCompare(projName(y), "de"));
      h += '<div class="spaces">' + ids.map(d => {
        const g = H.S.agents.filter(a => projDir(a) === d);
        const sh = H.S.shells.filter(x => projDir(x) === d);
        const zz = sleepers().filter(x => projDir(x) === d).length;
        const c2 = { blocked: 0, working: 0, done: 0 };
        g.forEach(a => { const s = shown(a); if (s in c2) c2[s]++; });
        const pills = ["blocked", "working", "done"].filter(s => c2[s]).map(s => '<span class="pill ' + s + '">' + c2[s] + " " + SHORT[s] + '</span>').join("");
        const rest = g.length ? '<span class="pill">alle bereit</span>' : (sh.length ? '<span class="pill">nur Shell</span>' : (zz ? '<span class="pill">schläft</span>' : '<span class="pill">leer</span>'));
        return '<button type="button" class="space' + (c2.blocked ? " has-blocked" : "") + (g.length ? "" : " dim") + '" data-project="' + esc(d) + '"><span class="nm" data-noi18n>' + (isFav(d) ? '<span class="favmark" aria-hidden="true">' + STAR_SVG + '</span>' : "") + esc(projName(d)) + '</span><span class="n">' + esc(countText(g.length, sh.length)) + '</span>' +
          '<span class="pr" data-noi18n>' + esc(home(d)) + '</span>' +
          '<span class="st">' + (pills || rest) + '</span></button>';
      }).join("") + '</div>';
      if (!ids.length) h = '<div class="empty" data-noi18n>' + esc(q ? T("Kein Projekt passt zu „{q}“.", { q: state.q }) : T("Keine Projekte.")) + '</div>';
    } else {
      // Statusfilter zeigt nur laufende Agents, ohne Filter stehen die schlafenden mit in der Liste
      const all = H.S.agents.filter(a => textMatch(a) && (!state.filter || shown(a) === state.filter)).concat(state.filter ? [] : sleepers().filter(textMatch));
      // Angeheftete stehen fest in der Reihenfolge des Anheftens, nicht nach Aktivität (sonst springen sie, wenn alle arbeiten).
      // Frisch angeheftete ohne Stelle vom Server (noch unterwegs) kommen ans Ende.
      const po = a => a.pinOrder >= 0 ? a.pinOrder : Infinity;
      const pinned = all.filter(a => a.pinned).sort((x, y) => po(x) - po(y) || String(x.id).localeCompare(String(y.id)));
      const list = all.filter(a => !a.pinned);
      const grp = store.get("group", "status");
      h += briefHTML();
      h += '<div class="groupby" role="group" aria-label="Gruppieren"><button type="button" data-group="status" aria-pressed="' + (grp !== "project") + '">Nach Status</button><button type="button" data-group="project" aria-pressed="' + (grp === "project") + '">Nach Projekt</button></div>';
      if (pinned.length) h += '<div class="section-h" data-k="h-pin"><span>Angeheftet</span></div><div class="list" data-k="l-pin">' + pinned.map(a => cardHTML(a)).join("") + '</div>';
      if (grp === "project") {
        // Zuletzt aktives Projekt oben, in der Gruppe der zuletzt aktive Agent oben
        const by = new Map();
        list.forEach(a => { if (!by.has(a.project)) by.set(a.project, []); by.get(a.project).push(a); });
        const recent = g => Math.max(0, ...g.map(recency));
        [...by.entries()].sort((x, y) => recent(y[1]) - recent(x[1]) || x[0].localeCompare(y[0], "de")).forEach(([p, g]) => {
          g.sort((x, y) => recency(y) - recency(x));
          h += '<div class="proj-h" data-k="h-p-' + esc(p) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg><span class="pname" data-noi18n>' + esc(p) + '</span><span class="pn">' + g.length + '</span></div><div class="list" data-k="l-p-' + esc(p) + '">' + g.map(a => cardHTML(a, true)).join("") + '</div>';
        });
      } else ["blocked", "working", "done", "idle"].forEach(s => {
        const g = list.filter(a => shown(a) === s).sort((x, y) => recency(y) - recency(x));
        if (!g.length) return;
        h += '<div class="section-h" data-k="h-' + s + '"><span>' + ST[s] + '</span>' + (s === "done" ? '<button type="button" data-clear>Als gesehen markieren</button>' : "") + '</div><div class="list" data-k="l-' + s + '">' + g.map(a => cardHTML(a)).join("") + '</div>';
      });
      if (!all.length) h += '<div class="empty">' + (q || state.filter ? 'Kein Agent passt.' : "Gerade läuft kein Agent. Starte einen mit dem Plus.") + '</div>';
      h += tsearchHTML();
    }
    // Nur Geändertes neu: unveränderte Karten bleiben dieselben Elemente (Fokus, Bilder, keine Arbeit für i18n)
    keepFocus($("#listBody"), () => morph($("#listBody"), h));
  }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { byId, canFav, favBtn, isFav, projDir, projName, shellById, shown, sleepers, toggleFav, waitMs });
})();
