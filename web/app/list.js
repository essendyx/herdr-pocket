// herdr App, Teil list.js. Agent-Liste: Zeilen der Agents, Shells, schlafende Agents, Projekte, Verbindungshinweis.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, countText, EFF, esc, GLOBE_SVG, home, isClaude, isDesk, KIND_NAME, MODE, modelName, morph, MUTE_SVG,
    PL, RANK, SHORT, state, store, T, TERM_SVG, usesBrowser } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const autoBlockHTML = (...a) => H.autoBlockHTML(...a);
  // Ampel fürs Abo-Limit: Verbrauch gegen die schon vergangene Zeit des Fensters (len: 5 h bzw. 7 Tage, endet bei resetsAt).
  // Hochgerechnet auf das ganze Fenster (proj): unter 90 % reicht es (ok), bis 100 % wird es knapp (tight), darüber ist
  // das Limit vor dem Zurücksetzen erreicht (over, reachAt: wann). Im ersten Zehntel des Fensters zählt es wie ein Zehntel,
  // sonst färbt schon ein kleiner Anfangsverbrauch rot.
  function limitPace(w, len, now) {
    const done = Math.min(1, Math.max(0, 1 - (w.resetsAt - now) / len)), start = w.resetsAt - len;
    const proj = w.pct >= 100 ? 100 : w.pct / Math.max(done, 0.1);
    const lv = w.pct >= 100 || proj > 100 ? "over" : proj >= 90 ? "tight" : "ok";
    // Zeitpunkt beim tatsächlichen Tempo bisher
    const reachAt = lv === "over" && w.pct < 100 && done > 0 ? start + len * done * 100 / w.pct : 0;
    return { done: Math.round(done * 100), proj: Math.round(proj), lv, reachAt: reachAt && reachAt < w.resetsAt ? reachAt : 0 };
  }
  const briefHTML = (...a) => H.briefHTML(...a);
  const hashStr = (...a) => H.hashStr(...a);
  const hereLabel = (...a) => H.hereLabel(...a);
  const keepFocus = (...a) => H.keepFocus(...a);
  const openAgent = (...a) => H.openAgent(...a);
  const previewsOf = (...a) => H.previewsOf(...a);
  const refreshState = (...a) => H.refreshState(...a);
  const tsearchHTML = (...a) => H.tsearchHTML(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ act, ago, agentRows, limitPace, renderConn, renderList, toast, wake });
  // Limit-Anzeige: Tippen oder Enter zeigt die Erklärung der Ampel (am Handy gibt es keinen Tooltip)
  function quotaTip(el) {
    H.confirmSheet(el.getAttribute("data-quotatip"), el.getAttribute("data-tip") + " " + T("Ampel: grün reicht bis zum Zurücksetzen, gelb wird knapp, rot erreicht das Limit vorher. Der Strich auf dem Balken zeigt die vergangene Zeit."), [{ l: T("OK") }]);
  }
  document.addEventListener("click", e => { const q = e.target.closest && e.target.closest("[data-quotatip]"); if (q) quotaTip(q); });
  document.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.closest && e.target.closest("[data-quotatip]")) { e.preventDefault(); quotaTip(e.target.closest("[data-quotatip]")); } });
  const openSession = (...a) => H.openSession(...a);
  // Suche über der Liste: Titel, Projekt und Ordner
  const textMatch = a => { const q = state.q.toLowerCase(); return !q || (a.title + " " + a.project + " " + projDir(a)).toLowerCase().includes(q); };
  // Fertige Agents, die gerade in der Liste stehen (Suche und Statusfilter), für "Als gesehen markieren"
  const doneShown = () => H.S.agents.filter(a => shown(a) === "done" && textMatch(a) && (!state.filter || state.filter === "done"));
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
  // Archiv: volle Pfade vom Server (S.archived). Nur ein Vermerk in der App, der Ordner bleibt, wie er ist.
  const archDirs = () => H.S.archived || [];
  const isArch = d => archDirs().includes(d);
  function toggleArch(dir, on) {
    const prev = archDirs();
    H.S.archived = prev.filter(d => d !== dir).concat(on ? [dir] : []);
    renderList();
    API.put("/api/projects/archive", { project: projName(dir), on }).then(() => { toast(on ? "Archiviert, der Ordner bleibt unverändert" : "Aus dem Archiv geholt"); loadProjList(true); },
      e => { H.S.archived = prev; renderList(); toast(e.message); });
  }
  // Alle Ordner im Projektordner (auch ohne Fenster, Worktrees, Archiv) für die Projektliste: beim Anzeigen nachladen,
  // höchstens alle 30 s (auch nach einem Fehler, sonst fragte jedes Neuzeichnen gleich wieder)
  let projTry = 0, projLoading = false;
  function loadProjList(force) {
    if (projLoading || (!force && Date.now() - projTry < 30000)) return;
    projLoading = true; projTry = Date.now();
    API.get("/api/projects").then(r => { if (H.setProjects) H.setProjects(r); }, () => {})
      .finally(() => { projLoading = false; if (state.list === "projects") renderList(); });
  }
  // __TEMP__: Ordner für Wegwerf-Chats. Ein Chat daraus lässt sich einem Projekt zuordnen (nur in der App, er arbeitet
  // weiter in __TEMP__). Ruhen dort viele alte Chats, weist die Projektliste darauf hin; gelöscht wird nichts.
  const TEMP = "__TEMP__", TEMP_OLD_DAYS = 7, TEMP_OLD_MIN = 5;
  const rootDir = () => String(H.S.projectsRoot || "").replace(/\/+$/, "");
  const tempDir = () => rootDir() + "/" + TEMP;
  const inTemp = a => { const d = (a && (a.home || a.cwd)) || ""; return !!rootDir() && (d === tempDir() || d.startsWith(tempDir() + "/")); };
  const tempOld = () => [...H.S.agents, ...sleepers()].filter(a => inTemp(a) && !a.proj && Date.now() - (a.lastActive || a.sleptAt || a.since || 0) > TEMP_OLD_DAYS * 86400000).length;
  function tempNote() {
    const n = tempOld();
    return n >= TEMP_OLD_MIN ? '<div class="tempnote" role="note">' + esc(T("In __TEMP__ ruhen {n} Chats seit über einer Woche. Ordne sie über ihr Menü einem Projekt zu oder beende sie. Gelöscht wird nichts.", { n })) + '</div>' : "";
  }
  async function assignSheet(a) {
    if (!H.projList) { try { H.setProjects(await API.get("/api/projects")); } catch (_) {} }
    const opts = ((H.projList || {}).projects || []).filter(n => n !== TEMP);
    if (!opts.length) { toast("Noch kein anderes Projekt"); return; }
    const sel = a.proj ? projName(a.proj) : "";
    H.pending = [v => assignChat(a, v), null];
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="' + esc(T("Projekt zuordnen")) + '"><div class="grab"></div><h2>Projekt zuordnen</h2>' +
      '<div class="hint">Der Chat steht dann in der Liste unter diesem Projekt. Er arbeitet weiter im Ordner __TEMP__, verschoben wird nichts.</div>' +
      '<div class="field"><label for="sheetIn">Projekt</label><select id="sheetIn">' + opts.map(n => '<option value="' + esc(n) + '"' + (n === sel ? " selected" : "") + ' data-noi18n>' + esc(n) + '</option>').join("") + '</select></div>' +
      '<div class="stack"><button type="button" class="btn primary" data-act="0">Zuordnen</button><button type="button" class="btn" data-act="1">Abbrechen</button></div></div></div>';
    H.picker($("#sheetIn"), { search: T("Projekt suchen"), label: T("Projekt") });
  }
  function assignChat(a, project) {
    if (!a || !a.sessionId) return;
    return act(() => API.put("/api/chats/project", { session: a.sessionId, project: project || null }), project ? T("Zugeordnet: {p}", { p: project }) : "Zuordnung aufgehoben")
      .then(() => refreshState()).catch(() => {});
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
  // Von einem Plugin angehaltene Nachricht (cache-tax): wartet auf deine Entscheidung wie bei einer Freigabe
  const shown = a => ((a.held || a.leadPlan) && a.status !== "working" && a.status !== "blocked" ? "blocked" : a.status === "done" && (a.seen || H.seenDone[a.id] === a.since) ? "idle" : a.status);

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

  // Agent-Zeilen
  // Jeder Agent ist eine Karte mit drei Zeilen (siehe rowLines), links der Kasten mit dem Projekt. Was erst beim Überfahren mit
  // der Maus erscheint (Klasse hov), hat seinen Platz schon vorher: die Karte ändert dabei nie Höhe oder Breite.
  const X_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  // Zeile: ein div mit einem Knopf über die ganze Fläche (öffnen bzw. aufwecken) und daneben eigenen Knöpfen
  // (Erlauben, Ablehnen, Neu ...), statt Knöpfen im Knopf. Beschriftet über Projekt, Titel und Zeit.
  const cardId = id => "c" + hashStr(String(id));
  // Vorn das Projekt, dahinter der Titel. Heißt der Agent wie das Projekt, steht es nur einmal da. In der Ansicht eines
  // Projekts (inGroup) entfällt das Projekt, der Titel steht vorn.
  const titleOf = (a, inGroup) => inGroup ? a.title || a.project : a.title && a.title !== a.project ? a.title : "";
  // Lieblingsprojekt: derselbe Stern wie in der Projektliste vor dem Namen
  const projHTML = (a, cid, inGroup) => inGroup ? "" : '<span class="proj" id="' + cid + 'p" data-noi18n>' + (isFav(projDir(a)) ? '<span class="favmark" role="img" title="Favorit" aria-label="Favorit">' + STAR_SVG + '</span>' : "") + esc(a.project) + '</span>';
  const labelIds = (cid, inGroup) => (inGroup ? "" : cid + "p ") + cid + "t " + cid + "s";
  // Über die Fernsteuerung (MCP, start_agent) gestartet: kleine Marke in der Zeile, auch schlafend und beendet
  const originHTML = a => a.origin === "mcp" ? '<span class="originmark" title="Über die Fernsteuerung (MCP) gestartet">MCP</span>' : "";
  // Autonom (bis zum gemergten PR, beendet sich selbst): eigene Marke in der Zeile laufender Agents
  const autoHTML = a => a.autonomous ? '<span class="originmark automark" title="Autonom: arbeitet ohne Rückfragen bis zum gemergten PR und beendet sich dann selbst">Autonom</span>' : "";
  // Leitagent: Marke "Leitung"; Teilagent: "von <Projekt des Leitagents>", ohne gefundenen Leitagent nur "Teilagent".
  // Eine Marke, wie die anderen, also ändert sich die Zeilenhöhe nicht. Teilagents bekommen nicht zusätzlich die Marke MCP.
  function leadHTML(a) {
    if (a.lead) return '<span class="originmark leadmark" title="' + esc(I18N.t("Leitung: zerlegt die Aufgabe und steuert eigene Agents")) + '">' + esc(I18N.t("Leitung")) + '</span>';
    if (!a.parent) return "";
    const p = byId(a.parent);
    return '<span class="originmark childmark" data-noi18n title="' + esc(I18N.t("Teilagent eines Leitagents, gestartet nach dem Plan")) + '">' + esc(p ? T("von {projekt}", { projekt: p.project }) : T("Teilagent")) + '</span>';
  }
  // Text im Eingabefeld, der noch nicht abgeschickt ist: Marke mit Stift, pulsiert ruhig (nur die Deckkraft, die Zeile bleibt
  // gleich groß). Beim offenen Agent steht sie still, dort sieht man den Text ja.
  const hasDraft = id => !!String((H.drafts || {})[id] || "").trim();
  const DRAFT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/></svg>';
  const draftHTML = (a, cur) => hasDraft(a.id) ? '<span class="draftmark' + (cur ? " still" : "") + '" title="Im Eingabefeld steht Text, der noch nicht gesendet ist">' + DRAFT_SVG + '<span>Entwurf</span></span>' : "";
  // Nur neu zeichnen, wenn bei einem Agent ein Entwurf dazukommt oder wegfällt, nicht bei jedem Buchstaben
  let draftSig = "";
  H.draftMarks = () => {
    const sig = Object.keys(H.drafts || {}).filter(hasDraft).sort().join("|");
    if (sig === draftSig) return;
    draftSig = sig;
    if (H.loaded) renderList();
  };
  // Zeile 1 ist fest, die Zeilen 2 und 3 bestehen aus Bausteinen (Einstellungen > Allgemein > Liste, agentRows.three), bei jedem
  // Eintrag gleich viele, auch wenn Angaben fehlen: so springt beim Öffnen und Überfahren nichts. Reihenfolge und Vorgabe wie
  // in server/agentrows.ts. Bis die Einstellungen da sind, gilt der letzte Stand des Geräts. Früher war die Anzahl der Zeilen
  // wählbar: davon zählt nur noch three, Unlesbares ergibt die Vorgabe.
  const ROW_PARTS = ["title", "kind", "model", "mode", "effort", "branch", "plan", "ctx", "cost"];
  function agentRows() {
    const r = (H.settings && H.settings.agentRows) || store.get("agentRows", null), t = r && r.three;
    return Array.isArray(t) && t.length === 2 && t.every(Array.isArray) ? t : [["title"], ["kind", "model", "mode", "effort", "branch"]];
  }
  // Eine Zeile ohne Bausteine entfällt überall; in der Ansicht eines Projekts steht der Titel schon vorn
  function rowLines(inGroup) {
    return agentRows().map(p => ROW_PARTS.filter(x => p.includes(x) && !(inGroup && x === "title"))).filter(p => p.length);
  }
  // Text je Baustein, leer: der Agent hat die Angabe nicht, dann entfällt sie samt Trennpunkt. Der normale Modus
  // steht nur bei Claude (dort heißt er "Fragt").
  const ROW_TEXT = {
    kind: a => T(KIND_NAME[a.kind || "claude"] || a.kind),
    model: a => !a.model ? "" : isClaude(a) ? modelName(a.model).split(" ")[0] : H.engModelName(a.kind, a.model),
    mode: a => !a.mode ? "" : isClaude(a) ? T((MODE[a.mode] || MODE.default).s) : a.mode === "default" ? "" : T(H.engModeName(a.kind, a.mode)),
    effort: a => !a.effort || a.effort === "default" ? "" : T(EFF[a.effort] || a.effort),
    branch: a => a.branch || "",
    plan: a => a.plan && a.plan.length ? T("Plan {n}/{m}", { n: a.plan.filter(x => x[1] === "done").length, m: a.plan.length }) : "",
    ctx: a => a.ctx > 0 ? T("Kontext {n} %", { n: Math.min(100, Math.round(a.ctx)) }) : "",
    cost: a => a.usage && a.usage.msgs ? H.usd(a.usage.cost) : "",
  };
  const rowsHTML = (a, lines, title) => lines.map(p => '<span class="rline" data-noi18n>' +
    p.map(x => x === "title" ? title : esc(ROW_TEXT[x](a))).filter(Boolean).join(" · ") + '</span>').join("");
  const rowCls = low => low ? " tlow" : "";
  // Kasten: die ersten beiden Buchstaben des Projekts auf dessen Farbe. Die Nummer vergibt der Server einmal je Projekt
  // (server/projectcolors.ts), ohne Nummer ist der Kasten grau. Je Farbe [Fläche, Schrift], in hell und dunkel gleich, Kontrast
  // mindestens 4,5:1; Nachbarn unterscheiden sich in Farbton und Helligkeit. Reihenfolge nicht ändern, sonst wechseln
  // Projekte ihre Farbe. Nur Schmuck für Screenreader: der Projektname steht daneben.
  const PROJ_COLORS = [
    ["#c84341", "#ffffff"], ["#bbdb94", "#233407"], ["#00435d", "#c7ebfe"], ["#be4487", "#ffffff"], ["#e5cc80", "#392c00"],
    ["#004744", "#bff0ec"], ["#885acb", "#ffffff"], ["#fdbe94", "#482304"], ["#074a24", "#cdefd5"], ["#386dd5", "#ffffff"],
    ["#febab4", "#4b1d1b"], ["#2f4505", "#dbecc8"], ["#057aa5", "#ffffff"], ["#feb4d7", "#471d33"], ["#4b3b00", "#f0e4bf"],
    ["#107f7a", "#ffffff"], ["#d6c2fd", "#33244b"], ["#602d00", "#feddc8"], ["#098342", "#ffffff"], ["#b4cffe", "#1a2d51"],
    ["#642724", "#fddbd8"], ["#577d09", "#ffffff"], ["#91d8fe", "#003347"], ["#5f2644", "#fed9e9"], ["#896f09", "#ffffff"],
    ["#78e3dc", "#033633"], ["#453065", "#e8dffd"], ["#b05a02", "#ffffff"], ["#9ce1ae", "#0a371b"], ["#223b6c", "#d7e5ff"]];
  const projLetters = p => [...[...String(p || "").normalize("NFC")].filter(c => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join("").toUpperCase()].slice(0, 2).join("") || "?";
  function tileHTML(a) {
    const c = PROJ_COLORS[a.projectColor];
    return '<span class="ptile"' + (c ? ' style="background:' + c[0] + ';color:' + c[1] + '"' : "") + ' aria-hidden="true" data-noi18n>' + esc(projLetters(a.project)) + '</span>';
  }
  // Scharf nach dem ersten Tippen (events.js, twice): übersteht das Neuzeichnen der Liste
  const armCls = k => H.armed === k ? " armed" : "";
  // Schlafender Agent: ausgegraut mit hohlem Punkt, Tippen weckt ihn auf und öffnet den Chat
  function sleepCardHTML(a, inGroup, g) {
    const cid = cardId(a.id), t = titleOf(a, inGroup), lines = rowLines(inGroup), low = lines.some(p => p.includes("title"));
    const title = '<span class="title" id="' + cid + 't"><b class="zz" data-i18n>Schläft</b>' + (t ? ' · ' + esc(t) : "") + '</span>';
    return '<div class="card arow sleeping' + rowCls(low) + (inGroup ? " noproj" : "") + '" data-card="' + esc(a.id) + '">' +
      '<button type="button" class="cardhit" data-wake="' + esc(a.sessionId) + '" title="Schläft, tippen zum Aufwecken" aria-labelledby="' + labelIds(cid, inGroup) + '"></button>' +
      tileHTML(a) + (g ? countHTML(g) : "") + '<span class="dot sleep"></span>' + projHTML(a, cid, inGroup) + (low ? "" : title) +
      '<span class="time">' + originHTML(a) + (g ? "" : '<button type="button" class="rowx hov forget' + armCls("forget:" + a.sessionId) + '" data-armkey data-forget="' + esc(a.sessionId) + '" title="Aus der Liste entfernen" aria-label="Aus der Liste entfernen">' + X_SVG + '</button>') +
      '<span class="ago" id="' + cid + 's">' + esc(ago(a.lastActive || a.sleptAt)) + '</span></span>' + (g ? groupRows(a, g, lines, title, cid) : rowsHTML(a, lines, title)) + '</div>';
  }
  // Ehemaliger Agent (beendet, Fenster zu, VM neu gestartet; über stop_agent archiviert): ausgegraut, Tippen setzt die
  // Sitzung nach Rückfrage fort
  function endedCardHTML(x, inGroup) {
    const cid = cardId("ended:" + x.key), t = titleOf(x, inGroup), can = canResume(x), lines = rowLines(inGroup), low = lines.some(p => p.includes("title"));
    const title = '<span class="title" id="' + cid + 't"><b class="zz" data-i18n>' + (x.archived ? "Archiviert" : "Beendet") + '</b>' + (t ? ' · ' + esc(t) : "") + '</span>';
    return '<div class="card arow ended' + rowCls(low) + (inGroup ? " noproj" : "") + '" data-card="ended:' + esc(x.key) + '">' +
      '<button type="button" class="cardhit" data-ended-open="' + esc(x.key) + '" title="' + (can ? "Beendet, tippen zum Fortsetzen" : "Beendet, lässt sich nicht fortsetzen") + '" aria-labelledby="' + labelIds(cid, inGroup) + '"></button>' +
      tileHTML(x) + '<span class="dot ended"></span>' + projHTML(x, cid, inGroup) + (low ? "" : title) +
      '<span class="time">' + originHTML(x) +
      '<button type="button" class="rowx hov forget' + armCls("forget:" + x.key) + '" data-armkey data-ended-forget="' + esc(x.key) + '" title="Aus der Liste entfernen" aria-label="Aus der Liste entfernen">' + X_SVG + '</button>' +
      '<span class="ago" id="' + cid + 's">' + esc(ago(x.endedAt)) + '</span></span>' + rowsHTML(x, lines, title) + '</div>';
  }
  // Projekt mit mehreren Agents: eine Karte für alle. Sie zeigt den wichtigsten (wartet, fertig, der offene, arbeitet, zuletzt
  // benutzt) mit seinem Status, darunter, was die Agents zusammen tun. Die einzelnen stehen als Reiter im Chat.
  const stateOf = a => a.sleeping ? "sleep" : shown(a);
  function leadOf(g) {
    const rank = a => ({ blocked: 0, done: 1, sleep: 5 })[stateOf(a)] ?? (a.id === state.agent ? 2 : stateOf(a) === "working" ? 3 : 4);
    // Arbeitende nach Beginn der Arbeit, sonst wechselte die Karte mit jeder Ausgabe den Agent; Wartende: der älteste zuerst
    const at = a => stateOf(a) === "working" ? a.since || 0 : recency(a);
    return [...g].sort((x, y) => rank(x) - rank(y) || (rank(x) ? at(y) - at(x) : (x.since || 0) - (y.since || 0)) || String(x.id).localeCompare(String(y.id)))[0];
  }
  const leadWas = new Map();
  const G_WORD = { blocked: "Wartet", done: "Fertig", working: "Arbeitet", idle: "Bereit", sleep: "Schläft" };
  function groupText(g) {
    const n = s => g.filter(a => stateOf(a) === s).length;
    const part = (s, one, other) => n(s) ? [PL(n(s), one, other)] : [];
    return PL(g.length, "{n} Agent", "{n} Agents") + ": " + [...part("blocked", "{n} wartet", "{n} warten"), ...part("working", "{n} arbeitet", "{n} arbeiten"),
      ...part("done", "{n} fertig", "{n} fertig"), ...part("idle", "{n} bereit", "{n} bereit"), ...part("sleep", "{n} schläft", "{n} schlafen")].join(", ");
  }
  // Zeilen 2 und 3 der Projektkarte: gleich viele wie bei den anderen. Die Übersicht nimmt die erste Zeile ohne Titel
  function groupRows(a, g, lines, title, cid) {
    const i = lines.findIndex(p => !p.includes("title")), sum = '<span id="' + cid + 'g">' + esc(groupText(g)) + '</span>';
    return lines.map((p, k) => k === i ? '<span class="rline" data-noi18n>' + sum + '</span>' : i < 0 && !k ? '<span class="rline" data-noi18n>' + title + ' · ' + sum + '</span>' : rowsHTML(a, [p], title)).join("");
  }
  const countHTML = g => '<span class="pcount" aria-hidden="true" data-noi18n>' + g.length + '</span>';
  function cardHTML(a, inGroup, g) {
    if (a.sleeping) return sleepCardHTML(a, inGroup, g);
    const st = shown(a), cid = cardId(a.id);
    const cur = isDesk() && (g || [a]).some(x => x.id === state.agent);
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
    } else if (a.leadPlan && !a.held && st === "blocked") {
      // Plan des Leitagents wartet auf die Entscheidung: im Chat ansehen und freigeben
      ask = '<div class="ask"><code>' + esc(PL(a.leadPlan.count, "Plan mit {n} Teilaufgabe", "Plan mit {n} Teilaufgaben")) + '</code><div class="btnrow"><button type="button" class="btn primary" data-agent="' + esc(a.id) + '">' + esc(I18N.t("Entscheiden")) + '</button></div></div>';
    } else if (a.held && st === "blocked") {
      // Nachricht angehalten (Cache kalt): im Chat senden oder verwerfen
      ask = '<div class="ask"><code>' + esc(I18N.t(a.held.title)) + '</code><div class="btnrow"><button type="button" class="btn primary" data-agent="' + esc(a.id) + '">' + esc(I18N.t("Entscheiden")) + '</button></div></div>';
    }
    // Lange nichts mehr passiert: die Zeile tritt zurück
    const old = st === "idle" && Date.now() - recency(a) > 86400000;
    // Tooltip: Ordner und Branch
    const where = home(projDir(a)) + (a.branch ? " · " + a.branch : "");
    const lines = rowLines(inGroup), low = lines.some(p => p.includes("title"));
    const title = '<span class="title" id="' + cid + 't">' + (a.tip ? '<span class="tipmark" title="' + esc(I18N.t("Offener Tipp")) + '">✦</span> ' : "") + (g ? '<b class="gword">' + esc(T(G_WORD[st])) + '</b>: ' + esc(a.title || a.project) : esc(titleOf(a, inGroup))) + '</span>';
    // Was sonst an der Karte des einzelnen Agents stünde, zählt hier für alle im Projekt
    const all = g || [a], draft = all.find(x => hasDraft(x.id)), web = all.some(usesBrowser), prNew = all.reduce((n, x) => n + (x.prNew > 0 ? Number(x.prNew) : 0), 0), ports = all.flatMap(previewsOf);
    return '<div class="card arow' + rowCls(low) + (st === "blocked" ? " is-blocked" : "") + (cur ? " cur" : "") + (old ? " old" : "") + (inGroup ? " noproj" : "") + '" data-card="' + esc(a.id) + '">' +
      '<button type="button" class="cardhit" data-agent="' + esc(a.id) + '"' + (cur ? ' aria-current="true"' : "") + ' title="' + esc(where) + '" data-noi18n aria-labelledby="' + labelIds(cid, inGroup) + (g && lines.length ? " " + cid + "g" : "") + '"></button>' +
      tileHTML(a) + (g ? countHTML(g) : "") + '<span class="dot ' + esc(st) + '"></span>' + projHTML(a, cid, inGroup) + (low ? "" : title) +
      '<span class="time' + (!g && H.canNewChat(a) ? " hasnew" : "") + '">' + (a.muted || a.projectMuted ? '<span class="mutemark" role="img" title="' + (a.projectMuted ? "Projekt stummgeschaltet" : "Mitteilungen aus") + '" aria-label="' + (a.projectMuted ? "Projekt stummgeschaltet" : "Mitteilungen aus") + '">' + MUTE_SVG + '</span>' : "") +
      (draft ? draftHTML(draft, isDesk() && draft.id === state.agent) : "") +
      // In der Ansicht eines Projekts unterscheidet der Branch die Agents (Worktrees), dort steht er in der Zeile
      (inGroup && a.branch && !lines.some(p => p.includes("branch")) ? '<code class="br" data-noi18n>' + esc(a.branch) + '</code>' : "") +
      (web && H.S.browser ? '<button type="button" class="bmark" data-open-browser title="Browser live ansehen" aria-label="Browser live ansehen">' + GLOBE_SVG + '</button>' : "") +
      (prNew ? '<span class="bmark prcmark" data-noi18n title="' + esc(PL(prNew, "{n} neuer PR-Kommentar", "{n} neue PR-Kommentare")) + '">PR ' + prNew + '</span>' : "") +
      ports.slice(0, 1).map(p => '<button type="button" class="bmark pmark" data-preview="' + Number(p.port) + '" title="Dev-Server ansehen">:' + Number(p.port) + '</button>').join("") +
      autoHTML(a) + leadHTML(a) + (a.parent ? "" : originHTML(a)) + '<span class="ago" id="' + cid + 's">' + esc(ago(st === "working" ? a.since : a.lastActive || a.since, st)) + '</span>' +
      // Neue Anfrage (Verlauf leeren): beim Überfahren anstelle der Zeit, im selben Platz. Nur wenn der Agent nichts tut.
      // Auf der Karte eines Projekts nicht: dort wäre unklar, welchen Verlauf es leert.
      (!g && H.canNewChat(a) ? '<button type="button" class="rownew hov' + armCls("newchat:" + a.id) + '" data-armkey data-newchat="' + esc(a.id) + '" title="Verlauf leeren und neue Anfrage stellen">Neu</button>' : "") + '</span>' +
      (g ? groupRows(a, g, lines, title, cid) : rowsHTML(a, lines, title)) +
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
  // Worktree eines Projekts (nicht von der App angelegt): Ordner, Branch, Agent darin starten
  function wtRowHTML(w) {
    return '<div class="shell wtrow"><div class="shell-main"><span class="sh-ic">' + TERM_SVG + '</span><span class="sh-t"><b data-noi18n>' + esc(w.name) + '</b>' +
      '<code data-noi18n>' + esc(w.branch || home(rootDir() + "/" + w.name)) + '</code></span>' + (w.archived ? '<span class="pill">' + esc(T("Archiv")) + '</span>' : "") + '</div>' +
      '<div class="btnrow"><button type="button" class="btn" data-start-in="' + esc(w.name) + '">Agent darin starten</button></div></div>';
  }
  // Schlafende Agents (beendet, um RAM zu sparen) stehen als Zeilen zwischen den anderen, sortiert nach letzter Nachricht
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

  // Ehemalige Agents: Liste vom Server (GET /api/history), erst geladen, wenn sie gebraucht wird. Der Zustand nennt nur
  // Anzahl und Stand (S.ended.rev); weicht der Stand ab, wird neu geladen.
  const ended = { rev: null, items: [], busy: false, failAt: 0 };
  const endedN = () => (H.S.ended && H.S.ended.n) || 0;
  const canResume = x => !!x.sessionId && H.RESUMABLE(x);
  function loadEnded() {
    const want = H.S.ended ? H.S.ended.rev : 0;
    if (ended.busy || ended.rev === want || Date.now() - ended.failAt < 10_000) return;
    ended.busy = true;
    API.get("/api/history").then(r => { Object.assign(ended, { rev: want, items: r.items || [], busy: false }); renderList(); },
      () => { ended.busy = false; ended.failAt = Date.now(); });
  }
  const endedByKey = key => ended.items.find(x => x.key === key);
  function openEnded(key) {
    const x = endedByKey(key); if (!x) return;
    if (!canResume(x)) { toast("Dieser Agent lässt sich nicht fortsetzen"); return; }
    openSession({ sessionId: x.sessionId, kind: x.kind, project: x.project, cwd: x.cwd });
  }
  // sure = schon bestätigt (zweites Tippen auf das X), sonst mit Rückfrage (Menü)
  function forgetEnded(key, sure) {
    const x = endedByKey(key); if (!x) return;
    const go = () => act(() => API.del("/api/history/" + H.enc(x.key))).then(() => { ended.items = ended.items.filter(y => y.key !== key); renderList(); refreshState(); }).catch(() => {});
    if (sure) { go(); return; }
    H.confirmSheet("Aus der Liste entfernen?", T("„{titel}“ verschwindet aus der Liste der beendeten Agents. Die Sitzung selbst bleibt erhalten.", { titel: x.title || x.project }), [
      { l: "Entfernen", kind: "danger", act: go }, { l: "Abbrechen" }]);
  }
  function toggleEnded() { H.store.set("endedOpen", !H.store.get("endedOpen", false)); renderList(); }
  // Abschnitt "Beendet" unter der Agent-Liste (aufklappbar) bzw. in der Ansicht eines Projekts (nur dessen Agents)
  function endedHTML(match, dir) {
    const n = endedN();
    if (!n) return "";
    const open = !!dir || H.store.get("endedOpen", false);
    if (open) loadEnded();
    // Was inzwischen wieder läuft oder schläft, steht oben schon (die Liste im Gerät kann älter sein als der Zustand)
    const busy = new Set(H.S.agents.map(a => a.sessionId).concat((H.S.sleeping || []).map(x => x.sessionId)).filter(Boolean));
    const items = open ? ended.items.filter(x => !(x.sessionId && busy.has(x.sessionId)) && match(x) && (!dir || projDir(x) === dir)) : [];
    if (dir) return items.length ? '<div class="section-h" data-k="h-ended"><span>Beendet</span></div><div class="list rows" data-k="l-ended">' + items.map(x => endedCardHTML(x, true)).join("") + '</div>' : "";
    let h = '<div class="section-h endedh" data-k="h-ended"><button type="button" class="sec-t endedtoggle" data-ended-toggle aria-expanded="' + open + '"><span>Beendet</span><b>' + n + '</b>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></div>';
    if (!open) return h;
    if (ended.rev === null) return h + '<div class="loading">Lade …</div>';
    if (!items.length) return h + '<div class="empty">Kein beendeter Agent passt.</div>';
    return h + '<div class="list rows" data-k="l-ended">' + items.map(x => endedCardHTML(x)).join("") + '</div>';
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
    // Punkt im Browser-Tab: wartet einer (orange) geht vor fertig und ungelesen (grün); schlafende zählen nicht
    const awake = H.S.agents.filter(a => !a.sleeping).map(shown);
    H.setFavDot(awake.includes("blocked") ? "blocked" : awake.includes("done") ? "done" : "");
    const countsHTML = ["blocked", "working", "done", "idle"].map(s =>
      '<button type="button" class="count" data-filter="' + s + '" aria-pressed="' + (state.filter === s) + '"><span class="dot ' + s + '"></span><span class="n">' + c[s] + '</span>' + SHORT[s] + '</button>').join("");
    keepFocus($("#counts"), () => { if ($("#counts").innerHTML !== countsHTML) $("#counts").innerHTML = countsHTML; });
    // Abo-Verbrauch wie im Entwurf: 5 Stunden und Woche, mit Zeitpunkt des Zurücksetzens
    // Ampel je Fenster (limitPace): Balken in Grün, Gelb oder Rot, der Strich darauf zeigt die vergangene Zeit
    // Tippen (am Handy gibt es keinen Tooltip) öffnet die Erklärung als Sheet, siehe data-quotatip unten
    const U = H.S.usage, now = Date.now(), qw = (name, label, w, len) => {
      if (!w) return "";
      const at = ts => { const d = new Date(ts), t = d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" }); return ts - now < 86400000 ? t : I18N.date(d, { weekday: "short" }) + " " + t; };
      const when = at(w.resetsAt), p = limitPace(w, len, now);
      const tip = T("Zurückgesetzt {zeit}.", { zeit: when }) + " " + T("{p} % verbraucht, {t} % der Zeit vergangen.", { p: String(w.pct), t: String(p.done) }) + " " +
        (p.lv === "over" ? (w.pct >= 100 ? T("Limit erreicht.") : p.reachAt ? T("Bei gleichem Tempo ist das Limit {zeit} erreicht.", { zeit: at(p.reachAt) }) : T("Bei gleichem Tempo ist das Limit vor dem Zurücksetzen erreicht.")) : p.lv === "tight" ? T("Wird bei gleichem Tempo knapp.") : T("Reicht bei gleichem Tempo bis zum Zurücksetzen."));
      return '<span class="q" role="button" tabindex="0" data-quotatip="' + esc(name + " · " + T(label)) + '" data-tip="' + esc(tip) + '" title="' + esc(tip) + '" aria-label="' + esc(name + " " + label + ": " + tip) + '">' + label + ' <span class="mini ' + p.lv + '"><i style="width:' + w.pct + '%"></i><b style="left:' + p.done + '%"></b></span>' + w.pct + ' %<small>' + esc(when) + '</small></span>';
    };
    // Je Abo eine Zeile: Claude (Statuszeile) und ChatGPT (aus den Codex-Verläufen)
    const C = H.S.usageCodex, line = (name, u) => '<div class="qline"><span>' + name + '</span>' + (qw(name, "5 h", u.five, 5 * 3600_000) || '<span class="q"></span>') + (qw(name, "Woche", u.week, 7 * 86400_000) || '<span class="q"></span>') + '</div>';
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
    $("#q").placeholder = state.list === "projects" ? "Projekt suchen" : "Projekt oder Thema suchen";

    const q = state.q.toLowerCase();
    let h = "";
    if (!H.loaded) h = '<div class="loading">Lade …</div>';
    else if (state.list === "projects" && state.project) {
      const dir = state.project;
      const all = H.S.agents.filter(a => projDir(a) === dir);
      const g = all.filter(textMatch).sort((x, y) => RANK[shown(x)] - RANK[shown(y)]).concat(sleepers().filter(x => projDir(x) === dir && textMatch(x)).sort((x, y) => recency(y) - recency(x)));
      const sh = H.S.shells.filter(x => projDir(x) === dir);
      loadProjList(); if (canFav(dir)) H.ovEnsure();
      h += '<div class="crumb"><button type="button" data-projects-back><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg>Alle Projekte</button></div>' +
        '<div class="space-hrow"><h2 class="space-h" data-noi18n>' + esc(projName(dir)) + '</h2>' + (canFav(dir) ? favBtn('data-fav="' + esc(dir) + '"', isFav(dir)) : "") + '</div><div class="space-sub"><span data-noi18n>' + esc(home(dir)) + '</span> · ' + esc(countText(all.length, sh.length)) + (isArch(dir) ? ' · ' + esc(T("archiviert")) : "") + '</div>';
      if (dir === tempDir()) h += tempNote();
      else if (canFav(dir)) h += H.ovStatusHTML(projName(dir));
      if (g.length) h += '<div class="section-h"><span>Agents</span></div><div class="list rows">' + g.map(a => cardHTML(a, true)).join("") + '</div>';
      if (all.length && !g.length) h += '<div class="empty" data-noi18n>' + esc(T("Kein Agent passt zu „{q}“.", { q: state.q })) + '</div>';
      if (sh.length) h += '<div class="section-h"><span>Shells</span></div><div class="list">' + sh.map(shellHTML).join("") + '</div>';
      h += endedHTML(textMatch, dir);
      // Alle Worktrees des Projekts in einem Abschnitt: zuerst übrig gebliebene der App mit dem Grund, dann die übrigen mit
      // ihrem Git-Stand (overview.js). Was dort fehlt, solange er lädt: nur Ordner und Startknopf
      const wl = (H.S.worktrees || []).filter(x => x.main === dir), names = wl.map(x => x.name);
      const ov = H.ovWorktrees(canFav(dir) ? projName(dir) : "", names);
      const ow = canFav(dir) && H.projList ? H.projList.worktrees.filter(w => w.main === projName(dir) && !names.includes(w.name) && !ov.names.includes(w.name)) : [];
      if (wl.length || ow.length || ov.html) h += '<div class="section-h"><span>Worktrees</span></div>' + (wl.length ? '<div class="list">' + wl.map(wtLeftHTML).join("") + '</div>' : "") + (ow.length ? '<div class="list">' + ow.map(wtRowHTML).join("") + '</div>' : "") + ov.html;
      if (!all.length && !sh.length) h += '<div class="emptyspace">' + TERM_SVG + '<b>Hier läuft nichts mehr</b><span>In diesem Projekt ist kein Fenster offen.</span><div class="btnrow"><button type="button" class="btn primary" data-new>Agent starten</button></div></div>';
      else h += '<div class="space-actions"><button type="button" class="btn ghost danger" data-close-project="' + esc(dir) + '">Projekt beenden</button></div>';
      if (canFav(dir) && projName(dir) !== TEMP) h += '<div class="projtools"><button type="button" class="linkbtn" data-arch="' + esc(dir) + '">' + esc(T(isArch(dir) ? "Aus dem Archiv holen" : "Archivieren")) + '</button></div>';
    } else if (state.list === "projects") {
      // Projekte mit übrig gebliebenem Worktree stehen auch ohne Fenster da, sonst käme man nicht an den Hinweis
      // Lieblingsprojekte stehen immer da, auch ohne Fenster, und oben
      // Archivierte nur mit "Archiv anzeigen", außer es läuft dort ein Agent
      loadProjList(); H.ovEnsure();
      const live = d => H.S.agents.some(a => projDir(a) === d);
      const dirs0 = [...new Set([...H.S.agents, ...H.S.shells, ...sleepers()].map(projDir).concat((H.S.worktrees || []).map(x => x.main), favDirs()).filter(Boolean))];
      const dirs = dirs0.filter(d => H.showArch || !isArch(d) || live(d));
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
        const rest = g.length ? '<span class="pill">alle bereit</span>' : (sh.length ? '<span class="pill">nur Shell</span>' : (zz ? '<span class="pill">schläft</span>' : '<span class="pill" data-noi18n>' + esc(T("leer")) + '</span>'));
        return '<button type="button" class="space' + (c2.blocked ? " has-blocked" : "") + (g.length ? "" : " dim") + '" data-project="' + esc(d) + '"><span class="nm" data-noi18n title="' + esc(projName(d)) + '">' + (isFav(d) ? '<span class="favmark" aria-hidden="true">' + STAR_SVG + '</span>' : "") + esc(projName(d)) + '</span><span class="n">' + esc(countText(g.length, sh.length)) + '</span>' +
          '<span class="pr" data-noi18n>' + esc(home(d)) + '</span>' +
          '<span class="st">' + (pills || rest) + (isArch(d) ? '<span class="pill">' + esc(T("Archiv")) + '</span>' : "") + '</span></button>';
      }).join("") + '</div>';
      // Weitere Projekte ohne Fenster (Projektordner laut Server, Worktrees stehen beim Hauptprojekt): auf Wunsch oder bei einer Suche
      const pl = H.projList, rd = rootDir();
      const wtN = n => pl.worktrees.filter(w => w.main === n && (H.showArch || !w.archived)).length;
      const others = pl && rd ? pl.projects.concat(H.showArch ? pl.archived : []).map(n => rd + "/" + n).filter(d => !dirs0.includes(d)) : [];
      const oShown = H.showAll || q ? others.filter(d => !q || d.toLowerCase().includes(q)) : [];
      if (oShown.length) h += '<div class="section-h"><span class="sec-t"><span>Weitere Projekte</span><b>' + oShown.length + '</b></span></div><div class="spaces">' + oShown.map(d => {
        const n = wtN(projName(d));
        return '<button type="button" class="space dim" data-project="' + esc(d) + '"><span class="nm" data-noi18n>' + esc(projName(d)) + '</span><span class="n">' + (n ? esc(PL(n, "{n} Worktree", "{n} Worktrees")) : "") + '</span>' +
          '<span class="pr" data-noi18n>' + esc(home(d)) + '</span>' + (isArch(d) ? '<span class="st"><span class="pill">' + esc(T("Archiv")) + '</span></span>' : "") + '</button>';
      }).join("") + '</div>';
      if (!ids.length && !oShown.length) h = '<div class="empty" data-noi18n>' + esc(q ? T("Kein Projekt passt zu „{q}“.", { q: state.q }) : T("Keine Projekte.")) + '</div>';
      h = tempNote() + H.ovCleanHTML() + h;
      const nOther = pl ? pl.projects.filter(n => !dirs0.includes(rd + "/" + n)).length : 0, nArch = pl ? pl.archived.length : archDirs().length;
      if ((nOther && !q) || nArch) h += '<div class="projtools">' +
        (nOther && !q ? '<button type="button" class="linkbtn" data-show-all aria-pressed="' + !!H.showAll + '">' + esc(H.showAll ? T("Nur aktive Projekte") : T("Alle Projekte zeigen ({n})", { n: nOther })) + '</button>' : "") +
        (nArch ? '<button type="button" class="linkbtn" data-show-arch aria-pressed="' + !!H.showArch + '">' + esc(H.showArch ? T("Archiv ausblenden") : T("Archiv anzeigen ({n})", { n: nArch })) + '</button>' : "") + '</div>';
    } else {
      // Oben, was dich braucht (wartet auf dich, so viele nennt auch die Zahl am Tab), dann die fertigen, noch nicht
      // angesehenen, darunter alles nach Zeit, Neuestes oben. Ein Statusfilter zeigt nur laufende Agents, sonst stehen
      // die schlafenden mit in der Liste.
      const every = H.S.agents.filter(a => textMatch(a) && (!state.filter || shown(a) === state.filter)).concat(state.filter ? [] : sleepers().filter(textMatch));
      // Je Projekt eine Karte. Mit Statusfilter oder Suche steht jeder Agent einzeln da, so findet man einen bestimmten
      const groups = new Map(), byProj = !state.filter && !q.trim();
      if (byProj) every.forEach(a => { const d = projDir(a) || a.id; groups.set(d, [...(groups.get(d) || []), a]); });
      const lead = new Map([...groups.values()].map(g => [leadOf(g), g]));
      if (byProj) lead.forEach((g, a) => { const d = projDir(a), k = a.dialog ? a.id + a.dialog.hash : ""; if (k && g.length > 1 && leadWas.get(d) !== k) H.dialogFresh(a.id); leadWas.set(d, k); });
      const all = byProj ? [...lead.keys()] : every, card = a => { const g = lead.get(a); return cardHTML(a, false, g && g.length > 1 ? g : undefined); };
      const is = (a, s) => !a.sleeping && shown(a) === s;
      const byId2 = (x, y) => String(x.id).localeCompare(String(y.id));
      // Wer am längsten wartet, steht oben (neue kommen darunter, nichts springt)
      const need = all.filter(a => is(a, "blocked")).sort((x, y) => (x.since || 0) - (y.since || 0) || byId2(x, y));
      const fin = all.filter(a => is(a, "done")).sort((x, y) => recency(y) - recency(x) || byId2(x, y));
      // Arbeitende zählen ab dem Beginn der Arbeit (da hast du zuletzt geschrieben), nicht ab ihrer letzten Ausgabe:
      // sonst tauschen mehrere arbeitende Agents laufend die Plätze.
      // Bei einem Projekt zählt sein jüngster Agent, so bleibt die Karte beim Wechsel zwischen den Reitern an ihrem Platz.
      const stamp1 = a => shown(a) === "working" ? a.since || recency(a) : recency(a);
      const stamp = a => Math.max(...(lead.get(a) || [a]).map(stamp1));
      const rest = all.filter(a => !is(a, "blocked") && !is(a, "done")).sort((x, y) => stamp(y) - stamp(x) || byId2(x, y));
      h += briefHTML();
      if (need.length) h += '<div class="section-h" data-k="h-need"><span class="sec-t"><span>Braucht dich</span><b>' + need.length + '</b></span></div><div class="list rows" data-k="l-need">' + need.map(card).join("") + '</div>';
      if (fin.length) h += '<div class="section-h" data-k="h-done"><span class="sec-t"><span>Fertig</span><b>' + fin.length + '</b></span>' +
        '<button type="button" data-clear>Als gesehen markieren</button></div><div class="list rows" data-k="l-done">' + fin.map(card).join("") + '</div>';
      if (rest.length) h += (need.length || fin.length ? '<div class="section-h" data-k="h-recent"><span>Zuletzt</span></div>' : "") + '<div class="list rows" data-k="l-recent">' + rest.map(card).join("") + '</div>';
      if (!all.length) h += '<div class="empty">' + (q || state.filter ? 'Kein Agent passt.' : "Gerade läuft kein Agent. Starte einen mit dem Plus.") + '</div>';
      if (!state.filter) h += endedHTML(textMatch);
      h += tsearchHTML();
    }
    // Nur Geändertes neu: unveränderte Karten bleiben dieselben Elemente (Fokus, Bilder, keine Arbeit für i18n)
    keepFocus($("#listBody"), () => morph($("#listBody"), h));
  }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { assignChat, assignSheet, byId, canFav, doneShown, endedByKey, favBtn, forgetEnded, inTemp, isArch, isFav, loadProjList, openEnded, projDir, projName, shellById, shown, sleepers, toggleArch, toggleEnded, toggleFav, waitMs });
})();
