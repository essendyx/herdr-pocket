// herdr App, Teil main.js. Hauptbereich: Plan, schonendes Neuzeichnen (Fokus, Scrollen, Auswahl), renderMain, Shell, Aktivität, Kosten.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, ago, API, app, autoRead, BACK, byId, catOf, changesHTML, CHEV, chunks, CLEARX, EFF, engModelName, esc,
    feedParts, fill, hasAi, hasChat, home, IOS_APP, isClaude, isDesk, KIND_LONG, loadModels, MODE, modelName, morph,
    PL, previewBtns, RANK, readKey, SEND, shellById, shown, SPEAK, SPEAK_SVG, state, store, T, TERM_SVG,
    toast } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const applySec = (...a) => H.applySec(...a);
  const canCfg = (...a) => H.canCfg(...a);
  const exactModel = (...a) => H.exactModel(...a);
  const hereLabel = (...a) => H.hereLabel(...a);
  const loadFeed = (...a) => H.loadFeed(...a);
  const loadInteg = (...a) => H.loadInteg(...a);
  const loadPr = (...a) => H.loadPr(...a);
  const markVoice = (...a) => H.markVoice(...a);
  const refreshPushStatus = (...a) => H.refreshPushStatus(...a);
  const renderSide = (...a) => H.renderSide(...a);
  const setTab = (...a) => H.setTab(...a);
  const settingsPane = (...a) => H.settingsPane(...a);
  const tok = (...a) => H.tok(...a);
  const usd = (...a) => H.usd(...a);
  // Autonomer Modus im Kopf des Agents: zeigt an oder aus, Tippen schaltet um (nach Rückfrage, actions.js autonomAsk)
  const autonomChip = a => '<button type="button" class="cfg' + (a.autonomous ? " autonom-on" : "") + '" data-autonom aria-pressed="' + !!a.autonomous + '" title="Autonom: arbeitet ohne Rückfragen bis zum gemergten PR und beendet sich dann selbst"><span class="k">Autonom</span>' + (a.autonomous ? "An" : "Aus") + '</button>';
  // Am Handy ein Knopf statt drei: Modus, Modell und Effort in einer Zeile, Antippen öffnet alle drei zum Einstellen.
  // Am Rechner stehen sie einzeln da (desk-only), das Budget dort im Kopf.
  function cfgOne(a) {
    const claude = isClaude(a), known = (H.catOf(a.kind) || { models: [] }).models.find(x => x.id === a.model) || {};
    const mode = claude ? a.mode || "default" : a.mode === "plan" ? "plan" : "default";
    const parts = [
      claude ? T((MODE[a.mode] || MODE.default).s) : a.kind === "codex" || a.kind === "opencode" ? T(H.engModeName(a.kind, a.mode)) : "",
      claude ? modelName(a.model) : canCfg(a) ? engModelName(a.kind, a.model) : "",
      a.effort && (claude || a.kind === "codex" || (known.efforts || []).length) ? T(EFF[a.effort] || a.effort) : "",
    ].filter(Boolean);
    return (canCfg(a) && parts.length ? '<button type="button" class="cfg cfgone mobile-only mode-' + esc(mode === "acceptEdits" ? "edits" : mode) + '" data-cfg title="' + esc(T(claude || a.kind === "codex" ? "Modus, Modell, Effort" : "Modell, Effort")) + '" data-noi18n><span>' + esc(parts.join(" · ")) + '</span>' + CHEV + '</button>' : "") +
      (H.watchHead ? H.watchHead(a, "cfg bchip mobile-only") : "");
  }
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ autoGrow, get costDays() { return costDays; }, set costDays(v) { costDays = v; },
    get costs() { return costs; }, set costs(v) { costs = v; },
    get costSel() { return costSel; }, set costSel(v) { costSel = v; }, costsHTML,
    get feedStick() { return feedStick; }, set feedStick(v) { feedStick = v; }, focusSel, keepFocus, loadCosts,
    feedBottom, openCosts, renderMain, scrollTerm, syncClear, tlHTML });
  function planHTML(a) {
    const p = a.plan || [];
    if (!p.length && !a.subs) return "";
    const done = p.filter(x => x[1] === "done").length, cur = (p.find(x => x[1] === "run") || [""])[0];
    return '<div class="planbar gutter"><button type="button" data-plan aria-expanded="' + !!state.planOpen + '">' +
      (p.length ? '<span class="lbl">Plan ' + done + '/' + p.length + '</span><span class="cur" data-noi18n>' + esc(cur) + '</span>' : '<span class="cur"></span>') +
      (a.subs ? '<span class="pill working subs">' + esc(PL(Number(a.subs), "{n} Subagent", "{n} Subagents")) + '</span>' : "") + (p.length ? CHEV : "") + '</button>' +
      (p.length ? '<div class="bar"><i style="width:' + Math.round(done / p.length * 100) + '%"></i></div>' : "") +
      (state.planOpen && p.length ? '<ol data-noi18n>' + p.map(x => '<li class="' + esc(x[1]) + '"><span class="m">' + (x[1] === "done" ? "✓" : x[1] === "run" ? "●" : "○") + '</span>' + esc(x[0]) + '</li>').join("") + '</ol>' : "") + '</div>';
  }

  // Hauptbereich
  // Neu zeichnen, ohne das Eingabefeld anzufassen: wird es ersetzt, schließt iOS die Tastatur und öffnet sie wieder.
  // Gleicher Agent (bzw. gleiche Shell) und gleiche Knöpfe neben dem Feld: alles außer der Eingabezeile wird getauscht,
  // in der Eingabezeile nur die Tastenleiste und der Platzhalter. Liefert true, wenn das alte Feld geblieben ist.
  const rowSig = c => { const r = c.querySelector(".inrow"); return r ? [...r.children].map(e => e.tagName + "|" + [...e.attributes].filter(x => x.name.startsWith("data-")).map(x => x.name).join(",")).join(";") : ""; };
  // keepEl: Element, das an der Stelle mit data-keepfeed stehen bleibt (der Verlauf, den renderMain selbst abgleicht)
  function patchMain(m, html, key, keepEl) {
    const comp = el => [...el.children].find(c => c.classList.contains("composer"));
    const old = comp(m);
    const ph = ota => { if (ota && m._ph != null) { ota.dataset.ph = m._ph; if (!H.voice && !H.voiceBusy) ota.placeholder = m._ph; } };
    // Gleiches HTML wie zuletzt (Neuzeichnen ohne Änderung): nichts tauschen, nur den Platzhalter wie unten
    if (old && old.dataset.key === key && m._main === html) { ph(old.querySelector("#msg")); return true; }
    const tpl = document.createElement("div"); tpl.innerHTML = html;
    const nc = comp(tpl);
    if (nc) nc.dataset.key = key;
    const nta = nc && nc.querySelector("#msg");
    m._ph = nta ? nta.placeholder : null;
    const ph0 = keepEl && tpl.querySelector("[data-keepfeed]");
    if (!old || !nc || old.dataset.key !== key || rowSig(old) !== rowSig(nc)) { if (ph0) ph0.replaceWith(keepEl); fill(m, tpl); m._main = html; return false; }
    // Alles außer der Eingabezeile abgleichen statt ersetzen: im Chat kommen so nur neue oder geänderte Einträge dazu
    morph(m, tpl, { keep: (o, n) => (o === old && n === nc) || (o === keepEl && n === ph0) });
    m._main = html;
    const ok = old.querySelector(".keys"), nk = nc.querySelector(".keys");
    if (ok && nk && ok.innerHTML !== nk.innerHTML) ok.innerHTML = nk.innerHTML;
    ph(old.querySelector("#msg"));
    return true;
  }
  // Scrollstand des Chats merken, solange er sichtbar ist. Ein ausgeblendeter Chat (z. B. hinter dem Browser-Tab)
  // meldet Höhe und Position 0, dann gilt der zuletzt gemerkte Stand.
  let feedStick = true, feedTop = 0;
  const feedVisible = fs => fs && fs.clientHeight > 0;
  // Am Ende? Ist der Verlauf seit dem letzten Stand niedriger geworden (Fenster, Tastatur, Eingabefeld), zählt noch die
  // Höhe von vorher (feedH), sonst gälte schon das als hochgescrollt
  let feedH = 0;
  const atEnd = fs => fs.scrollHeight - fs.scrollTop - Math.max(fs.clientHeight, feedH) < 60;
  document.addEventListener("scroll", e => {
    const fs = e.target;
    if (!fs || fs.id !== "feedScroll" || !feedVisible(fs)) return;
    feedStick = fs.scrollHeight - fs.scrollTop - fs.clientHeight < 60; feedTop = fs.scrollTop; feedH = fs.clientHeight;
    syncToBottom();
    // Fast oben angekommen: ältere Einträge nachladen, falls es welche gibt (nav.js, loadOlder)
    if (fs.scrollTop < 300 && state.agent && (H.feeds[state.agent] || {}).more) H.loadOlder(state.agent);
  }, true);
  // Knopf "Zum Neuesten" über dem Eingabefeld: sichtbar, sobald man im Chat hochgescrollt hat, mit Punkt, wenn
  // seitdem Neues dazugekommen ist
  let seenLen = 0;
  function syncToBottom() {
    const b = document.querySelector("[data-tobottom]"); if (!b) return;
    const fs = $("#feedScroll"), F = H.feeds[state.agent], n = F && F.feed ? F.feed.length : 0;
    const show = feedVisible(fs) && !feedStick;
    if (!show) seenLen = n;
    b.hidden = !show; b.classList.toggle("new", show && n > seenLen);
  }
  function feedBottom() {
    const fs = $("#feedScroll"); if (!fs) return;
    fs.scrollTop = fs.scrollHeight; feedStick = true; feedTop = fs.scrollTop; syncToBottom();
  }
  function applyFeedScroll(atBottom, top) {
    const nfs = $("#feedScroll"); if (!nfs) return;
    if (feedVisible(nfs)) { nfs.scrollTop = atBottom ? nfs.scrollHeight : top; feedStick = atBottom; feedTop = nfs.scrollTop; feedH = nfs.clientHeight; }
    else requestAnimationFrame(() => { const f = $("#feedScroll"); if (feedVisible(f)) f.scrollTop = atBottom ? f.scrollHeight : top; });
  }
  // Fokus über ein Neuzeichnen retten: Element über sein erstes data-Attribut (sonst die id) wiederfinden
  function focusSel(el) {
    if (!el || !el.attributes) return null;
    const q = v => '"' + String(v).replace(/["\\]/g, "\\$&") + '"';
    for (const a of el.attributes) if (a.name.startsWith("data-") && a.name !== "data-noi18n") return el.tagName.toLowerCase() + "[" + a.name + "=" + q(a.value) + "]";
    return el.id ? "#" + el.id.replace(/[^\w-]/g, "\\$&") : null;
  }
  function keepFocus(box, fn) {
    const ae = document.activeElement;
    const sel = box && ae && ae !== document.body && box.contains(ae) ? focusSel(ae) : null;
    const r = fn();
    if (sel && !box.contains(document.activeElement)) { const n = box.querySelector(sel); if (n) try { n.focus({ preventScroll: true }); } catch (_) {} }
    return r;
  }
  // Auf- und zugeklappte Abschnitte im Chat (Arbeitsschritte, Ausgaben, Zusammenfassungen) je Agent merken, wenn man sie selbst
  // umschaltet; sonst gilt die Vorgabe (laufende Schritte offen)
  const detOpen = {};
  const detAttr = (dk, def) => { const m = detOpen[state.agent]; const on = m && dk in m ? m[dk] : def; return ' data-dk="' + esc(dk) + '"' + (on ? " open" : ""); };
  document.addEventListener("click", e => {
    const sm = e.target.closest && e.target.closest("summary"), d = sm && sm.parentElement;
    if (!d || !d.dataset || !d.dataset.dk || !state.agent) return;
    (detOpen[state.agent] || (detOpen[state.agent] = {}))[d.dataset.dk] = !d.open;
  }, true);
  // Markierter Text im Chat (zum Zitieren oder Kopieren): Neuzeichnen kurz aufschieben, höchstens 20 s
  let feedHold = 0, feedHeld = false;
  function feedSelected() {
    const sel = window.getSelection && window.getSelection(), fs = $("#feedScroll");
    if (!sel || sel.isCollapsed || !sel.rangeCount || !fs) return false;
    const n = sel.getRangeAt(0).commonAncestorContainer;
    return fs.contains(n.nodeType === 1 ? n : n.parentNode);
  }
  document.addEventListener("selectionchange", () => { if (feedHeld && !feedSelected()) { feedHeld = false; feedHold = 0; renderMain(); } });
  function keepComposer(fn) {
    const m = $("#p-main");
    const ae = document.activeElement;
    const fsel = ae && ae.id !== "msg" && m.contains(ae) ? focusSel(ae) : null;
    const sc = [...m.querySelectorAll(".scroll")].find(x => x.id !== "feedScroll");
    const scTop = sc ? sc.scrollTop : 0;
    const ta = $("#msg");
    const hadFocus = ta && document.activeElement === ta;
    const sel = ta ? [ta.selectionStart, ta.selectionEnd] : null;
    const fs = $("#feedScroll");
    const vis = feedVisible(fs);
    let atBottom = !fs || (vis ? atEnd(fs) : feedStick);
    let top = fs ? (vis ? fs.scrollTop : feedTop) : 0;
    const kept = fn() === true;
    // Ältere Einträge kamen oben dazu: um ihre Höhe weiter unten stehen bleiben, damit der Blick nicht springt
    const an = H.feedAnchor, nfs = an && $("#feedScroll");
    if (an && feedVisible(nfs)) { top = an.top + nfs.scrollHeight - an.h; atBottom = false; H.feedAnchor = null; }
    const nt = $("#msg");
    const key = state.shell ? "s:" + state.shell : state.agent;
    const mic = document.querySelector("[data-mic]"); if (mic) mic.classList.toggle("rec", !!(H.rec || H.voice));
    if (H.voice || H.voiceBusy) markVoice();
    if (nt && key && !kept) { nt.value = H.drafts[key] || ""; autoGrow(nt); if (hadFocus) { nt.focus(); try { nt.setSelectionRange(sel[0], sel[1]); } catch (_) {} } }
    // Feld ist geblieben, aber darüber oder daneben kam etwas dazu oder fiel weg: Obergrenze nachziehen
    else if (nt && kept && nt.offsetHeight && growCap(nt, nt._wide) !== nt._cap) autoGrow(nt);
    applyFeedScroll(atBottom, top);
    syncToBottom();
    const nsc = sc && [...m.querySelectorAll(".scroll")].find(x => x.id !== "feedScroll");
    if (nsc && nsc !== sc && nsc.className === sc.className) nsc.scrollTop = scTop;
    if (fsel && !m.contains(document.activeElement)) { const n = m.querySelector(fsel); if (n) try { n.focus({ preventScroll: true }); } catch (_) {} }
  }
  function syncClear() { const t = $("#msg"), b = document.querySelector("[data-clear-msg]"); if (t && b) b.hidden = !t.value; }
  // ---------- Höhe des Eingabefelds ----------
  // Feld und Verlauf (oder Terminal) teilen sich den Platz zwischen Kopf und Knöpfen. Das Feld bekommt so viel, wie
  // sein Text braucht, höchstens aber einen Anteil dieses Platzes, darüber scrollt es. Weil der Anteil am gerade
  // vorhandenen Platz hängt, passt er auch bei offener Tastatur, im Querformat und in kleinen Fenstern.
  const GROW = { phone: 0.55, desk: 0.5, deskMax: 480, min: 62, wide: 106, narrow: 560, row: 48 };
  function growCap(t, wide) {
    const m = $("#p-main"), row = t.closest(".inrow");
    const rest = [...m.children].reduce((s, c) => s + (c.matches(".scroll, .term") ? 0 : c.offsetHeight), (wide ? GROW.row : 0) - row.offsetHeight);
    const room = m.clientHeight - rest;
    return Math.max(GROW.min, Math.round(isDesk() ? Math.min(GROW.deskMax, room * GROW.desk) : room * GROW.phone));
  }
  function autoGrow(t) {
    setTimeout(syncClear, 0);
    const row = t.closest(".inrow");
    // Ausgeblendet lässt sich nichts messen, das holt der ResizeObserver unten beim Einblenden nach
    if (!row || !t.offsetHeight) return;
    const fs = $("#feedScroll"), end = feedVisible(fs) && atEnd(fs), top = t.scrollTop;
    const caps = [growCap(t, false), growCap(t, true)];
    // Beim Messen hält die Zeile ihre Höhe, sonst würde der Verlauf kurz größer und verlöre seine Stelle. Ohne
    // Scrollleiste messen: sie nähme Breite weg, und der Text bräche anders um.
    row.style.height = row.offsetHeight + "px"; row.classList.remove("wide");
    t.style.overflowY = "hidden"; t.style.height = "0px";
    const measure = () => t.scrollHeight + t.offsetHeight - t.clientHeight;
    let need = measure();
    // Handy hochkant: ab der fünften Zeile volle Breite, die Knöpfe stehen dann darunter (app.css .inrow.wide)
    const wide = !isDesk() && row.clientWidth < GROW.narrow && need > GROW.wide;
    if (wide) { row.classList.add("wide"); need = measure(); }
    const cap = caps[+wide];
    t.style.height = Math.min(need, cap) + "px"; t.style.overflowY = need > cap ? "auto" : "hidden";
    row.style.height = ""; t.scrollTop = top; t._cap = cap; t._wide = wide;
    // Wer am Ende des Verlaufs war, bleibt dort, auch wenn das Feld ihm Platz nimmt oder gibt
    if (end) { fs.scrollTop = fs.scrollHeight; feedStick = true; feedTop = fs.scrollTop; }
    if (feedVisible(fs)) feedH = fs.clientHeight;
    if ($("#term")) scrollTerm();
  }
  // Andere Breite oder Höhe des Bereichs (Fenster, Drehen, Seitenleiste, Tastatur, wieder eingeblendet): neu messen
  const regrow = () => { const t = $("#msg"); if (t) autoGrow(t); };
  if (typeof ResizeObserver === "function") new ResizeObserver(regrow).observe($("#p-main"));
  else window.addEventListener("resize", regrow);
  // Bildschirmtastatur: sie verkleinert nur den sichtbaren Bereich, nicht die Seite. Solange man im Feld schreibt,
  // endet die App darum über der Tastatur (app.css .msgkbd), sonst lägen Knöpfe oder Verlauf dahinter.
  if (window.visualViewport) {
    const vv = window.visualViewport;
    const fit = () => {
      let a = document.activeElement;
      // Geteilte Ansicht: das Feld steht im Rahmen einer Seite, die Tastatur meldet sich nur hier außen
      if (a && a.tagName === "IFRAME" && a.closest(".sside")) { try { a = a.contentDocument.activeElement; } catch (_) {} }
      const kb = a && a.id === "msg" ? Math.round(window.innerHeight - vv.height * (vv.scale || 1)) : 0, on = kb > 80;
      app.style.setProperty("--msgkb", on ? kb + "px" : "0px"); app.classList.toggle("msgkbd", on);
      if (on && (window.scrollY || document.documentElement.scrollTop)) window.scrollTo(0, 0);
    };
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    document.addEventListener("focusin", () => setTimeout(fit, 50));
  }

  // Wie patchMain, nur bleibt der Dateien-Bereich (#fpane) desselben Agents stehen und alles darum herum wird neu
  function keepFiles(m, html, key, pid = "fpane") {
    const old = [...m.children].find(c => c.id === pid);
    const tpl = document.createElement("div"); tpl.innerHTML = html;
    const nw = [...tpl.children].find(c => c.id === pid);
    if (!old || old.dataset.key !== key) { m.replaceChildren(...tpl.childNodes); return; }
    [...m.childNodes].forEach(n => { if (n !== old) n.remove(); });
    let after = false;
    [...tpl.childNodes].forEach(n => { if (n === nw) { after = true; return; } if (after) m.appendChild(n); else m.insertBefore(n, old); });
  }
  function renderMain() {
    // Geteilte Ansicht: die Seiten zeichnen sich selbst, hier bleibt nur Platz für Einstellungen und Ähnliches
    if (!H.up && H.splitSync()) { const m = $("#p-main"); if (m.firstChild) { m.replaceChildren(); m._main = null; } m.dataset.pane = state.tab; }
    else drawMain();
    H.agSync();
  }
  function drawMain() {
    const m = $("#p-main");
    const was = m.dataset.pane; m.dataset.pane = state.tab;
    if (state.tab === "browser") return;
    if (state.tab === "activity") {
      // Neu zeichnen ohne Sprung nach oben (die Projekt-Übersicht ist lang und folgt dem Stand der Agents)
      const v = state.actView || "tl", y = was === "activity" && m.dataset.act === v && m.querySelector(".scroll") ? m.querySelector(".scroll").scrollTop : 0;
      // Der Prompt-Verlauf führt seine Liste selbst nach (prompts.js)
      if (v === "prompts" && was === "activity" && m.dataset.act === v && m.querySelector(".plog")) return;
      m.dataset.act = v; m.innerHTML = activityPane(); if (v === "prompts") H.mountPrompts(m.querySelector(".scroll")); if (y) m.querySelector(".scroll").scrollTop = y; return;
    }
    if (state.tab === "settings") {
      // Nur beim Öffnen bauen. Neue Chat-Nachrichten oder Zustände (laufend, solange ein Agent arbeitet) rufen
      // renderMain auch auf; ein Neuaufbau ließe die Seite nach oben springen und Eingaben in Feldern verschwinden.
      // Klicks in den Einstellungen aktualisieren ihre Elemente selbst.
      if (was === "settings" && m.querySelector(".set")) return;
      m.innerHTML = settingsPane(); H.asstMount(); applySec(); refreshPushStatus(); loadInteg(); if (H.upd && !H.upd.docker) loadPr(); return;
    }
    if (state.tab === "jobs") { m.innerHTML = window.HerdrJobs ? window.HerdrJobs.html() : ""; return; }
    if (state.tab === "prwatch") { H.prwRender(m); return; }
    if (state.tab === "bugs") { H.bugsRender(m); return; }
    if (state.tab === "points") { H.ptRender(m); return; }
    if (state.tab === "assistant") { H.asstRender(m); return; }
    if (state.tab === "backlog") { if (window.HerdrBacklog) window.HerdrBacklog.render(m); else m.innerHTML = ""; return; }
    if (state.shell) {
      const x = shellById(state.shell);
      if (x) { keepComposer(() => patchMain(m, shellPane(x), "s:" + x.id)); scrollTerm(); return; }
      state.shell = null;
    }
    if (H.projOpen()) { H.projRender(m); return; }
    let a = byId(state.agent);
    // Agent startet gerade neu (Modell, Effort): Chat stehen lassen, nicht auf einen anderen springen
    if (!a && H.haelt(state.agent)) return;
    // Eine Seite der geteilten Ansicht springt nie auf einen anderen Agent
    if (!a && H.up) { if (H.S.ok) m.innerHTML = ""; return; }
    if (!a && isDesk() && H.S.agents.length) { a = [...H.S.agents].sort((x, y) => RANK[shown(x)] - RANK[shown(y)])[0]; state.agent = a.id; loadFeed(a.id); }
    if (!a) {
      if (state.agent && !isDesk()) { state.agent = null; if (H.projOpen()) { H.projRender(m); return; } app.dataset.mview = "list"; }
      m.innerHTML = isDesk() ? '<div class="empty">Wähle links einen Agent.</div>' : "";
      return;
    }
    const oc = m.querySelector(".composer");
    if (state.view === "chat" && was === state.tab && oc && oc.dataset.key === a.id && feedSelected()) {
      if (!feedHold) feedHold = Date.now();
      if (Date.now() - feedHold < 20000) { feedHeld = true; return; }
    }
    feedHold = 0; feedHeld = false;
    const mode = MODE[a.mode] || MODE.default;
    // Am Handy im Kopf nur Stopp und das Menü, Status, Gespräch und Vorlesen stehen darin (agentmenu.js)
    const headHTML = '<div class="dhead slim gutter">' + (H.up ? H.splitHead(a) : BACK + H.agProj(a)) +
          (H.watchHead ? H.watchHead(a, "bchip desk-only") : "") +
          (a.status === "working" ? '<button type="button" class="btn danger stopbtn' + (H.armed === "stop:" + a.id ? " armed" : "") + '" data-armkey data-stop title="Agent unterbrechen">Stopp</button>' : "") +
          (a.status === "working" && hasAi() ? '<button type="button" class="iconbtn desk-only" data-status title="Status abfragen, ohne den Agent zu unterbrechen" aria-label="Status abfragen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg></button>' : "") +
          (hasChat(a) && hasAi() ? '<button type="button" class="iconbtn desk-only" data-talk title="Live-Gespräch über diesen Agent" aria-label="Live-Gespräch"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/></svg></button>' : "") +
          (SPEAK && hasChat(a) ? '<button type="button" class="iconbtn readtg desk-only" data-autoread aria-pressed="' + !!autoRead[readKey(a)] + '" title="Antworten automatisch vorlesen">' + SPEAK_SVG + '</button>' : "") +
          '<button type="button" class="iconbtn" data-agent-menu aria-haspopup="menu" title="Mehr"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></button>' + (H.up ? H.splitBtns() : "") +
        '</div>' + (H.up ? "" : H.agTabs(a));
    const segHTML = '<div class="gutter segrow" style="padding-block:8px 0;background:var(--bg)"><div class="segw segv"><button type="button" data-view="chat" aria-pressed="' + (state.view === "chat") + '">Chat</button><button type="button" data-view="changes" aria-pressed="' + (state.view === "changes") + '">Änderungen</button><button type="button" data-view="files" class="' + (window.HerdrFiles && HerdrFiles.dirty(a.id) ? "dirty" : "") + '" aria-pressed="' + (state.view === "files") + '">Dateien</button>' + (H.ciTab() ? '<button type="button" data-view="ci" aria-pressed="' + (state.view === "ci") + '">CI' + (H.ciBadge(a) ? '<span class="cibdg" aria-label="' + esc(T("{n} fehlgeschlagen", { n: H.ciBadge(a) })) + '">● ' + H.ciBadge(a) + '</span>' : "") + '</button>' : "") + '<button type="button" data-view="term" aria-pressed="' + (state.view === "term") + '">Terminal</button></div></div>';
    if (H.ciTab()) { H.ciPrefetch(a); if (state.view === "chat" || state.view === "changes") H.prcPrefetch(a); }
    // CI: eigener Bereich ohne Eingabefeld, bleibt beim Neuzeichnen stehen (Scrollen); ci.js füllt ihn
    if (state.view === "ci" && H.ciTab()) {
      keepFiles(m, headHTML + segHTML + '<div class="cipane scroll gutter" id="cipane" data-key="' + esc(a.id) + '"></div>', a.id, "cipane");
      H.ciMount($("#cipane"), a);
      return;
    }
    // Dateien: eigener Bereich ohne Eingabefeld, der beim Neuzeichnen stehen bleibt (Editor, Auswahl, Tastatur)
    if (state.view === "files") {
      keepFiles(m, headHTML + segHTML + '<div class="fpane" id="fpane" data-key="' + esc(a.id) + '"></div>', a.id);
      if (window.HerdrFiles) HerdrFiles.mount($("#fpane"), a);
      return;
    }
    // Der Verlauf steht nicht im HTML des Hauptbereichs: sein Element bleibt (gleicher Agent), danach gleicht chunks()
    // ihn Stück für Stück ab. Neue Einträge werden so nur angehängt, unveränderte nicht neu eingelesen.
    const parts = state.view === "chat" ? feedParts(a) : null;
    const of = parts && m.querySelector("#feedScroll > .feed");
    const keepFeed = of && of._feedKey === a.id ? of : null;
    keepComposer(() => { const kept = patchMain(m, headHTML + segHTML +
        (!isClaude(a) ? '<div class="cfgrow gutter"><span class="cfg kind-' + esc(a.kind) + '">' + esc(KIND_LONG[a.kind] || a.kind) + '</span>' + cfgOne(a) + previewBtns(a) + H.ciChip(a) + H.ctxChip(a) + autonomChip(a) +
          (a.kind === "codex" || a.kind === "opencode" ? '<button type="button" class="cfg desk-only mode-' + (a.mode === "plan" ? "plan" : "default") + '" data-cfg="mode"><span class="k">Modus</span>' + esc(H.engModeName(a.kind, a.mode)) + CHEV + '</button>' : "") +
          (canCfg(a) ? (H.MC ? "" : (loadModels(), "")) + '<button type="button" class="cfg desk-only" data-cfg="model"><span class="k">Modell</span><span data-noi18n>' + esc(engModelName(a.kind, a.model)) + '</span>' + CHEV + '</button>' +
            ((catOf(a.kind) && (catOf(a.kind).models.find(x => x.id === a.model) || {}).efforts || []).length || (a.effort && a.kind === "codex") ? '<button type="button" class="cfg desk-only" data-cfg="effort"><span class="k">Effort</span>' + esc(EFF[a.effort] || a.effort || "?") + CHEV + '</button>' : "") : "") + '</div>' : '<div class="cfgrow gutter">' + cfgOne(a) + previewBtns(a) + H.ciChip(a) +
          H.ctxChip(a) + autonomChip(a) +
          (a.usage && a.usage.msgs ? '<button type="button" class="cfg" data-usage title="Token-Verbrauch und Kosten zu API-Preisen"><span class="k">API</span>' + usd(a.usage.cost) + '</button>' : "") +
          '<button type="button" class="cfg desk-only mode-' + esc(a.mode === "acceptEdits" ? "edits" : a.mode) + '" data-cfg="mode"><span class="k">Modus</span>' + esc(mode.s) + CHEV + '</button>' +
          '<button type="button" class="cfg desk-only" data-cfg="model"><span class="k">Modell</span>' + esc(modelName(a.model)) + CHEV + '</button>' +
          '<button type="button" class="cfg desk-only" data-cfg="effort"><span class="k">Effort</span>' + esc(EFF[a.effort] || a.effort || "?") + CHEV + '</button>' +
        '</div>') +
        planHTML(a) +
        (state.view === "chat"
          ? '<div class="scroll gutter" id="feedScroll"><div class="feed" data-keepfeed></div></div>'
          : state.view === "changes"
          ? '<div class="scroll gutter">' + changesHTML(a) + '</div>'
          : '<pre class="term" id="term">' + esc(H.screens[a.id] || "Lade …") + '</pre>') +
        '<div class="composer gutter">' +
          '<button type="button" class="tobottom" data-tobottom hidden title="Zum Neuesten" aria-label="Zum Neuesten"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg></button>' +
          '<div class="keys">' +
            // Antworten als Schnellknöpfe nur im Terminal: im Chat steht die Karte mit denselben Knöpfen und vollem Text
            (state.view === "term" && a.status === "blocked" && a.dialog && a.dialog.kind !== "trust" ? a.dialog.options.map((o, i) => i + 1 === a.dialog.freeText ? "" : '<button type="button" data-opt="' + (i + 1) + '" data-hash="' + esc(a.dialog.hash) + '" data-noi18n>' + (i + 1) + ' ' + esc(a.dialog.always && a.dialog.always.n === i + 1 ? T(a.dialog.always.scope === "persist" ? "Immer" : "Sitzung") : o.length > 42 ? o.slice(0, 41) + "…" : o) + '</button>').join("") + (a.dialog.multi ? '<button type="button" data-opt="submit" data-hash="' + esc(a.dialog.hash) + '">✓ Absenden</button>' : "") : "") +
            '<button type="button" data-snippets title="Gespeicherte Vorlagen einfügen">Vorlagen</button>' +
            (!hasAi() ? "" : H.optBtnHTML(H.optBusy === a.id)) +
            (H.optUndo && H.optUndo.key === a.id && H.optBusy !== a.id ? '<button type="button" data-optimize-undo>↶ Rückgängig</button>' : "") +
            // Zusatz bei jeder Nachricht (Einstellungen): fehlt, wenn er insgesamt aus ist oder dieser Agent ihn nicht bekommt
            (typeof a.every === "boolean" ? '<button type="button" class="everybtn" data-every aria-pressed="' + a.every + '" title="' + (a.every ? "Der Zusatz aus den Einstellungen geht mit jeder Nachricht mit. Tippen schaltet ihn in diesem Chat aus." : "In diesem Chat geht der Zusatz nicht mit. Tippen schaltet ihn wieder ein.") + '"><i aria-hidden="true"></i>Zusatz</button>' : "") +
            '<span class="ksep" aria-hidden="true"></span><button type="button" data-key="Enter">⏎ Enter</button><button type="button" data-key="Esc">Esc</button><button type="button" data-key="/compact">/compact</button>' +
            // Je Agent-Art der richtige Befehl (server/commands.ts, NEW_CHAT), zweites Tippen bestätigt wie in der Liste
            '<button type="button" class="' + (H.armed === "newchat:" + a.id ? "armed" : "") + '" data-armkey data-newchat="' + esc(a.id) + '" title="' + (H.canNewChat(a) ? "Verlauf leeren und neue Anfrage stellen" : "Geht nur, wenn der Agent nicht arbeitet") + '"' + (H.canNewChat(a) ? "" : " disabled") + '>Neue Anfrage</button>' +
            // Pfeile wirken nur im Terminal sichtbar (Verlauf, Menüs), im Chat passiert scheinbar nichts
            (state.view === "term" ? '<button type="button" data-key="↑">↑</button><button type="button" data-key="↓">↓</button>' : "") +
            '<button type="button" class="warn" data-key="Strg+C">Strg+C</button>' +
          '</div>' +
          '<div class="inrow">' +
            '<button type="button" class="round" data-photo title="Bild oder Datei anhängen" aria-label="Bild oder Datei anhängen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m21 11.5-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg></button>' +
            '<div class="msgwrap"><textarea id="msg" rows="1" placeholder="' + (a.status === "blocked" && a.dialog && a.dialog.freeText ? "Eigene Antwort" : "Nachricht") + '"></textarea>' + CLEARX + '</div>' +
            (IOS_APP && !H.S.voice ? "" : '<button type="button" class="round" data-mic title="' + (H.S.voice ? "Sprachnachricht" : "Diktieren") + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>') +
            SEND +
          '</div>' +
        '</div>', a.id, keepFeed);
      const fe = parts && m.querySelector("#feedScroll > .feed");
      if (fe) { fe._feedKey = a.id; chunks(fe, parts); }
      // Karte des Vorhabens füllen, bevor keepComposer die Scroll-Position setzt (vorhaben.js)
      if (fe && H.vorhabenMount) H.vorhabenMount(a);
      return kept;
    });
    if (state.view === "term") scrollTerm();
  }
  // Terminal: ans Ende nur, wenn man dort schon war. Wer zurückgescrollt hat, behält die Stelle, auch über ein
  // Neuzeichnen. Ein anderes Fenster beginnt wieder am Ende; force nach dem eigenen Absenden.
  let termStick = true, termTop = 0, termKey = "";
  document.addEventListener("scroll", e => {
    const t = e.target;
    if (!t || t.id !== "term" || !t.clientHeight) return;
    termStick = t.scrollHeight - t.scrollTop - t.clientHeight < 40; termTop = t.scrollTop;
  }, true);
  function scrollTerm(force) {
    const t = $("#term"); if (!t) return;
    const k = state.shell ? "s:" + state.shell : state.agent || "";
    if (k !== termKey) { termKey = k; termStick = true; }
    if (force || termStick) { t.scrollTop = t.scrollHeight; termStick = true; termTop = t.scrollTop; }
    else if (Math.abs(t.scrollTop - termTop) > 1) t.scrollTop = termTop;
  }

  function shellPane(x) {
    return '<div class="dhead gutter">' + BACK +
        '<span class="sh-ic">' + TERM_SVG + '</span>' +
        '<div class="t"><b>Shell</b><small data-noi18n>' + esc(home(x.cwd)) + '</small></div>' +
        '<button type="button" class="btn primary" data-agent-here="' + esc(x.id) + '" style="padding:7px 12px;font-size:13.5px">' + esc(hereLabel(false)) + '</button>' +
      '</div>' +
      '<pre class="term" id="term">' + esc(H.screens[x.id] || "Lade …") + '</pre>' +
      '<div class="composer gutter">' +
        '<div class="keys"><button type="button" data-key="Enter">Enter</button><button type="button" data-key="Tab">Tab</button><button type="button" data-key="↑">↑</button><button type="button" data-key="↓">↓</button><button type="button" data-key="Esc">Esc</button><button type="button" class="warn" data-key="Strg+C">Strg+C</button><button type="button" data-key="Strg+D">Strg+D</button><button type="button" class="warn" data-close-shell="' + esc(x.id) + '">Schließen</button></div>' +
        '<div class="inrow"><div class="msgwrap"><textarea id="msg" rows="1" placeholder="Befehl an die Shell" style="font-family:var(--font-mono);font-size:14px"></textarea>' + CLEARX + '</div>' + SEND + '</div>' +
      '</div>';
  }

  const TL_DOT = { blocked: "blocked", done: "done", working: "working", idle: "idle", end: "idle", sleep: "idle", push: "done", update: "done", commit: "done", notify: "working", answer: "blocked", file: "done" };
  function tlHTML() {
    if (!H.activity.length) return '<div class="empty">Noch keine Aktivität seit dem Start der App.</div>';
    // Farbe je Art: wie verwandte Einträge, Unbekanntes grau. Bei „Beantwortet“ ist d ein App-Text (übersetzen), sonst Inhalt.
    // Nicht von heute: Datum über der Uhrzeit (schmale Spalte)
    const today = new Date().toDateString();
    const when = t => { const d = new Date(t); return (d.toDateString() === today ? "" : esc(I18N.date(d, { day: "2-digit", month: "2-digit" })) + "<br>") + d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" }); };
    return H.activity.map(e => '<button type="button" class="tl-item" data-agent="' + esc(e.pane) + '" data-k="' + esc(e.t + ":" + e.pane + ":" + e.s) + '"><span class="when" data-noi18n>' + when(e.t) + '</span><span class="dot ' + esc(TL_DOT[e.s] || "idle") + '"></span><span class="what"><b data-noi18n>' + esc(e.project) + '</b> · ' + esc(e.w) + '<div data-noi18n>' + esc(e.s === "answer" ? I18N.tr(String(e.d || "")) : e.d) + '</div></span></button>').join("");
  }
  function activityPane() {
    const v = state.actView || "tl";
    const pl = v === "prompts";
    return '<div class="topbar gutter"><div class="brand"><b style="font-size:20px">Aktivität</b><span data-noi18n>' + esc(T(v === "costs" ? "Kosten" : pl ? "Prompts" : "zuletzt")) + '</span></div>' + (v === "costs" || pl ? "" : '<a class="actexp" href="/api/activity/export" download title="Aktivität als JSONL herunterladen">Exportieren</a>') + '</div>' +
      '<div class="gutter actseg"><div class="segw"><button type="button" data-actview="tl" aria-pressed="' + (v !== "costs" && !pl) + '">Zeitleiste</button><button type="button" data-actview="prompts" aria-pressed="' + pl + '">Prompts</button><button type="button" data-actview="costs" aria-pressed="' + (v === "costs") + '">Kosten</button></div></div>' +
      '<div class="scroll gutter">' + (v === "costs" ? costsHTML() : pl ? "" : '<div class="tl">' + tlHTML() + '</div>') + '</div>';
  }

  // Kosten über die Zeit zu API-Listenpreisen: Balken je Tag (antippen zeigt den Tag), Projekte, teuerste Sitzungen, Modelle
  let costs = null, costDays = store.get("costDays", 30), costSel = null;
  async function loadCosts() {
    const days = costDays;
    try { const r = await API.get("/api/costs?days=" + days); if (days === costDays) costs = r; } catch (e) { toast(e.message || "Kosten gingen nicht"); }
    if (state.tab === "activity" && state.actView === "costs") renderMain();
    if (state.sideView === "costs") renderSide();
  }
  function openCosts() {
    if (H.up) { H.up.openCosts(); return; }
    if (H.actOpen && H.actOpen()) { state.sideView = "costs"; renderSide(); }
    else { state.actView = "costs"; setTab("activity"); }
    loadCosts();
  }
  const dShort = k => I18N.date(new Date(k + "T12:00:00"), { weekday: "short", day: "numeric", month: "numeric" });
  // Was bei jeder Anfrage mitfährt: Zusatz und MCP-Server (server/overhead.ts), aus der Textlänge geschätzt
  function extraHTML(c) {
    const x = c.extra; if (!x || (!x.every.sends && !x.mcp.fix && !x.mcp.use)) return "";
    const pct = v => { const p = c.total ? v / c.total * 100 : 0; return (p >= 10 || !p ? String(Math.round(p)) : p < 0.1 ? "< " + I18N.num(0.1) : I18N.num(Math.round(p * 10) / 10)) + " %"; };
    const row = (n, v, sub) => '<div class="crow plain xrow"><span class="cn">' + n + '</span><span class="cv">' + usd(v) + '<small>' + pct(v) + '</small></span><small class="xsub">' + esc(sub) + '</small></div>';
    const part = s => T("mitgeschickt {fest} · Ergebnisse {aufrufe}", { fest: usd(s.fix), aufrufe: usd(s.use) });
    const all = x.mcp.servers.map(s => ({ ...s, sum: s.fix + s.use })), top = all.filter((s, i) => i < 8 && s.sum >= 0.005), rest = all.slice(top.length);
    return '<div class="gsec">Zusatz und MCP-Server</div><div class="cbox">' +
        row("Zusatz bei jeder Nachricht", x.every.cost, T("{n} mal mitgeschickt", { n: tok(x.every.sends) }) + (x.every.answer >= 0.005 ? " · " + T("davon Antwortknöpfe {betrag}", { betrag: usd(x.every.answer) }) : "")) +
        row("MCP-Server", x.mcp.fix + x.mcp.use, part(x.mcp)) + '</div>' +
      (top.length ? '<div class="gsec">MCP-Server einzeln</div><div class="cbox">' + top.map(s => row('<span data-noi18n>' + esc(s.name) + '</span>', s.sum, part(s))).join("") +
        (rest.length ? row(esc(T("Weitere ({n})", { n: rest.length })), rest.reduce((y, s) => y + s.sum, 0), part({ fix: rest.reduce((y, s) => y + s.fix, 0), use: rest.reduce((y, s) => y + s.use, 0) })) : "") + '</div>' : "") +
      '<div class="hint">Geschätzt aus der Textlänge, nur für Claude Code. Mitgeschickt sind Anleitungen, Namen und Beschreibungen der Werkzeuge. Neuer Text kostet einmal den vollen Preis, danach bei jeder Anfrage den günstigen Cache-Preis.</div>';
  }
  function costsHTML() {
    let h = '<div class="costs"><div class="segw crange">' + [7, 30, 90].map(d => '<button type="button" data-cdays="' + d + '" aria-pressed="' + (costDays === d) + '">' + d + ' Tage</button>').join("") + '</div>';
    const c = costs;
    if (!c || c.days !== costDays) return h + '<div class="loading">Lade Kosten … (beim ersten Mal ein paar Sekunden)</div></div>';
    const n = c.byDay.length, max = Math.max(0.01, ...c.byDay.map(d => d.cost));
    const delta = c.prevTotal > 0.5 ? Math.round((c.total / c.prevTotal - 1) * 100) : null;
    h += '<div class="chero"><b>' + usd(c.total) + '</b><small>zu API-Listenpreisen in ' + n + ' Tagen</small>' +
      '<span>Ø ' + usd(c.total / n) + ' pro Tag · ' + tok(c.msgs) + ' Antworten' + (delta != null ? ' · ' + (delta >= 0 ? "+" : "−") + Math.abs(delta) + ' % zum Zeitraum davor' : "") + '</span></div>';
    const sel = c.byDay.find(d => d.day === costSel) || c.byDay[n - 1];
    h += '<div class="cchart"><div class="cgrid"><span>' + usd(max) + '</span></div><div class="cbars' + (n > 40 ? " dense" : "") + '" role="img" aria-label="Kosten pro Tag">' +
      c.byDay.map(d => '<button type="button" class="cbar' + (d.day === sel.day ? " sel" : "") + '" data-cday="' + esc(d.day) + '" title="' + esc(dShort(d.day)) + ': ' + usd(d.cost) + '" aria-label="' + esc(dShort(d.day)) + ': ' + usd(d.cost) + '"><i style="height:' + (d.cost > 0 ? Math.max(1.5, d.cost / max * 100).toFixed(1) : 0) + '%"></i></button>').join("") + '</div>' +
      '<div class="caxis"><span>' + esc(dShort(c.byDay[0].day)) + '</span><span>' + esc(dShort(c.byDay[n - 1].day)) + '</span></div></div>' +
      '<div class="cday"><b>' + esc(dShort(sel.day)) + '</b><span>' + usd(sel.cost) + '</span>' + (sel.top.length ? '<small data-noi18n>' + sel.top.map(t => esc(t.project) + " " + usd(t.cost)).join(" · ") + '</small>' : '<small>nichts gelaufen</small>') + '</div>';
    if (c.unpriced && c.unpriced.length) h += '<div class="hint">' + esc(T("Ohne bekannten Preis und darum nicht mitgezählt: {liste}", { liste: c.unpriced.map(x => exactModel(x.model) + " (" + tok(x.msgs) + ")").join(", ") })) + '</div>';
    h += extraHTML(c);
    if (c.byProject.length) {
      const top = c.byProject.slice(0, 10), rest = c.byProject.slice(10), pmax = top[0].cost || 1;
      const row = (name, cost, own) => '<div class="crow"><span class="cn"' + (own ? "" : " data-noi18n") + '>' + esc(name) + '</span><span class="cv">' + usd(cost) + '<small>' + (c.total ? Math.round(cost / c.total * 100) : 0) + ' %</small></span><span class="ctrack"><i style="width:' + (cost / pmax * 100).toFixed(1) + '%"></i></span></div>';
      h += '<div class="gsec">Projekte</div><div class="cbox">' + top.map(p => row(p.project, p.cost)).join("") +
        (rest.length ? row(T("Weitere ({n})", { n: rest.length }), rest.reduce((x, p) => x + p.cost, 0), true) : "") + '</div>';
    }
    if (c.bySession.length) h += '<div class="gsec">Teuerste Sitzungen</div><div class="cbox">' + c.bySession.slice(0, 10).map(x =>
      '<button type="button" class="csess" data-cost-session="' + esc(x.sessionId) + '"><span class="cn"><b data-noi18n>' + esc(x.project) + '</b>' + (x.pane ? '<span class="pill working">läuft</span>' : x.sleeping ? '<span class="pill">schläft</span>' : "") + '</span>' +
      '<span class="cv">' + usd(x.cost) + '</span><small>' + esc(T("zuletzt {wann}", { wann: ago(x.last) }) + (x.sub >= 0.01 ? " · " + T("davon Subagents {betrag}", { betrag: usd(x.sub) }) : "")) + '</small></button>').join("") + '</div>';
    if (c.byModel.length) h += '<div class="gsec">Modelle</div><div class="cbox">' + c.byModel.map(m => '<div class="crow plain"><span class="cn">' + esc(exactModel(m.model)) + '</span><span class="cv">' + usd(m.cost) + '<small>' + tok(m.msgs) + ' Antworten</small></span></div>').join("") + '</div>';
    return h + '<div class="hint">Mit dem Abo zahlst du das nicht. So viel würde dieselbe Arbeit über die API kosten, samt Subagents.</div></div>';
  }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { detAttr, dShort });
})();
