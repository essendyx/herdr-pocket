// herdr App, Teil core.js. Grundlagen: Hilfsfunktionen (Escaping, Markdown), feste Tabellen, gemeinsamer Zustand, Entwurf für neue Agents.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp = {
    // Namen eines Teils für die anderen. Mit Getter und Setter teilt ein Teil eine Variable (let), die andere ändern
    share: o => Object.defineProperties(H, Object.getOwnPropertyDescriptors(o)),
  };
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ get activity() { return activity; }, set activity(v) { activity = v; },
    get armed() { return armed; }, set armed(v) { armed = v; }, get armT() { return armT; }, set armT(v) { armT = v; },
    get cfgAgent() { return cfgAgent; }, set cfgAgent(v) { cfgAgent = v; },
    get changes() { return changes; }, set changes(v) { changes = v; },
    get drafts() { return drafts; }, set drafts(v) { drafts = v; },
    get loaded() { return loaded; }, set loaded(v) { loaded = v; }, markRunSent, mdText,
    get optBusy() { return optBusy; }, set optBusy(v) { optBusy = v; },
    get optUndo() { return optUndo; }, set optUndo(v) { optUndo = v; },
    get pending() { return pending; }, set pending(v) { pending = v; }, runBtnHTML,
    get S() { return S; }, set S(v) { S = v; }, get screens() { return screens; }, set screens(v) { screens = v; },
    get seenDone() { return seenDone; }, set seenDone(v) { seenDone = v; },
    get settings() { return settings; }, set settings(v) { settings = v; }, setFavDot, showName, syncAppIcon,
    get toastT() { return toastT; }, set toastT(v) { toastT = v; },
    get undoFn() { return undoFn; }, set undoFn(v) { undoFn = v; },
    get undoT() { return undoT; }, set undoT(v) { undoT = v; },
    get wsOnline() { return wsOnline; }, set wsOnline(v) { wsOnline = v; } });
  // Im Rahmen einer Seite der geteilten Ansicht (split.js): die App außen herum, sonst null
  H.up = (() => { try { return document.documentElement.classList.contains("embed") && window.parent.HerdrApp || null; } catch (_) { return null; } })();
  // Kein Zoom am Handy: Safari auf dem iPhone übergeht user-scalable=no im Viewport, die Pinch-Geste kommt als
  // gesturestart/gesturechange und wird hier abgefangen. Der Browser-Tab zoomt mit eigenen Touch-Events, das bleibt.
  for (const ev of ["gesturestart", "gesturechange"]) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
  const API = window.HerdrApi;
  const $ = s => document.querySelector(s);
  const app = $("#app");
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  // Texte der Oberfläche mit Platzhaltern (i18n.js): T("{n} Dateien", { n }), PL(n, "{n} Datei", "{n} Dateien")
  const T = (s, v) => I18N.t(s, v);
  const PL = (n, one, other, v) => I18N.pl(n, one, other, v);
  // Nachricht mit eingesetzten Werten: beim Zusammensetzen gemerkt, wo welcher Wert steht, für den Prompt-Verlauf (wie
  // server/spans.ts). Teile: fester Text, { n: Name, x: Wert } oder schon Zusammengesetztes. Ergebnis { text, vars } geht so an /prompt.
  function marked(...parts) {
    let text = ""; const vars = [];
    for (const p of parts) {
      if (p == null || p === false) continue;
      if (typeof p !== "object") { text += p; continue; }
      const a = text.length;
      if ("n" in p) { text += p.x; if (text.length > a) vars.push({ n: p.n, a, b: text.length }); }
      else { text += p.text; p.vars.forEach(s => vars.push({ n: s.n, a: s.a + a, b: s.b + a })); }
    }
    return { text, vars };
  }
  // So geht die Nachricht an den Server, ohne leere Angabe
  const markedBody = m => (m.vars.length ? { text: m.text, vars: m.vars } : { text: m.text });
  const joinMarked = (list, sep) => marked(...list.flatMap((x, i) => i ? [sep, x] : [x]));
  // Wie T(), die Platzhalter werden zu Variablen: gleicher Name oder { n: Name, x: Wert }
  const markT = (s, v) => marked(...T(s).split(/(\{\w+\})/).map(x => { const k = x.slice(1, -1); return /^\{\w+\}$/.test(x) && k in v ? typeof v[k] === "object" ? v[k] : { n: k, x: String(v[k]) } : x; }));
  // Gekürzt auf n Zeichen, Stellen dahinter fallen weg
  const clipMarked = (m, n) => ({ text: m.text.slice(0, n), vars: m.vars.filter(s => s.a < n).map(s => ({ ...s, b: Math.min(n, s.b) })) });
  // Adressen vom Server oder von Agents nur als Link, wenn sie mit http(s) beginnen (kein javascript: und Ähnliches)
  const webUrl = u => (/^https?:\/\//i.test(String(u || "")) ? String(u) : "");
  // QR-Code vom Server: nur ein reines SVG ohne Skript und ohne Ereignis-Attribute einsetzen
  const safeSvg = s => (typeof s === "string" && /^\s*<svg[\s>]/i.test(s) && !/<script|<foreignObject|<iframe|\son[a-z]+\s*=|javascript:/i.test(s) ? s : "");
  // Links (http/https) anklickbar; Satzzeichen am Ende gehören nicht zum Link
  const linkify = h => h.replace(/\bhttps?:\/\/(?:[^\s<>"`*&]|&amp;)+/g, u => { const m = u.match(/^(.*?)([.,;:!?)\]]*)$/); const url = m[1]; return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>' + m[2]; });
  // Dateipfade im Chat anklickbar: unter dem Projektordner des Servers (S.projectsRoot) oder dort, wo er auf dem Rechner des
  // Nutzers liegt (Einstellung mount, z. B. H:). Öffnet die Datei im neuen Tab (server/routes/files.ts). Nur mit Endung,
  // Ordner bleiben Text; eine Zeilennummer am Ende (:12) gehört nicht zum Pfad. x ist schon durch esc() gelaufen.
  const unesc = x => x.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  function fileHref(x) {
    const p = unesc(x).replace(/(?::\d+){1,2}$/, "").replace(/\\/g, "/");
    for (const r of [(H.settings || {}).mount, (H.S || {}).projectsRoot]) {
      const root = String(r || "").replace(/\\/g, "/").replace(/\/+$/, ""); if (!root) continue;
      const win = !root.startsWith("/") || root.startsWith("//"), a = win ? p.toLowerCase() : p, b = win ? root.toLowerCase() : root;
      const rel = a.startsWith(b + "/") ? p.slice(root.length + 1).replace(/^\/+/, "") : "";
      if (/[^/]\.\w{1,12}$/.test(rel) && !rel.split("/").includes("..")) return "/api/files/open?path=" + encodeURIComponent(rel);
    }
    return "";
  }
  const fileLink = (x, inner) => { const h = fileHref(x); return h ? '<a class="filelink" href="' + h + '" target="_blank" rel="noopener noreferrer">' + inner + "</a>" : inner; };
  // In `Code` darf der Pfad Leerzeichen haben, im Fließtext endet er am Leerzeichen
  const BARE = /(^|[\s(\[„“*])((?:[A-Za-z]:[\\/]|\\\\|\/)(?:[^\s<>"`*&|„“]|&amp;|&#39;)+)/g;
  const pathLinks = h => h.split(/(`[^`]+`|<a [^>]*>.*?<\/a>)/).map((x, i) => i % 2
    ? (x[0] === "`" ? "<code>" + fileLink(x.slice(1, -1), x.slice(1, -1)) + "</code>" : x)
    : x.replace(BARE, (_, pre, p) => { const m = p.match(/^(.*?)([.,;:!?)\]]*)$/); return pre + fileLink(m[1], m[1]) + m[2]; })).join("");
  const md = s => pathLinks(linkify(esc(s))).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  // Markdown-Tabellen (| a | b | mit Trennzeile |---|) als echte Tabelle, Rest wie gehabt
  const TROW = /^\s*\|.*\|\s*$/, TSEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const cells = l => l.trim().replace(/^\|/, "").replace(/\|$/, "").replace(/\\\|/g, "\u0000").split("|").map(c => c.trim().replace(/\u0000/g, "|"));
  function mdTables(s) {
    const lines = s.split("\n"), out = [];
    let buf = [];
    const flush = () => { if (buf.length) out.push(md(buf.join("\n"))); buf = []; };
    for (let i = 0; i < lines.length; i++) {
      if (TROW.test(lines[i]) && i + 1 < lines.length && TSEP.test(lines[i + 1]) && cells(lines[i]).length === cells(lines[i + 1]).length) {
        flush();
        const al = cells(lines[i + 1]).map(c => /^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : "");
        const st = k => al[k] ? ' style="text-align:' + al[k] + '"' : "";
        let h = '<div class="tablewrap"><table><thead><tr>' + cells(lines[i]).map((c, k) => "<th" + st(k) + ">" + md(c) + "</th>").join("") + "</tr></thead><tbody>";
        i += 2;
        for (; i < lines.length && TROW.test(lines[i]); i++) h += "<tr>" + cells(lines[i]).map((c, k) => "<td" + st(k) + ">" + md(c) + "</td>").join("") + "</tr>";
        i--;
        out.push(h + "</tbody></table></div>");
      } else buf.push(lines[i]);
    }
    flush();
    return out.join("");
  }
  // Senden-Knopf einer "!"-Zeile: nach dem Senden steht dort, wann (der Server merkt es sich je Sitzung, also auf
  // jedem Gerät); nochmal senden nur mit zweitem Tippen
  const runSentAt = line => { const f = feeds[state.agent]; return (f && f.runsent && f.runsent[line]) || 0; };
  function markRunSent(line) { const f = feeds[state.agent]; if (f) (f.runsent = f.runsent || {})[line] = Date.now(); }
  function sentLabel(ts) {
    const d = new Date(ts), hm = d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
    return T("✓ Gesendet {zeit}", { zeit: new Date().toDateString() === d.toDateString() ? hm : I18N.date(d, { day: "2-digit", month: "2-digit" }) + " " + hm });
  }
  function runBtnHTML(line) {
    const ts = runSentAt(line);
    return ts
      ? '<button type="button" class="btn sent" data-runline="' + esc(line) + '" data-sent="1" title="' + esc(T("Gesendet am {zeit}, nochmal senden mit zweitem Tippen", { zeit: I18N.dt(new Date(ts)) })) + '">' + esc(sentLabel(ts)) + '</button>'
      : '<button type="button" class="btn primary" data-runline="' + esc(line) + '">Senden</button>';
  }
  // Antworttext mit Codeblöcken (```): eigener Kasten mit Kopieren; eine einzelne "!"-Zeile bekommt einen Senden-Knopf
  const FENCE = /^([ \t]*)```[^\n]*\n([\s\S]*?)\n[ \t]*```[ \t]*$/gm;
  function mdText(s) {
    let out = "", last = 0, m;
    FENCE.lastIndex = 0;
    while ((m = FENCE.exec(s))) {
      out += mdTables(s.slice(last, m.index).replace(/\n$/, ""));
      const ind = m[1].length;
      const code = m[2].split("\n").map(l => l.slice(Math.min(ind, l.length - l.trimStart().length))).join("\n");
      const one = code.trim(), run = !one.includes("\n") && /^!\s*\S/.test(one);
      out += '<div class="codewrap"><pre class="codeblock"><code>' + esc(code) + '</code></pre><div class="cbtns" data-i18n>' +
        (run ? runBtnHTML(one) : "") +
        '<button type="button" class="btn" data-copy="' + esc(code) + '">Kopieren</button></div></div>';
      last = FENCE.lastIndex;
    }
    return out + mdTables(s.slice(last).replace(/^\n/, ""));
  }
  const isDesk = () => matchMedia("(min-width: 960px)").matches;
  // Neustart eines Agents (Modell, Effort, Neu starten): er fehlt kurz in der Liste. Solange bleibt sein Chat offen,
  // statt auf einen anderen Agent zu springen. Endet, sobald er wieder da ist, spätestens nach einer Minute.
  const neustart = {};
  const halte = id => { neustart[id] = Date.now() + 60000; if (H.up) H.up.halte(id); };
  const haelt = id => !!id && neustart[id] > Date.now();
  const losgelassen = id => { delete neustart[id]; if (H.up) H.up.losgelassen(id); };
  // iPhone/iPad-App vom Home-Bildschirm: dort liefert die Spracherkennung nichts, also kein Mikrofon-Knopf
  const IOS_APP = /iPhone|iPad|iPod/.test(navigator.userAgent) && (navigator.standalone === true || matchMedia("(display-mode: standalone)").matches);
  const store = {
    get(k, d) { try { const v = localStorage.getItem("herdr:" + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) {
      try { localStorage.setItem("herdr:" + k, JSON.stringify(v)); } catch (_) {}
      // Entwurf dazugekommen, geleert oder gesendet: Marke in der Agent-Liste nachführen (list.js)
      if (k === "drafts") { const o = H.up || H; if (o.draftMarks) o.draftMarks(); }
    },
  };
  // Anzeige-Einstellungen, wie diese Seite sie gerade nutzt; der Server merkt sie sich für alle Geräte
  H.uiPrefs = () => ({ lang: I18N.lang, clock: I18N.clock, datefmt: I18N.datefmt, theme: window.THEME ? THEME.value : "auto" });
  // An den Server geht immer nur die Änderung: ein älterer offener Tab soll Neueres von anderen Geräten nicht überschreiben.
  // Eine davon ändern: erst beim Server speichern, dann then (meist neu laden). Kennt der Server noch keine, gehen alle mit
  H.savePrefs = (patch, then) => {
    if (!H.settings) { if (then) then(); return; }
    const old = { ...H.settings }, send = H.settings.clock === undefined ? { ...H.uiPrefs(), ...patch } : patch;
    Object.assign(H.settings, send);
    API.put("/api/settings", send).then(s => { H.settings = s; if (then) then(); }, e => { H.settings = old; H.toast(e.message); });
  };
  // Einstellung ändern: sofort zeigen (show), geht das Speichern nicht, zurück auf den alten Stand
  // send: was an den Server geht, wenn patch mehr enthält als die Änderung
  H.saveSet = (patch, show, send) => {
    const old = {};
    for (const k in patch) old[k] = H.settings[k];
    Object.assign(H.settings, patch);
    if (show) show();
    return API.put("/api/settings", send || patch).then(() => true, e => { Object.assign(H.settings, old); if (show) show(); H.toast(e.message); return false; });
  };
  // Auswahl der Gruppe für Telegram und WhatsApp (Aufträge, PR-Wächter, Tagesrückblick): Standardgruppe zuerst, leer = Standard.
  // Eine gespeicherte Gruppe, die es nicht mehr gibt, bleibt sichtbar
  H.tgOptions = (groups, def, cur) => {
    const opt = (v, l) => '<option value="' + H.esc(v) + '"' + ((cur || "") === v ? " selected" : "") + ' data-noi18n>' + H.esc(l) + '</option>';
    const d = groups.find(g => g.id === def), T = H.T;
    return opt("", d ? T("Standard ({name})", { name: d.title || d.id }) : T("Standard")) +
      groups.filter(g => g.id !== def || g.id === cur).map(g => opt(g.id, g.title || g.id)).join("") +
      (!cur || groups.some(g => g.id === cur) ? "" : opt(cur, /^c_/.test(cur) ? T("Nicht mehr freigeschaltet") : T("{name} (nicht mehr in den Einstellungen)", { name: cur })));
  };
  // Zeile dazu in den Einstellungen; tg kommt vom Server ({ on, groups, def })
  // Uhrzeit wählen, im Zeitformat der App (das eingebaute Feld des Browsers richtet sich nach dem Gerät). Der Wert steht als
  // HH:MM im versteckten Feld mit der id; Änderungen kommen dort als change an, wie bei einem normalen Feld
  H.timeField = (id, value, label) => {
    const [h, m] = /^\d\d:\d\d$/.test(value || "") ? value.split(":").map(Number) : [7, 0], z = n => String(n).padStart(2, "0");
    const mins = [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), m])].sort((a, b) => a - b);
    const hl = x => new Date(2026, 0, 1, x, 0).toLocaleTimeString(I18N.dtlocale(), I18N.clock === "12" || (!I18N.clock && I18N.lang === "en") ? { hour: "numeric", hour12: true } : { hour: "2-digit", hour12: false }).replace(/^24/, "00").replace(/\s*Uhr$/, "");
    const opts = (list, cur, f) => list.map(x => '<option value="' + z(x) + '"' + (x === cur ? " selected" : "") + ">" + H.esc(f(x)) + "</option>").join("");
    return '<span class="timef" data-noi18n><input type="hidden" id="' + id + '" value="' + z(h) + ":" + z(m) + '"><select data-th aria-label="' + H.esc((label ? label + ", " : "") + H.T("Stunde")) + '">' + opts(Array.from({ length: 24 }, (_, i) => i), h, hl) + '</select><span aria-hidden="true">:</span><select data-tm aria-label="' + H.esc((label ? label + ", " : "") + H.T("Minute")) + '">' + opts(mins, m, z) + "</select></span>";
  };
  document.addEventListener("change", e => {
    const b = e.target && e.target.closest && e.target.closest(".timef"); if (!b || e.target.type === "hidden") return;
    const i = b.querySelector("input"); i.value = b.querySelector("[data-th]").value + ":" + b.querySelector("[data-tm]").value;
    i.dispatchEvent(new Event("change", { bubbles: true }));
  });
  // Zugeklappte Gruppe der Einstellungen: Titel und Stand in einer Zeile, Inhalt beim Antippen. Offen oder zu bleibt je Gerät gemerkt
  const folds = {};
  H.fold = (id, title, sum, inner) => '<details class="sfold" data-fold="' + id + '"' + (folds[id] ? " open" : "") + '><summary><span class="ft1">' + title + '</span><small data-foldsum="' + id + '">' + sum + '</small></summary><div class="group" id="' + id + '">' + inner + "</div></details>";
  H.openFold = id => { folds[id] = true; const d = document.querySelector('[data-fold="' + id + '"]'); if (d) d.open = true; };
  document.addEventListener("toggle", e => { const d = e.target; if (d && d.dataset && d.dataset.fold && !d.closest(".searching")) folds[d.dataset.fold] = d.open; }, true);
  H.tgRow = (id, tg, cur, label) => (tg && tg.groups.length ? '<div class="row"><div class="field" style="flex:1;margin:0"><label for="' + id + '">' + H.esc(H.T(label || "Telegram-Gruppe")) + '</label><select id="' + id + '">' + H.tgOptions(tg.groups, tg.def, cur) + '</select></div></div>' : "");
  // Hinweis unter „Schicken per“: was fehlt und wo man es einrichtet. where: Text für Fehlendes unter Benachrichtigungen
  H.chHint = (need, tg, where) => {
    const off = !!tg && !tg.on, rest = need.filter(n => !(off && n === "Telegram"));
    return [off ? H.T("Telegram ist unter Funktionen ausgeschaltet") : "", rest.length ? H.T(where, { namen: rest.join(", ") }) : ""].filter(Boolean).join(". ") || H.T("Auch mehrere");
  };

  // „Schicken per“ mit Push, Telegram, WhatsApp und E-Mail, für PR-Wächter (p "prw") und Tagesrückblick (p "day"): Auswahl, dazu
  // Gruppe und Empfänger, sobald der Kanal an ist. v kommt vom Server ({ channels, ready, tg, tgChat, wa, waChat, email, sender })
  H.CHANNELS = [["push", "Push"], ["telegram", "Telegram"], ["whatsapp", "WhatsApp"], ["email", "E-Mail"]];
  H.setRow = (label, sub, inner, col) => '<div class="row' + (col ? " col" : "") + '"><div class="lbl">' + H.esc(label) + (sub ? "<small>" + H.esc(sub) + "</small>" : "") + "</div>" + inner + "</div>";
  H.setField = (id, label, val, ph, attr) => '<div class="row"><div class="field" style="flex:1;margin:0"><label for="' + id + '">' + H.esc(label) + '</label><input id="' + id + '" type="text"' + (/Mail$/.test(id) ? ' inputmode="email"' : "") + ' autocomplete="off" autocapitalize="off" spellcheck="false" value="' + H.esc(val) + '" placeholder="' + H.esc(ph) + '"></div><button type="button" class="btn" ' + attr + ">" + H.esc(H.T("Speichern")) + "</button></div>";
  H.chanHTML = (p, v, where) => {
    const on = k => v.channels.includes(k), locked = k => k !== "push" && !v.ready[k];
    return H.setRow(H.T("Schicken per"), H.chHint(H.CHANNELS.filter(c => locked(c[0])).map(c => c[1]), v.tg, where),
        '<div class="chips">' + H.CHANNELS.map(([k, l]) => '<button type="button" data-' + p + '-ch="' + k + '" aria-pressed="' + on(k) + '"' + (!on(k) && locked(k) ? " disabled" : "") + ">" + H.esc(l) + "</button>").join("") + "</div>", true) +
      (on("telegram") ? H.tgRow(p + "Tg", v.tg, v.tgChat) : "") +
      (on("whatsapp") ? H.tgRow(p + "Wa", v.wa, v.waChat, "WhatsApp-Gruppe") : "") +
      (on("email") ? H.setField(p + "Mail", H.T("E-Mail-Empfänger"), v.email, v.sender || "ich@example.com", "data-" + p + "-mail") : "");
  };
  // Gruppe gewechselt (dayTg, dayWa …): speichert über save
  H.chanChange = (p, save) => document.addEventListener("change", e => {
    const id = e.target && e.target.id;
    if (id === p + "Tg") save({ tgChat: e.target.value });
    if (id === p + "Wa") save({ waChat: e.target.value });
  });
  // Klick darauf: speichert über save, true, wenn erledigt
  H.chanClick = (p, t, v, save) => {
    const k = t.getAttribute("data-" + p + "-ch");
    if (k) save({ channels: v.channels.includes(k) ? v.channels.filter(x => x !== k) : [...v.channels, k] });
    else if (t.hasAttribute("data-" + p + "-mail")) save({ email: document.getElementById(p + "Mail").value.trim() });
    else return false;
    return true;
  };

  // Anzeige-Texte
  const MODES = [
    { v: "default", s: "Fragt", l: "Fragt nach", d: "Fragt vor jeder Änderung und jedem Befehl" },
    { v: "acceptEdits", s: "Edits auto", l: "Änderungen automatisch", d: "Dateien ändern ohne Rückfrage, Befehle mit Rückfrage" },
    { v: "plan", s: "Plan", l: "Nur planen", d: "Liest und plant, ändert nichts" },
    { v: "auto", s: "Auto", l: "Auto-Modus", d: "Arbeitet selbstständig, fragt nur bei riskanten Schritten" },
  ];
  const MODE = Object.fromEntries(MODES.map(m => [m.v, m]));
  // Codex kennt nur Standard und Plan (Shift+Tab im Agent)
  const CODEX_MODES = [
    { v: "default", s: "Standard", d: "Arbeitet normal, Freigaben wie unter /permissions eingestellt" },
    { v: "plan", s: "Plan", d: "Liest und plant, ändert nichts. Codex nimmt dafür einen eigenen Effort (Vorgabe mittel, in config.toml plan_mode_reasoning_effort)." },
  ];
  const MODELS = [
    { v: "opus", n: "Opus", d: "Standard für anspruchsvolle Aufgaben" },
    { v: "sonnet", n: "Sonnet", d: "Schneller, für Routinearbeit" },
    { v: "haiku", n: "Haiku", d: "Am schnellsten, für Kleinkram" },
    { v: "fable", n: "Fable", d: "" },
  ];
  const EFFORTS = [["low", "niedrig"], ["medium", "mittel"], ["high", "hoch"], ["xhigh", "sehr hoch"], ["max", "max"]];
  const EFF = Object.fromEntries(EFFORTS);
  // opencode: "default" ist seine Standard-Variante ohne eigenen Effort
  EFF.default = "Standard";
  const ST = { blocked: "Wartet auf dich", working: "Arbeitet", done: "Fertig", idle: "Bereit" };
  const SHORT = { blocked: "wartet", working: "arbeitet", done: "fertig", idle: "bereit" };
  const RANK = { blocked: 0, working: 1, done: 2, idle: 3 };
  const KEYMAP = { "Enter": "enter", "Esc": "esc", "Tab": "tab", "↑": "up", "↓": "down", "Strg+C": "ctrl+c", "Strg+D": "ctrl+d" };
  const CAPPED = /^Strg\+C$/;
  const MUTE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.7 3.9A6 6 0 0 1 18 9c0 3.3.7 5.4 1.5 6.7M6.3 6.3C6.1 7.1 6 8 6 9c0 4.6-1.5 6.9-2.4 8H17"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/><path d="m3 3 18 18"/></svg>';
  const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>';
  const BACK = '<button type="button" class="iconbtn mobile-only" data-back title="Zurück"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg></button>';
  // Kleines ✕ im Eingabefeld: leert den noch nicht gesendeten Text
  const CLEARX = '<button type="button" class="clearmsg" data-clear-msg title="Eingabe leeren" aria-label="Eingabe leeren" hidden>✕</button>';
  const SEND = '<button type="button" class="round send" data-send title="Senden"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>';
  const GLOBE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>';
  const TERM_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>';
  const countText = (a, sh) => (a ? PL(a, "{n} Agent", "{n} Agents") : T("keine Agents")) + (sh ? " · " + PL(sh, "{n} Shell", "{n} Shells") : "");
  // Echte Namen: aus der vollen ID ("claude-opus-5-6" → "Opus 5.6", wie claudeModelName im Server), für ein Alias ("opus")
  // der Name aus dem Katalog des Servers (Version, die Claude Code dafür nimmt), sonst nur die Familie. Keine Nummer im Code.
  const idName = id => {
    const m = /^claude-(?:(\d+(?:-\d+)*)-)?([a-z]+)(?:-(\d+(?:-\d+)*))?/.exec(id);
    if (!m) return null;
    const nums = (m[1] || m[3] || "").split("-").filter(n => n && n.length < 8);
    return m[2][0].toUpperCase() + m[2].slice(1) + (nums.length ? " " + nums.join(".") : "");
  };
  const aliasName = v => { const c = H.MC && H.MC.engines.find(x => x.engine === "claude"), m = c && c.models.find(x => x.id === v); return m ? m.name : (MODELS.find(x => x.v === v) || { n: v }).n; };
  const modelName = id => { if (!id) return "unbekannt"; const n = idName(id); if (n) return n; const m = MODELS.find(x => id.includes(x.v)); return m ? aliasName(m.v) : id; };
  const modelKey = id => { const m = MODELS.find(x => (id || "").includes(x.v)); return m ? m.v : "opus"; };
  // Agent-Arten: Claude, Codex (ChatGPT-Abo), Antigravity (Google-Konto), opencode mit lokalem Modell
  const KIND_NAME = { claude: "Claude", codex: "Codex", agy: "Antigravity", opencode: "OpenCode" };
  // Eingerichtete Bausteine vom Server (features.json oder Erkennung); ohne Angabe gilt alles als da (ältere Server)
  const feat = () => S.features || { kinds: ["claude", "codex", "agy", "opencode"], localModel: "", telegram: true, mail: true, search: true, gh: true };
  // Aufträge, Optimierer, Zusammenfassung und Gespräch laufen über "claude -p": ohne Claude ausgeblendet
  const hasClaude = () => feat().kinds.includes("claude");
  // Hintergrund-KI (Optimierer, Zusammenfassung, Gespräch): Claude, Codex oder eigene API; Aufträge nur Claude oder Codex
  const aiProv = () => (S.ai ? S.ai.provider : hasClaude() ? "claude" : null);
  const hasAi = () => !!aiProv();
  const hasJobs = () => (S.ai ? !!S.ai.jobs : hasClaude());
  const KIND_LONG = { codex: "Codex · ChatGPT-Abo", agy: "Antigravity · Google-Konto", opencode: "OpenCode" };
  const isClaude = a => !a.kind || a.kind === "claude";
  // Chatverlauf gibt es für Claude und, sobald die Sitzung bekannt ist, für Codex, Antigravity und opencode
  // Agents, die eine Sitzung fortsetzen können (claude --resume, codex resume, agy --conversation, opencode --session)
  const ENGINE_KINDS = ["codex", "agy", "opencode"];
  const RESUMABLE = a => !!a && (isClaude(a) || ENGINE_KINDS.includes(a.kind));
  const RESUME_CMD = { claude: "claude --resume", codex: "codex resume", agy: "agy --conversation", opencode: "opencode --session" };
  const resumeCmd = kind => RESUME_CMD[kind || "claude"] || RESUME_CMD.claude;
  const kindName = a => (!a || isClaude(a) ? "Claude" : a.kind === "codex" ? "Codex" : a.kind === "agy" ? "Antigravity" : a.kind === "opencode" ? "opencode" : "Der Agent");
  const hasChat = a => !!a && (isClaude(a) || (ENGINE_KINDS.includes(a.kind) && !!a.sessionId));
  // Agent arbeitet und hat in den letzten 3 Minuten den Browser bedient (Browser-MCP oder früher Claude in Chrome)
  const BROWSER_WINDOW = 3 * 60 * 1000;
  const usesBrowser = a => !!(a && a.status === "working" && a.browserAt && Date.now() - a.browserAt < BROWSER_WINDOW);
  const browserTool = k => k.startsWith("mcp__browser__browser_") ? k.slice(22) : k.startsWith("mcp__claude-in-chrome__") ? k.slice(23) : null;
  const BROWSER_VERB = { click: "Klickt", type: "Tippt", snapshot: "Liest Seite", take_screenshot: "Bildschirmfoto", fill_form: "Füllt aus", select_option: "Wählt aus",
    press_key: "Taste", hover: "Zeigt auf", drag: "Zieht", wait_for: "Wartet", tabs: "Tabs", navigate_back: "Zurück", evaluate: "Skript", run_code: "Skript",
    console_messages: "Konsole", network_requests: "Netzwerk", handle_dialog: "Dialog", resize: "Fenstergröße", close: "Schließt", install: "Installiert",
    navigate: "Öffnet", computer: "Bedient", browser_batch: "Mehrere Schritte", find: "Sucht", form_input: "Füllt aus", read_page: "Liest Seite", get_page_text: "Liest Text",
    javascript_tool: "Skript", tabs_create_mcp: "Neuer Tab", tabs_close_mcp: "Schließt Tab", tabs_context_mcp: "Tabs", read_console_messages: "Konsole", read_network_requests: "Netzwerk",
    gif_creator: "Aufnahme", upload_image: "Lädt hoch", file_upload: "Lädt hoch", resize_window: "Fenstergröße", list_connected_browsers: "Browserwahl", select_browser: "Browserwahl", switch_browser: "Browserwahl" };
  const home = p => String(p || "").replace(/^\/home\/[^/]+/, "~");

  // Zustand
  let S = { ok: false, agents: [], shells: [], spaces: [], sleeping: [] };
  let wsOnline = false, loaded = false;
  const state = { tab: "agents", list: "agents", project: null, agent: null, shell: null, filter: null, q: "", view: "chat", planOpen: false };
  const feeds = {};        // pane -> { feed, screen, dialog }
  let changes = {};        // pane -> diff-Liste
  let screens = {};        // pane -> Bildschirmtext
  let activity = [];
  let settings = { notify: { blocked: true, done: true, working: false }, quiet: true, sleepHours: 12 };
  // Punkt im Favicon (Browser-Tab): "blocked" (orange, wartet auf dich), "done" (grün, fertig und ungelesen) oder "".
  // Der Name in der Adresse hält den Browser-Cache je App-Name auseinander, gezeichnet wird serverseitig.
  let favName = "herdr", favDot = "";
  function setFavDot(dot, force) {
    if (dot === favDot && !force) return;
    favDot = dot;
    const icon = document.querySelector('link[rel="icon"][type="image/svg+xml"]');
    if (icon) icon.href = "/favicon.svg?name=" + encodeURIComponent(favName) + (dot ? "&dot=" + dot : "");
  }
  // Name der App: vom Server, bis dahin der zuletzt bekannte (sonst springt der Titel beim Laden)
  function showName(n) {
    n = n || "herdr";
    try { localStorage.setItem("herdr-name", n); } catch (_) {}
    $("#appName").textContent = n;
    document.querySelectorAll("[data-appname]").forEach(e => { e.textContent = n; });
    document.title = n;
    favName = n; setFavDot(favDot, true);
    const m = document.querySelector('meta[name="apple-mobile-web-app-title"]'); if (m) m.content = n;
  }
  try { const n = localStorage.getItem("herdr-name"); if (n) showName(n); } catch (_) {}
  // App-Icons fürs iPhone und die installierte App: PNG mit dem Buchstaben des Namens. Der Server zeichnet nicht selbst
  // (siehe server/appicon.ts); fehlen passende, malt die Seite sie per Canvas (volle Fläche, Plattformen runden selbst,
  // Buchstabe in der sicheren Mitte für maskierbare Icons) und schickt sie.
  let iconBusy = false;
  function drawIcon(letter, size) {
    const c = document.createElement("canvas"); c.width = c.height = size;
    const x = c.getContext && c.getContext("2d"); if (!x) return null;
    x.fillStyle = "#0d7a70"; x.fillRect(0, 0, size, size);
    x.fillStyle = "#fff"; x.textAlign = "center"; x.textBaseline = "middle";
    x.font = "700 " + Math.round(size * 0.56) + 'px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
    x.fillText(letter, size / 2, size * 0.53);
    const u = c.toDataURL("image/png");
    return typeof u === "string" && u.startsWith("data:image/png;base64,") ? u.slice(22) : null;
  }
  function syncAppIcon() {
    if (iconBusy) return;
    iconBusy = true;
    API.get("/api/app-icon").then(r => {
      if (!r || r.v || !r.letter) return;
      const p192 = drawIcon(r.letter, 192), p512 = drawIcon(r.letter, 512);
      if (p192 && p512) return API.post("/api/app-icon", { letter: r.letter, png192: p192, png512: p512 });
    }).catch(() => {}).finally(() => { iconBusy = false; });
  }
  // Eine Seite der geteilten Ansicht nutzt dieselben Objekte wie die App außen: sonst überschriebe der eine Stand den anderen
  let seenDone = H.up ? H.up.seenDone : store.get("seenDone", {});
  let drafts = H.up ? H.up.drafts : store.get("drafts", {});
  // Nachricht im Eingabefeld von der Hintergrund-KI verbessern lassen: Modell je KI gemerkt, Rückgängig je Agent
  let optBusy = null, optUndo = null;
  let armed = null, armT, toastT, undoT, undoFn = null, pending = [], cfgAgent = null;
  // Zuletzt gewählte Einstellungen beim neuen Agent: Claude (mode, model, effort) und je weiterer Engine (eng.codex, eng.agy, eng.opencode)
  // Leerer Effort heißt "nicht gewählt": dann gilt der Standard des Modells (claudeEffort in models.js, im Server claudeStartEffort)
  const draft = Object.assign({ mode: "auto", model: "", effort: "" }, store.get("newDraft", {}));
  draft.eng = Object.assign({}, draft.eng);
  if (draft.cxModel && !draft.eng.codex) draft.eng.codex = { model: draft.cxModel, effort: draft.cxEffort };
  delete draft.cxModel; delete draft.cxEffort;
  // Einmalig: Früher stand im Entwurf immer ein Modell (Claude "opus", andere KIs ihre Vorgabe), auch ohne bewusste Wahl.
  // Damit "Standardmodell" (Einstellungen, KI-Standardmodelle) greift, diese Vorbelegung einmal leeren; danach bleibt jede Wahl.
  if (!(draft.v >= 2)) { if (draft.model === "opus") draft.model = ""; draft.eng = {}; draft.v = 2; }
  // Einmalig: "high" stand ebenso immer im Entwurf. Leeren, damit der Standard des Modells greift; danach bleibt jede Wahl.
  if (draft.v < 3) { if (draft.effort === "high") draft.effort = ""; draft.v = 3; store.set("newDraft", draft); }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { halte, haelt, losgelassen, $, aiProv, API, app, BACK, BROWSER_VERB, browserTool, CAPPED, CHEV, CLEARX, countText, draft, EFF,
    EFFORTS, esc, feat, feeds, GLOBE_SVG, hasAi, hasChat, hasJobs, home, IOS_APP, isClaude, isDesk, KEYMAP, KIND_LONG,
    aliasName, CODEX_MODES, KIND_NAME, kindName, clipMarked, joinMarked, marked, markedBody, markT, md, MODE, modelKey, modelName, MODELS, MODES, MUTE_SVG, PL, RANK, RESUMABLE, resumeCmd, safeSvg,
    SEND, SHORT, ST, state, store, T, TERM_SVG, usesBrowser, webUrl });
})();
