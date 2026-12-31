// herdr App, Teil panes.js. Seitenleisten am Rechner einklappen: links die Liste (die Symbolleiste daneben bleibt),
// rechts die Aktivität. Ab 1320 px ist die Aktivität eine eigene Spalte, offen bis man sie zuklappt (pro Gerät gemerkt).
// Darunter ist sie zu und legt sich auf Wunsch über den Inhalt; ein Klick daneben oder Esc schließt sie wieder.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { app, isDesk, state, store, T } = H;
  const WIDE = matchMedia("(min-width: 1320px)");
  let overlay = false;   // Aktivität über dem Inhalt (schmaler Bildschirm), nur bis zum Schließen
  // Geteilte Ansicht (split.js): reicht der Platz nicht für zwei Seiten, treten Aktivität und Liste solange zurück. Die
  // gemerkte Wahl bleibt. own: was man währenddessen selbst wieder aufgeklappt hat
  let fit = {}, own = {};
  const listKept = () => store.get("paneList", "open") !== "closed", actKept = () => WIDE.matches && store.get("paneAct", "open") !== "closed";
  const listOpen = () => !fit.list && listKept();
  function panesFit(on) {
    const next = {};
    if (!on) own = {};
    else if (isDesk()) {
      const w = window.innerWidth;
      let mid = w - 56 - (listKept() ? Math.max(320, Math.min(380, w * 0.3)) : 0) - (actKept() ? 320 : 56);
      if (mid < SIDES && actKept() && !own.act) { next.act = true; mid += 264; }
      if (mid < SIDES && listKept() && !own.list) next.list = true;
    }
    if (!!next.act === !!fit.act && !!next.list === !!fit.list) return;
    fit = next; apply();
  }
  const SIDES = 768;
  // Seite Aktivität (zeigt dasselbe) und Einstellungen (brauchen die Breite): dort keine Spalte und auch keine schmale
  // Leiste. Die gemerkte Wahl bleibt und gilt beim Verlassen wieder.
  const actNone = () => state.tab === "activity" || state.tab === "settings";
  const actOpen = () => isDesk() && !actNone() && (WIDE.matches ? !fit.act && actKept() : overlay);
  function apply() {
    const l = listOpen(), a = actOpen();
    app.dataset.list = l ? "open" : "closed";
    app.dataset.act = actNone() ? "none" : a ? "open" : "closed";
    document.querySelectorAll('[data-pane-toggle="list"]').forEach(b => { b.setAttribute("aria-expanded", String(l)); b.title = T(l ? "Seitenleiste einklappen (Strg+B)" : "Seitenleiste ausklappen (Strg+B)"); });
    document.querySelectorAll('[data-pane-toggle="act"]').forEach(b => {
      b.setAttribute("aria-expanded", String(a));
      b.setAttribute("aria-pressed", String(a));
      b.title = T(a ? "Aktivität ausblenden (Strg+Alt+B)" : "Aktivität einblenden (Strg+Alt+B)");
    });
    if (a) H.renderSide();
  }
  // Nach einem Seitenwechsel (renderAll)
  function sync() {
    if (actNone()) overlay = false;
    if ((app.dataset.act === "none") !== actNone()) apply();
  }
  function toggle(which) {
    if (which === "act" && actNone()) return;
    // Für die Teilung eingeklappt: nur für jetzt öffnen und wieder schließen
    if (fit[which] || own[which]) { own[which] = !!fit[which]; fit = { ...fit, [which]: !own[which] }; apply(); return; }
    if (which === "list") store.set("paneList", listOpen() ? "closed" : "open");
    else if (WIDE.matches) store.set("paneAct", actOpen() ? "closed" : "open");
    else overlay = !overlay;
    apply();
    // Nach dem Einklappen den Fokus nicht im Nichts lassen
    if (which === "act" && WIDE.matches) { const b = document.querySelector(actOpen() ? '#p-side .topbar [data-pane-toggle="act"]' : '.rail-act [data-pane-toggle="act"]'); if (b) b.focus({ preventScroll: true }); }
  }
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-pane-toggle]");
    if (t) { e.preventDefault(); e.stopPropagation(); toggle(t.dataset.paneToggle); return; }
    // Eingeklappte Liste: Agents und Projekte in der Symbolleiste klappen sie wieder auf, sonst zeigte der Klick nichts
    if (!listOpen() && e.target.closest && e.target.closest('#rail [data-tab="agents"], #rail [data-tab="projects"]')) toggle("list");
    // Über dem Inhalt: Klick daneben schließt (nicht in Dialogen, die darüber liegen)
    if (overlay && !WIDE.matches && !e.target.closest("#p-side, #sheetHost")) { overlay = false; apply(); }
  }, true);
  document.addEventListener("keydown", e => {
    if (!isDesk()) return;
    const mod = (e.ctrlKey || e.metaKey) && !e.shiftKey;
    if (mod && !e.altKey && e.key.toLowerCase() === "b") { e.preventDefault(); toggle("list"); return; }
    if (mod && e.altKey && (e.key.toLowerCase() === "b" || e.code === "KeyB")) { e.preventDefault(); toggle("act"); return; }
    // Esc schließt zuerst die Aktivität über dem Inhalt, bevor es an Agent oder Terminal geht
    if (e.key === "Escape" && !e.isComposing && overlay && !WIDE.matches && !document.querySelector("#sheetHost > *")) { e.preventDefault(); e.stopImmediatePropagation(); overlay = false; apply(); }
  }, true);
  // Breite wechselt: über dem Inhalt geöffnete Aktivität schließen, gemerkte Wahl für breite Bildschirme gilt wieder
  WIDE.addEventListener("change", () => { overlay = false; apply(); });
  matchMedia("(min-width: 960px)").addEventListener("change", apply);
  apply();
  // Klick in eine Seite der Teilung: gilt wie ein Klick neben die Aktivität über dem Inhalt
  const actHide = () => { if (overlay && !WIDE.matches) { overlay = false; apply(); } };
  Object.assign(H, { actHide, panesFit, actOpen, listOpen, panesSync: sync, togglePane: toggle });
})();
