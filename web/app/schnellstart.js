// herdr App, Teil schnellstart.js. Schnellstart: je Lieblingsprojekt eine Kachel, am Rechner untereinander in der linken Leiste
// (#railfav), am Handy nebeneinander unter dem Kopf der Liste (#qstart). Ein Tipp startet dort sofort einen neuen Agent (Art, Modell,
// Effort und Modus wie beim letzten neuen Agent) und öffnet ihn. Reicht der Platz nicht, steht am Ende ein Knopf für alle Favoriten.
// Rechtsklick oder langer Druck: alle Optionen, Projekt öffnen, Favorit entfernen. Ohne Favoriten ist nichts davon zu sehen.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, esc, T, toast, canFav, favDirs, isArch, projName } = H;
  const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  const DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  const SIZE = 36, GAP = 7;   // wie .qtile und die Abstände in app.css
  // Ordner, in denen gerade einer startet: ein zweiter Tipp startet keinen zweiten
  const starting = new Set();
  // Fest nach Namen sortiert, damit jede Kachel an ihrem Platz bleibt. Nur Ordner direkt im Projektordner, dort startet der Server
  const dirs = () => favDirs().filter(d => canFav(d) && !isArch(d)).sort((a, b) => projName(a).localeCompare(projName(b), "de"));
  const label = d => T("Neuer Agent in {projekt}", { projekt: projName(d) });
  // Wie viele Kacheln passen: alle, sonst so viele, dass der Knopf für alle noch Platz hat. Ohne Maß (ausgeblendet) alle
  function quickFit(n, space) {
    if (space <= 0 || n * (SIZE + GAP) - GAP <= space) return n;
    return Math.max(0, Math.floor((space + GAP) / (SIZE + GAP)) - 1);
  }
  function space(el) {
    if (!(el.id === "railfav" ? el.clientHeight : el.clientWidth)) return 0;   // ausgeblendet: nichts zu messen
    const s = getComputedStyle(el), px = v => parseFloat(v) || 0;
    return el.id === "railfav" ? el.clientHeight - px(s.paddingTop) - px(s.paddingBottom) : el.clientWidth - px(s.paddingLeft) - px(s.paddingRight);
  }
  function paint(el, l) {
    const n = quickFit(l.length, space(el));
    const html = l.slice(0, n).map(d => '<button type="button" class="qtile" data-quickstart="' + esc(d) + '" aria-label="' + esc(label(d)) + '"' + (starting.has(d) ? ' aria-busy="true"' : "") + ' data-noi18n>' +
      H.projTile(d) + '<span class="qplus">' + PLUS + '</span></button>').join("") +
      (n < l.length ? '<button type="button" class="qtile qall" data-quickall aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(T("Alle Favoriten anzeigen ({n})", { n: l.length })) + '" data-noi18n>' + DOTS + '<small>' + esc(T("Alle")) + '</small></button>' : "");
    if (el.dataset.h !== html) { H.keepFocus(el, () => H.morph(el, html)); el.dataset.h = html; }
  }
  function quickSync() {
    const l = H.loaded ? dirs() : [], row = $("#qstart"), rail = $("#railfav");
    if (row) { row.hidden = !l.length; paint(row, l); }
    if (rail) { rail.classList.toggle("on", !!l.length); paint(rail, l); }
  }
  async function start(dir) {
    if (starting.has(dir)) return;
    starting.add(dir); quickSync();
    try { await H.startWithDraft(projName(dir), ""); }
    catch (e) { toast(e.message); }
    finally { starting.delete(dir); quickSync(); }
  }
  // Alle Favoriten mit Namen: am Rechner ein Menü neben der Leiste, am Handy ein Sheet
  function all(b) {
    const items = dirs().map(d => ({ l: projName(d), raw: true, ic: H.projTile(d), act: () => start(d) })), t = T("Neuer Agent in …");
    if (!H.isDesk()) { H.ctxMenu(b, items, t); return; }
    const r = b.getBoundingClientRect();
    H.ctxOpen([{ head: true, l: t }, ...items], r.right + 10, r.top, t, b);
  }
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-quickstart], [data-quickall]"); if (!b) return;
    hide();
    if (b.hasAttribute("data-quickall")) all(b); else start(b.dataset.quickstart);
  });
  // Name sofort beim Überfahren und bei Tastaturfokus. Liegt über allem, verschiebt also nichts
  let tip = null, tipOf = null;
  function hide() { if (tip) tip.remove(); tip = tipOf = null; }
  function show(b) {
    if (tipOf === b) return;
    hide(); tipOf = b;
    tip = document.createElement("div"); tip.className = "qtip"; tip.setAttribute("aria-hidden", "true"); tip.setAttribute("data-noi18n", "");
    tip.textContent = b.getAttribute("aria-label"); document.body.appendChild(tip);
    const r = b.getBoundingClientRect(), side = !!b.closest("#railfav");
    tip.style.left = (side ? r.right + 8 : Math.max(8, Math.min(r.left, innerWidth - tip.offsetWidth - 8))) + "px";
    tip.style.top = (side ? r.top + (r.height - tip.offsetHeight) / 2 : r.bottom + 6) + "px";
  }
  const tileOf = e => e.target.closest && e.target.closest(".qtile");
  document.addEventListener("pointerover", e => { const b = e.pointerType === "mouse" && tileOf(e); if (b) show(b); else if (tip) hide(); });
  document.documentElement.addEventListener("pointerleave", hide);
  document.addEventListener("focusin", e => { const b = tileOf(e); if (b && b.matches(":focus-visible")) show(b); });
  document.addEventListener("focusout", e => { if (tileOf(e)) hide(); });
  document.addEventListener("contextmenu", hide, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape") hide(); });

  H.share({ quickFit, quickSync });
  H.ctxAdd({ sel: "[data-quickstart]", touch: true, title: el => projName(el.dataset.quickstart), items: el => {
    const dir = el.dataset.quickstart;
    return [
      { l: "Mit Optionen starten …", act: () => H.openSheet(projName(dir)) },
      { l: "Projekt öffnen", act: () => H.projShow(dir) },
      { l: "Favorit entfernen", sep: true, act: () => H.toggleFav(dir, false) },
    ];
  } });
  // Fenster größer oder kleiner, Bereich dazugekommen: neu einteilen. Der Inhalt ändert die Größe der beiden Kästen nicht
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => quickSync()); ["#qstart", "#railfav"].forEach(s => { const el = $(s); if (el) ro.observe(el); }); }
  quickSync();
})();
