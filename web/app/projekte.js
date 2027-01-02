// herdr App, Teil projekte.js. Bereich Projekte: links die Liste (Favoriten, Aktiv, ohne Fenster, Archiv), im Hauptbereich die
// Seite eines Projekts mit Agents, Shells und einer Zeile je Branch (Worktree, Agent, PR und CI) (#projects/<name>). Am Handy ist sie die zweite Ebene.
// Offen ist sie, solange im Bereich Projekte weder Agent noch Shell gewählt sind. Den Git-Stand liefert overview.js.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, app, archDirs, canFav, cardHTML, countText, endedHTML, esc, favBtn, favDirs, home, isArch, isDesk, isFav, loadProjList,
    PL, projDir, projName, RANK, recency, rootDir, SHORT, shellHTML, shown, sleepers, STAR_SVG, state, T, TEMP, tempDir, tempNote, textMatch, tileHTML } = H;

  const svg = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const DOTS = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
  const DOWN = svg('<path d="m6 9 6 6 6-6"/>');
  const agentsOf = d => H.S.agents.filter(a => projDir(a) === d);
  const shellsOf = d => H.S.shells.filter(x => projDir(x) === d);
  const leftOf = d => (H.S.worktrees || []).filter(x => x.main === d);
  // Kasten wie in der Agentliste. Die Farbe kennt die App von den Agents des Projekts (gemerkt, falls sie enden), ohne ist er grau
  const colors = {};
  const tile = d => { const a = agentsOf(d).concat(sleepers().filter(x => projDir(x) === d)).find(x => x.projectColor != null); if (a) colors[d] = a.projectColor; return tileHTML({ project: projName(d), projectColor: colors[d] }); };

  // Liste
  const head = (t, n) => '<div class="section-h" data-k="h-' + t + '"><span class="sec-t"><span>' + esc(T(t)) + '</span><b>' + n + '</b></span></div>';
  const fold = (t, n, attr, open) => '<div class="section-h endedh" data-k="h-' + t + '"><button type="button" class="sec-t endedtoggle" ' + attr + ' aria-expanded="' + open + '"><span>' + esc(T(t)) + '</span><b>' + n + '</b>' + DOWN + '</button></div>';
  const rows = l => l.length ? '<div class="spaces">' + l.map(rowHTML).join("") + '</div>' : "";
  // Hervorgehoben: das Projekt der offenen Seite, sonst das des offenen Agents
  function curDir() {
    if (!isDesk()) return "";
    if (projOpen()) return state.project;
    const x = state.shell ? H.shellById(state.shell) : H.byId(state.agent);
    return x ? projDir(x) : "";
  }
  function rowHTML(d) {
    const g = agentsOf(d), sh = shellsOf(d).length, name = projName(d), left = leftOf(d).length, c = {};
    g.forEach(a => { const s = shown(a); c[s] = (c[s] || 0) + 1; });
    const st = ["blocked", "working", "done"].filter(s => c[s]), zz = sleepers().some(x => projDir(x) === d);
    const right = st.length ? st.map(s => '<span class="' + s + '">' + c[s] + " " + esc(T(SHORT[s])) + '</span>').join(" · ")
      : esc(g.length ? T("alle bereit") : sh ? T("nur Shell") : zz ? T("schläft") : isArch(d) ? T("Archiv") : "");
    // Zweite Zeile: Git-Stand (leer, solange er lädt), außerhalb des Projektordners der Pfad
    const git = canFav(d) ? H.ovRow(name) : home(d), wts = !left && !g.length && H.projList ? H.projList.worktrees.filter(w => w.main === name && (H.showArch || !w.archived)).length : 0;
    const sub = [esc(git), sh ? esc(PL(sh, "{n} Shell", "{n} Shells")) : "",
      left ? '<span class="blocked">' + esc(PL(left, "{n} Worktree übrig", "{n} Worktrees übrig")) + '</span>' : wts ? esc(PL(wts, "{n} Worktree", "{n} Worktrees")) : ""].filter(Boolean).join(" · ");
    const dot = g.length ? RANKED.find(s => c[s]) : zz ? "sleep" : "";
    return '<button type="button" class="space' + (g.length ? "" : " dim") + '" data-project="' + esc(d) + '"' + (curDir() === d ? ' aria-current="true"' : "") + ' title="' + esc(home(d) + " · " + countText(g.length, sh)) + '" data-noi18n>' +
      tile(d) + (dot ? '<span class="dot ' + dot + '"></span>' : "") +
      '<span class="nmrow">' + (isFav(d) ? '<span class="favmark" aria-hidden="true">' + STAR_SVG + '</span>' : "") + '<span class="nm">' + esc(name) + '</span></span><span class="n">' + right + '</span><span class="st">' + sub + '</span></button>';
  }
  const RANKED = Object.keys(RANK).sort((a, b) => RANK[a] - RANK[b]);

  // Alle bekannten Ordner nach Gruppen. Mit Fenster, schlafendem Agent oder übrigem Worktree gilt ein Projekt als aktiv,
  // Favoriten stehen immer oben, archivierte nur dann nicht im Archiv, wenn dort ein Agent läuft.
  function groups() {
    const q = state.q.toLowerCase(), rd = rootDir(), pl = H.projList;
    const uniq = l => [...new Set(l.filter(Boolean))];
    const known = uniq([...H.S.agents, ...H.S.shells, ...sleepers()].map(projDir).concat((H.S.worktrees || []).map(x => x.main)));
    const all = uniq(known.concat(favDirs(), archDirs(), pl && rd ? pl.projects.concat(pl.archived).map(n => rd + "/" + n) : []));
    const inArch = d => (isArch(d) || (!!pl && !!rd && pl.archived.some(n => rd + "/" + n === d))) && !agentsOf(d).length;
    const rank = d => { const g = agentsOf(d); return g.length ? Math.min(...g.map(a => RANK[shown(a)])) : shellsOf(d).length ? 8 : 9; };
    const hit = d => !q || d.toLowerCase().includes(q) || agentsOf(d).some(textMatch);
    const r = { fav: [], act: [], rest: [], arch: [] };
    for (const d of all.filter(hit)) r[inArch(d) ? "arch" : isFav(d) ? "fav" : known.includes(d) ? "act" : "rest"].push(d);
    for (const k in r) r[k].sort((x, y) => rank(x) - rank(y) || projName(x).localeCompare(projName(y), "de"));
    return r;
  }
  function projListHTML() {
    loadProjList(); H.ovEnsure();
    const g = groups(), q = !!state.q;
    let h = tempNote();
    if (g.fav.length) h += head("Favoriten", g.fav.length) + rows(g.fav);
    if (g.act.length) h += head("Aktiv", g.act.length) + rows(g.act);
    // Bei einer Suche stehen die Treffer ohne Fenster gleich da
    if (g.rest.length) h += q ? head("Ohne Fenster", g.rest.length) + rows(g.rest) : fold("Ohne Fenster", g.rest.length, "data-show-all", !!H.showAll) + (H.showAll ? rows(g.rest) : "");
    if (g.arch.length) h += fold("Archiv", g.arch.length, "data-show-arch", !!H.showArch) + (H.showArch ? rows(g.arch) : "");
    if (!Object.values(g).some(l => l.length)) h += '<div class="empty" data-noi18n>' + esc(q ? T("Kein Projekt passt zu „{q}“.", { q: state.q }) : T("Keine Projekte.")) + '</div>';
    return h;
  }
  // Knopf neben der Suche: was für alle Projekte gilt. Der Punkt daran meldet verwaiste Worktrees
  function projOpts() {
    const b = $("#projOpts"), n = H.ovOrphans().length; if (!b) return;
    b.hidden = state.list !== "projects";
    b.classList.toggle("note", n > 0);
    const l = T("Listenoptionen") + (n ? ", " + PL(n, "{n} verwaister Worktree", "{n} verwaiste Worktrees") : "");
    if (b.title !== l) { b.title = l; b.setAttribute("aria-label", l); }
  }
  function optItems() {
    const g = groups(), o = H.ovOrphans();
    return [
      { l: T("Neu laden"), act: () => H.ovReload() },
      g.rest.length ? { l: H.showAll ? T("Nur aktive Projekte") : T("Alle Projekte zeigen ({n})", { n: g.rest.length }), act: () => { H.showAll = !H.showAll; H.renderList(); } } : null,
      g.arch.length ? { l: H.showArch ? T("Archiv ausblenden") : T("Archiv anzeigen ({n})", { n: g.arch.length }), act: () => { H.showArch = !H.showArch; H.renderList(); } } : null,
      o.length ? { l: PL(o.length, "{n} verwaisten Worktree aufräumen", "{n} verwaiste Worktrees aufräumen"), sep: true, act: () => H.confirmSheet(PL(o.length, "{n} verwaisten Worktree aufräumen", "{n} verwaiste Worktrees aufräumen"),
        T("Entfernt nur Ordner ohne ungesicherte Arbeit, der Server prüft das vorher noch einmal.") + "\n" + o.map(x => x.dir.split("/").pop()).join(", "), [{ l: T("Aufräumen"), kind: "primary", act: () => H.ovClean(o) }, { l: "Abbrechen" }]) } : null,
    ].filter(Boolean);
  }

  // Seite eines Projekts
  const projOpen = () => state.tab === "projects" && !!state.project && !state.agent && !state.shell;
  function projShow(dir) {
    // Zurück bei den Agents soll wieder derselbe Chat offen sein (nav.js, setTab)
    if (state.agent) state.lastAgent = state.agent;
    state.project = dir; state.agent = null; state.shell = null;
    H.showProjects(); app.dataset.mview = "main";
    H.renderAll(); H.syncHash();
  }
  // Seite zu: am Handy zurück zur Liste, am Rechner steht wieder der Chat da
  function projClose() {
    state.project = null;
    if (isDesk()) H.lastAgentBack(); else app.dataset.mview = "list";
    H.renderAll(); H.syncHash();
  }
  function closeAsk(dir) {
    H.confirmSheet(T("Projekt „{name}“ beenden?", { name: projName(dir) }), "Alle Agents und Shells in diesem Ordner werden beendet.", [
      { l: "Projekt beenden", kind: "danger", act: () => H.closeProject(dir) }, { l: "Abbrechen" }]);
  }
  // Einträge für das Menü der Seite und den Rechtsklick auf eine Zeile
  function projItems(dir, page) {
    const own = canFav(dir);
    return [
      page ? null : { l: "Öffnen", act: () => projShow(dir) },
      own ? { l: isFav(dir) ? "Favorit entfernen" : "Als Favorit merken", act: () => H.toggleFav(dir, !isFav(dir)) } : null,
      page && own ? { l: "Neu laden", act: () => H.ovReload() } : null,
      { l: "Ordner kopieren", act: () => H.copyText(dir) },
      own && projName(dir) !== TEMP ? { l: isArch(dir) ? "Aus dem Archiv holen" : "Archivieren", act: () => H.toggleArch(dir, !isArch(dir)) } : null,
      agentsOf(dir).length || shellsOf(dir).length ? { l: "Projekt beenden", kind: "danger", sep: true, act: () => closeAsk(dir) } : null,
    ].filter(Boolean);
  }

  // Grund, warum ein Worktree der App übrig blieb (Text vom Server)
  const wtReason = s => {
    const m = /^(\d+) (ignorierte )?(Datei|Dateien|Commit|Commits) /.exec(s || "");
    if (!m) return T(s || "");
    if (m[2]) return PL(+m[1], "{n} ignorierte Datei nicht gesichert", "{n} ignorierte Dateien nicht gesichert");
    return m[3].startsWith("Datei") ? PL(+m[1], "{n} Datei geändert", "{n} Dateien geändert") : PL(+m[1], "{n} Commit nicht gepusht", "{n} Commits nicht gepusht");
  };
  // Hauptordner und alle Worktrees eines Projekts in einer Form: übrig gebliebene der App (mit Grund), die mit Git-Stand
  // (overview.js) und, solange der lädt, die übrigen nur mit Ordner und Branch
  function worktrees(dir) {
    const own = canFav(dir), left = leftOf(dir), seen = new Set(left.map(x => x.name));
    const ov = (own ? H.ovWorktrees(projName(dir)) : []).filter(w => w.main || !seen.has(w.name));
    ov.forEach(w => seen.add(w.name));
    const list = own && H.projList ? H.projList.worktrees.filter(w => w.main === projName(dir)) : [], start = new Set(list.map(w => w.name));
    return ov.filter(w => w.main).concat(left.map(x => ({ name: x.name, branch: x.branch, left: true, start: true, tags: '<span class="ovtag warn wtwhy">' + esc(wtReason(x.blocked)) + '</span>' })))
      .concat(ov.filter(w => !w.main).map(w => ({ ...w, start: !w.missing && start.has(w.name) })))
      .concat(list.filter(w => !seen.has(w.name)).map(w => ({ name: w.name, branch: w.branch, start: true, tags: w.archived ? '<span class="ovtag">' + esc(T("Archiv")) + '</span>' : "" })));
  }
  // Je Branch eine Zeile: Worktree (oder Hauptordner), seine Agents und seine offenen PRs. PRs ohne Ordner hier stehen für
  // sich. Agents zählen zum innersten Ordner, in dem sie arbeiten, sofort und nicht erst mit dem nächsten Git-Stand.
  function branches(dir, prs) {
    const l = worktrees(dir).map(w => ({ ...w, ag: [], prs: [] })), names = new Set(l.map(w => w.branch).filter(Boolean));
    const within = (p, d) => p === d || p.startsWith(d + "/");
    for (const a of agentsOf(dir)) {
      const p = a.home || a.cwd || "";
      const w = l.filter(x => within(p, wtPath(x))).sort((x, y) => wtPath(y).length - wtPath(x).length)[0] || l.find(x => (x.agents || []).includes(a.id));
      if (w) w.ag.push(a);
    }
    const alone = [];
    for (const x of prs) {
      // Ein lokaler Branch kann anders heißen als der auf GitHub, dann zählt sein Upstream
      const w = x.fork ? null : l.find(y => y.branch && y.branch === x.branch) || (names.has(x.branch) ? null : l.find(y => y.upstream && y.upstream.replace(/^[^/]+\//, "") === x.branch));
      if (w) w.prs.push(x);
      else { const k = alone.find(y => y.branch === x.branch && !x.fork && !y.fork); if (k) k.prs.push(x); else alone.push({ branch: x.branch, fork: !!x.fork, remote: true, ag: [], prs: [x], tags: "" }); }
    }
    // Oben der Hauptordner, dann wo gearbeitet wird, dann offene PRs; was weg kann, steht unten
    const rank = w => w.main ? 0 : w.ag.length ? 1 : w.prs.length ? 2 : w.orphan ? 4 : 3;
    return l.concat(alone).sort((x, y) => rank(x) - rank(y));
  }
  const wtPath = w => w.dir || rootDir() + "/" + w.name;
  function brAgents(l) {
    const s = [...l].sort((x, y) => RANK[shown(x)] - RANK[shown(y)]), more = s.slice(2);
    return s.slice(0, 2).map(a => { const n = a.title || a.project, t = n + " (" + T(SHORT[shown(a)]) + ")"; return '<button type="button" class="ovagent" data-agent="' + esc(a.id) + '" title="' + esc(t) + '" aria-label="' + esc(t) + '"><span class="dot ' + shown(a) + '"></span><span>' + esc(n) + '</span></button>'; }).join("") +
      (more.length ? '<span class="brnone" title="' + esc(more.map(a => a.title || a.project).join(", ")) + '">+' + more.length + '</span>' : "");
  }
  function brHTML(w) {
    const sub = w.remote ? T(w.fork ? "aus einem Fork" : "ohne lokalen Ordner") : w.main ? T("Hauptordner") : w.branch || w.dir ? w.name : "";
    return '<div class="wtr' + (w.left ? " wtleft" : "") + '"' + (w.remote || w.main ? "" : ' data-wtr="' + esc(w.name) + '"') + ' data-k="b-' + esc(w.remote ? "pr" + w.prs[0].number : w.name) + '" data-noi18n>' +
      '<div class="wtn"' + (w.remote ? "" : ' title="' + esc(home(wtPath(w))) + '"') + '><span class="ovbr">' + esc(w.branch || (w.dir ? T("(losgelöst)") : w.name)) + '</span><span class="ovdir">' + esc(sub) + '</span></div>' +
      '<div class="brmeta"><div class="brag">' + (w.ag.length ? brAgents(w.ag) : '<span class="brnone wide">' + esc(T("kein Agent")) + '</span>') + '</div><div class="ovtags">' + w.tags + '</div><div class="brpr">' + w.prs.map(H.ovPrHTML).join("") + '</div></div><div class="wtb">' +
      (w.orphan ? H.ovCleanBtn(w) : "") + (w.start ? '<button type="button" class="btn small" ' + (w.left ? "data-wt-start" : "data-start-in") + '="' + esc(w.name) + '" title="' + esc(T("Agent darin starten")) + '">' + esc(T("Agent starten")) + '</button>' : "") +
      (w.remote || w.main ? "" : '<button type="button" class="iconbtn" data-wt-menu="' + esc(w.name) + '" aria-haspopup="menu" title="' + esc(T("Mehr")) + '" aria-label="' + esc(T("Mehr")) + '">' + DOTS + '</button>') + '</div>' + (w.more || "") + '</div>';
  }
  function wtItems(name) {
    const w = worktrees(state.project).find(x => !x.main && x.name === name); if (!w) return [];
    return [
      w.start ? { l: "Agent darin starten", act: () => H.openSheet(name) } : null,
      { l: "Ordner kopieren", act: () => H.copyText(wtPath(w)) },
      w.left ? { l: "Trotzdem löschen", kind: "danger", sep: true, act: () => wtDel(w) } : null,
    ].filter(Boolean);
  }
  function wtDel(w) {
    H.confirmSheet(T("Worktree {branch} löschen?", { branch: w.branch }), T("Der Ordner {name} wird entfernt, ungesicherte Änderungen darin gehen verloren. Der Branch bleibt.", { name: w.name }), [
      { l: "Trotzdem löschen", kind: "danger", act: () => H.act(() => H.API.del("/api/worktrees/" + H.enc(w.name), { force: true }), "Worktree gelöscht").catch(() => {}) }, { l: "Abbrechen" }]);
  }

  const sec = (k, title, n, body, extra) => '<section class="psec" data-k="s-' + k + '"><div class="psec-h"><h3>' + esc(title) + '</h3>' + (n == null ? "" : '<b>' + n + '</b>') + (extra || "") + '</div>' + body + '</section>';
  function pageHTML(dir) {
    const own = canFav(dir), name = projName(dir), temp = dir === tempDir();
    loadProjList(); if (own) H.ovEnsure();
    const g = agentsOf(dir).sort((x, y) => RANK[shown(x)] - RANK[shown(y)]).concat(sleepers().filter(x => projDir(x) === dir).sort((x, y) => recency(y) - recency(x)));
    const sh = shellsOf(dir), pr = own && !temp ? H.ovPrs(name) : null, br = branches(dir, pr ? pr.list : []), git = own && !temp ? H.ovHead(name) : null, orph = own ? H.ovOrphans(name).length : 0;
    const sub = (git ? [git.branch ? '<span class="ovbr">' + esc(git.branch) + '</span>' : "", ...git.meta.map(esc)] : ['<span class="ovbr">' + esc(home(dir)) + '</span>']).concat(isArch(dir) ? esc(T("archiviert")) : "").filter(Boolean).join(" · ");
    const bar = '<div class="topbar gutter projhead"><button type="button" class="iconbtn mobile-only" data-projects-back title="' + esc(T("Alle Projekte")) + '" aria-label="' + esc(T("Alle Projekte")) + '">' + svg('<path d="m15 18-6-6 6-6"/>') + '</button>' + tile(dir) +
      '<div class="t"><div class="space-hrow"><h2 class="space-h">' + esc(name) + '</h2>' + (own ? favBtn('data-fav="' + esc(dir) + '"', isFav(dir)) : "") + '</div><div class="space-sub" title="' + esc(home(dir)) + '" data-noi18n>' + sub + '</div></div>' +
      (git ? '<button type="button" class="iconbtn desk-only" data-ov-reload title="' + esc(T("Neu laden")) + '" aria-label="' + esc(T("Neu laden")) + '"' + (H.ovBusy() ? " disabled" : "") + '>' + svg('<path d="M20 11a8 8 0 1 0-2 6M20 5v6h-6"/>') + '</button>' : "") +
      '<button type="button" class="iconbtn" data-proj-menu aria-haspopup="menu" title="' + esc(T("Mehr")) + '" aria-label="' + esc(T("Mehr")) + '">' + DOTS + '</button>' +
      '<button type="button" class="btn primary" data-new aria-label="' + esc(T("Agent starten")) + '">' + svg('<path d="M12 5v14M5 12h14"/>') + '<span>' + esc(T("Agent starten")) + '</span></button></div>';
    const agents = sec("agents", T("Agents"), g.length, (g.length ? '<div class="list rows">' + g.map(a => cardHTML(a, true)).join("") + '</div>'
      : '<div class="psec-empty">' + (sh.length ? esc(T("keine Agents")) : '<b>' + esc(T("Hier läuft nichts mehr")) + '</b><span>' + esc(T("In diesem Projekt ist kein Fenster offen.")) + '</span>') + '</div>') + endedHTML(() => true, dir));
    const side = sh.length ? sec("shells", T("Shells"), sh.length, '<div class="list">' + sh.map(shellHTML).join("") + '</div>') : "";
    const clean = orph > 1 ? '<span class="ovgap"></span>' + H.ovCleanBtn({ project: name, n: orph }) : "";
    return bar + '<div class="scroll gutter projscroll"><div class="projbody' + (side ? " two" : "") + '">' + (temp ? tempNote() : "") + (git && git.error ? '<div class="ovline warn" data-noi18n>' + esc(git.error) + '</div>' : "") + (own ? H.ovErrHTML() : "") +
      '<div class="pcols">' + agents + (side ? '<div class="pside">' + side + '</div>' : "") + '</div>' +
      (br.length ? sec("br", T("Branches"), br.length, '<div class="wtl"><div class="wtr wthead" aria-hidden="true" data-noi18n>' + ["Branch", T("Agent"), T("Stand"), T("PR und CI"), ""].map(x => '<span>' + esc(x) + '</span>').join("") + '</div>' + br.map(brHTML).join("") + '</div>' + (pr ? pr.note : ""), clean) : "") + '</div></div>';
  }
  function projRender(m) {
    let p = m.querySelector(".projpage");
    // Anderes Projekt: neu aufbauen, damit die Seite oben beginnt
    if (!p || p.dataset.dir !== state.project) { p = document.createElement("div"); p.className = "projpage"; p.dataset.dir = state.project; m.replaceChildren(p); }
    H.keepFocus(p, () => H.morph(p, pageHTML(state.project)));
  }
  // Mit der Liste nachführen (list.js, renderList): neue Zustände, Git-Stand, Favorit, Archiv
  function projSync() { projOpts(); if (projOpen() && $("#p-main .projpage")) projRender($("#p-main")); }

  // Klicks aus events.js: true, wenn erledigt
  function projClick(t) {
    if (t.hasAttribute("data-proj-opts")) { H.ctxMenu(t, optItems(), T("Projekte")); return true; }
    if (t.hasAttribute("data-proj-menu")) { H.ctxMenu(t, projItems(state.project, true), projName(state.project)); return true; }
    if (t.dataset.wtMenu) { H.ctxMenu(t, wtItems(t.dataset.wtMenu), t.dataset.wtMenu); return true; }
    if (t.hasAttribute("data-show-arch")) { H.showArch = !H.showArch; H.renderList(); return true; }
    if (t.hasAttribute("data-show-all")) { H.showAll = !H.showAll; H.renderList(); return true; }
    if (t.dataset.project) { projShow(t.dataset.project); return true; }
    if (t.hasAttribute("data-projects-back")) { projClose(); return true; }
    return false;
  }
  Object.assign(H, { projClick, projClose, projItems, projListHTML, projOpen, projShow, projSync, projRender, projTile: tile, wtItems });
})();
