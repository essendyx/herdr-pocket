// herdr App, Teil prompts.js. Prompt-Verlauf unter Aktivität: jeder Prompt, den die App im Auftrag des Nutzers abgeschickt
// hat (server/promptlog.ts). Liste mit Filtern und Tagen, ein Tippen zeigt den ganzen Prompt, wie er beim Modell ankam,
// mit den eingesetzten Variablen in Farbe. Die Liste ist ein bleibender Knoten: Neuzeichnen der Seite hängt ihn nur wieder
// ein, neue Einträge kommen oben dazu, ältere seitenweise beim Scrollen.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, esc, state, T, PL } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const toast = (...a) => H.toast(...a);
  const byId = (...a) => H.byId(...a);
  H.share({ loadPrompts, mountPrompts, promptsChanged });

  // Herkunft (PROMPT_SRC in promptlog.ts): Name und Farbe der Marke
  const SRC = {
    chat: ["Chat", "a"], start: ["Neuer Agent", "a"], answer: ["Antwort auf Rückfrage", "a"], direct: ["Direkt beim Agent", "n"], old: ["Aus dem Verlauf", "n"], script: ["Skript", "n"],
    optimize: ["Optimieren", "b"], merge: ["Zusammenfassen der Warteschlange", "b"], report: ["Fehlerbericht", "b"],
    talk: ["Gespräch", "c"], job: ["Auftrag", "d"], mcp: ["Fernsteuerung", "e"], lead: ["Leitung", "e"], autonom: ["Autonom", "e"], waechter: ["Wächter", "e"], webhook: ["Webhook", "e"],
    status: ["Statusprüfung", "f"], name: ["KI-Name", "f"], brief: ["Zusammenfassung", "f"], review: ["Zweitmeinung", "f"], points: ["Offene Punkte prüfen", "f"], push: ["Mitteilung", "f"], test: ["Test", "f"],
  };
  const GROUPS = [["me", "Von mir"], ["all", "Alle"], ["chat", "Chat"], ["optimize", "Optimieren"], ["talk", "Gespräch"], ["job", "Aufträge"], ["mcp", "Fernsteuerung"], ["ai", "KI-Helfer"], ["auto", "Automatisch"]];
  const KIND = { claude: "Claude", codex: "Codex", opencode: "OpenCode", agy: "Antigravity", openai: "API" };
  // Gehen in ein Fenster oder einen Lauf mit der Einrichtung des Nutzers, der Agent ergänzt dort eigene Regeln
  const AGENT = new Set(["chat", "start", "answer", "direct", "old", "job", "mcp", "lead", "autonom", "waechter", "webhook"]);
  const srcOf = e => SRC[e.src] || [e.src, "n"];

  let group = "me", items = [], next = null, since = 0, importing = false, loaded = false, busy = false, err = "", gen = 0;
  let box = null, more = null, seen = null, timer = null;
  const shown = () => state.tab === "activity" && state.actView === "prompts";

  const dayKey = t => new Date(t).toDateString();
  function dayName(t) {
    const d = new Date(t), now = new Date(), y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return T("Heute");
    if (d.toDateString() === y.toDateString()) return T("Gestern");
    return I18N.date(d, { weekday: "long", day: "2-digit", month: "2-digit", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  }
  const hm = t => new Date(t).toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });

  function badge(e) {
    if (e.state === "run") return '<span class="pill working">' + esc(T("läuft")) + '</span>';
    if (e.state === "err") return '<span class="pill plerr">' + esc(T("Fehler")) + '</span>';
    return "";
  }
  function rowHTML(e) {
    const [name, c] = srcOf(e);
    const sub = [KIND[e.kind] || e.kind, e.vars ? PL(e.vars, "{n} Variable", "{n} Variablen") : "", PL(e.len, "{n} Zeichen", "{n} Zeichen")].filter(Boolean).join(" · ");
    return '<button type="button" class="plrow" data-pl="' + Number(e.id) + '"><span class="when" data-noi18n>' + esc(hm(e.at)) + '</span><span class="plmain"><span class="plhead"><span class="plsrc pls-' + c + '">' + esc(T(name)) + '</span>' +
      (e.project ? '<b data-noi18n>' + esc(e.project) + '</b>' : "") + badge(e) + '</span><span class="pltext" data-noi18n>' + esc(e.preview || "") + '</span><span class="plsub" data-noi18n>' + esc(sub) + '</span></span></button>';
  }
  // Einträge samt Tagen; prev: der Eintrag davor (neuer), damit ein Tag nicht zweimal eine Überschrift bekommt
  function chunk(list, prev) {
    let h = "";
    for (const e of list) {
      if (since && e.at < since && (!prev || prev.at >= since)) h += '<div class="plnote" data-plsince>' + esc(T("Ab hier aus den Verläufen der Agents übernommen. Welche Variablen darin stecken und wie sie abgeschickt wurden, ist nicht mehr bekannt. Optimierungen und andere Hilfsaufrufe von früher fehlen, sie wurden nie gespeichert.")) + '</div>';
      if (!prev || dayKey(prev.at) !== dayKey(e.at)) h += '<div class="plday" data-noi18n data-plday="' + esc(dayKey(e.at)) + '">' + esc(dayName(e.at)) + '</div>';
      h += rowHTML(e); prev = e;
    }
    return h;
  }
  function build() {
    if (box) return;
    box = document.createElement("div"); box.className = "plog";
    box.innerHTML = '<div class="chips plfilter" role="group" aria-label="' + esc(T("Filter")) + '">' + GROUPS.map(([k, n]) => '<button type="button" data-plgroup="' + k + '" aria-pressed="' + (k === group) + '">' + esc(T(n)) + '</button>').join("") + '</div><div class="pllist"></div><div class="plmore"></div>';
    more = box.querySelector(".plmore");
    if (typeof IntersectionObserver === "function") { seen = new IntersectionObserver(x => { if (x.some(y => y.isIntersecting)) older(); }, { rootMargin: "800px" }); seen.observe(more); }
  }
  function foot() {
    if (!more) return;
    more.innerHTML = err ? '<div class="empty">' + esc(err) + '</div><button type="button" class="btn" data-plretry>' + esc(T("Nochmal")) + '</button>'
      : !loaded ? '<div class="loading">' + esc(T("Lade Prompts …")) + '</div>'
      : next ? '<button type="button" class="btn ghost" data-plolder' + (busy ? " disabled" : "") + '>' + esc(T(busy ? "Lädt …" : "Ältere Prompts laden")) + '</button>'
      : importing ? '<div class="hint">' + esc(T("Frühere Prompts werden gerade übernommen …")) + '</div>'
      : !items.length ? '<div class="empty">' + esc(T("Hier gibt es noch keine Prompts.")) + '</div>' : '<div class="hint">' + esc(T("Das ist der Anfang des Verlaufs.")) + '</div>';
  }
  function redraw() { box.querySelector(".pllist").innerHTML = chunk(items, null); foot(); }
  const fetchPage = before => API.get("/api/prompts?group=" + group + (before ? "&before=" + encodeURIComponent(before) : ""));

  // Erste Seite: beim Öffnen, nach dem Filtern und solange alte Prompts dazukommen
  async function loadPrompts() {
    build();
    const g = ++gen;
    busy = true; err = "";
    try {
      const r = await fetchPage();
      if (g !== gen) return;
      items = r.items; next = r.next; since = r.since; importing = r.importing; loaded = true;
    } catch (e) { if (g !== gen) return; err = e.message || T("Der Prompt-Verlauf ging nicht auf"); }
    busy = false; redraw();
  }
  async function older() {
    if (!next || busy || err || !loaded || !box.isConnected) return;
    const g = gen; busy = true; foot();
    try {
      const r = await fetchPage(next);
      if (g !== gen) return;
      const prev = items[items.length - 1];
      items = items.concat(r.items); next = r.next;
      box.querySelector(".pllist").insertAdjacentHTML("beforeend", chunk(r.items, prev));
    } catch (e) { if (g !== gen) return; err = e.message || T("Der Prompt-Verlauf ging nicht auf"); }
    busy = false; foot();
    // Reicht die Seite nicht bis unter den Rand, meldet sich der Beobachter nicht noch einmal von selbst
    if (seen && next) { seen.unobserve(more); seen.observe(more); }
  }
  // Neues vom Server: oben einfügen und laufende Einträge nachführen, ohne dass die Liste unter dem Finger wegrutscht
  async function merge() {
    if (!loaded || err || busy) { if (!busy) loadPrompts(); else promptsChanged(); return; }
    const g = gen; let r;
    try { r = await fetchPage(); } catch (_) { return; }
    if (g !== gen) return;
    const scroll = box.parentElement, top = scroll ? scroll.scrollTop : 0;
    const have = new Set(items.map(e => e.id)), fresh = r.items.filter(e => !have.has(e.id));
    const first = items[0], was = importing; importing = r.importing;
    // Übernommenes liegt mitten in der Liste, und nach langer Pause fehlt mehr als eine Seite: neu aufbauen
    if (was || (fresh.length && first && (fresh.some(e => e.at < first.at) || fresh.length === r.items.length))) {
      if (top < 80) { items = r.items; next = r.next; since = r.since; redraw(); } else foot();
      return;
    }
    const list = box.querySelector(".pllist"), h = list.offsetHeight;
    for (const e of r.items) {
      const i = items.findIndex(x => x.id === e.id);
      if (i < 0 || (items[i].state === e.state && items[i].project === e.project)) continue;
      items[i] = e;
      const el = list.querySelector('[data-pl="' + e.id + '"]'); if (el) el.outerHTML = rowHTML(e);
    }
    if (fresh.length) {
      if (first && dayKey(first.at) === dayKey(fresh[fresh.length - 1].at)) { const d = list.querySelector(".plday"); if (d) d.remove(); }
      items = fresh.concat(items);
      list.insertAdjacentHTML("afterbegin", chunk(fresh, null));
      if (top > 40 && scroll) scroll.scrollTop = top + list.offsetHeight - h;
    }
    foot();
  }
  function promptsChanged() {
    if (!shown()) { loaded = false; return; }
    clearTimeout(timer); timer = setTimeout(() => { if (shown()) merge(); else loaded = false; }, 300);
  }
  // Die Liste in die frisch gezeichnete Seite hängen, an der Stelle, an der sie stand
  function mountPrompts(scroll) {
    build();
    const y = box.parentElement ? box.parentElement.scrollTop : 0;
    scroll.appendChild(box); foot();
    if (y) scroll.scrollTop = y;
  }

  // Ein Prompt im Ganzen
  const PART = { system: "Systemprompt", user: "Nachricht", every: "Zusatz bei jeder Nachricht", assistant: "Frühere Antwort" };
  const CUT = 1500, CUT_PLAIN = 12000;
  let cur = null, wait = 0;
  // Name der Variablen in der Sprache der Oberfläche, eine Nummer am Ende bleibt ("nachricht 2")
  const varName = n => { const m = /^(.*?)( \d+)?$/.exec(n); return T(m[1]) + (m[2] || ""); };
  // Text in feste Stücke und eingesetzte Werte teilen, nur nach den mitgeschickten Stellen
  function pieces(p) {
    const out = []; let pos = 0;
    for (const s of [...(p.vars || [])].sort((x, y) => x.a - y.a || y.b - x.b)) {
      if (s.a < pos || s.b > p.text.length) continue;
      if (s.a > pos) out.push({ t: p.text.slice(pos, s.a) });
      out.push({ t: p.text.slice(s.a, s.b), n: s.n }); pos = s.b;
    }
    if (pos < p.text.length) out.push({ t: p.text.slice(pos) });
    return out;
  }
  function pieceHTML(x) {
    const cut = !x.open && x.t.length > (x.n ? CUT : CUT_PLAIN) * 1.2;
    const text = cut ? x.t.slice(0, x.n ? CUT : CUT_PLAIN) : x.t;
    const btn = cut ? '<button type="button" class="plcut" data-plcut="' + x.i + '">' + esc(PL(x.t.length - text.length, "Noch {n} Zeichen anzeigen", "Noch {n} Zeichen anzeigen")) + '</button>' : "";
    if (!x.n) return '<span data-pi="' + x.i + '">' + esc(text) + btn + '</span>';
    const block = x.t.includes("\n") || x.t.length > 240;
    return '<mark class="pv pv' + cur.color[x.n] + (block ? " pvb" : "") + '" data-pi="' + x.i + '" data-pv="' + esc(x.n) + '" data-l="' + esc(varName(x.n)) + '" title="' + esc(T("Variable: {name}", { name: varName(x.n) })) + '">' + esc(text) + btn + '</mark>';
  }
  function detailHTML() {
    const e = cur.e, [name] = srcOf(e), a = e.pane && byId(e.pane), old = e.src === "old" || e.src === "direct" || e.src === "script";
    const when = I18N.dt(new Date(e.at), { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const facts = [["Abgeschickt", when], ["Projekt", e.project], ["Chat", e.title], ["Agent", KIND[e.kind] || e.kind], ["Modell", e.model && H.exactModel ? H.exactModel(e.model) : e.model], ["Länge", PL(e.len, "{n} Zeichen", "{n} Zeichen")]].filter(f => f[1]);
    const notes = [];
    if (e.src === "old") notes.push("Aus dem Verlauf des Agents übernommen. Ob Variablen darin stecken und auf welchem Weg der Prompt abgeschickt wurde, ist nicht mehr bekannt.");
    if (e.src === "direct") notes.push("Nicht über die App abgeschickt, zum Beispiel direkt im Terminal eingegeben. Variablen kennt die App hier nicht.");
    if (e.src === "script") notes.push("Einmaliger Aufruf außerhalb der App. Variablen kennt die App hier nicht.");
    if (e.partial) notes.push("Unvollständig: Der Verlauf des Agents enthält an einer Stelle nur einen Platzhalter, zum Beispiel für ein Bild oder einen eingefügten Text.");
    if (e.state === "lost") notes.push("Die App wurde währenddessen beendet. Ob eine Antwort kam, ist nicht bekannt.");
    if (!old && !e.vars) notes.push("In diesem Prompt wurde keine Variable eingesetzt.");
    const names = Object.keys(cur.color), many = cur.list.filter(x => !x.open && x.t.length > (x.n ? CUT : CUT_PLAIN) * 1.2).length;
    return '<div class="sheet-wrap" data-close><div class="sheet gutter plsheet" role="dialog" aria-label="' + esc(T("Prompt")) + '"><div class="grab"></div>' +
      '<div class="pltitle"><h2>' + esc(T(name)) + '</h2>' + badge(e) + (e.auto ? '<span class="pill">' + esc(T("automatisch")) + '</span>' : "") + '</div>' +
      '<dl class="plfacts">' + facts.map(([k, v]) => '<div><dt>' + esc(T(k)) + '</dt><dd data-noi18n>' + esc(v) + '</dd></div>').join("") + '</dl>' +
      (e.err ? '<div class="plfail"><b>' + esc(T("Fehler")) + '</b> <span data-noi18n>' + esc(e.err) + '</span></div>' : "") +
      notes.map(n => '<div class="hint">' + esc(T(n)) + '</div>').join("") +
      (names.length ? '<div class="pllegend"><div class="gsec">' + esc(T("Eingesetzte Variablen")) + '</div><div class="plvars">' + names.map(n => '<button type="button" class="pvchip pv' + cur.color[n] + '" data-plvar="' + esc(n) + '" title="' + esc(T("Zur nächsten Stelle springen")) + '"><i></i>' + esc(varName(n)) + (cur.count[n] > 1 ? '<small>' + cur.count[n] + '×</small>' : "") + '</button>').join("") + '</div></div>' : "") +
      (many ? '<button type="button" class="plcut plall" data-plall>' + esc(T("Alles aufklappen")) + '</button>' : "") +
      cur.parts.map(p => '<section class="plpart"><div class="gsec">' + esc(T(PART[p.k] || p.k)) + '</div><div class="pltxt" data-noi18n>' + p.list.map(pieceHTML).join("") + '</div></section>').join("") +
      (AGENT.has(e.src) ? '<div class="hint">' + esc(T("Der Agent ergänzt von sich aus noch seinen eigenen Systemprompt und Regeldateien wie CLAUDE.md oder AGENTS.md. Die sieht die App nicht.")) + '</div>' : "") +
      '<div class="btnrow plfoot"><button type="button" class="btn primary" data-plcopy>' + esc(T("Kopieren")) + '</button>' + (a ? '<button type="button" class="btn" data-plchat="' + esc(e.pane) + '">' + esc(T("Zum Chat")) + '</button>' : "") + '<button type="button" class="btn" data-close-btn>' + esc(T("Schließen")) + '</button></div></div></div>';
  }
  async function openPrompt(id) {
    const w = ++wait;
    let e; try { e = await API.get("/api/prompts/" + id); } catch (x) { toast(x.message || T("Der Prompt ging nicht auf")); return; }
    if (w !== wait || !shown()) return;
    cur = { e, parts: [], list: [], color: Object.create(null), count: Object.create(null), at: Object.create(null) };
    for (const p of e.parts) {
      const list = pieces(p);
      for (const x of list) {
        x.i = cur.list.push(x) - 1;
        if (x.n) { if (!(x.n in cur.color)) cur.color[x.n] = Object.keys(cur.color).length % 6; cur.count[x.n] = (cur.count[x.n] || 0) + 1; }
      }
      cur.parts.push({ k: p.k, list });
    }
    $("#sheetHost").innerHTML = detailHTML();
  }
  function expand(x) { x.open = true; const el = $('#sheetHost [data-pi="' + x.i + '"]'); if (el) el.outerHTML = pieceHTML(x); }

  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-pl], [data-plgroup], [data-plolder], [data-plretry], [data-plcut], [data-plall], [data-plcopy], [data-plvar], [data-plchat]");
    if (!t) return;
    const d = t.dataset;
    if (d.pl) { openPrompt(d.pl); return; }
    if (d.plgroup) {
      if (d.plgroup === group) return;
      group = d.plgroup; items = []; next = null; loaded = false;
      box.querySelectorAll("[data-plgroup]").forEach(b => b.setAttribute("aria-pressed", String(b === t)));
      if (box.parentElement) box.parentElement.scrollTop = 0;
      redraw(); loadPrompts(); return;
    }
    if (t.hasAttribute("data-plolder")) { older(); return; }
    if (t.hasAttribute("data-plretry")) { err = ""; if (loaded && next) older(); else loadPrompts(); return; }
    if (!cur) return;
    if (d.plcut) { expand(cur.list[Number(d.plcut)]); return; }
    if (t.hasAttribute("data-plall")) { cur.list.forEach(x => { if (!x.open) expand(x); }); t.remove(); return; }
    if (t.hasAttribute("data-plcopy")) { H.copyText(cur.e.parts.map(p => p.text).join("\n\n"), T("Prompt kopiert")); return; }
    if (d.plchat) { H.closeSheet(); H.openAgent(d.plchat); return; }
    if (d.plvar) {
      const all = [...document.querySelectorAll("#sheetHost [data-pv]")].filter(m => m.dataset.pv === d.plvar), n = (cur.at[d.plvar] || 0) % all.length, el = all[n];
      cur.at[d.plvar] = n + 1;
      if (!el) return;
      el.scrollIntoView({ block: "start", behavior: "smooth" });
      el.classList.remove("pvflash"); void el.offsetWidth; el.classList.add("pvflash");
    }
  });
})();
