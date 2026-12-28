// herdr App, Teil overview.js. Git-Stand für die Projektliste (list.js): Branch, Änderungen, Ahead/Behind, letzter Commit,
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
  H.share({ ovEnsure, ovCleanHTML, ovStatusHTML, ovWorktrees });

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

  const home = p => String(p || "").replace(/^\/home\/[^/]+/, "~");
  const base = p => String(p || "").split("/").pop();
  const CI = { ok: '<span class="cic ok" aria-label="Erfolgreich">✓</span>', fail: '<span class="cic bad" aria-label="Fehlgeschlagen">✕</span>', run: '<span class="cic run" aria-label="Läuft"></span>', none: "" };
  const link = (u, inner) => webUrl(u) ? '<a href="' + esc(webUrl(u)) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>' : inner;
  const orphans = () => data ? data.projects.flatMap(p => p.worktrees.filter(w => w.orphan).map(w => ({ project: p.name, dir: w.dir }))) : [];

  function agentsHTML(ids) {
    const list = ids.map(id => H.byId(id)).filter(Boolean);
    if (!list.length) return "";
    return '<div class="ovagents">' + list.map(a => '<button type="button" class="ovagent" data-ov-agent="' + esc(a.id) + '"><span class="dot ' + esc(a.status || "idle") + '"></span><span data-noi18n>' + esc(a.title || a.project) + '</span></button>').join("") + '</div>';
  }
  function prsHTML(p) {
    if (!prs) return '<div class="ovline muted">PRs werden geladen …</div>';
    if (!prs.gh) return "";
    const r = prs.projects && prs.projects[p.name];
    if (!r) return prs.error ? '<div class="ovline warn" data-noi18n>' + esc(prs.error) + '</div>' : "";
    if (r.none) return "";
    if (r.error) return '<div class="ovline warn"><span>GitHub: </span><span data-noi18n>' + esc(r.error) + '</span></div>';
    if (!r.prs.length) return '<div class="ovline muted">Keine offenen PRs</div>';
    return '<div class="ovprs">' + r.prs.map(x => '<div class="ovpr">' + CI[x.ci] + link(x.url, '<b data-noi18n>#' + x.number + '</b> <span data-noi18n>' + esc(x.title) + '</span>') + (x.draft ? ' <span class="ovtag">Entwurf</span>' : "") + '</div>').join("") + '</div>';
  }
  const canStart = w => !w.missing && !!H.projList && H.projList.worktrees.some(x => x.name === base(w.dir));
  function wtHTML(p, w) {
    const tags = [];
    if (w.missing) tags.push('<span class="ovtag warn">Ordner fehlt</span>');
    else {
      tags.push(w.dirty === null ? '<span class="ovtag warn">unbekannt</span>' : w.dirty ? '<span class="ovtag warn">' + esc(PL(w.dirty, "{n} Datei geändert", "{n} Dateien geändert")) + '</span>' : '<span class="ovtag ok">sauber</span>');
      tags.push(w.pushed ? '<span class="ovtag ok">gepusht</span>' : w.upstream ? '<span class="ovtag warn">' + esc(T("{n} ungepusht", { n: w.ahead })) + '</span>' : '<span class="ovtag">ohne Upstream</span>');
      if (w.merged !== null) tags.push(w.merged ? '<span class="ovtag ok">gemergt</span>' : '<span class="ovtag">nicht gemergt</span>');
    }
    if (w.agents.length) tags.push('<span class="ovtag run">Agent läuft</span>');
    if (w.app) tags.push('<span class="ovtag">von der App</span>');
    const why = !w.orphan && w.why && !w.agents.length && w.why !== "Geänderte Dateien" && w.why !== "Nicht gepusht" ? '<div class="ovline muted">' + esc(w.why) + '</div>' : "";
    return '<div class="ovwt' + (w.orphan ? " orphan" : "") + '"><div class="ovwthead"><span class="ovbr" data-noi18n>' + esc(w.branch || T("(losgelöst)")) + '</span><span class="ovdir" data-noi18n>' + esc(home(w.dir)) + '</span></div>' +
      '<div class="ovtags">' + tags.join("") + (w.orphan ? '<button type="button" class="btn small' + (H.armed === "ovclean:" + w.dir ? " armed" : "") + '" data-armkey data-ov-clean="' + esc(p.name) + '" data-ov-dir="' + esc(w.dir) + '"' + (cleaning ? " disabled" : "") + '>Aufräumen</button>' : "") +
      (canStart(w) ? '<button type="button" class="btn small" data-start-in="' + esc(base(w.dir)) + '">Agent darin starten</button>' : "") + '</div>' +
      why + agentsHTML(w.agents) + '</div>';
  }
  const find = name => data && data.projects.find(p => p.name === name);
  const errHTML = () => err ? '<div class="hint" role="alert" data-noi18n>' + esc(T("Übersicht nicht geladen: {fehler}", { fehler: I18N.tr(err) })) + '</div><div class="btnrow"><button type="button" class="btn small" data-ov-reload>Neu laden</button></div>' : "";
  // Kopf eines Projekts: Branch, Änderungen, Stand zum Server, letzter Commit und offene PRs. Leer ohne Git
  function ovStatusHTML(name) {
    const p = find(name); if (!p) return errHTML();
    const meta = [];
    if (p.dirty) meta.push(PL(p.dirty, "{n} Datei geändert", "{n} Dateien geändert"));
    if (p.upstream) { if (p.ahead) meta.push("↑" + p.ahead); if (p.behind) meta.push("↓" + p.behind); }
    else if (p.branch) meta.push(T("ohne Upstream"));
    if (p.last) meta.push(T("letzter Commit {wann}", { wann: ago(p.last) }));
    return '<section class="ovproj"><div class="ovhead"><div class="ovname">' + (p.branch ? '<span class="ovbr" data-noi18n>' + esc(p.branch) + '</span>' : "") +
      (meta.length ? '<span class="ovline muted" data-noi18n>' + esc(meta.join(" · ")) + '</span>' : "") + '</div><button type="button" class="btn small" data-ov-reload' + (loading ? " disabled" : "") + '>Neu laden</button></div>' +
      (p.error ? '<div class="ovline warn" data-noi18n>' + esc(p.error) + '</div>' : "") + prsHTML(p) + '</section>' + errHTML();
  }
  // Worktrees eines Projekts außer denen in skip (Ordnernamen, die Liste zeigt sie selbst), dazu ihre Namen
  function ovWorktrees(name, skip) {
    const p = find(name); if (!p) return { html: "", names: [] };
    const l = p.worktrees.filter(w => !w.main && !skip.includes(base(w.dir)));
    return { names: l.map(w => base(w.dir)), html: l.length ? '<div class="ovproj">' + l.map(w => wtHTML(p, w)).join("") + '</div>' : "" };
  }
  // Über der Projektliste, nur wenn es verwaiste Worktrees gibt
  function ovCleanHTML() {
    const n = orphans().length;
    return n ? '<div class="ovtop"><span class="muted" data-noi18n>' + esc(PL(n, "{n} verwaister Worktree", "{n} verwaiste Worktrees")) + '</span><span class="ovgap"></span><button type="button" class="btn small' + (H.armed === "ovclean:*" ? " armed" : "") + '" data-armkey data-ov-clean-all' + (cleaning ? " disabled" : "") + '>Alle aufräumen</button></div>' : "";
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
    if (t.hasAttribute("data-ov-reload")) { loadOverview(true); paint(); return; }
    const items = t.hasAttribute("data-ov-clean-all") ? orphans() : [{ project: t.dataset.ovClean, dir: t.dataset.ovDir }];
    if (!items.length) return;
    // Zweimal tippen statt Rückfrage (events.js, twice). Vor dem Entfernen prüft der Server noch einmal, dass nichts
    // geändert oder ungepusht ist; den Branch löscht er nur, wenn er schon im Hauptzweig steckt.
    const all = t.hasAttribute("data-ov-clean-all");
    if (H.twice(t, all ? "ovclean:*" : "ovclean:" + t.dataset.ovDir, all ? T("Nochmal tippen: {n} verwaiste Worktrees aufräumen", { n: items.length }) : T("Nochmal tippen: {name} aufräumen", { name: base(items[0].dir) }))) clean(items);
  }, true);
})();
