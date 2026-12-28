// herdr App, Teil overview.js. Git-Stand für Projektliste und Projektseite (projekte.js): Branch, Änderungen, Ahead/Behind, letzter Commit,
// offene PRs mit CI und die Worktrees eines Projekts, dazu das Aufräumen der verwaisten, einzeln oder alle zusammen.
// Grunddaten kommen sofort (/api/overview), die PRs von GitHub danach (/api/overview/prs).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { API, esc, state, T, PL, webUrl } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const ago = (...a) => H.ago(...a);
  const renderList = (...a) => H.renderList(...a);
  const toast = (...a) => H.toast(...a);
  H.share({ ovBusy, ovClean: clean, ovCleanBtn, ovEnsure, ovErrHTML, ovHead, ovOrphans, ovPrsHTML, ovReload, ovRow, ovWorktrees });

  let data = null, prs = null, err = "", loading = false, cleaning = false;
  const paint = () => { if (state.list === "projects") renderList(); };
  // Beim Anzeigen laden und nach einer Minute auffrischen (auch nach einem Fehler, sonst fragte jedes Neuzeichnen wieder)
  let triedAt = 0;
  function ovEnsure() { if (!loading && Date.now() - triedAt > 60_000) loadOverview(); }

  async function loadOverview(fresh) {
    if (loading) return;
    loading = true; triedAt = Date.now(); if (fresh) err = "";
    try { data = await API.get("/api/overview"); err = ""; } catch (e) { err = e.message || "Übersicht ging nicht"; }
    loading = false; paint();
    // PRs danach: brauchen Netz, kommen getrennt
    try { prs = await API.get("/api/overview/prs" + (fresh ? "?fresh=1" : "")); } catch (e) { prs = { gh: true, error: e.message, projects: {} }; }
    paint();
  }

  const base = p => String(p || "").split("/").pop();
  const CI = { ok: '<span class="cic ok" aria-label="Erfolgreich">✓</span>', fail: '<span class="cic bad" aria-label="Fehlgeschlagen">✕</span>', run: '<span class="cic run" aria-label="Läuft"></span>', none: "" };
  const link = (u, inner) => webUrl(u) ? '<a href="' + esc(webUrl(u)) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>' : inner;
  // Verwaiste Worktrees, eines Projekts oder aller
  function ovOrphans(name) { return data ? data.projects.filter(p => !name || p.name === name).flatMap(p => p.worktrees.filter(w => w.orphan).map(w => ({ project: p.name, dir: w.dir }))) : []; }

  function agentsHTML(ids) {
    const list = ids.map(id => H.byId(id)).filter(Boolean);
    if (!list.length) return "";
    return '<div class="ovagents wtmore">' + list.map(a => '<button type="button" class="ovagent" data-ov-agent="' + esc(a.id) + '"><span class="dot ' + esc(a.status || "idle") + '"></span><span data-noi18n>' + esc(a.title || a.project) + '</span></button>').join("") + '</div>';
  }
  const find = name => data && data.projects.find(p => p.name === name);
  // Offene PRs eines Projekts: { n: Anzahl (null: noch unbekannt), html }, null ohne GitHub
  function ovPrsHTML(name) {
    if (!find(name) || (prs && !prs.gh)) return null;
    if (!prs) return { n: null, html: '<div class="ovline muted">PRs werden geladen …</div>' };
    const r = prs.projects && prs.projects[name];
    if (!r) return prs.error ? { n: null, html: '<div class="ovline warn" data-noi18n>' + esc(prs.error) + '</div>' } : null;
    if (r.none) return null;
    if (r.error) return { n: null, html: '<div class="ovline warn"><span>GitHub: </span><span data-noi18n>' + esc(r.error) + '</span></div>' };
    if (!r.prs.length) return { n: 0, html: '<div class="ovline muted">Keine offenen PRs</div>' };
    return { n: r.prs.length, html: '<div class="ovprs">' + r.prs.map(x => '<div class="ovpr">' + (CI[x.ci] || '<span class="cic"></span>') + '<div class="ovprt">' + link(x.url, '<b data-noi18n>#' + x.number + '</b> <span data-noi18n>' + esc(x.title) + '</span>') +
      '<span class="ovbr" data-noi18n>' + esc(x.branch || "") + '</span></div>' + (x.draft ? '<span class="ovtag">Entwurf</span>' : "") + '</div>').join("") + '</div>' };
  }
  function ovBusy() { return loading; }
  function ovReload() { loadOverview(true); paint(); }
  function ovErrHTML() { return err ? '<div class="hint" role="alert" data-noi18n>' + esc(T("Übersicht nicht geladen: {fehler}", { fehler: I18N.tr(err) })) + '</div><div class="btnrow"><button type="button" class="btn small" data-ov-reload>Neu laden</button></div>' : ""; }
  // Kopf der Projektseite: Branch, Änderungen, Stand zum Server, letzter Commit. null ohne Git oder solange er lädt
  function ovHead(name) {
    const p = find(name); if (!p) return null;
    const meta = [];
    if (p.dirty) meta.push(PL(p.dirty, "{n} Datei geändert", "{n} Dateien geändert"));
    if (p.upstream) { if (p.ahead) meta.push("↑" + p.ahead); if (p.behind) meta.push("↓" + p.behind); }
    else if (p.branch) meta.push(T("ohne Upstream"));
    if (p.last) meta.push(T("letzter Commit {wann}", { wann: ago(p.last) }));
    return { branch: p.branch, meta, error: p.error };
  }
  // Kurzstand für die Zeile in der Projektliste (Text), leer solange er lädt
  function ovRow(name) {
    if (!data) return "";
    const p = find(name); if (!p) return T("ohne Git");
    if (p.error) return p.error;
    const r = prs && prs.projects && prs.projects[name], n = r && r.prs ? r.prs.length : 0, l = [];
    if (p.dirty) l.push(T("{n} geändert", { n: p.dirty }));
    if (p.upstream) { const s = [p.ahead ? "↑" + p.ahead : "", p.behind ? "↓" + p.behind : ""].filter(Boolean).join(" "); if (s) l.push(s); }
    else if (p.branch) l.push(T("ohne Upstream"));
    if (!l.length) l.push(T("sauber"));
    if (n) l.push(PL(n, "{n} PR", "{n} PRs"));
    return l.join(" · ");
  }
  // Worktrees eines Projekts außer dem Hauptordner: Daten für die Zeile, Stand als Marken (tags), Grund und Agents (more)
  function ovWorktrees(name) {
    const p = find(name);
    return !p ? [] : p.worktrees.filter(w => !w.main).map(w => {
      const tags = [];
      if (w.missing) tags.push('<span class="ovtag warn">' + esc(T("Ordner fehlt")) + '</span>');
      else {
        tags.push(w.dirty === null ? '<span class="ovtag warn">' + esc(T("unbekannt")) + '</span>' : w.dirty ? '<span class="ovtag warn">' + esc(PL(w.dirty, "{n} Datei geändert", "{n} Dateien geändert")) + '</span>' : '<span class="ovtag ok">' + esc(T("sauber")) + '</span>');
        tags.push(w.pushed ? '<span class="ovtag ok">' + esc(T("gepusht")) + '</span>' : w.upstream ? '<span class="ovtag warn">' + esc(T("{n} ungepusht", { n: w.ahead })) + '</span>' : '<span class="ovtag">' + esc(T("ohne Upstream")) + '</span>');
        if (w.merged !== null) tags.push(w.merged ? '<span class="ovtag ok">' + esc(T("gemergt")) + '</span>' : '<span class="ovtag">' + esc(T("nicht gemergt")) + '</span>');
      }
      if (w.agents.length) tags.push('<span class="ovtag run">' + esc(T("Agent läuft")) + '</span>');
      if (w.app) tags.push('<span class="ovtag">' + esc(T("von der App")) + '</span>');
      const why = !w.orphan && w.why && !w.agents.length && w.why !== "Geänderte Dateien" && w.why !== "Nicht gepusht" ? '<div class="ovline muted wtmore">' + esc(T(w.why)) + '</div>' : "";
      return { project: p.name, name: base(w.dir), dir: w.dir, branch: w.branch, missing: w.missing, orphan: w.orphan, tags: tags.join(""), more: why + agentsHTML(w.agents) };
    });
  }
  // Aufräumen: ein Worktree (w.dir) oder alle verwaisten des Projekts
  function ovCleanBtn(w) {
    const k = w.dir ? "ovclean:" + w.dir : "ovclean:*" + w.project;
    return '<button type="button" class="btn small' + (H.armed === k ? " armed" : "") + '" data-armkey ' + (w.dir ? 'data-ov-clean="' + esc(w.project) + '" data-ov-dir="' + esc(w.dir) + '"' : 'data-ov-clean-all="' + esc(w.project) + '"') + (cleaning ? " disabled" : "") + '>' + esc(T(w.dir ? "Aufräumen" : "Alle aufräumen")) + '</button>';
  }

  async function clean(items) {
    if (cleaning) return;
    cleaning = true; paint();
    try {
      const r = await API.post("/api/overview/cleanup", { items });
      const ok = r.results.filter(x => x.ok).length, bad = r.results.filter(x => !x.ok);
      if (bad.length) toast(T("{ok} aufgeräumt, {n} nicht: {grund}", { ok, n: bad.length, grund: bad.map(x => base(x.dir) + " (" + I18N.tr(x.error || "") + ")").join(", ") }));
      else toast(PL(ok, "{n} Worktree aufgeräumt", "{n} Worktrees aufgeräumt"));
    } catch (e) { toast(e.message); }
    cleaning = false;
    await loadOverview();
  }

  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-ov-agent], [data-ov-clean], [data-ov-clean-all], [data-ov-reload]");
    if (!t) return;
    e.stopPropagation();
    if (t.dataset.ovAgent) { H.openAgent(t.dataset.ovAgent); return; }
    if (t.hasAttribute("data-ov-reload")) { ovReload(); return; }
    const items = t.hasAttribute("data-ov-clean-all") ? ovOrphans(t.dataset.ovCleanAll) : [{ project: t.dataset.ovClean, dir: t.dataset.ovDir }];
    if (!items.length) return;
    // Zweimal tippen statt Rückfrage (events.js, twice). Vor dem Entfernen prüft der Server noch einmal, dass nichts
    // geändert oder ungepusht ist; den Branch löscht er nur, wenn er schon im Hauptzweig steckt.
    const all = t.hasAttribute("data-ov-clean-all");
    if (H.twice(t, all ? "ovclean:*" + t.dataset.ovCleanAll : "ovclean:" + t.dataset.ovDir, all ? T("Nochmal tippen: {n} verwaiste Worktrees aufräumen", { n: items.length }) : T("Nochmal tippen: {name} aufräumen", { name: base(items[0].dir) }))) clean(items);
  }, true);
})();
