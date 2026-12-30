// herdr App, Teil browser.js. Browser der Agents: Rahmen, Touch-Steuerung, Tastatur; renderAll.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, app, esc, hasJobs, markSeen, renderConn, renderList, renderMain, renderSide, setTab, state, store, T, toast,
    usesBrowser } = H;
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ openBrowser, renderAll, renderBrowser, repairBrowser, restartMenu, toggleBZoom, toggleKbd });
  // Browser-Ansicht: der Rahmen entsteht beim Öffnen des Tabs und verschwindet beim Verlassen (Stream aus), Kopfzeile bei jedem Zeichnen
  function renderBrowser() {
    const on = state.tab === "browser" && !!H.S.browser;
    app.dataset.tab = state.tab;
    document.querySelectorAll("[data-browser-only]").forEach(b => { b.hidden = !H.S.browser; });
    H.asstNav();
    document.querySelectorAll("[data-jobs-name]").forEach(b => { b.textContent = T(hasJobs() ? "Aufträge" : "Backlog"); const r = b.closest(".rl"); if (r) r.title = b.textContent; });

    const fr = $("#browserFrame");
    if (!on) { if (fr.firstChild) fr.innerHTML = ""; bhealth = null; paintWarn(); return; }
    if (!fr.querySelector("iframe")) {
      checkBrowser();
      // Ohne Steuerdienst kann die App im Docker-Betrieb nichts neu starten, dann fehlt der Knopf
      H.API.get("/api/settings/browser").then(b => { const c = b.canRestart !== false; if (c !== canRestart) { canRestart = c; renderBrowser(); } }).catch(() => {});
      const f = document.createElement("iframe");
      f.src = "/browser/";
      f.title = "Browser";
      f.setAttribute("allow", "clipboard-read; clipboard-write; fullscreen; autoplay; keyboard-map");
      fr.appendChild(f);
      if (TOUCH()) touchView(fr, f);
    }
    { const fi = fr.querySelector("iframe.fixed"); if (fi) bClampApply(fr, fi); }
    const users = H.S.agents.filter(usesBrowser);
    const who = users.length === 0 ? '<span class="bwho idle">Gerade nutzt kein Agent den Browser</span>'
      : users.length === 1 ? '<button type="button" class="bwho" data-agent="' + esc(users[0].id) + '"><span class="dot working"></span><b data-noi18n>' + esc(users[0].project) + '</b><span data-noi18n>' + esc(users[0].title || "") + '</span></button>'
      : '<span class="bwho warn" data-noi18n>' + esc(T("{n} Agents nutzen den Browser gleichzeitig:", { n: users.length })) + '</span>' + users.map(a => '<button type="button" class="bwho" data-agent="' + esc(a.id) + '"><span class="dot working"></span><b data-noi18n>' + esc(a.project) + '</b></button>').join("");
    $("#browserHead").innerHTML = '<div class="brand"><b>Browser</b></div><div class="bwhos">' + who + '</div>' +
      (TOUCH() ? '<button type="button" class="iconbtn" data-browser-zoom title="Ganze Seite oder 1:1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg></button>' : "") +
      '<button type="button" class="btn kbdbtn" data-browser-kbd aria-pressed="' + kbdOpen() + '" title="Handytastatur auf- und zumachen">' + KBD_SVG + '<span>Tastatur</span></button>' +
      '<button type="button" class="iconbtn" data-browser-reload title="Neu verbinden"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg></button>' +
      (canRestart ? '<button type="button" class="iconbtn" data-browser-restart aria-haspopup="menu" title="' + (bbusy ? "Startet neu …" : "Chrome oder Container neu starten") + '"' + (bbusy ? " disabled" : "") + '><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v9"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/></svg></button>' : "");
  }
  // Neustart auf Wunsch: erst wählen, dann bestätigen, denn er unterbricht jeden Agent, der den Browser gerade nutzt
  let canRestart = true;
  const RESTARTS = {
    chrome: { url: "/api/settings/browser/restart-chrome", l: "Chrome neu starten", q: "Chrome neu starten?", d: "Nur Chrome startet neu, der Container läuft weiter. Tabs und Anmeldungen bleiben, Fenster weiterer Profile gehen zu." },
    container: { url: "/api/settings/browser/restart", l: "Container neu starten", q: "Container neu starten?", d: "Der ganze Container startet neu, das dauert etwas länger. Offene Tabs gehen verloren, gespeicherte Anmeldungen bleiben." },
  };
  function restartMenu(btn) { H.ctxMenu(btn, Object.keys(RESTARTS).map(k => ({ l: RESTARTS[k].l, act: () => askRestart(k) })), "Browser neu starten"); }
  function askRestart(k) {
    const r = RESTARTS[k], users = H.S.agents.filter(usesBrowser);
    const warn = users.length ? T("Gerade in Benutzung, wird unterbrochen: {names}.", { names: [...new Set(users.map(a => a.project))].join(", ") }) + " " : "";
    H.confirmSheet(T(r.q), warn + T(r.d), [{ l: T(r.l), kind: users.length ? "danger" : "primary", act: () => { repairBrowser(k); } }, { l: T("Abbrechen") }], { raw: true });
  }
  // Zustand der Ansicht. Antwortet der Browser nicht oder nimmt er die Live-Verbindung nicht an, zeigt die eingebettete
  // Oberfläche nur endlos "WebSocket disconnected". Dann steht hier, was los ist, mit einem Knopf zur Abhilfe.
  let bhealth = null, bbusy = false, warnShown = "";
  function checkBrowser() {
    return fetch("/api/health/browser", { cache: "no-store" }).then(r => r.json()).then(h => {
      bhealth = h && typeof h.ok === "boolean" ? h : null; paintWarn(); return bhealth;
    }).catch(() => null);
  }
  function paintWarn() {
    const el = $("#browserWarn"); if (!el) return;
    const bad = !!bhealth && !bhealth.ok && state.tab === "browser";
    const html = !bad ? "" : '<div class="bwarn gutter" role="alert"><span>' +
      (bhealth.page ? "Der Browser nimmt die Live-Verbindung nicht an, das Bild bleibt deshalb aus." : "Der Browser antwortet nicht.") + '</span>' +
      '<button type="button" class="btn" data-browser-repair' + (bbusy ? " disabled" : "") + '>' + (bbusy ? "Startet neu …" : "Browser neu starten") + '</button></div>';
    if (warnShown !== html) { warnShown = html; el.innerHTML = html; }
    el.hidden = !bad;
  }
  // Neustart aus der App: Container oder nur Chrome neu starten, kurz warten, neu prüfen und die Ansicht neu verbinden. Auch der Systemzustand
  // in den Einstellungen nutzt das; läuft schon ein Neustart, bekommt ein zweiter Aufruf denselben. Ergebnis { ok, error }.
  let brepair = null;
  function repairBrowser(what) { return brepair || (brepair = doRepair(RESTARTS[what] || RESTARTS.container).finally(() => { brepair = null; })); }
  async function doRepair(what) {
    bbusy = true; paintWarn(); renderBrowser();
    let res;
    try {
      await H.API.post(what.url);
      let h = null;
      for (let i = 0; i < 10 && !(h && h.ok); i++) { await new Promise(r => setTimeout(r, REPAIR_WAIT)); h = await checkBrowser(); }
      if (h && h.ok) { toast("Browser läuft wieder"); const fr = $("#browserFrame"); if (fr) fr.innerHTML = ""; res = { ok: true }; }
      else { const m = "Der Neustart hat nicht geholfen. Einstellungen > Browser zeigt den Zustand"; toast(m); res = { ok: false, error: m }; }
    } catch (e) { toast(e.message); res = { ok: false, error: e.message || "Fehler" }; }
    bbusy = false; paintWarn(); renderBrowser();
    return res;
  }
  let REPAIR_WAIT = 2000;
  H.browserTest = { set wait(v) { REPAIR_WAIT = v; } };

  // Browser am Handy: feste Desktop-Größe, davon ein Ausschnitt. Wischen verschiebt den Ausschnitt, zwei Finger zoomen
  // nur die Ansicht, ein kurzer Tipp wird als Klick an die passende Stelle weitergereicht. Selkies stellt den Container-Browser
  // auf die Größe des Rahmens ein, die Seiten laufen also in Desktop-Größe statt in Handybreite.
  const TOUCH = () => matchMedia("(pointer: coarse)").matches;
  const BW = 1280, BH = 800;
  let bview = (() => { const v = store.get("bview", null); return v && v.z > 0 ? v : { z: 1, x: 0, y: 0 }; })();
  function bClampApply(box, f) {
    const vw = box.clientWidth, vh = box.clientHeight;
    const zmin = Math.max(0.1, Math.min(vw / BW, vh / BH) || 0);
    const v = bview;
    v.z = Math.min(3, Math.max(zmin, v.z));
    const cw = BW * v.z, ch = BH * v.z;
    v.x = cw <= vw ? -(vw - cw) / 2 : Math.min(cw - vw, Math.max(0, v.x));
    v.y = ch <= vh ? -(vh - ch) / 2 : Math.min(ch - vh, Math.max(0, v.y));
    f.style.transform = "translate(" + (-Math.round(v.x)) + "px, " + (-Math.round(v.y)) + "px) scale(" + Math.round(v.z * 1000) / 1000 + ")";
  }
  function bSave() { store.set("bview", bview); }
  function bFit() { const box = $("#browserFrame"); return box ? Math.max(0.1, Math.min(box.clientWidth / BW, box.clientHeight / BH) || 0) : 0.3; }
  function touchView(box, f) {
    f.style.width = BW + "px"; f.style.height = BH + "px";
    f.classList.add("fixed");
    const ov = document.createElement("div"); ov.className = "btouch"; box.appendChild(ov);
    bClampApply(box, f);
    let g = null;
    const pt = (t, r) => ({ x: t.clientX - r.left, y: t.clientY - r.top });
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) || 1;
    ov.addEventListener("touchstart", e => {
      e.preventDefault();
      const r = ov.getBoundingClientRect(), ts = [...e.touches].map(t => pt(t, r));
      // Zwei Finger: erst nach etwas Bewegung entscheiden, ob gezoomt (Abstand ändert sich) oder gescrollt wird (beide gemeinsam)
      if (ts.length >= 2) g = { kind: "two", d0: dist(ts[0], ts[1]), m0: mid(ts[0], ts[1]), last: mid(ts[0], ts[1]), z0: bview.z, x0: bview.x, y0: bview.y };
      else if (ts.length === 1) g = { kind: "one", s: ts[0], last: ts[0], t0: Date.now(), x0: bview.x, y0: bview.y, moved: false };
    }, { passive: false });
    ov.addEventListener("touchmove", e => {
      e.preventDefault();
      if (!g) return;
      const r = ov.getBoundingClientRect(), ts = [...e.touches].map(t => pt(t, r));
      if (g.kind === "two" && ts.length >= 2) {
        const m = mid(ts[0], ts[1]);
        if (Math.abs(dist(ts[0], ts[1]) / g.d0 - 1) > 0.12) g.kind = "pinch";
        else if (Math.hypot(m.x - g.m0.x, m.y - g.m0.y) > 12) {
          g.kind = "scroll";
          // Zeiger unter die Finger, damit das Element dort scrollt
          bMouse(f, "mousemove", (g.m0.x + bview.x) / bview.z, (g.m0.y + bview.y) / bview.z, 0);
          g.last = g.m0; g.ax = 0; g.ay = 0;
        }
      }
      if (g.kind === "scroll" && ts.length >= 2) {
        const m = mid(ts[0], ts[1]);
        // Fingerweg im Browser (Pixel) sammeln, je 120 px ein ganzer Radschritt: so folgt die Seite etwa dem Finger
        g.ax -= (m.x - g.last.x) / bview.z; g.ay -= (m.y - g.last.y) / bview.z; g.last = m;
        const px = (m.x + bview.x) / bview.z, py = (m.y + bview.y) / bview.z;
        while (Math.abs(g.ay) >= NOTCH) { const d = Math.sign(g.ay); bWheel(f, px, py, 0, d); g.ay -= d * NOTCH; }
        while (Math.abs(g.ax) >= NOTCH) { const d = Math.sign(g.ax); bWheel(f, px, py, d, 0); g.ax -= d * NOTCH; }
        return;
      }
      if (g.kind === "pinch" && ts.length >= 2) {
        const z = g.z0 * dist(ts[0], ts[1]) / g.d0, m = mid(ts[0], ts[1]);
        // Punkt unter den Fingern bleibt unter den Fingern
        const cx = (g.m0.x + g.x0) / g.z0, cy = (g.m0.y + g.y0) / g.z0;
        bview.z = z; bview.x = cx * z - m.x; bview.y = cy * z - m.y;
      } else if (g.kind === "one" && ts.length === 1) {
        const p = ts[0];
        if (Math.hypot(p.x - g.s.x, p.y - g.s.y) > 8) g.moved = true;
        g.last = p;
        if (g.moved) { bview.x = g.x0 - (p.x - g.s.x); bview.y = g.y0 - (p.y - g.s.y); }
      }
      bClampApply(box, f);
    }, { passive: false });
    ov.addEventListener("touchend", e => {
      e.preventDefault();
      if (g && g.kind === "one" && !g.moved && Date.now() - g.t0 < 600) bClick(f, (g.s.x + bview.x) / bview.z, (g.s.y + bview.y) / bview.z);
      if (!e.touches || !e.touches.length) { g = null; bSave(); }
    }, { passive: false });
    ov.addEventListener("touchcancel", () => { g = null; bSave(); });
  }
  // Klick in Selkies: Mausereignisse mit Koordinaten im Rahmen, Selkies rechnet sie in den Container-Bildschirm um
  function bTarget(f, x, y) {
    let doc, win;
    try { doc = f.contentDocument; win = f.contentWindow; } catch (_) { return null; }
    if (!doc || !win) return null;
    return { win, el: (doc.elementFromPoint && doc.elementFromPoint(x, y)) || doc.body };
  }
  function bMouse(f, type, x, y, buttons) {
    const t = bTarget(f, x, y); if (!t) return;
    t.el.dispatchEvent(new t.win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons, view: t.win }));
  }
  function bClick(f, x, y) { bMouse(f, "mousemove", x, y, 0); bMouse(f, "mousedown", x, y, 1); bMouse(f, "mouseup", x, y, 0); }
  // Scrollen: ein ganzer Radschritt je Ereignis (deltaMode 2 zählt Selkies als genau einen Schritt, im Container 120 px).
  // Pixelwerte vermeidet die App, weil Selkies daraus die Schrittgröße errät und viel zu weit scrollt.
  const NOTCH = 120;
  function bWheel(f, x, y, dx, dy) {
    const t = bTarget(f, x, y); if (!t || (!dx && !dy)) return;
    t.el.dispatchEvent(new t.win.WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, screenX: x, screenY: y, deltaX: dx, deltaY: dy, deltaMode: 2, view: t.win }));
  }
  function toggleBZoom() {
    const box = $("#browserFrame"), f = box && box.querySelector("iframe"); if (!f) return;
    const fit = bFit();
    bview.z = Math.abs(bview.z - fit) < 0.01 ? 1 : fit;
    bClampApply(box, f); bSave();
  }
  // Handytastatur für den Browser: Selkies übersetzt Eingaben in sein verstecktes Feld "keyboard-input-assist" in Tastendrücke.
  // Die Ansicht kommt von derselben Adresse, darum kann die App das Feld direkt fokussieren (im Tipp selbst, sonst öffnet iOS keine Tastatur).
  const KBD_ID = "keyboard-input-assist";
  const KBD_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>';
  function kbdInput() { const f = $("#browserFrame iframe"); try { return (f && f.contentDocument && f.contentDocument.getElementById(KBD_ID)) || null; } catch (_) { return null; } }
  function kbdOpen() { const i = kbdInput(); return !!i && i.ownerDocument.activeElement === i; }
  function kbdSync() { const b = document.querySelector("[data-browser-kbd]"); if (b) b.setAttribute("aria-pressed", String(kbdOpen())); }
  let kbdWas = null;
  // Vor dem Tipp merken, ob die Tastatur offen war: der Tipp außerhalb des Rahmens nimmt dem Feld sonst den Fokus
  document.addEventListener("pointerdown", e => { if (e.target.closest && e.target.closest("[data-browser-kbd]")) { kbdWas = kbdOpen(); e.preventDefault(); } }, true);
  function toggleKbd() {
    const i = kbdInput(), open = kbdWas === null ? kbdOpen() : kbdWas;
    kbdWas = null;
    if (!i) { toast("Browser lädt noch, gleich nochmal tippen"); return; }
    if (!i.dataset.herdrKbd) { i.dataset.herdrKbd = "1"; i.addEventListener("focus", kbdSync); i.addEventListener("blur", () => setTimeout(kbdSync, 0)); }
    if (open) i.blur();
    else { i.removeAttribute("aria-hidden"); i.value = ""; i.focus({ preventScroll: true }); }
    kbdSync();
  }
  function openBrowser() { if (H.S.browser) setTab("browser"); }
  function renderAll() { H.panesSync(); markSeen(); renderConn(); renderList(); renderMain(); renderSide(); renderBrowser(); if (window.HerdrApp.asstMini) window.HerdrApp.asstMini(); }
})();
