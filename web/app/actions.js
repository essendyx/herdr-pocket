// herdr App, Teil actions.js. Aktionen: Dialoge beantworten, Senden, Später senden, Agent hier starten, Diktat, Übergabe, Kopieren.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, act, API, autoGrow, byId, closeSheet, confirmSheet, draft, EFF, engModelName, esc, feat, feeds, goBack,
    aliasName, imgs, isClaude, KEYMAP, KIND_CHIP, KIND_NAME, loadFeed, loadModels, MODE, MODELS, normPick, openAgent, openShell,
    optPick, pickOf, PL, projName, renderList, renderMain, setProjects, shellById, showUndo, state, store, syncClear, T,
    toast, uploading } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const closeSlash = (...a) => H.closeSlash(...a);
  const onState = (...a) => H.onState(...a);
  const refreshState = (...a) => H.refreshState(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ renameAi, agentHereAsk, answer, canNewChat, canRename, closeProject, dialogFresh, closeShell, commentOn, copyText, dictate, endAgent,
    get handoffCmd() { return handoffCmd; }, set handoffCmd(v) { handoffCmd = v; }, handoffSheet,
    get laterFired() { return laterFired; }, set laterFired(v) { laterFired = v; }, laterPick, markVoice, newChat, newChatNow, noteDialogs,
    optimizeMsg, get rec() { return rec; }, set rec(v) { rec = v; }, renameAgent, restartAgent, oldAcctHTML, oldAcctAsk, send, sendKey, setCfg, sleepAgent,
    startNew, startWithDraft, openWhenListed, stopAgent, unqueue, moveQueued, moveDraft, followDrafts, autonomAsk, setAutonom, setEvery, canDictate, dictBtn, vuBars, vuMeter: meter, get voice() { return voice; }, set voice(v) { voice = v; },
    get voiceBusy() { return voiceBusy; }, set voiceBusy(v) { voiceBusy = v; }, whenShort });
  // Aktionen
  const enc = encodeURIComponent;
  // Wann welcher Dialog zuerst angezeigt wurde: frisch erschienene Dialoge sind kurz gesperrt
  const dialogSeen = {};
  const SETTLE_MS = 700;
  function noteDialogs() {
    H.S.agents.forEach(a => {
      if (a.dialog && (!dialogSeen[a.id] || dialogSeen[a.id].hash !== a.dialog.hash)) dialogSeen[a.id] = { hash: a.dialog.hash, at: Date.now() };
      if (!a.dialog) delete dialogSeen[a.id];
    });
  }
  // Karte eines Projekts (list.js): nach einer Antwort rückt der nächste wartende Agent an dieselbe Stelle, auch dann kurz sperren
  function dialogFresh(id) { if (dialogSeen[id]) dialogSeen[id].at = Date.now(); }
  async function answer(id, option, hash) {
    const a = byId(id);
    if (!a || !a.dialog) { toast("Kein Dialog offen"); return; }
    const seen = dialogSeen[id];
    if (!hash || hash !== a.dialog.hash || !seen || Date.now() - seen.at < SETTLE_MS) { toast("Neuer Dialog, bitte erst lesen"); return; }
    try {
      await API.post("/api/agents/" + enc(id) + "/answer", { hash, option });
      const al = a.dialog.always;
      const msg = option === "esc" || (a.dialog.kind === "permission" && option === a.dialog.deny) ? "Abgelehnt" : option === "submit" ? "Abgesendet" : a.dialog.multi ? "" : a.dialog.kind === "question" ? "Gesendet" : al && al.n === option ? (al.scope === "persist" ? "Immer erlaubt" : "Für die Sitzung erlaubt") : "Erlaubt";
      if (msg) toast(msg);
    } catch (e) {
      toast(e.status === 409 ? "Frage hat sich geändert, Ansicht aktualisiert" : e.message);
    }
    // Neuen Stand holen: bei Teilfragen kommt sofort die nächste Frage, ohne Statuswechsel
    refreshState(); loadFeed(id);
  }
  // Senden: Ziel (Agent oder Shell) gilt ab dem Tippen auf Senden, auch wenn man danach woanders hinwechselt.
  // Der Text wird nach dem Warten auf Sprachnachricht und Anhänge übernommen und das Feld sofort geleert; was man
  // während der Anfrage weitertippt, bleibt stehen. Geht das Senden schief, kommt der Text zurück. Kein Doppelversand.
  let sending = false;
  const keyNow = () => (state.shell ? "s:" + state.shell : state.agent);
  function markSending(on) { document.querySelectorAll("[data-send]").forEach(b => { b.disabled = on; b.setAttribute("aria-busy", String(on)); }); }
  // Eingabe des Ziels: das offene Feld, wenn es noch zu ihm gehört, sonst der gemerkte Entwurf
  const readDraft = key => { const ta = $("#msg"); return ta && keyNow() === key ? ta.value : H.drafts[key] || ""; };
  function writeDraft(key, v) {
    const ta = $("#msg");
    if (ta && keyNow() === key) { ta.value = v; autoGrow(ta); }
    if (!H.up) H.splitField(key, v);
    if (v) H.drafts[key] = v; else delete H.drafts[key];
    store.set("drafts", H.drafts);
  }
  // Entwurf samt Anhängen an ein anderes Fenster geben. Steht dort schon Text, bleibt er liegen, bis das Feld frei ist
  function moveDraft(from, to) {
    if (from === to || !H.hasDraft(from) || H.hasDraft(to)) return;
    const text = H.drafts[from];
    delete imgs[to]; if (imgs[from]) { imgs[to] = imgs[from]; delete imgs[from]; }
    store.set("imgs", imgs);
    writeDraft(to, text); writeDraft(from, "");
  }
  // Entwürfe hängen am Fenster. Legt sich ein Agent schlafen, schließt es, und nach dem Aufwecken hat er ein neues: der Entwurf
  // folgt darum der Sitzung, schlafend unter "zz:<Sitzung>" (wie die Karte in list.js). draftSids merkt sich je Fenster die
  // Sitzung, auch über ein Schließen der App hinweg. Bei jedem neuen Stand vor dem Zeichnen (start.js).
  function followDrafts() {
    if (H.up) return;   // die Entwürfe führt die App außen
    const was = store.get("draftSids", {}), asleep = new Set((H.S.sleeping || []).map(x => x.sessionId)), sids = {};
    for (const k of Object.keys(H.drafts)) {
      const sid = was[k], a = byId(k);
      // Fenster zu oder inzwischen von einem anderen Agent belegt
      if (sid && asleep.has(sid) && (!a || (a.sessionId && a.sessionId !== sid))) moveDraft(k, "zz:" + sid);
      if (sid && H.hasDraft(k) && !(a && a.sessionId)) sids[k] = sid;
    }
    for (const a of H.S.agents) if (a.sessionId) { sids[a.id] = a.sessionId; if (!asleep.has(a.sessionId)) moveDraft("zz:" + a.sessionId, a.id); }
    if (JSON.stringify(sids) !== JSON.stringify(was)) store.set("draftSids", sids);
  }
  // Zeitpunkt kurz: heute nur die Uhrzeit, sonst mit Wochentag
  function whenShort(ms) {
    const d = new Date(ms), hm = d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
    return d.toDateString() === new Date().toDateString() ? hm : I18N.date(d, { weekday: "short" }) + " " + hm;
  }
  // Später senden: langes Drücken (oder Kontextmenü) am Senden-Knopf. Nach dem Zurücksetzen eines Limits nur bei
  // Claude-Agents (die Abo-Anzeige ist die von Claude), eine feste Uhrzeit bei jedem Agent.
  let laterTimer = null, laterFired = false;
  function openLater() {
    const a = byId(state.agent); if (!a || state.shell || !$("#msg")) return;
    if (!readDraft(a.id).trim()) { toast("Erst eine Nachricht eintippen"); return; }
    // Abo der Agent-Art: Claude und Codex haben je eigene Limits, Antigravity und opencode melden keine
    const U = isClaude(a) ? H.S.usage : a.kind === "codex" ? H.S.usageCodex : null, now = Date.now(), btn = [];
    if (U && U.five && U.five.resetsAt > now) btn.push('<button type="button" class="btn" data-later="five">' + esc(T("Wenn das 5-Stunden-Limit zurückgesetzt ist (um {zeit})", { zeit: whenShort(U.five.resetsAt) })) + '</button>');
    if (U && U.week && U.week.resetsAt > now) btn.push('<button type="button" class="btn" data-later="week">' + esc(T("Wenn das Wochenlimit zurückgesetzt ist ({zeit})", { zeit: whenShort(U.week.resetsAt) })) + '</button>');
    const d = new Date(now + 3600_000), z = n => String(n).padStart(2, "0");
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Später senden"><div class="grab"></div><h2>Später senden</h2>' +
      '<div class="hint">Die Nachricht wartet in der Warteschlange und geht raus, sobald der Zeitpunkt da und der Agent frei ist.</div>' +
      (btn.length ? '<div class="stack">' + btn.join("") + '</div>' : "") +
      '<div class="field"><label for="laterTime">Um Uhrzeit …</label><div class="laterrow">' + H.timeField("laterTime", z(d.getHours()) + ":" + z(d.getMinutes()), T("Uhrzeit")) + '<button type="button" class="btn primary" data-later="at">Um diese Uhrzeit senden</button></div></div>' +
      '<div class="stack"><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
  }
  function laterPick(kind) {
    if (kind === "at") {
      const m = /^(\d{1,2}):(\d{2})$/.exec(($("#laterTime") || {}).value || "");
      if (!m) { toast("Bitte eine Uhrzeit wählen"); return; }
      const d = new Date(); d.setHours(Number(m[1]), Number(m[2]), 0, 0);
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
      closeSheet(); send({ at: d.getTime() });
    } else { closeSheet(); send({ afterReset: kind }); }
  }
  document.addEventListener("pointerdown", e => {
    const b = e.target.closest && e.target.closest("[data-send]");
    if (!b || state.shell || !state.agent) return;
    clearTimeout(laterTimer); laterFired = false;
    laterTimer = setTimeout(() => { laterFired = true; openLater(); }, 550);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach(t => document.addEventListener(t, () => { clearTimeout(laterTimer); laterTimer = null; }, true));
  document.addEventListener("contextmenu", e => {
    const b = e.target.closest && e.target.closest("[data-send]");
    if (!b || state.shell || !state.agent) return;
    e.preventDefault(); clearTimeout(laterTimer); laterFired = false; openLater();
  });
  async function send(later) {
    if (sending || !$("#msg")) return;
    const key = keyNow(), shell = state.shell, agent = shell ? null : state.agent;
    if (!key) return;
    sending = true; markSending(true);
    let raw = null;
    try {
      // Senden während einer Sprachnachricht: Aufnahme beenden, auf den Text warten und dann alles zusammen schicken
      const job = voice && voice.key === key ? (voice.stop(), voice.done) : voiceBusy && voiceJob ? voiceJob : null;
      if (job) { toast("Sprachnachricht wird umgewandelt …"); if (!(await job)) return; }
      if (uploading[key] && uploading[key].length) { toast("Anhang lädt noch …"); await Promise.all(uploading[key]); }
      const text = readDraft(key);
      const full = H.pathsMarked(key, text.trim()), v = full.text;
      if (!v) { const ta = $("#msg"); if (ta && keyNow() === key) ta.focus(); return; }
      const a = agent && byId(agent);
      // Mit Zeitpunkt ist es keine Antwort auf die offene Frage, sondern eine Nachricht für die Warteschlange
      const reply = !later && a && a.status === "blocked" && (a.dialog || {}).freeText;
      if (reply) {
        const seen = dialogSeen[agent];
        if (!seen || Date.now() - seen.at < SETTLE_MS) { toast("Neue Frage, bitte erst lesen"); return; }
      }
      raw = text; writeDraft(key, ""); closeSlash();
      const auth = agent && (feeds[agent] || {}).auth;
      if (shell) { await API.post("/api/panes/" + enc(shell) + "/line", { text: v }); }
      else if (auth && auth.paste && !later) {
        // MCP-Anmeldung wartet auf die Adresse aus dem Browser: direkt dorthin, nicht in die Warteschlange
        await API.post("/api/agents/" + enc(agent) + "/auth", { text: v });
        toast("Adresse an die Anmeldung geschickt"); setTimeout(() => loadFeed(agent), 1500);
      }
      else if (reply) {
        await API.post("/api/agents/" + enc(agent) + "/answer", { hash: a.dialog.hash, ...H.markedBody(full) });
        toast("Antwort gesendet"); setTimeout(refreshState, 600);
      } else {
        const r = await API.post("/api/agents/" + enc(agent) + "/prompt", Object.assign(H.markedBody(full), later || {}));
        toast(r.queued && r.at ? T("Wird um {zeit} gesendet", { zeit: whenShort(r.at) }) : r.queued ? "In der Warteschlange" : "Gesendet");
        if (later) setTimeout(refreshState, 400);
        // Slash-Befehle öffnen oft ein Menü im Terminal: gleich nachsehen
        if (v.startsWith("/")) { setTimeout(() => loadFeed(agent), 700); setTimeout(() => loadFeed(agent), 2000); }
      }
      // Gesendete Anhänge vergessen, inzwischen neu angehängte bleiben
      const m = imgs[key];
      if (m) { raw.replace(/\[(?:Bild|Datei) (\d+)\]/g, (_, n) => { delete m[n]; return ""; }); if (!Object.keys(m).length) delete imgs[key]; store.set("imgs", imgs); }
      raw = null;
      // Nach dem eigenen Senden wieder ans Ende, auch wenn man vorher hochgescrollt hatte
      if (keyNow() === key) { if (shell) H.scrollTerm(true); else H.feedBottom(); }
      if (H.optUndo && H.optUndo.key === key) { H.optUndo = null; renderMain(); }
    } catch (e) { toast(e.message); }
    finally {
      // Nicht gesendet: Text zurück, davor, was inzwischen dazugekommen ist, dahinter
      if (raw !== null) { const now = readDraft(key); writeDraft(key, now.trim() ? raw.replace(/\s*$/, "") + "\n\n" + now : raw); }
      sending = false; markSending(false);
    }
  }
  async function optimizeMsg() {
    const ta = $("#msg"), key = state.agent, a = byId(key);
    if (!ta || !a || state.shell || H.optBusy) return;
    const before = ta.value;
    if (!before.trim()) { toast("Erst eine Nachricht eintippen"); return; }
    H.optBusy = key; renderMain();
    try {
      const op = optPick();
      const r = await API.post("/api/optimize", { prompt: before, engine: op.engine, model: op.model, cwd: a.cwd, agent: key });
      const el = $("#msg");
      if (state.agent === key && el && el.value === before) { el.value = r.prompt; autoGrow(el); el.scrollTop = 0; }
      else if (state.agent === key && el) { toast("Text wurde inzwischen geändert, Vorschlag verworfen"); return; }
      H.drafts[key] = r.prompt; store.set("drafts", H.drafts);
      H.optUndo = { key, text: before };
    } catch (e) { toast(e.message); }
    finally { H.optBusy = null; renderMain(); }
  }
  // Neue Anfrage: Verlauf leeren und im selben Fenster neu anfangen. Der Server schickt den Befehl der jeweiligen
  // Agent-Art (/clear oder /new). Abgesichert ist es, weil der Verlauf danach aus dem Chat verschwindet: im Menü mit
  // Rückfrage, der Knopf in der Zeile wie die Tasten im Chat mit zweitem Tippen (events.js).
  function canNewChat(a) { return !!a && !a.sleeping && a.status !== "working" && a.status !== "blocked"; }
  function newChatNow(a) {
    if (!canNewChat(a)) return;
    act(() => API.post("/api/agents/" + enc(a.id) + "/newchat")).then(() => {
      H.openAgent(a.id); refreshState();
      setTimeout(() => { loadFeed(a.id); const m = $("#msg"); if (m && state.agent === a.id) m.focus(); }, 700);
    }).catch(() => {});
  }
  function newChat(a) {
    if (!canNewChat(a)) return;
    confirmSheet("Neue Anfrage?", T("Der Verlauf von „{name}“ wird geleert, {agent} fängt im selben Ordner neu an. Die bisherige Unterhaltung bleibt gespeichert und lässt sich später fortsetzen.", { name: a.title || a.project, agent: H.kindName(a) }), [
      { l: "Verlauf leeren", kind: "danger", act: () => newChatNow(a) },
      { l: "Abbrechen" }]);
  }
  async function sendKey(label) {
    const id = state.shell || state.agent; if (!id) return;
    try {
      if (label.startsWith("/")) { await API.post("/api/agents/" + enc(id) + "/prompt", { text: label, now: true }); setTimeout(() => loadFeed(id), 700); setTimeout(() => loadFeed(id), 2000); }
      else await API.post("/api/panes/" + enc(id) + "/keys", { keys: [KEYMAP[label] || label] });
      toast("Gesendet: " + label);
    } catch (e) { toast(e.message); }
  }
  // Stopp: unterbricht den laufenden Schritt. Der Server (POST /interrupt, actions.interrupt) prüft den Status frisch und
  // drückt nur Esc, solange der Agent arbeitet (opencode zweimal), und leert bei Claude die zurückgelegte Nachricht im
  // Eingabefeld. Dieselbe Logik nutzt send_message mit force/cancel per MCP.
  // all: vorher die Hintergrund-Agents beenden (POST /stop-background, Claude: Strg+X Strg+K zweimal)
  async function stopAgent(id, all) {
    const a = byId(id); if (!a) return;
    try {
      const bg = all ? ((await API.post("/api/agents/" + enc(id) + "/stop-background")) || {}).stopped || 0 : 0;
      const r = await API.post("/api/agents/" + enc(id) + "/interrupt");
      if (r && r.result === "idle" && !bg) { toast("Der Agent arbeitet nicht mehr"); refreshState(); return; }
      toast(bg ? PL(bg, "Gestoppt, dazu {n} Hintergrund-Agent", "Gestoppt, dazu {n} Hintergrund-Agents")
        : r && r.bg ? PL(r.bg, "Unterbrochen, {n} Hintergrund-Agent läuft weiter", "Unterbrochen, {n} Hintergrund-Agents laufen weiter")
        : r && r.cleared ? "Unterbrochen, Nachricht aus dem Eingabefeld entfernt" : "Unterbrochen");
      setTimeout(() => loadFeed(id), 600); setTimeout(refreshState, 1200);
    } catch (e) { toast(e.message); }
  }
  // Beendet Claude und schließt das Fenster, die Sitzung steht danach unter "Schlafend"
  async function sleepAgent(id) {
    const a = byId(id); if (!a) return;
    if (a.status === "working" || a.status === "blocked") { toast("Der Agent arbeitet gerade oder wartet auf dich"); return; }
    toast("Lege schlafen …");
    try { await API.post("/api/agents/" + enc(id) + "/sleep"); if (state.agent === id) goBack(); toast(a.project + " schläft, aufwecken unter „Schlafend“"); }
    catch (e) { toast(e.message); }
  }
  async function restartAgent(id, fresh) {
    const a = byId(id); if (!a) return;
    toast("Starte neu …");
    H.halte(id);
    try { await API.post("/api/agents/" + enc(id) + "/restart", { fresh }); toast(a.project + (fresh ? " startet mit neuer Sitzung" : " neu gestartet")); refreshState(); }
    catch (e) { toast(e.message || "Neu starten ging nicht"); }
  }
  async function endAgent(id, keepShell) {
    const a = byId(id); if (!a) return;
    toast("Beende …");
    try {
      const r = await API.post("/api/agents/" + enc(id) + "/end", { keepShell });
      if (state.agent === id) goBack();
      showUndo(T("{name} beendet", { name: a.project }), async () => {
        try { const u = await API.post("/api/undo/" + r.undo); toast("Sitzung fortgesetzt"); setTimeout(() => openAgent(u.pane), 1500); }
        catch (e) { toast(e.message); }
      });
    } catch (e) { toast(e.message); }
  }
  // Nach einem Kontowechsel laufen ältere Sitzungen mit dem vorherigen Konto weiter (Server: accountswitch.ts).
  // kind: nur Claude bzw. nur Codex (Einstellungen), leer: alle (Liste)
  const ACCT_NAME = { claude: "Claude", codex: "Codex" };
  const oldAccts = kind => (H.S.staleAccounts || []).filter(a => !kind || a.kind === kind);
  function oldAcctHTML(kind) {
    const l = oldAccts(kind);
    if (!l.length) return "";
    const kinds = [...new Set(l.map(a => a.kind))], name = kinds.length === 1 ? ACCT_NAME[kinds[0]] || kinds[0] : "Agent";
    const busy = l.every(a => a.pending);
    const msg = l.length === 1 ? T("1 {name}-Sitzung läuft noch mit dem vorherigen Konto.", { name }) : T("{n} {name}-Sitzungen laufen noch mit dem vorherigen Konto.", { n: l.length, name });
    return '<div class="oldacct" role="status"><span data-noi18n>' + esc(msg) + '</span>' +
      (busy ? '<small>Wird neu gestartet …</small>' : '<button type="button" class="btn" data-old-acct="' + esc(kind || "") + '">Neu starten</button>') + '</div>';
  }
  function oldAcctAsk(kind) {
    const l = oldAccts(kind).filter(a => !a.pending);
    if (!l.length) return;
    const names = l.map(a => "• " + a.project + (a.title && a.title !== a.project ? ": " + a.title : "") + (a.status === "idle" || a.status === "done" ? "" : " (" + T("sobald fertig") + ")")).join("\n");
    const claude = l.some(a => a.kind === "claude");
    const text = T("Diese Sitzungen nutzen noch das vorherige Konto, auch für die Abo-Anzeige. Ein Neustart setzt sie mit dem neuen Konto fort, Text im Eingabefeld bleibt erhalten. Arbeitende Sitzungen starten neu, sobald sie fertig sind.") +
      (claude ? " " + T("Claude legt dafür eine Kopie des Verlaufs im neuen Konto an, das Original bleibt beim vorherigen.") : "") + "\n\n" + names;
    confirmSheet(T("Sitzungen mit neuem Konto neu starten?"), text, [
      { l: "Neu starten", kind: "primary", act: async () => {
        try {
          const r = await API.post("/api/accounts/restart-stale", { kind: kind || undefined });
          toast(r.later ? T("{now} jetzt, {later} sobald fertig", { now: r.now, later: r.later }) : T("{n} werden neu gestartet", { n: r.now }));
          refreshState();
        } catch (e) { toast(e.message); }
      } },
      { l: "Abbrechen" }]);
  }
  // Projekt beenden: alle Fenster in diesem Ordner, leere Spaces räumt der Server mit weg
  async function closeProject(dir) {
    try { const r = await API.post("/api/projects/close", { dir }); toast(r.closed ? "Projekt beendet" : "Nichts mehr offen"); renderList(); } catch (e) { toast(e.message); }
  }
  async function closeShell(id) {
    const x = shellById(id);
    try {
      await API.del("/api/panes/" + enc(id));
      if (state.shell === id) goBack();
      toast("Shell geschlossen");
    } catch (e) { toast(e.message); }
  }
  // Agent in der Shell starten: bei einem eingerichteten Agent direkt, sonst erst fragen welcher.
  // Modell und Effort wie zuletzt im Dialog "Neuer Agent" gewählt.
  const hereKinds = () => feat().kinds.filter(k => KIND_NAME[k]);
  const hereLabel = long => { const k = hereKinds(); const n = k.length === 1 ? KIND_NAME[k[0]] : "Agent"; return T(long ? "{agent} hier starten" : "{agent} starten", { agent: n }); };
  function agentHereAsk(id) {
    const k = hereKinds();
    if (k.length === 1) { agentHere(id, k[0]); return; }
    confirmSheet("Welcher Agent?", "Startet ihn in dieser Shell, mit Modell und Effort wie zuletzt beim neuen Agent.", [
      ...k.map((x, i) => ({ l: KIND_CHIP[x] || KIND_NAME[x], kind: i === 0 ? "primary" : undefined, act: () => agentHere(id, x) })), { l: "Abbrechen" }]);
  }
  // Start ohne Dialog: Modell, Effort und Modus wie zuletzt im Dialog "Neuer Agent"
  async function lastPick(kind) {
    await loadModels(); H.freshEffort();
    if (kind === "claude") return { agent: kind, mode: draft.mode, model: draft.model, effort: draft.effort };
    const p = pickOf(kind, draft.eng[kind]);
    return { agent: kind, model: p.model, effort: p.effort, mode: kind === "opencode" ? (draft.eng[kind] || {}).mode : undefined };
  }
  // Neuer Chat im Projekt, der Text steht nur im Eingabefeld (Offene Punkte), beim Schnellstart gibt es keinen. Der Entwurf liegt schon bereit, bevor der Agent
  // in der Liste auftaucht: geht man inzwischen woanders hin, ist er trotzdem da und die Liste zeigt ihn an.
  async function startWithDraft(project, text) {
    await loadModels();
    const kind = H.firstKind();
    toast(T("Starte {agent} …", { agent: KIND_NAME[kind] || "Agent" }));
    const r = await API.post("/api/agents", { ...(await lastPick(kind)), project, prompt: "" });
    if (text) writeDraft(r.pane, text);
    await openWhenListed(r.pane);
  }
  async function agentHere(id, kind) {
    toast(T("Starte {agent} …", { agent: KIND_NAME[kind] || "Agent" }));
    const body = await lastPick(kind);
    try {
      await API.post("/api/shells/" + enc(id) + "/agent", body);
      state.shell = null;
      setTimeout(() => { if (byId(id)) openAgent(id); else goBack(); }, 2000);
    } catch (e) { toast(e.message); }
  }
  // Modell und Effort, die nach allen wartenden Wechseln gelten
  const cfgNext = a => Object.assign({ model: a.model, effort: a.effort }, ...(a.queue || []).filter(q => q.cfg).map(q => q.cfg));
  H.cfgNext = cfgNext;
  async function setCfg(id, k, v) {
    const a = byId(id); if (!a) return;
    // Arbeitet der Agent, geht der Wechsel in die Warteschlange; umgestellt wird nach dem Zug (server/queuedeliver.ts)
    const busy = k !== "mode" && (a.status === "working" || a.status === "blocked");
    if (!busy) toast(k === "mode" ? "Modus wird gesetzt …" : "Sitzung startet mit neuen Einstellungen …");
    if (k !== "mode" && !busy) H.halte(id);
    const QUEUED = "Eingereiht, gilt nach diesem Zug";
    if (!isClaude(a) && k === "mode") {
      try {
        await API.post("/api/agents/" + enc(id) + "/config", { mode: v });
        toast(T("Modus: {name}", { name: H.engModeName(a.kind, v) }));
      } catch (e) { toast(e.message); }
      return;
    }
    if (!isClaude(a)) {
      // Beides mitschicken: Fortsetzen ohne Modell nähme sonst die Vorgabe des Agents statt des bisherigen Modells
      const p = normPick(a.kind, { model: k === "model" ? v : cfgNext(a).model, effort: k === "effort" ? v : cfgNext(a).effort });
      try {
        const r = await API.post("/api/agents/" + enc(id) + "/config", { model: p.model, effort: p.effort });
        toast(r && r.queued ? QUEUED : k === "model" ? "Modell: " + engModelName(a.kind, v) : "Effort: " + (EFF[v] || v));
      } catch (e) { toast(e.message); }
      return;
    }
    try {
      const r = await API.post("/api/agents/" + enc(id) + "/config", { [k]: v });
      toast(r && r.queued ? QUEUED : k === "mode" ? "Modus: " + MODE[v].l : k === "model" ? "Modell: " + aliasName(v) : "Effort: " + EFF[v]);
    } catch (e) { toast(e.message); }
  }
  // Unterhaltung umbenennen ("/rename"), Claude, Codex, Antigravity und opencode (dort erst mit Sitzung).
  // Vorbelegt mit dem Titel ohne Codex-Zusatz " | Ordner" bzw. opencodes Vorsatz "OC | ".
  // Name mit KI: der Server lässt das Modell des Agents aus dem Verlauf einen kurzen Namen bilden und setzt ihn.
  // Dauert ein paar Sekunden, darum sofort eine Rückmeldung und kein zweiter Aufruf, solange einer läuft.
  const naming = new Set();
  async function renameAi(a) {
    const cur = byId(a.id) || a;
    if (cur.status === "working" || cur.status === "blocked") { toast("Geht nur, wenn der Agent nicht arbeitet"); return; }
    if (naming.has(a.id)) { toast("Die KI sucht schon einen Namen …"); return; }
    naming.add(a.id);
    toast("Die KI sucht einen Namen …");
    try { const r = await API.post("/api/agents/" + enc(a.id) + "/rename-ai", {}); toast(T("Umbenannt: {name}", { name: r.name || "" })); setTimeout(refreshState, 1200); }
    catch (e) { toast(e.message || "Umbenennen ging nicht"); }
    finally { naming.delete(a.id); }
  }
  function canRename(a) { return a.kind === "claude" || a.kind === "codex" || a.kind === "agy" || (a.kind === "opencode" && !!a.sessionId); }
  function renameAgent(a) {
    confirmSheet("Umbenennen", "Der Name steht danach in der Liste und im Fenstertitel. Geht nur, wenn der Agent nicht arbeitet.", [
      { l: "Umbenennen", kind: "primary", act: async v => {
        const name = String(v || "").trim(); if (!name) { toast("Name fehlt"); return; }
        try { await API.post("/api/agents/" + enc(a.id) + "/rename", { name }); toast(T("Umbenannt: {name}", { name })); } catch (e) { toast(e.message); }
      } },
      // Ohne Tippen: die KI liest den Verlauf und vergibt den Namen
      { l: "Namen mit KI neu setzen", act: () => renameAi(a) },
      { l: "Abbrechen" }], { input: { label: "Neuer Name" } });
    const i = $("#sheetIn"); if (i) { i.maxLength = 80; i.value = a.kind === "opencode" ? String(a.title || "").replace(/^OC \| /, "") : String(a.title || "").split(" | ")[0]; i.select(); }
  }
  async function startNew() {
    const kind = document.querySelector('#kindChips [aria-pressed="true"]').dataset.kind;
    const np = $("#np").value === "__new__" ? $("#newProjectName").value.trim() : "";
    if ($("#np").value === "__new__" && !np) { toast("Name für das neue Projekt fehlt"); return; }
    if (np && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(np)) { toast("Projektname: nur Buchstaben, Ziffern, Punkt, - und _"); return; }
    if (np && (H.knownProject ? H.knownProject(np) : H.projects.includes(np))) { toast("Projekt „" + np + "“ gibt es schon"); return; }
    const withId = !np && !$("#wtWith").hidden ? $("#wtAgent").value : "", mate = withId ? byId(withId) : null;
    if (withId && !mate) { toast("Der gewählte Agent läuft nicht mehr"); return; }
    const wtOn = !np && !mate && $("#np").value !== "__new__" && !$("#wtBox").hidden && !!document.querySelector('[data-wt][aria-checked="true"]');
    const wt = wtOn ? $("#wtBranch").value.trim() : "";
    // Autonom: braucht Auftrag und eigenen Branch (ohne Worktree vergibt der Server auto/<name>), Claude im Modus Auto
    const autoOn = kind !== "shell" && !np && !!$("#autoBox") && !$("#autoBox").hidden && !!document.querySelector('[data-autonom-new][aria-checked="true"]');
    if (autoOn && !$("#nt").value.trim()) { toast("Autonom braucht eine erste Nachricht"); return; }
    if (autoOn && mate) { toast("Autonom braucht einen eigenen Branch, nicht den Ordner eines anderen Agents"); return; }
    // Leitung: braucht den Auftrag, sonst nichts (kein Git, kein Branch, kein Modus); schließt Autonom aus
    const leadOn = !autoOn && kind !== "shell" && !np && !!$("#leadBox") && !$("#leadBox").hidden && !!document.querySelector('[data-lead-new][aria-checked="true"]');
    if (leadOn && !$("#nt").value.trim()) { toast("Leitung braucht eine erste Nachricht"); return; }
    if (wtOn && !wt) { toast("Name für den Branch fehlt"); return; }
    if (wt && (wt.length > 100 || wt.startsWith("-") || !/^[A-Za-z0-9._\/-]+$/.test(wt))) { toast("Branch-Name ungültig"); return; }
    // Zusammen mit einem Agent: in dessen Ordner (Hauptordner oder sein Worktree), der Server kennt ihn als Ordner unter root
    const body = { agent: kind === "shell" ? undefined : kind, project: np || (mate ? projName(mate.home || mate.cwd) : $("#np").value), newProject: np || undefined, mode: draft.mode, model: draft.model, effort: draft.effort, prompt: kind === "shell" ? "" : $("#nt").value, shell: kind === "shell", name: kind === "claude" || kind === "codex" ? $("#nn").value.trim() || undefined : undefined };
    // Modell und Effort gehören zum gewählten Agent: bei Claude die Claude-Wahl samt Modus, sonst die der Engine
    if (wt) body.worktree = wt;
    if (kind !== "claude" && kind !== "shell") { const mo = (draft.eng[kind] || {}).mode, p = pickOf(kind, draft.eng[kind]); draft.eng[kind] = Object.assign(p, mo ? { mode: mo } : {}); Object.assign(body, { mode: kind === "opencode" ? mo : undefined, model: p.model, effort: p.effort }); }
    if (autoOn) { body.autonomous = true; if (kind === "claude") body.mode = "auto"; }
    if (leadOn) body.lead = true;
    const cap = kind === "claude" && $("#ncap") ? $("#ncap").value.trim() : "";
    if (cap && !/^\d{1,5}([.,]\d{1,2})?$/.test(cap)) { toast("Kostendeckel: Betrag in $, z. B. 5 oder 2,50"); return; }
    if (cap) body.costLimit = cap;
    store.set("newDraft", draft);
    // Aus dem Backlog geöffnet (backlog.js): Eintrag nach dem Start mit dem Agent verknüpfen
    const fromBacklog = kind === "shell" ? "" : ($("#sheetHost .sheet") || { dataset: {} }).dataset.backlog || "";
    // Aus der Warteschlange eines anderen Chats (moveQueued): der Server nimmt sie dort erst heraus, wenn der neue Agent sie hat
    const src = ($("#sheetHost .sheet") || { dataset: {} }).dataset, fromQueue = src.qid ? "/api/agents/" + enc(src.qagent) + "/queue/" + enc(src.qid) + "/newchat" : "";
    if (fromQueue && !body.prompt.trim()) { toast("Nachricht fehlt"); return; }
    // Das Fenster bleibt bis zum Erfolg offen: scheitert der Start, ist der Auftragstext noch da
    const sh = $("#sheetHost .sheet"), go = $("#sheetHost [data-start]");
    if (go) { if (go.disabled) return; go.disabled = true; go.textContent = T("Starte …"); }
    try {
      const r = await API.post(fromQueue || "/api/agents", body);
      if (sh && sh === $("#sheetHost .sheet")) closeSheet();
      if (np) H.projects = [];
      // Neuer Worktree-Ordner: Projektliste gleich neu laden, damit er beim nächsten Mal zur Wahl steht
      if (r.worktree) API.get("/api/projects").then(setProjects).catch(() => { H.projects = []; });
      toast(r.worktree ? T(kind === "shell" ? "Shell geöffnet in {ordner}" : "Agent gestartet in {ordner}", { ordner: r.worktree }) : kind === "shell" ? "Shell geöffnet" : fromQueue ? "Nachricht an neuen Chat übergeben" : "Agent gestartet");
      if (kind === "shell") setTimeout(() => openShell(r.pane), 1500);
      else openWhenListed(r.pane);
      if (fromBacklog && r.pane && window.HerdrBacklog) window.HerdrBacklog.started(fromBacklog, r.pane);
    } catch (e) { toast(e.message); if (go) { go.disabled = false; go.textContent = T("Starten"); } }
  }
  // Autonomer Modus eines laufenden Agents (Knopf im Kopf): nach Rückfrage an oder aus, der Server schickt dem Agent die Anweisung
  // Zusatz bei jeder Nachricht nur in diesem Chat an oder aus. Sofort umschalten, bei einem Fehler zurück
  async function setEvery(a) {
    const on = !a.every, paint = v => {
      const x = byId(a.id); if (x) x.every = v;
      const b = state.agent === a.id && document.querySelector(".keys [data-every]"); if (b) b.setAttribute("aria-pressed", String(v));
    };
    paint(on);
    try { await API.put("/api/agents/" + enc(a.id) + "/every", { on }); toast(on ? "Zusatz geht wieder mit" : "Zusatz aus, nur in diesem Chat"); refreshState(); }
    catch (e) { paint(!on); toast(e.message); }
  }
  function autonomAsk(a) {
    const on = !a.autonomous;
    confirmSheet(on ? "Autonom einschalten?" : "Autonom ausschalten?", on
      ? "Der Agent bekommt die Anweisung, ohne Rückfragen bis zum gemergten PR zu arbeiten (Auto-Merge, CI-Fehler und Konflikte selbst beheben, prüfen, ob es live ist) und sich dann selbst zu beenden. Arbeitet er gerade, folgt die Nachricht danach." + (isClaude(a) && a.mode !== "auto" ? " Tipp: Modus auf Auto stellen, sonst wartet er auf Freigaben." : "")
      : "Der Agent bekommt die Anweisung, wieder normal zu arbeiten, nachzufragen und sich nicht selbst zu beenden. Die App beendet ihn nach dem Merge nicht mehr.",
      [{ l: on ? "Einschalten" : "Ausschalten", kind: "primary", act: () => setAutonom(a.id, on) }, { l: "Abbrechen" }]);
  }
  async function setAutonom(id, on) {
    try {
      const r = await API.post("/api/agents/" + enc(id) + "/autonomous", { on });
      toast(on ? (r.delivered === "queued" ? "Autonom an, Anweisung folgt nach dem laufenden Schritt" : "Autonom an") : (r.delivered === "queued" ? "Autonom aus, Anweisung folgt nach dem laufenden Schritt" : "Autonom aus"));
      setTimeout(refreshState, 300);
    } catch (e) { toast(e.message); }
  }
  // Neuer Agent: erst öffnen, wenn er im Stand auftaucht. Das dauert je nach Agent einige Sekunden, ein fester
  // Zeitpunkt verpasste ihn oft. Bis zu 20 s nachfragen; hat man inzwischen selbst etwas anderes geöffnet, nicht dazwischenfunken.
  async function openWhenListed(id) {
    const was = state.agent, until = Date.now() + 20000;
    while (Date.now() < until) {
      await new Promise(res => setTimeout(res, 700));
      if (state.agent !== was) return;
      if (!byId(id)) { try { onState(await API.get("/api/state")); } catch (_) {} }
      if (byId(id)) { if (state.agent === was) openAgent(id); return; }
    }
  }

  // Sprachnachricht: im Browser aufnehmen, der Server lässt sie von Groq Whisper abschreiben (wie Riffado).
  // Tippen startet, nochmal tippen stoppt und wandelt um; der Text kommt ans Ende des Eingabefelds.
  // voiceJob: laufende Umwandlung, liefert true, wenn der Text im Feld steht (oder nichts gesagt wurde), false bei Fehler
  let voice = null, voiceBusy = false, voiceFailed = null, voiceJob = null;
  const fmtSecs = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  function markVoice() {
    const b = document.querySelector("[data-mic]"); if (b) { b.classList.toggle("rec", !!voice); b.classList.toggle("busy", voiceBusy); }
    const ta = $("#msg"); if (!ta) return;
    if (!ta.dataset.ph) ta.dataset.ph = ta.placeholder;
    drawVu();
    ta.placeholder = voice ? "Aufnahme " + fmtSecs(Math.floor((Date.now() - voice.start) / 1000)) + (voice.silent ? ", kein Ton vom Mikrofon" : ", nochmal tippen zum Beenden") : voiceBusy ? "Wird in Text umgewandelt …" : voiceFailed && voiceFailed.key === state.agent ? "Umwandeln ging nicht, Mikrofon tippen sendet die Aufnahme nochmal" : ta.dataset.ph;
  }
  // Pegel während der Aufnahme: laufende Balken im Eingabefeld. Kommt nach 3 s kein Ton an (Mikrofon stumm, falsches
  // Gerät), warnt die App einmal und färbt Balken und Hinweis rot, bis doch etwas zu hören ist.
  const VU_N = 18;
  // Balken in host einsetzen bzw. nachführen (Eingabefeld im Chat, Diktieren im Backlog)
  function vuBars(host, levels) {
    let vu = host.querySelector(".vu");
    if (!levels) { if (vu) vu.remove(); return; }
    if (!vu) { vu = document.createElement("div"); vu.className = "vu"; vu.setAttribute("aria-hidden", "true"); vu.innerHTML = "<i></i>".repeat(VU_N); host.appendChild(vu); }
    [...vu.children].forEach((b, i) => { b.style.height = Math.round(3 + 19 * (levels[i] || 0)) + "px"; });
  }
  function drawVu() {
    const w = $("#msg") && $("#msg").parentNode; if (!w) return;
    w.classList.toggle("vurec", !!(voice && voice.levels));
    w.classList.toggle("vumute", !!(voice && voice.silent));
    vuBars(w, voice && voice.levels);
  }
  // Misst den Pegel von stream in v.levels, setzt v.silent und ruft draw bei jedem Messwert und bei Wechsel der Stille
  function meter(stream, v, draw) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    let ctx, an;
    try { ctx = new AC(); an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an); }
    catch (_) { try { ctx && ctx.close(); } catch (_) {} return; }
    if (ctx.state === "suspended" && ctx.resume) ctx.resume().catch(() => {});
    const buf = new Float32Array(an.fftSize);
    v.levels = new Array(VU_N).fill(0);
    v.vuStop = () => { clearInterval(v.vuT); v.levels = null; v.silent = false; try { ctx.close(); } catch (_) {} };
    v.vuT = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      const rms = Math.sqrt(s / buf.length), db = 20 * Math.log10(rms || 1e-9);
      v.levels.shift(); v.levels.push(Math.max(0, Math.min(1, (db + 55) / 45)));
      if (rms > 0.01) { v.heard = Date.now(); v.silent = false; }
      // Nur bei laufendem Audio warnen: ein noch angehaltener Kontext liefert Stille, obwohl das Mikrofon geht
      else if (!v.silent && ctx.state === "running" && Date.now() - (v.heard || v.start) > 3000) {
        v.silent = true;
        if (!v.warned) { v.warned = true; toast("Kein Ton vom Mikrofon. Ist es stummgeschaltet?"); }
      }
      draw();
    }, 80);
  }
  // Mikrofon aufnehmen, für die Sprachnachricht im Chat und das Diktieren in Felder. Liefert die laufende Aufnahme
  // ({ start, stop, levels, silent }) oder null, wenn es nicht ging (dann steht der Grund schon als Meldung da).
  // draw: bei jedem Messwert des Pegels, end: einmal am Schluss mit der Aufnahme oder null (zu kurz)
  async function micRecord(draw, end) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { toast("Aufnehmen geht in diesem Browser nicht"); return null; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { toast(e && e.name === "NotAllowedError" ? "Mikrofon nicht erlaubt (Einstellungen > Safari > Mikrofon)" : "Kein Mikrofon (" + ((e && e.message) || e) + ")"); return null; }
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
    const chunks = [], off = () => stream.getTracks().forEach(t => t.stop());
    let mr;
    const v = { start: Date.now(), stop: () => { try { mr.stop(); } catch (_) {} } };
    try {
      mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      mr.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      mr.onstop = () => {
        if (v.vuStop) v.vuStop(); off();
        const blob = new Blob(chunks, { type: mr.mimeType || type || "audio/webm" }), short = Date.now() - v.start < 700 || !blob.size;
        if (short) toast("Zu kurz, nichts aufgenommen");
        end(short ? null : blob);
      };
      mr.start(1000);
    } catch (_) { off(); toast("Aufnehmen ging nicht"); return null; }
    meter(stream, v, () => draw(v));
    return v;
  }
  // Aufnahme auf dem Server abschreiben lassen, liefert den Text (leer: nichts verstanden, Meldung steht schon da)
  function transcribe(blob) {
    const ext = (/(webm|mp4|ogg|wav|mpeg|aac)/.exec(blob.type || "") || [, "mp4"])[1];
    const form = new FormData(); form.append("audio", blob, "aufnahme." + ext);
    return API.upload("/api/transcribe", form).then(r => { const text = String((r && r.text) || "").trim(); if (!text) toast("Nichts verstanden"); return text; });
  }
  async function voiceToggle() {
    if (voice) { voice.stop(); return; }
    if (voiceBusy) { toast("Die letzte Aufnahme wird noch umgewandelt"); return; }
    const key = state.agent; if (!key) return;
    if (voiceFailed && voiceFailed.key === key) { const f = voiceFailed; voiceFailed = null; sendVoice(f.blob, key); return; }
    let done;
    const v = await micRecord(x => { if (voice !== x) return; drawVu(); markVoice(); }, blob => {
      clearInterval(v.tick); if (voice === v) voice = null;
      if (blob) done(sendVoice(blob, key)); else { markVoice(); done(true); }
    });
    if (!v) return;
    v.key = key; v.done = new Promise(r => { done = r; }); v.tick = setInterval(markVoice, 500);
    voice = v; markVoice();
  }
  function sendVoice(blob, key) {
    voiceBusy = true; markVoice();
    return voiceJob = transcribe(blob).then(text => {
      if (!text) return true;
      const add = v => (v ? v.replace(/\s*$/, " ") : "") + text;
      const ta = $("#msg");
      if (ta && state.agent === key) { ta.value = add(ta.value); autoGrow(ta); H.drafts[key] = ta.value; }
      else H.drafts[key] = add(H.drafts[key] || "");
      store.set("drafts", H.drafts);
      return true;
    }, err => { voiceFailed = { blob, key }; toast(err.message); return false; }).finally(() => { voiceBusy = false; voiceJob = null; markVoice(); });
  }

  // ---------- Diktieren in Textfelder außerhalb des Chats (neuer Agent, Aufträge, Backlog, Kommentare, Pläne, Meldungen) ----------
  // Knopf data-dictate="<id des Felds>" unter dem Feld (dictBtn). Mit Transkription auf dem Server Aufnahme mit Pegel und
  // Stille-Warnung, sonst die Spracherkennung des Browsers. Der Text kommt hinter das schon Getippte.
  const SR_ERR = { "not-allowed": "Mikrofon nicht erlaubt (Einstellungen > Safari > Mikrofon)", "service-not-allowed": "Diktieren ist in dieser Ansicht gesperrt, nimm das Mikrofon der Tastatur", "no-speech": "Nichts gehört", "audio-capture": "Kein Mikrofon gefunden", "network": "Diktieren braucht Internet" };
  const srClass = () => window.SpeechRecognition || window.webkitSpeechRecognition;
  // Spracherkennung des Browsers für ta, für den Chat und die Felder. text bekommt bei jedem Zwischenstand den ganzen
  // Inhalt (Getipptes und Gesprochenes), end kommt, wenn sie aufhört. Gestartet wird mit srStart.
  function srListen(ta, text, end) {
    const base = ta.value ? ta.value.replace(/\s*$/, " ") : "", r = new (srClass())();
    let fin = "";
    r.lang = I18N.locale(); r.continuous = true; r.interimResults = true;
    r.onresult = ev => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) { const x = ev.results[i]; if (x.isFinal) fin += x[0].transcript; else interim += x[0].transcript; }
      text(base + (fin + interim).replace(/^\s+/, ""));
    };
    r.onerror = ev => { if (ev.error !== "aborted") toast(SR_ERR[ev.error] || "Diktieren ging nicht (" + ev.error + ")"); };
    r.onend = end;
    return r;
  }
  function srStart(r) {
    try { r.start(); toast("Sprich jetzt, nochmal tippen zum Beenden"); return true; }
    catch (_) { toast("Diktieren ging nicht"); return false; }
  }
  const iosStandalone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !!(navigator.standalone || (window.matchMedia && matchMedia("(display-mode: standalone)").matches));
  function canDictate() { return !!(H.S && H.S.voice) || (!!srClass() && !iosStandalone()); }
  let dict = null;
  const MIC_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  function dictBtn(id) { const l = esc(T("Diktieren")); return canDictate() ? '<div class="dictrow"><button type="button" class="round dictbtn" data-dictate="' + esc(id) + '" title="' + l + '" aria-label="' + l + '">' + MIC_SVG + '</button></div>' : ""; }
  function dictDraw() {
    // Feld geschlossen (Fenster zu): Aufnahme beenden statt ins Leere weiterzuhören
    if (dict && !dict.busy && !document.getElementById(dict.id)) dict.stop();
    document.querySelectorAll("[data-dictate]").forEach(b => {
      const on = !!dict && dict.id === b.dataset.dictate, busy = on && !!dict.busy, row = b.parentNode, v = on ? dict.v : {};
      const l = T(busy ? "Wird in Text umgewandelt …" : on ? "Stopp" : "Diktieren");
      b.title = l; b.setAttribute("aria-label", l);
      b.classList.toggle("rec", on && !busy); b.classList.toggle("busy", busy); b.disabled = busy;
      row.classList.toggle("vumute", !!(on && !busy && v.silent));
      vuBars(row, on && !busy && v.levels);
      let hint = row.querySelector(".vuhint");
      if (on && !busy && v.silent) { if (!hint) { hint = document.createElement("span"); hint.className = "vuhint"; row.appendChild(hint); } hint.textContent = T("Kein Ton vom Mikrofon"); }
      else if (hint) hint.remove();
    });
  }
  // whole: text ist schon der ganze Inhalt, sonst kommt er hinter das Getippte
  function dictInsert(id, text, whole) {
    const ta = document.getElementById(id);
    if (!ta) { toast("Das Feld ist schon zu, nichts eingefügt"); return; }
    ta.value = whole ? text : (ta.value ? ta.value.replace(/\s*$/, " ") : "") + text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function dictToggle(id) {
    if (dict) {
      if (dict.busy) { toast("Die letzte Aufnahme wird noch umgewandelt"); return; }
      dict.stop(); return;
    }
    if (H.S.voice) dictRecord(id); else dictBrowser(id);
  }
  async function dictRecord(id) {
    const v = await micRecord(dictDraw, blob => {
      const off = () => { if (dict === me) dict = null; dictDraw(); };
      if (!blob) { off(); return; }
      me.busy = true; dictDraw();
      transcribe(blob).then(text => { if (text) dictInsert(id, text); }, err => toast(err.message)).finally(off);
    });
    if (!v) return;
    const me = dict = { id, v, stop: v.stop };
    dictDraw();
  }
  function dictBrowser(id) {
    const ta = document.getElementById(id);
    if (!srClass() || !ta) return;
    const off = () => { if (dict === me) dict = null; dictDraw(); };
    const r = srListen(ta, v => dictInsert(id, v, true), off);
    const me = dict = { id, v: {}, stop: () => { try { r.stop(); } catch (_) {} off(); } };
    if (srStart(r)) dictDraw(); else off();
  }
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-dictate]");
    if (b && !b.disabled) { e.preventDefault(); dictToggle(b.dataset.dictate); }
  });

  // Diktieren über die Spracherkennung des Browsers (iPhone: Apple-Diktat). Tippen startet, nochmal tippen stoppt.
  // Nur noch ohne Groq-Schlüssel auf dem Server; mit Schlüssel nimmt der Knopf eine Sprachnachricht auf.
  let rec = null, recWatch = 0;
  function dictate(btn) {
    if (H.S.voice) { voiceToggle(); return; }
    const ta = $("#msg");
    if (!ta) return;
    // iPhone-App vom Home-Bildschirm: Erkennung startet, liefert aber nie Text. Gleich auf die Tastatur verweisen.
    if (!srClass() || iosStandalone()) { ta.focus(); toast("Zum Diktieren das Mikrofon der Tastatur nehmen"); return; }
    const mark = on => { const b = document.querySelector("[data-mic]"); if (b) b.classList.toggle("rec", on); };
    const off = () => { clearTimeout(recWatch); rec = null; mark(false); };
    // Zweites Tippen beendet sofort, auch wenn der Browser kein "end" mehr meldet (iPhone-App vom Home-Bildschirm)
    if (rec) { const r = rec; off(); try { r.abort(); } catch (_) {} return; }
    const key = () => (state.shell ? "s:" + state.shell : state.agent);
    const mine = rec = srListen(ta, v => {
      clearTimeout(recWatch);
      // Entwurf mitführen, damit ein Neuzeichnen während des Diktierens nichts verliert
      const k = key(); if (k) H.drafts[k] = v;
      const el = $("#msg"); if (!el) return;
      el.value = v; autoGrow(el);
    }, () => { if (rec !== mine) return; off(); const el = $("#msg"); if (el) { H.drafts[key()] = el.value; store.set("drafts", H.drafts); } });
    // Kommt nach 8 s gar nichts an, hängt die Erkennung: abbrechen statt ewig rot zu pulsieren
    recWatch = setTimeout(() => { if (rec !== mine) return; off(); try { mine.abort(); } catch (_) {} toast("Diktieren liefert hier nichts, nimm das Mikrofon der Tastatur"); }, 8000);
    if (srStart(mine)) mark(true); else off();
  }

  // Am Rechner weitermachen: Befehl, der dieselbe Sitzung im Terminal fortsetzt (claude --resume, codex resume,
  // agy --conversation, opencode --session)
  let handoffCmd = "";
  function handoffSheet(a) {
    handoffCmd = a.handoff || "";
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Am Rechner weitermachen"><div class="grab"></div><h2>Am Rechner weitermachen</h2>' +
      '<pre class="codeblock handoff" data-noi18n><code>' + esc(handoffCmd) + '</code></pre>' +
      '<div class="hint">Vorher den Agent hier schlafen legen oder beenden, sonst arbeiten zwei Programme an derselben Sitzung.</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-handoff-copy style="flex:1">Kopieren</button><button type="button" class="btn" data-close-btn>Schließen</button></div></div></div>';
  }
  // Tippen auf Code im Text (Befehle, Codes) kopiert ihn
  // „Zu {datei}: “ an den Entwurf des Agents hängen (nicht ersetzen) und in den Chat wechseln
  // Wartende Nachricht in einen neuen Chat: "Neuer Agent" mit ihrem Text, vorbelegt mit Projekt und Art dieses Agents.
  // Anhänge stehen als Pfad im Text und gehen so mit. Gestartet wird in startNew, eine leere Shell passt hier nicht.
  async function moveQueued(key, qid) {
    const a = byId(key), q = a && (a.queue || []).find(x => x.id === qid);
    if (!q) return;
    const sh = await H.openSheetWith({ project: projName(H.projDir(a)), kind: a.kind || "claude", text: q.text });
    if (!sh) return;
    sh.dataset.qagent = key; sh.dataset.qid = qid;
    sh.querySelectorAll('#kindChips [data-kind="shell"], #firstMsg .opt-l').forEach(x => x.remove());
    $("#naTitle").textContent = T("In neuen Chat");
    sh.querySelector(".na-head").insertAdjacentHTML("afterend", '<div class="hint">' + esc(T("Die Nachricht verschwindet erst aus der Warteschlange, wenn der neue Chat sie bekommen hat.")) + (q.at ? " " + esc(T("Sie startet dort sofort, nicht erst zum geplanten Zeitpunkt.")) : "") + '</div>');
  }
  // Wartende Nachricht verwerfen: aus der Warteschlange nehmen und ihren Text zum Anpassen ins Eingabefeld holen
  // (hinter schon Getipptes, mit Leerzeile). Erst nach dem Löschen, sonst ginge sie womöglich doch noch raus.
  async function unqueue(key, qid) {
    const a = byId(key), q = a && (a.queue || []).find(x => x.id === qid);
    try { await act(() => API.del("/api/agents/" + enc(key) + "/queue/" + enc(qid))); } catch (_) { return; }
    if (!q || !q.text) return;
    const ta = state.agent === key ? $("#msg") : null;
    const add = v => (v.trim() ? v.replace(/\s*$/, "") + "\n\n" : "") + q.text;
    if (ta) {
      ta.value = add(ta.value); autoGrow(ta); H.drafts[key] = ta.value; syncClear();
      ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {}
    } else H.drafts[key] = add(H.drafts[key] || "");
    store.set("drafts", H.drafts);
  }
  function commentOn(path) {
    const key = state.agent; state.view = "chat"; renderMain();
    const ta = $("#msg"); if (!ta || !key) return;
    const pre = I18N.t("Zu {datei}: ", { datei: path });
    ta.value = ta.value.trim() ? ta.value.replace(/\s*$/, "") + "\n\n" + pre : pre;
    H.drafts[key] = ta.value; store.set("drafts", H.drafts); autoGrow(ta);
    ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {}
  }
  function copyText(v, okText) {
    const ok = () => toast(okText || "Kopiert: " + (v.length > 30 ? v.slice(0, 30) + "…" : v));
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(ok, () => toast("Kopieren ging nicht"));
    else { const ta = document.createElement("textarea"); ta.value = v; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); ok(); } catch (_) { toast("Kopieren ging nicht"); } ta.remove(); }
  }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { enc, hereLabel });
})();
