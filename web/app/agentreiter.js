// herdr App, Teil agentreiter.js. Reiterleiste im Chat: je Agent des Projekts ein Reiter, dahinter das Plus für einen weiteren
// Agent, und der Projektname im Kopf mit dem vollen Pfad als Hinweis.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, feat, home, isClaude, isDesk, KIND_NAME, loadModels, MODE, modelKey, morph, pickOf, projDir, projName, shown,
    sleepers, SHORT, state, T, toast } = H;

  // Reiter in der Reihenfolge des Servers, nicht nach Status: sonst wechselten sie beim Arbeiten die Plätze. Schlafende hinten
  const mates = a => { const d = projDir(a); return H.S.agents.filter(x => projDir(x) === d).concat(sleepers().filter(x => projDir(x) === d)); };
  const KIND_SHORT = { claude: "Cl", codex: "Cx", agy: "Ag", opencode: "Oc" };
  const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  let starting = false;

  function tabHTML(x, cur) {
    const st = x.sleeping ? "sleep" : shown(x), kind = x.kind || "claude", name = x.title || x.project, draft = !cur && H.hasDraft(x.id);
    const label = name + " (" + T(KIND_NAME[kind] || kind) + ", " + T(x.sleeping ? "schläft" : SHORT[st] || st) + (draft ? ", " + T("Entwurf") : "") + ")";
    return '<button type="button" role="tab" class="agtab' + (st === "blocked" ? " blocked" : "") + (x.sleeping ? " sleeping" : "") + (draft ? " hasdraft" : "") + '" ' +
      (x.sleeping ? 'data-wake="' + esc(x.sessionId) + '"' : 'data-agent="' + esc(x.id) + '"') + ' data-key="' + esc(x.id) + '" aria-selected="' + cur + '" title="' + esc(label) + '" aria-label="' + esc(label) + '" data-noi18n>' +
      '<span class="agk kind-' + esc(kind) + '" aria-hidden="true">' + esc(KIND_SHORT[kind] || kind.slice(0, 2)) + '<i class="dot ' + esc(st) + '"></i></span><span class="agt">' + esc(name) + '</span></button>';
  }
  const inner = a => '<div class="agscroll" role="tablist" aria-label="Agents im Projekt">' + mates(a).map(x => tabHTML(x, x.id === a.id)).join("") + '</div>' +
    '<button type="button" class="iconbtn agplus' + (starting ? " busy" : "") + '" data-agplus title="Weiterer Agent im Projekt, Rechtsklick für alle Optionen" aria-label="Weiterer Agent im Projekt">' + PLUS + '</button>';
  const agTabs = a => '<div class="agtabs gutter" id="agTabs">' + inner(a) + '</div>';
  const agProj = a => '<div class="t"><button type="button" class="agproj" data-agpath="' + esc(home(a.cwd)) + '" data-noi18n><b>' + esc(a.project) + '</b></button></div>';

  // Scrollstand je Projekt: beim Wechsel des Agents baut renderMain den Bereich neu auf
  const at = {};
  let last = null, el0 = null;
  function fades(el) {
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle("fl", el.scrollLeft > 2); el.classList.toggle("fr", max - el.scrollLeft > 2);
  }
  function reveal(el) {
    const t = el.querySelector('[aria-selected="true"]'); if (!t) return;
    const l = t.offsetLeft, r = l + t.offsetWidth, pad = 28;
    if (l - pad < el.scrollLeft) el.scrollLeft = Math.max(0, l - pad);
    else if (r + pad > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.min(r + pad - el.clientWidth, l - pad);
  }
  // Leiste nachführen: Status, Titel und Anzahl der anderen Agents ändern sich, ohne dass der Chat neu gezeichnet wird
  function agSync() {
    const bar = $("#agTabs"), a = byId(state.agent);
    if (!bar || !a) { last = el0 = null; return; }
    H.keepFocus(bar, () => morph(bar, inner(a)));
    const el = bar.querySelector(".agscroll"), dir = projDir(a);
    if (el !== el0) el.scrollLeft = at[dir] || 0;
    if (last !== a.id) reveal(el);
    el0 = el; last = a.id; at[dir] = el.scrollLeft;
    fades(el);
  }
  document.addEventListener("scroll", e => {
    const el = e.target; if (!el || el !== el0) return;
    const a = byId(state.agent); if (a) at[projDir(a)] = el.scrollLeft;
    fades(el);
  }, true);
  window.addEventListener("resize", () => { if (el0 && el0.isConnected) { reveal(el0); fades(el0); } });
  // Mausrad schiebt die Reiter seitlich, sobald sie nicht mehr alle hineinpassen (am Handy wischen)
  document.addEventListener("wheel", e => {
    const bar = e.target.closest && e.target.closest(".agtabs"), el = bar && bar.querySelector(".agscroll");
    if (!el || e.ctrlKey || el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? el.clientWidth : 1);
  }, { passive: false });
  // Pfeiltasten wechseln den Fokus zwischen den Reitern, geöffnet wird mit Enter oder Leertaste
  document.addEventListener("keydown", e => {
    const t = e.target.closest && e.target.closest(".agtab");
    if (!t || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const n = e.key === "ArrowLeft" ? t.previousElementSibling : t.nextElementSibling;
    e.preventDefault(); if (n) n.focus();
  });

  // Plus: sofort ein weiterer Agent im selben Projekt, mit Art, Modell, Effort und Modus des offenen
  async function start() {
    const a = byId(state.agent); if (!a || starting) return;
    const kind = a.kind || "claude";
    if (!feat().kinds.includes(kind)) { options(); return; }
    starting = true; agSync();
    try {
      await loadModels();
      const p = isClaude(a) ? pickOf(kind, { model: modelKey(a.model), effort: a.effort }) : a.model ? pickOf(kind, { model: a.model, effort: a.effort }) : {};
      const mode = isClaude(a) ? (MODE[a.mode] ? a.mode : "default") : kind === "opencode" ? a.mode || undefined : undefined;
      const r = await API.post("/api/agents", { agent: kind, project: projName(projDir(a)), mode, model: p.model, effort: p.effort, prompt: "" });
      toast("Agent gestartet");
      await H.openWhenListed(r.pane);
    } catch (e) { toast(e.message); }
    finally { starting = false; agSync(); }
  }
  // Rechtsklick oder langer Druck: der Dialog mit allen Optionen, das Projekt ist gewählt
  function options() { const a = byId(state.agent); if (a) H.openSheet(projName(projDir(a))); }
  let press = null, held = false;
  document.addEventListener("contextmenu", e => {
    if (!e.target.closest || !e.target.closest("[data-agplus]")) return;
    e.preventDefault(); clearTimeout(press); press = null;
    if (!held) options();
  }, true);
  document.addEventListener("pointerdown", e => {
    held = false; clearTimeout(press); press = null;
    if (e.pointerType === "mouse" || !e.target.closest || !e.target.closest("[data-agplus]")) return;
    press = setTimeout(() => { press = null; held = true; options(); }, 550);
  }, true);
  ["pointerup", "pointercancel"].forEach(n => document.addEventListener(n, () => { clearTimeout(press); press = null; if (held) setTimeout(() => { held = false; }, 400); }, true));

  // Voller Pfad: beim Überfahren, bei Tastaturfokus und beim Antippen des Projektnamens. Liegt über allem, verschiebt also nichts
  let tip = null;
  function hide() { if (tip) tip.remove(); tip = null; }
  function show(b) {
    hide();
    tip = document.createElement("div"); tip.className = "agtip"; tip.setAttribute("role", "tooltip"); tip.setAttribute("data-noi18n", "");
    tip.textContent = b.dataset.agpath; document.body.appendChild(tip);
    const r = b.getBoundingClientRect();
    tip.style.top = r.bottom + 4 + "px"; tip.style.left = Math.max(8, Math.min(r.left, window.innerWidth - tip.offsetWidth - 8)) + "px";
  }
  const pathOf = e => e.target.closest && e.target.closest("[data-agpath]");
  document.addEventListener("pointerover", e => { if (e.pointerType !== "mouse") return; const b = pathOf(e); if (b) { if (!tip) show(b); } else hide(); });
  document.documentElement.addEventListener("pointerleave", hide);
  document.addEventListener("focusin", e => { const b = pathOf(e); if (b && isDesk() && b.matches(":focus-visible")) show(b); });
  document.addEventListener("focusout", e => { if (pathOf(e)) hide(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") hide(); });
  document.addEventListener("click", e => {
    if (held) { held = false; e.preventDefault(); e.stopPropagation(); return; }
    const b = pathOf(e);
    if (b) { if (tip && !isDesk()) hide(); else show(b); return; }
    hide();
    if (e.target.closest && e.target.closest("[data-agplus]")) start();
  }, true);

  H.share({ agTabs, agProj, agSync });
})();
