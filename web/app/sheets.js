// herdr App, Teil sheets.js. Fenster: Neuer Agent, Verbrauch, Bestätigen, Modale Fenster, Fehler melden, Rückgängig, Banner.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, app, areaPick, byId, cfgFields, closePreview, draft, esc, feat, focusSel, kindChips, kindHint,
    loadModels, mcHooks, pickFields, projDir, projName, renderMain, sleepers, state, T, toast } = H;
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ archNp, banner, matchQ, confirmSheet, favNp, favSync, knownProject, get newKind() { return newKind; }, set newKind(v) { newKind = v; }, openModal,
    openSheet, get projects() { return projects; }, set projects(v) { projects = v; }, get projList() { return projList; }, setProjects,
    get report() { return report; }, set report(v) { report = v; }, reportStep, showUndo, usageSheet, wtSync,
    wtWithSync, autoSync });
  // repos: Projekte mit Git (nur dort gibt es Worktrees), projRootAbs: Projektordner als voller Pfad für die Belegt-Prüfung
  // archivedP: archivierte Hauptprojekte, wtList: Ordner, die zu einem Hauptprojekt gehören ({ name, main, branch, archived }),
  // showArch: Archiv in der Auswahl zeigen. projList: letzte Antwort von /api/projects samt Zeitpunkt (Projektliste)
  let projects = [], repos = [], archivedP = [], wtList = [], showArch = false, projList = null, projRoot = "~/src", projRootAbs = "", newKind = null, sheetOpts = [];
  // npQ: Suchtext über der Projektwahl. Native Auswahllisten lassen sich nicht durchsuchen, also filtert ein Feld darüber
  // npAuto: "+ Neues Projekt" hat der Suchtext gewählt (kein Treffer), npName: der dabei vorbelegte Name
  let npQ = "", npAuto = false, npName = "";
  // Treffer: jedes Wort des Suchtexts steckt im Text, Groß- und Kleinschreibung egal
  function matchQ(s, q) { const t = String(s).toLowerCase(); return String(q || "").toLowerCase().split(/\s+/).filter(Boolean).every(w => t.includes(w)); }
  // Ohne Schrägstrich am Ende (HERDR_APP_PROJECTS darf auf "/" enden), sonst passte "root//projekt" zu keinem Agent
  function setProjects(r) {
    projects = r.projects || []; repos = r.repos || []; archivedP = r.archived || []; wtList = r.worktrees || [];
    projRoot = r.shown || r.root || projRoot; projRootAbs = (r.root || projRootAbs).replace(/\/+$/, "");
    projList = { at: Date.now(), root: projRootAbs, projects, archived: archivedP, worktrees: wtList };
  }
  // Jeder Ordner im Projektordner, den der Server kennt: Hauptprojekte, archivierte und Worktrees
  function knownProject(n) { return projects.includes(n) || archivedP.includes(n) || wtList.some(w => w.name === n); }
  function isArchived(n) { return archivedP.includes(n) || wtList.some(w => w.name === n && w.archived); }
  // Katalog geladen: offene Wähler neu zeichnen
  mcHooks.push(() => { const b = $("#engCfg"); if (b && newKind && newKind !== "claude" && newKind !== "shell") b.innerHTML = pickFields("new", newKind, draft.eng[newKind]); });
  mcHooks.push(() => { if (state.tab === "agent" || state.agent) renderMain(); });
  // Lieblingsprojekte (Ordnernamen) aus dem Zustand, alphabetisch; stehen in der Auswahl oben als eigene Gruppe
  const favNames = () => (H.S.favorites || []).filter(d => projRootAbs && d.startsWith(projRootAbs + "/")).map(d => d.slice(projRootAbs.length + 1))
    .filter(n => projects.includes(n)).sort((x, y) => x.localeCompare(y, "de"));
  // Worktrees stehen eingerückt direkt unter ihrem Hauptprojekt; archivierte nur mit "Archiv anzeigen" (oder wenn gewählt).
  // Mit Suchtext nur Treffer (auch archivierte); ein Hauptprojekt bleibt stehen, wenn einer seiner Worktrees passt
  function projOptions(opts, sel) {
    const q = npQ.trim(), opt = (p, label) => '<option value="' + esc(p) + '"' + (p === sel ? " selected" : "") + '>' + esc(label || p) + '</option>';
    const wts = m => wtList.filter(w => w.main === m && (q ? matchQ(w.name + " " + (w.branch || ""), q) : showArch || !w.archived || w.name === sel));
    const vis = p => !q || matchQ(p, q) || wts(p).length > 0;
    const o = p => opt(p) + wts(p).map(w => opt(w.name, "\u00a0\u00a0↳ " + w.name + (w.branch ? " · " + w.branch : ""))).join("");
    const allFavs = favNames(), favs = allFavs.filter(vis);
    const rest = opts.filter(p => !allFavs.includes(p) && vis(p));
    const arch = archivedP.filter(p => q ? vis(p) : showArch || p === sel);
    return (favs.length ? '<optgroup label="' + esc(T("Favoriten")) + '">' + favs.map(o).join("") + '</optgroup>' + (rest.length ? '<optgroup label="' + esc(T("Weitere Projekte")) + '">' + rest.map(o).join("") + '</optgroup>' : "") : rest.map(o).join("")) +
      (arch.length ? '<optgroup label="' + esc(T("Archiv")) + '">' + arch.map(o).join("") + '</optgroup>' : "") +
      '<option value="__new__"' + (sel === "__new__" ? " selected" : "") + '>+ Neues Projekt …</option>';
  }
  // Archiv in der Auswahl ein- oder ausblenden; die Wahl bleibt
  function archNp() { showArch = !showArch; favSync(); }
  // Stern neben der Projektwahl: zeigt und schaltet den Favoriten des gewählten Projekts; Auswahl neu sortieren, Wahl bleibt
  function favSync() {
    const np = $("#np"), b = document.querySelector("[data-fav-np]");
    if (!np || !b) return;
    let v = np.value;
    np.innerHTML = projOptions(sheetOpts, v);
    np.value = v;
    // Gewähltes Projekt vom Suchtext ausgefiltert: erster Treffer, ohne Treffer "+ Neues Projekt" mit dem Suchtext als Name
    // Hat der Suchtext vorher "+ Neues Projekt" gewählt und gibt es jetzt Treffer, wieder zum ersten Treffer
    if (np.value !== v || (npAuto && v === "__new__")) {
      const opts = [...np.options].filter(x => x.value !== "__new__"), first = opts.find(x => matchQ(x.textContent, npQ)) || opts[0];
      np.value = v = first ? first.value : "__new__";
      npAuto = v === "__new__";
      const nn = $("#newProjectName");
      if (npAuto && nn && (!nn.value.trim() || nn.value === npName)) nn.value = npName = npQ.trim().replace(/\s+/g, "-");
      $("#newProjectBox").classList.toggle("on", v === "__new__");
      wtSync();
    }
    const on = favNames().includes(v);
    b.hidden = !projects.includes(v);
    const ab = document.querySelector("[data-arch-np]"), na = archivedP.length + wtList.filter(w => w.archived && !archivedP.includes(w.main)).length;
    if (ab) { ab.hidden = !na; ab.textContent = T(showArch ? "Archiv ausblenden" : "Archiv anzeigen ({n})", { n: na }); ab.setAttribute("aria-pressed", String(showArch)); }
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", T(on ? "Favorit entfernen" : "Als Favorit merken"));
  }
  function favNp() {
    const v = $("#np") && $("#np").value;
    if (!v || !projects.includes(v) || !projRootAbs) return;
    H.toggleFav(projRootAbs + "/" + v, !favNames().includes(v));
  }
  const wtSuggest = () => { const d = new Date(), z = n => String(n).padStart(2, "0"); return "agent/" + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + "-" + z(d.getHours()) + z(d.getMinutes()); };
  // folder: Ordner vorwählen, auch wenn /api/projects ihn nicht zeigt (übrig gebliebener Worktree), dann ohne eigenen Worktree
  async function openSheet(folder) {
    await loadModels();
    const preferred = areaPick("agent", { engines: feat().kinds })?.engine, initialKind = feat().kinds.includes(preferred) ? preferred : feat().kinds[0];
    // Bei jedem Öffnen neu laden: neue Ordner im Projektordner sollen ohne Neuladen der Seite auftauchen. Klappt der Abruf nicht, bleibt die alte Liste
    try { setProjects(await API.get("/api/projects")); } catch (_) {}
    // Projekt vorbelegen: das gerade geöffnete Projekt oder das des offenen Agents
    const here = state.list === "projects" && state.project ? projName(state.project) : (byId(state.agent) ? projName(projDir(byId(state.agent))) : "");
    const pp = folder || (here && knownProject(here) ? here : favNames()[0] || projects[0]);
    const opts = sheetOpts = folder && !knownProject(folder) ? [folder, ...projects] : projects;
    showArch = !!folder && isArchived(folder); npQ = ""; npAuto = false; npName = "";
    // Suchfeld erst ab einigen Ordnern, bei zwei, drei Projekten wäre es nur im Weg
    const nKnown = projects.length + archivedP.length + wtList.length;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Neuer Agent"><div class="grab"></div><h2>Neuer Agent</h2>' +
      '<div class="field"><label for="np">Projekt</label>' +
        (nKnown > 5 ? '<input id="npQ" type="search" class="npq" placeholder="Projekt suchen" aria-label="Projekt suchen" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">' : "") +
        '<div class="projrow"><select id="np">' + projOptions(opts, pp) + '</select>' + H.favBtn("data-fav-np", false) + '</div>' +
        '<button type="button" class="linkbtn" data-arch-np hidden aria-pressed="false"></button>' +
        // Noch kein Projekt: "+ Neues Projekt" ist schon gewählt, ohne Wechsel kommt kein change-Ereignis, also Feld gleich zeigen
        '<div class="newspace' + (projects.length ? "" : " on") + '" id="newProjectBox"><input id="newProjectName" placeholder="Name des Projekts, z. B. mein-tool" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="hint" style="margin-top:6px">Legt den Ordner ' + esc(projRoot) + '/&lt;Name&gt; an. Erlaubt: Buchstaben, Ziffern, Punkt, - und _.</div></div></div>' +
      // Eigener Worktree: nur für bestehende Projekte mit Git; Schalter, Feld und "Mit Agent zusammen" setzt wtSync
      '<div class="field" id="wtBox" hidden><div class="wtrow"><span id="wtL">In eigenem Worktree (eigener Branch)</span><button type="button" class="switch" role="switch" data-wt aria-checked="false" aria-labelledby="wtL"></button></div>' +
        '<div class="newspace" id="wtNameBox"><input id="wtBranch" value="' + esc(wtSuggest()) + '" aria-label="Name des Branches" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="hint" style="margin-top:6px">Legt den Ordner &lt;Projekt&gt;-&lt;Branch&gt; im Projektordner als git worktree an und startet den Agent dort. Einen vorhandenen Branch checkt er aus, sonst entsteht er neu vom aktuellen Stand von main auf GitHub.</div></div></div>' +
      '<div class="field" id="wtWith" hidden><label for="wtAgent">Mit Agent zusammen</label><select id="wtAgent"></select></div>' +
      // Autonom: nur für Projekte mit Git und echte Agents (keine Shell); sichtbar schaltet autoSync
      '<div class="field" id="autoBox" hidden><div class="wtrow"><span id="autoL">Autonom</span><button type="button" class="switch" role="switch" data-autonom-new aria-checked="false" aria-labelledby="autoL"></button></div>' +
        '<div class="hint">Arbeitet ohne Rückfragen bis zum gemergten PR (Auto-Merge, CI-Fehler und Konflikte behebt er selbst) und beendet sich dann. Braucht eine erste Nachricht. Ohne eigenen Worktree bekommt er einen eigenen Branch auto/…, Claude läuft im Modus Auto.</div></div>' +
      '<div class="field"><label>Agent</label><div class="chips" id="kindChips">' + kindChips(initialKind) + '</div><div class="hint" id="kindHint">' + esc(kindHint(initialKind)) + '</div></div>' +
      '<div id="draftCfg" style="display:grid;gap:14px"' + (initialKind === "claude" ? "" : " hidden") + '>' + cfgFields(draft, "new-") + '</div>' +
      '<div id="engCfg" style="display:grid;gap:14px"' + (initialKind === "claude" ? " hidden" : "") + '>' + (initialKind === "claude" ? "" : pickFields("new", initialKind, draft.eng[initialKind])) + '</div>' +
      '<div class="field" id="nameBox"' + (initialKind === "claude" || initialKind === "codex" ? "" : " hidden") + '><label for="nn">Name (optional)</label><input id="nn" maxlength="80" autocomplete="off" placeholder="Wie die Unterhaltung heißen soll"><div class="hint">Steht in der Liste und im Fenstertitel. Ohne Namen benennt der Agent die Unterhaltung selbst.</div></div>' +
      '<div class="field" id="firstMsg"><label for="nt">Erste Nachricht (optional)</label><textarea id="nt" rows="3" placeholder="Was soll der Agent tun?"></textarea></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-start style="flex:1">Starten</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
    newKind = initialKind;
    wtSync();
    favSync();
    loadModels(true);
  }
  // Belegt: ein Agent ohne eigenen Worktree oder ein Schläfer genau in diesem Ordner (voller Pfad, kein Präfix: idlegame-x
  // belegt idlegame nicht). Dann startet ein neuer Agent standardmäßig in einem eigenen Worktree.
  // Erster Eintrag von "Mit Agent zusammen" folgt dem Schalter: eigener Worktree oder allein im Projektordner
  const wtAlone = on => T(on ? "Eigener Worktree" : "Keiner");
  const occupied = dir => H.S.agents.some(a => (a.home || a.cwd) === dir && !a.proj) || sleepers().some(x => x.cwd === dir);
  // Startdialog nach dem gewählten Projekt einstellen: beim Öffnen und bei jedem Projektwechsel
  function wtSync() {
    const v = $("#np").value, box = $("#wtBox"), withBox = $("#wtWith"), sw = document.querySelector("[data-wt]");
    const git = v !== "__new__" && repos.includes(v), dir = projRootAbs + "/" + v;
    const on = git && occupied(dir);
    box.hidden = !git;
    autoSync();
    sw.disabled = false; sw.setAttribute("aria-checked", String(on)); $("#wtNameBox").classList.toggle("on", on);
    const list = git ? H.S.agents.filter(a => projDir(a) === dir) : [];
    withBox.hidden = !list.length;
    $("#wtAgent").innerHTML = '<option value="">' + esc(wtAlone(on)) + '</option>' + list.map(a => '<option value="' + esc(a.id) + '" data-noi18n>' + esc((a.title || a.project) + (a.branch ? " (" + a.branch + ")" : "")) + '</option>').join("");
  }
  // Schalter "Autonom": nur bei Git-Projekten und nicht für eine Shell
  function autoSync() {
    const b = $("#autoBox"), np = $("#np"); if (!b || !np) return;
    b.hidden = !(np.value !== "__new__" && repos.includes(np.value)) || newKind === "shell";
  }
  // Mit einem Agent zusammen: kein eigener Worktree, also Schalter aus und gesperrt; zurück auf "Eigener Worktree" wie beim Öffnen
  function wtWithSync() {
    if (!$("#wtAgent").value) { wtSync(); return; }
    const sw = document.querySelector("[data-wt]");
    sw.setAttribute("aria-checked", "false"); sw.disabled = true; $("#wtNameBox").classList.remove("on");
  }
  // Verbrauch: Zahlen kurz in der Sprache der App ("241,7 Mio" oder "241.7M", "818k"), Kosten in US-Dollar wie in der API-Preisliste
  const de = (x, d) => I18N.num(x, { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false });
  const tok = x => x >= 1e6 ? de(x / 1e6, 1) + (I18N.lang === "de" ? " Mio" : "M") : x >= 1e4 ? Math.round(x / 1000) + "k" : x >= 1000 ? de(x / 1000, 1) + "k" : String(x);
  const usd = x => {
    const v = x >= 100 ? String(Math.round(x)) : x >= 0.01 ? de(x, 2) : x > 0 ? "< " + de(0.01, 2) : "0";
    return I18N.lang === "de" ? v + " $" : v.startsWith("<") ? "< $" + v.slice(2) : "$" + v;
  };
  const exactModel = id => { const m = String(id).match(/(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d)(?!\d))?/); return m ? m[1][0].toUpperCase() + m[1].slice(1) + " " + m[2] + (m[3] ? "." + m[3] : "") : id; };
  function usageSheet(u) {
    H.pending = [null];
    const row = (k, v, cls) => '<div class="urow' + (cls ? " " + cls : "") + '"><span>' + k + '</span><b>' + v + '</b></div>';
    const input = u.in + u.cr + u.cw;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter usage" role="dialog" aria-label="Verbrauch"><div class="grab"></div><h2>Verbrauch dieser Sitzung</h2>' +
      '<div class="ubig">' + usd(u.cost) + '<small>zu API-Listenpreisen</small></div>' +
      '<div class="ubox">' + row("Input gesamt", tok(input) + " Tokens") + row("davon aus dem Cache gelesen", tok(u.cr), "sub") + row("in den Cache geschrieben", tok(u.cw), "sub") + row("neu, ohne Cache", tok(u.in), "sub") +
        row("Output", tok(u.out) + " Tokens") + row("Antworten", String(u.msgs) + (u.subMsgs ? " · " + u.subMsgs + " von Subagents" : "")) + '</div>' +
      (u.models && u.models.length > 1 ? '<div class="ubox">' + u.models.map(m => row(esc(exactModel(m.model)), usd(m.cost) + '<small>' + tok(m.in + m.cr + m.cw) + " rein · " + tok(m.out) + " raus</small>")).join("") + '</div>' : "") +
      '<div class="hint">Mit dem Abo zahlst du das nicht. So viel würde dieselbe Arbeit über die API kosten. Gelesener Cache ist sehr günstig, deshalb kosten die vielen Input-Tokens vergleichsweise wenig.</div>' +
      '<div class="stack"><button type="button" class="btn" data-open-costs>Kosten über die Zeit</button><button type="button" class="btn" data-act="0">Schließen</button></div></div></div>';
  }
  // Knöpfe eines Sheets. Aufeinanderfolgende Knöpfe mit demselben g stehen nebeneinander: g "tiles" als kleine Kacheln mit
  // Symbol (ic), g "sess" (oder jeder andere Wert) als gleich breite Zeile. kind "link" ist ein schlichter Textlink, t ein Tooltip/aria-label.
  function sheetBtns(btns) {
    const one = (b, i) => '<button type="button" class="btn ' + (b.kind || "") + (b.ic ? " tile" : "") + '" data-act="' + i + '"' +
      (b.match != null ? ' data-match="' + esc(String(b.match)) + '"' : "") + (b.t ? ' title="' + esc(b.t) + '" aria-label="' + esc(b.t) + '"' : "") + '>' +
      (b.ic ? '<span class="tic" aria-hidden="true">' + b.ic + '</span><span class="tlb">' + esc(b.l) + '</span>' : esc(b.l)) + '</button>';
    let h = "";
    for (let i = 0; i < btns.length;) {
      const g = btns[i].g;
      if (!g) { h += one(btns[i], i); i++; continue; }
      let r = "";
      for (; i < btns.length && btns[i].g === g; i++) r += one(btns[i], i);
      h += '<div class="brow ' + g + '">' + r + '</div>';
    }
    return h;
  }
  // Bestätigung mit Knöpfen. Mit o.input zusätzlich ein Eingabefeld (z. B. Passwort oder PR-Nummer zum Abtippen): act bekommt
  // den eingegebenen Wert; ein Knopf mit match greift nur, wenn genau dieser Wert eingetippt ist, sonst steht o.mismatch da.
  function confirmSheet(title, text, btns, o) {
    H.pending = btns.map(b => b.act || null);
    H.sheetMismatch = (o && o.mismatch) || "";
    const inp = o && o.input;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="' + esc(title) + '"><div class="grab"></div><h2>' + esc(title) + '</h2>' + (text ? '<div class="hint">' + esc(text) + '</div>' : "") +
      (inp ? '<div class="field"><label for="sheetIn">' + esc(inp.label) + '</label><input id="sheetIn" type="' + (inp.type || "text") + '"' + (inp.mode ? ' inputmode="' + inp.mode + '"' : "") +
        ' autocomplete="' + (inp.autocomplete || "off") + '" autocapitalize="off" spellcheck="false"><div class="hint" id="sheetInErr" role="alert"></div></div>' : "") +
      '<div class="stack">' + sheetBtns(btns) + '</div></div></div>';
    if (inp) setTimeout(() => { const i = $("#sheetIn"); if (i) i.focus(); }, 0);
  }
  const closeSheet = () => { $("#sheetHost").innerHTML = ""; sheetChanged(); };

  // Dialoge (Sheets, Lightbox, Vorschau, Live-Gespräch, Einrichtungsassistent): Fokus hinein und beim Schließen zurück,
  // Tab bleibt im Dialog, Escape schließt, alles dahinter ist inert (auch für Screenreader weg). Toast und Rückgängig bleiben.
  const modals = [];
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';
  function setInert() {
    const tops = modals.map(m => m.el);
    [...document.body.children, ...app.children].forEach(e => {
      if (e === app || /^(SCRIPT|STYLE)$/.test(e.tagName) || e.id === "toast" || e.id === "undo" || e.id === "ctxHost") return;
      const on = modals.length > 0 && !tops.some(t => e === t || e.contains(t));
      if (on) e.setAttribute("inert", ""); else e.removeAttribute("inert");
    });
  }
  function focusInto(el) {
    const d = el.querySelector('[role="dialog"]') || el;
    if (d.contains(document.activeElement) && document.activeElement !== document.body) return;
    if (!d.hasAttribute("tabindex") && !d.matches(FOCUSABLE)) d.setAttribute("tabindex", "-1");
    try { d.focus({ preventScroll: true }); } catch (_) {}
  }
  function openModal(el, close) {
    const m = { el, close, prev: document.activeElement, prevSel: focusSel(document.activeElement) };
    modals.push(m); setInert(); focusInto(el);
    return () => {
      const i = modals.indexOf(m); if (i < 0) return;
      modals.splice(i, 1); setInert();
      let t = m.prev && m.prev.isConnected && m.prev !== document.body ? m.prev : m.prevSel ? document.querySelector(m.prevSel) : null;
      if (t && !t.closest("[inert]")) try { t.focus({ preventScroll: true }); } catch (_) {}
    };
  }
  document.addEventListener("keydown", e => {
    const m = modals[modals.length - 1]; if (!m) return;
    if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); m.close(); return; }
    if (e.key !== "Tab") return;
    const f = [...m.el.querySelectorAll(FOCUSABLE)].filter(x => !x.closest("[hidden]"));
    if (!f.length) { e.preventDefault(); return; }
    const a = document.activeElement, i = f.indexOf(a);
    if (!m.el.contains(a) || (e.shiftKey && i <= 0)) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  }, true);
  // Sheets landen in #sheetHost (auch aus jobs.js): Inhalt da heißt Dialog offen
  let sheetRelease = null;
  function sheetChanged() {
    const host = $("#sheetHost"), d = host.firstElementChild;
    host.querySelectorAll('[role="dialog"]').forEach(x => x.setAttribute("aria-modal", "true"));
    if (d && !sheetRelease) sheetRelease = openModal(host, () => { if (host.querySelector(".pview")) closePreview(); else closeSheet(); });
    else if (d) focusInto(host);
    else if (sheetRelease) { const r = sheetRelease; sheetRelease = null; r(); }
  }
  // Beobachter festhalten: ohne Referenz darf die Speicherbereinigung ihn einsammeln (happy-dom tut das, Browser nicht)
  const sheetObserver = new MutationObserver(sheetChanged);
  sheetObserver.observe($("#sheetHost"), { childList: true });
  $("#sheetHost")._observer = sheetObserver;

  // Fehler melden oder Idee vorschlagen: Formular, dann Vorschau des geschwärzten Texts mit der Prüfung der Inbox
  // (pruefung.js), dann senden. Der Server reicht über den Einreichungsdienst ein, zurück kommt nur eine Nummer.
  // kontakt: freiwillig, nur für diese Meldung, wird nirgends gespeichert und nicht vorausgefüllt.
  const newReport = kind => ({ kind, title: "", text: "", kontakt: "", diag: kind !== "idea", prev: null, busy: false, tries: 0, status: "", done: "" });
  let report = newReport("bug");
  const reportOpen = () => !!$("#sheetHost .report");
  const rpChk = H.pruefung(() => !!(report.prev && !report.done && reportOpen()), () => paintRpSend());
  const rpOn = () => !!(report.prev && report.prev.via === "inbox" && H.inboxOrigin());
  const rpOff = () => report.busy || !rpChk.token;
  const rpLabel = () => report.busy ? "Sende …" : report.tries ? "Erneut senden" : report.kind === "idea" ? "Jetzt vorschlagen" : "Jetzt melden";
  function reportHTML() {
    const r = report, p = r.prev, idea = r.kind === "idea";
    const head = idea ? "Idee vorschlagen" : "Fehler melden";
    const wrap = inner => '<div class="sheet-wrap" data-close><div class="sheet gutter report" role="dialog" aria-label="' + head + '"><div class="grab"></div><h2>' + head + '</h2>' + inner + '</div></div>';
    if (r.done) return wrap('<div class="hint">' + esc(T(idea ? "Danke! Deine Idee ist unter der Nummer {nummer} eingegangen." : "Danke! Deine Meldung ist unter der Nummer {nummer} eingegangen.", { nummer: r.done })) + '</div>' +
      '<div class="stack"><button type="button" class="btn" data-close-btn>Schließen</button></div>');
    if (p) {
      const on = rpOn();
      return wrap('<div class="hint">' + (on ? "Geht über den Einreichungsdienst an ein privates Repo, zurück kommt nur eine Nummer." : "Einreichen ist abgeschaltet. Den Text kannst du von hier kopieren.") + ' Schlüssel, Adressen und Namen sind geschwärzt.</div>' +
        '<div class="field"><label>Titel</label><div class="rp-title" data-noi18n>' + esc(p.title) + '</div></div>' +
        '<div class="field"><label>Text, wie er gesendet wird</label><pre class="rp-body" data-noi18n>' + esc(p.text) + '</pre></div>' +
        (p.diag ? '<div class="field"><label>Diagnose</label><pre class="rp-body rp-diagbody" data-noi18n>' + esc(p.diag) + '</pre></div>' : "") +
        (p.kontakt ? '<div class="field"><label>Kontakt für Rückfragen</label><div class="rp-title" data-noi18n>' + esc(p.kontakt) + '</div></div>' : "") +
        (on ? H.pruefungHTML("rpCheck") : "") +
        '<div class="hint cr-status" role="status">' + esc(r.status) + '</div>' +
        '<div class="stack">' + (on ? '<button type="button" class="btn primary" data-report-send' + (rpOff() ? " disabled" : "") + '>' + rpLabel() + '</button>' : "") +
        '<button type="button" class="btn" data-report-edit' + (r.busy ? " disabled" : "") + '>Zurück und ändern</button></div>');
    }
    return wrap('<div class="field"><label for="rpTitle">Titel</label><input id="rpTitle" maxlength="200" placeholder="' + (idea ? "Kurz: was soll die App können?" : "Kurz: was geht nicht?") + '" value="' + esc(r.title) + '"></div>' +
      '<div class="field"><label for="rpText">' + (idea ? "Was wünschst du dir?" : "Was ist passiert?") + '</label><textarea id="rpText" rows="6" placeholder="' + (idea ? "Was möchtest du tun können, und wofür brauchst du es?" : "Was hast du gemacht, was hast du erwartet, was kam stattdessen?") + '">' + esc(r.text) + '</textarea></div>' +
      '<div class="field"><label for="rpKontakt">Kontakt für Rückfragen (optional)</label><input id="rpKontakt" maxlength="200" autocomplete="off" value="' + esc(r.kontakt) + '">' +
        '<div class="hint">Nur wenn du eine Antwort möchtest. Geht mit dieser Meldung mit und wird in der App nicht gespeichert.</div></div>' +
      '<label class="rp-diag"><input type="checkbox" id="rpDiag"' + (r.diag ? " checked" : "") + '> Diagnosedaten anhängen (App-Stand, System, Versionen, eingeschaltete Funktionen, letzte Serverfehler)</label>' +
      '<div class="stack"><button type="button" class="btn primary" data-report-preview' + (r.busy ? " disabled" : "") + '>' + (r.busy ? "Bereite vor …" : "Vorschau") + '</button></div>');
  }
  const paintReport = () => { $("#sheetHost").innerHTML = reportHTML(); rpChk.neu($("#rpCheck")); };
  // Knopf und Statuszeile der Vorschau, ohne das iframe anzufassen (neu einhängen hieße neu laden)
  function paintRpSend() {
    const b = $("#sheetHost [data-report-send]"), e = $("#sheetHost [data-report-edit]"), st = $("#sheetHost .report .cr-status");
    if (b) { b.disabled = rpOff(); b.textContent = T(rpLabel()); }
    if (e) e.disabled = report.busy;
    if (st) st.textContent = report.status;
  }
  function readReport() {
    const t = $("#rpTitle"), x = $("#rpText"), k = $("#rpKontakt"), d = $("#rpDiag");
    if (t) report.title = t.value; if (x) report.text = x.value; if (k) report.kontakt = k.value; if (d) report.diag = d.checked;
  }
  async function reportStep(send) {
    if (send) return reportSend();
    readReport(); if (report.busy) return;
    const me = report, idea = report.kind === "idea", kontakt = report.kontakt.trim();
    report.busy = true; paintReport();
    try {
      const r = await API.post("/api/report/preview", { title: report.title, text: report.text, diag: report.diag, ...(kontakt ? { kontakt } : {}), ...(idea ? { kind: "idea" } : {}) });
      if (report === me) { report.prev = r; report.tries = 0; report.status = ""; }
    } catch (e) { toast(e.message); }
    if (report === me) { report.busy = false; if (reportOpen()) paintReport(); }
  }
  // Absenden schickt genau den Text der Vorschau mit dem Siegel des Servers, dazu das Token der Prüfung. Nach jedem
  // Versuch eine neue Prüfung (ein Token gilt nur einmal); die Vorschau bleibt, "Erneut senden" braucht keine neue.
  async function reportSend() {
    const p = report.prev;
    if (!p || !rpOn() || rpOff()) return;
    const me = report;
    report.busy = true; report.status = ""; paintRpSend();
    try {
      const r = await API.post("/api/report", { kind: p.kind, title: p.title, text: p.text, ...(p.diag ? { diag: p.diag } : {}), ...(p.kontakt ? { kontakt: p.kontakt } : {}), sig: p.sig, turnstile: rpChk.token });
      if (report !== me) return;
      report.busy = false; report.tries++;
      if (r.nummer) { report.done = r.nummer; if (reportOpen()) paintReport(); return; }
      report.status = H.sendeFehler(r, T("Nicht gesendet."));
    } catch (e) {
      if (report !== me) return;
      report.busy = false;
      // Vorschau passt nicht mehr (Neustart des Servers): zurück zum Formular, dort neu laden
      if (e.status === 409) { toast(e.message); report.prev = null; report.tries = 0; report.status = ""; if (reportOpen()) paintReport(); return; }
      report.tries++; report.status = e.message;
    }
    if (reportOpen()) { rpChk.neu($("#rpCheck")); paintRpSend(); }
  }
  function showUndo(text, fn) {
    $("#undoText").textContent = text; H.undoFn = fn; $("#undo").hidden = false;
    clearTimeout(H.undoT); H.undoT = setTimeout(() => { $("#undo").hidden = true; H.undoFn = null; }, 10000);
  }
  let bannerT = null;
  function banner(title, body, pane) {
    const b = $("#banner");
    b.querySelector(".a").textContent = title;
    $("#bannerText").textContent = body;
    b.dataset.pane = pane || "";
    b.classList.add("show");
    // Ein neuer Hinweis bekommt seine vollen sechs Sekunden
    clearTimeout(bannerT); bannerT = setTimeout(() => b.classList.remove("show"), 6000);
  }
  // Suchfeld über der Projektwahl: Liste beim Tippen neu aufbauen, die Wahl folgt dem ersten Treffer
  document.addEventListener("input", e => { if (e.target && e.target.id === "npQ") { npQ = e.target.value; favSync(); } });
  // Von Hand gewählt (Capture, also vor favSync in start.js): die Wahl gilt, auch "+ Neues Projekt"
  document.addEventListener("change", e => { if (e.target && e.target.id === "np") npAuto = false; }, true);
  // Für die anderen Teile: Konstanten
  Object.assign(H, { closeSheet, de, exactModel, newReport, paintReport, setProjects, tok, usd, wtAlone });
})();
