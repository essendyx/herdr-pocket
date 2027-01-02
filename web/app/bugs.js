// herdr App, Teil bugs.js. Seite „Offene Bugs“ (Tab bugs, #bugs): offene Fehlermeldungen zu dieser App (server/bugs.ts), je Meldung
// ein Knopf, der einen Agent darauf ansetzt. Nur beim Betreiber: meldet der Server keine bugs im Zustand, legt dieser Teil
// auch keine Knöpfe in die Navigation und lädt nichts.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, esc, state, T, toast } = H;
  let v = null, loading = false, again = false, fresh = false;
  const openOnes = new Set();   // aufgeklappte Meldungen
  const starting = new Set();

  const on = () => typeof H.S.bugs === "number";
  const svg = d => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  const BUG = svg('<path d="M8 9a4 4 0 0 1 8 0M7 9h10v5a5 5 0 0 1-10 0zM12 9v10M3.5 12.5H7M17 12.5h3.5M4.5 6.5 7.5 9M19.5 6.5l-3 2.5M4.5 19l3.2-2.6M19.5 19l-3.2-2.6"/>');
  // Knöpfe der Navigation entstehen erst mit der Freischaltung: am Rechner unter Aktivität, am Handy oben neben den offenen Punkten
  function sync() {
    const have = document.querySelectorAll("[data-bugs-nav]");
    if (!on()) { have.forEach(b => b.remove()); v = null; return; }
    if (!have.length) {
      const badge = '<span class="badge" data-bugs-badge hidden>0</span>', t = esc(T("Offene Bugs")), act = $('#rail [data-tab="activity"]'), pt = $("#p-list .topbar .ptbtn");
      if (act) act.insertAdjacentHTML("afterend", '<button class="rl" type="button" data-tab="bugs" data-bugs-nav data-noi18n title="' + t + '">' + BUG + '<span class="rlname">Bugs</span>' + badge + "</button>");
      if (pt) pt.insertAdjacentHTML("beforebegin", '<button class="iconbtn prwbtn mobile-only" type="button" data-tab="bugs" data-bugs-nav data-noi18n title="' + t + '" aria-label="' + t + '">' + BUG + badge + "</button>");
      H.markTabs();
    }
    H.navCount(H.S.bugs, "data-bugs-badge");
  }

  // refresh: den Server bei GitHub nachsehen lassen, sonst nur seinen Stand holen
  function load(refresh) {
    if (!on()) return;
    if (loading) { again = true; return; }
    loading = true; fresh = !!refresh; if (refresh) rerender();
    (refresh ? API.post("/api/bugs/refresh", {}) : API.get("/api/bugs")).then(x => { if (x && Array.isArray(x.items)) v = x; }, e => { if (refresh) toast(e.message); })
      .finally(() => { loading = fresh = false; rerender(); if (again) { again = false; load(); } });
  }
  const rerender = () => { if (state.tab === "bugs") H.renderMain(); };

  const clock = d => d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
  const when = ts => { const d = new Date(ts); return isNaN(d) ? "" : d.toDateString() === new Date().toDateString() ? clock(d) : I18N.date(d, { day: "numeric", month: "short" }) + ", " + clock(d); };
  const SEV = { high: "Hoch", mid: "Mittel", low: "Niedrig" }, KIND = { chat: "Chat-Bericht", meldung: "Meldung" };
  const gh = u => /^https:\/\/github\.com\//.test(u || "");
  function card(b) {
    const w = b.work, pr = w && w.pr, busy = starting.has(b.number) || b.starting, op = openOnes.has(b.number);
    const meta = ["#" + b.number, KIND[b.kind] ? T(KIND[b.kind]) : "", b.version, when(b.created)].filter(Boolean).map(esc).join(" · ");
    const pill = pr && pr.state === "open" ? '<span class="pill done">' + esc(T("PR #{n} offen", { n: pr.number })) + "</span>"
      : w && w.live ? '<span class="pill working">' + esc(T("Agent ist dran")) + "</span>" : b.severity === "high" ? '<span class="pill blocked">' + esc(T(SEV.high)) + "</span>" : SEV[b.severity] ? '<span class="pill">' + esc(T(SEV[b.severity])) + "</span>" : "";
    // Läuft ein Agent oder wartet ein PR, führt der Hauptknopf dorthin. Sonst startet er einen (neuen) Agent
    const main = w && w.live ? '<button type="button" class="btn primary" data-bug-chat="' + b.number + '">' + esc(T("Zum Chat")) + "</button>"
      : pr && pr.state === "open" ? (gh(pr.url) ? '<a class="btn primary" href="' + esc(pr.url) + '" target="_blank" rel="noopener">' + esc(T("PR ansehen")) + "</a>" : "")
      : '<button type="button" class="btn primary" data-bug-start="' + b.number + '"' + (busy ? ' disabled aria-busy="true"' : "") + ">" + esc(busy ? T("Starte …") : w ? T("Neuen Agent starten") : T("Agent starten")) + "</button>";
    return '<li class="bugcard"><div class="bugtop"><b class="bugname">' + esc(b.title) + "</b>" + pill + '</div><div class="bugmeta">' + meta + "</div>" +
      '<div class="bugbtns">' + main + '<button type="button" class="btn" data-bug-more="' + b.number + '" aria-expanded="' + op + '">' + esc(op ? T("Zuklappen") : T("Meldung lesen")) + "</button>" +
        (gh(b.url) ? '<a class="btn" href="' + esc(b.url) + '" target="_blank" rel="noopener">GitHub</a>' : "") + "</div>" +
      (op ? '<pre class="bugbody">' + esc(b.body) + (b.cut ? "\n…" : "") + "</pre>" : "") + "</li>";
  }
  function html() {
    const head = '<div class="topbar gutter"><button type="button" class="iconbtn mobile-only" data-bug-back title="' + esc(T("Zurück")) + '" aria-label="' + esc(T("Zurück")) + '">' + svg('<path d="m15 18-6-6 6-6"/>') + "</button>" +
      '<div class="brand"><b style="font-size:20px">' + esc(T("Offene Bugs")) + '</b></div><button type="button" class="btn" data-bug-reload' + (fresh ? " disabled" : "") + ">" + esc(fresh ? T("Lade …") : T("Neu laden")) + "</button></div>";
    const wrap = x => '<div class="bugwrap" data-noi18n>' + head + '<div class="scroll gutter"><div class="bugpage">' + x + "</div></div></div>";
    if (!v || (!v.at && !v.error)) return wrap('<div class="empty">' + esc(T("Lade …")) + "</div>");
    const err = v.error ? '<div class="jempty"><b>' + esc(T("Meldungen konnten nicht geladen werden")) + "</b><p>" + esc(v.error) + "</p></div>" : "";
    return wrap(err + (v.items.length ? '<ul class="buglist">' + v.items.map(card).join("") + "</ul>"
      : v.error ? "" : '<div class="jempty"><b>' + esc(T("Keine offenen Bugs")) + "</b><p>" + esc(T("Neue Fehlermeldungen erscheinen hier von selbst.")) + "</p></div>") +
      (v.at ? '<p class="hint">' + esc(T("Stand {zeit}. Ist der Pull Request des Agents gemergt, schließt die App die Meldung.", { zeit: when(v.at) })) + "</p>" : ""));
  }
  const KEYS = ["data-bug-start", "data-bug-chat", "data-bug-more", "data-bug-reload"];
  function render(m) {
    const h = html(), a = document.activeElement;
    if (m.querySelector(".bugwrap") && m.dataset.bugs === h) return;
    const sc = m.querySelector(".bugwrap .scroll"), top = sc ? sc.scrollTop : 0, k = a && m.contains(a) && KEYS.find(x => a.hasAttribute(x)), val = k && a.getAttribute(k);
    m.innerHTML = h; m.dataset.bugs = h;
    const n = m.querySelector(".scroll"); if (n && top) n.scrollTop = top;
    const f = k && [...m.querySelectorAll("[" + k + "]")].find(x => x.getAttribute(k) === val); if (f) f.focus({ preventScroll: true });
  }
  async function start(n) {
    if (starting.has(n)) return;
    starting.add(n); rerender();
    try { const r = await API.post("/api/bugs/" + n + "/start", {}); toast(T("Agent gestartet")); await H.openWhenListed(r.pane); }
    catch (e) { toast(e.message); }
    finally { starting.delete(n); load(); rerender(); }
  }
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    const d = t.dataset;
    if (d.bugStart) { start(+d.bugStart); return true; }
    if (d.bugChat) { const b = v && v.items.find(x => x.number === +d.bugChat); if (b && b.work) H.openStarted(b.work); return true; }
    if (d.bugMore) { const n = +d.bugMore; if (!openOnes.delete(n)) openOnes.add(n); rerender(); return true; }
    if (t.hasAttribute("data-bug-reload")) { load(true); return true; }
    if (t.hasAttribute("data-bug-back")) { H.setTab(state.list); return true; }
    return false;
  }
  Object.assign(H, { bugsOn: on, bugsSync: sync, bugsLoad: load, bugsRender: render, bugsClick: click });
})();
