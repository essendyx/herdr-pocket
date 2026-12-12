// herdr App, Teil kontext.js. Kontext-Füllstand im Agent-Kopf: Ring mit Prozent, ab 80 % gelb, ab 90 % rot mit Knopf
// "Kompaktieren", der den passenden Befehl ins Eingabefeld legt (dort lässt sich eine Anweisung ergänzen). Tippen auf den
// Ring zeigt die Token-Zahlen. Ohne bekannte Fenstergröße (z. B. Antigravity) bleibt die Anzeige weg (Server: ctxwin.ts).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, byId, esc, state, store, T } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const confirmSheet = (...a) => H.confirmSheet(...a);
  const toast = (...a) => H.toast(...a);
  const tok = (...a) => H.tok(...a);
  H.share({ ctxChip, ctxClick });

  // Befehl zum Kompaktieren je Agent; Claude und Antigravity nehmen eine Anweisung dahinter, deshalb mit Leerzeichen
  const COMPACT = { claude: "/compact ", codex: "/compact", opencode: "/compact", agy: "/compact " };
  const compactCmd = a => COMPACT[a.kind || "claude"] || "";
  const pct = a => Math.max(0, Math.min(100, Number(a.ctx) || 0));
  const level = p => (p >= 90 ? "hot" : p >= 80 ? "warn" : "");

  function ringSVG(p) {
    const r = 7, c = 2 * Math.PI * r;
    return '<svg viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="' + r + '" fill="none" stroke="var(--surface-2)" stroke-width="3"/><circle cx="9" cy="9" r="' + r + '" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="' + (c * p / 100).toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(-90 9 9)"/></svg>';
  }
  function ctxChip(a) {
    if (!a || !(Number(a.ctxWin) > 0)) return "";
    const p = pct(a), lv = level(p);
    return '<button type="button" class="cfg ctx' + (lv ? " " + lv : "") + '" data-ctx title="' + esc(T("Kontext-Füllstand")) + '">' + ringSVG(p) + p + ' %</button>' +
      (lv === "hot" && compactCmd(a) ? '<button type="button" class="cfg ctxcompact" data-ctxcompact>' + esc(T("Kompaktieren")) + '</button>' : "");
  }
  // Befehl ins Eingabefeld, nicht abschicken: man kann noch sagen, worauf es beim Zusammenfassen ankommt
  function intoComposer(a) {
    const cmd = compactCmd(a), ta = $("#msg");
    if (!cmd || !ta || state.agent !== a.id) return;
    if (ta.value.trim() && ta.value.trim() !== cmd.trim()) { toast("Im Eingabefeld steht schon Text. Erst senden oder leeren."); return; }
    ta.value = cmd; H.drafts[a.id] = cmd; store.set("drafts", H.drafts);
    H.autoGrow(ta); H.syncClear();
    ta.focus(); try { ta.setSelectionRange(cmd.length, cmd.length); } catch (_) {}
    toast(cmd.endsWith(" ") ? "Befehl steht im Eingabefeld. Anweisung ergänzen oder gleich senden." : "Befehl steht im Eingabefeld. Zum Kompaktieren senden.");
  }
  function ctxSheet(a) {
    const p = pct(a), lv = level(p), cmd = compactCmd(a);
    const nums = T("{p} % belegt: {tok} von {win} Token.", { p, tok: tok(Number(a.ctxTok) || 0), win: tok(Number(a.ctxWin) || 0) });
    const hint = lv === "hot" ? T("Fast voll. Jetzt kompaktieren, sonst fasst der Agent den Verlauf bald selbst zusammen.")
      : lv === "warn" ? T("Wird langsam voll. Kompaktieren fasst den bisherigen Verlauf zusammen und macht Platz.")
      : T("Noch genug Platz.");
    confirmSheet(T("Kontext-Füllstand"), nums + " " + hint, [
      ...(cmd && lv ? [{ l: "Jetzt kompaktieren", kind: "primary", act: () => intoComposer(a) }] : []),
      { l: "Schließen" },
    ]);
  }
  function ctxClick(t) {
    const a = byId(state.agent);
    if (t.hasAttribute("data-ctx")) { if (a) ctxSheet(a); return true; }
    if (t.hasAttribute("data-ctxcompact")) { if (a) intoComposer(a); return true; }
    return false;
  }
})();
