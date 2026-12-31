// herdr App, Teil agentmenu.js. Aktionen eines Agents, die eine Quelle für beide Menüs: „…“ im Kopf des Chats und
// Rechtsklick oder langer Druck auf seine Karte (ctxmenu.js). Gleiche Einträge, gleiche Reihenfolge, gleiche Namen;
// nur an der Karte steht davor „Öffnen“. Einträge, die gerade nicht gehen, fehlen in beiden.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { API, autoRead, confirmSheet, copyText, hasAi, hasChat, isClaude, kindName, readKey, RESUMABLE, state, store, T, toast } = H;
  const enc = encodeURIComponent;

  // Antworten dieses Agents automatisch vorlesen, an oder aus
  function toggleAutoRead(a) {
    const k = readKey(a), on = !autoRead[k];
    if (on) autoRead[k] = 1; else delete autoRead[k];
    store.set("autoRead", autoRead);
    const b = state.agent === a.id && document.querySelector("[data-autoread]"); if (b) b.setAttribute("aria-pressed", String(on));
    // iOS gibt die Sprachausgabe erst nach einem Tippen frei: gleich hier etwas sagen
    if (on) H.speak(T("Vorlesen an. Ich lese die Antworten von {projekt} vor, sobald {agent} fertig ist.", { projekt: a.project, agent: kindName(a) }), "hint"); else { H.stopSpeak(); toast("Vorlesen aus"); }
  }
  // Chat aus __TEMP__: einem Projekt zuordnen, anders zuordnen oder die Zuordnung aufheben (nur in der App)
  const tempItems = a => !a || !a.sessionId || !H.inTemp(a) ? [] : a.proj
    ? [{ l: "Anderem Projekt zuordnen …", act: () => H.assignSheet(a) }, { l: "Zuordnung aufheben", act: () => H.assignChat(a, null) }]
    : [{ l: "Projekt zuordnen …", act: () => H.assignSheet(a) }];
  function restartAsk(a) {
    confirmSheet(T("{agent} neu starten?", { agent: kindName(a) }), T(isClaude(a) ? "Beendet {agent} in diesem Fenster, notfalls hart, auch wenn er gerade arbeitet oder hängt. Modell, Effort und Modus bleiben."
      : "Beendet {agent} in diesem Fenster, notfalls hart, auch wenn er gerade arbeitet oder hängt. Modell und Effort bleiben.", { agent: kindName(a) }), [
      ...(a.sessionId ? [{ l: "Neu starten und Sitzung fortsetzen", kind: "primary", act: () => H.restartAgent(a.id, false) }] : []),
      { l: "Neu starten mit neuer Sitzung", kind: a.sessionId ? undefined : "primary", act: () => H.restartAgent(a.id, true) },
      { l: "Abbrechen" }]);
  }
  function endAsk(a) {
    confirmSheet("Agent beenden?", T("{agent} wird beendet. Die Sitzung lässt sich später fortsetzen.", { agent: kindName(a) }), [
      { l: "Beenden, Shell offen lassen", kind: "primary", act: () => H.endAgent(a.id, true) },
      { l: "Beenden und Fenster schließen", kind: "danger", act: () => H.endAgent(a.id, false) },
      { l: "Abbrechen" }]);
  }
  // Die Meldung friert die Ansicht des Chats mit ein: dafür muss er offen sein
  function reportBug(a) {
    const w = H.splitWin && H.splitWin(a.id); if (w) { w.chatReportOpen(a.id); return; }
    if (state.agent === a.id && H.isListTab(state.tab)) { H.chatReportOpen(a.id); return; }
    H.openAgent(a.id); setTimeout(() => H.chatReportOpen(a.id), 700);
  }
  function share(a) {
    H.chatMarkdown(a).then(md => navigator.share({ title: H.chatTitle(a), text: md })).catch(e => { if (e && e.name !== "AbortError") toast("Teilen ging nicht"); });
  }
  // open: mit „Öffnen“ davor (Karte in der Liste)
  function agentItems(a, open) {
    if (!a) return [];
    const dir = H.projDir(a), busy = a.status === "working", free = !busy && a.status !== "blocked";
    const put = (path, body, ok) => H.act(() => API.put(path, body), ok).then(H.refreshState).catch(() => {});
    const groups = [
      [
        open ? { l: "Öffnen", act: () => H.openAgent(a.id) } : null,
        busy ? { l: "Stoppen", act: () => H.stopAgent(a.id) } : null,
        busy && a.bg ? { l: "Alles stoppen (mit Hintergrund-Agents)", act: () => H.stopAgent(a.id, true) } : null,
        busy && hasAi() && H.statusOpen ? { l: "Status abfragen", act: () => H.statusOpen(a.id) } : null,
        hasChat(a) && hasAi() && window.HerdrTalk ? { l: "Live-Gespräch", act: () => window.HerdrTalk.open(a) } : null,
        hasChat(a) && H.SPEAK ? { l: autoRead[readKey(a)] ? "Antworten nicht mehr vorlesen" : "Antworten automatisch vorlesen", act: () => toggleAutoRead(a) } : null,
      ], [
        H.canNewChat(a) ? { l: "Neue Anfrage (Verlauf leeren)", act: () => H.newChat(a) } : null,
        dir ? { l: "Weiterer Agent im Projekt", act: () => H.openSheet(H.projName(dir)) } : null,
        ...tempItems(a),
        H.zmOpen ? { l: "Zweitmeinung", act: () => H.zmOpen(a.id) } : null,
      ], [
        H.canCfg(a) ? { l: isClaude(a) || a.kind === "codex" ? "Modus, Modell, Effort" : "Modell, Effort", act: () => H.openCfg(a.id) } : null,
        // Budget: Zeit für alle Agents, Kosten nur bei Claude (waechter.js)
        H.budgetSheet ? { l: a.budget ? "Budget ändern" : "Budget setzen", act: () => H.budgetSheet(a.id) } : null,
        H.canRename(a) ? { l: "Umbenennen", act: () => H.renameAgent(a) } : null,
        H.canRename(a) ? { l: "Namen mit KI neu setzen", act: () => H.renameAi(a) } : null,
        { l: a.muted ? "Mitteilungen an" : "Mitteilungen aus", act: () => put("/api/agents/" + enc(a.id) + "/mute", { muted: !a.muted }, a.muted ? "Mitteilungen wieder an" : "Keine Mitteilungen mehr von diesem Agent") },
        // Projekt stumm: gar kein Push aus dem ganzen Projekt, auch keine Freigaben
        { l: a.projectMuted ? "Projekt laut" : "Projekt stumm", act: () => put("/api/projects/mute", { project: a.project, muted: !a.projectMuted }, a.projectMuted ? "Projekt wieder laut" : "Keine Mitteilungen mehr aus diesem Projekt") },
      ], [
        { l: "Kopieren …", sub: [
          { l: "Verlauf als Markdown kopieren", act: () => H.chatMarkdown(a).then(md => copyText(md, "Verlauf als Markdown kopiert")) },
          dir ? { l: "Ordner kopieren", act: () => copyText(dir) } : null,
          a.branch ? { l: "Branch kopieren", act: () => copyText(a.branch) } : null,
          a.sessionId ? { l: "Sitzungs-ID kopieren", act: () => copyText(a.sessionId) } : null,
        ].filter(Boolean) },
        navigator.share ? { l: "Verlauf als Markdown teilen", act: () => share(a) } : null,
        a.handoff ? { l: "Am Rechner weitermachen", act: () => H.handoffSheet(a) } : null,
        { l: "Fehler in diesem Chat melden", act: () => reportBug(a) },
      ], [
        RESUMABLE(a) && a.sessionId && free ? { l: "Schlafen legen", act: () => H.sleepAgent(a.id) } : null,
        RESUMABLE(a) ? { l: "Neu starten", act: () => restartAsk(a) } : null,
        { l: "Agent beenden", kind: "danger", act: () => endAsk(a) },
      ],
    ];
    // Je Gruppe eine Trennlinie davor
    return groups.map(g => g.filter(Boolean)).filter(g => g.length).flatMap((g, i) => (i ? [{ ...g[0], sep: true }, ...g.slice(1)] : g));
  }
  H.share({ agentItems, tempItems, toggleAutoRead });
})();
