// herdr App, Teil git.js. Änderungen und Git: Review mit Zeilenkommentaren, Git-Ansicht, Commit, Vorlagen (Snippets).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, act, ago, API, byId, CHEV, diffBody, diffMode, esc, home, PL, state, store, T, toast,
    webUrl } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const closeSheet = (...a) => H.closeSheet(...a);
  const loadFeed = (...a) => H.loadFeed(...a);
  const renderMain = (...a) => H.renderMain(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ gitCommitSend, gitCommitSheet, gitHTML, loadDiff, loadGit, pruneReviews, reviewBarHTML, reviewSave,
    reviewSend, saveReviews, snipClick });
  // Review mit Zeilenkommentaren: pro Agent gesammelt (auch über Dateien und Neustarts der App), bis zum Senden
  // Eintrag: { id, f: Datei, k: "+" | "-" | " ", n: Zeilennummer (neuer Stand, bei "-" alter Stand), line: Inhalt, text,
  // home: fester Ordner des Agents, at: angelegt }. Die Pane-ID allein reicht nicht: ein neuer Agent kann dieselbe bekommen.
  const RV_LINE = 500, RV_TEXT = 4000, RV_MAX = 200, RV_KEEP = 7 * 86_400_000;
  const reviews = (() => { const r = store.get("reviews", {}); return r && typeof r === "object" && !Array.isArray(r) ? r : {}; })();
  // Fester Ordner der Pane (cwd wandert mit dem laufenden Befehl); ältere Server kennen nur cwd
  const paneHome = a => (a && (a.home || a.cwd)) || "";
  const reviewOf = id => { const a = id && byId(id), h = paneHome(a); return a && h && Array.isArray(reviews[id]) ? reviews[id].filter(c => c.home === h) : []; };
  const reviewCount = () => Object.values(reviews).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);
  const relPath = (a, f) => { const h = paneHome(a); return h && f.startsWith(h + "/") ? f.slice(h.length + 1) : home(f); };
  // list: die Kommentare, die zum jetzigen Agent der Pane gehören; die übrigen Einträge der Pane bleiben unberührt
  function saveReviews(id, list) {
    const h = paneHome(byId(id));
    const rest = (Array.isArray(reviews[id]) ? reviews[id] : []).filter(c => c.home !== h);
    const all = rest.concat(list);
    if (all.length) reviews[id] = all; else delete reviews[id];
    store.set("reviews", reviews);
  }
  // Bei jedem Zustand: Kommentare an Panes, auf denen jetzt ein Agent mit anderem Ordner läuft, verwerfen.
  // Panes ohne Agent nur nach 7 Tagen, und nie bei leerem Zustand oder ohne Verbindung zu herdr.
  function pruneReviews(next) {
    if (!next || next.ok === false || !Array.isArray(next.agents) || !next.agents.length) return;
    let changed = false;
    for (const id of Object.keys(reviews)) {
      const list = Array.isArray(reviews[id]) ? reviews[id] : [];
      const a = next.agents.find(x => x.id === id), h = paneHome(a);
      // Einträge einer älteren App ohne Ordner gehören dem Agent, der jetzt auf der Pane läuft
      if (h) list.forEach(c => { if (!c.home) { c.home = h; changed = true; } });
      const keep = list.filter(c => c && (h ? c.home === h : Date.now() - (Number(c.at) || Date.now()) < RV_KEEP));
      if (keep.length !== list.length || !Array.isArray(reviews[id])) changed = true;
      if (keep.length) reviews[id] = keep; else delete reviews[id];
    }
    if (changed) store.set("reviews", reviews);
  }
  function reviewBarHTML(a) {
    const list = reviewOf(a.id);
    if (!list.length) return "";
    return '<div class="rvbar"><div class="rvhint">' + esc(PL(list.length, "{n} Kommentar zu Zeilen", "{n} Kommentare zu Zeilen")) + '</div>' +
      (H.zmListHTML ? H.zmListHTML(a, list) : "") +
      '<div class="btnrow"><button type="button" class="btn primary" data-rv-send>' + esc(T("Review senden ({n})", { n: list.length })) + '</button><button type="button" class="btn ghost' + (H.armed === "rvclear:" + a.id ? " armed" : "") + '" data-armkey data-rv-clear>Alle verwerfen</button></div></div>';
  }
  // Nachricht an den Agent: je Kommentar Ort, die Diff-Zeile als Zitat und der Kommentar
  function reviewText(list) {
    const { marked, markT } = H;
    const loc = c => !c.n ? marked({ n: "datei", x: c.f }) : c.k === "-" ? markT("{datei}, entfernte Zeile {zeile} (alter Stand)", { datei: c.f, zeile: String(c.n) }) : marked({ n: "datei", x: c.f }, ":", { n: "zeile", x: String(c.n) });
    // Kommentare aus der Zweitmeinung (zweitmeinung.js): mit Prüfer und Schwere, die Gesamteinschätzung ohne Ort
    const who = c => c.by && H.zmTag ? "[" + T("Zweitmeinung") + " " + H.zmTag(c) + "] " : "";
    const head = c => !c.f && c.by ? T("Gesamteinschätzung") : loc(c);
    return marked(T("Review deiner Änderungen:"), "\n\n", H.joinMarked(list.map(c => marked(head(c), ...(c.line || c.n ? ["\n> ", { n: "codezeile", x: (c.k === " " ? "" : c.k) + c.line }] : []), "\n", who(c), { n: "kommentar", x: c.text })), "\n\n"), "\n\n", T("Bitte arbeite die Punkte ab."));
  }
  let rvTarget = null;
  function reviewSheet(t) {
    rvTarget = { agent: state.agent, f: t.dataset.rvf, k: t.dataset.rvk, n: t.dataset.rvn ? Number(t.dataset.rvn) : null, line: t.dataset.rvl };
    const where = rvTarget.n ? (rvTarget.k === "-" ? T("{datei}, entfernte Zeile {zeile} (alter Stand)", { datei: rvTarget.f, zeile: String(rvTarget.n) }) : rvTarget.f + ":" + rvTarget.n) : rvTarget.f;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Kommentar zur Zeile"><div class="grab"></div><h2>Kommentar zur Zeile</h2>' +
      '<div class="hint" data-noi18n><code>' + esc(where) + '</code></div>' +
      '<pre class="rvline" data-noi18n>' + esc((rvTarget.k === " " ? " " : rvTarget.k) + rvTarget.line) + '</pre>' +
      '<div class="field"><label for="rvText">Kommentar</label><textarea id="rvText" rows="3" maxlength="4000" placeholder="Was soll der Agent hier ändern?"></textarea>' + H.dictBtn("rvText") + '</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-rv-save style="flex:1">Merken</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
    const ta = $("#rvText"); if (ta) try { ta.focus(); } catch (_) {}
  }
  function reviewSave() {
    const ta = $("#rvText"), r = rvTarget; if (!ta || !r) return;
    const text = ta.value.trim().slice(0, RV_TEXT), h = paneHome(byId(r.agent));
    if (!text) { toast("Bitte einen Kommentar eintippen"); return; }
    if (!h) { rvTarget = null; closeSheet(); return; }
    if (reviewCount() >= RV_MAX) { toast("Höchstens 200 Kommentare, bitte erst senden oder verwerfen"); return; }
    saveReviews(r.agent, reviewOf(r.agent).concat([{ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), f: r.f, k: r.k, n: r.n, line: String(r.line || "").slice(0, RV_LINE), text, home: h, at: Date.now() }]));
    rvTarget = null; closeSheet(); renderMain();
  }
  function reviewSend() {
    const id = state.agent, list = reviewOf(id); if (!id || !list.length) return;
    H.promptAgent(id, H.markedBody(reviewText(list)), "Review gesendet")
      .then(() => { saveReviews(id, reviewOf(id).filter(c => !list.includes(c))); state.view = "chat"; renderMain(); loadFeed(id); }).catch(() => {});
  }
  // Tippen auf eine Diff-Zeile im Tab Änderungen: Kommentar dazu (nicht beim Markieren von Text)
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest(".changes [data-rvk]");
    if (!t || e.target.closest("button, a")) return;
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed && String(sel).trim()) return;
    reviewSheet(t);
  });
  // Git-Stand des Agent-Ordners (Tab Änderungen): Branch, Push, PR mit CI, geänderte Dateien mit Diff, letzte Commits
  const gits = {};          // pane -> Antwort von /git oder { error }
  const gdiff = {};         // pane + "\0" + Pfad -> { lines, more, binary } | "load" | { error }
  const gitAt = {};
  const BRANCH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="7" r="2.2"/><path d="M6 7.2v9.6M18 9.2c0 5-7 4-11.2 7.8"/></svg>';
  const PR_STATE = { OPEN: "offen", MERGED: "gemergt", CLOSED: "geschlossen" };
  const KIND_CLS = { neu: "add", unverfolgt: "add", "gelöscht": "del", konflikt: "warn" };
  const COMMIT_PROMPT = "Bitte committe die aktuellen Änderungen in sinnvollen Commits mit passenden Commit-Nachrichten. Noch nicht pushen.";
  const PR_PROMPT = "Bitte pushe den aktuellen Branch und erstelle mit gh einen Pull Request mit passendem Titel und kurzer Beschreibung.";
  async function loadGit(id, force) {
    if (!force && gitAt[id] && Date.now() - gitAt[id] < 3000) return;
    gitAt[id] = Date.now();
    try { gits[id] = await API.get("/api/agents/" + H.enc(id) + "/git"); } catch (e) { gits[id] = { error: e.message || "Git ging nicht" }; }
    const g = gits[id];
    // Offene Diffs nachladen, verschwundene Dateien zuklappen
    Object.keys(gdiff).filter(k => k.startsWith(id + "\0")).forEach(k => {
      const path = k.slice(id.length + 1);
      if (!g.repo || !g.status.files.some(f => f.path === path)) delete gdiff[k];
      else if (force) loadDiff(id, path, true);
    });
    if (state.agent === id && state.view === "changes") renderMain();
    if (state.agent === id && state.view === "files" && window.HerdrFiles) HerdrFiles.repaintMarks(id);
  }
  async function loadDiff(id, path, quiet) {
    const k = id + "\0" + path;
    if (!quiet) { gdiff[k] = "load"; renderMain(); }
    let d;
    try { d = await API.get("/api/agents/" + H.enc(id) + "/git/diff?path=" + H.enc(path)); } catch (e) { d = { error: e.message }; }
    // Inzwischen zugeklappt: nicht wieder aufklappen
    if (!(k in gdiff)) return;
    gdiff[k] = d;
    if (state.agent === id && state.view === "changes") renderMain();
  }
  function gdiffHTML(d, path) {
    if (d === "load") return '<div class="loading">Lade Diff …</div>';
    if (d.error) return '<div class="hint gdpad" data-noi18n>' + esc(T(d.error)) + '</div>';
    if (d.binary) return '<div class="hint gdpad">Binärdatei, kein Text-Diff.</div>';
    if (!d.lines.length) return '<div class="hint gdpad">Keine Unterschiede im Inhalt (nur Rechte oder Leerzeichen).</div>';
    return diffBody(d.lines, diffMode(), path) +
      (d.more ? '<div class="hint gdpad">' + esc(PL(d.more, "… und {n} weitere Zeile", "… und {n} weitere Zeilen")) + '</div>' : "");
  }
  function gitHTML(a) {
    const g = gits[a.id];
    if (!g) return '<div class="gitcard"><div class="loading">Lade Git …</div></div>';
    if (g.error) return '<div class="gitcard"><div class="hint" role="alert" data-noi18n>' + esc(I18N.tr(g.error)) + '</div><div class="btnrow"><button type="button" class="btn" data-git-reload>Neu laden</button></div></div>';
    if (!g.repo) return '<div class="gitcard"><div class="hint" data-noi18n>' + esc(T("Kein Git-Repository in {ordner}.", { ordner: home(paneHome(a)) })) + '</div></div>';
    const s = g.status, pr = g.pr, ck = pr ? pr.checks : [];
    const canPush = !!s.branch && !s.behind && (s.upstream ? s.ahead > 0 : g.commits.length > 0);
    const cnt = st => ck.filter(c => c.state === st).length;
    let h = '<div class="gitcard"><div class="ghead"><span class="branch">' + BRANCH_SVG + '<b' + (s.branch ? " data-noi18n" : "") + '>' + esc(s.branch || "kein Branch") + '</b></span>' +
      (s.upstream ? (s.ahead ? '<span class="pill working">' + esc(T("{n} zum Pushen", { n: Number(s.ahead) })) + '</span>' : "") + (s.behind ? '<span class="pill blocked">' + esc(T("{n} hinterher", { n: Number(s.behind) })) + '</span>' : "") + (!s.ahead && !s.behind ? '<span class="pill done" data-noi18n>' + esc(T("aktuell")) + '</span>' : "")
        : '<span class="pill">ohne Upstream</span>') +
      '<button type="button" class="iconbtn greload" data-git-reload title="Neu laden"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button></div>';
    if (pr) h += (webUrl(pr.url) ? '<a class="prrow" href="' + esc(webUrl(pr.url)) + '" target="_blank" rel="noopener noreferrer">' : '<div class="prrow">') + '<span class="prn">#' + esc(pr.number) + '</span><span class="prt">' + esc(pr.title) + '</span>' +
      '<span class="pill' + (pr.state === "OPEN" ? " working" : pr.state === "MERGED" ? " done" : "") + '">' + esc(T(PR_STATE[pr.state] || pr.state) + (pr.draft ? " · " + T("Entwurf") : "")) + '</span>' +
      (ck.length ? '<span class="checks" title="CI-Checks">' + (cnt("fail") ? '<span class="cf">✗ ' + cnt("fail") + '</span>' : "") + (cnt("run") ? '<span class="cr">● ' + cnt("run") + '</span>' : "") + (cnt("ok") ? '<span class="co">✓ ' + cnt("ok") + '</span>' : "") + '</span>' : "") + (webUrl(pr.url) ? '</a>' : '</div>');
    const btns = [];
    if (s.files.length) btns.push('<button type="button" class="btn" data-git-commit>Commit lassen</button>', '<button type="button" class="btn" data-git-selfcommit>Selbst committen</button>');
    if (canPush) btns.push('<button type="button" class="btn primary" data-git-push>Push' + (s.upstream ? " (" + Number(s.ahead) + ")" : "") + '</button>');
    if (g.gh && !pr && s.branch && !/^(main|master)$/.test(s.branch)) btns.push('<button type="button" class="btn" data-git-pr>PR erstellen lassen</button>');
    if (btns.length) h += '<div class="btnrow gbtns">' + btns.join("") + '</div>';
    h += '<div class="gsec">' + esc(s.files.length ? PL(s.files.length, "{n} Datei geändert", "{n} Dateien geändert") : T("Keine offenen Änderungen")) + '</div>';
    h += s.files.map(f => {
      const d = gdiff[a.id + "\0" + f.path];
      return '<div class="gfile' + (d ? " open" : "") + '"><button type="button" data-gfile="' + esc(f.path) + '"><span class="gk ' + (KIND_CLS[f.kind] || "") + '">' + esc(T(f.kind)) + '</span><code>' + esc(f.path) + '</code>' + (f.staged ? '<small>' + esc(T("vorgemerkt")) + '</small>' : "") + CHEV + '</button>' +
        (d ? '<div class="diff gdiff">' + gdiffHTML(d, f.path) + '</div><div class="gdact"><button type="button" class="btn ghost danger' + (H.armed === "gdiscard:" + a.id + "\0" + f.path ? " armed" : "") + '" data-armkey data-gdiscard="' + esc(f.path) + '">Verwerfen</button></div>' : "") + '</div>';
    }).join("");
    if (g.commits.length) h += '<div class="gsec">Letzte Commits</div><div class="gcommits">' + g.commits.map(c => '<div class="gcommit"><code>' + esc(c.hash.slice(0, 7)) + '</code><span data-noi18n>' + esc(c.subject) + '</span><small>' + (c.pushed ? "" : '<b title="Noch nicht gepusht">↑ </b>') + esc(ago(c.at)) + '</small></div>').join("") + '</div>';
    return h + '</div>';
  }
  // Selbst committen: eigene Nachricht, Dateien wählbar (Vorgabe alle). Ohne paths committet der Server alles Geänderte.
  let gcBusy = false;
  function gitCommitSheet(id) {
    const g = gits[id]; if (!g || !g.repo) return;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter gcsheet" role="dialog" aria-label="Selbst committen"><div class="grab"></div><h2>Selbst committen</h2>' +
      '<div class="hint">Direkt im Repository, ohne den Agent. Hooks laufen wie bei einem normalen Commit.</div>' +
      '<div class="field"><label for="gcMsg">Nachricht</label><textarea id="gcMsg" rows="3" maxlength="2000" placeholder="Was wurde geändert?"></textarea>' + H.dictBtn("gcMsg") + '</div>' +
      '<div class="field" role="group" aria-labelledby="gcFilesL"><label id="gcFilesL">Dateien</label><div class="gcfiles">' +
        g.status.files.map(f => '<label class="gcf"><input type="checkbox" data-gc-path="' + esc(f.path) + '" checked><span class="gk ' + (KIND_CLS[f.kind] || "") + '">' + esc(T(f.kind)) + '</span><code data-noi18n>' + esc(f.path) + '</code></label>').join("") +
      '</div></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-gc-send style="flex:1">Committen</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
  }
  async function gitCommitSend(btn) {
    const id = state.agent; if (!id || gcBusy) return;
    const msg = $("#gcMsg").value.trim();
    if (!msg) { toast("Bitte eine Nachricht für den Commit angeben"); return; }
    const all = [...document.querySelectorAll("#sheetHost [data-gc-path]")], on = all.filter(b => b.checked);
    if (!on.length) { toast("Keine Datei gewählt"); return; }
    const body = { message: msg };
    if (on.length < all.length) body.paths = on.map(b => b.dataset.gcPath);
    gcBusy = true; btn.disabled = true; btn.textContent = T("Committe …");
    try {
      await API.post("/api/agents/" + H.enc(id) + "/git/commit", body);
      closeSheet(); toast("Committet");
      loadGit(id, true);
    } catch (e) { toast(e.message || "Commit ging nicht"); if (btn.isConnected) { btn.disabled = false; btn.textContent = T("Committen"); } }
    finally { gcBusy = false; }
  }
  // Vorlagen (Snippets): auf dem Server gespeichert, auf jedem Gerät gleich. Tippen fügt den Text ins Eingabefeld ein,
  // an der Cursorposition, wenn das Feld beim Öffnen den Fokus hatte, sonst hinten an.
  let snips = null, snipErr = "", snipEdit = null, snipAt = null, snipBusy = false;
  document.addEventListener("pointerdown", e => {
    if (!e.target.closest || !e.target.closest("[data-snippets]")) return;
    const ta = $("#msg");
    snipAt = ta && document.activeElement === ta ? [ta.selectionStart, ta.selectionEnd] : null;
  }, true);
  function snipHTML() {
    const e = snipEdit;
    if (e) return '<div class="sheet-wrap" data-close><div class="sheet gutter snsheet" role="dialog" aria-label="Vorlage"><div class="grab"></div><h2>' + (e.id ? "Vorlage bearbeiten" : "Neue Vorlage") + '</h2>' +
      '<div class="field"><label for="snTitle">Titel</label><input id="snTitle" maxlength="60" autocomplete="off" placeholder="Leer: Anfang des Textes" value="' + esc(e.title) + '"></div>' +
      '<div class="field"><label for="snText">Text</label><textarea id="snText" rows="7" maxlength="8000">' + esc(e.text) + '</textarea></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-snip-save style="flex:1">Speichern</button>' + (e.id ? '<button type="button" class="btn danger" data-snip-del>Löschen</button>' : "") + '<button type="button" class="btn" data-snip-back>Zurück</button></div></div></div>';
    const list = snips || [];
    return '<div class="sheet-wrap" data-close><div class="sheet gutter snsheet" role="dialog" aria-label="Vorlagen"><div class="grab"></div><h2>Vorlagen</h2>' +
      (!snips ? (snipErr ? '<div class="hint">' + esc(snipErr) + '</div><div class="btnrow"><button type="button" class="btn" data-snippets>Neu laden</button></div>' : '<div class="loading">Lade …</div>') : !list.length ? '<div class="hint">Noch keine Vorlagen. Häufige Aufträge einmal speichern und dann mit einem Tippen einfügen.</div>'
        : '<div class="snlist">' + list.map(x => '<div class="snrow"><button type="button" class="snuse" data-snip-use="' + esc(x.id) + '"><b data-noi18n>' + esc(x.title) + '</b><small data-noi18n>' + esc(x.text.replace(/\s+/g, " ").slice(0, 140)) + '</small></button>' +
          '<button type="button" class="iconbtn" data-snip-edit="' + esc(x.id) + '" title="Bearbeiten" aria-label="Bearbeiten"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg></button></div>').join("") + '</div>') +
      '<div class="stack">' + (snips ? '<button type="button" class="btn" data-snip-new>+ Neue Vorlage</button><button type="button" class="btn" data-snip-draft>Entwurf als Vorlage speichern</button>' : "") + '<button type="button" class="btn" data-close-btn>Schließen</button></div></div></div>';
  }
  // Nur neu zeichnen, solange das Sheet offen ist (eine späte Antwort öffnet es nicht wieder)
  const paintSnips = force => { const h = $("#sheetHost"); if (force || h.querySelector(".snsheet")) h.innerHTML = snipHTML(); };
  function openSnippets() {
    snipEdit = null; snipErr = ""; paintSnips(true);
    // Ohne geladene Liste kein Speichern: der Server ersetzt immer die ganze Liste, die übrigen Vorlagen wären weg
    API.get("/api/snippets").then(r => { snips = r.snippets || []; if (!snipEdit) paintSnips(); }).catch(e => { snipErr = e.message || "Fehler"; toast(snipErr); if (!snipEdit) paintSnips(); });
  }
  function snipInsert(text) {
    const ta = $("#msg"); if (!ta) return;
    const v = ta.value, at = snipAt;
    let pos;
    if (at) { ta.value = v.slice(0, at[0]) + text + v.slice(at[1]); pos = at[0] + text.length; }
    else { ta.value = v.trim() ? v.replace(/\s+$/, "") + "\n" + text : text; pos = ta.value.length; }
    snipAt = null;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    try { ta.focus(); ta.setSelectionRange(pos, pos); } catch (_) {}
  }
  async function snipSave(list, okText) {
    if (snipBusy || !snips) return false;
    snipBusy = true;
    try { snips = (await API.put("/api/snippets", { snippets: list })).snippets || []; if (okText) toast(okText); return true; }
    catch (e) { toast(e.message || "Speichern ging nicht"); return false; }
    finally { snipBusy = false; }
  }
  function snipClick(t) {
    if (t.hasAttribute("data-snippets")) { openSnippets(); return true; }
    if (t.dataset.snipUse) { const x = (snips || []).find(y => y.id === t.dataset.snipUse); closeSheet(); if (x) snipInsert(x.text); return true; }
    if (t.dataset.snipEdit) { const x = (snips || []).find(y => y.id === t.dataset.snipEdit); if (x) { snipEdit = { ...x }; paintSnips(); } return true; }
    if (t.hasAttribute("data-snip-new")) { snipEdit = { id: "", title: "", text: "" }; paintSnips(); return true; }
    if (t.hasAttribute("data-snip-draft")) {
      const ta = $("#msg"), v = ta ? ta.value.trim() : "";
      if (!v) { toast("Das Eingabefeld ist leer"); return true; }
      snipEdit = { id: "", title: "", text: v }; paintSnips(); return true;
    }
    if (t.hasAttribute("data-snip-back")) { snipEdit = null; paintSnips(); return true; }
    if (t.hasAttribute("data-snip-save")) {
      const title = $("#snTitle").value.trim(), text = $("#snText").value;
      if (!text.trim()) { toast("Bitte einen Text für die Vorlage angeben"); return true; }
      const cur = snips || [], e = snipEdit;
      const list = e.id ? cur.map(x => x.id === e.id ? { id: x.id, title, text } : x) : [...cur, { id: "n" + Date.now().toString(36), title, text }];
      snipSave(list, "Vorlage gespeichert").then(ok => { if (ok) { snipEdit = null; paintSnips(); } });
      return true;
    }
    if (t.hasAttribute("data-snip-del")) {
      const id = snipEdit && snipEdit.id; if (!id) return true;
      snipSave((snips || []).filter(x => x.id !== id), "Vorlage gelöscht").then(ok => { if (ok) { snipEdit = null; paintSnips(); } });
      return true;
    }
    return false;
  }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { COMMIT_PROMPT, gdiff, gits, paneHome, PR_PROMPT, relPath, reviewOf });
})();
