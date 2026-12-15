// herdr App, Teil picker.js. Auswahlliste mit Suchfeld im aufgeklappten Menü (wie in anderen Anwendungen).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
//
// H.picker(select, o) legt über ein vorhandenes <select> einen Knopf mit aufklappender Liste. Das <select> bleibt
// (versteckt) die Quelle der Wahrheit: Optionen, Gruppen und Wert kommen von dort, eine Wahl setzt seinen Wert und
// löst "change" aus. Neu gezeichnete Optionen (innerHTML) übernimmt die Liste von selbst.
// Optionen mit data-sub stehen eingerückt, data-hint steht klein daneben, data-action ist ein Befehl am Ende der
// Liste (immer sichtbar, z. B. "+ Neues Projekt"), data-more nur beim Suchen (z. B. Archiv).
// o: { search: Platzhalter des Suchfelds, minSearch: ab so vielen Einträgen gibt es das Suchfeld (Standard 6),
//      foot: () => HTML unter der Liste, action: (option, q) => Text des Befehls beim Suchen, label: aria-label }
(function () {
  const H = window.HerdrApp;
  const { esc, T } = H;
  let open = null, seq = 0;
  const CHEV = '<svg class="pk-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const LENS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const CHECK = '<svg class="pk-ck" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const label = x => (x.dataset.label || x.textContent).trim();
  // Treffer: jedes Wort des Suchtexts steckt im Text, Groß- und Kleinschreibung egal
  function matchQ(s, q) { const t = String(s).toLowerCase(); return String(q || "").toLowerCase().split(/\s+/).filter(Boolean).every(w => t.includes(w)); }
  const words = x => label(x) + " " + (x.dataset.hint || "");

  function picker(sel, o) {
    o = o || {};
    if (!sel || sel.dataset.pk) return;
    const id = "pk" + (++seq);
    sel.dataset.pk = id; sel.hidden = true; sel.tabIndex = -1;
    const box = document.createElement("div");
    box.className = "pk"; box.id = id;
    box.innerHTML = '<button type="button" class="pk-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="' + id + '-pop"' +
      (o.label ? ' aria-label="' + esc(o.label) + '"' : "") + (sel.id ? ' data-for="' + esc(sel.id) + '"' : "") + '><span class="pk-val"></span>' + CHEV + '</button>' +
      '<div class="pk-pop" id="' + id + '-pop" hidden><div class="pk-search">' + LENS + '<input class="pk-q" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="' + id + '-list" placeholder="' + esc(o.search || T("Suchen …")) + '" aria-label="' + esc(o.search || T("Suchen …")) + '"></div>' +
      '<div class="pk-list" role="listbox" id="' + id + '-list"></div><div class="pk-foot"></div></div>';
    sel.after(box);
    const btn = box.querySelector(".pk-btn"), pop = box.querySelector(".pk-pop"), q = box.querySelector(".pk-q"), list = box.querySelector(".pk-list"), foot = box.querySelector(".pk-foot");
    const st = { sel, o, box, btn, pop, q, list, foot, act: -1 };
    sel._pk = st;
    // Knopf zeigt die aktuelle Wahl; ohne Wahl den Platzhalter
    const paintBtn = () => {
      const x = sel.selectedOptions && sel.selectedOptions[0];
      box.querySelector(".pk-val").innerHTML = x ? esc(label(x)) + (x.dataset.hint ? ' <small>' + esc(x.dataset.hint) + '</small>' : "") : '<span class="pk-ph">' + esc(o.placeholder || T("Bitte wählen")) + '</span>';
      btn.disabled = sel.disabled;
    };
    // Fuß (z. B. "Archiv anzeigen") steht immer im DOM, auch zugeklappt
    const paintFoot = () => { foot.innerHTML = o.foot ? o.foot() : ""; foot.hidden = !foot.innerHTML; };
    st.paint = () => { paintBtn(); paintFoot(); if (!pop.hidden) paintList(); };
    function paintList() {
      const term = q.value.trim(), all = [...sel.options].filter(x => !x.disabled);
      const show = new Set(), ctx = new Set();
      all.forEach((x, i) => {
        if (x.dataset.action) { show.add(x); return; }
        if (!term) { if (!x.dataset.more) show.add(x); return; }
        if (!H.matchQ(words(x), term)) return;
        show.add(x); ctx.delete(x);
        // Treffer eingerückt: das Hauptprojekt darüber bleibt als Rahmen stehen (blasser, falls es selbst nicht passt)
        if (x.dataset.sub) for (let j = i - 1; j >= 0; j--) if (!all[j].dataset.sub) { if (!show.has(all[j])) { show.add(all[j]); ctx.add(all[j]); } break; }
      });
      let h = "", n = 0, lastGrp = null;
      const item = x => {
        const on = x.selected, k = n++;
        const act = !!x.dataset.action, text = act && term && o.action ? o.action(x, term) : label(x);
        return '<div class="pk-opt' + (x.dataset.sub ? " sub" : "") + (act ? " act" : "") + (ctx.has(x) ? " ctx" : "") + '" role="option" id="' + id + "-o" + k + '" data-i="' + x.index + '" aria-selected="' + on + '">' +
          '<span class="pk-t"' + (!act || term ? " data-noi18n" : "") + '>' + esc(text) + '</span>' + (x.dataset.hint ? '<small data-noi18n>' + esc(x.dataset.hint) + '</small>' : "") + (on && !act ? CHECK : "") + '</div>';
      };
      const plain = all.filter(x => show.has(x) && !x.dataset.action), acts = all.filter(x => show.has(x) && x.dataset.action);
      plain.forEach(x => {
        const g = x.parentElement && x.parentElement.tagName === "OPTGROUP" ? x.parentElement : null;
        if (g !== lastGrp) { lastGrp = g; if (g) h += '<div class="pk-grp" role="presentation">' + esc(g.label) + '</div>'; }
        h += item(x);
      });
      if (!plain.length) h += '<div class="pk-none">' + esc(term ? T("Keine Treffer") : T("Nichts zur Auswahl")) + '</div>';
      if (acts.length) h += '<div class="pk-sep" role="presentation"></div>' + acts.map(item).join("");
      list.innerHTML = h;
      const opts = [...list.querySelectorAll(".pk-opt")];
      // Aktiv: beim Suchen der erste Treffer, sonst die aktuelle Wahl
      const cur = opts.findIndex(x => x.getAttribute("aria-selected") === "true");
      const hit = opts.findIndex(x => !x.classList.contains("ctx") && !x.classList.contains("act"));
      setAct(term ? (hit >= 0 ? hit : opts.length - 1) : Math.max(0, cur), !term);
    }
    st.paintList = paintList;
    function setAct(i, scroll) {
      const opts = [...list.querySelectorAll(".pk-opt")];
      opts.forEach(x => x.classList.remove("on"));
      st.act = opts.length ? Math.max(0, Math.min(i, opts.length - 1)) : -1;
      const a = opts[st.act];
      if (a) { a.classList.add("on"); q.setAttribute("aria-activedescendant", a.id); if (scroll) a.scrollIntoView({ block: "nearest" }); }
      else q.removeAttribute("aria-activedescendant");
    }
    st.setAct = setAct;
    // Auswahl neu gezeichnet (Favorit, Archiv, neue Liste): Knopf und offene Liste folgen
    try { new MutationObserver(() => st.paint()).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ["selected", "disabled"] }); } catch (_) {}
    sel.addEventListener("change", () => st.paint());
    paintBtn(); paintFoot();
    return st;
  }
  function place(st) {
    const r = st.btn.getBoundingClientRect(), vh = window.innerHeight || document.documentElement.clientHeight;
    const below = vh - r.bottom - 12, above = r.top - 12, up = below < 260 && above > below;
    const pop = st.pop;
    pop.style.left = Math.round(r.left) + "px";
    pop.style.width = Math.round(r.width) + "px";
    pop.style.maxHeight = Math.round(Math.max(160, Math.min(420, up ? above : below))) + "px";
    pop.style.top = up ? "" : Math.round(r.bottom + 6) + "px";
    pop.style.bottom = up ? Math.round(vh - r.top + 6) + "px" : "";
    pop.classList.toggle("up", up);
  }
  function openPk(st) {
    if (open && open !== st) closePk(open);
    open = st;
    st.q.value = "";
    const many = st.sel.options.length >= (st.o.minSearch || 6);
    st.pop.querySelector(".pk-search").hidden = !many;
    st.pop.hidden = false;
    st.btn.setAttribute("aria-expanded", "true");
    st.box.classList.add("open");
    st.paintList(); place(st);
    // Suchfeld gleich bereit; ohne Suchfeld bleibt der Fokus auf der Liste (Pfeiltasten über den Knopf)
    if (many) { try { st.q.focus({ preventScroll: true }); } catch (_) {} }
    const a = st.list.querySelector(".pk-opt.on"); if (a) a.scrollIntoView({ block: "nearest" });
  }
  function closePk(st, refocus) {
    if (!st || st.pop.hidden) return;
    st.pop.hidden = true;
    st.btn.setAttribute("aria-expanded", "false");
    st.box.classList.remove("open");
    if (open === st) open = null;
    if (refocus) try { st.btn.focus({ preventScroll: true }); } catch (_) {}
  }
  function choose(st, i, keepOpen) {
    const x = st.sel.options[i]; if (!x) return;
    const term = st.q.value.trim();
    st.sel.dataset.q = x.dataset.action ? term : "";
    closePk(st, true);
    if (st.sel.value !== x.value || x.dataset.action) {
      st.sel.value = x.value;
      st.sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    st.paint();
  }
  const stOf = el => { const b = el && el.closest && el.closest(".pk"); const s = b && b.previousElementSibling; return s && s._pk; };
  document.addEventListener("click", e => {
    const t = e.target;
    const st = stOf(t);
    if (st && t.closest(".pk-btn")) { e.preventDefault(); e.stopPropagation(); if (st.pop.hidden) openPk(st); else closePk(st, true); return; }
    if (st && t.closest(".pk-opt")) { e.preventDefault(); e.stopPropagation(); choose(st, +t.closest(".pk-opt").dataset.i); return; }
    if (st && t.closest(".pk-pop")) return;
    if (open) closePk(open);
  }, true);
  document.addEventListener("input", e => { const st = e.target && e.target.classList && e.target.classList.contains("pk-q") && stOf(e.target); if (st) st.paintList(); });
  // Vor dem Dialog (der schließt bei Escape in der Capture-Phase am document): erst die Liste zu, nicht das ganze Fenster
  window.addEventListener("keydown", e => {
    const t = e.target, st = open || (t && t.classList && t.classList.contains("pk-btn") ? stOf(t) : null);
    if (!st) return;
    const isOpen = !st.pop.hidden;
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || ((e.key === "Enter" || e.key === " ") && t === st.btn)) { e.preventDefault(); e.stopPropagation(); openPk(st); }
      return;
    }
    if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closePk(st, true); return; }
    if (e.key === "Tab") { closePk(st); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); st.setAct(st.act + (e.key === "ArrowDown" ? 1 : -1), true); return; }
    if (e.key === "Home" && t !== st.q || e.key === "End" && t !== st.q) { e.preventDefault(); st.setAct(e.key === "Home" ? 0 : 1e9, true); return; }
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault(); e.stopPropagation();
      const a = st.list.querySelectorAll(".pk-opt")[st.act]; if (a) choose(st, +a.dataset.i);
    }
  }, true);
  // Liste offen und das Fenster scrollt oder ändert die Größe: mitwandern (Blätter scrollen in sich)
  document.addEventListener("scroll", e => { if (open && !(e.target && e.target.closest && e.target.closest(".pk-pop"))) { if (!open.box.isConnected) { open = null; return; } place(open); } }, true);
  window.addEventListener("resize", () => { if (open && open.box.isConnected) place(open); });
  H.share({ matchQ, picker, pickerClose: () => { if (open) closePk(open); } });
})();
