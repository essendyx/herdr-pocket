// Hell oder dunkel: "auto" folgt dem Gerät, sonst fest. Je Gerät gemerkt. Läuft synchron im <head>, damit beim Laden
// nichts in der falschen Farbe aufblitzt; app.css wertet data-theme an <html> aus.
(function () {
  const KEY = "herdr-theme";
  const apply = v => {
    if (v === "light" || v === "dark") document.documentElement.dataset.theme = v;
    else delete document.documentElement.dataset.theme;
  };
  let cur = "auto";
  try { cur = localStorage.getItem(KEY) || "auto"; } catch (_) {}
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
