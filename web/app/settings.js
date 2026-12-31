// herdr App, Teil settings.js. Einstellungen: Bereiche, Integrationen, Update, PR testen, Sicherung, Agent-Einstellungen.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, aiProv, API, app, byId, catOf, EFFORTS, engPick, engSelect, esc, feat, isClaude, keepFocus, loadModels,
    aliasName, mdText, MODE, modelDefaultsHTML, modelKey, MODELS, MODES, pickFields, PL, safeSvg, sleepers, state, T, toast,
    webUrl } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const aiName = (...a) => H.aiName(...a);
  const aiPlan = (...a) => H.aiPlan(...a);
  const confirmSheet = (...a) => H.confirmSheet(...a);
  const copyText = (...a) => H.copyText(...a);
  const de = (...a) => H.de(...a);
  const refreshState = (...a) => H.refreshState(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ acctSubmit, applySec, mcpsReload, bkClick, browserPower, cfgFields, get deviceName() { return deviceName; }, enablePush, integClick, kindChips, kindHint, loadInteg, loadPr,
    loadUpd, ocepPick, openCfg, openSec, prAlive, rbDrop, rbRestore, relInstall, relMore, relOpen, prLeave, prSwitch, refreshPushStatus, saveFeat, asstSecs, saveTtsSet, secClick,
    setSearch, rowsSetHTML, settingsPane, setUpd, sleepSetHTML, get upd() { return upd; }, set upd(v) { upd = v; } });
  // Einstellungen und Push
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  function sw(key, label, sub, on) {
    return '<div class="row"><div class="lbl">' + label + (sub ? '<small>' + sub + '</small>' : "") + '</div><button type="button" class="switch" role="switch" data-sw="' + key + '" aria-checked="' + !!on + '" aria-label="' + label + '"></button></div>';
  }
  // Unteroption: gehört zum Schalter darüber
  const sub = html => html.replace('class="row"', 'class="row rsub"');
  // Nur Agents anbieten, die auf dem Rechner eingerichtet sind; die Shell geht immer
  const KIND_CHIP = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "OpenCode" };
  function kindChips(selected) {
    return [...feat().kinds, "shell"].map(k => '<button type="button" aria-pressed="' + (k === selected) + '" data-chip data-kind="' + esc(k) + '">' + esc(KIND_CHIP[k] || (k === "shell" ? "Shell" : k)) + '</button>').join("");
  }
  function kindHint(k) {
    return { claude: "Claude Code mit deinem Claude-Abo.", codex: "OpenAI Codex mit deinem ChatGPT-Abo.", agy: "Antigravity CLI mit deinem Google-Konto, mit den Gemini-4-Modellen deines Abos.", opencode: "OpenCode mit den Modellen, die dort eingerichtet sind, lokal oder in der Cloud.", shell: "Eine leere Shell im Projektordner." }[k] || "";
  }
  // Einstellungen in Bereichen: am Rechner links eine Leiste und rechts der gewählte Bereich, am Handy eine Übersicht,
  // aus der sich jeder Bereich als eigene Seite öffnet. Alle Gruppen stehen immer im DOM (nur versteckt), damit ihre
  // Ladevorgänge und paintGroup unverändert weiterlaufen; die Suche zeigt passende Gruppen aus allen Bereichen.
  const SI = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>';
  const SET_SECS = [
    { id: "general", t: "Allgemein", d: "Sprache, Name und Darstellung, gilt auf allen Geräten", ic: SI('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>') },
    { id: "notify", t: "Benachrichtigungen", d: "Push, Ton, Ruhezeit und Tagesrückblick", ic: SI('<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>') },
    { id: "models", t: "Modelle", d: "KI und Effort je Zweck, Anbieter", ic: SI('<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/><circle cx="12" cy="12" r="3.5"/>') },
    { id: "agents", t: "Agents", d: "Anweisungen, Freigaben und Limits", ic: SI('<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 7V4M9 12h.01M15 12h.01M9.5 15.5h5"/>') },
    { id: "conn", t: "Verbindungen", d: "Konten, Telegram, WhatsApp, E-Mail und MCP", ic: SI('<path d="M9 15 15 9"/><path d="M11 6.5 13 4.6a4 4 0 0 1 5.7 5.7l-2 1.9M13 17.5l-2 1.9a4 4 0 0 1-5.7-5.7l2-1.9"/>') },
    { id: "voice", t: "Spracheingabe und Stimme", d: "Diktieren, Gespräch und Vorlesen", ic: SI('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>') },
    { id: "assistant", t: "Assistent", d: "Name, Geräte, Sprache, Gedächtnis und Werkzeuge", ic: SI('<rect x="3" y="4.5" width="18" height="15" rx="4"/><path d="M8.5 9.5v2M15.5 9.5v2M8.5 15c1 .8 2.2 1.2 3.5 1.2s2.5-.4 3.5-1.2"/>') },
    { id: "features", t: "Funktionen", d: "Agent-Arten, Werkzeuge und Browser", ic: SI('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>') },
    { id: "data", t: "Daten und Sicherheit", d: "Anmeldung, Sicherung, Anhänge und Speicherplatz", ic: SI('<path d="M12 3 5 6v5c0 4.5 3 8.3 7 9.5 4-1.2 7-5 7-9.5V6z"/><path d="m9 12 2 2 4-4"/>') },
    { id: "system", t: "System und Hilfe", d: "Zustand, Updates, PR-Tests und Rückmeldung", ic: SI('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>') },
  ];
  // Der Bereich "Assistent" erscheint erst, wenn er eingeschaltet ist
  const setSecs = () => SET_SECS.filter(x => x.id !== "assistant" || H.S.assistant);
  const SCHEV = SI('<path d="m9 6 6 6-6 6"/>');
  // Früherer Bereich "Hilfe" steckt jetzt in "System"
  const SEC_OLD = { help: "system" };
  let setSec = (() => { try { const s = sessionStorage.getItem("herdr-setsec") || null; return SEC_OLD[s] || s; } catch (_) { return null; } })();
  const sblock = (title, inner, attrs) => '<div class="sblock"' + (attrs || "") + '>' + (title ? '<div class="gh">' + title + '</div>' : "") + inner + '</div>';
  // Mehrere Gruppen zu einer Karte zusammengefasst
  const smerge = inner => '<div class="smerge">' + inner + '</div>';
  const sgroup = (id, html) => '<div class="group" id="' + id + '">' + html + '</div>';
  // Ruhezeit in vollen Stunden (Uhrzeit des Servers), Standard 22 bis 7
  const hourOf = (v, d) => (Number.isInteger(v) && v >= 0 && v <= 23 ? v : d);
  const hourLabel = h => new Date(2026, 0, 1, h, 0).toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
  function quietHoursHTML() {
    const sel = (k, cur, label) => '<label class="qh">' + label + ' <select data-quiet-hour="' + k + '" aria-label="' + label + '">' +
      Array.from({ length: 24 }, (_, h) => '<option value="' + h + '"' + (h === cur ? " selected" : "") + ' data-noi18n>' + esc(hourLabel(h)) + '</option>').join("") + '</select></label>';
    return '<div class="row"><div class="lbl">Von, bis<small>Uhrzeit des Servers</small></div><div class="chips">' +
      sel("quietFrom", hourOf(H.settings.quietFrom, 22), "Von") + sel("quietTo", hourOf(H.settings.quietTo, 7), "Bis") + '</div></div>';
  }
  // Stumme Projekte: von ihren Agents kommt gar kein Push und kein Ton; stummschalten im Menü eines Agents
  function mutedProjectsHTML() {
    const ps = (H.S && H.S.mutedProjects) || [];
    if (!ps.length) return '<div class="row"><div class="lbl">Keine<small>Stummschalten über das Menü eines Agents: „Projekt stumm“</small></div></div>';
    return ps.map(p => '<div class="row"><div class="lbl" data-noi18n>' + esc(p) + '</div><button type="button" class="btn small" data-unmute-project="' + esc(p) + '">Wieder laut</button></div>').join("");
  }
  // Ruhezeit-Uhrzeiten: Änderung sofort speichern
  document.addEventListener("change", e => {
    const t = e.target;
    if (!t || !t.dataset || !t.dataset.quietHour) return;
    const k = t.dataset.quietHour;
    H.saveSet({ [k]: Number(t.value) }, () => { const s = document.querySelector('[data-quiet-hour="' + k + '"]'); if (s) s.value = String(hourOf(H.settings[k], k === "quietFrom" ? 22 : 7)); });
  });
  document.addEventListener("click", e => {
    const b = e.target && e.target.closest && e.target.closest("[data-unmute-project]");
    if (!b) return;
    const name = b.dataset.unmuteProject;
    API.put("/api/projects/mute", { project: name, muted: false }).then(r => {
      if (H.S) H.S.mutedProjects = r.mutedProjects;
      const g = document.getElementById("muteProjGroup"); if (g) g.innerHTML = mutedProjectsHTML();
      toast("Projekt wieder laut");
    }).catch(err => toast(err.message));
  });
  // Agent-Liste: Bausteine der Zeilen 2 und 3 (list.js, agentRows). Zeile 1 ist fest.
  const ROW_NAMES = [["title", "Titel"], ["kind", "Art"], ["model", "Modell"], ["mode", "Modus"], ["effort", "Effort"], ["branch", "Branch"], ["plan", "Plan"], ["ctx", "Kontext"], ["cost", "Kosten"]];
  function rowsSetHTML() {
    return H.agentRows().map((p, i) => '<div class="row col"><div class="lbl">' + esc(T("Zeile {n} zeigt", { n: i + 2 })) + (i ? "" : '<small>Was ein Agent nicht hat, fällt weg. Kosten gibt es nur bei Claude.</small>') + '</div><div class="chips">' +
      ROW_NAMES.map(([k, l]) => '<button type="button" data-row-part="' + (i + 2) + ':' + k + '" aria-pressed="' + p.includes(k) + '">' + l + '</button>').join("") + '</div></div>').join("");
  }
  document.addEventListener("click", e => {
    const b = e.target && e.target.closest && e.target.closest("[data-row-part]");
    if (!b) return;
    const [n, k] = b.dataset.rowPart.split(":"), order = ROW_NAMES.map(x => x[0]);
    // Ein Baustein steht nur in einer Zeile
    const three = H.agentRows().map((l, i) => (i === n - 2 ? order.filter(x => (x === k ? !l.includes(k) : l.includes(x))) : l.filter(x => x !== k)));
    H.saveSet({ agentRows: { three } }, () => {
      H.store.set("agentRows", H.settings.agentRows || null);
      const g = $("#rowsGroup"); if (g) keepFocus(g, () => { g.innerHTML = rowsSetHTML(); });
      H.renderList();
    });
  });
  // Stand neben dem Titel einer zugeklappten Gruppe
  const FOLD_SUM = {
    tgGroup: () => { const v = integ.tg; if (!v) return ""; const g = v.groups || [], d = g.find(x => x.id === v.chat); return !v.keyHint ? "Nicht eingerichtet" : esc(PL(g.length, "{n} Gruppe", "{n} Gruppen") + (d ? ", " + T("Standard: {name}", { name: d.title || d.id }) : "")); },
    mailGroup: () => { const m = integ.mail; return !m ? "" : m.smtp ? '<span data-noi18n>' + esc(m.smtp.from) + '</span>' : "Nicht eingerichtet"; },
    waGroup: () => (H.waSum ? esc(H.waSum()) : ""),
    mcpGroup: () => { const v = integ.mcp; return !v ? "" : !v.configured ? "Nicht eingerichtet" : (MCP_OPTS.find(o => o[0] === v.mode) || MCP_OPTS[0])[1]; },
    mcpsGroup: () => { const v = integ.mcps; return v && v.servers ? esc(PL(v.servers.length + (v.self ? 1 : 0), "{n} Server", "{n} Server")) : ""; },
  };
  const sfold = (id, title, inner) => H.fold(id, title, FOLD_SUM[id] ? FOLD_SUM[id]() : "", inner);
  function settingsPane() {
    const secs = {
      general:
        sblock("Sprache, Zeit und Name", '<div class="group"><div class="row"><div class="lbl">Sprache der App</div><div class="chips">' +
          '<button type="button" data-lang="en" aria-pressed="' + (I18N.lang === "en") + '">English</button><button type="button" data-lang="de" aria-pressed="' + (I18N.lang === "de") + '">Deutsch</button></div></div>' +
          '<div class="row"><div class="lbl">Zeitformat</div><div class="chips">' +
          [["", "Automatisch"], ["24", "24h"], ["12", "12h"]].map(([v, l]) => '<button type="button" data-clock="' + v + '" aria-pressed="' + (I18N.clock === v) + '">' + l + '</button>').join("") + '</div></div>' +
          '<div class="row col"><div class="lbl">Datumsformat</div><div class="chips">' +
          [["", "Automatisch"], ["dmy.", "31.12.2026"], ["dmy/", "31/12/2026"], ["mdy/", "12/31/2026"], ["ymd-", "2026-12-31"]].map(([v, l]) => '<button type="button" data-datefmt="' + v + '" aria-pressed="' + (I18N.datefmt === v) + '">' + l + '</button>').join("") + '</div></div>' +
          '<div class="row"><div class="field" style="flex:1;margin:0"><label for="sName">Name der App</label><input id="sName" maxlength="30" autocomplete="off" value="' + esc(H.settings.name || "herdr") + '"><small>Oben links, im Titel des Tabs und in Push-Nachrichten</small></div><button type="button" class="btn" data-name-save>Speichern</button></div>' +
          '<div class="row"><div class="field" style="flex:1;margin:0"><label for="sMount">Projektordner auf deinem Rechner</label><input id="sMount" maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="H:" value="' + esc(H.settings.mount || "") + '"><small>Laufwerk oder Ordner, unter dem du die Projekte eingebunden hast. Dateipfade darunter öffnen sich im Chat per Klick.</small></div><button type="button" class="btn" data-mount-save>Speichern</button></div></div>') +
        sblock("Liste", '<div class="group" id="briefGroup">' + briefSetHTML() + '</div><div class="group" id="rowsGroup">' + rowsSetHTML() + '</div>') +
        sblock("Darstellung", '<div class="group">' +
          '<div class="row"><div class="lbl">Hell oder dunkel</div><div class="chips">' +
          [["auto", "Automatisch"], ["light", "Hell"], ["dark", "Dunkel"]].map(([v, l]) => '<button type="button" data-theme-set="' + v + '" aria-pressed="' + (THEME.value === v) + '">' + l + '</button>').join("") + '</div></div></div>'),
      notify:
        sblock("Push auf diesem Gerät", '<div class="group" id="pushGroup"><div class="row"><div class="lbl">Push-Nachrichten<small id="pushInfo">Prüfe …</small></div><span id="pushAction"></span></div></div>') +
        sblock("Ton auf diesem Gerät", '<div class="group"><div class="row"><div class="lbl">Ton, wenn ein Agent fertig ist<small>Kurzes Pling, solange die App offen ist. Nicht bei stummgeschalteten Agents und in der Ruhezeit.</small></div>' +
          '<button type="button" class="btn small" data-pling-test>Probehören</button>' +
          '<button type="button" class="switch" role="switch" data-pling-sw aria-checked="' + !!(window.HerdrPling && HerdrPling.on()) + '" aria-label="Ton, wenn ein Agent fertig ist"></button></div></div>') +
        sblock("Benachrichtigen, wenn ein Agent", '<div class="group">' + sw("blocked", "auf eine Freigabe wartet", "Kommt auch in der Ruhezeit, außer „Auch keine Freigaben“ ist an", H.settings.notify.blocked) +
          sub(sw("ask", "Agent-Titel und Frage zeigen", "Wer fragt und was. Aus: nur „Freigabe nötig“.", H.settings.notify.ask !== false)) +
          sub(sw("buttons", "Antwort-Knöpfe in der Mitteilung", "Nur wenn Befehl und Frage ganz zu sehen sind. Sonst und auf dem iPhone öffnet Antippen den Agent.", H.settings.notify.buttons !== false)) +
          sw("done", "fertig ist", "", H.settings.notify.done) +
          sub(sw("detail", "Mit KI-Zusammenfassung", "Eine Zeile: was gemacht wurde oder welche Frage offen ist. Aus: nur Projekt und Status.", H.settings.notify.detail === true)) +
          sw("working", "anfängt zu arbeiten", "Meist zu viel, darum aus", H.settings.notify.working) + '</div>') +
        sblock("Ruhe", '<div class="group">' + sw("quiet", "Ruhezeit", "Dann kommen kein „Fertig“, kein „Arbeitet“ und kein Ton. Der PR-Wächter meldet sich erst danach.", H.settings.quiet) + quietHoursHTML() +
          sw("quietAll", "Auch keine Freigaben", "Dann kommen in der Ruhezeit auch keine Freigaben. Tagesrückblick, Aufträge, Warnungen der App und Nachrichten, die ein Agent selbst verschickt, kommen trotzdem.", H.settings.quietAll === true) + '</div>') +
        sblock("Stumme Projekte", sgroup("muteProjGroup", mutedProjectsHTML())) +
        (H.hangSetHTML ? sblock("Hänger-Wächter", sgroup("hangGroup", H.hangSetHTML())) : "") +
        (H.weekSetHTML ? sblock("Wochenlimit je Agent", sgroup("weekGroup", H.weekSetHTML())) : "") +
        (H.diskAlertHTML ? sblock("Speicherplatz-Warnung", sgroup("diskAlertGroup", H.diskAlertHTML())) : "") +
        (H.daySetHTML ? sblock("Tagesrückblick", sgroup("dayGroup", H.daySetHTML())) : ""),
      models:
        sblock("Modelle je Zweck", sgroup("modelDefaultsGroup", modelDefaultsHTML()) + '<div class="sfolds mfold">' + H.fold("effortDefaultsGroup", "Effort je Modell", H.effortSum(), H.effortDefaultsHTML()) + '</div>') +
        sblock("Modell-Anbieter", sgroup("ocepGroup", ocepSetHTML())),
      agents:
        sblock("Anweisungen", smerge(sgroup("everyGroup", everySetHTML()) + sgroup("optGroup", optSetHTML()) + sgroup("statusGroup", statusSetHTML()) + sgroup("handoverGroup", handoverSetHTML()))) +
        sblock("Freigaben und Vertrauen", smerge(sgroup("trustGroup", trustSetHTML()) +
          (feat().kinds.some(k => k === "claude" || k === "codex" || k === "opencode") ? '<div class="group"><div class="row"><div class="lbl">Immer erlaubt<small>Regeln, mit denen die Agents Routinebefehle ohne Nachfrage ausführen. Ansehen, löschen, von Hand ergänzen.</small></div><button type="button" class="btn" data-permrules>Verwalten</button></div></div>' : ""))) +
        sblock("Limits", smerge(sgroup("leadGroup", leadSetHTML()) + (H.capSetHTML && feat().kinds.includes("claude") ? sgroup("capGroup", H.capSetHTML()) : ""))) +
        sblock("Ruhige Agents", smerge(sgroup("sleepGroup", sleepSetHTML()) + sgroup("autoCloseGroup", autoCloseHTML()))),
      conn:
        sblock("Konten", sgroup("acctGroup", acctSetHTML())) +
        sblock("Nachrichten und Dienste", '<div class="sfolds">' + (feat().telegram ? sfold("tgGroup", "Telegram", tgSetHTML()) : "") + sfold("mailGroup", "E-Mail", mailSetHTML()) + (H.waSetHTML ? sfold("waGroup", "WhatsApp", H.waSetHTML()) : "") + (H.whSetHTML ? H.fold("whGroup", "Webhooks", H.esc(H.whSum()), H.whSetHTML()) : "") + '</div>') +
        sblock("MCP", '<div class="sfolds">' + sfold("mcpGroup", "Fernsteuerung von außen", mcpSetHTML()) + sfold("mcpsGroup", "MCP-Server für die Agents", mcpsSetHTML()) + '</div>'),
      voice:
        sblock("Spracheingabe", sgroup("voiceGroup", voiceSetHTML())) +
        sblock("Gespräch und Stimme", sgroup("ttsGroup", ttsSetHTML())),
      assistant: sblock("", '<div id="asstAdmin" class="asst" data-noi18n></div>'),
      features:
        sblock("Ein- und ausschalten", sgroup("featGroup", featSetHTML())) +
        (H.S.browser ? sblock("Browser", sgroup("browserSetGroup", browserSetHTML())) : ""),
      data:
        sblock("Anmeldung", sgroup("secGroup", secSetHTML()), ' id="secWrap"' + (integ.sec ? "" : " hidden")) +
        sblock("Sichern und umziehen", sgroup("bkGroup", bkSetHTML())) +
        sblock("Anhänge", sgroup("storeGroup", storeSetHTML())) +
        sblock("Worktrees und Branches", sgroup("nightGroup", nightSetHTML())) +
        sblock("Speicherplatz", sgroup("diskGroup", diskSetHTML())),
      system:
        sblock("Systemzustand", sgroup("doctorGroup", doctorSetHTML())) +
        sblock("Update", sgroup("updGroup", updSetHTML())) +
        '<div class="sblock" id="prWrap">' + prSetHTML() + '</div>' +
        sblock("Rückmeldung", '<div class="group"><div class="row"><div class="lbl">Etwas geht nicht?<small>Landet privat beim Projekt, über den Einreichungsdienst. Vor dem Senden siehst du genau, was rausgeht, Schlüssel, Adressen und Namen werden geschwärzt.</small></div><button type="button" class="btn" data-report="bug">Melden</button></div>' +
          '<div class="row"><div class="lbl">Idee oder Wunsch?<small>Schlag eine neue Funktion oder Verbesserung vor. Landet ebenfalls privat beim Projekt.</small></div><button type="button" class="btn" data-report="idea">Vorschlagen</button></div></div>'),
    };
    const nav = setSecs().map(x => '<button type="button" class="snav" data-sset="' + x.id + '"><span class="sic">' + x.ic + '</span><span class="stx"><b>' + x.t + '</b><small>' + x.d + '</small></span><span class="sbadge" data-sbadge="' + x.id + '" hidden></span><span class="schev">' + SCHEV + '</span></button>').join("");
    return '<div class="setwrap">' +
      '<div class="topbar gutter stop"><button type="button" class="iconbtn sback" data-sset="" aria-label="Zurück zur Übersicht">' + SI('<path d="m15 18-6-6 6-6"/>') + '</button>' +
        '<div class="brand"><b class="stitle" data-noi18n>' + esc(T("Einstellungen")) + '</b></div></div>' +
      '<div class="scroll set">' +
        '<aside class="snavs"><label class="search ssearch">' + SI('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>') + '<input type="search" id="sSearch" placeholder="Suchen" aria-label="Einstellungen durchsuchen" autocomplete="off" enterkeyhint="search"></label>' +
          '<nav class="snavlist" aria-label="Bereiche">' + nav + '</nav></aside>' +
        '<div class="sbody">' + setSecs().map(x => '<section class="ssec" data-sec="' + x.id + '"><header class="shead"><h2>' + x.t + '</h2><p>' + x.d + '</p></header>' + secs[x.id] + '</section>').join("") +
          '<div class="snone" hidden>Keine Einstellung passt zur Suche.</div></div>' +
      '</div></div>';
  }
  // Bereich wählen; am Handy ohne Bereich die Übersicht, am Rechner (breit genug für die Leiste) immer ein Bereich
  // Dazwischen (kleiner Laptop, Tablet) steht die Leiste als Zeile über dem Inhalt
  const setWide = () => { const m = $("#p-main"); return !!m && m.clientWidth >= 560; };
  function applySec(scrollTop) {
    const w = $(".setwrap"); if (!w) return;
    const wide = setWide();
    w.classList.toggle("wide", wide);
    w.classList.toggle("mid", wide && $("#p-main").clientWidth < 760);
    if (setSec && !setSecs().some(x => x.id === setSec)) setSec = null;
    H.setSecId = setSec;
    const sec = setSec || (wide ? SET_SECS[0].id : null);
    w.classList.toggle("insec", !!setSec);
    w.querySelectorAll(".ssec").forEach(x => x.classList.toggle("on", x.dataset.sec === sec));
    w.querySelectorAll(".snav").forEach(b => b.setAttribute("aria-current", b.dataset.sset === sec ? "page" : "false"));
    const cur = SET_SECS.find(x => x.id === setSec);
    const ti = w.querySelector(".stitle"); if (ti) ti.textContent = T(cur && !wide ? cur.t : "Einstellungen");
    if (scrollTop) { const sc = w.querySelector(".set"); if (sc) sc.scrollTop = 0; }
    setBadges();
    if (sec === "assistant") H.asstRefresh();
  }
  // Assistent ein- oder ausgeschaltet: die Einstellungen neu aufbauen, damit sein Bereich kommt oder geht
  function asstSecs(prev, next) {
    if (!!prev.assistant === !!next.assistant || state.tab !== "settings") return;
    const sc = $(".set"), y = sc ? sc.scrollTop : 0;
    $("#p-main").dataset.pane = ""; H.renderMain();
    if ($(".set")) $(".set").scrollTop = y;
  }
  function openSec(id) {
    setSec = SEC_OLD[id] || id || null;
    try { if (setSec) sessionStorage.setItem("herdr-setsec", setSec); else sessionStorage.removeItem("herdr-setsec"); } catch (_) {}
    const q = $("#sSearch"); if (q && q.value) { q.value = ""; setSearch(""); }
    applySec(true); H.syncHash();
  }
  // Suche: passende Gruppen aus allen Bereichen, in einer Gruppe mit passendem Titel alle Zeilen, sonst nur die passenden
  function setSearch(q) {
    const w = $(".setwrap"); if (!w) return;
    const n = String(q || "").trim().toLowerCase();
    w.classList.toggle("searching", !!n);
    let any = false;
    w.querySelectorAll(".ssec").forEach(sec => {
      let hit = false;
      sec.querySelectorAll(".sblock").forEach(b => {
        if (b.id === "secWrap" && !integ.sec) return;
        const title = (b.querySelector(".gh") || {}).textContent || "";
        const all = !n || title.toLowerCase().includes(n) || (sec.querySelector(".shead h2") || {}).textContent.toLowerCase().includes(n);
        let show = all;
        // Klappgruppen zählen einzeln: passt ihr Titel, zeigen sie alle Zeilen; Treffer klappen auf, danach steht alles wie vorher
        const folds = [...b.querySelectorAll("details.sfold")], hits = new Map(folds.map(d => [d, all || d.querySelector(".ft1").textContent.toLowerCase().includes(n)]));
        b.querySelectorAll(".row").forEach(r => {
          const d = r.closest("details.sfold"), m = (d ? hits.get(d) === true : all) || r.textContent.toLowerCase().includes(n);
          r.classList.toggle("snomatch", !m);
          if (m) { show = true; if (d && !hits.get(d)) hits.set(d, "row"); }
        });
        for (const d of folds) {
          const hit = !!hits.get(d);
          d.classList.toggle("snomatch", !hit); if (hit) show = true;
          if (n) { if (d.dataset.was === undefined) d.dataset.was = d.open ? "1" : ""; d.open = hit; }
          else if (d.dataset.was !== undefined) { d.open = d.dataset.was === "1"; delete d.dataset.was; }
        }
        if (!b.querySelector(".row") && !all) show = b.textContent.toLowerCase().includes(n);
        b.classList.toggle("snomatch", !show);
        if (show) hit = true;
      });
      sec.classList.toggle("shit", !!n && hit);
      if (n && hit) any = true;
    });
    const no = w.querySelector(".snone"); if (no) no.hidden = !n || any;
  }
  // Hinweise an den Bereichen: Fehler im Systemzustand, Update bereit
  function setBadges() {
    const b = $('[data-sbadge="system"]'); if (!b) return;
    const v = integ.doctor, errs = v && v.checks ? v.checks.filter(c => c.level === "error").length : 0;
    const ready = !!(upd && upd.available && !upd.blocker);
    b.hidden = !errs && !ready;
    b.className = "sbadge" + (errs ? " err" : "");
    b.textContent = errs ? String(errs) : "";
    b.title = errs ? T("Fehler im Systemzustand") : ready ? T("Update bereit") : "";
  }
  // Systemzustand: Prüfungen des Servers (Texte kommen schon in der Sprache der App), Ampel je Prüfung und Hinweis, was zu tun ist
  function doctorSetHTML() {
    const v = integ.doctor;
    if (!v) return '<div class="row"><div class="lbl">Prüfe …</div></div>';
    if (v.error) return '<div class="row"><div class="lbl">Prüfung ging nicht<small data-noi18n>' + esc(T(v.error)) + '</small></div><button type="button" class="btn" data-doctor-run>Neu prüfen</button></div>';
    const n = lv => v.checks.filter(c => c.level === lv).length, e = n("error"), w = n("warn");
    const sum = !e && !w ? T("Alles in Ordnung") : [e ? PL(e, "1 Fehler", "{n} Fehler") : "", w ? PL(w, "1 Warnung", "{n} Warnungen") : ""].filter(Boolean).join(", ");
    return '<div class="row"><div class="lbl">' + esc(sum) + '<small>Was für einen reibungslosen Betrieb nötig ist</small></div><button type="button" class="btn" data-doctor-run' + (v.busy ? " disabled" : "") + '>' + (v.busy ? "Prüfe …" : "Neu prüfen") + '</button></div>' +
      v.checks.map(c => '<div class="row dcheck"><span class="lamp ' + (c.level === "error" ? "error" : c.level === "warn" ? "warn" : "ok") + '" role="img" aria-label="' + (c.level === "error" ? "Fehler" : c.level === "warn" ? "Warnung" : "In Ordnung") + '"></span><div class="lbl" data-noi18n>' + esc(c.text) + (c.hint ? '<small>' + esc(c.hint) + '</small>' : "") +
        (c.id === "browser" && dRestart.err ? '<small class="derr" role="alert">' + esc(T(dRestart.err)) + '</small>' : "") + '</div>' + (c.id === "browser" ? dRestartBtn(c) : "") + '</div>').join("");
  }
  // Browser neu starten direkt am Systemzustand: derselbe Ablauf wie im Browser-Tab (H.repairBrowser), danach neu prüfen.
  // Läuft der Browser, will der Knopf zweimal getippt werden, denn ein Neustart unterbricht Agents, die ihn gerade nutzen.
  const dRestart = { busy: false, err: "", armed: 0 };
  function dRestartBtn(c) {
    if (integ.browser && integ.browser.canRestart === false) return "";
    const armed = Date.now() - dRestart.armed < 4000;
    return '<button type="button" class="btn' + (armed ? " warn" : "") + '" data-doctor-brestart data-level="' + esc(c.level) + '"' + (dRestart.busy ? " disabled" : "") + '>' +
      (dRestart.busy ? "Startet neu …" : armed ? "Wirklich neu starten?" : "Browser neu starten") + '</button>';
  }
  async function doctorRestartBrowser(level) {
    if (dRestart.busy) return;
    if (level === "ok" && Date.now() - dRestart.armed > 4000) {
      dRestart.armed = Date.now(); paintGroup("doctorGroup", doctorSetHTML);
      setTimeout(() => paintGroup("doctorGroup", doctorSetHTML), 4100);
      return;
    }
    Object.assign(dRestart, { busy: true, err: "", armed: 0 }); paintGroup("doctorGroup", doctorSetHTML);
    const r = await H.repairBrowser();
    Object.assign(dRestart, { busy: false, err: r && !r.ok ? r.error : "" });
    loadDoctor();
    if (H.S.browser) API.get("/api/settings/browser").then(b => { integ.browser = b; paintInteg(); }).catch(() => {});
  }
  function loadDoctor() {
    if (integ.doctor && !integ.doctor.error) integ.doctor.busy = true;
    paintGroup("doctorGroup", doctorSetHTML);
    API.get("/api/doctor").then(v => { integ.doctor = { checks: v.checks || [] }; }).catch(e => { integ.doctor = { error: e.message || "Fehler" }; })
      .then(() => paintGroup("doctorGroup", doctorSetHTML));
  }
  // Konten von Claude, Codex, Antigravity und GitHub: anmelden, wechseln und abmelden, ohne den Einrichtungsassistenten. Die Anmeldung
  // läuft über dieselben Endpunkte wie im Assistenten; das bisherige Konto bleibt, bis das neue bestätigt ist.
  const ACC_NAME = { claude: "Claude", codex: "Codex", agy: "Antigravity", gh: "GitHub" };
  const ACC_LIVE = ["starting", "waiting", "verifying"];
  const POLL = () => window.HERDR_SETUP_POLL || 1500;
  let accTimer = null;
  const accLogin = p => (integ.acct && integ.acct.logins && integ.acct.logins[p]) || null;
  const accLive = p => { const l = accLogin(p); return !!(l && ACC_LIVE.includes(l.state)); };
  function acctSetHTML() {
    const v = integ.acct;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    if (v.error) return '<div class="row"><div class="lbl">Konten ließen sich nicht laden<small data-noi18n>' + esc(T(v.error)) + '</small></div><button type="button" class="btn" data-acct-reload>Neu laden</button></div>';
    const list = (v.accounts || []).filter(a => a.installed && ACC_NAME[a.provider]);
    if (!list.length) return '<div class="row"><div class="lbl">Keine Konten<small>Claude Code, Codex, Antigravity und die GitHub CLI sind auf diesem Server nicht installiert.</small></div></div>';
    return list.map(acctRowHTML).join("") +
      '<div class="row col"><small>Gilt für alle Agents auf diesem Server. Laufende Agents nutzen ein neues Konto erst nach einem Neustart.</small></div>';
  }
  function acctRowHTML(a) {
    const p = a.provider, l = accLogin(p), live = accLive(p), busy = integ.acct.busy === p;
    const swap = '<button type="button" class="btn" data-acct-login="' + p + '"' + (busy ? " disabled" : "") + '>Wechseln</button>';
    const who = a.loggedIn ? '<small><span>Angemeldet als</span> <b data-noi18n>' + esc(a.account || "?") + '</b></small>' : '<small>Nicht angemeldet</small>';
    const btns = live ? '<button type="button" class="btn" data-acct-cancel="' + p + '">Abbrechen</button>'
      : '<div class="btnrow">' + (a.loggedIn
        ? swap + '<button type="button" class="btn" data-acct-logout="' + p + '"' + (busy ? " disabled" : "") + '>' + (busy ? "Melde ab …" : "Abmelden") + '</button>'
        : '<button type="button" class="btn primary" data-acct-login="' + p + '">Anmelden</button>') + '</div>';
    let more = "";
    if (live) more = '<div class="row col" data-acct-flow="' + p + '">' + acctFlowHTML(p, l, a) + '</div>';
    else if (l && l.state === "failed") more = '<div class="row col" role="alert"><small><b>Anmeldung nicht gelungen</b></small><small data-noi18n>' + esc(l.error || "") + '</small></div>';
    const old = (p === "claude" || p === "codex") && H.oldAcctHTML ? H.oldAcctHTML(p) : "";
    return '<div class="row" data-acct="' + p + '"><div class="lbl">' + ACC_NAME[p] + who + '</div>' + btns + '</div>' + more + (old ? '<div class="row col">' + old + '</div>' : "");
  }
  function acctFlowHTML(p, l, a) {
    // GitHub hält danach zwei Konten; das bisherige entfernt der Server nur hier, sein Token bei GitHub bleibt gültig
    const ghNote = p === "gh" && a.loggedIn && a.account ? '<small data-acct-ghnote>' + esc(T("Meldest du dich mit einem anderen Konto an, wird {who} danach nur von diesem Server entfernt. Sein Schlüssel bleibt bei GitHub gültig.", { who: a.account })) + '</small>' : "";
    const agyNote = p === "agy" && a.loggedIn === false && l.swap ? '<small>Brichst du ab, bleibt das bisherige Konto angemeldet.</small>' : "";
    return acctStepHTML(p, l) + ghNote + agyNote;
  }
  function acctStepHTML(p, l) {
    if (l.state === "starting") return '<small>Anmeldung wird vorbereitet …</small>';
    if (l.state === "verifying") return '<small>Code wird geprüft …</small>';
    const open = l.url ? '<a class="btn primary" href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">Anmeldeseite öffnen</a>' : "";
    if (l.needsCode) {
      return '<small>' + esc(T("Melde dich mit deinem {name}-Konto an und erlaube den Zugriff.", { name: ACC_NAME[p] })) + ' ' + esc(T("{name} zeigt danach einen Code an. Kopiere ihn und füge ihn hier ein.", { name: ACC_NAME[p] })) + '</small>' +
        '<div class="btnrow">' + open + '</div>' +
        field("acctCode-" + p, "Code von der Anmeldeseite", "", ' placeholder="Code einfügen" data-acct-code="' + p + '"') +
        '<div class="btnrow"><button type="button" class="btn primary" data-acct-submit="' + p + '">Bestätigen</button></div>';
    }
    return '<small>Kopiere den Einmalcode, öffne die Anmeldeseite und gib ihn dort ein.</small>' +
      '<div class="btnrow"><code class="acctcode" data-noi18n>' + esc(l.code || "") + '</code><button type="button" class="btn" data-acct-copy="' + p + '">Kopieren</button>' + open + '</div>' +
      '<small>Warte auf deine Bestätigung …</small>';
  }
  const paintAcct = fresh => paintGroup("acctGroup", acctSetHTML, fresh);
  function loadAcct() {
    return API.get("/api/settings/accounts").then(v => { integ.acct = { accounts: v.accounts || [], logins: v.logins || {} }; })
      .catch(e => { integ.acct = { error: e.message || "Fehler" }; })
      .then(() => { paintAcct(); acctPoll(); });
  }
  // Solange eine Anmeldung läuft: ihren Stand abfragen; fertig heißt Konten neu laden
  function acctPoll() {
    clearTimeout(accTimer);
    const live = Object.keys(ACC_NAME).filter(accLive);
    if (!live.length) return;
    accTimer = setTimeout(async () => {
      if (!$("#acctGroup")) return;
      let done = null;
      for (const p of live) {
        try {
          const l = await API.get("/api/setup/login/" + p);
          if (!integ.acct || !integ.acct.logins) return;
          integ.acct.logins[p] = l;
          if (l && l.state === "done") done = { p, who: l.account };
        } catch (_) {}
      }
      if (done) {
        integ.acct.logins[done.p] = null;
        toast(done.who ? T("Angemeldet als {who}", { who: done.who }) : T("{name} ist angemeldet", { name: ACC_NAME[done.p] }));
        return loadAcct();
      }
      paintAcct(); acctPoll();
    }, POLL());
  }
  function acctStart(p) {
    integ.acct.logins[p] = { provider: p, state: "starting" };
    paintAcct();
    API.post("/api/setup/login/" + p).then(l => { integ.acct.logins[p] = l; }).catch(e => { integ.acct.logins[p] = null; toast(e.message); })
      .then(() => { paintAcct(); acctPoll(); });
  }
  function acctSubmit(p) {
    const inp = $("#acctCode-" + p), code = inp ? inp.value.trim() : "";
    if (!code) { toast("Code fehlt"); if (inp) inp.focus(); return; }
    API.post("/api/setup/login/" + p + "/code", { code }).then(l => { integ.acct.logins[p] = l; }).catch(e => toast(e.message))
      .then(() => { paintAcct(true); acctPoll(); });
  }
  function acctLogout(p) {
    const name = ACC_NAME[p];
    const go = revoke => {
      integ.acct.busy = p; paintAcct();
      API.post("/api/settings/accounts/" + p + "/logout", { revoke }).then(() => toast(revoke ? "Von GitHub abgemeldet, Schlüssel ungültig gemacht" : T("Von {name} abgemeldet", { name }))).catch(e => toast(e.message))
        .then(() => { if (integ.acct) integ.acct.busy = null; return loadAcct(); });
    };
    // GitHub: wahlweise nur hier oder auch bei GitHub (gh widerruft dann den Token, Kopien woanders werden ungültig)
    if (p === "gh") {
      confirmSheet("Von GitHub abmelden?", "git push, die PR-Anzeige und Pull Requests durch Agents gehen erst nach einer neuen Anmeldung wieder. „Nur auf diesem Server“ entfernt das Konto hier, sein Schlüssel bleibt bei GitHub gültig. „Schlüssel ungültig machen“ sperrt ihn auch bei GitHub, Kopien davon an anderen Stellen funktionieren dann nicht mehr.", [
        { l: "Nur auf diesem Server abmelden", kind: "primary", act: () => go(false) },
        { l: "Abmelden und Schlüssel ungültig machen", kind: "danger", act: () => go(true) },
        { l: "Abbrechen" }]);
      return;
    }
    confirmSheet(T("Von {name} abmelden?", { name }), T("Laufende {name}-Agents verlieren den Zugang, neue starten erst wieder mit einem angemeldeten Konto.", { name }), [
      { l: "Abmelden", kind: "danger", act: () => go(false) },
      { l: "Abbrechen" }]);
  }
  function acctClick(t) {
    const d = t.dataset;
    if (d.acctLogin) { acctStart(d.acctLogin); return true; }
    if (d.acctCancel) {
      const p = d.acctCancel; integ.acct.logins[p] = null; clearTimeout(accTimer);
      API.del("/api/setup/login/" + p).catch(() => {}).then(() => { paintAcct(); acctPoll(); });
      return true;
    }
    if (d.acctSubmit) { acctSubmit(d.acctSubmit); return true; }
    if (d.acctCopy) { const l = accLogin(d.acctCopy); if (l && l.code) copyText(l.code, "Kopiert"); return true; }
    if (d.acctLogout) { acctLogout(d.acctLogout); return true; }
    if (t.hasAttribute("data-acct-reload")) { integ.acct = null; paintAcct(); loadAcct(); return true; }
    return false;
  }
  // Claude Code fragt in einem neuen Ordner „Diesem Ordner vertrauen?“; auf Wunsch beantwortet der Server das selbst
  // Für alle Geräte, ohne Angabe aus
  const briefSetHTML = () => sw("brief", "Zusammenfassung über der Liste", "Zeigt oben in der Liste, was seit dem letzten „Gelesen“ passiert ist. Gilt auf allen Geräten.", H.settings.brief === true);
  const trustSetHTML = () => sw("autoTrust", "Ordner-Vertrauen selbst bestätigen", "Beantwortet die Frage von Claude Code „Diesem Ordner vertrauen?“ automatisch. Aus ist sicherer: die Frage schützt vor Hooks und MCP-Servern aus fremden Repos.", !!H.settings.autoTrust);
  const SLEEP_OPTS = [[0, "Nie"], [2, "2 Std"], [6, "6 Std"], [12, "12 Std"], [24, "1 Tag"], [48, "2 Tage"]];
  function sleepSetHTML() {
    const n = sleepers().length;
    return '<div class="row col"><div class="lbl">Untätige Agents schlafen legen nach<small>Beendet den Agent, wenn so lange keine Nachricht kam (je Agent etwa 300 MB). Arbeitende bleiben. Sie bleiben ausgegraut in der Liste, Tippen weckt sie auf' + (n ? " (gerade " + n + " schlafend)" : "") + '.</small></div>' +
      '<div class="chips">' + SLEEP_OPTS.map(([h, l]) => '<button type="button" data-sleep-hours="' + h + '" aria-pressed="' + ((H.settings.sleepHours ?? 12) === h) + '">' + l + '</button>').join("") + '</div></div>';
  }
  // Leitagent (Schalter „Leitung“ im Startdialog): höchstens so viele Teilaufgaben je Vorhaben. Wert und erlaubte Werte
  // kommen vom Server (GET /api/missions), gespeichert wird mit PUT /api/missions/limit
  function leadSetHTML() {
    const v = integ.lead;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    return '<div class="row col"><div class="lbl">Teilagents je Vorhaben<small>So viele Teilaufgaben darf ein Leitagent in einem Vorhaben planen und starten. Seine Teilagents zählen zusätzlich zur Grenze laufender Agents der Fernsteuerung.</small></div>' +
      '<div class="chips">' + v.limits.map(n => '<button type="button" data-lead-limit="' + n + '" aria-pressed="' + (v.limit === n) + '">' + n + '</button>').join("") + '</div></div>';
  }
  // Einstellungen der Spracheingabe und der Browser-Integration: vom Server geladen, Gruppen werden einzeln neu gezeichnet
  const integ = { every: null, lead: null, mcps: null, ocep: null, mcp: null, acct: null, opt: null, doctor: null, voice: null, browser: null, tts: null, tg: null, store: null, disk: null, feat: null, ai: null, mail: null, mailSec: null, sec: null, secTotp: null };
  // Funktionen an- und abschalten, wie im Installationsassistenten. Was nicht installiert ist, bleibt grau mit Hinweis.
  function featSetHTML() {
    const v = integ.feat;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const f = v.features, a = v.avail, INST = "nicht installiert, einrichten mit install.sh";
    const row = (key, label, sub, on, can) => '<div class="row"><div class="lbl">' + label + (sub ? '<small>' + esc(sub) + '</small>' : "") + '</div><button type="button" class="switch" role="switch" data-feat="' + key + '" aria-checked="' + !!on + '" aria-label="' + esc(label) + '"' + (can ? "" : " disabled") + '></button></div>';
    const kind = (k, label, sub) => row("kind:" + k, label, a[k] ? sub : INST, f.kinds.includes(k), a[k] || f.kinds.includes(k));
    return '<div class="row"><div class="lbl">Einrichtungsassistent<small>Konten von Claude, Codex, Antigravity und GitHub anmelden</small></div><button type="button" class="btn" data-setup-open>Öffnen</button></div>' +
      kind("claude", "Claude Code", "Agent mit Claude-Abo") +
      kind("codex", "Codex", "Agent mit ChatGPT-Abo" + (v.docker ? " · Sandbox: Container" : "")) +
      (f.kinds.includes("codex") ? (v.codexContainer
        ? row("codexFullAccess", "Codex mit vollem Zugriff", "im Container immer an, die Grenze ist der Container selbst", true, false)
        : row("codexFullAccess", "Codex mit vollem Zugriff", "startet und setzt Sitzungen fort mit --sandbox danger-full-access, ohne Sandbox", f.codexFullAccess, true)) : "") +
      kind("agy", "Antigravity", "Agent mit Google-Konto (Antigravity CLI, Gemini 4)") +
      kind("opencode", "OpenCode", "Agent mit eigenen Modellen, lokal oder in der Cloud") +
      (v.docker ? browserRow(v, row) : row("browser", "Browser-Tab", a.browser ? "Chrome der Agents ansehen und bedienen" : "nicht eingerichtet, einrichten mit install.sh", f.browser && a.browser, a.browser)) +
      row("telegram", "Telegram", "Für Aufträge, PR-Wächter und Tagesrückblick. Einrichten unter Verbindungen", f.telegram, true) +
      row("mail", "E-Mail für Aufträge", a.smtp ? "Versand aus der App über deinen Mailserver (unter Verbindungen, E-Mail)" : a.mailMcp ? "kein Mailserver eingerichtet, der Agent schickt über sein Mail-Werkzeug" : "unter Verbindungen bei E-Mail einen Mailserver eintragen", f.mail, true) +
      row("assistant", "Persönlicher Assistent", a.assistant ? (f.assistant ? "Sprechen über den eigenen Knopf in der Leiste, verwalten im Bereich Assistent" : "Gespräch mit Gesicht und Stimme, Spracherkennung und Stimme laufen auf deinem eigenen Rechner") : "noch nicht eingerichtet, siehe docs/configuration.md", f.assistant && a.assistant, a.assistant) +
      (H.waSetHTML ? '<div class="row"><div class="lbl">WhatsApp<small>Agents lesen Chats und schreiben Entwürfe, gesendet wird nur mit deiner Freigabe. Einschalten und koppeln unter Verbindungen</small></div><button type="button" class="btn" data-wa-settings>Öffnen</button></div>' : "") +
      row("search", "Suche in allen Verläufen", a.rg ? "über ripgrep" : "ripgrep fehlt", f.search, a.rg || f.search) +
      row("gh", "Pull Requests und CI", a.gh ? "über die GitHub CLI" : "GitHub CLI fehlt", f.gh, a.gh || f.gh) +
      '<div class="row"><div class="lbl">PR-Wächter<small>Meldet Pull Requests, die nicht von selbst weiterkommen. Einschalten und einstellen auf seiner Seite</small></div><button type="button" class="btn" data-tab="prwatch">Öffnen</button></div>' +
      row("answers", "Antwortknöpfe", answersSub(v.answers), v.answers.state !== "aus", Object.values(v.answers.agents).some(x => x !== "eigen")) +
      (a.claude && f.kinds.includes("claude") ? row("tips", "Tipps in Claude Code", "Plugin „You should know“ mit „Wusste ich schon“", v.tips, true) : "") +
      (f.kinds.some(k => k === "codex" || k === "agy" || k === "opencode") ? row("agentTips", "Tipps für Codex, Antigravity und opencode", "Karte über dem Eingabefeld, gemerkt auf dem Server", f.agentTips !== false, true) : "") +
      row("usage", "Abo-Anzeige im Kopf", v.usage === "fremd" ? "es gibt schon eine andere Statuszeile in ~/.claude/settings.json" : "Statuszeile in ~/.claude/settings.json", v.usage === "an", v.usage !== "fremd");
  }
  // Docker-Betrieb: der Schalter lädt und startet Chrome über ctl bzw. hält ihn an; Fortschritt aus /api/settings/features
  const B_PHASE = { pull: "Chrome wird heruntergeladen", start: "Chrome wird gestartet", connect: "Agents werden mit dem Browser verbunden", stop: "Browser wird ausgeschaltet" };
  const bBusy = j => !!(j && B_PHASE[j.phase]);
  function browserRow(v, row) {
    const f = v.features, a = v.avail, j = v.browserJob;
    if (bBusy(j)) return '<div class="row"><div class="lbl">Browser für die Agents<small><span>' + B_PHASE[j.phase] + ' …</span>' + (j.phase === "pull" && typeof j.percent === "number" ? ' <span data-noi18n>' + j.percent + ' %</span>' : "") + '</small></div><button type="button" class="switch" role="switch" data-feat="browser" aria-checked="' + !!j.on + '" aria-label="Browser für die Agents" disabled></button></div>';
    const sub = !v.browserX64 ? "Chrome gibt es für Linux nur auf x86_64"
      : !a.browser ? "install.sh erneut ausführen, dann lässt er sich hier einschalten"
      : j && j.phase === "failed" ? "Umschalten ging nicht, bitte erneut versuchen"
      : f.browser ? "Chrome läuft, die Agents können ihn bedienen. Ausschalten behält die Anmeldungen im Browser"
      : "Beim Einschalten lädt die App Chrome herunter (etwa 1,1 GB, auf der Platte rund 4,5 GB) und verbindet ihn mit den Agents";
    return row("browser", "Browser für die Agents", sub, f.browser && a.browser, a.browser && v.browserX64);
  }
  let bPollT = null;
  function browserPower(on) {
    API.post("/api/browser/power", { on }).then(() => { toast(on ? "Browser wird eingerichtet …" : "Browser wird ausgeschaltet …"); browserPoll(); }, e => { toast(e.message); API.get("/api/settings/features").then(v => { integ.feat = v; paintInteg(); }); });
  }
  function browserPoll() {
    clearTimeout(bPollT);
    API.get("/api/settings/features").then(v => {
      integ.feat = v; paintInteg();
      const j = v.browserJob;
      if (bBusy(j)) { bPollT = setTimeout(browserPoll, 1500); return; }
      refreshState();
      if (j && j.phase === "done") toast(j.on ? "Browser läuft" : "Browser ist aus");
      else if (j && j.phase === "failed") toast(j.error || "Das ging nicht");
    }).catch(() => { bPollT = setTimeout(browserPoll, 3000); });
  }
  // Update aus GitHub: Stand, neue Commits, Testergebnis, ein Knopf. Punkt am Tab Einstellungen, wenn es losgehen kann.
  let upd = null, updApplying = false;
  const CI_TXT = { ok: "Tests auf GitHub bestanden", fail: "Tests auf GitHub fehlgeschlagen", pending: "Tests auf GitHub laufen noch", none: "keine Tests auf GitHub", unknown: "Testergebnis unbekannt" };
  function updSetHTML() {
    const u = upd;
    if (!u) return '<div class="row"><div class="lbl">Prüfe …</div></div>';
    const when = u.checkedAt ? I18N.dt(new Date(u.checkedAt), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    const cur = u.current ? u.current.slice(0, 7) : "?";
    const rel = u.channel === "release";
    // Im Kanal Releases zählt die Version; ein Stand ohne Release-Tag heißt Entwicklungsstand
    const inst = rel ? (u.version ? esc(u.version) : T("Entwicklungsstand {sha}", { sha: cur })) : esc(cur) + (u.docker === "image" ? " (Image)" : u.branch ? " (" + esc(u.branch) + ")" : "");
    let h = '<div class="row"><div class="lbl">' + (u.available ? (rel ? "Neue Version verfügbar" : "Neuer Stand verfügbar") : "Aktuell") + '<small>Installiert: ' + inst + (when ? ", geprüft " + esc(when) : "") + '</small></div>' +
      '<button type="button" class="btn" data-upd-check' + (u.busy || updApplying ? " disabled" : "") + '>Prüfen</button></div>';
    const unk = u.state === "unknown", prt = u.state === "prtest";
    // Hinweis des Servers (z. B. Ordner folgt nicht main); im Zustand unbekannt setzt die Oberfläche den Satz selbst, damit er übersetzbar ist
    if (unk) h += '<div class="row"><div class="lbl" data-noi18n>' + esc(T("Der App-Ordner steht auf {x}, Updates gibt es nur auf main", { x: u.branch && u.branch !== "HEAD" ? u.branch : cur })) + '</div></div>';
    else if (u.note) h += '<div class="row"><div class="lbl">' + esc(u.note) + '</div></div>';
    // Letztes Update ließ die App nicht starten, der Server ist zurück auf den vorigen Stand (Satz kommt vom Server)
    if (u.failed) h += '<div class="row updfail"><div class="lbl">Update fehlgeschlagen<small>' + esc(u.failed) + '</small></div><button type="button" class="btn" data-upd-dismiss>Ausblenden</button></div>';
    if (u.error) h += '<div class="row"><div class="lbl">Prüfen ging nicht<small>' + esc(u.error) + '</small></div></div>';
    if (u.docker === "dev") h += '<div class="row"><div class="lbl">Entwicklungsmodus<small>Die App läuft aus dem eingehängten Quellordner, aktualisiert wird dort über git.</small></div></div>';
    else if (unk) { /* kein Update, nur der Hinweis oben */ }
    else if (prt) {
      // Neuer Stand des getesteten PRs; geschlossen oder gemergt meldet das Banner
      if (u.available && u.pr && u.pr.state === "open") h += '<div class="row col"><div class="lbl" data-noi18n>' + esc(T("Update für PR #{n}", { n: u.pr.number })) + '<small>' + (u.behind === 1 ? "1 neuer Commit" : u.behind + " neue Commits") + '</small></div>' +
        (u.blocker ? '<div class="hint">' + esc(u.blocker) + '</div>' : "") +
        '<button type="button" class="btn primary" data-upd-apply' + (u.blocker || u.busy || updApplying ? " disabled" : "") + '>' + (u.busy || updApplying ? "Aktualisiere …" : "Jetzt aktualisieren") + '</button></div>';
    }
    else if (rel && u.available && u.release) {
      const r = u.release, date = r.at ? I18N.date(new Date(r.at), { day: "2-digit", month: "2-digit", year: "numeric" }) : "";
      h += '<div class="row col"><div class="lbl" data-noi18n>' + esc(T("Version {v}", { v: r.tag })) + '<small>' + esc(date) + (webUrl(r.url) ? ' · <a href="' + esc(webUrl(r.url)) + '" target="_blank" rel="noopener">' + esc(T("Auf GitHub ansehen")) + '</a>' : "") + '</small></div>' +
        (relNotes(r.notes) ? '<div class="relnotes msg-text">' + mdText(relNotes(String(r.notes).slice(0, 6000))) + '</div>' : "") +
        (u.blocker ? '<div class="hint">' + esc(u.blocker) + '</div>' : "") +
        '<button type="button" class="btn primary" data-upd-apply' + (u.blocker || u.busy || updApplying ? " disabled" : "") + '>' + (u.busy || updApplying ? "Aktualisiere …" : "Jetzt aktualisieren") + '</button></div>';
    }
    else if (rel && u.blocker && (u.newer || !u.release)) h += '<div class="row"><div class="lbl">' + esc(u.blocker) + '</div></div>';
    else if (u.available) {
      h += '<div class="row col"><div class="lbl">' + u.behind + (u.behind === 1 ? " neuer Commit" : " neue Commits") + '<small>' +
        (webUrl(u.ciUrl) ? '<a href="' + esc(webUrl(u.ciUrl)) + '" target="_blank" rel="noopener">' + esc(CI_TXT[u.ci] || "") + '</a>' : esc(CI_TXT[u.ci] || "")) + '</small></div>' +
        '<ul class="updlist">' + (u.commits || []).slice(0, 8).map(c => '<li><code>' + esc(c.sha.slice(0, 7)) + '</code> ' + esc(c.subject) + '</li>').join("") + ((u.commits || []).length > 8 ? '<li>…</li>' : "") + '</ul>' +
        (u.blocker ? '<div class="hint">' + esc(u.blocker) + '</div>' : "") +
        '<button type="button" class="btn primary" data-upd-apply' + (u.blocker || u.busy || updApplying ? " disabled" : "") + '>' + (u.busy || updApplying ? "Aktualisiere …" : "Jetzt aktualisieren") + '</button></div>';
    }
    // Alle Versionen: Änderungen nachlesen, eine bestimmte (auch ältere) installieren
    if (rel && u.docker !== "dev" && !unk && !prt) h += '<div class="row"><div class="lbl">Alle Versionen<small>Änderungen jeder Version nachlesen oder zu einer älteren zurückkehren</small></div><button type="button" class="btn" data-rel-open>Anzeigen</button></div>';
    // Im Container: herdr und die Werkzeuge der Agents neu starten (beendet alle Sitzungen, herdr stellt sie wieder her)
    if (u.docker && u.ctl) h += '<div class="row"><div class="lbl">Agents neu starten<small>Startet herdr neu, die Sitzungen kommen danach wieder. Geht nur, wenn kein Agent arbeitet.</small></div><button type="button" class="btn" data-agents-restart>Neu starten</button></div>';
    else if (u.docker) h += '<div class="row"><div class="lbl">Steuerdienst läuft nicht<small>Update und Neustarts gehen erst, wenn der Dienst ctl läuft (docker compose up -d).</small></div></div>';
    return h;
  }
  // PR testen (nur mit Berechtigung, ohne Docker): Liste der offenen PRs, Wechsel mit Bestätigung, Zurück zu Production
  let prt = null;
  const PR_CI = { ok: "Tests grün", pending: "Tests laufen", fail: "Tests rot", none: "keine Tests", unknown: "Testergebnis unbekannt" };
  function prSetHTML() {
    const u = upd || {};
    if (u.docker) return "";
    const allowed = !!(prt && prt.allowed);
    const active = u.state === "prtest" && u.pr ? u.pr.number : null;
    // Zurück geht auch ohne Berechtigung, solange ein Marker da ist (Server prüft dann nicht gh)
    const leave = active != null || (u.state === "unknown" && !!u.pr) || (u.state === "unknown" && allowed);
    if (!allowed && !leave) return "";
    const busy = !!(u.busy || updApplying);
    const lock = u.lock || (prt && prt.lock);
    let h = '<div class="gh">PR testen</div><div class="group">';
    if (allowed && lock) h += '<div class="row"><div class="lbl">' + esc(lock) + '</div></div>';
    else if (allowed && prt.guard === false) h += '<div class="row"><div class="lbl">Der Wächter ist nicht eingerichtet. install-legacy.sh erneut ausführen.</div></div>';
    if (leave) h += '<div class="row prrow active"><div class="lbl" data-noi18n>' + esc(prBannerText()) + '</div>' +
      '<button type="button" class="btn" data-pr-leave' + (busy ? " disabled" : "") + '>' + T("Zurück zu Production") + '</button></div>';
    if (allowed && !lock) {
      const prs = prt.prs || [];
      if (!prs.length && active == null) h += '<div class="row"><div class="lbl">Keine offenen PRs</div></div>';
      for (const p of prs) {
        const can = p.ci === "ok" && !p.tooOld && prt.guard !== false && !busy && p.number !== active;
        h += '<div class="row prrow" data-pr-row="' + p.number + '"><div class="lbl" data-noi18n>' + esc("#" + p.number + " " + p.title) +
          '<small>' + esc(p.author) + (p.fork ? " (Fork)" : "") + ' · ' + esc(T(PR_CI[p.ci] || PR_CI.unknown)) + '</small>' +
          (p.foreign ? '<small class="prwarn">' + esc(T("Fremder Code: läuft mit deinen Anmeldungen (Claude, GitHub, Telegram …)")) + '</small>' : "") +
          (p.tooOld ? '<small class="prwarn">' + esc(T("Zu alt zum Testen, erst auf main aktualisieren")) + '</small>' : "") + '</div>' +
          '<button type="button" class="btn' + (p.number === active ? "" : " primary") + '" data-pr-switch="' + p.number + '" data-sha="' + esc(p.sha) + '"' + (can ? "" : " disabled") + '>' + (p.number === active ? "Aktiv" : "Testen") + '</button></div>';
      }
    }
    return h + '</div>';
  }
  function prBannerText() {
    const u = upd;
    if (!u || u.docker) return "";
    if (u.state === "unknown") return T("App-Ordner nicht auf Production");
    if (u.state !== "prtest" || !u.pr) return "";
    if (u.pr.state === "closed") return T("PR #{n} ist geschlossen", { n: u.pr.number });
    if (u.pr.state === "merged") return T("PR #{n} ist gemergt", { n: u.pr.number });
    return T("Testversion: PR #{n} {title}", { n: u.pr.number, title: u.pr.title || "" });
  }
  function paintPr() {
    const w = $("#prWrap"); if (w) w.innerHTML = prSetHTML();
    const b = $("#prBanner"), t = prBannerText();
    if (b) { b.hidden = !t; $("#prBannerText").textContent = t; app.classList.toggle("has-prbanner", !!t); }
  }
  function loadPr() { API.get("/api/prtest").then(v => { prt = v; paintPr(); prPoll(); }).catch(() => { prt = null; paintPr(); }); }
  // Die Liste lädt beim Öffnen der Einstellungen neu. Laufen bei einem PR noch Tests, fragt sie alle 30 s nach,
  // solange die Einstellungen offen und die Seite sichtbar ist; so wird "Testen" frei, sobald die CI grün ist.
  let prTimer = null;
  function prPoll() {
    clearTimeout(prTimer); prTimer = null;
    if (state.tab !== "settings" || document.hidden || !prt || !prt.allowed) return;
    if (!(prt.prs || []).some(p => p.ci === "pending")) return;
    prTimer = setTimeout(() => { prTimer = null; if (state.tab === "settings" && !document.hidden) loadPr(); }, window.HERDR_PR_POLL || 30000);
  }
  function setUpd(v) {
    upd = v;
    if (v && v.boot && bootSeen == null) bootSeen = v.boot;
    const ready = !!(v && v.available && !v.blocker);
    document.querySelectorAll('[data-tab="settings"]').forEach(b => b.classList.toggle("upd", ready));
    const g = $("#updGroup"); if (g) g.innerHTML = updSetHTML();
    paintPr(); reSearch();
    prAlive();
    updCard();
  }
  // Hinweiskarte unten (Handy über der Leiste, Rechner unten rechts), ohne in die Einstellungen zu müssen:
  // 1. neue Version verfügbar: einmal je Version und Gerät, „Später“ merkt sich die Version
  // 2. ein anderes Gerät hat aktualisiert, diese Seite zeigt noch den alten Stand: neu laden
  // 3. nach einem Update (auch von einem anderen Gerät aus): einmal je Version und Gerät „Aktualisiert auf …“ mit
  //    „Was ist neu“, das den Changelog an der neuen Version öffnet. Gemerkt wird die zuletzt gesehene Version;
  //    die erste Seite auf einem Gerät und ein Rücksprung auf eine ältere Version merken sich still die laufende.
  let verSeen = null, cardKey = "", newsTag = "";
  const UPD_SKIP = "herdr-upd-skip", VER_SEEN = "herdr-ver-seen";
  function newsInit(u) {
    if (u.channel !== "release" || !verNum(verSeen)) return;
    let seen = ""; try { seen = localStorage.getItem(VER_SEEN) || ""; } catch (_) {}
    if (verNum(seen) && cmpVer(verSeen, seen) > 0) { newsTag = verSeen; return; }
    if (seen !== verSeen) newsSeen(verSeen);
  }
  function newsSeen(v) { try { localStorage.setItem(VER_SEEN, v); } catch (_) {} }
  function updCard() {
    const u = upd; if (!u) return;
    if (u.version && verSeen == null) { verSeen = u.version; newsInit(u); }
    let k = "", html = "";
    if (u.version && verSeen && u.version !== verSeen && !updApplying) {
      k = "reload:" + u.version;
      html = cardHTML("reload", T("App wurde aktualisiert"), T("Version {v} läuft jetzt. Lade neu, um sie zu nutzen.", { v: u.version }),
        '<button type="button" class="btn primary" data-updc="reload">' + esc(T("Neu laden")) + '</button>');
    } else if (newsTag && !updApplying) {
      k = "news:" + newsTag;
      html = cardHTML("news", T("Aktualisiert auf {v}", { v: newsTag }), T("Sieh dir an, was sich geändert hat."),
        '<button type="button" class="btn primary" data-updc="news">' + esc(T("Was ist neu")) + '</button>');
    } else if (u.channel === "release" && u.available && u.release && !u.blocker && u.state !== "prtest" && u.state !== "unknown" && u.docker !== "dev") {
      const tag = u.release.tag;
      let skip = ""; try { skip = localStorage.getItem(UPD_SKIP) || ""; } catch (_) {}
      if (skip !== tag || updApplying) {
        k = "avail:" + tag + ":" + (u.busy || updApplying ? 1 : 0);
        const busy = u.busy || updApplying;
        html = cardHTML("avail", T("Neue Version verfügbar"), T("{neu} ist bereit, installiert ist {alt}.", { neu: tag, alt: u.version || (u.current || "").slice(0, 7) }),
          (busy ? "" : '<button type="button" class="btn" data-updc="details">'  + esc(T("Was ist neu")) + '</button>') +
          '<button type="button" class="btn primary" data-updc="apply"' + (busy ? " disabled" : "") + '>' + esc(busy ? T("Aktualisiere …") : T("Jetzt aktualisieren")) + '</button>');
      }
    }
    if (k === cardKey) return;
    cardKey = k;
    let el = document.getElementById("updCard");
    if (!html) { if (el) { el.classList.remove("show"); setTimeout(() => { if (!cardKey && el.parentNode) el.remove(); }, 250); } return; }
    if (!el) {
      el = document.createElement("div"); el.id = "updCard"; el.className = "updcard"; el.setAttribute("role", "dialog"); el.setAttribute("aria-live", "polite");
      el.addEventListener("click", updCardClick);
      document.body.appendChild(el);
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("show")));
    }
    el.innerHTML = html; el.setAttribute("aria-label", el.querySelector("b").textContent);
  }
  function cardHTML(kind, title, sub, btns) {
    const icon = kind === "reload"
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>'
      : kind === "news"
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.2 5.3L20 9l-4.4 3.8L17 18.5 12 15.6 7 18.5l1.4-5.7L4 9l5.8-.7z"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>';
    return '<div class="updc-ic ' + kind + '" aria-hidden="true">' + icon + '</div><div class="updc-tx"><b>' + esc(title) + '</b><span data-noi18n>' + esc(sub) + '</span></div>' +
      (kind === "avail" ? '<button type="button" class="updc-x" data-updc="later" aria-label="' + esc(T("Später")) + '" title="' + esc(T("Später")) + '">×</button>' : "") +
      (kind === "news" ? '<button type="button" class="updc-x" data-updc="seen" aria-label="' + esc(T("Schließen")) + '" title="' + esc(T("Schließen")) + '">×</button>' : "") +
      '<div class="updc-btns">' + btns + '</div>';
  }
  function updCardClick(e) {
    const b = e.target.closest("[data-updc]"); if (!b || b.disabled) return;
    const a = b.dataset.updc;
    if (a === "reload") { location.reload(); return; }
    if (a === "later") { try { localStorage.setItem(UPD_SKIP, upd.release.tag); } catch (_) {} cardKey = "-"; updCard(); return; }
    // Was ist neu: Changelog öffnen, an der angebotenen (details) bzw. gerade installierten Version (news)
    if (a === "details") { if (upd && upd.release) relOpen(upd.release.tag); return; }
    if (a === "news" || a === "seen") {
      const tag = newsTag; newsSeen(tag); newsTag = ""; cardKey = "-"; updCard();
      if (a === "news") relOpen(tag);
      return;
    }
    if (a === "apply") { applyUpd(); updCard(); }
  }
  function loadUpd() { API.get("/api/update").then(v => { setUpd(v); if (!v.docker) loadPr(); }).catch(() => {}); }
  // Im PR-Test: einmal melden, dass die Oberfläche fertig geladen hat (erste Darstellung da und /api/update sagt prtest).
  // Erst damit und nach einer Minute Laufzeit gilt der PR als gesund; sonst setzt der Wächter nach 3 Minuten zurück.
  // Nur eine Seite, die vom laufenden Serverprozess geladen wurde, meldet: ein alter Tab sieht nach dem Neustart
  // eine andere Startkennung (boot) als beim Laden und schweigt.
  let aliveSent = false, bootSeen = null;
  function prAlive() {
    if (aliveSent || !H.loaded || !upd || upd.state !== "prtest" || !upd.boot || upd.boot !== bootSeen) return;
    aliveSent = true;
    API.post("/api/prtest/alive", { boot: upd.boot }).catch(() => { aliveSent = false; });
  }
  // Fortschritt wie beim Update: Anfrage, Neustart abwarten, Seite neu laden
  // foreign: lehnt der Server einen fremden PR ohne Bestätigung ab (foreignPr), fragt die Oberfläche nach und ruft foreign(n)
  async function restartFlow(call, busyText, doneText, failText, foreign) {
    if (updApplying) return;
    updApplying = true; setUpd(upd); toast(busyText);
    try {
      await call();
      toast(doneText);
      // Warten, bis der neue Stand antwortet, dann neu laden
      const t0 = Date.now();
      await new Promise(r => setTimeout(r, 2500));
      while (Date.now() - t0 < 90000) {
        try { const h = await fetch("/api/health", { cache: "no-store" }); if (h.ok) break; } catch (_) {}
        await new Promise(r => setTimeout(r, 1000));
      }
      location.reload();
    } catch (e) {
      updApplying = false;
      const n = e && e.data && e.data.foreignPr;
      if (n && foreign) { loadUpd(); prForeign(n, () => foreign(n)); return; }
      toast(e.message || failText); loadUpd();
    }
  }
  // Im PR-Test heißt Update: neuer Stand desselben PRs. Bei einem fremden PR fragt der Server erneut nach der Bestätigung.
  const applyUpd = (confirmForeign) => restartFlow(() => API.post("/api/update/apply", confirmForeign ? { confirmForeign } : {}), "Aktualisiere, das dauert etwas …", "Aktualisiert, die App startet neu …", "Update ging nicht",
    confirmForeign ? null : n => applyUpd(n));
  // Fremder PR (Autor ohne Schreibrecht oder Fork): deutlich warnen, die PR-Nummer abtippen lassen
  function prForeign(n, go) {
    confirmSheet(T("Fremden PR #{n} testen?", { n }),
      T("Achtung: PR #{n} stammt von jemandem ohne Schreibrecht oder aus einem Fork. Sein Code liefe mit deinen Anmeldungen (Claude, GitHub, Telegram …) und könnte sie missbrauchen. Nur testen, wenn du den Code gelesen hast. Zur Bestätigung die PR-Nummer eintippen.", { n }),
      [{ l: "Fremden Code testen", kind: "danger", match: String(n), act: go }, { l: "Abbrechen" }],
      { input: { label: "PR-Nummer", mode: "numeric" }, mismatch: T("Die PR-Nummer stimmt nicht") });
  }
  // Fenster Versionen (Changelog): alle Releases untereinander, neueste oben, je Version Überschrift mit Nummer und Datum,
  // darunter die Änderungen und ein Knopf. Die installierte Version ist hervorgehoben. Der Server liefert Seiten zu 30
  // Versionen; ältere lädt die Liste nach, wenn ihr Ende in Sichtweite kommt (oder per Knopf), statt alle auf einmal
  // zu holen und zu zeichnen. relOpen(tag) springt zu einer Version (Was ist neu) und lädt dafür nötige Seiten nach.
  let rels = null, relJump = "", relIO = null;
  const REL_SEEK = 10;
  const verNum = v => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || "")); return m ? m.slice(1).map(Number) : null; };
  function cmpVer(a, b) {
    const x = verNum(a), y = verNum(b); if (!x || !y) return 0;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  }
  // Release-Notes für den Changelog: GitHubs Standardtext aufgeräumt. Ohne „What's Changed“ und „Full Changelog“,
  // Punkte als •, „… by @x in …/pull/187“ wird „… (#187)“, Überschriften fett (mdText kennt keine Überschriften/Listen).
  function relNotes(s) {
    const out = [];
    for (let l of String(s || "").slice(0, 12000).replace(/\r/g, "").split("\n")) {
      if (/^#{1,6}\s*what'?s changed\s*$/i.test(l.trim()) || /^\*\*full changelog\*\*:/i.test(l.trim())) continue;
      l = l.replace(/\s+by @[\w-]+(\[bot\])? in https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)\s*$/, " (#$2)");
      const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(l);
      if (h) l = "**" + h[1] + "**";
      l = l.replace(/^(\s*)[*-]\s+/, "$1• ");
      if (!l.trim() && (!out.length || !out[out.length - 1].trim())) continue;
      out.push(l);
    }
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out.join("\n");
  }
  const relCan = () => { const u = upd; return !!(u && u.state === "production" && u.channel === "release" && u.docker !== "dev" && !(u.docker && !u.ctl) && !u.busy && !updApplying); };
  // Änderungen einer Version: Punkte (•) als echte Liste mit hängendem Einzug, der Rest als Text
  function relNotesHTML(s) {
    const t = relNotes(s);
    if (!t) return '<p class="relnone">' + esc(T("Keine Änderungen beschrieben")) + '</p>';
    let h = "", txt = [], ul = [];
    const flush = () => {
      if (txt.length) { h += mdText(txt.join("\n")); txt = []; }
      if (ul.length) { h += '<ul class="relul">' + ul.map(x => '<li>' + mdText(x) + '</li>').join("") + '</ul>'; ul = []; }
    };
    for (const l of t.split("\n")) {
      const m = /^\s*• (.*)$/.exec(l);
      if (m) { if (txt.length) flush(); ul.push(m[1]); } else { if (ul.length) flush(); txt.push(l); }
    }
    flush();
    return h;
  }
  // Eine Version als Karte: Nummer, Datum und Marke oben, darunter die Änderungen, unten GitHub-Link und Knopf
  function relItemHTML(r, i, can) {
    const cur = rels.version, date = r.at ? I18N.date(new Date(r.at), { day: "2-digit", month: "2-digit", year: "numeric" }) : "";
    const here = r.tag === cur, older = !!cur && cmpVer(r.tag, cur) < 0, jump = !!relJump && r.tag === relJump && !here;
    const gh = webUrl(r.url) ? '<a class="relgh" href="' + esc(webUrl(r.url)) + '" target="_blank" rel="noopener">' + esc(T("Auf GitHub ansehen")) + '</a>' : "";
    const btn = here ? "" : '<button type="button" class="btn small' + (older ? "" : " primary") + '" data-rel-install="' + esc(r.tag) + '" data-older="' + (older ? 1 : 0) + '"' + (can ? "" : " disabled") + '>' +
      esc(older ? T("Zu {v} zurück", { v: r.tag }) : T("{v} installieren", { v: r.tag })) + '</button>';
    return '<section class="relitem' + (here ? " cur" : "") + (jump ? " jump" : "") + '" data-rel-tag="' + esc(r.tag) + '"' + (here ? ' aria-current="true"' : "") + '>' +
      '<h3 class="relhead" data-noi18n><b>' + esc(r.tag) + '</b>' + (date ? '<small>' + esc(date) + '</small>' : "") +
      (here ? '<span class="relbadge relcur">' + esc(T("Installiert")) + '</span>' : i === 0 ? '<span class="relbadge relnew">' + esc(T("Neueste")) + '</span>' : "") + '</h3>' +
      '<div class="relnotes msg-text">' + relNotesHTML(r.notes) + '</div>' +
      (gh || btn ? '<div class="relfoot">' + gh + btn + '</div>' : "") + '</section>';
  }
  // Ende der Liste: Knopf zum Nachladen (zugleich Beobachtungspunkt fürs automatische Nachladen) oder Fehler
  function relMoreHTML() {
    if (!rels || !rels.more) return "";
    if (rels.moreErr) return '<div class="relmore" data-rel-end><div class="hint" data-noi18n>' + esc(rels.moreErr) + '</div><button type="button" class="btn" data-rel-more>' + esc(T("Erneut versuchen")) + '</button></div>';
    return '<div class="relmore" data-rel-end><button type="button" class="btn" data-rel-more' + (rels.loading ? " disabled" : "") + '>' + esc(rels.loading ? T("Lade …") : T("Ältere Versionen laden")) + '</button></div>';
  }
  function relSheetHTML() {
    const head = '<div class="sheet-wrap" data-close><div class="sheet gutter relsheet" role="dialog" aria-label="' + esc(T("Versionen")) + '"><div class="grab"></div><h2>Versionen</h2>';
    const foot = '<div class="btnrow"><button type="button" class="btn" data-close-btn>Schließen</button></div></div></div>';
    if (!rels || (rels.loading && !rels.releases.length)) return head + '<div class="hint">Lade …</div>' + foot;
    if (rels.error) return head + '<div class="hint">' + esc(rels.error) + '</div>' + foot;
    const list = rels.releases, can = relCan();
    if (!list.length) return head + '<div class="hint">Noch kein Release veröffentlicht</div>' + foot;
    const b = rels.backup, bDate = b ? I18N.dt(new Date(b.at), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    const backup = b ? '<div class="relbackup"><div class="lbl" data-noi18n>' + esc(T("Sicherung vor dem Rücksprung")) + '<small>' + esc(T("{d}, von {a} auf {b}", { d: bDate, a: b.from, b: b.to })) + '</small>' +
      (b.canRestore ? "" : '<small>' + esc(T("Zurückspielen geht erst wieder mit {a} oder neuer", { a: b.from })) + '</small>') + '</div>' +
      '<div class="btnrow"><button type="button" class="btn" data-rb-drop>Löschen</button><button type="button" class="btn primary" data-rb-restore' + (b.canRestore && !(upd && upd.busy) && !updApplying ? "" : " disabled") + '>Zurückspielen</button></div></div>' : "";
    return head + backup + (can ? "" : '<div class="hint">Eine andere Version installieren geht gerade nicht, nur nachlesen.</div>') +
      '<div class="rellist" role="feed" aria-busy="' + !!rels.loading + '">' + list.map((r, i) => relItemHTML(r, i, can)).join("") + relMoreHTML() + '</div>' + foot;
  }
  // Ganzes Fenster neu zeichnen (Öffnen, Sicherung gelöscht); die Scrollposition der Liste bleibt
  function relPaint() {
    const host = $("#sheetHost"); if (!host) return;
    const old = host.querySelector(".relsheet .rellist"), top = old ? old.scrollTop : 0;
    host.innerHTML = relSheetHTML();
    const l = host.querySelector(".relsheet .rellist"); if (l && top) l.scrollTop = top;
    relObserve();
  }
  // Nur das Ende der Liste ersetzen: neue Einträge anhängen, ohne die schon gezeichneten anzufassen
  function relPaintEnd(fresh, from) {
    const l = $(".relsheet .rellist"); if (!l) return;
    const end = l.querySelector("[data-rel-end]"); if (end) end.remove();
    const can = relCan();
    l.insertAdjacentHTML("beforeend", fresh.map((r, k) => relItemHTML(r, from + k, can)).join("") + relMoreHTML());
    l.setAttribute("aria-busy", String(!!rels.loading));
    relObserve();
  }
  function relObserve() {
    if (relIO) { relIO.disconnect(); relIO = null; }
    const l = $(".relsheet .rellist"), end = l && l.querySelector("[data-rel-end]");
    if (!end || !rels || !rels.more || rels.moreErr || typeof IntersectionObserver !== "function") return;
    relIO = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) relMore(); }, { root: l, rootMargin: "600px 0px" });
    relIO.observe(end);
  }
  async function relMore() {
    if (!rels || !rels.more || rels.loading || rels.error) return;
    const v = rels; v.loading = true; v.moreErr = ""; relPaintEnd([], v.releases.length);
    try {
      const x = await API.get("/api/releases?page=" + (v.page + 1));
      if (rels !== v) return;
      const known = new Set(v.releases.map(r => r.tag));
      const fresh = (x.releases || []).filter(r => !known.has(r.tag));
      const from = v.releases.length;
      v.releases = v.releases.concat(fresh); v.page = x.page || v.page + 1; v.loading = false;
      // Nur Bekannte auf der Seite (neues Release zwischen den Abrufen verschiebt sie): nicht endlos weiterladen
      v.more = !!x.more && (fresh.length > 0 || !(x.releases || []).length);
      relPaintEnd(fresh, from);
    } catch (e) {
      if (rels !== v) return;
      v.loading = false; v.moreErr = (e && e.message) || T("Das ging nicht");
      relPaintEnd([], v.releases.length);
    }
  }
  // Zu einer Version springen: Seiten nachladen, bis sie da ist (höchstens REL_SEEK), dann hinscrollen
  async function relSeek(tag) {
    for (let n = 0; n < REL_SEEK && rels && !rels.error && !rels.releases.some(r => r.tag === tag) && rels.more && !rels.moreErr; n++) await relMore();
    const l = $(".relsheet .rellist"); if (!l || !rels) return;
    const el = [...l.querySelectorAll("[data-rel-tag]")].find(x => x.dataset.relTag === tag);
    if (!el) return;
    l.scrollTop = Math.max(0, el.offsetTop - l.offsetTop - 4);
    if (el.scrollIntoView) el.scrollIntoView({ block: "start" });
  }
  function relOpen(jump) {
    const v = rels = { releases: [], version: upd && upd.version || null, backup: null, page: 0, more: false, loading: true, moreErr: "" };
    relJump = verNum(jump) ? String(jump) : "";
    H.pending = [];
    relPaint();
    API.get("/api/releases").then(x => {
      if (rels !== v) return;
      Object.assign(v, { releases: x.releases || [], version: x.version || v.version, backup: x.backup || null, page: x.page || 1, more: !!x.more, loading: false });
    }).catch(e => { if (rels === v) Object.assign(v, { loading: false, error: (e && e.message) || T("Das ging nicht") }); })
      .then(() => { if (rels !== v || !$(".relsheet")) return; relPaint(); if (relJump) relSeek(relJump); });
  }
  function relInstall(tag, older) {
    const go = () => restartFlow(() => API.post("/api/update/install", { tag }), "Wechsle die Version, das dauert etwas …", "Die App startet mit der anderen Version neu …", "Wechsel ging nicht");
    confirmSheet(older ? T("Zurück zu {v}?", { v: tag }) : T("{v} installieren?", { v: tag }),
      older ? T("Die App startet mit {v} neu. Vorher sichert sie deine Daten, unter Alle Versionen lassen sie sich nach der Rückkehr auf die neuere Version zurückspielen.", { v: tag })
        : T("Die App startet mit {v} neu.", { v: tag }),
      [{ l: older ? T("Zurück zu {v}", { v: tag }) : T("{v} installieren", { v: tag }), kind: "primary", act: go }, { l: "Abbrechen" }]);
  }
  function rbRestore() {
    confirmSheet("Sicherung zurückspielen?", "Deine Daten werden durch den Stand vor dem Rücksprung ersetzt, Änderungen seitdem gehen verloren. Anhänge bleiben. Die App startet danach neu.", [
      { l: "Zurückspielen", kind: "primary", act: () => restartFlow(() => API.post("/api/update/rollback-backup/restore"), "Spiele die Sicherung zurück …", "Die App startet mit den gesicherten Daten neu …", "Zurückspielen ging nicht") },
      { l: "Abbrechen" }]);
  }
  function rbDrop() {
    API.del("/api/update/rollback-backup").then(() => { if (rels) rels.backup = null; if ($(".relsheet")) relPaint(); toast("Sicherung gelöscht"); }).catch(e => toast(e.message));
  }
  function prSwitch(n, sha) {
    const go = cf => restartFlow(() => API.post("/api/prtest/switch", cf ? { number: n, sha, confirmForeign: cf } : { number: n, sha }), "Wechsle, das dauert etwas …", "Die App startet mit der Testversion neu …", "Wechsel ging nicht",
      cf ? null : x => go(x));
    const p = ((prt && prt.prs) || []).find(x => x.number === n);
    if (p && (p.foreign || p.fork)) { prForeign(n, () => go(n)); return; }
    confirmSheet(T("PR #{n} testen?", { n }), T("App startet mit PR #{n} neu. Deine Daten werden vorher gesichert.", { n }), [
      { l: "Testen", kind: "primary", act: () => go() },
      { l: "Abbrechen" }]);
  }
  function prLeave() {
    const go = restore => restartFlow(() => API.post("/api/prtest/leave", { restore }), "Wechsle zurück, das dauert etwas …", "Die App startet auf Production neu …", "Zurück ging nicht");
    if (upd && upd.state === "unknown") confirmSheet("Zurück zu Production?", "", [{ l: "Zurück zu Production", kind: "primary", act: () => go(false) }, { l: "Abbrechen" }]);
    else confirmSheet("Zurück zu Production?", "Daten von vor dem Test zurückspielen? Änderungen aus der Testphase (neue Aufträge, Einstellungen) gehen dann verloren.", [
      { l: "Zurückspielen", kind: "primary", act: () => go(true) }, { l: "Behalten", act: () => go(false) }, { l: "Abbrechen" }]);
  }
  // Antwortknöpfe je Agent: in welcher globalen Anweisungsdatei die Regel steht
  const RULE_PATH = { claude: "~/.claude/CLAUDE.md", codex: "~/.codex/AGENTS.md", agy: "~/.gemini/GEMINI.md", opencode: "~/.config/opencode/AGENTS.md" };
  function answersSub(x) {
    const parts = Object.entries(x.agents).map(([k, st]) => (KIND_CHIP[k] || k) + ": " + T(st === "eigen" ? "von Hand" : st === "an" ? "an" : "aus"));
    const dateien = Object.keys(x.agents).map(k => RULE_PATH[k] || k).join(", ");
    return parts.length > 1 || x.state !== "aus" ? T("Regel in {dateien} ({stand}). Gilt für neu gestartete Sitzungen", { dateien, stand: parts.join(", ") }) : T("Regel in {dateien}. Gilt für neu gestartete Sitzungen", { dateien });
  }
  function saveFeat(patch) {
    API.put("/api/settings/features", patch).then(v => { integ.feat = v; paintInteg("featGroup"); refreshState(); chReload(); toast("Gespeichert"); })
      .catch(e => { toast(e.message || "Ging nicht"); paintInteg("featGroup"); });
  }
  // PR-Wächter, Tagesrückblick und Speicherplatz-Warnung zeigen Gruppen (Telegram, WhatsApp) und fehlende Kanäle: nach Änderungen daran neu laden
  const chReload = () => { if (H.dayLoad) H.dayLoad(); if (H.diskAlertLoad) H.diskAlertLoad(); if (H.prwLoad) H.prwLoad(); };
  H.chReload = chReload;
  const TTS_VOICES = ["marin", "cedar", "coral", "nova", "sage", "shimmer", "alloy", "ash", "ballad", "echo", "fable", "onyx", "verse"];
  function ttsSetHTML() {
    const v = integ.tts;
    if (!v || !v.model) return '<div class="row"><div class="lbl">Lade …</div></div>';
    return '<div class="row col">' +
      '<div class="lbl">Live-Gespräch mit einem Agent<small>' + (v.keyHint ? esc(T("Kopfhörer-Knopf im Chat. Die Stimme kommt von einem OpenAI-kompatiblen Dienst, Schlüssel {hint}. Das Modell wählst du unter Modelle, Gespräche.", { hint: v.keyHint }))
        : "Kopfhörer-Knopf im Chat. Ohne Schlüssel spricht die Stimme des Browsers. Das Modell wählst du unter Modelle, Gespräche.") + '</small></div>' +
      // Stimme, Sprachmodell und Sprechweise wirken nur mit eigenem Dienst
      (v.keyHint ? '<div class="field"><label for="tVoice">Stimme</label><select id="tVoice" data-noi18n>' + [...new Set([...TTS_VOICES, v.voice])].filter(Boolean).map(k => '<option value="' + esc(k) + '"' + (v.voice === k ? " selected" : "") + '>' + esc(k) + '</option>').join("") + '</select></div>' : "") +
      field("tBase", "Adresse (OpenAI-kompatibel)", v.baseUrl, ' inputmode="url"') +
      (v.keyHint ? field("tModel", "Sprachmodell", v.model) + field("tInstr", "Sprechweise", v.instructions) : "") +
      field("tKey", "API-Schlüssel", "", ' type="password" placeholder="' + esc(v.keyHint ? T("gespeichert: {hint}, leer lassen zum Behalten", { hint: v.keyHint }) : "OpenAI-API-Schlüssel (sk-…)") + '"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-tsave>Speichern</button><button type="button" class="btn" data-ttest>Probehören</button>' +
      (v.keyHint ? '<button type="button" class="btn" data-tclear>Schlüssel löschen</button>' : "") + '</div>' +
    '</div>';
  }
  function tgSetHTML() {
    const v = integ.tg;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const groups = v.groups || [];
    return '<div class="row col">' +
      '<div class="lbl">Bot<small>' + (v.keyHint ? "Eingerichtet, Bot " + esc(v.keyHint) : "Bot bei @BotFather anlegen und den Token hier eintragen") + '</small></div>' +
      field("gToken", "Bot-Token", "", ' type="password" placeholder="' + esc(v.keyHint ? T("gespeichert: {hint}, leer lassen zum Behalten", { hint: v.keyHint }) : "123456789:ABC…") + '"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-gsave>Token speichern</button>' +
      (v.keyHint ? '<button type="button" class="btn" data-gclear>Token löschen</button>' : "") + '</div>' +
    '</div>' +
    groups.map(g => {
      const def = g.id === v.chat;
      return '<div class="row tgrow"><div class="lbl">' + esc(g.title || "Ohne Namen") + (def ? ' <span class="tgdef">Standard</span>' : "") + '<small>' + esc(g.id) + (def ? " · allgemeine Meldungen und alles, wofür keine andere Gruppe gewählt ist" : "") + '</small></div>' +
        '<details class="rmore"><summary class="btn small" aria-label="Aktionen" title="Aktionen">…</summary><div class="btnrow">' + (def ? "" : '<button type="button" class="btn" data-gdef="' + esc(g.id) + '">Als Standard</button>') +
        '<button type="button" class="btn" data-gtest="' + esc(g.id) + '">Test</button>' +
        (g.title ? "" : '<button type="button" class="btn" data-gname="' + esc(g.id) + '">Namen holen</button>') +
        '<button type="button" class="btn danger" data-gdel="' + esc(g.id) + '">Entfernen</button></div></details></div>';
    }).join("") +
    '<div class="row col">' +
      '<div class="lbl">Gruppe hinzufügen<small>Bot in die Gruppe aufnehmen, dann die Chat-ID eintragen. Die steht z. B. in web.telegram.org in der Adresse der Gruppe (Zahl mit Minus).</small></div>' +
      field("gNew", "Chat-ID", "", ' inputmode="numeric" placeholder="z. B. -5119708328" autocapitalize="off" spellcheck="false"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-gadd' + (v.keyHint ? "" : " disabled") + '>Hinzufügen</button></div>' +
    '</div>';
  }
  // Fernsteuerung per MCP (z. B. eigener Connector in Claude): Einrichtung, Prüfung und Stufe. Nur mit Cloudflare Access.
  const MCP_OPTS = [["off", "Aus"], ["read", "Nur lesen"], ["full", "Lesen und steuern"]];
  // Werkzeuge des Endpunkts und ab welcher Stufe es sie gibt (server/mcp.ts)
  const MCP_TOOLS = [["list_agents", "read", "Laufende Agents mit Status"], ["read_chat", "read", "Letzte Nachrichten eines Agents"], ["list_projects", "read", "Projekte zum Starten, auch ohne Agent"],
    ["agent_summary", "read", "Ergebnis eines Agents in wenigen Zeilen, mit PR-Link"], ["agent_diff", "read", "Änderungen im Git-Ordner eines Agents, Branch und PR"], ["usage", "read", "Token und Kosten je Agent, Projekt und Zeitraum"],
    ["agent_options", "read", "Modelle, Effort und Modi je Agent-Art"], ["search", "read", "Suche in Projekten, Verläufen (auch beendeten) und Dateien"],
    ["wait_for_agent", "read", "Warten, bis ein Agent fertig ist oder fragt"], ["get_usage", "read", "Abo-Verbrauch: 5 Stunden und Woche"], ["pr_status", "read", "Offene PRs mit CI, Konflikten und Auto-Merge, was gemergt und live ist"], ["list_scheduled", "read", "Vorgemerkte Starts und Nachrichten bis zum Merge eines PRs"], ["daily_overview", "read", "Tagesübersicht: gestartet, erledigt, hängend, Kosten"], ["list_schedules", "read", "Geplante Aufträge mit nächstem Lauf und letztem Ergebnis"], ["pending_questions", "read", "Offene Fragen und Freigaben"], ["list_settings", "read", "Alle Einstellungen der App mit Wert, Vorgabe und erlaubten Werten, ohne Geheimnisse"], ["get_setting", "read", "Eine Einstellung oder einen Bereich ganz lesen"], ["list_agent_mcp_servers", "read", "MCP-Server der Agents, global und je Projekt (ohne Geheimnisse)"], ["send_message", "full", "Nachricht an einen Agent senden, auf Wunsch mit Unterbrechen oder als Notstopp"], ["merge_queued_messages", "full", "Wartende Nachrichten eines Agents zu einer zusammenfassen"], ["answer_question", "full", "Frage oder Freigabe beantworten"],
    ["start_agent", "full", "Neuen Agent starten, mit Modell, Effort, Modus, Name, Branch"], ["stop_agent", "full", "Agent sauber beenden, auf Wunsch archiviert"], ["close_finished_agents", "full", "Erledigte Agents auf einmal beenden und archivieren"], ["rebase_agent", "full", "Agent anweisen, auf main zu rebasen und Konflikte selbst zu lösen"], ["merge_pr", "full", "PR mergen, nur mit grüner CI und ohne Konflikte"], ["cancel_scheduled", "full", "Vorgemerkten Start oder Nachricht verwerfen"], ["watch_agent", "full", "Push mit kurzem Fazit, wenn ein Agent fertig ist oder wartet"], ["set_autonomous", "full", "Autonomen Modus eines laufenden Agents ein- oder ausschalten"], ["create_project", "full", "Neues Projekt anlegen, leer, mit git init oder als Klon"],
    ["archive_project", "full", "Projekt archivieren (nur ausblenden)"], ["unarchive_project", "full", "Projekt aus dem Archiv holen"],
    ["create_schedule", "full", "Geplanten Auftrag anlegen"], ["update_schedule", "full", "Geplanten Auftrag ändern"], ["pause_schedule", "full", "Geplanten Auftrag pausieren"], ["resume_schedule", "full", "Pausierten Auftrag fortsetzen"],
    ["delete_schedule", "full", "Geplanten Auftrag löschen"], ["run_schedule_now", "full", "Geplanten Auftrag einmal sofort ausführen"], ["set_settings", "full", "Einstellungen ändern, geprüft wie in der App (ohne Geheimnisse und Zugang der Fernsteuerung)"],
    ["set_agent_mcp_server", "full", "MCP-Server für eine Agent-Art ein- oder ausschalten"], ["add_agent_mcp_server", "full", "MCP-Server für die Agents hinzufügen (ohne Geheimnisse)"]];
  const MCP_MAX = [10, 20, 30];
  const MCP_FILE_MB = [1, 5, 10, 20, 50];
  const MCP_AUTO = [[0, "Aus"], [1, "1 Std"], [3, "3 Std"], [6, "6 Std"], [12, "12 Std"], [24, "1 Tag"]];
  let mcpCheck = null, mcpChecking = false;
  let mcpEdit = false;
  const mcpOpen = {};
  document.addEventListener("toggle", e => { const k = e.target && e.target.dataset && e.target.dataset.mcpmore; if (k) mcpOpen[k] = e.target.open; }, true);
  // Erledigte Agents beenden (server/mcp.ts autoClose), steht neben dem Schlafenlegen, weil beides ruhige Agents betrifft
  function autoCloseHTML() {
    const v = integ.mcp; if (!v) return "";
    const ac = v.autoClose || { hours: 0, scope: "mcp" };
    const auto = '<div class="row col"><div class="lbl">' + esc(T("Erledigte Agents automatisch beenden")) + '<small>' + esc(T("Fertige Agents, die so lange ruhig sind, beendet die App und legt sie archiviert in die Liste der beendeten Agents; dort lassen sie sich fortsetzen. Was arbeitet, fragt oder Nachrichten in der Warteschlange hat, bleibt.")) + '</small></div>' +
      '<div class="chips">' + MCP_AUTO.map(([h, l]) => '<button type="button" data-mcp-auto="' + h + '" aria-pressed="' + (ac.hours === h) + '">' + esc(T(l)) + '</button>').join("") + '</div>' +
      (ac.hours ? '<div class="chips">' + [["mcp", "Nur per Fernsteuerung gestartete"], ["all", "Alle"]].map(([sc, l]) => '<button type="button" data-mcp-auto-scope="' + sc + '" aria-pressed="' + (ac.scope === sc) + '">' + esc(T(l)) + '</button>').join("") + '</div>' : "") + '</div>';
    return auto;
  }
  function mcpSetHTML() {
    const v = integ.mcp;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    if (!v.available) return '<div class="row"><div class="lbl">Nicht verfügbar<small>Die Fernsteuerung per MCP braucht die Anmeldung über Cloudflare Access. Cloudflare übernimmt dann auch die Anmeldung des Connectors (Managed OAuth).</small>' +
      (v.oidcError ? '<small>' + esc(T("Anmeldung über OIDC fehlerhaft eingerichtet: {fehler}", { fehler: v.oidcError })) + '</small>' : "") + '</div></div>';
    const from = f => f === "env" ? " " + T("(aus der Einrichtung des Servers)") : "";
    const cb = (v.callbacks || []).map(u => '<div class="row"><div class="lbl"><code>' + esc(u) + '</code></div><button type="button" class="btn small" data-copy="' + esc(u) + '">Kopieren</button></div>').join("");
    const steps = '<div class="row col"><div class="lbl">So richtest du es ein<small>' +
      esc(T("1. In Cloudflare Zero Trust im Tunnel einen zweiten öffentlichen Hostnamen anlegen, Ziel wie bei der App: http://{ziel}", { ziel: v.target })) + '<br>' +
      esc(T("2. Für diesen Hostnamen eine Access-App (self-hosted) mit derselben Anmeldung und denselben Adressen wie die App anlegen. Unter Advanced settings Managed OAuth einschalten, Dynamic Client Registration erlauben und diese Redirect-URIs eintragen:")) + '</small></div></div>' + cb +
      '<div class="row col"><div class="lbl"><small>' +
      esc(T("3. Adresse und AUD-Tag der neuen Access-App unten eintragen, speichern und prüfen.")) + '<br>' +
      esc(T("4. In Claude unter Einstellungen, Connectors einen eigenen Connector mit der Adresse anlegen. Client-ID und Secret leer lassen.")) + '</small></div></div>';
    const form = '<div class="row col">' +
      field("mcpUrl", "Adresse des Connectors", v.urlFrom === "app" ? v.url : "", ' placeholder="' + esc(v.url || v.suggest || "https://herdr-mcp.example.com/mcp") + '"') +
      '<small class="hint">' + esc(T("Der zweite öffentliche Hostname aus Schritt 1, /mcp wird ergänzt.")) + '</small>' +
      field("mcpAud", "AUD-Tag der Access-App", "", ' type="password" placeholder="' + esc(v.audHint ? T("gespeichert: {hint}, leer lassen zum Behalten", { hint: v.audHint }) : T("64 Zeichen")) + '"') +
      '<small class="hint">' + esc(T("Kennung der zweiten Access-App aus Schritt 2, kein Passwort. In Cloudflare Zero Trust unter Access, Applications die App öffnen, Overview: „Application Audience (AUD) Tag“.")) + '</small>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-mcp-save>Speichern</button>' +
      (v.audFrom === "app" || v.urlFrom === "app" ? '<button type="button" class="btn" data-mcp-clear>Einträge löschen</button>' : "") + '</div></div>';
    const checkBtn = v.url ? '<button type="button" class="btn" data-mcp-check' + (mcpChecking ? " disabled" : "") + '>' + (mcpChecking ? "Prüfe …" : "Prüfen") + '</button>' : "";
    const result = mcpCheck ? '<div class="row col">' + mcpCheckHTML(mcpCheck) + '</div>' : "";
    if (!v.configured) {
      return '<div class="row col"><div class="lbl">Noch nicht eingerichtet<small>Damit kann ein eigener Connector, etwa in Claude im Web oder per Sprache, deine Agents sehen und auf Wunsch steuern. Einmalig in Cloudflare einrichten, dann hier eintragen.</small></div>' +
        (checkBtn ? '<div class="btnrow">' + checkBtn + '</div>' : "") + '</div>' + result + steps + form;
    }
    let status = '<div class="row col"><div class="lbl">Eingerichtet<small>' +
      esc(T("Adresse für den Connector: {url}", { url: v.url || "?" })) + from(v.urlFrom) + '<br>' +
      esc(T("AUD-Tag gespeichert ({hint})", { hint: v.audHint })) + from(v.audFrom) + '<br>' +
      esc(T("In Claude unter Einstellungen, Connectors einen eigenen Connector mit dieser Adresse anlegen, Client-ID und Secret leer lassen.")) + '</small></div>' +
      '<div class="btnrow">' + (v.url ? '<button type="button" class="btn" data-copy="' + esc(v.url) + '">Adresse kopieren</button>' : "") + checkBtn +
      '<button type="button" class="btn" data-mcp-edit>' + (mcpEdit ? "Einrichtung ausblenden" : "Einrichtung ändern") + '</button></div></div>';
    if (v.auth === "oidc") {
      const o = v.oidc || {};
      status = '<div class="row col"><div class="lbl">Eingerichtet über OIDC<small>' +
        esc(T("Adresse für den Connector: {url}", { url: v.url || "?" })) + '<br>' +
        esc(T("Anmeldeserver: {issuer}", { issuer: o.issuer || "?" })) + '<br>' +
        esc(T("Audience: {aud}", { aud: (o.audience || []).join(", ") })) + '<br>' +
        esc((o.clients || []).length ? T("Erlaubte Clients: {ids}", { ids: o.clients.join(", ") }) : T("Jeder Client des Anmeldeservers")) + '<br>' +
        esc(T("Scopes: alfred:read für lesende, alfred:write für steuernde Werkzeuge. Eingerichtet in der Umgebung des Servers (HERDR_APP_MCP_OIDC_*).")) + '<br>' +
        esc(T("In Claude unter Einstellungen, Connectors einen eigenen Connector mit dieser Adresse anlegen, unter Erweitert Client-ID und Secret des Clients eintragen.")) + '</small></div>' +
        '<div class="btnrow">' + (v.url ? '<button type="button" class="btn" data-copy="' + esc(v.url) + '">Adresse kopieren</button>' : "") + checkBtn + '</div></div>';
    }
    const on = lvl => v.mode === "full" || (v.mode === "read" && lvl === "read");
    const tools = '<ul class="mcptools">' + MCP_TOOLS.map(([n, lvl, d]) => '<li class="' + (on(lvl) ? "on" : "off") + '"><span>' + (on(lvl) ? "✓" : "·") + '</span><code>' + n + '</code> ' + esc(T(d)) + ' <small>' + esc(lvl === "full" ? T("Lesen und steuern") : T("ab Nur lesen")) + '</small></li>').join("") + '</ul>';
    const mode = '<div class="row col"><div class="lbl">Zugriff von außen<small>Ein eigener Connector, etwa in Claude im Web oder per Sprache, sieht deine Agents, Projekte, Verläufe und offene Fragen und durchsucht Projekte, Verläufe und Dateien. „Lesen und steuern“ erlaubt zusätzlich Nachrichten senden, Fragen beantworten und neue Agents starten. Vorher fragt der Assistent dich, jede Aktion steht in der Aktivität.</small></div>' +
      '<div class="chips">' + MCP_OPTS.map(([m, l]) => '<button type="button" data-mcp-mode="' + m + '" aria-pressed="' + (v.mode === m) + '">' + l + '</button>').join("") + '</div>' + (v.url ? '<div class="btnrow"><button type="button" class="btn" data-copy="' + esc(v.url) + '">Adresse kopieren</button>' + checkBtn + '</div>' : "") + '</div>';
    const max = v.mode === "full" ? '<div class="row col"><div class="lbl">Höchstens laufende Agents beim Start von außen<small>' + esc(T("start_agent startet keinen weiteren Agent, wenn schon so viele laufen. In der App selbst gilt die Grenze nicht.")) + '</small></div>' +
      '<div class="chips">' + MCP_MAX.map(n => '<button type="button" data-mcp-max="' + n + '" aria-pressed="' + ((v.maxAgents || 20) === n) + '">' + n + '</button>').join("") + '</div></div>' : "";
    const fileMb = '<div class="row col"><div class="lbl">' + esc(T("Dateien durchsuchen bis")) + '<small>' + esc(T("Größere Dateien überspringt die Suche von außen (search). Höhere Werte finden mehr, die Suche dauert dann länger.")) + '</small></div>' +
      '<div class="chips">' + MCP_FILE_MB.map(n => '<button type="button" data-mcp-file="' + n + '" aria-pressed="' + ((v.searchMaxFileMb || 10) === n) + '">' + n + ' MB</button>').join("") + '</div></div>';
    const more = (id, title, inner) => '<details class="mcpmore" data-mcpmore="' + id + '"' + (mcpOpen[id] ? " open" : "") + '><summary>' + esc(title) + '</summary>' + inner + '</details>';
    return mode + result + more("tools", T("Werkzeuge ({n})", { n: MCP_TOOLS.length }), tools) + more("setup", T("Verbindung und Einrichtung"), status + (mcpEdit ? steps + form : "")) + more("adv", T("Erweitert"), max + fileMb);
  }
  function mcpCheckHTML(c) {
    const it = (ok, l) => '<li>' + (ok ? "✓ " : "✗ ") + esc(T(l)) + '</li>';
    if (c.discovery !== undefined) return '<ul class="mcpcheck">' + it(c.reach, "Adresse erreichbar") + it(c.oauth, "Ohne Token 401 mit Verweis auf die Metadaten") + it(c.issuer, "Metadaten nennen den Anmeldeserver") + it(c.discovery, "Anmeldeserver antwortet mit passendem issuer") + it(c.scopes, "Scopes alfred:read und alfred:write bekannt") + '</ul>' +
      (c.detail ? '<small class="hint">' + esc(T(c.detail)) + '</small>' : '<small class="hint">' + esc(T("Alles bereit. Jetzt den Connector in Claude anlegen.")) + '</small>');
    return '<ul class="mcpcheck">' + it(c.reach, "Adresse erreichbar") + it(c.oauth, "Access mit Managed OAuth") + it(c.issuer, "Anmeldeserver ist dein Access-Team") + it(c.registration, "Connector darf sich selbst registrieren") + '</ul>' +
      (c.detail ? '<small class="hint">' + esc(T(c.detail)) + '</small>' : '<small class="hint">' + esc(T("Alles bereit. Jetzt den Connector in Claude anlegen.")) + '</small>');
  }
  function mcpSave(body) {
    return API.put("/api/settings/mcp", body).then(v => { integ.mcp = v; mcpCheck = null; if (body.url !== undefined || body.aud !== undefined) mcpEdit = false; paintInteg("mcpGroup"); toast("Gespeichert"); }, e => toast(e.message));
  }
  const mb = b => b >= 1e9 ? de(b / 1e9, 1) + " GB" : b >= 1e6 ? de(b / 1e6, 1) + " MB" : Math.round(b / 1e3) + " kB";
  function storeSetHTML() {
    const v = integ.store;
    if (!v || !v.uploads) return '<div class="row"><div class="lbl">Lade …</div></div>';
    return '<div class="row col"><div class="lbl">Angehängte Dateien und Bilder löschen nach<small>' + esc(T("Belegt: {dateien} Dateien ({dgr}), {bilder} Bilder ({bgr}). Geprüft wird stündlich.", { dateien: Number(v.uploads.count) || 0, dgr: mb(v.uploads.bytes), bilder: Number(v.images.count) || 0, bgr: mb(v.images.bytes) })) + '</small></div>' +
      '<div class="chips">' + [[7, "7 Tagen"], [14, "14 Tagen"], [30, "30 Tagen"], [90, "90 Tagen"], [0, "Nie"]].map(([d, l]) => '<button type="button" data-store-days="' + d + '" aria-pressed="' + (v.days === d) + '">' + l + '</button>').join("") + '</div></div>';
  }
  // Nächtliches Aufräumen (server/nightclean.ts): Schalter, Uhrzeit, Mindestalter, Probelauf und das letzte Ergebnis
  const NIGHT = "/api/settings/worktree-cleanup";
  function nightSetHTML() {
    const v = integ.night;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const days = [...new Set([1, 3, 7, 14, 30, 90, v.minDays])].sort((a, b) => a - b);
    const m = !v.on ? "off" : v.dry ? "dry" : "del";
    return '<div class="row col"><div class="lbl">Nachts aufräumen<small>Betrifft Worktrees und lokale Branches beendeter Agents, deren Pull Request gemergt oder geschlossen ist. Nie bei ungespeicherten oder nicht gepushten Änderungen, nie den Standard-Branch. Branches auf GitHub bleiben.</small></div>' +
      '<div class="chips">' + [["off", "Aus"], ["dry", "Nur anzeigen"], ["del", "Aufräumen"]].map(([k, l]) => '<button type="button" data-nc-mode="' + k + '" aria-pressed="' + (m === k) + '">' + l + '</button>').join("") + '</div>' +
      '<small class="muted">' + (m === "off" ? "Es passiert nichts." : m === "dry" ? "Zeigt nach jedem Lauf, was gelöscht würde, löscht aber nichts." : "Löscht jede Nacht wirklich.") + '</small></div>' + (m === "off" ? "" :
      '<div class="row"><div class="lbl">Uhrzeit<small>Uhrzeit des Servers</small></div>' + H.timeField("ncTime", v.time, T("Uhrzeit")) + '</div>') +
      '<div class="row col"><div class="lbl">Mindestalter in Tagen<small>So lange darf sich nichts getan haben: kein Commit, kein Agent, Pull Request schon so lange zu</small></div><div class="chips">' +
      days.map(n => '<button type="button" data-nc-days="' + n + '" aria-pressed="' + (v.minDays === n) + '">' + n + '</button>').join("") + '</div></div>' +
      '<div class="row col">' + nightLastHTML(v) + '<div class="btnrow"><button type="button" class="btn" data-nc-run' + (v.running || !v.gh ? " disabled" : "") + '>' + (v.running ? "Prüfe …" : "Probelauf jetzt starten") + '</button></div></div>';
  }
  function nightLastHTML(v) {
    if (!v.gh) return '<div class="lbl">Braucht die GitHub-Verbindung<small>Ohne sie ist nicht zu prüfen, ob ein Pull Request gemergt ist</small></div>';
    const r = v.last;
    if (!r) return '<div class="lbl">Noch nicht gelaufen</div>';
    const list = (title, items, f) => items.length ? '<details class="nclist"><summary>' + esc(T(title)) + ': ' + items.length + '</summary><ul>' + items.map(x => '<li><span data-noi18n>' + esc(f(x)) + '</span>' + (x.why ? ' <small>' + esc(T(x.why)) + '</small>' : "") + '</li>').join("") + '</ul></details>' : "";
    const name = x => x.repo + ": " + x.branch + (x.dir ? " + Worktree" : "") + " (#" + x.pr + ")";
    return '<div class="lbl">' + (r.dry ? "Letzter Probelauf" : "Letzter Lauf") + '<small data-noi18n>' + esc(new Date(r.at).toLocaleString(I18N.dtlocale(), { dateStyle: "medium", timeStyle: "short" })) + '</small></div>' +
      (r.gone.length ? "" : '<small class="hint">Nichts aufzuräumen</small>') +
      list(r.dry ? "Würde löschen" : "Gelöscht", r.gone, name) + list("Behalten, weil nicht gesichert", r.kept, name) + list("Fehler", r.errors, x => (x.repo ? x.repo + ": " : "") + x.error);
  }
  let nightT = 0;
  function nightGot(v) {
    integ.night = v; paintInteg("nightGroup");
    clearTimeout(nightT);
    if (v.running) nightT = setTimeout(() => { API.get(NIGHT).then(nightGot).catch(() => {}); }, 2000);
  }
  const nightSave = body => API.put(NIGHT, body).then(v => { nightGot(v); toast("Gespeichert"); }, e => { toast(e.message); paintInteg("nightGroup"); });
  document.addEventListener("change", e => { const t = e.target; if (t && t.id === "ncTime" && t.value) nightSave({ time: t.value }); });
  // Speicherplatz: freier Platz und die Paket-Caches (npm, bun, uv, pip, pnpm), mit einem Knopf zum Leeren. Ohne KI.
  function diskSetHTML() {
    const v = integ.disk;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    if (v.error) return '<div class="row"><div class="lbl">Ging nicht<small data-noi18n>' + esc(T(v.error)) + '</small></div></div>';
    const d = v.disk, low = d && d.free < 10e9;
    const head = d ? '<div class="row dcheck"><span class="lamp ' + (d.free < 2e9 ? "error" : low ? "warn" : "ok") + '" role="img" aria-label="' + (low ? "Warnung" : "In Ordnung") + '"></span><div class="lbl">' + esc(T("{frei} von {gesamt} frei", { frei: mb(d.free), gesamt: mb(d.total) })) + '</div></div>' : "";
    const sum = v.caches.reduce((n, c) => n + (c.bytes || 0), 0);
    const list = v.caches.length ? v.caches.map(c => '<div class="row"><div class="lbl">' + esc(c.label) + '<small data-noi18n>' + esc(c.path) + '</small></div><span>' + mb(c.bytes || 0) + '</span></div>').join("")
      : '<div class="row"><div class="lbl">Keine Paket-Caches gefunden</div></div>';
    const busy = v.busy || v.cleaning;
    return head + list +
      '<div class="row col"><div class="lbl">Paket-Caches leeren<small>Löscht die Caches von npm, bun, uv und pip und dünnt den pnpm-Store aus. Sie füllen sich beim nächsten Installieren von selbst wieder. Projekte, Docker und heruntergeladene Browser bleiben. Installiert ein Agent gerade Pakete, kann das dabei scheitern.</small></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-caches-clean' + (busy || !v.caches.length ? " disabled" : "") + '>' + (busy ? "Räume auf …" : esc(T("Caches leeren ({gr})", { gr: mb(sum) }))) + '</button></div></div>';
  }
  function loadDisk() { API.get("/api/settings/caches").then(v => { integ.disk = v; paintInteg(); }).catch(e => { integ.disk = { error: e.message || "Fehler" }; paintInteg(); }); }
  function cleanCaches() {
    if (!integ.disk || integ.disk.cleaning) return;
    integ.disk.cleaning = true; paintInteg("diskGroup");
    API.post("/api/settings/caches/clean").then(r => {
      integ.disk = r; paintInteg("diskGroup");
      toast(r.failed && r.failed.length ? T("{gr} frei geworden, nicht geleert: {liste}", { gr: mb(r.freed), liste: r.failed.map(f => f.id).join(", ") }) : T("{gr} frei geworden", { gr: mb(r.freed) }));
      if (integ.doctor) loadDoctor();
    }, e => { integ.disk.cleaning = false; paintInteg("diskGroup"); toast(e.message); });
  }
  const VPRESET = { groq: ["https://api.groq.com/openai/v1", "whisper-large-v3-turbo"], openai: ["https://api.openai.com/v1", "whisper-1"] };
  // Passwortfelder: Chrome ignoriert autocomplete="off" und füllt gespeicherte Passwörter ein, new-password verhindert das
  const field = (id, label, value, extra) => '<div class="field"><label for="' + id + '">' + label + '</label><input id="' + id + '" value="' + esc(value || "") + '" autocomplete="' + (/type="password"/.test(extra || "") ? "new-password" : "off") + '" autocapitalize="off" spellcheck="false"' + (extra || "") + '></div>';
  function voiceSetHTML() {
    const v = integ.voice;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const src = v.keySource === "app" ? "aus der App" : v.keySource === "dienst" ? "aus dem Dienst" : "";
    return '<div class="row col">' +
      '<div class="lbl">Sprachnachrichten umwandeln<small>' + (v.keyHint ? "Schlüssel " + esc(v.keyHint) + " " + src : "Noch kein Schlüssel, das Mikrofon nutzt das Diktat des Geräts") + '</small></div>' +
      '<div class="chips"><button type="button" data-vpreset="groq">Groq</button><button type="button" data-vpreset="openai">OpenAI</button></div>' +
      field("vBase", "Adresse (OpenAI-kompatibel)", v.baseUrl, ' inputmode="url"') +
      field("vModel", "Modell", v.model) +
      field("vLang", "Sprache", v.language, ' placeholder="leer: erkennt der Anbieter"') +
      field("vKey", "API-Schlüssel", "", ' type="password" placeholder="' + esc(v.keyHint ? T("gespeichert: {hint}, leer lassen zum Behalten", { hint: v.keyHint }) : "API-Schlüssel") + '"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-vsave>Speichern</button><button type="button" class="btn" data-vtest>Testen</button>' +
      (v.keySource === "app" ? '<button type="button" class="btn" data-vclear>App-Schlüssel löschen</button>' : "") + '</div>' +
    '</div>';
  }
  // Prompt der Statusabfrage (Knopf im Chat, solange ein Agent arbeitet)
  function statusSetHTML() {
    const v = integ.status;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    return promptRow("status", PROMPTS.status.title, PROMPTS.status.info, v.isDefault);
  }
  // Prompts (Optimieren, Statusabfrage): in der Liste nur eine Zeile mit Stand und Knopf, bearbeitet wird im Dialog
  const PROMPTS = {
    agent: { title: "Optimieren: Nachricht an einen Agent", info: "Knopf „Optimieren“ im Chat. Schickt den Prompt an die gewählte KI." },
    job: { title: "Optimieren: Aufgabe eines Auftrags", info: "Knopf „Mit KI verbessern“ bei einem geplanten Auftrag." },
    status: { title: "Statusabfrage", info: "Knopf „Status“ im Chat eines arbeitenden Agents. Geht mit Verlauf und Bildschirm an das Modell, der Agent wird nicht unterbrochen." },
  };
  const promptRow = (k, title, info, isDef) => '<div class="row prow"><div class="lbl">' + esc(title) + '<small>' + esc(info) + '</small></div>' +
    '<span class="pill' + (isDef ? "" : " done") + '">' + (isDef ? "Standard" : "Angepasst") + '</span><button type="button" class="btn" data-pedit="' + k + '">Bearbeiten</button></div>';
  // Bearbeiten: Textfeld, Variablen zum Einfügen an der Cursorposition, Speichern, Abbrechen, Standard wiederherstellen
  function promptOf(k) {
    if (k === "status") { const v = integ.status || {}; return { text: v.prompt || "", standard: v.standard || "", vars: [] }; }
    const v = integ.opt || {}; return { text: (v.prompts || {})[k] || "", standard: (v.standard || {})[k] || "", vars: (v.vars || {})[k] || [] };
  }
  const varRe = /\{\{\s*([a-zäöü]+)\s*\}\}/gi;
  const usesVar = (text, vars) => [...String(text).matchAll(varRe)].some(m => vars.some(x => x.name === m[1].toLowerCase()));
  function promptHint(k) {
    const p = promptOf(k), ta = $("#peText"), el = document.querySelector("[data-pehint]");
    if (!ta || !el || !p.vars.length) return;
    el.hidden = usesVar(ta.value, p.vars);
  }
  function openPromptEditor(k) {
    const P = PROMPTS[k], p = promptOf(k);
    if (!P) return;
    const vars = p.vars.length ? '<div class="pvars"><div class="hint">Variablen, tippen fügt an der Cursorposition ein. Beim Optimieren setzt die App die Werte ein.</div><div class="chips">' +
      p.vars.map(x => '<button type="button" data-pvar="' + esc(x.name) + '" title="' + esc(x.desc) + '"><code data-noi18n>{{' + esc(x.name) + '}}</code> <span>' + esc(x.desc) + '</span></button>').join("") + '</div>' +
      '<div class="hint pewarn" data-pehint>Ohne Variablen hängt die App Ordner, Verlauf und Text wie bisher automatisch an.</div></div>' : "";
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter psheet" role="dialog" aria-label="' + esc(P.title) + '" data-pe="' + k + '"><div class="grab"></div><h2>' + esc(P.title) + '</h2><div class="hint">' + esc(P.info) + '</div>' +
      '<div class="field"><label for="peText">Prompt</label><textarea id="peText" rows="14" spellcheck="false" data-noi18n>' + esc(p.text) + '</textarea></div>' + vars +
      '<div class="btnrow"><button type="button" class="btn primary" data-pe-save>Speichern</button><button type="button" class="btn" data-close-btn>Abbrechen</button>' +
      (p.text !== p.standard ? '<button type="button" class="btn pe-reset" data-pe-reset>Standard wiederherstellen</button>' : "") + '</div></div></div>';
    promptHint(k);
  }
  document.addEventListener("input", e => { const s = e.target && e.target.id === "peText" && e.target.closest("[data-pe]"); if (s) promptHint(s.dataset.pe); });
  function insertVar(name) {
    const ta = $("#peText"); if (!ta) return;
    const s = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? s, ins = "{{" + name + "}}";
    ta.value = ta.value.slice(0, s) + ins + ta.value.slice(en);
    ta.focus(); try { ta.setSelectionRange(s + ins.length, s + ins.length); } catch (_) {}
    const sh = ta.closest("[data-pe]"); if (sh) promptHint(sh.dataset.pe);
  }
  function savePrompt(k, reset) {
    const prompt = reset ? "" : ($("#peText") || {}).value || "";
    const done = () => { H.closeSheet(); toast(reset ? "Standard wiederhergestellt" : "Gespeichert"); };
    if (k === "status") return API.put("/api/settings/status-prompt", { prompt }).then(v => { integ.status = v; paintInteg("statusGroup"); done(); }, e => toast(e.message));
    API.put("/api/settings/optimize-prompts", { [k]: prompt }).then(v => { integ.opt = v; paintInteg("optGroup"); done(); }, e => toast(e.message));
  }
  // Text, den alle eingeschalteten Agents bei jeder Nachricht als Kontext bekommen (Hooks, opencode-Plugin), nicht nur beim Start
  const EVERY_NAMES = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "OpenCode" };
  function everySetHTML() {
    const v = integ.every;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const ks = Object.keys(v.agents || {});
    const on = v.on !== false && !!v.text;
    const st = on ? ks.map(k => '<span data-noi18n>' + esc(EVERY_NAMES[k] || k) + '</span> ' + (v.agents[k] ? "<span>eingetragen</span>" : "<span>fehlt, Speichern trägt es ein</span>")).join(" · ") : "";
    // Schalter an/aus behält den Text; nur Speichern ändert ihn
    return '<div class="row"><div class="lbl">Prompt bei jeder Nachricht<small><span>' + (!v.text ? "Noch kein Text eingetragen." : on ? "An: die Agents bekommen den Text mit jeder Nachricht." : "Aus: der Text bleibt gespeichert, die Agents bekommen ihn nicht.") + '</span>' +
      (st ? "<br>" + st : "") + ((v.errors || []).length ? '<br><span data-noi18n>' + esc(v.errors.join("; ")) + "</span>" : "") + '</small></div>' +
      '<button type="button" class="switch" role="switch" data-every-on aria-checked="' + on + '" aria-label="Prompt bei jeder Nachricht"' + (v.text ? "" : " disabled") + '></button></div>' +
      '<details class="mcpmore" data-mcpmore="every"' + (mcpOpen.every ? " open" : "") + '><summary>' + (v.text ? "Text ändern" : "Text eintragen") + '</summary><div class="row col"><div class="lbl"><small><span>Gilt aus der App wie im Terminal, nicht nur einmal beim Start wie CLAUDE.md, und sofort für alle laufenden Agents.</span>' +
      (v.agents && "codex" in v.agents ? " <span>Codex fragt beim nächsten Start einmal, ob es dem neuen Hook vertrauen soll.</span>" : "") + '</small></div>' +
      '<div class="field"><label for="everyPrompt">Text</label><textarea id="everyPrompt" rows="6" spellcheck="false" maxlength="' + v.max + '" data-noi18n>' + esc(v.text) + '</textarea></div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-every-save>Speichern</button></div></div></details>';
  }
  // Übergabe (server/uebergabe.ts): nur Schalter und Anzahl, die Punkte selbst stehen auf ihrer Seite (punkte.js)
  function handoverSetHTML() {
    const v = integ.handover, n = v ? (v.points || []).filter(p => !p.done).length : 0;
    return sw("handover", "Offene Punkte übergeben", "Ist ein Agent fertig, kommen seine offenen Punkte nach Recollect. Der nächste Agent im selben Projekt bekommt sie zum Start." +
      (!v ? "" : v.ready ? '<br><button type="button" class="linkbtn" data-tab="points" data-noi18n>' + esc(n ? PL(n, "{n} offenen Punkt ansehen", "{n} offene Punkte ansehen") : T("Keine offenen Punkte")) + "</button>"
        : '<br><span class="derr">Recollect fehlt</span>. <span>Unter Verbindungen einen entfernten MCP-Server mit dem Namen recollect eintragen, bis dahin passiert nichts.</span>'), H.settings.handover !== false);
  }
  // Stand von punkte.js, damit die Anzahl hier mitläuft
  H.setHandover = v => { integ.handover = v; paintInteg(); };
  // Prompts fürs Optimieren: Nachricht an einen Agent und Aufgabe eines Auftrags, vorausgefüllt mit dem Standard
  function optSetHTML() {
    const v = integ.opt;
    if (!v || !v.prompts) return '<div class="row"><div class="lbl">Lade …</div></div>';
    return ["agent", "job"].map(k => promptRow(k, PROMPTS[k].title, PROMPTS[k].info, v.isDefault[k])).join("");
  }
  function browserSetHTML() {
    const b = integ.browser;
    if (!b) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const c = b.container;
    const since = c.since ? I18N.dt(new Date(c.since), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    return '<div class="row"><div class="lbl">Chrome-Container<small>' + (c.state === "running" ? "läuft seit " + esc(since) : esc(c.state)) + '</small></div>' + '</div>' +
      '<div class="row"><div class="lbl">DevTools-Port<small>' + (b.cdp.ok ? esc(b.cdp.browser || "erreichbar") : "nicht erreichbar") + '</small></div></div>' +
      // Ältere Server kennen das Schließen ungenutzter Tabs noch nicht
      (b.tabs ? '<div class="row col"><div class="lbl">Ungenutzte Tabs schließen<small>Tabs, die so lange weder sichtbar waren noch Adresse oder Titel geändert haben. Der letzte Tab bleibt immer offen.</small></div>' +
        '<button type="button" class="switch" role="switch" data-btabs-on="' + (b.tabs.on ? "0" : "1") + '" aria-checked="' + !!b.tabs.on + '" aria-label="Ungenutzte Tabs schließen"></button>' +
        field("bTabsMin", "Nach Minuten (5 bis 1440)", String(b.tabs.minutes), ' inputmode="numeric"') +
        (b.tabs.keep ? '<div class="field"><label for="bTabsKeep">Immer offen lassen</label><textarea id="bTabsKeep" rows="3" autocapitalize="off" spellcheck="false" placeholder="z. B. herdr-app.example.com">' + esc(b.tabs.keep.join("\n")) + '</textarea></div>' +
          '<small class="muted">Eine Adresse pro Zeile. Ohne Pfad gilt sie für die ganze Domain samt Subdomains, mit Pfad für alle Adressen, die so beginnen.</small>' : "") +
        '<div class="btnrow"><button type="button" class="btn primary" data-btabs-save>Speichern</button></div></div>' : "");
  }
  // Eigene OpenAI-kompatible Endpunkte für opencode (server/routes/opencodeendpoints.ts), Aufbau wie die Liste der MCP-Server.
  // Der Schlüssel kommt nie zurück, nur ob einer da ist. ocepEd: offener Editor ({ id: null } für neu), ocepDel: Löschen ist scharf
  let ocepEd = null, ocepDel = "";
  const OCEP_STATE = {
    fehlt: "Fehlt in opencode.json, Speichern trägt ihn wieder ein", belegt: "In opencode.json gibt es einen eigenen Eintrag mit diesem Namen, er bleibt unverändert",
    fehler: "opencode.json ist nicht lesbar", gesperrt: "In opencode.json ausgeschlossen (enabled_providers oder disabled_providers)",
  };
  const ocepFind = id => integ.ocep && integ.ocep.endpoints.find(e => e.id === id);
  // Eine Liste für alle Anbieter: eigene Endpunkte, vorhandene Einträge aus opencode.json (Übernehmen) und die eigene API ohne
  // OpenCode (ai.json). aiEd: deren Felder sind offen, ocepIds: abgerufene Modellliste des offenen Editors
  let aiEd = false, ocepIds = null, ocepBusy = "";
  const hasOc = () => feat().kinds.includes("opencode");
  const aiUsed = a => a.provider === "openai" || a.effective === "openai" || Object.values(H.settings.modelDefaults || {}).some(x => x && x.engine === "openai");
  function ocepSetHTML() {
    const v = integ.ocep || { endpoints: [] }, a = integ.ai || {}, oc = hasOc();
    if (oc && !integ.ocep) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const rows = (oc ? v.endpoints.map(e => ocepRowHTML(e) + (ocepEd && ocepEd.id === e.id ? ocepFormHTML() : "")).join("") + (v.foreign || []).map(foreignRowHTML).join("") : "") + (a.baseUrl || aiEd ? aiRowHTML(a) : "");
    const add = oc ? (ocepEd && ocepEd.id === null ? ocepFormHTML() : '<div class="mcpl-add"><button type="button" class="btn small" data-ocep-new>+ Anbieter hinzufügen</button></div>')
      : a.baseUrl || aiEd ? "" : '<div class="mcpl-add"><button type="button" class="btn small" data-ai-edit>+ Anbieter hinzufügen</button></div>';
    return '<div class="row"><small class="muted">' + (oc ? "OpenAI-kompatible Dienste wie LiteLLM, Ollama, vLLM oder OpenRouter. Ihre Modelle stehen danach bei OpenCode und oben in jeder Auswahl. Claude, Codex und Antigravity laufen über ihre Konten." : "Ein OpenAI-kompatibler Dienst wie LiteLLM, Ollama oder OpenAI für kurze Aufgaben. Mehrere Anbieter gehen mit OpenCode (unter Funktionen).") + '</small></div>' +
      (v.broken ? '<div class="row"><small class="muted">opencode-endpoints.json oder opencode-keys.json ist beschädigt, bitte prüfen</small></div>' : "") +
      '<div class="mcpl-list">' + (rows || '<div class="mcpl-empty"><small class="muted">Noch kein Anbieter</small></div>') + '</div>' + add + (oc ? ocDefHTML(v.defaults || {}) : "");
  }
  // Womit OpenCode startet, wenn kein Modell gewählt ist (model und small_model in opencode.json)
  function ocDefHTML(d) {
    const c = catOf("opencode"); if (!c || !c.models.length) return "";
    const row = (k, label, sub, cur) => '<div class="row mrow"><label class="lbl" for="oc-' + k + '">' + label + '<small>' + sub + '</small></label><select id="oc-' + k + '" data-oc-def="' + k + '"><option value="">OpenCode entscheidet</option>' +
      (cur && !c.models.some(m => m.id === cur) ? '<option value="' + esc(cur) + '" selected data-noi18n>' + esc(cur) + '</option>' : "") + c.models.map(m => '<option value="' + esc(m.id) + '"' + (m.id === cur ? " selected" : "") + ' data-noi18n>' + esc(m.name) + '</option>').join("") + '</select><span class="effsel" aria-hidden="true"></span></div>';
    return row("model", "Standard in OpenCode", "Auch im Terminal, wenn kein Modell gewählt ist", d.model || "") + row("small", "Kleines Modell in OpenCode", "Für Titel und andere Kleinigkeiten", d.small || "");
  }
  function foreignRowHTML(f) {
    return '<div class="mcpl"><div class="mcpl-line"><b class="mcpl-name" data-noi18n>' + esc(f.name) + '</b><span class="mcpl-tgt" data-noi18n title="' + esc(f.baseUrl) + '">' + esc(f.baseUrl) + '</span><small class="mcpl-res">' + esc(PL(f.models, "{n} Modell", "{n} Modelle")) + '</small>' +
      '<span class="mcpl-btns"><button type="button" class="btn small" data-ocep-adopt="' + esc(f.id) + '" >Hier bearbeiten</button></span></div><small class="mcpl-note">Steht in opencode.json und ist schon nutzbar</small></div>';
  }
  function aiRowHTML(a) {
    const used = aiUsed(a);
    return '<div class="mcpl' + (aiEd ? " open" : "") + '" id="aiGroup"><div class="mcpl-line"><b class="mcpl-name">Eigene API</b><span class="mcpl-tgt" data-noi18n>' + esc(a.baseUrl || "") + '</span><small class="mcpl-res" data-noi18n>' + esc(a.model || "") + '</small>' +
      '<span class="mcpl-btns"><button type="button" class="btn small" data-ai-edit aria-expanded="' + aiEd + '">Bearbeiten</button>' + (a.baseUrl ? '<button type="button" class="btn small" data-ai-del>Entfernen</button>' : "") + '</span></div>' +
      (a.baseUrl ? '<small class="mcpl-note">' + (used ? "Wird für kurze Aufgaben verwendet, ohne OpenCode." : "Wird nicht verwendet. Frühere Einstellung für kurze Aufgaben, kann weg.") + '</small>' : "") + '</div>' +
      (aiEd ? '<div class="mcpl-ed">' + field("aiBase", "Adresse (OpenAI-kompatibel)", a.baseUrl, ' inputmode="url" placeholder="http://127.0.0.1:11434/v1"') + field("aiModel", "Modell", a.model) +
        field("aiKey", "API-Schlüssel (leer bei lokalen Diensten)", "", ' type="password" placeholder="' + (a.hasKey ? "gespeichert, leer lassen zum Behalten" : "kein Schlüssel") + '"') +
        '<div class="mcpl-edbtns"><button type="button" class="btn primary small" data-ai-save>Speichern</button><button type="button" class="btn small" data-ai-test>Testen</button><button type="button" class="btn small" data-ai-edit>Abbrechen</button>' +
        (a.hasKey ? '<button type="button" class="btn small" data-ai-clear>Schlüssel löschen</button>' : "") + '</div></div>' : "");
  }
  // Häkchenliste der abgerufenen Modelle; die Zeilen im Feld „Modelle“ bleiben maßgeblich (dort auch Anzeigenamen)
  const ocepLines = () => { const t = $("#ocepModels"); return (t ? t.value : "").split("\n").map(l => l.trim()).filter(Boolean); };
  const lineId = l => { const i = l.indexOf("="); return (i < 0 ? l : l.slice(0, i)).trim(); };
  function ocepPick(id, on) { const ls = ocepLines(), ta = $("#ocepModels"); if (ta) ta.value = (on ? [...ls, id] : ls.filter(l => lineId(l) !== id)).join("\n"); }
  function ocepPickHTML(have) {
    if (!ocepIds) return "";
    return '<div class="ocpick" id="ocepPick" role="group" aria-label="Modelle des Anbieters">' + ocepIds.map(id => '<label><input type="checkbox" data-ocep-pick="' + esc(id) + '"' + (have.includes(id) ? " checked" : "") + '><span data-noi18n>' + esc(id) + '</span></label>').join("") + '</div>';
  }
  function ocepRowHTML(e) {
    const n = e.models.length, open = !!ocepEd && ocepEd.id === e.id;
    return '<div class="mcpl' + (open ? " open" : "") + '" data-ocep="' + esc(e.id) + '"><div class="mcpl-line"><b class="mcpl-name" data-noi18n>' + esc(e.name) + '</b>' +
      '<span class="mcpl-tgt" data-noi18n title="' + esc(e.baseUrl) + '">' + esc(e.baseUrl) + '</span><small class="mcpl-res">' + esc(n === 1 ? T("1 Modell") : T("{n} Modelle", { n: String(n) })) + '</small>' +
      '<span class="mcpl-btns"><button type="button" class="btn small" data-ocep-edit="' + esc(e.id) + '" aria-expanded="' + open + '">Bearbeiten</button></span></div>' +
      (OCEP_STATE[e.state] ? '<small class="mcpl-prob">' + OCEP_STATE[e.state] + '</small>' : "") + '</div>';
  }
  function ocepFormHTML() {
    const id = ocepEd.id, e = (id && ocepFind(id)) || { models: [] };
    return '<div class="mcpl-ed">' + field("ocepName", "Name", e.name, ' maxlength="40" placeholder="z. B. OpenRouter"') +
      field("ocepUrl", "Base-URL", e.baseUrl, ' inputmode="url" placeholder="https://api.example.com/v1"') +
      field("ocepKey", "API-Key", "", ' type="password" placeholder="' + (e.hasKey ? "leer lassen: bleibt" : "optional") + '"') +
      (e.hasKey ? '<button type="button" class="linkbtn" data-ocep-keydel>API-Key entfernen</button>' : "") +
      '<div class="btnrow"><button type="button" class="btn small" data-ocep-fetch' + (ocepBusy ? " disabled" : "") + '>' + (ocepBusy === "models" ? "Rufe ab …" : "Modelle abrufen") + '</button><button type="button" class="btn small" data-ocep-test' + (ocepBusy ? " disabled" : "") + '>' + (ocepBusy === "test" ? "Teste …" : "Testen") + '</button></div>' +
      ocepPickHTML($("#ocepModels") ? ocepLines().map(lineId) : e.models.map(m => m.id)) +
      area("ocepModels", "Modelle, eines je Zeile", e.models.map(m => m.id + (m.name ? " = " + m.name : "")).join("\n"), "modell-id = Anzeigename") +
      '<div class="mcpl-edbtns"><button type="button" class="btn primary small" data-ocep-save>Speichern</button><button type="button" class="btn small" data-ocep-cancel>Abbrechen</button>' +
      (id ? '<button type="button" class="btn small mcpl-del' + (ocepDel === id ? " warn" : "") + '" data-ocep-del="' + esc(id) + '">' + (ocepDel === id ? "Wirklich löschen?" : "Löschen") + '</button>' : "") + '</div></div>';
  }
  // Liste und Modellkatalog neu laden, damit die Modelle sofort in jeder Auswahl stehen
  function ocepReload(msg) {
    loadModels(true).then(() => { H.repaintModels(); paintInteg(); });
    return API.get("/api/opencode-endpoints").then(v => { integ.ocep = v; paintInteg("ocepGroup"); toast(msg); }, e => toast(e.message));
  }
  function ocepClick(t) {
    const d = t.dataset, open = id => { ocepEd = id === undefined ? null : { id }; ocepDel = ""; ocepIds = null; ocepBusy = ""; paintInteg("ocepGroup"); return true; };
    const url = id => "/api/opencode-endpoints" + (id ? "/" + encodeURIComponent(id) : "");
    if (t.hasAttribute("data-ocep-new")) return open(null);
    if (t.hasAttribute("data-ocep-cancel")) return open(undefined);
    if (d.ocepEdit) return open(ocepEd && ocepEd.id === d.ocepEdit ? undefined : d.ocepEdit);
    if (d.ocepAdopt) { API.post(url("_adopt"), { id: d.ocepAdopt }).then(() => { ocepEd = { id: d.ocepAdopt }; return ocepReload("Übernommen"); }, e => toast(e.message)); return true; }
    // Abrufen und Testen mit dem, was gerade in den Feldern steht; den gespeicherten Schlüssel nimmt der Server nur für die gespeicherte Adresse
    if (t.hasAttribute("data-ocep-fetch") || t.hasAttribute("data-ocep-test")) {
      const test = t.hasAttribute("data-ocep-test"), ed = ocepEd, b = { id: ed.id || undefined, baseUrl: val("ocepUrl"), key: val("ocepKey") || undefined };
      if (!b.baseUrl) { toast("Erst die Adresse eintragen"); return true; }
      if (test) { b.model = lineId(ocepLines()[0] || ""); if (!b.model) { toast("Erst ein Modell eintragen oder abrufen"); return true; } }
      ocepBusy = test ? "test" : "models"; paintInteg();
      API.post(url(test ? "_test" : "_models"), b).then(r => { if (ocepEd !== ed) return; if (test) toast(T("{m} antwortet", { m: b.model })); else ocepIds = r.models; }, e => toast(e.message))
        .then(() => { if (ocepEd === ed) { ocepBusy = ""; paintInteg(); } });
      return true;
    }
    if (t.hasAttribute("data-ocep-save")) {
      if (!ocepEd) return true;
      const b = { name: val("ocepName"), baseUrl: val("ocepUrl"), models: val("ocepModels").split("\n").map(l => {
        const i = l.indexOf("="); return i < 0 ? { id: l.trim() } : { id: l.slice(0, i).trim(), name: l.slice(i + 1).trim() };
      }).filter(m => m.id) };
      const key = val("ocepKey"); if (key) b.key = key;
      (ocepEd.id ? API.put(url(ocepEd.id), b) : API.post(url(), b)).then(() => { ocepEd = null; return ocepReload("Gespeichert"); }, e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-ocep-keydel")) {
      const e = ocepEd && ocepFind(ocepEd.id); if (!e) return true;
      API.put(url(e.id), { name: e.name, baseUrl: e.baseUrl, models: e.models, key: null }).then(() => ocepReload("API-Key entfernt"), x => toast(x.message));
      return true;
    }
    if (d.ocepDel) {
      const id = d.ocepDel;
      if (ocepDel !== id) { ocepDel = id; paintInteg(); setTimeout(() => { if (ocepDel === id) { ocepDel = ""; paintInteg(); } }, 4000); return true; }
      ocepDel = "";
      API.del(url(id)).then(() => { ocepEd = null; return ocepReload("Gelöscht"); }, e => toast(e.message));
      return true;
    }
    return false;
  }
  // MCP-Server für die Agents (server/routes/mcpservers.ts): kompakte Liste, eine Zeile je Server. Haken je Agent-Art trägt ein
  // oder entfernt den Eintrag der App, Tokens und Variablen bleiben auf dem Server. Der Editor öffnet direkt unter seiner Zeile.
  // mcpsEd: offener Editor ({ name: null } für neu, type), mcpsDel: Name, dessen Löschen scharf ist, mcpsHealth: Testergebnisse
  // nur im Speicher der Oberfläche ({ busy } oder { ok, tools, error }).
  let mcpsEd = null, mcpsDel = "";
  const mcpsHealth = {};
  const MCPS_KIND = { claude: "Claude", codex: "Codex", opencode: "OpenCode", agy: "Antigravity" };
  const mcpsKind = k => MCPS_KIND[k] || k;
  const mcpsTarget = s => s.type === "remote" ? (s.url || "") : [s.command].concat(s.args || []).join(" ");
  function mcpsSetHTML() {
    const v = integ.mcps;
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const head = '<div class="row"><small class="muted">Haken setzen trägt den Server beim Agent ein, Haken weg entfernt ihn dort wieder. Laufende Agents sehen Änderungen erst beim nächsten Start.</small></div>' +
      (v.broken ? '<div class="row"><small class="muted">mcp-servers.json ist beschädigt, bitte prüfen</small></div>' : "");
    const imp = v.importable && v.importable.length ? '<div class="mcpl-imp"><small><span>In Claude Code gefunden:</span> <span data-noi18n>' + esc(v.importable.join(", ")) + '</span></small>' +
      '<button type="button" class="btn small" data-mcps-import>Übernehmen</button></div>' : "";
    const rows = mcpsSelfHTML(v) + v.servers.map(s => mcpsRowHTML(s, v.kinds) + (mcpsEd && mcpsEd.name === s.name ? mcpsFormHTML() : "")).join("");
    const empty = v.servers.length || v.self ? "" : '<div class="mcpl-empty"><small class="muted">Noch keine MCP-Server</small></div>';
    const add = mcpsEd && mcpsEd.name === null ? mcpsFormHTML() : '<div class="mcpl-add"><button type="button" class="btn small" data-mcps-new>+ MCP-Server hinzufügen</button></div>';
    const all = '<div class="row"><div class="lbl">Alle MCP-Server der Agents<small>Auch eigene Einträge, Plugins und Connectors, global und je Projekt schaltbar</small></div><button type="button" class="btn" data-mcpagents>Anzeigen</button></div>';
    return head + imp + '<div class="mcpl-list">' + rows + empty + '</div>' + add + all;
  }
  // Der eigene MCP-Server der App (server/mcpself.ts) als feste Zeile: Haken zeigen nur den Stand, die App hält ihn selbst aktuell
  function mcpsSelfHTML(v) {
    if (!v.self) return "";
    const h = mcpsHealth.herdr, a = v.self.agents || {}, note = T(v.self.whatsapp ? "WhatsApp, Teil der App" : "Teil der App");
    const WHY = { missing: "fehlt", off: "beim Agent abgeschaltet", taken: "Name herdr schon anders belegt", error: "ließ sich nicht eintragen" };
    const bad = v.kinds.filter(k => a[k] && a[k] !== "ok");
    return '<div class="mcpl" data-mcpl="herdr"><div class="mcpl-line"><b class="mcpl-name" data-noi18n>herdr</b><span class="mcpl-tgt own" title="' + esc(note) + '">' + esc(note) + '</span>' + mcpsDotHTML(h) +
      '<span class="mcpl-acts"><span class="mcpl-chips">' + v.kinds.map(k => '<span class="mcpl-chip' + (bad.includes(k) ? " warn" : "") + '" role="checkbox" aria-disabled="true" aria-checked="' + (a[k] === "ok") + '" title="' + esc(T("Die App hält diesen Eintrag selbst aktuell")) + '">' + esc(mcpsKind(k)) + '</span>').join("") + '</span>' +
      '<span class="mcpl-btns"><button type="button" class="btn small" data-mcps-test="herdr"' + (h && h.busy ? " disabled" : "") + '>Testen</button>' +
      (bad.some(k => a[k] !== "taken") ? '<button type="button" class="btn small" data-mcps-repair>Reparieren</button>' : '<span class="btn small mcpl-gap" aria-hidden="true">Bearbeiten</span>') + '</span></span></div>' +
      (h && !h.busy && !h.ok ? '<small class="mcpl-err">' + esc(h.error || "Test fehlgeschlagen") + '</small>' : "") +
      (bad.length ? '<small class="mcpl-prob">' + bad.map(k => esc(mcpsKind(k) + ": " + T(WHY[a[k]] || a[k]))).join(" · ") + '</small>' : "") + '</div>';
  }
  function mcpsDotHTML(h) {
    return (!h || h.busy ? '<span class="mcpl-dot' + (h && h.busy ? " busy" : "") + '" title="' + (h && h.busy ? "Teste …" : "Noch nicht getestet") + '"></span>'
      : h.ok ? '<span class="mcpl-dot ok" title="Test ok"></span>' : '<span class="mcpl-dot bad" title="' + esc(h.error || "Test fehlgeschlagen") + '"></span>') + (h && h.ok && !h.busy ? '<small class="mcpl-res">' + esc(typeof h.tools === "number" ? T("ok, {n} Werkzeuge", { n: h.tools }) : "ok") + '</small>' : "");
  }
  function mcpsRowHTML(s, kinds) {
    const h = mcpsHealth[s.name], tgt = mcpsTarget(s), n = esc(s.name);
    const probs = [];
    const chips = kinds.map(k => {
      const on = !!(s.agents || {})[k], st = (s.state || {})[k];
      const bad = on && (st === "belegt" || st === "fehler");
      const why = st === "belegt" ? T("Bei {kind} gibt es schon einen eigenen Eintrag mit diesem Namen, die App lässt ihn unverändert", { kind: mcpsKind(k) }) : T("Eintragen bei {kind} ging nicht", { kind: mcpsKind(k) });
      if (bad) probs.push(st === "belegt"
        ? '<span>' + esc(T("{kind}: eigener Eintrag gleichen Namens", { kind: mcpsKind(k) })) + '</span> <button type="button" class="linkbtn" data-mcps-take="' + n + '" data-kind="' + k + '">Übernehmen</button>'
        : '<span>' + esc(T("{kind}: Eintragen ging nicht", { kind: mcpsKind(k) })) + '</span>');
      return '<button type="button" class="mcpl-chip' + (bad ? " warn" : "") + '" role="checkbox" aria-checked="' + on + '" data-mcps-agent="' + n + '" data-kind="' + k + '"' +
        (bad ? ' title="' + esc(why) + '"' : "") + '>' + esc(mcpsKind(k)) + '</button>';
    }).join("");
    const open = mcpsEd && mcpsEd.name === s.name;
    return '<div class="mcpl' + (open ? " open" : "") + '" data-mcpl="' + n + '"><div class="mcpl-line">' +
      '<b class="mcpl-name" data-noi18n>' + n + '</b><span class="mcpl-tgt" data-noi18n title="' + esc(tgt) + '">' + esc(tgt) + '</span>' + mcpsDotHTML(h) +
      '<span class="mcpl-acts"><span class="mcpl-chips">' + chips + '</span>' +
      '<span class="mcpl-btns"><button type="button" class="btn small" data-mcps-test="' + n + '"' + (h && h.busy ? " disabled" : "") + '>Testen</button>' +
      '<button type="button" class="btn small" data-mcps-edit="' + n + '" aria-expanded="' + open + '">Bearbeiten</button></span></span></div>' +
      (h && !h.busy && !h.ok ? '<small class="mcpl-err">' + esc(h.error || "Test fehlgeschlagen") + '</small>' : "") +
      (probs.length ? '<small class="mcpl-prob">' + probs.join(" · ") + '</small>' : "") + '</div>';
  }
  function mcpsFormHTML() {
    const f = mcpsEd, s = (f.name && mcpsFind(f.name)) || {};
    const typ = (k, l) => '<button type="button" data-mcps-type="' + k + '" aria-pressed="' + (f.type === k) + '">' + l + '</button>';
    const keys = Object.keys(s.env || {}).concat(s.secretEnv || []);
    return '<div class="mcpl-ed">' +
      field("mcpsName", "Name", s.name, f.name ? " readonly" : ' placeholder="z. B. obsidian"') +
      '<div class="seg" role="group" aria-label="Art">' + typ("remote", "URL") + typ("local", "Befehl") + '</div>' +
      (f.type === "remote"
        ? field("mcpsUrl", "Adresse", s.type === "remote" ? s.url : "", ' inputmode="url" placeholder="https://mcp.example.com/mcp"') +
          field("mcpsToken", "Token", "", ' type="password" placeholder="' + (s.hasSecret && s.type === "remote" ? "leer lassen: bleibt" : "optional") + '"') +
          (f.name && s.hasSecret && s.type === "remote" ? '<button type="button" class="linkbtn" data-mcps-tokdel>Token entfernen</button>' : "")
        : field("mcpsCmd", "Befehl", s.type === "local" ? s.command : "", ' placeholder="z. B. npx"') +
          area("mcpsArgs", "Argumente, eines je Zeile", s.type === "local" ? (s.args || []).join("\n") : "", "") +
          area("mcpsSecret", "Variablen, KEY=wert je Zeile", "", f.name && s.type === "local" && keys.length ? T("leer lassen: bleiben ({namen}), sonst alle neu eintragen", { namen: keys.join(", ") }) : "optional, geheim, z. B. API_KEY=…")) +
      '<div class="mcpl-edbtns"><button type="button" class="btn primary small" data-mcps-save>Speichern</button><button type="button" class="btn small" data-mcps-cancel>Abbrechen</button>' +
      (f.name ? '<button type="button" class="btn small mcpl-del' + (mcpsDel === f.name ? " warn" : "") + '" data-mcps-del="' + esc(f.name) + '">' + (mcpsDel === f.name ? "Wirklich löschen?" : "Löschen") + '</button>' : "") +
      '</div></div>';
  }
  const area = (id, label, value, ph) => '<div class="field"><label for="' + id + '">' + label + '</label><textarea id="' + id + '" rows="3" autocapitalize="off" spellcheck="false" placeholder="' + esc(ph) + '">' + esc(value || "") + '</textarea></div>';
  const kv = id => { const o = {}; ($("#" + id) ? $("#" + id).value : "").split("\n").forEach(l => { const i = l.indexOf("="); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }); return o; };
  // fresh: Editor zeigt wieder den Stand vom Server (nach Speichern oder Öffnen); sonst bleiben Eingaben im offenen Editor stehen
  function mcpsReload(msg, fresh) {
    return API.get("/api/mcp-servers").then(v => { integ.mcps = v; paintInteg(fresh ? "mcpsGroup" : undefined); if (msg) toast(msg); }, e => toast(e.message));
  }
  const mcpsFind = n => integ.mcps && integ.mcps.servers.find(s => s.name === n);
  function mcpsBody(s, agents) {
    const b = { name: s.name, type: s.type, agents: agents || s.agents || {} };
    // Variablen schickt nur der Editor; der Server behält sie sonst (die Oberfläche sieht nur maskierte Werte)
    if (s.type === "remote") b.url = s.url; else { b.command = s.command; b.args = s.args || []; }
    return b;
  }
  // Server mit eigener Anmeldung (OAuth beim Agent) lässt der Server der App beim Übernehmen aus und meldet sie als signIn.
  // Erst nach dieser Warnung geht es mit force weiter.
  function mcpsSignIn(title, text, go) {
    confirmSheet(title, text + " " + T("Die App kann diese Anmeldung nicht mitnehmen. Nach dem Übernehmen fehlen die Werkzeuge des Servers, und die Anmeldung beim Agent geht verloren."), [
      { l: "So lassen", kind: "primary", act: () => {} },
      { l: "Trotzdem übernehmen", kind: "danger", act: go }]);
  }
  function mcpsImport(names, force) {
    toast("Übernehme …");
    API.post("/api/mcp-servers/import", force ? { names, force: true } : { names }).then(r => {
      const done = r.imported || [], login = r.signIn || [];
      mcpsReload(done.length ? T("Übernommen: {names}", { names: done.join(", ") }) : login.length ? "" : "Nichts übernommen");
      if (login.length) mcpsSignIn("Anmeldung nötig", T("Diese Server verlangen eine eigene Anmeldung und sind unverändert in Claude Code geblieben: {names}.", { names: login.join(", ") }), () => mcpsImport(login, true));
    }, e => toast(e.message));
  }
  function mcpsTake(name, kind, force) {
    API.post("/api/mcp-servers/" + encodeURIComponent(name) + "/takeover", force ? { kind, force: true } : { kind }).then(r => {
      if (r.signIn) return mcpsSignIn("Anmeldung nötig", T("{name} verlangt eine eigene Anmeldung, der Eintrag bei {kind} ist unverändert.", { name, kind: mcpsKind(kind) }), () => mcpsTake(name, kind, true));
      return mcpsReload("Übernommen");
    }, e => toast(e.message));
  }
  function mcpsClick(t) {
    const d = t.dataset;
    if (t.hasAttribute("data-mcps-new")) { mcpsEd = { name: null, type: "remote" }; mcpsDel = ""; paintInteg("mcpsGroup"); return true; }
    if (t.hasAttribute("data-mcps-cancel")) { mcpsEd = null; mcpsDel = ""; paintInteg("mcpsGroup"); return true; }
    if (d.mcpsType) { if (mcpsEd && mcpsEd.type !== d.mcpsType) { mcpsEd.type = d.mcpsType; paintInteg(); } return true; }
    if (d.mcpsEdit) {
      const s = mcpsFind(d.mcpsEdit); if (!s) return true;
      mcpsEd = mcpsEd && mcpsEd.name === s.name ? null : { name: s.name, type: s.type }; mcpsDel = "";
      paintInteg("mcpsGroup"); return true;
    }
    if (t.hasAttribute("data-mcps-save")) {
      const f = mcpsEd; if (!f) return true;
      const name = f.name || val("mcpsName");
      const old = f.name ? mcpsFind(f.name) : null;
      const b = { name, type: f.type, agents: old ? old.agents : Object.fromEntries(integ.mcps.kinds.map(k => [k, true])) };
      if (f.type === "remote") { b.url = val("mcpsUrl"); const tok = val("mcpsToken"); if (tok) b.token = tok; }
      else {
        b.command = val("mcpsCmd");
        b.args = ($("#mcpsArgs") ? $("#mcpsArgs").value : "").split("\n").map(x => x.trim()).filter(Boolean);
        // Alle Variablen gelten als geheim; neue Werte ersetzen die bisherigen
        const sec = kv("mcpsSecret");
        if (Object.keys(sec).length) { b.env = {}; b.secretEnv = Object.keys(sec); b.secretEnvValues = sec; }
      }
      (f.name ? API.put("/api/mcp-servers/" + encodeURIComponent(name), b) : API.post("/api/mcp-servers", b))
        .then(() => { mcpsEd = null; delete mcpsHealth[name]; return mcpsReload("Gespeichert", true); }, e => toast(e.message));
      return true;
    }
    if (d.mcpsAgent) {
      const s = mcpsFind(d.mcpsAgent); if (!s) return true;
      const on = !(s.agents || {})[d.kind];
      const agents = Object.assign({}, s.agents, { [d.kind]: on });
      t.setAttribute("aria-checked", String(on)); t.disabled = true;
      API.put("/api/mcp-servers/" + encodeURIComponent(s.name), mcpsBody(s, agents)).then(() => mcpsReload(on ? "Eingetragen" : "Entfernt"), e => { toast(e.message); mcpsReload(); });
      return true;
    }
    if (t.hasAttribute("data-mcps-tokdel")) {
      const s = mcpsEd && mcpsFind(mcpsEd.name); if (!s) return true;
      API.put("/api/mcp-servers/" + encodeURIComponent(s.name), Object.assign(mcpsBody(s), { token: null })).then(() => mcpsReload("Token entfernt"), e => toast(e.message));
      return true;
    }
    if (d.mcpsTake) { mcpsTake(d.mcpsTake, d.kind); return true; }
    if (t.hasAttribute("data-mcps-repair")) { t.disabled = true; API.post("/api/mcp-servers/self/repair").then(() => mcpsReload(), e => { t.disabled = false; toast(e.message); }); return true; }
    if (d.mcpsTest) {
      const n = d.mcpsTest;
      mcpsHealth[n] = { busy: true }; paintInteg();
      API.post("/api/mcp-servers/" + encodeURIComponent(n) + "/check").then(r => { mcpsHealth[n] = r.health; paintInteg(); },
        e => { mcpsHealth[n] = { ok: false, error: e.message }; paintInteg(); });
      return true;
    }
    if (d.mcpsDel) {
      // Zweimal tippen statt Bestätigungsdialog
      if (mcpsDel !== d.mcpsDel) { mcpsDel = d.mcpsDel; paintInteg(); setTimeout(() => { if (mcpsDel === d.mcpsDel) { mcpsDel = ""; paintInteg(); } }, 4000); return true; }
      mcpsDel = "";
      API.del("/api/mcp-servers/" + encodeURIComponent(d.mcpsDel)).then(() => { mcpsEd = null; delete mcpsHealth[d.mcpsDel]; return mcpsReload("Gelöscht", true); }, e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-mcps-import")) {
      mcpsImport(integ.mcps.importable);
      return true;
    }
    return false;
  }
  // E-Mail per SMTP: die App verschickt Ergebnisse von Aufträgen selbst, egal welche KI sie erarbeitet hat
  const MAIL_PRESET = { gmail: ["smtp.gmail.com", 465, "tls"], outlook: ["smtp.office365.com", 587, "starttls"] };
  function mailSetHTML() {
    const m = integ.mail;
    if (!m) return '<div class="row"><div class="lbl">Lade …</div></div>';
    const s = m.smtp || { host: "", port: 465, security: "tls", user: "", from: "" };
    const sec = (k, l) => '<button type="button" data-mail-sec="' + k + '" aria-pressed="' + (s.security === k) + '">' + l + '</button>';
    return '<div class="row col">' +
      '<div class="lbl">Mailserver (SMTP)<small>' + (m.smtp ? "Ergebnisse von Aufträgen gehen von " + esc(s.from) + " aus raus." : "Noch keiner. Gmail: App-Passwort unter myaccount.google.com/apppasswords anlegen.") + '</small></div>' +
      '<div class="chips"><button type="button" data-mail-preset="gmail">Gmail</button><button type="button" data-mail-preset="outlook">Microsoft 365</button></div>' +
      field("mHost", "Server", s.host, ' inputmode="url" placeholder="smtp.example.com"') +
      field("mPort", "Port", String(s.port || ""), ' inputmode="numeric"') +
      '<div class="chips">' + sec("tls", "TLS (465)") + sec("starttls", "STARTTLS (587)") + sec("none", "ohne (Relay im Netz)") + '</div>' +
      field("mFrom", "Absender", s.from, ' inputmode="email" placeholder="ich@example.com"') +
      field("mUser", "Benutzer (leer: ohne Anmeldung)", s.user, ' inputmode="email"') +
      field("mPass", "Passwort bzw. App-Passwort", "", ' type="password" placeholder="' + (m.hasPass ? "gespeichert, leer lassen zum Behalten" : "Passwort") + '"') +
      '<div class="btnrow"><button type="button" class="btn primary" data-mail-save>Speichern</button>' + (m.smtp ? '<button type="button" class="btn" data-mail-test>Testmail an mich</button><button type="button" class="btn" data-mail-off>Entfernen</button>' : "") + '</div>' +
    '</div>';
  }
  function saveMailSet(extra) {
    const m = integ.mail, cur = (m && m.smtp) || {};
    const body = Object.assign({ host: val("mHost"), port: Number(val("mPort")) || 0, security: (integ.mailSec || cur.security || ""), from: val("mFrom"), user: val("mUser") }, extra || {});
    const pass = $("#mPass") ? $("#mPass").value : ""; if (pass) body.pass = pass;
    return API.put("/api/settings/mail", body).then(v => { integ.mail = v; integ.mailSec = null; paintInteg("mailGroup"); chReload(); API.get("/api/settings/features").then(f => { integ.feat = f; paintInteg(); }); toast(body.host ? "Gespeichert" : "Mailserver entfernt"); });
  }
  // Hintergrund-KI: wer Optimierer, Zusammenfassung, Gespräch und Aufträge übernimmt
  const AI_NAME = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "OpenCode", openai: "Eigene API" };
  function saveAiSet(extra) {
    const a = integ.ai;
    const body = Object.assign({ provider: a.provider, baseUrl: $("#aiBase") ? val("aiBase") : a.baseUrl, model: $("#aiModel") ? val("aiModel") : a.model }, extra || {});
    const key = $("#aiKey") ? val("aiKey") : ""; if (key) body.key = key;
    return API.put("/api/settings/ai", body).then(v => { integ.ai = v; paintInteg("ocepGroup"); refreshState(); loadModels(true).then(H.repaintModels); toast("Gespeichert"); });
  }
  // Eigene Anmeldung (nur ohne Cloudflare): Passwort, Authenticator-App, Passkeys, Abmelden
  const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const pwField = (id, label, auto) => '<div class="field"><label for="' + id + '">' + label + '</label><input id="' + id + '" type="password" autocomplete="' + auto + '"></div>';
  function secSetHTML() {
    const s = integ.sec; if (!s) return "";
    const st = integ.secTotp, weak = !s.totp && !s.passkeys.length;
    const day = t => I18N.date(new Date(t));
    return (weak ? '<div class="row"><div class="lbl">Nur mit dem Passwort geschützt<small>Richte eine Authenticator-App oder einen Passkey ein, dann reicht ein erratenes Passwort nicht mehr.</small></div></div>' : "") +
      '<div class="row col"><div class="lbl">Authenticator-App<small>' + (s.totp ? "Eingerichtet: nach dem Passwort fragt die Anmeldung nach einem Code." : "Code als zweiter Schritt nach dem Passwort (Google Authenticator, Aegis, 1Password …).") + '</small></div>' +
      (s.totp
        ? pwField("sPwT", "Passwort zum Entfernen", "current-password") + '<div class="btnrow"><button type="button" class="btn" data-sec-totp-off>Entfernen</button></div>'
        : st
          ? '<div class="qrbox">' + safeSvg(st.svg) + '</div><div class="hint">Mit der App scannen. Auf dem Handy selbst: <a href="' + esc(st.uri) + '">in der Authenticator-App öffnen</a>, oder den Schlüssel abtippen:</div><div class="secret">' + esc(st.secret.replace(/(.{4})/g, "$1 ").trim()) + '</div>' +
            '<div class="field"><label for="sCode">Code aus der App</label><input id="sCode" inputmode="numeric" autocomplete="one-time-code" maxlength="7"></div>' +
            (s.password !== false ? pwField("sPwC", "Aktuelles Passwort zur Bestätigung", "current-password") : "") + '<div class="btnrow"><button type="button" class="btn primary" data-sec-totp-ok>Bestätigen</button><button type="button" class="btn" data-sec-totp-cancel>Abbrechen</button></div>'
          : '<div class="btnrow"><button type="button" class="btn primary" data-sec-totp>Einrichten</button></div>') +
      '</div>' +
      '<div class="row col"><div class="lbl">Passkeys<small>Anmelden mit Fingerabdruck, Gesicht oder Geräte-PIN, ganz ohne Passwort.</small></div>' +
      s.passkeys.map(p => '<div class="pkrow"><span>' + esc(p.name) + '<small> ' + esc(p.used ? T("seit {datum}, zuletzt {zuletzt}", { datum: day(p.created), zuletzt: day(p.used) }) : T("seit {datum}", { datum: day(p.created) })) + '</small></span><button type="button" class="btn" data-sec-pk-del="' + esc(p.id) + '">Entfernen</button></div>').join("") +
      (window.PublicKeyCredential ? '<div class="btnrow"><button type="button" class="btn' + (s.passkeys.length ? "" : " primary") + '" data-sec-pk-add>Passkey hinzufügen</button></div>' : '<div class="hint">Dieser Browser kann keine Passkeys.</div>') +
      '</div>' +
      '<div class="row col"><div class="lbl">Passwort ändern</div>' + pwField("sOld", "Bisheriges Passwort", "current-password") + pwField("sNew", "Neues Passwort (mindestens 10 Zeichen)", "new-password") +
      '<div class="btnrow"><button type="button" class="btn" data-sec-pw>Ändern</button></div></div>' +
      '<div class="row"><div class="btnrow"><button type="button" class="btn" data-sec-logout>Abmelden</button><button type="button" class="btn" data-sec-logout-all>Alle Geräte abmelden</button></div></div>';
  }
  const paintSec = () => { const g = $("#secGroup"); if (g) g.innerHTML = secSetHTML(); const w = $("#secWrap"); if (w) w.hidden = !integ.sec; };
  const deviceName = () => { const u = navigator.userAgent; return /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android" : /Mac/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : "Passkey"; };
  // Änderungen am Konto: aktuelles Passwort im Dialog (ein Konto ohne Passwort braucht stattdessen eine frische Anmeldung,
  // das prüft der Server). act bekommt das eingegebene Passwort.
  function secConfirm(title, text, btn, kind, act) {
    const hasPw = !integ.sec || integ.sec.password !== false;
    confirmSheet(title, text, [{ l: btn, kind, act: v => act(hasPw ? String(v || "") : undefined) }, { l: "Abbrechen" }],
      hasPw ? { input: { label: "Aktuelles Passwort", type: "password", autocomplete: "current-password" } } : undefined);
  }
  async function addPasskey(password) {
    const o = await API.post("/api/auth/passkey/register-options", { password });
    const c = await navigator.credentials.create({ publicKey: { ...o, challenge: unb64u(o.challenge), user: { ...o.user, id: unb64u(o.user.id) }, excludeCredentials: o.excludeCredentials.map(x => ({ type: x.type, id: unb64u(x.id) })) } });
    const r = c.response, pk = r.getPublicKey && r.getPublicKey();
    if (!pk || !r.getAuthenticatorData) throw new Error("Dieser Browser ist für Passkeys zu alt");
    integ.sec = await API.post("/api/auth/passkey/register", { id: b64u(c.rawId), clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.getAuthenticatorData()), publicKey: b64u(pk), alg: r.getPublicKeyAlgorithm(), name: deviceName(), password });
    paintSec(); toast("Passkey hinzugefügt");
  }
  function secClick(t) {
    const err = e => { if (e && e.name !== "NotAllowedError") toast(e.message); };
    if (t.hasAttribute("data-sec-totp")) { API.post("/api/auth/totp/start").then(v => { integ.secTotp = v; paintSec(); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-totp-cancel")) { integ.secTotp = null; paintSec(); return true; }
    if (t.hasAttribute("data-sec-totp-ok")) { API.post("/api/auth/totp/confirm", { code: val("sCode"), password: $("#sPwC") ? $("#sPwC").value : undefined }).then(v => { integ.sec = v; integ.secTotp = null; paintSec(); toast("Authenticator-App eingerichtet"); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-totp-off")) { API.post("/api/auth/totp/remove", { password: $("#sPwT").value }).then(v => { integ.sec = v; paintSec(); toast("Authenticator-App entfernt"); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-pk-add")) {
      secConfirm("Passkey hinzufügen?", "Ein neuer Passkey ist ein weiterer Zugang zur App. Zur Bestätigung dein aktuelles Passwort.", "Weiter", "primary", pw => addPasskey(pw).catch(err));
      return true;
    }
    if (t.dataset.secPkDel) {
      const id = t.dataset.secPkDel;
      secConfirm("Passkey entfernen?", "Mit diesem Passkey kann sich danach niemand mehr anmelden. Zur Bestätigung dein aktuelles Passwort.", "Entfernen", "danger",
        pw => API.del("/api/auth/passkey/" + encodeURIComponent(id), { password: pw }).then(v => { integ.sec = v; paintSec(); toast("Passkey entfernt"); }).catch(err));
      return true;
    }
    if (t.hasAttribute("data-sec-pw")) { API.put("/api/auth/password", { old: $("#sOld").value, password: $("#sNew").value }).then(() => { $("#sOld").value = ""; $("#sNew").value = ""; toast("Passwort geändert"); }).catch(err); return true; }
    if (t.hasAttribute("data-sec-logout") || t.hasAttribute("data-sec-logout-all")) {
      API.post(t.hasAttribute("data-sec-logout") ? "/api/auth/logout" : "/api/auth/logout-all").finally(() => location.replace("/login"));
      return true;
    }
    return false;
  }
  // Zustand exportieren und importieren
  const bk = { secrets: false, file: null, name: "", check: null };
  function bkSetHTML() {
    const c = bk.check;
    return '<div class="row col"><div class="lbl">Exportieren<small>Einstellungen, Aufträge, Backlog und Tipps als Datei. Laufendes (Aktivität, Verläufe) bleibt draußen.</small></div>' +
      '<div class="row"><div class="lbl">Mit Geheimnissen<small>Schlüssel, Passwörter, Push und Anmeldung, verschlüsselt mit einem eigenen Passwort</small></div><button type="button" class="switch" role="switch" data-bk-sec aria-checked="' + bk.secrets + '" aria-label="Mit Geheimnissen"></button></div>' +
      (bk.secrets ? pwField("bkPw", "Passwort für die Datei (mindestens 10 Zeichen)", "new-password") : "") +
      '<div class="btnrow"><button type="button" class="btn primary" data-bk-export>Exportieren</button></div></div>' +
      '<div class="row col"><div class="lbl">Importieren<small>Ersetzt die enthaltenen Einstellungen, danach startet die App neu.</small></div>' +
      '<input type="file" id="bkFile" accept="application/json,.json" hidden><div class="btnrow"><button type="button" class="btn" data-bk-pick>' + (bk.name ? esc(bk.name) : "Datei wählen") + '</button></div>' +
      (c ? '<div class="hint">Export vom ' + esc(I18N.dt(new Date(c.created))) + ': ' + (Array.isArray(c.files) ? c.files.length : 0) + ' Dateien' + (Number(c.jobs) > 0 ? ", " + (Number(c.jobs) || 0) + " Aufträge" : "") + (c.hasSecrets ? (c.secret ? ", mit Geheimnissen" : ", Geheimnisse werden übersprungen") : "") + '</div>' : "") +
      (bk.needPw ? pwField("bkInPw", "Passwort der Datei (leer: ohne Geheimnisse)", "current-password") + '<div class="btnrow"><button type="button" class="btn" data-bk-check>Prüfen</button></div>' : "") +
      (c ? '<div class="btnrow"><button type="button" class="btn primary" data-bk-import>Importieren und neu starten</button></div>' : "") + '</div>';
  }
  const paintBk = () => { const g = $("#bkGroup"); if (g) g.innerHTML = bkSetHTML(); };
  function bkCheck() {
    const pw = $("#bkInPw") ? $("#bkInPw").value : "";
    return API.post("/api/backup/check", { file: bk.file, password: pw || undefined, skipSecrets: !pw }).then(c => {
      bk.check = c; bk.pw = pw; bk.needPw = c.hasSecrets && !c.secret; paintBk();
    });
  }
  function bkClick(t) {
    const err = e => toast(e.message);
    if (t.hasAttribute("data-bk-sec")) { bk.secrets = !bk.secrets; paintBk(); return true; }
    if (t.hasAttribute("data-bk-export")) {
      const pw = $("#bkPw") ? $("#bkPw").value : "";
      API.post("/api/backup/export", { secrets: bk.secrets, password: pw }).then(e => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([JSON.stringify(e, null, 1)], { type: "application/json" }));
        a.download = "herdr-export-" + e.created.slice(0, 10) + ".json"; document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        toast("Export erstellt");
      }).catch(err);
      return true;
    }
    if (t.hasAttribute("data-bk-pick")) {
      const inp = $("#bkFile");
      inp.onchange = () => {
        const f = inp.files && inp.files[0]; if (!f) return;
        f.text().then(txt => { bk.file = JSON.parse(txt); bk.name = f.name; bk.check = null; bk.needPw = !!bk.file.secrets; return bkCheck(); }).catch(e => { bk.file = null; bk.check = null; paintBk(); toast(e instanceof SyntaxError ? "Keine gültige Datei" : e.message); });
      };
      inp.click(); return true;
    }
    if (t.hasAttribute("data-bk-check")) { bkCheck().catch(err); return true; }
    if (t.hasAttribute("data-bk-import")) {
      API.post("/api/backup/import", { file: bk.file, password: bk.pw || undefined, skipSecrets: !bk.pw }).then(r => {
        toast(r.done.length + " Dateien übernommen, die App startet neu");
        setTimeout(() => location.reload(), 6000);
      }).catch(err);
      return true;
    }
    return false;
  }
  // Gruppen der Einstellungen einzeln neu zeichnen, nur wenn sich ihr Inhalt geändert hat. Ungespeicherte Eingaben und der
  // Fokus bleiben stehen (Ladevorgänge, Browser-Fortschritt alle 1,5 s); nur die gerade gespeicherte Gruppe (fresh) zeigt
  // wieder den Stand vom Server.
  const painted = {};
  function paintGroup(id, fn, fresh) {
    const g = $("#" + id); if (!g) return;
    const su = FOLD_SUM[id] && document.querySelector('[data-foldsum="' + id + '"]');
    if (su) { const x = FOLD_SUM[id](); if (su.innerHTML !== x) su.innerHTML = x; }
    const html = fn();
    if (painted[id] === html && g.dataset.painted === "1" && !fresh) return;
    const keep = {};
    if (!fresh) g.querySelectorAll("input[id],textarea[id],select[id]").forEach(e => {
      const dirty = e.tagName === "SELECT" ? [...e.options].some(o => o.selected !== o.defaultSelected) : e.type === "checkbox" ? e.checked !== e.defaultChecked : e.value !== e.defaultValue;
      if (dirty) keep[e.id] = e.type === "checkbox" ? e.checked : e.value;
    });
    const ae = document.activeElement, focusId = ae && g.contains(ae) && ae.id ? ae.id : null;
    const selr = focusId && typeof ae.selectionStart === "number" ? [ae.selectionStart, ae.selectionEnd] : null;
    keepFocus(g, () => { g.innerHTML = html; });
    painted[id] = html; g.dataset.painted = "1";
    reSearch();
    for (const k in keep) { const e = document.getElementById(k); if (e && g.contains(e)) { if (e.type === "checkbox") e.checked = keep[k]; else e.value = keep[k]; } }
    if (focusId && !fresh) { const e = document.getElementById(focusId); if (e && g.contains(e) && document.activeElement !== e) { try { e.focus({ preventScroll: true }); if (selr) e.setSelectionRange(selr[0], selr[1]); } catch (_) {} } }
  }
  // Nach dem Neuzeichnen einer Gruppe die Suche erneut anwenden, sonst tauchen versteckte Zeilen wieder auf
  const reSearch = () => { const q = $("#sSearch"); if (q && q.value) setSearch(q.value); setBadges(); };
  function paintInteg(fresh) {
    const f = id => fresh === id;
    paintGroup("mailGroup", mailSetHTML, f("mailGroup"));
    paintGroup("optGroup", optSetHTML, f("optGroup"));
    paintGroup("everyGroup", everySetHTML, f("everyGroup"));
    paintGroup("handoverGroup", handoverSetHTML, f("handoverGroup"));
    paintGroup("voiceGroup", voiceSetHTML, f("voiceGroup"));
    paintGroup("browserSetGroup", browserSetHTML, f("browserSetGroup"));
    paintGroup("ttsGroup", ttsSetHTML, f("ttsGroup"));
    paintGroup("tgGroup", tgSetHTML, f("tgGroup"));
    paintGroup("storeGroup", storeSetHTML, f("storeGroup"));
    paintGroup("nightGroup", nightSetHTML, f("nightGroup"));
    paintGroup("mcpGroup", mcpSetHTML, f("mcpGroup"));
    paintGroup("autoCloseGroup", autoCloseHTML, f("mcpGroup"));
    paintGroup("diskGroup", diskSetHTML, f("diskGroup"));
    paintGroup("statusGroup", statusSetHTML, f("statusGroup"));
    paintGroup("featGroup", featSetHTML, f("featGroup"));
    paintGroup("mcpsGroup", mcpsSetHTML, f("mcpsGroup"));
    paintGroup("ocepGroup", ocepSetHTML, f("ocepGroup"));
    paintGroup("leadGroup", leadSetHTML, f("leadGroup"));
  }
  function loadInteg() {
    loadDoctor();
    loadAcct();
    if (H.dayLoad) H.dayLoad();
    if (H.diskAlertLoad) H.diskAlertLoad();
    if (H.prwLoad) H.prwLoad();
    if (H.waLoad) H.waLoad();
    API.get("/api/settings/voice").then(v => { integ.voice = v; paintInteg(); }).catch(e => toast(e.message));
    if (H.S.browser) API.get("/api/settings/browser").then(b => { integ.browser = b; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/tts").then(v => { integ.tts = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/telegram").then(v => { integ.tg = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/storage").then(v => { integ.store = v; paintInteg(); }).catch(e => toast(e.message));
    API.get(NIGHT).then(nightGot).catch(() => {});
    API.get("/api/settings/mcp").then(v => { integ.mcp = v; paintInteg(); }).catch(() => {});
    API.get("/api/mcp-servers").then(v => { integ.mcps = v; paintInteg(); }).catch(() => {});
    if (hasOc()) API.get("/api/opencode-endpoints").then(v => { integ.ocep = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/missions").then(v => { integ.lead = { limit: Number(v.limit), limits: (Array.isArray(v.limits) ? v.limits : []).map(Number).filter(n => n > 0) }; paintInteg(); }).catch(() => {});
    loadDisk();
    API.get("/api/settings/status-prompt").then(v => { integ.status = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/features").then(v => { integ.feat = v; paintInteg(); if (bBusy(v.browserJob)) browserPoll(); }).catch(e => toast(e.message));
    API.get("/api/settings/ai").then(v => { integ.ai = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/optimize-prompts").then(v => { integ.opt = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/settings/every-prompt").then(v => { integ.every = v; paintInteg(); }).catch(e => toast(e.message));
    if (H.ptLoad) H.ptLoad();
    API.get("/api/settings/mail").then(v => { integ.mail = v; paintInteg(); }).catch(e => toast(e.message));
    API.get("/api/auth/security").then(v => { integ.sec = v; paintSec(); }).catch(() => { integ.sec = null; paintSec(); });
  }
  function saveTtsSet(extra) {
    // Sprachmodell und Sprechweise stehen erst mit Schlüssel da: fehlt das Feld, bleibt der gespeicherte Wert
    const at = (id, was) => ($("#" + id) ? val(id) : was);
    const body = Object.assign({ baseUrl: at("tBase", integ.tts.baseUrl), model: at("tModel", integ.tts.model), instructions: at("tInstr", integ.tts.instructions), voice: integ.tts.voice }, extra || {});
    const key = val("tKey"); if (key) body.key = key;
    return API.put("/api/settings/tts", body).then(v => { integ.tts = v; paintInteg("ttsGroup"); toast("Gespeichert"); });
  }
  const val = id => { const e = $("#" + id); return e ? e.value.trim() : ""; };
  function saveVoiceSet(extra) {
    const body = { baseUrl: val("vBase"), model: val("vModel"), language: val("vLang") };
    const key = val("vKey"); if (key) body.key = key;
    return API.put("/api/settings/voice", Object.assign(body, extra || {})).then(v => { integ.voice = v; paintInteg("voiceGroup"); H.S.voice = !!v.keyHint; toast("Gespeichert"); });
  }
  let restartArmed = 0;
  function integClick(t) {
    if (mcpsClick(t)) return true;
    if (ocepClick(t)) return true;
    if (t.hasAttribute("data-doctor-run")) { loadDoctor(); return true; }
    if (t.hasAttribute("data-doctor-brestart")) { doctorRestartBrowser(t.dataset.level); return true; }
    if (acctClick(t)) return true;
    if (t.dataset.mailPreset) {
      const [h, p, sec] = MAIL_PRESET[t.dataset.mailPreset];
      $("#mHost").value = h; $("#mPort").value = p; integ.mailSec = sec;
      document.querySelectorAll("[data-mail-sec]").forEach(b => b.setAttribute("aria-pressed", b.dataset.mailSec === sec));
      return true;
    }
    if (t.dataset.mailSec) { integ.mailSec = t.dataset.mailSec; document.querySelectorAll("[data-mail-sec]").forEach(b => b.setAttribute("aria-pressed", b === t)); return true; }
    if (t.hasAttribute("data-mail-save")) { saveMailSet().catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-mail-off")) { saveMailSet({ host: "" }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-mail-test")) { toast("Sende Testmail …"); saveMailSet().then(() => API.post("/api/settings/mail/test", {})).then(r => toast(T("Testmail an {an} verschickt", { an: r.to }))).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-ai-edit")) { aiEd = !aiEd; paintInteg(); return true; }
    if (t.hasAttribute("data-ai-del")) {
      confirmSheet("Eigene API entfernen?", "Adresse, Modell und Schlüssel werden gelöscht. Wo sie gewählt war, gilt wieder der Standard.", [
        { l: "Entfernen", kind: "danger", act: () => { aiEd = false; saveAiSet({ provider: integ.ai.provider === "openai" ? "auto" : integ.ai.provider, baseUrl: "", model: "", key: "" }).catch(e => toast(e.message)); } }, { l: "Abbrechen" }]);
      return true;
    }
    if (t.hasAttribute("data-ai-save")) { saveAiSet().then(() => { aiEd = false; paintInteg(); }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-ai-clear")) { saveAiSet({ key: "" }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-ai-test")) {
      // Ungespeicherte Änderungen zuerst speichern, sonst testet man den alten Stand
      saveAiSet().then(() => API.post("/api/settings/ai/test", { engine: "openai" })).then(r => toast(T("{ki} antwortet: {text}", { ki: AI_NAME[r.provider] || r.provider, text: r.text }))).catch(e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-tsave")) { saveTtsSet().catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-tclear")) { saveTtsSet({ clearKey: true }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-ttest")) { saveTtsSet().then(() => window.HerdrTalk && window.HerdrTalk.sample(T("Hallo, so klinge ich im Gespräch. Frag mich einfach, was dein Agent gerade macht."))).catch(e => toast(e.message)); return true; }
    const setTg = v => { integ.tg = v; paintInteg("tgGroup"); chReload(); };
    if (t.hasAttribute("data-gsave")) {
      const tk = val("gToken"); if (!tk) { toast("Erst einen Token eintragen"); return true; }
      API.put("/api/settings/telegram", { token: tk }).then(v => { setTg(v); toast("Gespeichert"); }).catch(e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-gclear")) {
      confirmSheet("Bot-Token löschen?", "Danach kommt nichts mehr per Telegram, auch nicht von Aufträgen, PR-Wächter und Tagesrückblick, bis du wieder einen Token einträgst. Die Gruppen bleiben gespeichert.", [
        { l: "Token löschen", kind: "danger", act: () => API.put("/api/settings/telegram", { clearKey: true }).then(v => { setTg(v); toast("Token gelöscht"); }).catch(e => toast(e.message)) }, { l: "Abbrechen" }]);
      return true;
    }
    if (t.hasAttribute("data-gadd") || t.dataset.gname) {
      const id = t.dataset.gname || val("gNew"); if (!id) { toast("Chat-ID fehlt"); return true; }
      const had = !t.dataset.gname && ((integ.tg && integ.tg.groups) || []).some(x => x.id === id);
      t.disabled = true;
      API.post("/api/settings/telegram/groups", { id }).then(v => { setTg(v); const g = (v.groups || []).find(x => x.id === id); toast("Die ID " + id + " ist die Gruppe „" + (g && g.title || id) + "“, " + (t.dataset.gname ? "Name aktualisiert" : had ? "sie war schon eingetragen" : "hinzugefügt")); }).catch(e => { t.disabled = false; toast(e.message); });
      return true;
    }
    if (t.dataset.gdef) { API.put("/api/settings/telegram", { chat: t.dataset.gdef }).then(v => { setTg(v); toast("Standardgruppe geändert"); }).catch(e => toast(e.message)); return true; }
    if (t.dataset.gtest) { API.post("/api/settings/telegram/test", { chat: t.dataset.gtest }).then(() => toast("Testnachricht gesendet")).catch(e => toast(e.message)); return true; }
    if (t.dataset.gdel) {
      const id = t.dataset.gdel, all = (integ.tg && integ.tg.groups) || [], rest = all.filter(g => g.id !== id);
      const del = next => API.del("/api/settings/telegram/groups/" + encodeURIComponent(id), next ? { next } : undefined).then(v => { setTg(v); toast("Entfernt"); }).catch(e => toast(e.message));
      // Standardgruppe: fragen, welche nachrückt
      if (integ.tg && integ.tg.chat === id) {
        const name = (all.find(g => g.id === id) || {}).title || id;
        confirmSheet(T("Standardgruppe „{name}“ entfernen?", { name }), rest.length
          ? "Allgemeine Meldungen und alles, wofür keine andere Gruppe gewählt ist, gehen danach in die neue Standardgruppe. Welche soll das sein?"
          : "Es ist die letzte Gruppe. Danach kommt nichts mehr per Telegram, bis du wieder eine hinzufügst.",
          [...(rest.length ? rest.map(g => ({ l: T("Entfernen, neuer Standard: {name}", { name: g.title || g.id }), act: () => del(g.id) })) : [{ l: "Entfernen", kind: "danger", act: () => del() }]), { l: "Abbrechen" }]);
        return true;
      }
      if (t.dataset.armed !== "1") { t.dataset.armed = "1"; t.textContent = "Wirklich entfernen?"; setTimeout(() => { if (t.isConnected) { t.dataset.armed = ""; t.textContent = "Entfernen"; } }, 4000); return true; }
      del();
      return true;
    }
    if (t.dataset.pedit) { openPromptEditor(t.dataset.pedit); return true; }
    if (t.dataset.pvar) { insertVar(t.dataset.pvar); return true; }
    if (t.hasAttribute("data-pe-save") || t.hasAttribute("data-pe-reset")) { const sh = t.closest("[data-pe]"); if (sh) savePrompt(sh.dataset.pe, t.hasAttribute("data-pe-reset")); return true; }
    if (t.hasAttribute("data-every-save")) {
      API.put("/api/settings/every-prompt", { text: $("#everyPrompt").value }).then(v => { integ.every = v; paintInteg("everyGroup"); toast(!v.text ? "Text gelöscht" : v.on ? "Gespeichert, gilt ab der nächsten Nachricht" : "Gespeichert, der Schalter ist noch aus"); }, e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-every-on") && !t.disabled) {
      const on = t.getAttribute("aria-checked") !== "true";
      API.put("/api/settings/every-prompt", { on }).then(v => { integ.every = v; paintInteg("everyGroup"); toast(on ? "An, gilt ab der nächsten Nachricht" : "Aus, der Text bleibt gespeichert"); }, e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-caches-clean")) { cleanCaches(); return true; }
    if (t.dataset.leadLimit !== undefined) {
      const n = Number(t.dataset.leadLimit);
      API.put("/api/missions/limit", { limit: n }).then(r => { integ.lead = Object.assign({}, integ.lead, { limit: Number(r && r.limit) || n }); paintInteg("leadGroup"); toast("Gespeichert"); }, e => toast(e.message));
      return true;
    }
    if (t.dataset.mcpMode !== undefined) { mcpSave({ mode: t.dataset.mcpMode }); return true; }
    if (t.dataset.mcpMax !== undefined) { mcpSave({ maxAgents: Number(t.dataset.mcpMax) }); return true; }
    if (t.dataset.mcpFile !== undefined) { mcpSave({ searchMaxFileMb: Number(t.dataset.mcpFile) }); return true; }
    if (t.dataset.mcpAuto !== undefined) { mcpSave({ autoClose: { hours: Number(t.dataset.mcpAuto), scope: (integ.mcp && integ.mcp.autoClose && integ.mcp.autoClose.scope) || "mcp" } }); return true; }
    if (t.dataset.mcpAutoScope !== undefined) { mcpSave({ autoClose: { hours: (integ.mcp && integ.mcp.autoClose && integ.mcp.autoClose.hours) || 0, scope: t.dataset.mcpAutoScope } }); return true; }
    if (t.hasAttribute("data-mcp-save")) {
      const body = { url: val("mcpUrl") || (integ.mcp && integ.mcp.urlFrom === "app" ? integ.mcp.url : "") };
      const aud = val("mcpAud"); if (aud) body.aud = aud;
      mcpSave(body); return true;
    }
    if (t.hasAttribute("data-mcp-clear")) {
      confirmSheet("Einträge löschen?", "Adresse und AUD-Tag aus der App werden entfernt. Was bei der Einrichtung des Servers gesetzt wurde, gilt dann wieder.", [
        { l: "Löschen", kind: "danger", act: () => mcpSave({ url: "", aud: "" }) }, { l: "Abbrechen" }]);
      return true;
    }
    if (t.hasAttribute("data-mcp-edit")) { mcpEdit = !mcpEdit; paintInteg("mcpGroup"); return true; }
    if (t.hasAttribute("data-mcp-check")) {
      mcpChecking = true; paintInteg("mcpGroup");
      API.post("/api/settings/mcp/check", {}).then(c => { mcpCheck = c; }, e => toast(e.message)).finally(() => { mcpChecking = false; paintInteg("mcpGroup"); });
      return true;
    }
    if (t.dataset.ncMode) { const m = t.dataset.ncMode; nightSave(m === "off" ? { on: false } : { on: true, dry: m === "dry" }); return true; }
    if (t.dataset.ncDays !== undefined) { nightSave({ minDays: Number(t.dataset.ncDays) }); return true; }
    if (t.hasAttribute("data-nc-run")) { t.disabled = true; API.post(NIGHT + "/run").then(nightGot, e => { toast(e.message); paintInteg("nightGroup"); }); return true; }
    if (t.dataset.storeDays !== undefined) { API.put("/api/settings/storage", { days: Number(t.dataset.storeDays) }).then(v => { integ.store = v; paintInteg(); toast("Gespeichert"); }, e => toast(e.message)); return true; }
    if (t.hasAttribute("data-vpreset")) { const p = VPRESET[t.dataset.vpreset]; $("#vBase").value = p[0]; $("#vModel").value = p[1]; return true; }
    if (t.hasAttribute("data-vsave")) { saveVoiceSet().catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-vclear")) { saveVoiceSet({ clearKey: true }).catch(e => toast(e.message)); return true; }
    if (t.hasAttribute("data-vtest")) {
      toast("Teste …");
      // Ungespeicherte Änderungen zuerst speichern, sonst testet man den alten Stand
      saveVoiceSet().then(() => API.post("/api/settings/voice/test")).then(r => toast("Klappt (" + r.ms + " ms)"), e => toast(e.message));
      return true;
    }
    if (t.dataset.btabsOn !== undefined || t.hasAttribute("data-btabs-save")) {
      const on = t.dataset.btabsOn !== undefined ? t.dataset.btabsOn === "1" : integ.browser.tabs.on;
      const body = { on, minutes: Number(val("bTabsMin")) };
      if ($("#bTabsKeep")) body.keep = $("#bTabsKeep").value.split("\n").map(x => x.trim()).filter(Boolean);
      API.put("/api/settings/browser/tabs", body).then(r => {
        integ.browser = Object.assign({}, integ.browser, { tabs: r.tabs }); paintInteg("browserSetGroup"); toast("Gespeichert");
      }, e => toast(e.message));
      return true;
    }
    if (t.hasAttribute("data-brestart")) {
      // Zweimal tippen statt Bestätigungsdialog
      if (Date.now() - restartArmed > 4000) { restartArmed = Date.now(); t.textContent = "Wirklich neu starten?"; t.classList.add("warn"); setTimeout(() => { if (t.isConnected) { t.textContent = "Neu starten"; t.classList.remove("warn"); } }, 4000); return true; }
      restartArmed = 0; t.textContent = "Startet neu …"; t.disabled = true;
      API.post("/api/settings/browser/restart").then(() => { toast("Chrome neu gestartet"); return API.get("/api/settings/browser"); }).then(b => { integ.browser = b; paintInteg(); }, e => { toast(e.message); paintInteg(); });
      return true;
    }
    return false;
  }
  async function refreshPushStatus() {
    const info = $("#pushInfo"), actEl = $("#pushAction");
    if (!info) return;
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    // iOS kann Web-Push nur in der installierten App, andere Browser (z. B. Chrome, Edge am PC) auch im normalen Tab
    const iosTab = /iPhone|iPad/.test(navigator.userAgent) && !standalone();
    if (!supported || iosTab) {
      // Ohne https (z. B. Aufruf über die IP-Adresse) gibt es keinen Service Worker, also auch kein Push
      info.textContent = iosTab ? "Erst über Teilen, „Zum Home-Bildschirm“ installieren und von dort öffnen" : !window.isSecureContext ? "Geht nur über https, nicht über die IP-Adresse" : "Dieser Browser kann keine Push-Nachrichten";
      actEl.innerHTML = ""; return;
    }
    let sub = null;
    try { const reg = await navigator.serviceWorker.ready; sub = await reg.pushManager.getSubscription(); } catch (_) {}
    if (Notification.permission === "denied") { info.textContent = "In den Systemeinstellungen blockiert"; actEl.innerHTML = ""; return; }
    if (sub && Notification.permission === "granted") {
      info.textContent = "Aktiv auf diesem Gerät";
      actEl.innerHTML = '<button type="button" class="btn" data-push-test>Test senden</button>';
    } else {
      info.textContent = "Aus";
      actEl.innerHTML = '<button type="button" class="btn primary" data-push-on>Einschalten</button>';
    }
  }
  async function enablePush() {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { toast("Benachrichtigungen nicht erlaubt"); refreshPushStatus(); return; }
    const { key } = await API.get("/api/push/key");
    const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((key.length + 3) % 4)), c => c.charCodeAt(0));
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await API.post("/api/push/subscribe", sub.toJSON());
    toast("Push ist an");
    refreshPushStatus();
  }

  // Dialoge (Sheets)
  function cfgFields(c, pre) {
    const m = MODE[c.mode] || MODE.default;
    const gid = "cf-" + (pre || "x");
    // Neuer Agent ohne gewählten Effort: der Standard des Modells (claudeEffort, wie startPick im Server)
    const eff = c.effort || (pre ? H.claudeEffort(c.model) : "");
    return '<div class="field" role="group" aria-labelledby="' + gid + 'o"><label id="' + gid + 'o">Modus</label><div class="segw">' + MODES.map(x => '<button type="button" data-set="' + pre + 'mode" data-val="' + x.v + '" aria-pressed="' + (c.mode === x.v) + '">' + esc(x.s) + '</button>').join("") + '</div><div class="hint">' + esc(m.d) + '</div></div>' +
      '<div class="field" role="group" aria-labelledby="' + gid + 'm"><label id="' + gid + 'm">Modell</label><div class="radios">' + (pre ? '<button type="button" data-set="' + pre + 'model" data-val="" aria-pressed="' + !c.model + '"><span class="r"></span><span><b>Standardmodell</b></span></button>' : "") + MODELS.map(x => '<button type="button" data-set="' + pre + 'model" data-val="' + x.v + '" aria-pressed="' + (c.model === x.v) + '"><span class="r"></span><span><b>' + esc(aliasName(x.v)) + '</b>' + (x.d ? '<small>' + esc(x.d) + '</small>' : "") + '</span></button>').join("") + '</div></div>' +
      '<div class="field" role="group" aria-labelledby="' + gid + 'e"><label id="' + gid + 'e">Effort</label><div class="segw">' + EFFORTS.map(e => '<button type="button" data-set="' + pre + 'effort" data-val="' + e[0] + '" aria-pressed="' + (eff === e[0]) + '">' + esc(e[1]) + '</button>').join("") + '</div><div class="hint">Mehr Effort heißt gründlicher, aber langsamer und teurer.</div></div>';
  }
  // Laufender Agent ohne Claude (Codex, Antigravity, opencode): ein Tipp auf Modell oder Effort setzt die Sitzung mit den neuen Werten fort
  // Ein Knopf, eine Wahl: Tipp auf Modus, Modell oder Effort zeigt nur dieses Feld, Überschrift statt Projektname.
  // Ohne only (Agent-Menü) bleibt das ganze Sheet. Felder erkennt man am Ende ihrer Label-ID: o Modus, m Modell, e Effort.
  const CFG_FIELD = { mode: ["o", "Modus"], model: ["m", "Modell"], effort: ["e", "Effort"] };
  function cfgOnly(a, only) {
    const f = CFG_FIELD[only]; if (!f) return;
    const sh = $("#sheetHost .sheet"); if (!sh) return;
    sh.querySelectorAll('.field[role="group"]').forEach(el => {
      const id = el.getAttribute("aria-labelledby") || "";
      if (!id.endsWith(f[0])) { el.remove(); return; }
      const l = el.querySelector("label"); if (l) l.remove();
    });
    const h = sh.querySelector("h2"), sub = sh.querySelector("h2 + .hint");
    if (h) h.textContent = T(f[1]);
    if (sub) { sub.textContent = a.project + (a.title ? " · " + a.title : ""); sub.setAttribute("data-noi18n", ""); }
    const busy = a.status === "working" || a.status === "blocked";
    const last = sh.querySelector(".btnrow"), note = last && last.previousElementSibling;
    if (note && note.classList.contains("hint") && only === "mode" && !busy) note.textContent = T("Gilt sofort, nur für diesen Agent.");
    sh.setAttribute("aria-label", T(f[1]));
  }
  // Hinweis im Sheet, solange der Agent arbeitet: Modell und Effort warten in der Warteschlange, der Modus nicht
  const busyHint = (only, modes) => only === "mode" ? "Der Agent arbeitet gerade. Der Modus geht erst, wenn er fertig ist."
    : "Der Agent arbeitet gerade. Modell und Effort kommen in die Warteschlange und gelten nach diesem Zug, die laufende Arbeit geht weiter." + (only || !modes ? "" : " Der Modus geht erst, wenn er fertig ist.");
  async function openEngineCfg(a, only) {
    await loadModels();
    const busy = a.status === "working" || a.status === "blocked";
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Agent einstellen"><div class="grab"></div><h2>' + esc(a.project) + '</h2><div class="hint">' + esc(a.title) + '</div>' +
      engModeField(a.kind, a.mode) +
      (a.sessionId ? pickFields("cfg", a.kind, H.cfgNext(a)) : "") +
      '<div class="hint">' + (!a.sessionId ? "Modell und Effort gehen erst, wenn die Sitzung eine Nachricht hat." : busy ? busyHint(only, H.engModes(a.kind).length) : a.kind === "opencode" ? "Modus und Effort gelten sofort, opencode merkt sich den Effort je Modell. Ein anderes Modell startet die Sitzung kurz neu, der Verlauf bleibt." : "Modell und Effort starten die Sitzung kurz neu, der Verlauf bleibt. Gilt nur für diesen Agent.") + '</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-close-btn style="flex:1">Fertig</button></div></div></div>';
    cfgOnly(a, only);
  }
  // Codex: Standard oder Plan (Shift+Tab im Agent); opencode: seine primären Agents wie Build und Plan (Tab)
  function engModeField(kind, mode) {
    const list = H.engModes(kind);
    return H.modeField(list, mode, x => '<button type="button" data-set="mode" data-val="' + esc(x.v) + '" aria-pressed="' + ((list.find(y => y.v === mode) || list[0]).v === x.v) + '">' + esc(x.s) + '</button>', "cf-cx");
  }
  // Modell wählbar: Claude immer, die anderen mit Sitzung (der Wechsel setzt sie fort). Codex und opencode immer, wegen des Modus.
  const canCfg = a => isClaude(a) || a.kind === "codex" || a.kind === "opencode" || (a.kind === "agy" && !!a.sessionId);
  function openCfg(id, only) {
    H.cfgAgent = id || state.agent;
    const a = byId(H.cfgAgent); if (!a) return;
    if (!isClaude(a)) { if (canCfg(a)) openEngineCfg(a, only); return; }
    const n = H.cfgNext(a), c = { mode: a.mode || "default", model: modelKey(n.model), effort: n.effort || H.claudeEffort(modelKey(n.model)) };
    const busy = a.status === "working" || a.status === "blocked";
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-label="Agent einstellen"><div class="grab"></div><h2>' + esc(a.project) + '</h2><div class="hint">' + esc(a.title) + '</div>' +
      cfgFields(c, "") +
      '<div class="hint">' + (busy ? busyHint(only, true) : "Modell und Effort starten die Sitzung kurz neu, der Verlauf bleibt. Gilt nur für diesen Agent.") + '</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-close-btn style="flex:1">Fertig</button></div></div></div>';
    cfgOnly(a, only);
  }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { AI_NAME, applyUpd, briefSetHTML, canCfg, integ, KIND_CHIP, trustSetHTML });
})();
