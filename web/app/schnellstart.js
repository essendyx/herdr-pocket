// herdr App, Teil schnellstart.js. Schnellstart: schmale Reihe unter dem Kopf der Liste, je Lieblingsprojekt ein Knopf.
// Ein Tipp startet dort sofort einen neuen Agent (Art, Modell, Effort und Modus wie beim letzten neuen Agent) und öffnet ihn.
// Rechtsklick oder langer Druck: alle Optionen, Projekt öffnen, Favorit entfernen. Ohne Favoriten ist die Reihe weg.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, esc, T, toast, canFav, favDirs, isArch, projName } = H;
  const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  // Ordner, in denen gerade einer startet: ein zweiter Tipp startet keinen zweiten
  const starting = new Set();
  // Fest nach Namen sortiert, damit jeder Knopf an seinem Platz bleibt. Nur Ordner direkt im Projektordner, dort startet der Server
  const dirs = () => favDirs().filter(d => canFav(d) && !isArch(d)).sort((a, b) => projName(a).localeCompare(projName(b), "de"));
  function quickSync() {
    const el = $("#qstart"); if (!el) return;
    const l = H.loaded ? dirs() : [];
    const html = l.map(d => {
      const n = projName(d), t = esc(T("Neuer Agent in {projekt}", { projekt: n })), on = starting.has(d);
      return '<button type="button" class="qstartb" data-quickstart="' + esc(d) + '" title="' + t + '" aria-label="' + t + '"' + (on ? ' aria-busy="true"' : "") + ' data-noi18n>' + PLUS + '<span>' + esc(n) + '</span></button>';
    }).join("");
    if (el.innerHTML !== html) H.keepFocus(el, () => H.morph(el, html));
    el.hidden = !l.length;
  }
  async function start(dir) {
    if (starting.has(dir)) return;
    starting.add(dir); quickSync();
    try { await H.startWithDraft(projName(dir), ""); }
    catch (e) { toast(e.message); }
    finally { starting.delete(dir); quickSync(); }
  }
  document.addEventListener("click", e => { const b = e.target.closest && e.target.closest("[data-quickstart]"); if (b) start(b.dataset.quickstart); });
  H.share({ quickSync });
  H.ctxAdd({ sel: "[data-quickstart]", touch: true, title: el => projName(el.dataset.quickstart), items: el => {
    const dir = el.dataset.quickstart;
    return [
      { l: "Mit Optionen starten …", act: () => H.openSheet(projName(dir)) },
      { l: "Projekt öffnen", act: () => H.projShow(dir) },
      { l: "Favorit entfernen", sep: true, act: () => H.toggleFav(dir, false) },
    ];
  } });
  quickSync();
})();
