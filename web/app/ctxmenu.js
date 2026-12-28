// herdr App, Teil ctxmenu.js. Eigenes Kontextmenü in der ganzen App: am Rechner Rechtsklick (auch Menütaste und
// Umschalt+F10), am Handy langer Druck auf Karten, eigene Nachrichten, Befehle und Dateien. Jeder Bereich meldet mit
// ctxAdd an, was er zu einem Element anbietet; die Einträge aller Treffer vom Element nach außen stehen untereinander.
// Am Rechner ein kleines Menü am Mauszeiger (Pfeiltasten, Enter, Escape), am Handy ein Sheet mit großen Knöpfen.
// Das Menü des Browsers bleibt in Eingabefeldern, an Bildern und Videos und mit gedrückter Umschalttaste.
// Antworten des Agents lassen sich am Handy weiter per langem Druck markieren, dort gibt es den Knopf Kopieren.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, state, T } = H;
  const enc = encodeURIComponent;
  // Aus anderen Teilen, aufgelöst erst beim Aufruf
  const toast = (...a) => H.toast(...a);
  const copy = (v, ok) => H.copyText(String(v == null ? "" : v), ok);
  const providers = [];
  // p: { sel, touch, title, items(el, target) }. sel: CSS-Selektor des Elements, touch: auch per langem Druck (true, oder
  // ein Selektor: nur wenn der Finger darin liegt, damit sich Text daneben weiter markieren lässt),
  // title: Überschrift des Sheets am Handy, items: Liste aus { l, act, kind: "danger", sep }
  const ctxAdd = p => { providers.push(p); };
  H.share({ ctxAdd, ctxClose: close, ctxItems: collect, ctxOpen: (items, x, y, label) => openAt(items, x, y, label) });

  function selText(within) {
    const s = window.getSelection && window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return "";
    const n = s.getRangeAt(0).commonAncestorContainer, el = n.nodeType === 1 ? n : n.parentNode;
    return !within || !el || within.contains(el) || el.contains(within) ? String(s).trim() : "";
  }
  const touchOk = (p, t) => p.touch === true || (typeof p.touch === "string" && !!t.closest(p.touch));
  function collect(target, touch) {
    const out = [], used = new Set();
    let title = "";
    for (let el = target; el && el.nodeType === 1; el = el.parentElement) {
      for (const p of providers) {
        if (used.has(p) || (touch && !touchOk(p, target)) || !el.matches(p.sel)) continue;
        used.add(p);
        const it = (p.items(el, target) || []).filter(Boolean);
        if (!it.length) continue;
        if (out.length) it[0] = { ...it[0], sep: true };
        out.push(...it);
        if (p.title) title = p.title;
      }
    }
    out.title = title;
    return out;
  }
  // Ins Eingabefeld des offenen Chats: hinten anhängen, Entwurf und Höhe über das input-Ereignis
  function intoComposer(text, okText) {
    const ta = $("#msg");
    if (!ta) { toast("Kein Eingabefeld offen"); return; }
    ta.value = ta.value.trim() ? ta.value.replace(/\s+$/, "") + "\n\n" + text : text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus(); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {}
    if (okText) toast(okText);
  }
  H.share({ intoComposer });

  // Menü am Mauszeiger
  let menu = null;
  function host() {
    let h = document.getElementById("ctxHost");
    if (!h) { h = document.createElement("div"); h.id = "ctxHost"; document.body.appendChild(h); }
    return h;
  }
  function close(refocus) {
    if (!menu) return;
    const m = menu; menu = null;
    m.host.innerHTML = "";
    if (refocus && m.prev && m.prev.isConnected) try { m.prev.focus({ preventScroll: true }); } catch (_) {}
  }
  // Art des Eintrags: danger (rot), primary (betont), check (Auswahl mit Haken, true = gewählt), head (Zwischenüberschrift)
  const ctxCls = it => { const c = [it.kind === "danger" ? "danger" : it.kind === "primary" ? "primary" : "", it.check != null ? "chk" : "", it.check ? "on" : ""].filter(Boolean); return c.length ? ' class="' + c.join(" ") + '"' : ""; };
  function openAt(items, x, y, label) {
    close();
    if (!items.length) return false;
    const h = host();
    h.innerHTML = '<div class="ctxmenu" role="menu" tabindex="-1" aria-label="' + esc(label || "Kontextmenü") + '">' + items.map((it, i) =>
      (it.sep && i ? '<div class="ctxsep" role="separator"></div>' : "") +
      (it.head ? '<div class="ctxhead" role="presentation">' + esc(it.l) + '</div>' :
      '<button type="button" role="' + (it.check != null ? 'menuitemradio" aria-checked="' + !!it.check : "menuitem") + '" tabindex="-1"' + ctxCls(it) + ' data-cm="' + i + '">' + esc(it.l) + '</button>')).join("") + '</div>';
    const el = h.firstElementChild;
    menu = { host: h, el, acts: items.map(it => it.act), prev: document.activeElement };
    const w = el.offsetWidth, hh = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight, pad = 6;
    el.style.left = Math.max(pad, Math.min(x, vw - w - pad)) + "px";
    el.style.top = Math.max(pad, y + hh + pad > vh ? (y - hh > pad ? y - hh : vh - hh - pad) : y) + "px";
    try { el.focus({ preventScroll: true }); } catch (_) {}
    return true;
  }
  // Am Handy: dasselbe als Sheet (Tippen daneben oder Wischen schließt)
  function openSheet(items) {
    if (!items.length) return false;
    H.confirmSheet(items.title || "Aktionen", "", items.map(it => ({ l: it.l, kind: it.kind, act: it.act })));
    return true;
  }
  document.addEventListener("click", e => {
    if (!menu) return;
    const b = e.target.closest && e.target.closest("[data-cm]");
    if (!b || !menu.el.contains(b)) return;
    const act = menu.acts[Number(b.dataset.cm)];
    e.stopPropagation();
    close(true);
    if (act) act();
  }, true);
  // Schließen: Klick daneben, Scrollen von Hand, Fenstergröße, Fokus weg. Nicht beim scroll-Ereignis: der Chat rückt
  // von selbst nach, solange der Agent schreibt, und das Menü soll dabei stehen bleiben.
  document.addEventListener("pointerdown", e => { if (menu && !menu.el.contains(e.target)) close(); }, true);
  ["wheel", "touchmove"].forEach(n => window.addEventListener(n, e => { if (menu && !menu.el.contains(e.target)) close(); }, { capture: true, passive: true }));
  window.addEventListener("resize", () => close());
  window.addEventListener("blur", () => close());
  // Am Fenster, damit die Tasten vor der Fokusfalle eines offenen Sheets hier ankommen
  window.addEventListener("keydown", e => {
    if (!menu) return;
    const btns = [...menu.el.querySelectorAll("[data-cm]")], i = btns.indexOf(document.activeElement);
    const go = n => { e.preventDefault(); e.stopPropagation(); if (btns.length) btns[(n + btns.length) % btns.length].focus(); };
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i < 0 ? btns.length - 1 : i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(btns.length - 1);
    else if (e.key === "Tab") { e.preventDefault(); close(true); }
  }, true);

  // Wo das Menü des Browsers bleibt: Eingaben (Einfügen, Rechtschreibung), Bilder und Videos (Speichern), eingebettete Seiten
  const NATIVE = "input, textarea, select, [contenteditable], img, video, audio, iframe, canvas";
  let lastType = "mouse", fired = false, timer = null, sx = 0, sy = 0;
  const isTouch = () => lastType === "touch" || lastType === "pen";
  // Ohne Treffer am Rechner: das Allgemeine, damit überall dasselbe Menü kommt
  function fallback() {
    return [
      { l: "Neuer Agent", act: () => { const b = document.querySelector("[data-new]"); if (b) b.click(); } },
      { l: "Einstellungen", act: () => H.setTab("settings") },
      { l: "Neu laden", sep: true, act: () => location.reload() },
    ];
  }
  document.addEventListener("contextmenu", e => {
    const t = e.target;
    if (e.defaultPrevented || !t || !t.closest) return;
    if (t.closest("#ctxHost")) { e.preventDefault(); return; }
    if (fired) { e.preventDefault(); return; }
    if (e.shiftKey && e.button === 2) return;
    if (t.closest(NATIVE)) return;
    if (isTouch()) {
      // Android meldet den langen Druck selbst: nur dort eingreifen, wo ein Menü für den Finger gedacht ist
      const items = collect(t, true);
      if (!items.length || selText() || t.closest("#sheetHost")) return;
      e.preventDefault(); clearTimeout(timer); timer = null; fired = true;
      openSheet(items);
      return;
    }
    const items = collect(t, false), sel = selText(t);
    if (sel) items.unshift({ l: "Auswahl kopieren", act: () => copy(sel, "Auswahl kopiert") });
    if (items.length > 1 && sel) items[1] = { ...items[1], sep: true };
    // In einem Sheet ohne eigene Einträge bleibt das Menü des Browsers
    if (!items.length && t.closest("#sheetHost")) return;
    const all = items.length ? items : fallback();
    e.preventDefault();
    // Menütaste und Umschalt+F10 kommen ohne Mausposition: am Element ausrichten
    let x = e.clientX, y = e.clientY;
    if (!x && !y) { const r = t.getBoundingClientRect(); x = r.left + Math.min(24, r.width / 2); y = r.top + Math.min(24, r.height / 2); }
    openAt(all, x, y);
  });
  // Langer Druck mit dem Finger (iOS meldet kein contextmenu): nicht beim Wischen und nicht, wenn Text markiert ist
  document.addEventListener("pointerdown", e => {
    lastType = e.pointerType || "mouse";
    clearTimeout(timer); timer = null; fired = false;
    const t = e.target;
    if (!isTouch() || !t || !t.closest || t.closest(NATIVE) || t.closest("#sheetHost, #ctxHost")) return;
    if (t.closest("[data-bl-grip], [data-send]") || !providers.some(p => touchOk(p, t) && t.closest(p.sel))) return;
    sx = e.clientX; sy = e.clientY;
    timer = setTimeout(() => {
      timer = null;
      if (selText() || !t.isConnected) return;
      const items = collect(t, true);
      if (!items.length) return;
      fired = true;
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
      openSheet(items);
    }, 550);
  }, true);
  document.addEventListener("pointermove", e => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) { clearTimeout(timer); timer = null; } }, true);
  ["pointerup", "pointercancel"].forEach(n => document.addEventListener(n, () => { clearTimeout(timer); timer = null; if (fired) setTimeout(() => { fired = false; }, 400); }, true));
  // Nach dem langen Druck löst das Loslassen keinen Klick aus (Karte öffnen, Sheet gleich wieder schließen)
  document.addEventListener("click", e => { if (fired) { fired = false; e.preventDefault(); e.stopPropagation(); } }, true);

  // ---- Einträge der Bereiche ----
  const feedOf = () => (H.feeds[state.agent] || {}).feed || [];
  const inFeed = el => !!el.closest("#feedScroll");

  // Link: öffnen und kopieren. Dateien aus dem Chat (Anhang) laden herunter.
  ctxAdd({ sel: "a[href]", items: el => {
    const href = el.href || el.getAttribute("href") || "";
    if (!href || /^javascript:/i.test(href)) return [];
    if (el.hasAttribute("download")) return [{ l: "Herunterladen", act: () => el.click() }, { l: "Dateiname kopieren", act: () => copy(el.getAttribute("download")) }];
    return [{ l: "Link öffnen", act: () => el.click() }, { l: "Link kopieren", act: () => copy(href, "Link kopiert") }];
  } });
  // Bild im Chat
  ctxAdd({ sel: "[data-img]", items: el => [{ l: "Bild ansehen", act: () => el.click() }, { l: "Pfad kopieren", act: () => copy(el.dataset.img) }] });
  // Code: Block und einzelnes Stück
  ctxAdd({ sel: ".codewrap", items: el => {
    const c = el.querySelector("pre code");
    return c ? [{ l: "Code kopieren", act: () => copy(c.textContent, "Code kopiert") }] : [];
  } });
  ctxAdd({ sel: ".msg-text code, .tipcard code, .card .ask code, .perm code", items: el => (el.closest("pre") ? [] : [{ l: "Code kopieren", act: () => copy(el.textContent) }]) });
  // Antwort des Agents: kopieren, zitieren, vorlesen
  ctxAdd({ sel: ".msg-text[data-qk]", title: "Antwort", items: el => {
    const k = el.dataset.qk, v = H.quoteTexts[k];
    if (v == null) return [];
    return [
      { l: "Antwort kopieren", act: () => copy(v, "Antwort kopiert") },
      $("#msg") ? { l: "Zitieren und antworten", act: () => H.quoteInto(k) } : null,
      H.SPEAK ? (H.speaking === k ? { l: "Vorlesen stoppen", act: () => H.stopSpeak() } : { l: "Vorlesen", act: () => H.speak(v, k) }) : null,
    ];
  } });
  // Eigene Nachricht: kopieren, wieder ins Eingabefeld, bei Claude "Ab hier neu"
  ctxAdd({ sel: ".msg-user", touch: true, title: "Nachricht", items: el => {
    if (!inFeed(el)) return [];
    const v = H.userTexts[el.dataset.uk];
    if (v == null) return [];
    const a = byId(state.agent);
    const rw = !el.classList.contains("pending") && a && !state.shell && H.canRewind(a) && H.rewindTarget(el, feedOf());
    return [
      { l: "Nachricht kopieren", act: () => copy(v, "Nachricht kopiert") },
      $("#msg") ? { l: "Wieder ins Eingabefeld", act: () => intoComposer(v, "Nachricht steht im Eingabefeld") } : null,
      rw ? { l: "Ab hier neu", act: () => H.rewindOpen(el) } : null,
    ];
  } });
  // Antwortknopf: Text ins Eingabefeld (zum Ergänzen statt sofort senden), kopieren, senden. An einer älteren Antwort mit
  // demselben Verweis, den auch das Antippen mitschickt (withRef, chat.js)
  ctxAdd({ sel: "[data-quick]", touch: true, title: "Antwortknopf", items: el => {
    if (!inFeed(el)) return [];
    const box = el.closest(".quick"), ref = box && box.dataset.qref, v = el.dataset.quick;
    const full = ref ? H.withRef(ref, v) : v;
    return [
      $("#msg") ? { l: "Ins Eingabefeld übernehmen", act: () => intoComposer(full, "Text steht im Eingabefeld") } : null,
      { l: "Text kopieren", act: () => copy(full, "Text kopiert") },
      el.disabled ? null : { l: "Sofort senden", act: () => el.click() },
    ];
  } });
  // Wartende Nachricht in der Warteschlange
  ctxAdd({ sel: ".queued", touch: true, title: "Wartende Nachricht", items: el => {
    const cfg = el.classList.contains("qcfg"), tx = cfg ? null : el.querySelector("div"), now = el.querySelector("[data-qnow]"), move = el.querySelector("[data-qmove]"), del = el.querySelector("[data-qdel]");
    return [
      tx ? { l: "Nachricht kopieren", act: () => copy(tx.textContent, "Nachricht kopiert") } : null,
      now ? { l: cfg ? "Erneut versuchen" : "Jetzt senden", act: () => now.click() } : null,
      move ? { l: "In neuen Chat", act: () => move.click() } : null,
      $("[data-qmerge]") ? { l: "Alle zusammenfassen", act: () => { const b = $("[data-qmerge]"); if (b) b.click(); } } : null,
      del ? { l: "Verwerfen", kind: "danger", act: () => del.click() } : null,
    ];
  } });
  // Befehl mit "!": Befehl und Ausgabe
  ctxAdd({ sel: ".msg-bash", touch: ".bash-cmd", title: "Befehl", items: el => {
    const c = el.querySelector(".bash-cmd code"), out = [...el.querySelectorAll(".bash-out pre")].map(p => p.textContent).join("\n");
    const cmd = c ? c.textContent.replace(/^!\s*/, "") : "";
    return [
      cmd ? { l: "Befehl kopieren", act: () => copy(cmd, "Befehl kopiert") } : null,
      out ? { l: "Ausgabe kopieren", act: () => copy(out, "Ausgabe kopiert") } : null,
      cmd && $("#msg") ? { l: "Befehl ins Eingabefeld", act: () => intoComposer("! " + cmd) } : null,
    ];
  } });
  // Schritt des Agents (Werkzeug)
  ctxAdd({ sel: ".tool", touch: true, title: "Schritt", items: el => {
    const c = el.querySelector("code");
    return c && c.textContent ? [{ l: "Kopieren", act: () => copy(c.textContent) }] : [];
  } });
  // Terminal und Bildschirmtext
  ctxAdd({ sel: ".term, .screenfeed", items: el => [{ l: "Alles kopieren", act: () => copy(el.textContent.replace(/\s+$/, ""), "Terminal kopiert") }] });

  // Agent: dieselben Aktionen an der Karte in der Liste und am Kopf des Chats
  // Chat aus __TEMP__: einem Projekt zuordnen, anders zuordnen oder die Zuordnung aufheben (nur in der App)
  const tempItems = a => !a || !a.sessionId || !H.inTemp(a) ? [] : a.proj
    ? [{ l: "Anderem Projekt zuordnen …", act: () => H.assignSheet(a) }, { l: "Zuordnung aufheben", act: () => H.assignChat(a, null) }]
    : [{ l: "Projekt zuordnen …", act: () => H.assignSheet(a) }];
  function agentItems(a, open) {
    if (!a) return [];
    const dir = H.projDir(a), put = (what, body, ok) => H.act(() => API.put("/api/agents/" + enc(a.id) + "/" + what, body), ok).then(H.refreshState).catch(() => {});
    const busy = a.status === "working";
    return [
      open ? { l: "Öffnen", act: () => H.openAgent(a.id) } : null,
      busy ? { l: "Stoppen", act: () => H.stopAgent(a.id) } : null,
      busy && a.bg ? { l: "Alles stoppen (mit Hintergrund-Agents)", act: () => H.stopAgent(a.id, true) } : null,
      H.canNewChat(a) ? { l: "Neue Anfrage (Verlauf leeren)", act: () => H.newChat(a) } : null,
      dir ? { l: "Weiterer Agent im Projekt", act: () => H.openSheet(H.projName(dir)) } : null,
      ...tempItems(a),
      { l: a.muted ? "Mitteilungen an" : "Mitteilungen aus", act: () => put("mute", { muted: !a.muted }, a.muted ? "Mitteilungen wieder an" : "Keine Mitteilungen mehr von diesem Agent") },
      { l: a.projectMuted ? "Projekt laut" : "Projekt stumm", act: () => H.act(() => API.put("/api/projects/mute", { project: a.project, muted: !a.projectMuted }), a.projectMuted ? "Projekt wieder laut" : "Keine Mitteilungen mehr aus diesem Projekt").then(H.refreshState).catch(() => {}) },
      H.canRename(a) ? { l: "Umbenennen", act: () => H.renameAgent(a) } : null,
      H.canRename(a) ? { l: "Namen mit KI neu setzen", act: () => H.renameAi(a) } : null,
      H.canCfg(a) ? { l: H.isClaude(a) || a.kind === "codex" ? "Modus, Modell, Effort" : "Modell, Effort", act: () => H.openCfg(a.id) } : null,
      dir ? { l: "Ordner kopieren", sep: true, act: () => copy(dir) } : null,
      a.branch ? { l: "Branch kopieren", act: () => copy(a.branch) } : null,
      a.sessionId ? { l: "Sitzungs-ID kopieren", act: () => copy(a.sessionId) } : null,
      H.RESUMABLE(a) && a.sessionId && !busy && a.status !== "blocked" ? { l: "Schlafen legen", sep: true, act: () => H.sleepAgent(a.id) } : null,
      { l: "Agent beenden", kind: "danger", act: () => H.confirmSheet("Agent beenden?", T("{agent} wird beendet. Die Sitzung lässt sich später fortsetzen.", { agent: H.kindName(a) }), [
        { l: "Beenden, Shell offen lassen", kind: "primary", act: () => H.endAgent(a.id, true) },
        { l: "Beenden und Fenster schließen", kind: "danger", act: () => H.endAgent(a.id, false) },
        { l: "Abbrechen" }]) },
    ];
  }
  ctxAdd({ sel: ".card[data-card]", touch: true, title: "Agent", items: el => {
    if (el.classList.contains("sleeping")) {
      const z = H.sleepers().find(x => x.id === el.dataset.card), wake = el.querySelector("[data-wake]"), rm = el.querySelector("[data-forget]");
      return [
        wake ? { l: "Aufwecken", act: () => wake.click() } : null,
        z && z.sessionId ? { l: "Sitzungs-ID kopieren", act: () => copy(z.sessionId) } : null,
        ...tempItems(z),
        rm ? { l: "Aus der Liste entfernen", kind: "danger", act: () => H.forgetSleeper(rm.dataset.forget) } : null,
      ];
    }
    if (el.classList.contains("ended")) {
      const x = H.endedByKey(el.dataset.card.replace(/^ended:/, "")), go = el.querySelector("[data-ended-open]"), rm = el.querySelector("[data-ended-forget]");
      return [
        go && x && x.sessionId ? { l: "Fortsetzen", act: () => go.click() } : null,
        x && x.cwd ? { l: "Ordner kopieren", act: () => copy(x.cwd) } : null,
        x && x.sessionId ? { l: "Sitzungs-ID kopieren", act: () => copy(x.sessionId) } : null,
        rm ? { l: "Aus der Liste entfernen", kind: "danger", act: () => H.forgetEnded(rm.dataset.endedForget) } : null,
      ];
    }
    return agentItems(byId(el.dataset.card), true);
  } });
  ctxAdd({ sel: ".dhead", items: () => (state.agent && !state.shell ? agentItems(byId(state.agent), false) : []) });
  // Shell
  ctxAdd({ sel: ".shell", touch: true, title: "Shell", items: el => {
    const o = el.querySelector("[data-shell]"), st = el.querySelector("[data-agent-here]"), cl = el.querySelector("[data-close-shell]");
    const x = o && H.shellById(o.dataset.shell);
    return [
      o ? { l: "Öffnen", act: () => o.click() } : null,
      st ? { l: "Agent hier starten", act: () => st.click() } : null,
      x && x.cwd ? { l: "Ordner kopieren", act: () => copy(x.cwd) } : null,
      cl ? { l: "Shell schließen", kind: "danger", act: () => cl.click() } : null,
    ];
  } });
  // Projekt: Kachel in der Übersicht
  ctxAdd({ sel: ".space[data-project]", touch: true, title: "Projekt", items: el => {
    const dir = el.dataset.project;
    return [
      { l: "Öffnen", act: () => el.click() },
      H.canFav && H.canFav(dir) ? { l: H.isFav(dir) ? "Favorit entfernen" : "Als Favorit merken", act: () => H.toggleFav(dir, !H.isFav(dir)) } : null,
      H.canFav && H.canFav(dir) && !dir.endsWith("/__TEMP__") ? { l: H.isArch(dir) ? "Aus dem Archiv holen" : "Archivieren", act: () => H.toggleArch(dir, !H.isArch(dir)) } : null,
      { l: "Ordner kopieren", act: () => copy(dir) },
    ];
  } });
  // Dateien: Zeile im Datei-Browser und geänderte Datei in der Git-Ansicht
  const relToChat = p => { if (!$("#msg")) return null; return { l: "Im Chat erwähnen", act: () => intoComposer(p + " ") }; };
  ctxAdd({ sel: ".frow[data-fopen], .frow[data-fdir]", touch: true, title: "Datei", items: el => {
    const p = el.dataset.fopen != null ? el.dataset.fopen : el.dataset.fdir;
    return [{ l: "Öffnen", act: () => el.click() }, { l: "Pfad kopieren", act: () => copy(p) }, { l: "Name kopieren", act: () => copy(p.split("/").pop()) }];
  } });
  ctxAdd({ sel: "[data-gfile]", touch: true, title: "Datei", items: el => {
    const box = el.closest(".gfile"), dis = box && box.querySelector("[data-gdiscard]"), p = el.dataset.gfile;
    return [
      { l: box && box.classList.contains("open") ? "Änderungen zuklappen" : "Änderungen ansehen", act: () => el.click() },
      { l: "Pfad kopieren", act: () => copy(p) },
      relToChat(p),
      dis && state.agent ? { l: "Verwerfen", kind: "danger", act: () => H.discardFile(state.agent, p) } : null,
    ];
  } });
  // Idee im Backlog (am Handy nur über den Rahmen der Karte, der Text öffnet das Bearbeiten)
  ctxAdd({ sel: ".blcard", title: "Idee", items: el => {
    const tx = el.querySelector(".bltext"), go = n => { const b = el.querySelector(n); return b ? () => b.click() : null; };
    return [
      tx && tx.textContent.trim() ? { l: "Text kopieren", act: () => copy(tx.textContent.trim(), "Text kopiert") } : null,
      go("[data-bl-edit]") ? { l: "Bearbeiten", act: go("[data-bl-edit]") } : null,
      go("[data-bl-start]") ? { l: "Starten", act: go("[data-bl-start]") } : null,
      go("[data-bl-del]") ? { l: "Löschen", kind: "danger", act: go("[data-bl-del]") } : null,
    ];
  } });
})();
