// herdr App, Teil split.js. Geteilte Ansicht: zwei Agents eines Projekts nebeneinander, links und rechts, ab 768 px Breite.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
//
// Die App kennt genau einen offenen Agent (state.agent, #msg, #feedScroll). Darum ist jede Seite ein eigener Rahmen mit der
// App darin (/?split=a, /?split=b), der nur den Chat seines Agents zeigt: Verlauf, Eingabe und Status einer Seite können so
// nicht beim anderen landen. Die äußere App führt Liste, Reiter, Teilung und welche Seite aktiv ist (state.agent). Der
// Rahmen erreicht sie über H.up, sie ihn über win(). Entwürfe, Anhänge und Gesehenes sind dieselben Objekte (core.js, chat.js).
(function () {
  const H = window.HerdrApp;
  const { $, app, byId, esc, isDesk, projDir, state, store, T, toast, up } = H;

  // Stand eines Chats mitnehmen, wenn er zwischen voller Breite und Seite wechselt: Verlauf, Ansicht und Stelle (als Anteil,
  // die Breite ist ja eine andere). null: am Ende
  function chatSpot() {
    const id = state.agent, fs = $("#feedScroll"), F = H.feeds[id];
    if (!id) return null;
    return { id, view: state.view, feed: F ? JSON.stringify(F) : "", at: fs && fs.clientHeight && !H.feedStick ? fs.scrollTop / Math.max(1, fs.scrollHeight) : null };
  }
  function chatRestore(s) {
    if (!s || s.id !== state.agent) return;
    if (s.feed && !H.feeds[s.id]) { try { H.feeds[s.id] = JSON.parse(s.feed); } catch (_) {} }
    state.view = s.view; H.renderMain();
    if (s.view === "changes") H.loadChanges(s.id); else if (s.view === "term") H.pollScreen();
    const fs = $("#feedScroll");
    if (fs && s.at != null) { fs.scrollTop = s.at * fs.scrollHeight; H.feedStick = false; }
  }

  // ---------- Im Rahmen: eine Seite ----------
  if (up) {
    const key = new URLSearchParams(location.search).get("split");
    const IC = p => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
    const BIG = IC('<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>'), SMALL = IC('<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>'), X = IC('<path d="M6 6l12 12M18 6 6 18"/>');
    const zoomed = () => up.splitZoomed();
    // Kopf der Seite: wer hier antwortet. Der volle Pfad erscheint wie sonst am Projektnamen (agentreiter.js)
    const splitHead = a => '<div class="t splitwho">' + H.kindBadge(a) + '<button type="button" class="agproj" data-agpath="' + esc(H.home(a.cwd)) + '" data-noi18n><b>' + esc(a.title || a.project) + '</b></button></div>';
    const splitBtns = () => '<button type="button" class="iconbtn" data-split-zoom aria-pressed="' + zoomed() + '" title="' + (zoomed() ? "Wieder beide Seiten zeigen" : "Diese Seite groß zeigen") + '">' + (zoomed() ? SMALL : BIG) + '</button>' +
      '<button type="button" class="iconbtn" data-split-close title="Diese Seite schließen, der Agent läuft weiter">' + X + '</button>';
    // Den Agent zeigen, den die äußere App für diese Seite vorsieht. Nie einen anderen, auch nicht, solange er fehlt
    function splitFollow() {
      const id = up.splitWant(key);
      if (!id || state.agent === id || !byId(id)) return;
      H.openAgent(id, true); chatRestore(up.splitSpot(id)); up.splitReady(id);
    }
    const focus = () => up.splitFocus(key);
    document.addEventListener("pointerdown", focus, true);
    document.addEventListener("focusin", focus, true);
    document.addEventListener("click", e => {
      const b = e.target.closest && e.target.closest("[data-split-zoom], [data-split-close]"); if (!b) return;
      e.preventDefault(); e.stopPropagation(); focus();
      if (b.hasAttribute("data-split-zoom")) up.splitZoom(); else up.splitClose(key);
    }, true);
    // Kürzel der Seitenleisten gelten auch, wenn der Fokus in einer Seite steht
    document.addEventListener("keydown", e => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === "KeyB" && up.isDesk()) { e.preventDefault(); up.togglePane(e.altKey ? "act" : "list"); }
    }, true);
    // Hell oder dunkel wurde außen umgestellt
    window.addEventListener("storage", e => { if (e.key === "herdr-theme" && window.THEME) window.THEME.set(e.newValue || "auto"); });
    H.share({ $msg: () => $("#msg"), chatRestore, chatSpot, splitBtns, splitFollow, splitHead });
    return;
  }

  // ---------- Außen ----------
  // Auch am Tablet hochkant, aber nicht am quer gehaltenen Handy
  const ROOM = matchMedia("(min-width: 768px) and (min-height: 500px)");
  const MIN = 320, BAR = 9;
  // Je Projekt: { l, r: [Fenster, Sitzung], a: aktive Seite, w: Anteil links in Prozent }. Gilt auf diesem Gerät
  let splits = store.get("splits", null);
  if (!splits || typeof splits !== "object" || Array.isArray(splits)) splits = {};
  const save = () => store.set("splits", splits);
  let on = false, zoom = false, left = "a", now = null, spots = {};

  const ref = id => { const a = byId(id); return [id, (a && a.sessionId) || null]; };
  // Agent einer Seite: über die Sitzung (nach einem Neustart in anderem Fenster), sonst über das Fenster (nach /clear).
  // Startet er gerade neu oder fehlt die Verbindung zu herdr, bleibt die Seite stehen
  function find(dir, p) {
    if (!Array.isArray(p)) return null;
    const l = H.S.agents.filter(a => projDir(a) === dir), a = (p[1] && l.find(x => x.sessionId === p[1])) || l.find(x => x.id === p[0]);
    return a ? a.id : !H.S.ok || H.haelt(p[0]) ? p[0] : null;
  }
  function get(dir) {
    const s = splits[dir]; if (!s) return null;
    const l = find(dir, s.l), r = find(dir, s.r);
    return l && r && l !== r ? { dir, s, l, r } : null;
  }
  // Die Teilung, die gerade zu sehen sein soll: nur, wenn der offene Agent dazugehört
  function cur() {
    if (!ROOM.matches || !H.isListTab(state.tab) || state.shell || !state.agent) return null;
    const a = byId(state.agent), g = get(a ? projDir(a) : now && now.dir);
    return g && (g.l === state.agent || g.r === state.agent) ? g : null;
  }
  const sideOf = key => (key === left ? "l" : "r");
  const frame = key => $('#splitBox [data-f="' + key + '"] iframe');
  const keyOf = id => (now && on ? (now.l === id ? left : now.r === id ? (left === "a" ? "b" : "a") : null) : null);
  // Die App im Rahmen, sobald sie den Stand des Servers hat
  function win(key) { try { const w = key && frame(key).contentWindow.HerdrApp; return w && w.up && w.loaded && w.splitFollow ? w : null; } catch (_) { return null; } }
  const awake = dir => H.agMates(dir).filter(x => !x.sleeping);

  function build() {
    if ($("#splitBox")) return;
    const f = k => '<div class="sside" data-f="' + k + '"><iframe src="/?split=' + k + '" allow="microphone; clipboard-write; autoplay"></iframe></div>';
    $("#p-split").innerHTML = '<div class="agtabs gutter" id="agTabs"></div><div class="splitbox" id="splitBox">' + f("a") +
      '<div class="sdiv" role="separator" tabindex="0" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100" title="Ziehen ändert die Breite, Doppelklick stellt halb und halb"></div>' + f("b") + '</div>';
  }
  function dress() {
    const box = $("#splitBox"); if (!box || !now) return;
    const w = clamp(now.s.w);
    box.style.setProperty("--w", w / 100); box.classList.toggle("zoom", zoom);
    $("#splitBox .sdiv").setAttribute("aria-valuenow", String(Math.round(w)));
    for (const k of ["a", "b"]) {
      const el = frame(k).parentNode, s = sideOf(k), act = s === now.s.a, a = byId(now[s]);
      el.classList.toggle("left", s === "l"); el.classList.toggle("right", s === "r"); el.classList.toggle("active", act);
      // Verdeckt neben der großen Seite: behält Größe und Scrollstand, ist aber nicht erreichbar
      el.toggleAttribute("inert", zoom && !act);
      const t = T(s === "l" ? "Linke Seite: {agent}" : "Rechte Seite: {agent}", { agent: (a && (a.title || a.project)) || "" });
      if (frame(k).title !== t) frame(k).title = t;
    }
  }
  // Gegen den Zustand abgleichen. Läuft bei jedem Zeichnen und jedem Stand vom Server, die Rahmen bleiben dabei stehen
  function splitSync() {
    const g = cur(), pane = $("#p-split");
    if (!g) {
      if (on) {
        // Nur ausgeblendet (Einstellungen, anderes Projekt): Größe behalten, damit der Scrollstand der Seiten stimmt
        const r = pane.getBoundingClientRect(); pane.style.width = r.width + "px"; pane.style.height = r.height + "px";
        on = false; delete app.dataset.split; H.panesFit(false);
      }
      return false;
    }
    if (!now || now.dir !== g.dir) zoom = false;
    now = g; g.s.a = g.l === state.agent ? "l" : "r";
    // Neue Sitzung im selben Fenster (/clear) oder anderes Fenster: Verweise nachführen
    if (byId(g.l) && byId(g.r) && JSON.stringify([g.s.l, g.s.r]) !== JSON.stringify([ref(g.l), ref(g.r)])) { g.s.l = ref(g.l); g.s.r = ref(g.r); save(); }
    build();
    if (!on) { on = true; pane.style.width = pane.style.height = ""; app.dataset.split = "on"; H.panesFit(true); }
    dress();
    for (const k of ["a", "b"]) { const w = win(k); if (w) w.splitFollow(); }
    return true;
  }
  // Teilung ist weg: Rahmen abbauen
  function drop() { const p = $("#p-split"); p.innerHTML = ""; p.style.width = p.style.height = ""; on = false; now = null; zoom = false; spots = {}; delete app.dataset.split; H.panesFit(false); }

  // Agent auf eine Seite legen ("l", "r"). Ohne Teilung kommt der offene Agent auf die andere, ist es derselbe, ein weiterer
  function splitOpen(id, side) {
    const a = byId(id), dir = a && projDir(a); if (!a || !ROOM.matches) return;
    const g = on && now && now.dir === dir ? now : null;
    if (g) {
      side = side || (g.s.a === "l" ? "r" : "l");
      const there = g.l === id ? "l" : g.r === id ? "r" : null;
      if (there && there !== side) { splitSwap(); }
      else if (!there) g.s[side] = ref(id);
    } else {
      side = side || "r";
      const others = awake(dir).map(x => x.id).filter(x => x !== id), other = others.includes(state.agent) ? state.agent : others[0];
      if (!other) { toast("Dafür braucht das Projekt einen zweiten Agent"); return; }
      const s = chatSpot(); spots = s ? { [s.id]: s } : {};
      splits[dir] = { l: ref(side === "l" ? id : other), r: ref(side === "l" ? other : id), a: side, w: 50 };
      if ($("#splitBox")) drop();
    }
    save(); H.openAgent(id);
  }
  // Teilung beenden: id bleibt offen, wieder in voller Breite
  function endWith(id) {
    const w = win(keyOf(id)), spot = w && w.chatSpot(), dir = now.dir;
    delete splits[dir]; save(); drop();
    if (spot && spot.feed) delete H.feeds[id];
    if (!byId(id)) return;
    H.openAgent(id); chatRestore(spot);
  }
  // key: Seite, die zugeht. Ohne Angabe die nicht aktive
  function splitClose(key) {
    if (!on || !now) return;
    const gone = key ? sideOf(key) : now.s.a === "l" ? "r" : "l";
    endWith(gone === "l" ? now.r : now.l);
  }
  function splitSwap() {
    if (!on || !now) return;
    const s = now.s; [s.l, s.r] = [s.r, s.l]; [now.l, now.r] = [now.r, now.l]; s.a = s.a === "l" ? "r" : "l"; s.w = 100 - clamp(s.w);
    left = left === "a" ? "b" : "a"; save(); dress(); H.agSync();
  }
  function splitZoom() {
    if (!on) return;
    zoom = !zoom; dress(); H.agSync();
    for (const k of ["a", "b"]) { const w = win(k); if (w) w.renderMain(); }
  }
  // Eine Seite wurde angefasst: sie ist jetzt die aktive
  function splitFocus(key) {
    if (H.actHide) H.actHide();
    if (!on || !now) return;
    const s = sideOf(key), id = now[s];
    if (state.agent === id) return;
    state.agent = id; now.s.a = s; save(); dress();
    H.setHash("#agent-" + id.replace(/:/g, "-")); H.renderList(); H.agSync();
  }
  // Vor dem Öffnen eines Agents (nav.js, openAgent): gehört er zur Teilung, wird seine Seite aktiv, sonst nimmt er den Platz
  // der aktiven Seite ein
  function splitShow(id) {
    const a = byId(id), dir = a && projDir(a); if (!a || !ROOM.matches || !splits[dir]) return;
    const g = get(dir);
    // Einer der beiden ist inzwischen weg: die Teilung gilt nicht mehr
    if (!g) { delete splits[dir]; save(); return; }
    if (g.l === id || g.r === id) g.s.a = g.l === id ? "l" : "r"; else g.s[g.s.a === "l" ? "l" : "r"] = ref(id);
    save();
  }
  // Neuer Stand vom Server (start.js): ist der Agent einer Seite weg (beendet, schläft), endet die Teilung mit dem anderen
  function splitGone() {
    if (!now || !H.S.ok || get(now.dir)) return;
    const there = [now.l, now.r].filter(byId);
    if (on && there.length) endWith(there[0]);
    else { delete splits[now.dir]; save(); drop(); }
  }
  // Cursor in das Eingabefeld der aktiven Seite, wie sonst nach dem Öffnen am Rechner
  function splitFocusMsg() {
    const w = win(keyOf(state.agent)), f = frame(keyOf(state.agent)); if (!w || !f) return;
    const ta = w.$msg(); if (ta && !ta.closest("[inert]")) try { f.contentWindow.focus(); ta.focus({ preventScroll: true }); } catch (_) {}
  }
  // Rahmen fertig geladen: jetzt geht der Cursor hinein, falls man nicht gerade außen tippt
  function splitReady(id) { if (state.agent === id && isDesk() && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName)) splitFocusMsg(); }
  // Entwurf von außen geändert (actions.js, writeDraft): Feld im Rahmen nachführen
  function splitField(id, v) { const w = win(keyOf(id)), ta = w && w.state.agent === id && w.$msg(); if (ta && ta.value !== v) { ta.value = v; w.autoGrow(ta); } }

  // ---------- Reiter: Knöpfe, Menü, Ablegen ----------
  const IC_SPLIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M12 5v14"/></svg>';
  const IC_SWAP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h13l-3.5-3.5M17 17H4l3.5 3.5"/></svg>';
  function splitTabBtns(a) {
    if (!ROOM.matches) return "";
    const more = awake(projDir(a)).length > 1, t = on ? "Teilung schließen" : more ? "Geteilte Ansicht: zweiten Agent daneben öffnen" : "Dafür braucht das Projekt einen zweiten Agent";
    return (on ? '<button type="button" class="iconbtn agsplit" data-split-swap title="Seiten tauschen" aria-label="Seiten tauschen">' + IC_SWAP + '</button>' : "") +
      '<button type="button" class="iconbtn agsplit' + (more ? "" : " off") + '" data-split-toggle aria-pressed="' + on + '" aria-disabled="' + !more + '" title="' + t + '" aria-label="' + t + '">' + IC_SPLIT + '</button>';
  }
  function splitItems(id) {
    const a = byId(id); if (!a || !ROOM.matches) return [];
    if (on && now && (now.l === id || now.r === id)) return [
      { l: "Seiten tauschen", act: splitSwap, sep: true },
      { l: zoom ? "Wieder beide Seiten zeigen" : "Diese Seite groß zeigen", act: () => { splitFocus(keyOf(id)); splitZoom(); } },
      { l: "Diese Seite schließen", act: () => splitClose(keyOf(id)) }];
    return awake(projDir(a)).length > 1 && id !== state.agent ? [{ l: "Daneben öffnen", act: () => splitOpen(id) }] : [];
  }
  function toggle(btn) {
    if (on) { splitClose(); return; }
    const a = byId(state.agent); if (!a) return;
    const l = awake(projDir(a)).filter(x => x.id !== a.id);
    if (l.length < 2) { if (l[0]) splitOpen(l[0].id); else toast("Dafür braucht das Projekt einen zweiten Agent"); return; }
    H.ctxMenu(btn, l.map(x => ({ l: x.title || x.project, raw: true, act: () => splitOpen(x.id) })), "Daneben öffnen");
  }
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-split-toggle], [data-split-swap]"); if (!t) return;
    if (t.hasAttribute("data-split-swap")) splitSwap(); else toggle(t);
  });
  // Reiter wird über den Chat gezogen (agentreiter.js): Hälfte zeigen, auf der er landet. null: nicht über dem Chat
  let mark = null;
  function splitZone(id, x, y) {
    const area = $(on ? "#splitBox" : "#p-main"), bar = $("#agTabs"), a = byId(id);
    let side = null;
    if (id && a && ROOM.matches && area && bar && awake(projDir(a)).length > 1) {
      const r = area.getBoundingClientRect(), top = bar.getBoundingClientRect().bottom;
      if (y > top + 12 && y < r.bottom && x > r.left && x < r.right) {
        const cut = on && !zoom ? r.left + BAR / 2 + (r.width - BAR) * clamp(now.s.w) / 100 : r.left + r.width / 2;
        side = x < cut ? "l" : "r";
        if (!mark) { mark = document.createElement("div"); mark.className = "splitdrop"; document.body.appendChild(mark); }
        const lft = side === "l" ? r.left : cut, w = side === "l" ? cut - r.left : r.right - cut;
        Object.assign(mark.style, { left: lft + "px", top: top + "px", width: w + "px", height: r.bottom - top + "px" });
        mark.innerHTML = "<span data-noi18n>" + esc(T(side === "l" ? "Links öffnen" : "Rechts öffnen")) + "</span>";
      }
    }
    if (!side && mark) { mark.remove(); mark = null; }
    return side;
  }

  // ---------- Trenner ----------
  function clamp(w) {
    const box = $("#splitBox"), full = box ? box.clientWidth - BAR : 0, min = full > 0 ? Math.min(50, MIN / full * 100) : 20;
    return Math.max(min, Math.min(100 - min, Number(w) || 50));
  }
  const setW = w => { now.s.w = clamp(w); dress(); };
  let drag = false;
  document.addEventListener("pointerdown", e => {
    const d = e.target.closest && e.target.closest(".sdiv"); if (!d || e.button || !now) return;
    e.preventDefault(); drag = true; app.classList.add("noframe");
    try { d.setPointerCapture(e.pointerId); } catch (_) {}
  });
  document.addEventListener("pointermove", e => {
    if (!drag || !now) return;
    const r = $("#splitBox").getBoundingClientRect(); setW((e.clientX - r.left - BAR / 2) / (r.width - BAR) * 100);
  });
  ["pointerup", "pointercancel"].forEach(n => document.addEventListener(n, () => { if (!drag) return; drag = false; app.classList.remove("noframe"); save(); }));
  document.addEventListener("dblclick", e => { if (now && e.target.closest && e.target.closest(".sdiv")) { setW(50); save(); } });
  document.addEventListener("keydown", e => {
    if (!now || !e.target.closest || !e.target.closest(".sdiv")) return;
    const d = { ArrowLeft: -2, ArrowRight: 2 }[e.key]; if (!d) return;
    e.preventDefault(); setW(clamp(now.s.w) + d); save();
  });

  H.share({ chatRestore, chatSpot, splitClose, splitField, splitFocus, splitFocusMsg, splitGone, splitItems, splitOpen, splitShow, splitReady, splitSwap, splitSync, splitTabBtns, splitZone, splitZoom,
    splitOn: () => on, splitShows: id => !!keyOf(id), splitZoomed: () => zoom, splitWin: id => win(keyOf(id)),
    splitWant: key => (now ? now[sideOf(key)] : null), splitSpot: id => { const s = spots[id]; delete spots[id]; return s || null; } });
})();
