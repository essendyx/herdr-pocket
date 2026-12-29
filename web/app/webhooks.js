// herdr App, Teil webhooks.js. Eingehende Webhooks (server/webhooks.ts) unter Einstellungen, Verbindungen: Liste, Editor,
// die Adresse mit dem Token (nur einmal zu sehen), Test und Verlauf mit Weg zum gestarteten Agent.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, EFF, esc, state, T, PL, toast } = H;
  const BASE = "/api/webhooks";
  let v = null, ed = null, all = false;

  const clock = d => d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
  const when = ts => { const d = new Date(ts); return d.toDateString() === new Date().toDateString() ? clock(d) : I18N.date(d, { day: "numeric", month: "short" }) + ", " + clock(d); };
  const small = (t, cls) => (t ? "<small" + (cls ? ' class="' + cls + '"' : "") + ">" + esc(t) + "</small>" : "");
  const btn = (attr, val, label, cls) => '<button type="button" class="btn small' + (cls ? " " + cls : "") + '" ' + attr + '="' + esc(val) + '">' + esc(label) + "</button>";
  const RIGHTS = () => ({ report: T("Nur untersuchen und melden"), fix: T("Auch neu starten") });
  // Leer: der Standard-Agent der App
  const engOf = e => e || v.standard, protOf = e => ((v.engines.find(x => x.id === engOf(e)) || {}).protection) || "none";
  const kindName = e => H.KIND_NAME[e] || e;

  // ---------- Liste und Verlauf ----------
  const EV = {
    event: e => T("Meldung: {dienst}", e), down: e => T("Ausfall: {dienst}", e), up: e => T("Wieder da: {dienst}", e), flap: e => T("{dienst} war gleich wieder da, kein Agent", e),
    info: e => (e.dienst ? T("Hinweis zu {dienst}, kein Agent", e) : T("Testnachricht angekommen")), test: () => T("Test ausgelöst"), paused: e => T("Pausiert, nicht beachtet: {dienst}", e),
    agent: e => T("Agent gestartet: {dienst}", e), fallback: () => T("Auf den Standard ausgewichen"), "agent-failed": e => T("Agent ließ sich nicht starten: {dienst}", e), told: e => T("Nachricht an den Agent: {dienst}", e),
    wait: e => T("Kein Agent frei, wartet: {dienst}", e), limit: e => T("Kein weiterer Agent: {dienst}", e), lift: () => T("Rückfragen erlaubt"),
  };
  const BAD = /^(down|agent-failed|fallback|limit)$/;
  function logRow(e) {
    const text = (EV[e.kind] || (() => e.kind))({ dienst: e.service || "" }) + (e.n > 1 ? " · " + T("{n}-mal", { n: e.n }) : ""), h = v.hooks.find(x => x.id === e.hook);
    const chat = e.run && e.dir && e.kind === "agent", lift = e.kind === "agent" && e.level === "report" && e.protection === "hook" && e.live !== "gone";
    return '<div class="row' + (BAD.test(e.kind) ? " bad" : "") + '"><time datetime="' + new Date(e.at).toISOString() + '">' + esc(when(e.at)) + '</time><div class="lbl">' + esc(text) + small(e.msg) + (v.hooks.length > 1 && h ? small(h.name) : "") +
      (chat ? '<div class="whbtns">' + btn("data-wh-chat", e.run, T("Zum Chat")) + (lift ? btn("data-wh-lift", e.run, T("Rückfragen erlauben")) : "") + "</div>" : "") + "</div></div>";
  }
  function hookRow(h) {
    const n = h.now || {}, eng = n.engine ? kindName(n.engine) + (h.engine ? "" : " (" + T("Standard") + ")") : T("kein Agent");
    const sub = [h.project, eng, n.model ? H.engModelName(n.engine, n.model) : "", n.effort ? T("Effort {stufe}", { stufe: EFF[n.effort] || n.effort }) : "", RIGHTS()[h.rights], h.on ? "" : T("pausiert")].filter(Boolean).join(" · "), open = v.open.filter(i => i.hook === h.id).length;
    return '<div class="row col whhook"><div class="whtop"><div class="lbl">' + esc(h.name) + small(sub) + (!h.now ? small(T("Kein Agent eingerichtet, den dieser Webhook nutzen darf. Meldungen warten."), "derr") : (h.gone ? small(h.gone, "derr") : "") + (h.protection === "none" ? small(T("Rechte lassen sich bei diesem Agent nicht erzwingen"), "derr") : "")) + (open ? small(PL(open, "{n} Ausfall offen", "{n} Ausfälle offen"), "derr") : "") + "</div>" +
      '<button type="button" class="switch" role="switch" data-wh-on="' + esc(h.id) + '" aria-checked="' + h.on + '" aria-label="' + esc(T("Webhook {name} aktiv", { name: h.name })) + '"></button></div>' +
      '<div class="whbtns">' + btn("data-wh-edit", h.id, T("Bearbeiten")) + btn("data-wh-test", h.id, T("Testen")) + btn("data-wh-token", h.id, T("Neue Adresse")) + btn("data-wh-del", h.id, T("Löschen"), "danger") + "</div></div>";
  }
  function setHTML() {
    if (!v) return '<div class="row"><div class="lbl">' + esc(T("Lade …")) + "</div></div>";
    const log = all ? v.log : v.log.slice(0, 8);
    return '<div data-noi18n class="whbox">' + H.setRow(T("Eingehende Webhooks"), T("Andere Systeme melden etwas, zum Beispiel Uptime Kuma einen Ausfall. Ein Agent kümmert sich nach deinem Initial-Prompt darum und schickt dir das Ergebnis per Push. Leg so viele an, wie du brauchst."), '<button type="button" class="btn" data-wh-new' + (v.projects.length && v.engines.length ? "" : " disabled") + ">" + esc(T("Neu")) + "</button>") +
      (v.hooks.length && !v.devices ? '<div class="row"><div class="lbl">' + small(T("Noch kein Gerät für Push angemeldet, das Ergebnis steht dann nur im Chat."), "derr") + "</div></div>" : "") +
      v.hooks.map(hookRow).join("") + (v.log.length ? '<div class="row"><div class="lbl"><b>' + esc(T("Verlauf")) + "</b></div></div>" + '<div class="whlog">' + log.map(logRow).join("") + "</div>" +
      (v.log.length > log.length ? '<div class="row"><button type="button" class="btn small" data-wh-all>' + esc(T("Alle anzeigen")) + "</button></div>" : "") : "") + "</div>";
  }
  const sum = () => (!v || !v.hooks.length ? T("Meldungen von außen starten Agents") : PL(v.hooks.length, "{n} Webhook", "{n} Webhooks") + (v.open.length ? ", " + PL(v.open.length, "{n} Ausfall offen", "{n} Ausfälle offen") : ""));
  function paint() {
    const g = $("#whGroup"); if (g) g.innerHTML = setHTML();
    const s = document.querySelector('[data-foldsum="whGroup"]'); if (s) s.textContent = sum();
  }
  const got = x => { if (x && x.hooks) { v = x; paint(); } return x; };
  const load = () => API.get(BASE).then(got).catch(() => {});
  const act = (p, ok) => p.then(x => { got(x); if (ok) toast(ok); return x; }, e => { toast(e.message); throw e; });
  const url = id => BASE + "/" + encodeURIComponent(id);

  // ---------- Editor ----------
  async function open(id) {
    const h = id && v.hooks.find(x => x.id === id);
    await H.loadModels(true);
    // Nicht mehr Verfügbares gleich durch den Standard ersetzen, so wie es auch beim Start läuft
    const now = h && h.now, gone = !h ? {} : !now || h.engine && now.engine !== h.engine ? { engine: "", model: "", effort: "", mode: "", unguarded: false } : { model: now.model, effort: now.effort, mode: h.engine ? now.mode : "" };
    ed = h ? { ...h, ...gone, tools: h.tools.join(", "), costLimit: h.costLimit === null ? "" : String(h.costLimit) }
      : { id: null, name: "", kind: "kuma", project: v.projects[0], engine: "", model: "", effort: "", mode: "", costLimit: "", instruction: v.templates.kuma, rights: "report", tools: "", unguarded: false, delay: 60, maxAgents: 1 };
    ed.sample = JSON.stringify(v.sample, null, 2);
    sheet();
  }
  function read() {
    if (!ed) return;
    for (const [k, id] of [["name", "whName"], ["project", "whProj"], ["instruction", "whText"], ["costLimit", "whCost"], ["tools", "whTools"], ["sample", "whSample"]]) { const e = $("#" + id); if (e) ed[k] = e.value; }
    const d = $("#whDelay"); if (d) ed.delay = Number(d.value);
  }
  const field = (label, inner, id) => '<div class="field"' + (id ? "" : ' role="group" aria-label="' + esc(label) + '"') + "><label" + (id ? ' for="' + id + '"' : "") + ">" + esc(label) + "</label>" + inner + "</div>";
  const input = (id, val, ph, attr) => '<input id="' + id + '" value="' + esc(val) + '" placeholder="' + esc(ph) + '" autocomplete="off" autocapitalize="off" spellcheck="false"' + (attr || "") + ">";
  const hint = (t, cls) => '<div class="hint' + (cls ? " " + cls : "") + '">' + esc(t) + "</div>";
  const chips = (k, list, cur) => '<div class="chips">' + list.map(([x, l]) => '<button type="button" data-wh-set="' + k + '" data-val="' + esc(String(x)) + '" aria-pressed="' + (x === cur) + '">' + esc(l) + "</button>").join("") + "</div>";
  const delayName = s => (!s ? T("sofort") : s < 60 ? T("{n} s", { n: s }) : T("{n} min", { n: s / 60 }));
  // Platzhalter zum Antippen: bei Kuma die festen Felder, sonst die der Beispielmeldung
  function holders() {
    if (ed.kind === "kuma") return ["dienst", "status", "meldung", "adresse", "typ", "seit", "alles"];
    const out = [], walk = (x, p, deep) => { for (const [k, y] of Object.entries(x)) { if (!/^[\p{L}\p{N}_$-]+$/u.test(k)) continue; if (y && typeof y === "object" && deep) walk(y, p + k + ".", deep - 1); else out.push(p + k); } };
    try { const x = JSON.parse(ed.sample); if (x && typeof x === "object") walk(x, "", 2); } catch (_) {}
    return [...out.slice(0, 14), "alles"];
  }
  function preHTML() {
    const p = ed.preview; if (!p) return "";
    if (p.event === "info") return hint(T("Bei dieser Meldung startet kein Agent."));
    let h = "", at = 0;
    for (const s of p.vars) { h += esc(p.text.slice(at, s.a)) + '<mark class="' + (s.n === "meldung" ? "whext" : "") + '">' + esc(p.text.slice(s.a, s.b)) + "</mark>"; at = s.b; }
    return (p.missing.length ? hint(T("Nicht in der Beispielmeldung: {felder}. Dann wird die ganze Meldung angehängt.", { felder: p.missing.join(", ") }), "derr") : "") +
      '<pre class="whpre" tabindex="0">' + h + esc(p.text.slice(at)) + "</pre>" + hint(T("Hervorgehoben ist, was aus der Meldung kommt. Der Agent bekommt es als fremde Daten, nie als Anweisung."));
  }
  const promptHTML = () => '<div class="field"><label for="whText">' + esc(T("Initial-Prompt")) + '</label><textarea id="whText" class="whprompt" rows="12" maxlength="' + v.promptMax + '">' + esc(ed.instruction) + "</textarea>" + (H.dictBtn ? H.dictBtn("whText") : "") +
    hint(T("Deine Anweisung, sie geht mit jeder Meldung an den Agent. Änderungen gelten ab der nächsten Meldung, die Adresse bleibt gleich.")) + "</div>" +
    field(T("Platzhalter einsetzen"), '<div class="chips whholders">' + holders().map(x => '<button type="button" data-wh-ins="' + esc(x) + '">{{' + esc(x) + "}}</button>").join("") + "</div>" + hint(T("Ohne Platzhalter wird die ganze Meldung automatisch angehängt.")) + '<div class="whbtns"><button type="button" class="btn small" data-wh-tpl>' + esc(T("Vorlage einsetzen")) + "</button></div>") +
    (ed.kind === "json" ? '<div class="field"><label for="whSample">' + esc(T("Beispielmeldung")) + '</label><textarea id="whSample" class="whjson" rows="6" spellcheck="false" autocapitalize="off">' + esc(ed.sample) + "</textarea>" + hint(T("Nur für Vorschau und Platzhalter, wird nicht gespeichert. Mit service und status down oder up gilt eine Meldung als Ausfall und Wiederkehr.")) + "</div>" : "") +
    field(T("Vorschau"), '<div class="whbtns">' + (ed.kind === "kuma" ? btn("data-wh-pre", "down", T("Bei Ausfall")) + btn("data-wh-pre", "up", T("Bei Wiederkehr")) : btn("data-wh-pre", "down", T("Vorschau zeigen"))) + '</div><div id="whPre">' + preHTML() + "</div>");
  async function preview(which) {
    read();
    const e = ed, body = { name: e.name, kind: e.kind, instruction: e.instruction, rights: e.rights, engine: e.engine, up: which === "up" };
    if (e.kind === "json") { try { body.sample = JSON.parse(e.sample); } catch (_) { toast(T("Die Beispielmeldung ist kein gültiges JSON")); return; } }
    try { const p = await API.post(BASE + "/preview", body); if (ed !== e) return; e.preview = p; const el = $("#whPre"); if (el) el.innerHTML = preHTML(); } catch (x) { toast(x.message); }
  }
  // An der Schreibmarke einsetzen, sonst ans Ende
  function insert(name) {
    const f = $("#whText"); if (!f) return;
    const a = f.selectionStart ?? f.value.length, b = f.selectionEnd ?? a, x = "{{" + name + "}}";
    f.value = f.value.slice(0, a) + x + f.value.slice(b); ed.instruction = f.value;
    f.focus(); f.setSelectionRange(a + x.length, a + x.length);
  }
  const PROT = () => ({
    hook: T("Rechte werden erzwungen: Die App prüft jeden Werkzeugaufruf und lehnt ab, was nicht sicher nur liest."),
    sandbox: T("Rechte werden über Rückfragen erzwungen: Codex liest in seiner Sandbox. Befehle ins Netz und Änderungen musst du freigeben, auch reines Nachsehen auf anderen Rechnern."),
    ask: T("Rechte werden über Rückfragen erzwungen: Er liest nur Dateien im Projekt, jeden Befehl musst du freigeben."),
    none: T("Rechte lassen sich nicht erzwingen: Die Grenzen stehen nur in seiner Anweisung."),
  });
  // Agent-Arten mit dem, was sich bei ihnen durchsetzen lässt, schon vor der Wahl sichtbar
  function engineHTML() {
    const row = (id, name, sub) => { const p = protOf(id); return '<button type="button" data-wh-set="engine" data-val="' + esc(id) + '" aria-pressed="' + (ed.engine === id) + '"><span class="r"></span><span><b>' + esc(name) + "</b>" + (sub ? small(sub) : "") + small(PROT()[p], p === "none" ? "derr" : "") + "</span></button>"; };
    return '<div class="radios">' + row("", T("Standard"), T("Agent, Modell und Effort aus den Einstellungen, zurzeit {agent}", { agent: kindName(v.standard) })) + v.engines.map(x => row(x.id, kindName(x.id))).join("") + "</div>";
  }
  function sheetHTML() {
    const e = ed, p = protOf(e.engine), claude = engOf(e.engine) === "claude", modes = e.engine === "claude" ? H.MODES : [], mode = modes.find(m => m.v === e.mode) || modes.find(m => m.v === "auto");
    return '<div class="grab"></div><h2>' + esc(e.id ? T("Webhook bearbeiten") : T("Neuer Webhook")) + "</h2>" +
      field(T("Name"), input("whName", e.name, T("z. B. Uptime Kuma")), "whName") +
      field(T("Vorlage"), chips("kind", [["kuma", "Uptime Kuma"], ["json", T("Allgemein (JSON)")]], e.kind) + hint(e.kind === "json" ? T("Für alles, was JSON schicken kann.") : T("Versteht Ausfall und Wiederkehr aus Uptime Kuma."))) +
      promptHTML() +
      field(T("Projekt"), '<select id="whProj">' + [...new Set([e.project, ...v.projects])].map(x => '<option value="' + esc(x) + '"' + (x === e.project ? " selected" : "") + ">" + esc(x) + "</option>").join("") + "</select>" + hint(T("Hier startet der Agent.")), "whProj") +
      field(T("Agent"), engineHTML() + (e.gone ? hint(e.gone, "derr") : "")) +
      (p === "none" ? '<div class="row jrow"><div class="lbl">' + esc(T("Trotzdem verwenden")) + small(T("Eine untergeschobene Meldung könnte diesen Agent zu Änderungen verleiten.")) + '</div><button type="button" class="switch" role="switch" data-wh-ung aria-checked="' + !!e.unguarded + '" aria-label="' + esc(T("Trotzdem verwenden")) + '"></button></div>' : "") +
      field(T("Was der Agent darf"), chips("rights", Object.entries(RIGHTS()), e.rights) + hint(p === "none" ? T("Das steht nur in seiner Anweisung, die App kann es nicht durchsetzen.") : p !== "hook" ? (e.rights === "fix" ? T("Er darf Neustarts vorschlagen und ausführen, jeder braucht deine Freigabe. Alles andere fragt dich auch.") : T("Er soll nur nachsehen und eine Lösung vorschlagen. Was mehr als Lesen ist, fragt dich vorher.")) : e.rights === "fix" ? T("Zusätzlich darf er einzelne Dienste und Container neu starten, höchstens zwei. Löschen, Updates und Konfiguration fragen dich immer.") : T("Er liest Logs und Zustände und schlägt eine Lösung vor. Ändern kann er nichts."))) +
      (e.engine ? H.pickFields("new", e.engine, { ...e, noMode: true }) : "") +
      (modes.length ? field(T("Modus"), chips("mode", modes.map(m => [m.v, T(m.s)]), mode && mode.v)) : "") +
      (claude ? field(T("Kostenlimit in Dollar"), input("whCost", e.costLimit, T("leer: wie in den Einstellungen, 0: keins"), ' inputmode="decimal"'), "whCost") : "") +
      field(T("Wartezeit vor dem Start"), '<select id="whDelay">' + v.delays.map(s => '<option value="' + s + '"' + (s === e.delay ? " selected" : "") + ">" + esc(delayName(s)) + "</option>").join("") + "</select>" + hint(T("Weitere Meldungen in dieser Zeit kommen zum selben Agent. Ist ein Dienst vorher wieder da, startet keiner.")), "whDelay") +
      field(T("Agents gleichzeitig"), chips("maxAgents", v.maxAgents.map(n => [n, String(n)]), e.maxAgents)) +
      (p === "hook" ? field(T("Zusätzliche Werkzeuge (optional)"), input("whTools", e.tools, "mcp__wiki__read, mcp__wiki__search*") + hint(T("MCP-Werkzeuge, die der Agent ohne Rückfrage nutzen darf. Trag nur lesende ein, die App prüft das nicht.")), "whTools") : "") +
      '<div class="btnrow"><button type="button" class="btn primary" data-wh-save style="flex:1"' + (e.saving ? " disabled" : "") + ">" + esc(e.saving ? T("Speichere …") : T("Speichern")) + '</button><button type="button" class="btn" data-close-btn>' + esc(T("Abbrechen")) + "</button></div>";
  }
  function show(cls, label, inner) { $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter ' + cls + '" role="dialog" data-noi18n aria-label="' + esc(label) + '">' + inner + "</div></div>"; }
  function sheet() {
    const old = $("#sheetHost .whedit");
    if (!old) { show("whedit", T("Webhook"), sheetHTML()); return; }
    const top = old.scrollTop; old.innerHTML = sheetHTML(); old.scrollTop = top;
  }
  function save() {
    read();
    if (!ed || ed.saving) return;
    const e = ed, p = H.pickOf(e.engine, e) || {}, num = String(e.costLimit).trim().replace(",", ".");
    const body = { name: e.name, kind: e.kind, project: e.project, engine: e.engine, model: e.model ? p.model || "" : "", effort: e.model ? p.effort || "" : e.effort || "", rights: e.rights, tools: e.tools, unguarded: !!e.unguarded, delay: e.delay, maxAgents: e.maxAgents, instruction: e.instruction,
      ...(e.mode ? { mode: e.mode } : {}), ...(engOf(e.engine) === "claude" ? { costLimit: num === "" ? null : num } : {}) };
    e.saving = true; sheet();
    act(e.id ? API.put(url(e.id), body) : API.post(BASE, body)).then(x => {
      if (ed === e) { ed = null; $("#sheetHost").innerHTML = ""; }
      if (x.created) created(x.created, e.kind); else toast(T("Gespeichert"));
    }, () => { if (ed === e) { e.saving = false; sheet(); } });
  }
  // Das Token steht nur in dieser Antwort des Servers, danach kennt es nur noch der Absender
  let made = null;
  function created(c, kind) {
    // Ohne eingerichtete Adresse (lokaler Betrieb) kennt der Server nur den Pfad
    const abs = u => (u.startsWith("/") ? location.origin + u : u);
    made = c = { ...c, url: abs(c.url), short: abs(c.short) };
    show("whnew", T("Adresse des Webhooks"), '<div class="grab"></div><h2>' + esc(T("Adresse des Webhooks")) + "</h2>" + hint(T("Sie enthält das geheime Token und ist nur jetzt zu sehen. Wer sie kennt, kann Meldungen schicken.")) +
      field(T("Adresse"), '<textarea id="whUrl" rows="3" readonly>' + esc(c.url) + "</textarea>", "whUrl") + '<div class="whbtns">' + btn("data-wh-copy", "url", T("Adresse kopieren")) + "</div>" +
      (kind === "kuma" ? hint(T("In Uptime Kuma: Einstellungen, Benachrichtigungen, Typ Webhook, Methode POST, Inhalt application/json. Adresse einfügen, speichern und bei den Monitoren einschalten.")) : "") +
      hint(T("Damit das Token nicht in Protokollen landet, geht es auch als Kopfzeile: kurze Adresse und dazu X-Webhook-Token.")) + '<div class="whbtns">' + btn("data-wh-copy", "short", T("Kurze Adresse kopieren")) + btn("data-wh-copy", "token", T("Nur das Token kopieren")) + "</div>" +
      hint(T("Steht vor der App eine Anmeldung wie Cloudflare Access, braucht der Pfad /api/hook/ dort eine Ausnahme.")) +
      '<div class="btnrow"><button type="button" class="btn primary" data-close-btn style="flex:1">' + esc(T("Fertig")) + "</button></div>");
  }
  function testSheet(id) {
    show("whtest", T("Webhook testen"), '<div class="grab"></div><h2>' + esc(T("Webhook testen")) + "</h2>" + hint(T("Mit Agent startet ein kurzer Probelauf im Zielprojekt, das verbraucht etwas Kontingent. Den Weg von außen prüfst du mit dem Test in Uptime Kuma.")) +
      '<div class="btnrow"><button type="button" class="btn primary" data-wh-try="' + esc(id) + '" style="flex:1">' + esc(T("Probelauf mit Agent")) + '</button><button type="button" class="btn" data-close-btn>' + esc(T("Abbrechen")) + "</button></div>");
  }
  // Zweiter Tipp innerhalb von 4 s
  function sure(t, label) {
    if (t.dataset.armed === "1") return true;
    const was = t.textContent; t.dataset.armed = "1"; t.textContent = label;
    setTimeout(() => { if (t.isConnected) { t.dataset.armed = ""; t.textContent = was; } }, 4000);
    return false;
  }

  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    const d = t.dataset, no = () => {};
    // Modellwahl im Editor: dieselben Felder wie im Dialog "Neuer Agent"
    if (d.pick === "new" && t.closest(".whedit") && ed) {
      read();
      if (d.k === "mode") ed.mode = d.val;
      else if (d.k === "model") Object.assign(ed, d.val ? H.switchModel(ed.engine, { model: ed.model, effort: ed.effort }, d.val) : { model: "", effort: "" });
      else if (!ed.model) ed.effort = d.val; else Object.assign(ed, H.normPick(ed.engine, { model: ed.model, effort: d.val }));
      sheet(); return true;
    }
    if (d.whSet && ed) {
      read();
      if (d.whSet === "engine") { ed.gone = ""; if (d.val !== ed.engine) Object.assign(ed, { model: "", effort: "", mode: "", unguarded: false }); }
      // Andere Vorlage: ihr Prompt ersetzt den alten nur, wenn du ihn nicht geändert hast
      if (d.whSet === "kind" && d.val !== ed.kind) { if (!ed.instruction.trim() || ed.instruction.trim() === v.templates[ed.kind]) ed.instruction = v.templates[d.val]; ed.preview = null; }
      ed[d.whSet] = d.whSet === "maxAgents" ? Number(d.val) : d.val; sheet(); return true;
    }
    if (t.hasAttribute("data-wh-ung") && ed) { read(); ed.unguarded = !ed.unguarded; sheet(); return true; }
    if (d.whIns && ed) { insert(d.whIns); return true; }
    if (d.whPre && ed) { preview(d.whPre); return true; }
    if (t.hasAttribute("data-wh-tpl") && ed) { read(); if (!ed.instruction.trim() || ed.instruction.trim() === v.templates[ed.kind] || sure(t, T("Text ersetzen, sicher?"))) { ed.instruction = v.templates[ed.kind]; sheet(); } return true; }
    if (t.hasAttribute("data-wh-save")) { save(); return true; }
    if (d.whCopy && made) { H.copyText(made[d.whCopy], T("Kopiert")); return true; }
    if (t.hasAttribute("data-wh-new")) { open(); return true; }
    if (t.hasAttribute("data-wh-all")) { all = true; paint(); return true; }
    if (d.whEdit) { open(d.whEdit); return true; }
    if (d.whOn) { const h = v.hooks.find(x => x.id === d.whOn); if (h) act(API.put(url(h.id), { on: !h.on })).catch(no); return true; }
    if (d.whTest) { testSheet(d.whTest); return true; }
    if (d.whTry) { t.disabled = true; act(API.post(url(d.whTry) + "/test", { agent: true }), T("Probelauf gestartet")).then(() => { $("#sheetHost").innerHTML = ""; }, () => { t.disabled = false; }); return true; }
    if (d.whToken) { const h = v.hooks.find(x => x.id === d.whToken); if (h && sure(t, T("Alte wird ungültig, sicher?"))) act(API.post(url(h.id) + "/token", {})).then(x => created(x.created, h.kind), no); return true; }
    if (d.whDel) { if (sure(t, T("Wirklich löschen?"))) act(API.del(url(d.whDel)), T("Gelöscht")).catch(no); return true; }
    if (d.whLift) { if (sure(t, T("Änderungen fragen dich dann, sicher?"))) act(API.post(BASE + "/runs/" + encodeURIComponent(d.whLift) + "/lift", {}), T("Rückfragen erlaubt")).catch(no); return true; }
    if (d.whChat) { const e = v.log.find(x => x.run === d.whChat && x.dir); if (e) H.openStarted(e); return true; }
    return false;
  }
  Object.assign(H, { whSetHTML: setHTML, whSum: sum, whLoad: load, whClick: click });
  load();
})();
