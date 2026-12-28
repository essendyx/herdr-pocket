// herdr App, Teil mehr.js. Menü „Weitere Bereiche“ im Kopf der Liste: Aufträge, Offene Punkte, Backlog, PR-Wächter und das Gespräch über alle
// Agents mit Symbol und Namen, dazu die Zähler. Am Handy fehlt darin, was schon in der unteren Leiste steht.
// Der Knopf zeigt die Zähler zusammen: rot, sobald ein PR hängt, sonst in der Farbe des Backlogs.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { isDesk, state, T } = H;
  const ic = d => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + d + '</svg>';
  const IC = {
    assistant: ic('<rect x="3" y="4.5" width="18" height="15" rx="4"/><path d="M8.5 9.5v2M15.5 9.5v2M8.5 15c1 .8 2.2 1.2 3.5 1.2s2.5-.4 3.5-1.2"/>'),
    jobs: ic('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6M12 2v3"/>'),
    points: ic('<path d="m3.5 6.5 1.5 1.5 3-3M3.5 17l1.5 1.5 3-3M12 7h8.5M12 17.5h8.5"/>'),
    backlog: ic('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/>'),
    prwatch: ic('<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V10a4 4 0 0 0-4-4h-2.5M14 3l-3 3 3 3"/>'),
    talk: ic('<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>'),
  };
  const count = { backlog: 0, prwatch: 0 };
  let points = 0;   // Offene Punkte: Anzahl nur im Menü. Sie sammeln sich, am Knopf würde die Zahl die anderen Zähler verdecken
  let prw = false;   // PR-Wächter nur, wo er etwas tun kann
  const button = () => document.querySelector("[data-more]");
  const short = n => (n > 99 ? "99+" : String(n));
  // Zähler einer Seite, an ihren eigenen Knöpfen (attr) und am Menüknopf
  function navCount(tab, n, attr) {
    count[tab] = n;
    document.querySelectorAll("[" + attr + "]").forEach(b => { b.textContent = short(n); b.hidden = !n; });
    paint();
  }
  function navPoints(n) { points = n; }
  function navPrw(on) { prw = on; paint(); }
  function paint() {
    const b = button(); if (!b) return;
    const pr = prw ? count.prwatch : 0, n = count.backlog + pr, g = b.querySelector(".badge");
    g.textContent = short(n); g.hidden = !n; g.classList.toggle("bad", pr > 0);
  }
  function moreItems() {
    const desk = isDesk(), page = (tab, l, n) => ({ l, ic: IC[tab], n: n ? short(n) : "", bad: tab === "prwatch", cur: state.tab === tab, act: () => H.setTab(tab) });
    return [
      desk && H.S.assistant ? page("assistant", T("Persönlicher Assistent")) : null,
      desk && H.hasJobs() ? page("jobs", T("Aufträge")) : null,
      page("points", T("Offene Punkte"), points),
      page("backlog", T("Backlog"), count.backlog),
      prw ? page("prwatch", T("PR-Wächter"), count.prwatch) : null,
      // Mit Assistent spricht er über die Agents, sonst braucht es eine KI für Gespräche. Beides nur mit mindestens einem Agent
      H.S.assistant && H.S.agents.length ? { l: H.asstTalkLabel(), ic: IC.talk, act: H.asstAgents } :
      H.hasAi() && H.S.agents.length && window.HerdrTalk ? { l: T("Gespräch über alle Agents"), ic: IC.talk, act: () => window.HerdrTalk.openAll(H.S.agents) } : null,
    ].filter(Boolean);
  }
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-more]"); if (!b) return;
    const r = b.getBoundingClientRect();
    H.ctxOpen(moreItems(), r.left, r.bottom + 4, T("Weitere Bereiche"), b);
  });
  H.share({ moreItems, navCount, navPoints, navPrw });
})();
