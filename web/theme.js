// Hell oder dunkel: "auto" folgt dem Gerät, sonst fest. Gilt für alle Geräte: der Server gibt die Wahl als data-pref-theme
// an <html> mit, localStorage ist nur der Zwischenspeicher für ältere Server. Läuft synchron im <head>, damit beim Laden
// nichts in der falschen Farbe aufblitzt; app.css wertet data-theme an <html> aus.
(function () {
  // Eine Seite der geteilten Ansicht (app/split.js): nur der Chat, ohne Leisten und Liste
  if (/[?&]split=/.test(location.search) && window.parent !== window) document.documentElement.classList.add("embed");
  const KEY = "herdr-theme";
  const apply = v => {
    if (v === "light" || v === "dark") document.documentElement.dataset.theme = v;
    else delete document.documentElement.dataset.theme;
  };
  let cur = "auto";
  const srv = document.documentElement.getAttribute("data-pref-theme");
  if (srv !== null) { cur = srv; try { if (srv === "light" || srv === "dark") localStorage.setItem(KEY, srv); else localStorage.removeItem(KEY); } catch (_) {} }
  else try { cur = localStorage.getItem(KEY) || "auto"; } catch (_) {}
  if (cur !== "light" && cur !== "dark") cur = "auto";
  apply(cur);
  window.THEME = {
    get value() { return cur; },
    set(v) {
      cur = v === "light" || v === "dark" ? v : "auto";
      try { if (cur === "auto") localStorage.removeItem(KEY); else localStorage.setItem(KEY, cur); } catch (_) {}
      apply(cur);
    },
  };
})();
