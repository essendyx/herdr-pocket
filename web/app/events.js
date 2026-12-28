// herdr App, Teil events.js. Ereignisse: Klicks, Tastatur, Slash-Befehle, Teilen, Anhänge.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, act, agentHereAsk, answer, API, app, applySec, applyUpd, autoGrow, autoRead, bkClick, briefSummarize,
    browserPower, byId, canCfg, canRename, CAPPED, cfgFields, chatMarkdown, chatTitle, closePreview, closeProject, closeSheet,
    closeShell, commentOn, COMMIT_PROMPT, confirmSheet, copyText, delImgToken, dictate, draft, dShort, enablePush, enc,
    endAgent, esc, feeds, gdiff, gitCommitSend, gitCommitSheet, gitPrompt, gits, goBack, handoffSheet, imgs, integ,
    integClick, isClaude, isDesk, isListTab, kindHint, kindName, laterPick, loadBrief, loadChanges, loadCosts,
    loadDiff, loadFeed, loadGit, loadUpd, markRunSent, newReport, normPick, openAgent, openBrowser, openCfg, openCosts,
    openHit, openPreview, openSec, openSession, openSheet, openShell, paintReport, pickFields, PL,
    pollScreen, postSeen, PR_PROMPT, rbDrop, rbRestore, relInstall, relMore, relOpen, previewLogin, previewSignin, prLeave, projName, prSwitch, quoteInto, readKey,
    renderAll, renderBrowser, renderList, renderMain, renderSide, renameAgent, reportStep, restartAgent, RESUMABLE, reviewOf,
    reviewSave, reviewSend, runBtnHTML, runSearch, saveFeat, saveReviews, secClick, send, sendKey, setCfg, setSearch,
    setTab, setUpd, showImage, shown, showName, sleepAgent, sleepers, sleepSetHTML, snipClick, speak, speakTexts,
    stale, startNew, state, stopSpeak, store, syncAppIcon, syncClear, T, tipOpen, toast, toggleBZoom,
    toggleKbd, unqueue, uploading, usageSheet, usd, wake, wtAlone, showUndo } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const refreshState = (...a) => H.refreshState(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ closeSlash, discardFile, forgetSleeper, loadShare, stopTwice, twice });
  // Stopp-Knopf (Kopf des Chats, Hänger-Hinweis, Karte in der Liste): zweimal tippen. Laufen bei Claude
  // Hintergrund-Agents (a.bg), stoppt das zweite Tippen sie mit, denn Esc allein erreicht sie nicht. Nur den
  // Hauptagent stoppt das Menü (ctxmenu.js, „Stoppen“).
  function stopTwice(t, id) {
    const a = byId(id); if (!a) return;
    const n = Number(a.bg) || 0;
    const msg = n ? PL(n, "Nochmal tippen: alles stoppen, mit {n} Hintergrund-Agent", "Nochmal tippen: alles stoppen, mit {n} Hintergrund-Agents") : T("Nochmal tippen: Agent unterbrechen");
    if (twice(t, "stop:" + id, msg)) H.stopAgent(id, n > 0);
  }
  // Änderungen an einer Datei verwerfen; sure = schon bestätigt (zweites Tippen), sonst mit Rückfrage (Menü)
  function discardFile(id, path, sure) {
    const go = () => act(() => API.post("/api/agents/" + enc(id) + "/git/discard", { path }), "Änderung verworfen").then(() => { delete gdiff[id + "\0" + path]; loadGit(id, true); }).catch(() => loadGit(id, true));
    if (sure) { go(); return; }
    confirmSheet(T("Änderungen an {datei} verwerfen?", { datei: path }), "Das lässt sich nicht rückgängig machen.", [
      { l: "Verwerfen", kind: "danger", act: go }, { l: "Abbrechen" }]);
  }
  // Schlafenden Agent aus der Liste nehmen; sure = schon bestätigt (zweites Tippen auf das X), sonst mit Rückfrage
  function forgetSleeper(sid, sure) {
    const x = sleepers().find(y => y.sessionId === sid); if (!x) return;
    const go = () => act(() => API.del("/api/sleeping/" + enc(x.sessionId))).then(refreshState).catch(() => {});
    if (sure) { go(); return; }
    confirmSheet("Aus der Liste entfernen?", T("„{titel}“ verschwindet aus der Liste. Die Sitzung selbst bleibt erhalten, fortsetzen geht dann nur noch im Terminal mit {befehl}.", { titel: x.title || x.project, befehl: H.resumeCmd(x.kind) }), [
      { l: "Entfernen", kind: "danger", act: go }, { l: "Abbrechen" }]);
  }
  // Zweimal tippen statt Rückfrage: das erste Tippen macht den Knopf scharf (rot, Hinweis), das zweite innerhalb von
  // 2,5 s löst aus (true). k ist der Schlüssel in H.armed; Listen zeichnen damit den scharfen Zustand nach (data-armkey).
  function twice(t, k, msg) {
    if (H.armed === k) { H.armed = null; clearTimeout(H.armT); t.classList.remove("armed"); return true; }
    const clear = () => document.querySelectorAll(".keys .armed, [data-armkey].armed").forEach(b => b.classList.remove("armed"));
    clear();
    H.armed = k; t.classList.add("armed"); toast(msg);
    clearTimeout(H.armT); H.armT = setTimeout(() => { if (H.armed === k) { H.armed = null; clear(); } }, 2500);
    return false;
  }
  document.addEventListener("click", e => {
    const c = e.target.closest && e.target.closest(".msg-text code, .tipcard code");
    if (!c || c.closest("pre") || e.target.closest("a")) return;
    copyText(c.textContent);
  });
  // Klicks
  // Tipp auf eine Karte außerhalb ihrer Knöpfe: wie der Knopf über die ganze Fläche
  document.addEventListener("click", e => {
    const c = e.target.closest && e.target.closest("[data-card]");
    if (c && !e.target.closest("button, a")) { const h = c.querySelector(".cardhit"); if (h) h.click(); }
  });
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-cfgfor], [data-forget], button, [data-approve], [data-always], [data-deny], [data-close], [data-open-browser], [data-preview]");
    if (!t) return;
    if (t.dataset.preview) { e.stopPropagation(); openPreview(Number(t.dataset.preview)); return; }
    if (t.hasAttribute("data-status")) { if (H.statusOpen) H.statusOpen(state.agent); return; }
    if (t.hasAttribute("data-talk")) { const a = byId(state.agent); if (a && window.HerdrTalk) window.HerdrTalk.open(a); return; }
    if (t.hasAttribute("data-talkall")) { if (window.HerdrTalk) window.HerdrTalk.openAll(H.S.agents); return; }
    if (t.dataset.shareTo) { shareTo(t.dataset.shareTo); return; }
    if (t.hasAttribute("data-share-backlog")) { shareToBacklog(); return; }
    if (window.HerdrJobs && window.HerdrJobs.click(t)) return;
    if (window.HerdrFiles && window.HerdrFiles.click(t)) return;
    if (H.chatReportClick && H.chatReportClick(t)) return;
    if (H.zmClick && H.zmClick(t)) return;
    if (H.statusClick && H.statusClick(t)) return;
    if (H.watchClick && H.watchClick(t)) return;
    if (H.dayClick && H.dayClick(t)) return;
    if (H.prwClick && H.prwClick(t)) return;
    if (H.permRulesClick && H.permRulesClick(t)) return;
    if (H.mcpAgentsClick && H.mcpAgentsClick(t)) return;
    if (t.hasAttribute("data-pv-close")) { closePreview(); return; }
    if (t.hasAttribute("data-pv-reload")) { if ($(".pview .pvbody")) previewLogin(); else { const f = $(".pview iframe"); if (f) f.src = f.src; } return; }
    if (t.hasAttribute("data-pv-signin")) { previewSignin(); return; }
    if (t.hasAttribute("data-tobottom")) { H.feedBottom(); return; }
    if (t.hasAttribute("data-feedmore")) { H.loadOlder(state.agent); return; }
    if (t.dataset.quote) { quoteInto(t.dataset.quote); return; }
    if (t.dataset.copymsg) { const v = H.quoteTexts[t.dataset.copymsg]; if (v != null) copyText(v, "Antwort kopiert"); return; }
    if (t.dataset.speak) { if (H.speaking === t.dataset.speak) stopSpeak(); else speak(speakTexts[t.dataset.speak] || "", t.dataset.speak); return; }
    if (t.hasAttribute("data-autoread")) {
      const a = byId(state.agent); if (!a) return;
      const k = readKey(a), on = !autoRead[k];
      if (on) autoRead[k] = 1; else delete autoRead[k];
      store.set("autoRead", autoRead); t.setAttribute("aria-pressed", String(on));
      // iOS gibt die Sprachausgabe erst nach einem Tippen frei: gleich hier etwas sagen
      if (on) speak(T("Vorlesen an. Ich lese die Antworten von {projekt} vor, sobald {agent} fertig ist.", { projekt: a.project, agent: kindName(a) }), "hint"); else { stopSpeak(); toast("Vorlesen aus"); }
      return;
    }
    if (t.dataset.diffmode) { store.set("diffMode", t.dataset.diffmode); renderMain(); return; }
    if (t.hasAttribute("data-rv-save")) { reviewSave(); return; }
    if (t.hasAttribute("data-rv-send")) { reviewSend(); return; }
    if (t.dataset.rvdel) { const id = state.agent; saveReviews(id, reviewOf(id).filter(c => c.id !== t.dataset.rvdel)); renderMain(); return; }
    if (t.hasAttribute("data-rv-clear")) {
      const id = state.agent, n = reviewOf(id).length;
      if (twice(t, "rvclear:" + id, PL(n, "Nochmal tippen: {n} Kommentar verwerfen", "Nochmal tippen: {n} Kommentare verwerfen"))) { saveReviews(id, []); renderMain(); }
      return;
    }
    if (t.hasAttribute("data-git-reload")) { loadGit(state.agent, true); return; }
    if (t.hasAttribute("data-changes-reload")) { t.disabled = true; loadChanges(state.agent); return; }
    if (H.ciClick(t)) return;
    if (t.dataset.gfile != null) {
      const k = state.agent + "\0" + t.dataset.gfile;
      if (gdiff[k]) { delete gdiff[k]; renderMain(); } else loadDiff(state.agent, t.dataset.gfile);
      return;
    }
    if (snipClick(t)) return;
    if (t.dataset.gdiscard != null) {
      const id = state.agent, path = t.dataset.gdiscard; if (!id) return;
      if (twice(t, "gdiscard:" + id + "\0" + path, T("Nochmal tippen: Änderungen an {datei} verwerfen", { datei: path }))) discardFile(id, path, true);
      return;
    }
    if (t.hasAttribute("data-git-selfcommit")) { gitCommitSheet(state.agent); return; }
    if (t.hasAttribute("data-gc-send")) { gitCommitSend(t); return; }
    if (t.hasAttribute("data-git-commit")) { gitPrompt(T(COMMIT_PROMPT), "Auftrag zum Commit gesendet"); return; }
    if (t.hasAttribute("data-git-pr")) { gitPrompt(T(PR_PROMPT), "Auftrag für den PR gesendet"); return; }
    if (t.hasAttribute("data-git-push")) {
      const id = state.agent, g = gits[id]; if (!g || !g.repo) return;
      const s = g.status;
      confirmSheet("Pushen?", s.upstream ? PL(s.ahead, "{n} Commit nach {ziel}. Das geht direkt raus, ohne den Agent.", "{n} Commits nach {ziel}. Das geht direkt raus, ohne den Agent.", { ziel: s.upstream })
        : T("Branch {branch} neu nach origin. Das geht direkt raus, ohne den Agent.", { branch: s.branch }), [
        { l: "Push", kind: "primary", act: () => act(() => API.post("/api/agents/" + enc(id) + "/git/push"), "Gepusht").then(() => loadGit(id, true)).catch(() => loadGit(id, true)) }, { l: "Abbrechen" }]);
      return;
    }
    if (t.hasAttribute("data-brief-toggle")) { store.set("briefOpen", !store.get("briefOpen", true)); renderList(); return; }
    if (t.hasAttribute("data-brief-seen")) { H.brief = null; renderList(); API.post("/api/brief/seen").then(loadBrief).catch(err => toast(err.message)); return; }
    if (t.hasAttribute("data-brief-sum")) { briefSummarize(); return; }
    if (t.dataset.briefOpen) { openAgent(t.dataset.briefOpen); return; }
    if (t.hasAttribute("data-tsearch")) { runSearch(); return; }
    if (t.dataset.tsOpen) { openHit(t.dataset.tsOpen); return; }
    if (t.dataset.sideview) { state.sideView = t.dataset.sideview; renderSide(); if (state.sideView === "costs") loadCosts(); return; }
    if (t.hasAttribute("data-open-costs")) { closeSheet(); openCosts(); return; }
    if (t.dataset.actview) { state.actView = t.dataset.actview; renderMain(); H.syncHash(); if (state.actView === "costs") loadCosts(); if (state.actView === "projects") H.loadOverview(); if (state.actView === "prompts") H.loadPrompts(); return; }
    if (t.dataset.cdays) { H.costDays = Number(t.dataset.cdays); H.costSel = null; store.set("costDays", H.costDays); renderMain(); loadCosts(); return; }
    if (t.dataset.cday) {
      H.costSel = t.dataset.cday;
      document.querySelectorAll(".cbar").forEach(b => b.classList.toggle("sel", b.dataset.cday === H.costSel));
      const d = H.costs && H.costs.byDay.find(x => x.day === H.costSel);
      if (d) document.querySelectorAll(".cday").forEach(box => box.innerHTML = '<b>' + esc(dShort(d.day)) + '</b><span>' + usd(d.cost) + '</span>' + (d.top.length ? '<small>' + d.top.map(x => esc(x.project) + " " + usd(x.cost)).join(" · ") + '</small>' : '<small>nichts gelaufen</small>'));
      return;
    }
    if (t.dataset.costSession) { const x = H.costs && H.costs.bySession.find(y => y.sessionId === t.dataset.costSession); if (x) openSession(x); return; }
    if (t.hasAttribute("data-open-browser")) { e.stopPropagation(); openBrowser(); return; }
    if (t.hasAttribute("data-browser-kbd")) { toggleKbd(); return; }
    if (t.hasAttribute("data-browser-zoom")) { toggleBZoom(); return; }
    if (t.hasAttribute("data-browser-repair")) { H.repairBrowser(); return; }
    if (t.hasAttribute("data-browser-reload")) { $("#browserFrame").innerHTML = ""; renderBrowser(); return; }
    if (t.dataset.approve) { e.stopPropagation(); answer(t.dataset.approve, 1, t.dataset.hash); return; }
    if (t.dataset.always) { e.stopPropagation(); answer(t.dataset.always, Number(t.dataset.n), t.dataset.hash); return; }
    if (t.dataset.deny) { e.stopPropagation(); answer(t.dataset.deny, "esc", t.dataset.hash); return; }
    if (t.dataset.cfgfor) { e.stopPropagation(); openCfg(t.dataset.cfgfor); return; }
    if (t.id === "banner") { t.classList.remove("show"); if (t.dataset.pane) openAgent(t.dataset.pane); return; }
    if (t.dataset.act != null) {
      const f = H.pending[+t.dataset.act], inp = $("#sheetIn"), v = inp ? inp.value : undefined;
      // Abtippen zur Bestätigung: falscher Wert, Dialog bleibt offen
      if (t.dataset.match != null && String(v || "").trim() !== t.dataset.match) {
        const er = $("#sheetInErr"); if (er) er.textContent = H.sheetMismatch || T("Eingabe stimmt nicht");
        if (inp) inp.focus();
        return;
      }
      closeSheet(); if (f) f(v); return;
    }
    if (t.id === "undoBtn") { $("#undo").hidden = true; if (H.undoFn) H.undoFn(); H.undoFn = null; return; }
    if (t.dataset.newchat) {
      // Verlauf leeren aus der Zeile: wie die Tasten im Chat erst beim zweiten Tippen (list.js zeichnet es nach)
      e.stopPropagation();
      if (twice(t, "newchat:" + t.dataset.newchat, T("Nochmal tippen: Verlauf leeren"))) H.newChatNow(byId(t.dataset.newchat));
      return;
    }
    if (t.dataset.wake) { wake(t.dataset.wake, t.closest(".card") || t); return; }
    // Beendete Agents (list.js): fortsetzen, aus der Liste nehmen, Abschnitt auf- und zuklappen
    if (t.dataset.endedOpen) { H.openEnded(t.dataset.endedOpen); return; }
    // Das X in der Zeile will zweimal getippt werden, das Menü (ctxmenu.js) fragt weiter nach
    if (t.dataset.endedForget) {
      e.stopPropagation();
      if (twice(t, "forget:" + t.dataset.endedForget, T("Nochmal tippen: aus der Liste entfernen"))) H.forgetEnded(t.dataset.endedForget, true);
      return;
    }
    if (t.hasAttribute("data-ended-toggle")) { H.toggleEnded(); return; }
    if (t.dataset.forget) {
      e.stopPropagation();
      if (twice(t, "forget:" + t.dataset.forget, T("Nochmal tippen: aus der Liste entfernen"))) forgetSleeper(t.dataset.forget, true);
      return;
    }
    if (t.dataset.sleepHours != null) {
      H.saveSet({ sleepHours: Number(t.dataset.sleepHours) }, () => { const g = $("#sleepGroup"); if (g) g.innerHTML = sleepSetHTML(); });
      return;
    }
    if (t.dataset.agent) { openAgent(t.dataset.agent); return; }
    if (t.dataset.filter) { state.filter = state.filter === t.dataset.filter ? null : t.dataset.filter; renderList(); return; }
    if (t.dataset.shell) { openShell(t.dataset.shell); return; }
    if (t.dataset.agentHere) { agentHereAsk(t.dataset.agentHere); return; }
    // Schließen beendet, was in der Shell läuft, und lässt sich nicht zurückholen: erst fragen
    if (t.dataset.closeShell) {
      const sid = t.dataset.closeShell;
      confirmSheet("Shell schließen?", "Was in der Shell läuft, wird beendet.", [{ l: "Shell schließen", kind: "danger", act: () => closeShell(sid) }, { l: "Abbrechen" }]);
      return;
    }
    if (t.dataset.oldAcct !== undefined) { H.oldAcctAsk(t.dataset.oldAcct); return; }
    if (t.dataset.closeProject) {
      const dir = t.dataset.closeProject;
      confirmSheet(T("Projekt „{name}“ beenden?", { name: projName(dir) }), "Alle Agents und Shells in diesem Ordner werden beendet.", [
        { l: "Projekt beenden", kind: "danger", act: () => closeProject(dir) }, { l: "Abbrechen" }]);
      return;
    }
    if (t.hasAttribute("data-stop")) {
      const id = state.agent; if (!id) return;
      stopTwice(t, id);
      return;
    }
    if (t.hasAttribute("data-agent-menu")) {
      const a = byId(state.agent); if (!a) return;
      // Kompakt: oben Kacheln für schnelle Schalter, dann Einstellungen, unten die Sitzung in einer Zeile.
      // Kein Abbrechen-Knopf: Tippen daneben, Wischen oder Escape schließt das Menü.
      const ic = d => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>';
      confirmSheet(a.project, a.title, [
        // Stumm: keine Push-Nachrichten für diesen Agent, er bleibt sonst wie er ist
        { g: "tiles", l: a.muted ? "Laut" : "Stumm", t: a.muted ? "Mitteilungen an" : "Mitteilungen aus", ic: ic('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4"/>' + (a.muted ? '<path d="M3 3l18 18"/>' : "")),
          act: () => act(() => API.put("/api/agents/" + enc(a.id) + "/mute", { muted: !a.muted }), a.muted ? "Mitteilungen wieder an" : "Keine Mitteilungen mehr von diesem Agent").then(refreshState).catch(() => {}) },
        // Projekt stumm: gar kein Push aus dem ganzen Projekt, auch keine Freigaben
        { l: a.projectMuted ? "Projekt laut" : "Projekt stumm", act: () => act(() => API.put("/api/projects/mute", { project: a.project, muted: !a.projectMuted }), a.projectMuted ? "Projekt wieder laut" : "Keine Mitteilungen mehr aus diesem Projekt").then(refreshState).catch(() => {}) },
        ...(canRename(a) ? [{ g: "tiles", l: "Name", t: "Umbenennen", ic: ic('<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'), act: () => renameAgent(a) }] : []),
        { g: "tiles", l: "Kopieren", t: "Verlauf als Markdown kopieren", ic: ic('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
          act: () => chatMarkdown(a).then(md => copyText(md, "Verlauf als Markdown kopiert")) },
        ...(navigator.share ? [{ g: "tiles", l: "Teilen", t: "Verlauf als Markdown teilen", ic: ic('<path d="M4 12v8h16v-8M12 3v13M7 8l5-5 5 5"/>'),
          act: () => chatMarkdown(a).then(md => navigator.share({ title: chatTitle(a), text: md })).catch(e => { if (e && e.name !== "AbortError") toast("Teilen ging nicht"); }) }] : []),
        ...(isClaude(a) || a.kind === "codex" ? [{ l: "Modus, Modell, Effort", act: () => openCfg(a.id) }] : canCfg(a) ? [{ l: "Modell, Effort", act: () => openCfg(a.id) }] : []),
        // Budget: Zeit für alle Agents, Kosten nur bei Claude (waechter.js)
        ...(H.budgetSheet ? [{ l: a.budget ? "Budget ändern" : "Budget setzen", act: () => H.budgetSheet(a.id) }] : []),
        ...(a.handoff ? [{ l: "Am Rechner weitermachen", act: () => handoffSheet(a) }] : []),
        ...(H.zmOpen ? [{ l: "Zweitmeinung", act: () => H.zmOpen(a.id) }] : []),
        ...(RESUMABLE(a) && a.sessionId ? [{ g: "sess", l: "Schlafen", t: "Schlafen legen", act: () => sleepAgent(a.id) }] : []),
        ...(RESUMABLE(a) ? [{ g: "sess", l: "Neu starten", act: () => confirmSheet(T("{agent} neu starten?", { agent: kindName(a) }), T(isClaude(a) ? "Beendet {agent} in diesem Fenster, notfalls hart, auch wenn er gerade arbeitet oder hängt. Modell, Effort und Modus bleiben."
          : "Beendet {agent} in diesem Fenster, notfalls hart, auch wenn er gerade arbeitet oder hängt. Modell und Effort bleiben.", { agent: kindName(a) }), [
          ...(a.sessionId ? [{ l: "Neu starten und Sitzung fortsetzen", kind: "primary", act: () => restartAgent(a.id, false) }] : []),
          { l: "Neu starten mit neuer Sitzung", kind: a.sessionId ? undefined : "primary", act: () => restartAgent(a.id, true) },
          { l: "Abbrechen" }]) }] : []),
        { g: "sess", l: "Beenden", t: "Agent beenden", kind: "danger", act: () => confirmSheet("Agent beenden?", T("{agent} wird beendet. Die Sitzung lässt sich später fortsetzen.", { agent: kindName(a) }), [
          { l: "Beenden, Shell offen lassen", kind: "primary", act: () => endAgent(a.id, true) },
          { l: "Beenden und Fenster schließen", kind: "danger", act: () => endAgent(a.id, false) },
          { l: "Abbrechen" }]) },
        { l: "Fehler in diesem Chat melden", kind: "link", act: () => H.chatReportOpen(a.id) },
      ], { raw: true });
      return;
    }
    if (t.hasAttribute("data-cfg")) { openCfg(null, t.dataset.cfg || undefined); return; }
    if (t.dataset.pick === "new") {
      // Anderes Modell: bisheriger Effort bleibt, wenn das neue Modell ihn kennt, sonst dessen Vorgabe (switchModel)
      // "Standardmodell" gewählt: Modell bleibt leer, ein Effort-Tipp setzt nur den Effort
      // Modus (opencode) bleibt bei jeder Modellwahl erhalten
      const e = t.dataset.eng, cur = draft.eng[e] || {}, mo = t.dataset.k === "mode" ? t.dataset.val : cur.mode;
      draft.eng[e] = t.dataset.k === "mode" ? Object.assign({}, cur) : t.dataset.k === "model" && !t.dataset.val ? {} : t.dataset.k === "effort" && !cur.model ? { effort: t.dataset.val } : t.dataset.k === "model" ? H.switchModel(e, normPick(e, cur), t.dataset.val) : normPick(e, Object.assign(normPick(e, cur), { [t.dataset.k]: t.dataset.val }));
      if (mo) draft.eng[e].mode = mo;
      $("#engCfg").innerHTML = pickFields("new", e, draft.eng[e]); return;
    }
    if (t.dataset.pick === "cfg") {
      closeSheet(); setCfg(H.cfgAgent, t.dataset.k, t.dataset.val); return;
    }
    if (t.dataset.set) {
      const k = t.dataset.set, v = t.dataset.val;
      if (k.startsWith("new-")) { draft[k.slice(4)] = v; if (k === "new-model" && H.ownEffort("claude", v)) draft.effort = ""; $("#draftCfg").innerHTML = cfgFields(H.newCfg(), "new-"); return; }
      const a = byId(H.cfgAgent);
      // Modell und Effort reiht setCfg ein, der Modus geht nur, wenn der Agent nichts tut
      if (k === "mode" && a && (a.status === "working" || a.status === "blocked")) { toast("Der Agent arbeitet gerade"); return; }
      closeSheet(); setCfg(H.cfgAgent, k, v); return;
    }
    if (t.hasAttribute("data-fav")) { H.toggleFav(t.dataset.fav, t.getAttribute("aria-pressed") !== "true"); return; }
    if (t.hasAttribute("data-fav-np")) { H.favNp(); return; }
    if (t.hasAttribute("data-arch-np")) { H.archNp(); return; }
    if (t.dataset.arch) { H.toggleArch(t.dataset.arch, !H.isArch(t.dataset.arch)); return; }
    if (t.hasAttribute("data-show-arch")) { H.showArch = !H.showArch; renderList(); return; }
    if (t.hasAttribute("data-show-all")) { H.showAll = !H.showAll; renderList(); return; }
    if (t.dataset.startIn) { openSheet(t.dataset.startIn); return; }
    if (t.dataset.project) { state.project = t.dataset.project; state.q = ""; $("#q").value = ""; $("#listScroll").scrollTop = 0; renderList(); return; }
    if (t.hasAttribute("data-projects-back")) { state.project = null; renderList(); return; }
    if (t.hasAttribute("data-clear")) { const list = H.doneShown(); list.forEach(a => { H.seenDone[a.id] = a.since; }); store.set("seenDone", H.seenDone); postSeen(list.map(a => a.id)); toast("Als gesehen markiert"); renderAll(); return; }
    if (t.dataset.tab) { setTab(t.dataset.tab); return; }
    if (t.hasAttribute("data-new")) { openSheet(); return; }
    // Karte "Menü im Terminal" bei einer unbekannten Ansicht: Meldung fertig ausgefüllt, gleich in der Vorschau
    if (t.hasAttribute("data-panelreport")) {
      const id = state.agent, a = byId(id), p = (feeds[id] || {}).panel; if (!a || !p) return;
      const who = kindName(a) + (p.ver ? " " + p.ver : "");
      H.chatReportOpen(id, { title: T("Ansicht nicht erkannt: {agent}", { agent: who }), severity: "high",
        text: (p.unknown ? T("{agent} wartet auf eine Eingabe, die App zeigt dafür nur die Karte „Menü im Terminal“ statt Knöpfen. Bildschirm:", { agent: who })
          : T("Die App zeigt die Karte „Menü im Terminal“ bei {agent}, obwohl dort vielleicht gar kein Menü offen ist. Bildschirm:", { agent: who })) + "\n\n" + p.text + (p.footer ? "\n" + p.footer : "") });
      return;
    }
    if (t.dataset.wtStart) { openSheet(t.dataset.wtStart); return; }
    if (t.dataset.wtDel) {
      const x = (H.S.worktrees || []).find(w => w.name === t.dataset.wtDel); if (!x) return;
      confirmSheet(T("Worktree {branch} löschen?", { branch: x.branch }), T("Der Ordner {name} wird entfernt, ungesicherte Änderungen darin gehen verloren. Der Branch bleibt.", { name: x.name }), [
        { l: "Trotzdem löschen", kind: "danger", act: () => act(() => API.del("/api/worktrees/" + enc(x.name), { force: true }), "Worktree gelöscht").catch(() => {}) }, { l: "Abbrechen" }]);
      return;
    }
    if (t.hasAttribute("data-back")) { goBack(); return; }
    if (t.dataset.view) {
      state.view = t.dataset.view; renderMain();
      if (state.view === "changes") loadChanges(state.agent);
      if (state.view === "term") pollScreen();
      return;
    }
    if (t.dataset.opt) { answer(state.agent, t.dataset.opt === "submit" ? "submit" : Number(t.dataset.opt), t.dataset.hash); return; }
    if (t.hasAttribute("data-plan")) { state.planOpen = !state.planOpen; renderMain(); return; }
    if (t.hasAttribute("data-usage")) { const a = byId(state.agent); if (a && a.usage) usageSheet(a.usage); return; }
    if (H.ctxClick(t)) return;
    if (t.dataset.comment) { commentOn(t.dataset.comment); return; }
    if (t.dataset.qnow != null) {
      // Derselbe Knopf versucht einen gescheiterten Wechsel von Modell oder Effort noch einmal, dabei wird nichts gesendet
      const q = ((byId(state.agent) || {}).queue || []).find(x => x.id === t.dataset.qnow);
      act(() => API.post("/api/agents/" + enc(state.agent) + "/queue/" + enc(t.dataset.qnow) + "/send"), q && q.cfg ? "Wechsel wird erneut versucht" : "Sofort gesendet").catch(() => {});
      return;
    }
    if (t.dataset.qmove != null) { H.moveQueued(state.agent, t.dataset.qmove); return; }
    if (t.dataset.qdel != null) { unqueue(state.agent, t.dataset.qdel); return; }
    if (t.dataset.key && CAPPED.test(t.dataset.key) && H.armed !== t.dataset.key) {
      // Gefährliche Tasten brauchen ein zweites Tippen
      document.querySelectorAll(".keys .armed, [data-armkey].armed").forEach(b => b.classList.remove("armed"));
      H.armed = t.dataset.key; t.classList.add("armed"); toast(T("Nochmal tippen: {taste}", { taste: t.dataset.key }));
      clearTimeout(H.armT); H.armT = setTimeout(() => { H.armed = null; t.classList.remove("armed"); }, 2500);
      return;
    }
    if (t.dataset.key) { H.armed = null; sendKey(t.dataset.key); return; }
    // iOS öffnet die Tastatur nur direkt nach einem Tippen: Feld jetzt fokussieren, dann bleibt es nach der Fotoauswahl aktiv
    if (t.hasAttribute("data-photo")) { const ta = $("#msg"); if (ta) ta.focus(); $("#photoInput").click(); return; }
    if (t.dataset.img) { showImage(t.dataset.img); return; }
    if (t.dataset.slash) { pickSlash(t.dataset.slash); return; }
    if (t.dataset.pkey) { const id = state.agent; if (id) API.post("/api/panes/" + enc(id) + "/keys", { keys: [t.dataset.pkey] }).then(() => { setTimeout(() => loadFeed(id), 400); setTimeout(() => loadFeed(id), 1200); }, e => toast(e.message)); return; }
    if (t.hasAttribute("data-authcancel")) { const id = state.agent; if (id) API.post("/api/panes/" + enc(id) + "/keys", { keys: ["esc"] }).then(() => { toast("Anmeldung abgebrochen"); setTimeout(() => loadFeed(id), 800); }, e => toast(e.message)); return; }
    if (t.hasAttribute("data-dropsend") || t.hasAttribute("data-dropno")) {
      const id = state.agent, x = (feeds[id] || {}).dropped; if (!x) return;
      const send = t.hasAttribute("data-dropsend");
      act(() => API.post("/api/agents/" + enc(id) + "/dropped", { id: x.id, send }), send ? "Gesendet" : "").then(r => {
        // Nicht senden: der Text kommt zurück ins Eingabefeld, nichts geht verloren
        const ta = $("#msg");
        if (!send && r && r.text && ta) {
          ta.value = ta.value.trim() ? ta.value.replace(/\s*$/, "") + "\n\n" + r.text : r.text;
          H.drafts[id] = ta.value; store.set("drafts", H.drafts); autoGrow(ta); syncClear();
          toast("Text ist wieder im Eingabefeld");
        }
        if (feeds[id]) { feeds[id].dropped = null; feeds[id].sig = null; }
        renderMain(); refreshState(); setTimeout(() => loadFeed(id), 700);
      }).catch(() => { loadFeed(id); });
      return;
    }
    if (t.dataset.tipkey != null || t.hasAttribute("data-tipchat")) {
      const id = state.agent, tip = (feeds[id] || {}).tip, opts = (tip && tip.options) || [];
      let key = t.dataset.tipkey;
      const opt = opts.find(o => o.key === key);
      if (tip && (t.hasAttribute("data-tipchat") || (opt && /^Chat in main session$/i.test(opt.label)))) {
        // Nicht an Claude schicken: Hinweis als Zitat ins Eingabefeld, du ergänzt und sendest selbst. Der Tipp gilt als verstanden.
        const body = [(tip.tag || "Hinweis") + " · " + tip.line].concat(tip.explanation ? ["", ...tip.explanation.split("\n").map(l => l.trim()).filter(Boolean)] : []);
        const ta = $("#msg");
        if (ta) {
          ta.value = (ta.value.trim() ? ta.value.replace(/\s*$/, "") + "\n\n" : "") + T("Zu diesem Hinweis:") + "\n\n" + body.map(l => l ? "> " + l : ">").join("\n") + "\n\n";
          H.drafts[id] = ta.value; store.set("drafts", H.drafts); autoGrow(ta);
          ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
        }
        const done = tip.own ? { key: "known" } : opts.find(o => /^Understood$/i.test(o.label)) || opts.find(o => /^Dismiss$/i.test(o.label)) || opts.find(o => o.key === "0");
        if (!done) return;
        key = done.key;
        toast("Im Eingabefeld, ergänze und sende selbst");
      }
      if (key === "1" && !(opt && /^Chat/i.test(opt.label))) tipOpen[id] = true;
      if (tip && tip.own) { feeds[id].tip = null; feeds[id].sig = null; renderMain(); }
      act(() => API.post("/api/agents/" + enc(id) + "/tip", tip && tip.own ? { key, own: true, id: tip.id } : { key })).then(() => { setTimeout(() => loadFeed(id), 700); setTimeout(() => loadFeed(id), 2000); }).catch(() => {});
      return;
    }
    if (t.dataset.qjump !== undefined) {
      const k = H.qrefKeys[t.dataset.qjump], el = k && document.querySelector('.feed .msg-text[data-qk="' + k + '"]');
      if (!el) { toast("Die Nachricht ist nicht mehr im Verlauf"); return; }
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.remove("qflash"); void el.offsetWidth; el.classList.add("qflash");
      return;
    }
    if (t.dataset.quick) {
      // Knopf an einer älteren Antwort: mit Verweis auf sie senden, damit der Agent weiß, worauf er sich bezieht
      const id = state.agent, box = t.closest(".quick"), ref = box && box.dataset.qref; if (!id || t.disabled) return;
      const full = ref ? H.refMarked(ref, t.dataset.quick) : H.marked(t.dataset.quick), v = full.text, msg = H.markedBody(full);
      box.querySelectorAll("button").forEach(b => { b.disabled = true; b.classList.toggle("picked", b === t); b.classList.remove("primary"); });
      t.textContent = "Sende …";
      act(() => API.post("/api/agents/" + enc(id) + "/prompt", feeds[id] && feeds[id].turnDone ? { ...msg, now: true } : msg), "Gesendet: " + (t.dataset.qlabel || v))
        .then(() => { setTimeout(() => loadFeed(id), 700); })
        .catch(() => { stale(t); renderMain(); });
      return;
    }
    if (t.dataset.runline) {
      const id = state.agent, line = t.dataset.runline; if (!id || t.disabled) return;
      const again = t.dataset.sent === "1";
      if (again && t.dataset.armed !== "1") {
        const was = t.textContent;
        t.dataset.armed = "1"; t.classList.add("armed"); t.textContent = "Nochmal senden?";
        setTimeout(() => { if (t.isConnected && t.dataset.armed === "1") { t.dataset.armed = ""; t.classList.remove("armed"); t.textContent = was; } }, 4000);
        return;
      }
      t.disabled = true; t.dataset.armed = ""; t.classList.remove("armed"); t.textContent = "Sende …";
      act(() => API.post("/api/agents/" + enc(id) + "/prompt", { text: line, runline: true }), (again ? "Erneut gesendet: " : "Gesendet: ") + line.slice(0, 40))
        .then(() => { markRunSent(line); document.querySelectorAll(".feed [data-runline]").forEach(b => { if (b.dataset.runline === line) b.outerHTML = runBtnHTML(line); }); })
        .catch(() => { if (t.isConnected) t.outerHTML = runBtnHTML(line); });
      return;
    }
    if (t.dataset.copy != null) {
      copyText(t.dataset.copy);
      return;
    }
    if (t.hasAttribute("data-clear-msg")) {
      const ta = $("#msg"); if (!ta) return;
      const key = state.shell ? "s:" + state.shell : state.agent, was = ta.value, wasImgs = key ? imgs[key] : null;
      ta.value = "";
      if (key) { delete H.drafts[key]; store.set("drafts", H.drafts); delete imgs[key]; store.set("imgs", imgs); }
      autoGrow(ta); ta.focus();
      // Versehentlich getippt: Text und Anhänge kommen mit Rückgängig zurück, solange dort nichts Neues steht
      if (key && was.trim()) showUndo(T("Eingabe geleert"), () => {
        if ((H.drafts[key] || "").trim()) { toast("Im Eingabefeld steht schon etwas Neues"); return; }
        H.drafts[key] = was; store.set("drafts", H.drafts);
        if (wasImgs) { imgs[key] = wasImgs; store.set("imgs", imgs); }
        const t2 = $("#msg");
        if (t2 && (state.shell ? "s:" + state.shell : state.agent) === key) { t2.value = was; autoGrow(t2); t2.focus(); }
      });
      return;
    }
    if (t.hasAttribute("data-mic")) { dictate(t); return; }
    if (t.hasAttribute("data-send")) { if (H.laterFired) { H.laterFired = false; return; } send(); return; }
    if (t.hasAttribute("data-handoff-copy")) { copyText(H.handoffCmd); return; }
    if (t.dataset.later) { laterPick(t.dataset.later); return; }
    if (t.hasAttribute("data-optimize")) { H.optMenu(t, e); return; }
    if (t.hasAttribute("data-optimize-undo")) {
      const ta = $("#msg"), u = H.optUndo; H.optUndo = null;
      if (ta && u && u.key === state.agent) { ta.value = u.text; autoGrow(ta); H.drafts[u.key] = u.text; store.set("drafts", H.drafts); }
      renderMain(); return;
    }
    if (t.hasAttribute("data-report")) { const k = t.dataset.report === "idea" ? "idea" : "bug"; if (H.report.kind !== k || H.report.done) H.report = newReport(k); H.report.prev = null; H.report.tries = 0; H.report.status = ""; paintReport(); return; }
    if (t.hasAttribute("data-report-preview") && !t.disabled) { reportStep(false); return; }
    if (t.hasAttribute("data-report-send") && !t.disabled) { reportStep(true); return; }
    if (t.hasAttribute("data-report-edit") && !t.disabled) { H.report.prev = null; H.report.tries = 0; H.report.status = ""; paintReport(); return; }
    if (t.hasAttribute("data-upd-check") && !t.disabled) { t.disabled = true; API.post("/api/update/check").then(setUpd).catch(e => { toast(e.message); loadUpd(); }); return; }
    if (t.hasAttribute("data-upd-apply") && !t.disabled) { applyUpd(); return; }
    if (t.hasAttribute("data-rel-open")) { relOpen(); return; }
    if (t.hasAttribute("data-rel-more") && !t.disabled) { relMore(); return; }
    if (t.hasAttribute("data-rb-restore") && !t.disabled) { rbRestore(); return; }
    if (t.hasAttribute("data-rb-drop")) { rbDrop(); return; }
    if (t.dataset.relInstall && !t.disabled) { relInstall(t.dataset.relInstall, t.dataset.older === "1"); return; }
    if (t.hasAttribute("data-upd-dismiss")) { API.post("/api/update/failed/dismiss").then(setUpd).catch(e => toast(e.message)); return; }
    if (t.dataset.prSwitch && !t.disabled) { prSwitch(Number(t.dataset.prSwitch), t.dataset.sha || ""); return; }
    if (t.hasAttribute("data-pr-leave") && !t.disabled) { prLeave(); return; }
    if (t.id === "prBanner") { setTab("settings"); openSec("system"); const w = $("#prWrap"); if (w && w.scrollIntoView) w.scrollIntoView({ block: "start" }); return; }
    if (t.dataset.sset != null && t.closest(".setwrap")) { openSec(t.dataset.sset); return; }
    if (t.hasAttribute("data-agents-restart") && !t.disabled) {
      if (!t.dataset.armed) { t.dataset.armed = "1"; t.textContent = "Wirklich neu starten?"; t.classList.add("warn"); setTimeout(() => { if (t.isConnected) { delete t.dataset.armed; t.textContent = "Neu starten"; t.classList.remove("warn"); } }, 4000); return; }
      t.disabled = true;
      API.post("/api/agents/restart-all").then(() => toast("Agents starten neu …"), e => { toast(e.message || "Neu starten ging nicht"); t.disabled = false; });
      return;
    }
    if (t.dataset.feat && integ.feat && !t.disabled) {
      const k = t.dataset.feat, on = t.getAttribute("aria-checked") !== "true";
      if (k === "browser" && integ.feat.docker) { t.disabled = true; browserPower(on); return; }
      // Telegram geht erst aus, wenn kein Auftrag es mehr nutzt (der Server lehnt es sonst auch ab)
      const tgJobs = k === "telegram" && !on ? integ.feat.telegramJobs || [] : [];
      if (tgJobs.length) {
        confirmSheet(tgJobs.length === 1 ? T("Telegram ist noch in einem Auftrag an") : T("Telegram ist noch in {n} Aufträgen an", { n: tgJobs.length }),
          T("Per Telegram schicken noch: {namen}. Schalte Telegram erst dort aus, dann lässt es sich hier abschalten.", { namen: tgJobs.join(", ") }),
          [{ l: "Zu den Aufträgen", kind: "primary", act: () => setTab("jobs") }, { l: "Abbrechen" }]);
        return;
      }
      if (k.startsWith("kind:")) {
        const kind = k.slice(5), cur = integ.feat.features.kinds;
        saveFeat({ kinds: on ? [...cur, kind] : cur.filter(x => x !== kind) });
      } else saveFeat({ [k]: on });
      t.setAttribute("aria-checked", String(on));
      return;
    }
    if (t.hasAttribute("data-pling-sw") && window.HerdrPling) {
      const on = !HerdrPling.on(); HerdrPling.set(on); t.setAttribute("aria-checked", String(on));
      if (on) HerdrPling.play();
      return;
    }
    if (t.hasAttribute("data-pling-test") && window.HerdrPling) { HerdrPling.play(); return; }
    if (t.dataset.sw) {
      const k = t.dataset.sw, on = t.getAttribute("aria-checked") !== "true";
      // Diese stehen direkt in den Einstellungen, die übrigen unter notify
      const own = ["quiet", "autoTrust", "quietAll", "handover", "brief"].includes(k), send = own ? { [k]: on } : { notify: { [k]: on } };
      const patch = own ? send : { notify: { ...H.settings.notify, [k]: on } };
      let first = true;
      H.saveSet(patch, () => { const b = document.querySelector('[data-sw="' + k + '"]') || t; b.setAttribute("aria-checked", String(first ? on : !on)); first = false; }, send);
      if (k === "brief" && on) loadBrief();
      return;
    }
    if (integClick(t)) return;
    if (secClick(t)) return;
    if (t.closest("[data-name-save]")) {
      const n = $("#sName").value;
      API.put("/api/settings", { name: n }).then(s => { H.settings = s; $("#sName").value = s.name; showName(s.name); syncAppIcon(); toast("Gespeichert"); }).catch(err => toast(err.message));
      return;
    }
    if (t.dataset.clock !== undefined && t.closest(".set")) {
      if (t.dataset.clock !== I18N.clock) { const c = t.dataset.clock; H.savePrefs({ clock: c }, () => I18N.setClock(c)); }
      return;
    }
    if (t.dataset.datefmt !== undefined && t.closest(".set")) {
      if (t.dataset.datefmt !== I18N.datefmt) { const f = t.dataset.datefmt; H.savePrefs({ datefmt: f }, () => I18N.setDateFmt(f)); }
      return;
    }
    if (t.dataset.themeSet) {
      THEME.set(t.dataset.themeSet);
      H.savePrefs({ theme: THEME.value });
      t.parentNode.querySelectorAll("[data-theme-set]").forEach(b => b.setAttribute("aria-pressed", String(b === t)));
      return;
    }
    if (t.dataset.lang) {
      // Gilt für alle Geräte; der Server schickt auch Push-Nachrichten und Mails in dieser Sprache
      if (t.dataset.lang !== I18N.lang) { const l = t.dataset.lang; H.savePrefs({ lang: l }, () => I18N.set(l)); }
      return;
    }
    if (bkClick(t)) return;
    if (t.hasAttribute("data-push-on")) { enablePush().catch(err => toast(err.message || "Push ging nicht")); return; }
    if (t.hasAttribute("data-push-test")) { act(() => API.post("/api/push/test"), "Testnachricht gesendet"); return; }
    if (t.hasAttribute("data-chip")) {
      t.parentElement.querySelectorAll("[data-chip]").forEach(c => c.setAttribute("aria-pressed", c === t));
      if (t.dataset.kind) {
        const k = t.dataset.kind;
        H.newKind = k;
        $("#draftCfg").hidden = k !== "claude"; $("#engCfg").hidden = k === "claude" || k === "shell"; $("#firstMsg").hidden = k === "shell"; $("#nameBox").hidden = k !== "claude" && k !== "codex";
        if ($("#capBox")) $("#capBox").hidden = k !== "claude";
        if (!$("#engCfg").hidden) $("#engCfg").innerHTML = pickFields("new", k, draft.eng[k]);
        $("#kindHint").textContent = kindHint(k);
        H.autoSync();
      }
      return;
    }
    if (t.hasAttribute("data-wt")) {
      if (t.disabled) return;
      const on = t.getAttribute("aria-checked") !== "true";
      t.setAttribute("aria-checked", String(on)); $("#wtNameBox").classList.toggle("on", on);
      const o = $("#wtAgent") && $("#wtAgent").options[0]; if (o) o.textContent = wtAlone(on);
      if (on) $("#wtBranch").focus();
      return;
    }
    // Autonom und Leitung schließen sich aus: der eine Schalter schaltet den anderen aus
    if (t.hasAttribute("data-autonom-new") || t.hasAttribute("data-lead-new")) {
      const on = t.getAttribute("aria-checked") !== "true";
      t.setAttribute("aria-checked", String(on));
      const other = document.querySelector(t.hasAttribute("data-lead-new") ? "[data-autonom-new]" : "[data-lead-new]");
      if (on && other) other.setAttribute("aria-checked", "false");
      return;
    }
    if (t.hasAttribute("data-every")) { const a = byId(state.agent); if (a) H.setEvery(a); return; }
    if (t.hasAttribute("data-autonom")) { const a = byId(state.agent); if (a) H.autonomAsk(a); return; }
    if (t.hasAttribute("data-start")) { startNew(); return; }
    if (t.hasAttribute("data-close-btn") || (t.hasAttribute("data-close") && e.target === t)) { closeSheet(); return; }
  });
  // iPhone-Tastatur meldet Löschen oft nur als beforeinput
  document.addEventListener("beforeinput", e => {
    if (e.target.id === "msg" && (e.inputType === "deleteContentBackward" || e.inputType === "deleteContentForward") && delImgToken(e.target, e.inputType === "deleteContentBackward")) e.preventDefault();
  });
  document.addEventListener("click", e => {
    if (e.target.closest && e.target.closest("#sheetHost .lightbox")) { closeSheet(); return; }
    const w = e.target.closest("[data-close]");
    if (w && e.target === w) closeSheet();
  });
  // Einstellungen: Leiste oder Übersicht je nach Breite
  window.addEventListener("resize", () => { if (state.tab === "settings") applySec(); });
  document.addEventListener("input", e => {
    if (e.target.id === "sSearch") { setSearch(e.target.value); return; }
    if (e.target.id === "q") { state.q = e.target.value; renderList(); }
    if (e.target.id === "msg") {
      autoGrow(e.target); updateSlash(e.target);
      const key = state.shell ? "s:" + state.shell : state.agent;
      if (key) { H.drafts[key] = e.target.value; store.set("drafts", H.drafts); }
    }
  });
  document.addEventListener("keydown", e => {
    if (e.target.id === "q" && e.key === "Enter" && !e.isComposing) { e.preventDefault(); runSearch(); return; }
    if (e.target.dataset && e.target.dataset.acctCode && e.key === "Enter" && !e.isComposing) { e.preventDefault(); H.acctSubmit(e.target.dataset.acctCode); return; }
    if (e.target.id === "msg" && (e.key === "Backspace" || e.key === "Delete") && !e.ctrlKey && !e.altKey && !e.metaKey && delImgToken(e.target, e.key === "Backspace")) { e.preventDefault(); return; }
    if (e.isComposing || e.altKey) return;
    const inMsg = e.target.id === "msg", ta = inMsg ? e.target : null;
    // Vorschläge für Slash-Befehle: Pfeile wählen, Enter/Tab übernimmt, Esc schließt
    if (ta && slash && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); slash.i = (slash.i + (e.key === "ArrowDown" ? 1 : -1) + slash.items.length) % slash.items.length; drawSlash(); return; }
      // Steht der gewählte Befehl schon vollständig da, schickt Enter ihn direkt ab
      if (e.key === "Enter" && ta.value.trim() === "/" + slash.items[slash.i].name) { e.preventDefault(); closeSlash(); send(); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickSlash(slash.items[slash.i].name); return; }
      if (e.key === "Escape") { e.preventDefault(); closeSlash(); return; }
    }
    const typing = !inMsg && e.target.closest && e.target.closest("input, textarea, select, [contenteditable]");
    // Offenes Menü im Terminal: Pfeile, Enter, Esc, Tab gehen dorthin, solange im Feld nichts steht
    const F = state.agent && !state.shell && state.view === "chat" && feeds[state.agent];
    const PK = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "enter", Escape: "esc", Tab: "tab" };
    // Nicht bei offenem Dialog der App und nicht auf einem Knopf: dort gehören Enter und Tab dem Knopf
    const own = !!$("#sheetHost").firstElementChild || (!inMsg && (e.key === "Enter" || e.key === "Tab") && e.target.closest && !!e.target.closest("button, a, summary"));
    if (F && F.panel && !own && PK[e.key] && !e.shiftKey && !e.ctrlKey && !e.metaKey && !typing && (!ta || !ta.value.trim())) {
      e.preventDefault();
      const id = state.agent;
      API.post("/api/panes/" + enc(id) + "/keys", { keys: [PK[e.key]] }).then(() => { setTimeout(() => loadFeed(id), 400); setTimeout(() => loadFeed(id), 1200); }, err => toast(err.message));
      return;
    }
    if (!ta) return;
    // Enter schickt ab, Shift+Enter macht eine neue Zeile
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); return; }
    // Frühere eigene Nachrichten mit den Pfeiltasten holen, nur bei leerem Feld oder unveränderter geholter Nachricht
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.shiftKey && !e.ctrlKey && !e.metaKey && state.agent && !state.shell) {
      const on = hist.key === state.agent && hist.i >= 0 && ta.value === hist.val;
      if (ta.value && !on) return;
      const list = ((feeds[state.agent] || {}).feed || []).filter(x => x.t === "user").map(x => x.v);
      if (!list.length) return;
      let i;
      if (e.key === "ArrowUp") i = on ? Math.max(0, hist.i - 1) : list.length - 1;
      else { if (!on) return; i = hist.i + 1; }
      e.preventDefault();
      if (i >= list.length) { hist = { key: "", i: -1, val: "" }; ta.value = ""; }
      else { hist = { key: state.agent, i, val: list[i] }; ta.value = list[i]; }
      autoGrow(ta); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {}
    }
  });
  let hist = { key: "", i: -1, val: "" };

  // Autovervollständigung für Slash-Befehle (eingebaut, eigene, Projekt, Plugins). Die Liste vom Server gilt 60 s und nur
  // für dieselbe Art im selben Ordner: herdr vergibt Fensternummern neu, darin kann ein anderer Agent laufen.
  const CMDS_TTL = 60_000;
  const cmds = {};        // pane -> { key, at, list }
  let slash = null;   // { items, i }
  function closeSlash() {
    slash = null; const el = $(".slash"); if (el) el.remove();
    const ta = $("#msg"); if (ta) { ta.setAttribute("aria-expanded", "false"); ta.removeAttribute("aria-activedescendant"); }
  }
  function updateSlash(ta) {
    const id = state.agent, m = !state.shell && id && ta.value.match(/^\/(\S*)$/);
    if (!m) { closeSlash(); return; }
    const a = byId(id), key = a ? (a.kind || "claude") + "\0" + (a.home || a.cwd || "") : "";
    let c = cmds[id] && cmds[id].key === key ? cmds[id] : null;
    if (!c || Date.now() - c.at > CMDS_TTL) {
      // Abgelaufen: die alte Liste bleibt stehen, bis die neue da ist
      const next = cmds[id] = { key, at: Date.now(), list: c ? c.list : [] };
      API.get("/api/agents/" + enc(id) + "/commands").then(r => { if (cmds[id] !== next) return; next.list = r.commands || []; const t = $("#msg"); if (t && state.agent === id) updateSlash(t); }, () => { if (cmds[id] === next) delete cmds[id]; });
      if (!c) { closeSlash(); return; }
      c = next;
    }
    const q = m[1].toLowerCase(), list = c.list;
    const starts = c => c.name.toLowerCase().startsWith(q) || c.name.toLowerCase().split(":").pop().startsWith(q);
    const items = list.filter(starts).concat(list.filter(c => !starts(c) && c.name.toLowerCase().includes(q)));
    if (!items.length) { closeSlash(); return; }
    const prev = slash && slash.items[slash.i];
    const i = prev ? Math.max(0, items.findIndex(c => c.name === prev.name)) : 0;
    slash = { items, i };
    drawSlash();
  }
  function drawSlash() {
    // Über die ganze Eingabezeile, nicht nur so breit wie das Textfeld (am Handy sitzen Foto- und Mikrofon-Knopf daneben)
    const ta0 = $("#msg"), wrap = ta0 && (ta0.closest(".inrow") || ta0.closest(".msgwrap")); if (!wrap || !slash) return;
    let el = $(".slash");
    if (!el) { el = document.createElement("div"); el.className = "slash"; el.id = "slashList"; el.setAttribute("role", "listbox"); el.setAttribute("aria-label", T("Befehle")); el.setAttribute("data-noi18n", ""); el.addEventListener("mousedown", e => e.preventDefault()); wrap.appendChild(el); }
    // Das Textfeld bleibt im Fokus; Screenreader folgen der markierten Zeile über aria-activedescendant
    ta0.setAttribute("aria-controls", "slashList"); ta0.setAttribute("aria-expanded", "true"); ta0.setAttribute("aria-activedescendant", "slash" + slash.i);
    el.innerHTML = slash.items.map((c, k) => '<button type="button" role="option" id="slash' + k + '" tabindex="-1" aria-selected="' + (k === slash.i) + '" class="' + (k === slash.i ? "on" : "") + '" data-slash="' + esc(c.name) + '"><b>/' + esc(c.name) + '</b>' + (c.desc ? '<small>' + esc(c.desc) + '</small>' : "") + '</button>').join("");
    const on = el.querySelector(".on"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
  }
  function pickSlash(name) {
    const ta = $("#msg"); if (!ta) return;
    ta.value = "/" + name + " "; closeSlash(); autoGrow(ta);
    const key = state.agent; if (key) { H.drafts[key] = ta.value; store.set("drafts", H.drafts); }
    ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {}
  }
  // Aus einer anderen App geteilt (Teilen-Menü der installierten App): erst den Agent wählen, dann landen Text und Anhänge im Eingabefeld
  let shared = null;
  async function loadShare() {
    const id = new URLSearchParams(location.search).get("share"); if (!id) return;
    try { history.replaceState(null, "", "/" + location.hash); } catch (_) {}
    try { shared = await API.get("/api/share/" + encodeURIComponent(id)); } catch (e) { toast(e.message); return; }
    for (let i = 0; i < 80 && !H.loaded; i++) await new Promise(r => setTimeout(r, 100));
    const n = shared.files.length, txt = !!(shared.text || shared.url);
    const what = txt && n ? PL(n, "Text und {n} Anhang", "Text und {n} Anhänge") : txt ? T("Text") : n ? PL(n, "{n} Anhang", "{n} Anhänge") : T("Inhalt");
    const list = H.S.agents;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Teilen"><div class="grab"></div><h2>An welchen Agent?</h2><div class="hint" data-noi18n>' + esc(T("{was} landet im Eingabefeld, du kannst vor dem Senden noch etwas dazuschreiben.", { was: what })) + '</div>' +
      '<div class="sharelist">' + (list.length ? list.map(a => '<button type="button" class="sharepick" data-share-to="' + esc(a.id) + '"><span class="dot ' + esc(shown(a)) + '"></span><b data-noi18n>' + esc(a.project) + '</b><small data-noi18n>' + esc(a.title || "") + '</small></button>').join("") : '<div class="hint">Gerade läuft kein Agent. Starte erst einen, dann noch einmal teilen.</div>') + '</div>' +
      '<div class="btnrow">' + (window.HerdrBacklog ? '<button type="button" class="btn" data-share-backlog style="flex:1">Im Backlog ablegen</button>' : "") + '<button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
  }
  // Titel, Text und Adresse ohne Doppelungen (Android schickt die Adresse oft auch im Text)
  const sharedParts = sh => [sh.title && !(sh.text || "").includes(sh.title) ? sh.title : "", sh.text, sh.url && !(sh.text || "").includes(sh.url) ? sh.url : ""].filter(Boolean);
  // Statt an einen Agent als neue Idee in den Backlog; Anhänge als Pfade auf dem Server (Aufräumen löscht sie nach der eingestellten Frist)
  function shareToBacklog() {
    const sh = shared; if (!sh) return;
    shared = null;
    const text = [sharedParts(sh).join("\n"), sh.files.map(f => "- " + f.path).join("\n")].filter(Boolean).join("\n\n");
    window.HerdrBacklog.openNew({ tab: true, text });
  }
  function shareTo(id) {
    const sh = shared; if (!sh || !byId(id)) return;
    $("#sheetHost").innerHTML = "";
    const m = imgs[id] || (imgs[id] = {});
    let n = Math.max(0, ...Object.keys(m).map(Number));
    const toks = sh.files.map(f => { m[++n] = f.path; return (f.img ? "[Bild " : "[Datei ") + n + "]"; });
    store.set("imgs", imgs);
    const parts = sharedParts(sh);
    const add = [parts.join("\n"), toks.join(" ")].filter(Boolean).join(" ");
    H.drafts[id] = ((H.drafts[id] || "").replace(/\s*$/, H.drafts[id] ? " " : "") + add + " ");
    store.set("drafts", H.drafts);
    shared = null;
    openAgent(id);
    setTimeout(() => { const ta = $("#msg"); if (ta) { ta.value = H.drafts[id]; autoGrow(ta); ta.focus(); } }, 50);
  }
  // Platzhalter sofort und in Reihenfolge, die Uploads laufen parallel dahinter
  const attachAll = fs => Promise.all(fs.map(attach));
  $("#photoInput").addEventListener("change", e => {
    const fs = [...(e.target.files || [])]; e.target.value = "";
    attachAll(fs);
  });
  // Bild oder Datei aus der Zwischenablage (Strg+V) oder per Ziehen ins Eingabefeld: hochladen und den Pfad einfügen
  const pastedFiles = dt => {
    if (!dt) return [];
    const fromItems = [...(dt.items || [])].filter(i => i.kind === "file").map(i => i.getAsFile()).filter(Boolean);
    return fromItems.length ? fromItems : [...(dt.files || [])];
  };
  document.addEventListener("paste", e => {
    if (e.target.id !== "msg" || !state.agent) return;
    const fs = pastedFiles(e.clipboardData);
    if (!fs.length) return;
    e.preventDefault();
    attachAll(fs);
  });
  document.addEventListener("dragover", e => { if (e.target.id === "msg") e.preventDefault(); });
  document.addEventListener("drop", e => {
    if (e.target.id !== "msg" || !state.agent) return;
    const fs = pastedFiles(e.dataTransfer);
    if (!fs.length) return;
    e.preventDefault();
    attachAll(fs);
  });
  // Platzhalter sofort einsetzen und ins Eingabefeld springen (am Handy öffnet sich die Tastatur nur direkt nach dem Antippen), Upload läuft dahinter
  // Bilder, die der Agent lesen kann, als Bild (Vorschau im Verlauf), alles andere als Datei mit Originalnamen
  const IMG_TYPE = /^image\/(png|jpeg|gif|webp|heic|heif)$/;
  function attach(f) {
    if (!f || !state.agent) return Promise.resolve();
    const img = IMG_TYPE.test(f.type || "");
    const key = state.agent, m = imgs[key] || (imgs[key] = {});
    const n = Math.max(0, ...Object.keys(m).map(Number)) + 1, tok = (img ? "[Bild " : "[Datei ") + n + "]";
    m[n] = "";
    const ta = $("#msg");
    if (ta) {
      ta.value = (ta.value ? ta.value.replace(/\s*$/, " ") : "") + tok + " "; autoGrow(ta);
      H.drafts[key] = ta.value; store.set("drafts", H.drafts);
      ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch {}
    }
    const form = new FormData();
    if (img) form.append("image", f, f.name || "bild." + (f.type.split("/")[1] || "png"));
    else form.append("file", f, f.name || "datei");
    toast(img ? "Lade Bild hoch …" : T("Lade {datei} hoch …", { datei: f.name || T("Datei") }));
    const job = API.upload("/api/agents/" + enc(key) + (img ? "/image" : "/file"), form).then(r => {
      m[n] = r.path; store.set("imgs", imgs);
      toast(img ? "Bild angehängt" : "Datei angehängt");
    }, err => {
      delete m[n]; store.set("imgs", imgs);
      const drop = v => v.replace(tok + " ", "").replace(tok, "");
      const t = $("#msg");
      if (t && state.agent === key) { t.value = drop(t.value); autoGrow(t); H.drafts[key] = t.value; }
      else if (H.drafts[key]) H.drafts[key] = drop(H.drafts[key]);
      store.set("drafts", H.drafts);
      toast(err.message);
    }).finally(() => { uploading[key] = (uploading[key] || []).filter(x => x !== job); });
    (uploading[key] || (uploading[key] = [])).push(job);
    return job;
  }
  // Zurück in die App mit offenem Chat: der gilt jetzt als gesehen
  // Zurück aus dem Hintergrund: offenen Chat nachladen, im Hintergrund kamen evtl. keine Nachrichten an
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && state.agent) { renderAll(); loadFeed(state.agent); } });
  addEventListener("resize", () => {
    if (isDesk()) app.dataset.mview = "main";
    else if (isListTab(state.tab)) app.dataset.mview = state.agent || state.shell ? "main" : "list";
    renderAll();
  });
})();
