// herdr App, Teil sheets.js. Fenster: Neuer Agent, Verbrauch, Bestätigen, Modale Fenster, Fehler melden, Rückgängig, Banner.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, app, areaPick, byId, cfgFields, closePreview, draft, esc, feat, focusSel, kindChips, kindHint,
    loadModels, mcHooks, pickFields, projDir, projName, renderMain, state, T, toast } = H;
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ archNp, banner, confirmSheet, favNp, favSync, knownProject, get newKind() { return newKind; }, set newKind(v) { newKind = v; }, openModal,
    openSheet, openSheetWith, get projects() { return projects; }, set projects(v) { projects = v; }, get projList() { return projList; }, setProjects,
    get report() { return report; }, set report(v) { report = v; }, reportStep, showUndo, usageSheet, wtSync,
    wtWithSync, autoSync });
  // repos: Projekte mit Git (nur dort gibt es Worktrees), projRootAbs: Projektordner als voller Pfad für die Belegt-Prüfung
  // archivedP: archivierte Hauptprojekte, wtList: Ordner, die zu einem Hauptprojekt gehören ({ name, main, branch, archived }),
  // showArch: Archiv in der Auswahl zeigen. projList: letzte Antwort von /api/projects samt Zeitpunkt (Projektliste)
  let projects = [], repos = [], archivedP = [], wtList = [], showArch = false, projList = null, projRoot = "~/src", projRootAbs = "", newKind = null, sheetOpts = [];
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
  // Projektwahl als Liste mit Suchfeld (picker.js). Worktrees stehen eingerückt unter ihrem Hauptprojekt, ihr Branch daneben.
  // Archivierte stehen mit data-more drin: zu sehen nur beim Suchen, mit "Archiv anzeigen" oder wenn gewählt.
  function projOptions(opts, sel) {
    const opt = (p, extra) => '<option value="' + esc(p) + '"' + (p === sel ? " selected" : "") + (extra || "") + ' data-noi18n>' + esc(p) + '</option>';
    const more = hid => hid ? ' data-more="1"' : "";
    const wts = (m, hid) => wtList.filter(w => w.main === m).map(w => opt(w.name, ' data-sub="1"' + (w.branch ? ' data-hint="' + esc(w.branch) + '"' : "") + more(hid || (w.archived && !showArch && w.name !== sel)))).join("");
    const o = (p, hid) => opt(p, more(hid)) + wts(p, hid);
    const favs = favNames(), rest = opts.filter(p => !favs.includes(p));
    return (favs.length ? '<optgroup label="' + esc(T("Favoriten")) + '">' + favs.map(p => o(p)).join("") + '</optgroup>' + (rest.length ? '<optgroup label="' + esc(T("Weitere Projekte")) + '">' + rest.map(p => o(p)).join("") + '</optgroup>' : "") : rest.map(p => o(p)).join("")) +
      (archivedP.length ? '<optgroup label="' + esc(T("Archiv")) + '">' + archivedP.map(p => o(p, !showArch && p !== sel)).join("") + '</optgroup>' : "") +
      '<option value="__new__" data-action="1"' + (sel === "__new__" ? " selected" : "") + '>+ Neues Projekt …</option>';
  }
  // Zahl der archivierten Ordner und der Knopf dafür unten in der aufgeklappten Liste
  const archCount = () => archivedP.length + wtList.filter(w => w.archived && !archivedP.includes(w.main)).length;
  const archBtnHTML = () => archCount() ? '<button type="button" class="pk-footbtn" data-arch-np aria-pressed="' + showArch + '">' + esc(T(showArch ? "Archiv ausblenden" : "Archiv anzeigen ({n})", { n: archCount() })) + '</button>' : "";
  // Archiv in der Auswahl ein- oder ausblenden; die Wahl bleibt
  function archNp() { showArch = !showArch; favSync(); }
  // Stern neben der Projektwahl: zeigt und schaltet den Favoriten des gewählten Projekts; Auswahl neu sortieren, Wahl bleibt
  function favSync() {
    const np = $("#np"), b = document.querySelector("[data-fav-np]");
    if (!np || !b) return;
    const v = np.value, on = favNames().includes(v);
    np.innerHTML = projOptions(sheetOpts, v);
    np.value = v;
    b.hidden = !projects.includes(v);
    const ab = document.querySelector("[data-arch-np]");
    if (ab) { ab.textContent = T(showArch ? "Archiv ausblenden" : "Archiv anzeigen ({n})", { n: archCount() }); ab.setAttribute("aria-pressed", String(showArch)); }
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", T(on ? "Favorit entfernen" : "Als Favorit merken"));
  }
  function favNp() {
    const v = $("#np") && $("#np").value;
    if (!v || !projects.includes(v) || !projRootAbs) return;
    H.toggleFav(projRootAbs + "/" + v, !favNames().includes(v));
  }
  const wtSuggest = () => { const d = new Date(), z = n => String(n).padStart(2, "0"); return "agent/" + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + "-" + z(d.getHours()) + z(d.getMinutes()); };
  const X_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  // Eine Zeile in der Karte "Arbeitsweise": Text links (fett, darunter klein erklärt), Schalter rechts
  const naRow = (id, label, sub, attr) => '<div class="na-row"><div class="na-l"><span id="' + id + '">' + label + '</span><small>' + sub + '</small></div>' +
    '<button type="button" class="switch" role="switch" ' + attr + ' aria-checked="false" aria-labelledby="' + id + '"></button></div>';
  // folder: Ordner vorwählen, auch wenn /api/projects ihn nicht zeigt (übrig gebliebener Worktree), dann ohne eigenen Worktree
  // Aufbau: das Wichtige oben (Projekt, Agent, Auftrag), darunter die Arbeitsweise als Karte mit Schaltern,
  // Modell, Modus, Effort und Name eingeklappt mit einer Zusammenfassung. Starten steht unten fest.
  // Das Fenster steht sofort da und füllt sich, sobald Modelle und Projekte geladen sind. Ein zweiter Tipp dabei öffnet es
  // nicht noch einmal, sonst wäre das schon Getippte weg.
  let opening = null;
  function openSheet(folder) {
    if (opening && $("#sheetHost .na-wait")) return opening;
    const run = opening = openSheetNow(folder).finally(() => { if (opening === run) opening = null; });
    return run;
  }
  async function openSheetNow(folder) {
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter na-wait" role="dialog" aria-busy="true" aria-label="Neuer Agent"><div class="grab"></div>' +
      '<div class="na-head"><h2>Neuer Agent</h2><button type="button" class="iconbtn na-x" data-close-btn aria-label="Schließen" title="Schließen">' + X_SVG + '</button></div><div class="loading">Lade …</div></div></div>';
    const wait = $("#sheetHost .na-wait");
    // Frisch laden: der Standard-Effort kann auf einem anderen Gerät geändert worden sein, Ordner können dazugekommen sein.
    // Klappt der Abruf der Projekte nicht, bleibt die alte Liste
    await Promise.all([loadModels(true), API.get("/api/projects").then(setProjects, () => {})]);
    // Inzwischen geschlossen oder durch ein anderes Fenster ersetzt
    if (!wait.isConnected) return;
    H.freshEffort();
    const preferred = areaPick("agent", { engines: feat().kinds })?.engine, initialKind = feat().kinds.includes(preferred) ? preferred : feat().kinds[0];
    // Projekt vorbelegen: das gerade geöffnete Projekt oder das des offenen Agents
    const here = state.list === "projects" && state.project ? projName(state.project) : (byId(state.agent) ? projName(projDir(byId(state.agent))) : "");
    const pp = folder || (here && knownProject(here) ? here : favNames()[0] || projects[0]);
    const opts = sheetOpts = folder && !knownProject(folder) ? [folder, ...projects] : projects;
    showArch = !!folder && isArchived(folder);
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter na" role="dialog" aria-label="Neuer Agent"><div class="grab"></div>' +
      '<div class="na-head"><h2 id="naTitle">Neuer Agent</h2><button type="button" class="iconbtn na-x" data-close-btn aria-label="Schließen" title="Schließen">' + X_SVG + '</button></div>' +
      '<div class="field"><label for="np">Projekt</label><div class="projrow"><select id="np">' + projOptions(opts, pp) + '</select>' + H.favBtn("data-fav-np", false) + '</div>' +
        // Noch kein Projekt: "+ Neues Projekt" ist schon gewählt, ohne Wechsel kommt kein change-Ereignis, also Feld gleich zeigen
        '<div class="newspace' + (projects.length ? "" : " on") + '" id="newProjectBox"><input id="newProjectName" placeholder="Name des Projekts, z. B. mein-tool" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="hint">Legt den Ordner ' + esc(projRoot) + '/&lt;Name&gt; an. Erlaubt: Buchstaben, Ziffern, Punkt, - und _.</div></div></div>' +
      '<div class="field"><label>Agent</label><div class="chips na-kinds" id="kindChips">' + kindChips(initialKind) + '</div><div class="hint" id="kindHint">' + esc(kindHint(initialKind)) + '</div></div>' +
      '<div class="field" id="firstMsg"' + (initialKind === "shell" ? " hidden" : "") + '><label for="nt">Erste Nachricht <span class="opt-l">optional</span></label><textarea id="nt" rows="4" placeholder="Was soll der Agent tun?"></textarea>' + H.dictBtn("nt") + '</div>' +
      // Arbeitsweise: nur für Projekte mit Git; welche Zeilen sichtbar sind, setzen wtSync und autoSync
      '<div class="na-card" id="naWork">' +
        // Eigener Worktree: Schalter, Branch und "Mit Agent zusammen" setzt wtSync
        '<div id="wtBox" hidden>' + naRow("wtL", "Eigener Worktree", "Eigener Ordner und Branch, frisch vom aktuellen main", "data-wt") +
          '<div class="newspace" id="wtNameBox"><input id="wtBranch" value="' + esc(wtSuggest()) + '" aria-label="Name des Branches" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="hint">Ordner &lt;Projekt&gt;-&lt;Branch&gt;. Einen vorhandenen Branch checkt er aus.</div></div></div>' +
        '<div class="na-row" id="wtWith" hidden><div class="na-l"><label for="wtAgent">Mit Agent zusammen</label><small>Im selben Ordner wie ein laufender Agent</small></div><select id="wtAgent"></select></div>' +
        // Autonom: nur für Projekte mit Git und echte Agents (keine Shell); sichtbar schaltet autoSync
        '<div id="autoBox" hidden>' + naRow("autoL", "Autonom", "Ohne Rückfragen bis zum gemergten PR, dann beendet er sich. Braucht eine erste Nachricht.", "data-autonom-new") + '</div>' +
        // Leitung: auch ohne Git und für jede Agent-Art, nur nicht für eine Shell und nicht im Formular fürs neue Projekt
        '<div id="leadBox" hidden>' + naRow("leadL", "Leitung", "Zerlegt die Aufgabe, legt dir einen Plan vor und steuert danach eigene Agents. Braucht eine erste Nachricht.", "data-lead-new") + '</div>' +
      '</div>' +
      // Modell, Modus, Effort, Name: eingeklappt, die Zusammenfassung zeigt die aktuelle Wahl
      '<details class="na-more" id="naMore"><summary><span class="na-st">Modell und Optionen</span><span class="na-sum" id="naSum"></span></summary><div class="na-body">' +
        '<div id="draftCfg" style="display:grid;gap:14px"' + (initialKind === "claude" ? "" : " hidden") + '>' + cfgFields(H.newCfg(), "new-") + '</div>' +
        '<div id="engCfg" style="display:grid;gap:14px"' + (initialKind === "claude" ? " hidden" : "") + '>' + (initialKind === "claude" ? "" : pickFields("new", initialKind, draft.eng[initialKind])) + '</div>' +
        '<div class="field" id="nameBox"' + (initialKind === "claude" || initialKind === "codex" ? "" : " hidden") + '><label for="nn">Name <span class="opt-l">optional</span></label><input id="nn" maxlength="80" autocomplete="off" placeholder="Wie die Unterhaltung heißen soll"><div class="hint">Ohne Namen benennt der Agent die Unterhaltung selbst.</div></div>' +
        // Kostendeckel nur bei Claude (waechter.js)
        (H.capField ? H.capField(initialKind === "claude") : "") +
      '</div></details>' +
      '<div class="na-foot"><button type="button" class="btn" data-close-btn>Abbrechen</button><button type="button" class="btn primary" data-start>Starten</button></div></div></div>';
    newKind = initialKind;
    H.picker($("#np"), { search: T("Projekt suchen"), label: T("Projekt"), foot: archBtnHTML, action: (x, q) => T("+ Neues Projekt „{q}“", { q: slug(q) }) });
    wtSync();
    favSync();
    naSum();
    loadModels(true);
  }
  // "Neuer Agent" mit Projekt, Agent-Art und Text als erster Nachricht (Backlog, Warteschlange). Gibt das Fenster zurück
  async function openSheetWith({ project, kind, text }) {
    await openSheet(project || undefined);
    const sh = $("#sheetHost .sheet.na"), nt = $("#nt"); if (!sh || !nt) return null;
    if (kind && (feat().kinds || []).includes(kind)) { const c = document.querySelector('#kindChips [data-kind="' + kind + '"]'); if (c) c.click(); }
    nt.value = text; nt.rows = Math.min(10, Math.max(3, text.split("\n").length));
    return sh;
  }
  const slug = q => String(q).trim().replace(/\s+/g, "-");
  // Zusammenfassung der eingeklappten Optionen: die gewählten Werte (Modus, Modell, Effort) hintereinander; ohne Optionen (Shell) weg
  function naSum() {
    const more = $("#naMore"), out = $("#naSum"); if (!more || !out) return;
    const box = [$("#draftCfg"), $("#engCfg")].find(b => b && !b.hidden);
    const vals = box ? [...box.querySelectorAll('.field[role="group"]')].map(f => { const p = f.querySelector('[aria-pressed="true"]'); return p ? (p.querySelector("b") || p).textContent.trim() : ""; }).filter(Boolean) : [];
    // Jeder Wert ein eigenes Stück, damit die Übersetzung (i18n.js) ihn erkennt; der Name bleibt wie getippt
    const nn = $("#nn"), name = nn && nn.value.trim() && !$("#nameBox").hidden ? nn.value.trim() : "";
    out.innerHTML = vals.map(v => '<span>' + esc(v) + '</span>').join(" · ") + (name ? (vals.length ? " · " : "") + '<span data-noi18n>„' + esc(name) + '“</span>' : "");
    more.hidden = !box && $("#nameBox").hidden;
  }
  // Nach jedem Tipp im Dialog (Modell, Modus, Agent gewechselt) die Zusammenfassung nachziehen
  document.addEventListener("click", e => { if (e.target && e.target.closest && e.target.closest(".sheet.na")) setTimeout(naSum, 0); });
  document.addEventListener("input", e => { if (e.target && e.target.id === "nn") naSum(); });
  // "+ Neues Projekt" aus der Suche gewählt: der Suchtext wird der Name (picker.js legt ihn in data-q ab)
  document.addEventListener("change", e => {
    const np = e.target; if (!np || np.id !== "np" || np.value !== "__new__" || !np.dataset.q) return;
    const nn = $("#newProjectName"); if (nn && !nn.value.trim()) nn.value = slug(np.dataset.q);
  }, true);
  // Eigener Worktree ist anfangs immer aus, auch wenn im Projektordner schon ein Agent läuft: wer einen will, schaltet ihn ein.
  // Erster Eintrag von "Mit Agent zusammen" folgt dem Schalter: eigener Worktree oder allein im Projektordner
  const wtAlone = on => T(on ? "Eigener Worktree" : "Keiner");
  // Startdialog nach dem gewählten Projekt einstellen: beim Öffnen und bei jedem Projektwechsel
  function wtSync() {
    const v = $("#np").value, box = $("#wtBox"), withBox = $("#wtWith"), sw = document.querySelector("[data-wt]");
    const git = v !== "__new__" && repos.includes(v), dir = projRootAbs + "/" + v;
    const on = false;
    box.hidden = !git;
    autoSync();
    sw.disabled = false; sw.setAttribute("aria-checked", String(on)); $("#wtNameBox").classList.toggle("on", on);
    const list = git ? H.S.agents.filter(a => projDir(a) === dir) : [];
    withBox.hidden = !list.length;
    $("#wtAgent").innerHTML = '<option value="">' + esc(wtAlone(on)) + '</option>' + list.map(a => '<option value="' + esc(a.id) + '" data-noi18n>' + esc((a.title || a.project) + (a.branch ? " (" + a.branch + ")" : "")) + '</option>').join("");
  }
  // Schalter "Autonom": nur bei Git-Projekten und nicht für eine Shell; "Leitung" überall außer Shell und neuem Projekt
  function autoSync() {
    const b = $("#autoBox"), np = $("#np"); if (!b || !np) return;
    b.hidden = !(np.value !== "__new__" && repos.includes(np.value)) || newKind === "shell";
    const l = $("#leadBox"); if (l) l.hidden = np.value === "__new__" || newKind === "shell";
  }
  // Mit einem Agent zusammen: kein eigener Worktree, also Schalter aus und gesperrt; zurück auf den ersten Eintrag wie beim Öffnen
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
      (u.models && u.models.length > 1 ? '<div class="ubox">' + u.models.map(m => row(esc(exactModel(m.model)), usd(m.cost) + '<small data-noi18n>' + esc(T("{rein} rein · {raus} raus", { rein: tok(m.in + m.cr + m.cw), raus: tok(m.out) })) + "</small>")).join("") + '</div>' : "") +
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
  // Titel und Text kommen fertig: fester Text (wird hier übersetzt) oder aus T() mit Platzhaltern. Danach geschützt
  // (data-noi18n), sonst tauschte i18n.js auch bekannte Wörter in eingesetzten Namen. o.raw: Inhalt des Nutzers.
  function confirmSheet(title, text, btns, o) {
    const tx = s => o && o.raw ? s : T(s);
    H.pending = btns.map(b => b.act || null);
    H.sheetMismatch = (o && o.mismatch) || "";
    const inp = o && o.input;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-labelledby="sheetTitle"><div class="grab"></div><h2 id="sheetTitle" data-noi18n>' + esc(tx(title)) + '</h2>' + (text ? '<div class="hint" data-noi18n>' + esc(tx(text)) + '</div>' : "") +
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
    if (H.qmSync) H.qmSync();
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
      '<div class="field"><label for="rpText">' + (idea ? "Was wünschst du dir?" : "Was ist passiert?") + '</label><textarea id="rpText" rows="6" placeholder="' + (idea ? "Was möchtest du tun können, und wofür brauchst du es?" : "Was hast du gemacht, was hast du erwartet, was kam stattdessen?") + '">' + esc(r.text) + '</textarea>' + H.dictBtn("rpText") + '</div>' +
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
  // Für die anderen Teile: Konstanten
  Object.assign(H, { closeSheet, de, exactModel, newReport, paintReport, setProjects, tok, usd, wtAlone });
})();
