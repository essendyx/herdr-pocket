// herdr App, Teil chat.js. Chat-Darstellung: Nachrichten, Bilder, Diffs, Dialoge, Tipps, Denkzeit, Verlauf (feedParts).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, BROWSER_VERB, browserTool, byId, CHEV, EFF, esc, feeds, GLOBE_SVG, home, kindName, md, mdText,
    MODE, PL, state, store, T, usesBrowser, webUrl } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const autoGrow = (...a) => H.autoGrow(...a);
  const cap = (...a) => H.cap(...a);
  const detAttr = (...a) => H.detAttr(...a);
  const gitHTML = (...a) => H.gitHTML(...a);
  const hashStr = (...a) => H.hashStr(...a);
  const relPath = (...a) => H.relPath(...a);
  const reviewBarHTML = (...a) => H.reviewBarHTML(...a);
  const reviewOf = (...a) => H.reviewOf(...a);
  const whenShort = (...a) => H.whenShort(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ autoBlockHTML, changesHTML, delImgToken, diffBody, feedParts, fmtDur, showImage });
  const COPY_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>';
  // Bildpfade in eigenen Nachrichten wie in der Konsole als [Bild N] zeigen
  const IMG_PATH = /(?:Bild:\s*)?(\/[^\s"'<>]+\.(?:png|jpe?g|gif|webp|heic|heif))\b/gi;
  // Angehängte Dateien liegen in <uploads>/<Zeitstempel>/<Name>: als Dateiname zeigen, Antippen lädt sie herunter
  const FILE_PATH = /\/[^\s"'<>]*\/uploads\/\d{4}-\d\d-\d\dT[\d-]+Z(?:-\d+)?\/([^\s"'<>/]+)/;
  // Anklickbar: öffnet das Bild groß
  function imgHTML(s) {
    let out = "", last = 0, n = 0, m;
    s = String(s);
    const re = new RegExp(FILE_PATH.source + "|" + IMG_PATH.source, "gi");
    while ((m = re.exec(s))) {
      out += esc(s.slice(last, m.index));
      if (m[1]) out += '<a class="imgref fileref" href="/api/file?path=' + encodeURIComponent(m[0]) + '" download="' + esc(m[1]) + '">📎 ' + esc(m[1]) + '</a>';
      else out += '<button type="button" class="imgref" data-img="' + esc(m[2]) + '">[Bild ' + ++n + ']</button>';
      last = re.lastIndex;
    }
    return out + esc(s.slice(last));
  }
  function showImage(path) {
    $("#sheetHost").innerHTML = '<div class="lightbox" role="dialog" aria-label="Bild"><img alt="Angehängtes Bild" src="/api/image?path=' + encodeURIComponent(path) + '"><button type="button" class="lbx" data-close-btn aria-label="Schließen">✕</button></div>';
    const img = $("#sheetHost .lightbox img");
    if (img) img.onerror = () => { const l = $("#sheetHost .lightbox"); if (l) l.innerHTML = '<div class="lbmiss">Bild nicht mehr vorhanden</div><button type="button" class="lbx" data-close-btn aria-label="Schließen">✕</button>'; };
  }
  // Platzhalter [Bild N] und [Datei N] im Eingabefeld als Ganzes löschen (Backspace dahinter oder Entf davor)
  function delImgToken(ta, back) {
    const pos = ta.selectionStart;
    if (pos !== ta.selectionEnd) return false;
    const re = /\[(?:Bild|Datei) (\d+)\]/g; let m;
    while ((m = re.exec(ta.value))) {
      const a = m.index, b = a + m[0].length;
      if (back ? (pos > a && pos <= b) : (pos >= a && pos < b)) {
        let before = ta.value.slice(0, a), after = ta.value.slice(b);
        if ((!before || / $/.test(before)) && after[0] === " ") after = after.slice(1);
        else if (/ $/.test(before) && !after) before = before.slice(0, -1);
        ta.value = before + after;
        ta.setSelectionRange(before.length, before.length);
        const key = state.shell ? "s:" + state.shell : state.agent;
        if (imgs[key]) { delete imgs[key][m[1]]; store.set("imgs", imgs); }
        if (key) { H.drafts[key] = ta.value; store.set("drafts", H.drafts); }
        autoGrow(ta);
        return true;
      }
    }
    return false;
  }
  // Angehängte Bilder und Dateien im Eingabefeld: Platzhalter [Bild N] bzw. [Datei N] (eine Zählung), beim Senden durch den Pfad ersetzt
  const imgs = H.up ? H.up.imgs : store.get("imgs", {});
  const uploading = {};   // Agent -> laufende Uploads
  function pathsMarked(key, v) {
    const out = []; let pos = 0;
    v.replace(/\[(Bild|Datei) (\d+)\](?=(\S?))/g, (m, art, n, next, at) => {
      const p = imgs[key] && imgs[key][n]; if (!p) return m;
      out.push(v.slice(pos, at), { n: art.toLowerCase() + " " + n, x: p }, next ? " " : ""); pos = at + m.length; return m;
    });
    return H.marked(...out, v.slice(pos));
  }
  // Feed
  // Zeit einer Nachricht: von heute nur die Uhrzeit, sonst mit Datum; ohne Zeit (ältere Verläufe) nichts
  function whenText(at) {
    const d = new Date(at), now = new Date(), o = { hour: "2-digit", minute: "2-digit" };
    if (d.toDateString() !== now.toDateString()) { o.day = "2-digit"; o.month = "2-digit"; if (d.getFullYear() !== now.getFullYear()) o.year = "numeric"; }
    return I18N.dt(d, o);
  }
  function msgTime(at) {
    return at ? '<time class="msgtime" datetime="' + new Date(at).toISOString() + '" data-noi18n>' + esc(whenText(at)) + '</time>' : "";
  }
  // Text eigener Nachrichten zum Kopieren und Wiederverwenden (ctxmenu.js), wie quoteTexts bei den Antworten
  function userKey(v) { const k = hashStr(String(v)); delete H.userTexts[k]; H.userTexts[k] = String(v); cap(H.userTexts, 600); return k; }
  // Systemereignis von Claude Code (z. B. <event kind="repl-eval" ...>): reiht der Harness ein, stammt nicht vom Menschen.
  // Nur als dezente Zeile zeigen, nicht als eigene Nachricht
  function sysEvent(v) {
    const m = /^\s*<event\b([^>]*)>/.exec(String(v || ""));
    if (!m) return null;
    const attr = n => { const r = new RegExp("\\b" + n + '="([^"]*)"').exec(m[1]); return r ? r[1] : ""; };
    return { kind: attr("kind") || "event", status: attr("status") };
  }
  function sysHTML(evs, waiting) {
    const kinds = [...new Set(evs.map(e => e.kind))].join(", ");
    const label = evs.length === 1 ? T("Systemmeldung: {art}", { art: kinds }) : T("{n} Systemmeldungen: {art}", { n: evs.length, art: kinds });
    return '<div class="msg-sys" title="' + esc(evs.map(e => e.raw).join("\n")) + '"><span>' + esc(label) + (waiting ? " · " + esc(T("wartet")) : "") + '</span></div>';
  }
  // Wechsel von Modell oder Effort in Worten: "Opus, Effort mittel"; nur Effort: "Effort mittel"
  function cfgText(a, c) {
    const m = c.model ? (H.isClaude(a) ? H.aliasName(c.model) : H.engModelName(a.kind, c.model)) : "";
    const e = c.effort ? T("Effort {stufe}", { stufe: T(EFF[c.effort] || c.effort) }) : "";
    return [m, e].filter(Boolean).join(", ");
  }
  // Hinweis im Verlauf, sobald ein Wechsel wirklich übernommen ist (server/cfgnotes.ts)
  const cfgNoteHTML = (a, n) => '<div class="msg-cfg" role="status" data-noi18n><span>' + esc(n.model ? T("Modell geändert: {wahl}", { wahl: cfgText(a, n) }) : T("Effort geändert: {wahl}", { wahl: T(EFF[n.effort] || n.effort) })) + '</span>' + msgTime(n.at) + '</div>';
  // Wartender Wechsel in der Warteschlange: gerade dabei, wartend oder gescheitert
  function cfgQueuedHTML(a, q) {
    const btn = (k, l) => '<button type="button" data-' + k + '="' + esc(q.id) + '">' + l + '</button>';
    return '<div class="queued qcfg' + (q.err ? " bad" : "") + '"><div data-noi18n>' + esc(T(q.cfg.model ? "Modell wechseln: {wahl}" : "Effort wechseln: {wahl}", { wahl: q.cfg.model ? cfgText(a, q.cfg) : T(EFF[q.cfg.effort] || q.cfg.effort) })) + '</div><small>' +
      (q.applying ? '<span class="qst">Wird gerade umgestellt …</span>'
        : a.qlock ? '<span class="qst">Angehalten, wird gerade zusammengefasst</span>'
        : q.err ? '<span class="qerr" role="alert"><span>Wechsel gescheitert. Nachrichten dahinter warten, bis du entscheidest.</span> <span>' + esc(T(q.err)) + '</span></span>' + btn("qnow", "Erneut versuchen") + btn("qdel", "Verwerfen")
        : '<span class="qst">Gilt nach diesem Zug</span>' + btn("qdel", "Verwerfen")) + '</small></div>';
  }
  // Eigene Nachricht; mit Verweis auf eine frühere Antwort (Antwortknopf nachträglich gedrückt) steht der als Zitat
  // darüber, Tippen springt zur Antwort
  function userBody(v) {
    const r = splitRef(v);
    return r ? '<button type="button" class="uref" data-qjump="' + esc(r.ref) + '" title="Zur Nachricht springen">' + esc(r.ref) + '</button>' + imgHTML(r.text) : imgHTML(v);
  }
  function itemHTML(x, speakable) {
    if (x.t === "user" && sysEvent(x.v)) return sysHTML([{ ...sysEvent(x.v), raw: x.v }], false);
    if (x.t === "user") return '<div class="msg-user" data-uk="' + userKey(x.v) + '">' + userBody(x.v) + msgTime(x.at) + '</div>';
    if (x.t === "bash") {
      const tm = x.at ? esc(whenText(x.at)) : "";
      const out = [x.out || "", x.err || ""].filter(Boolean).join("\n"), n = out ? out.split("\n").length : 0;
      const body = x.out === undefined ? '<div class="bash-run">läuft …</div>'
        : !out ? '<div class="bash-run">keine Ausgabe</div>'
        : '<details class="bash-out"' + detAttr("b" + hashStr(x.cmd + "|" + (x.at || "")), n <= 8) + '><summary>' + esc(PL(n, "Ausgabe, {n} Zeile", "Ausgabe, {n} Zeilen") + (x.more ? ", " + PL(x.more, "{n} ältere ausgeblendet", "{n} ältere ausgeblendet") : "")) + '</summary>' +
          (x.out ? '<pre>' + esc(x.out) + '</pre>' : "") + (x.err ? '<pre class="err">' + esc(x.err) + '</pre>' : "") + '</details>';
      return '<div class="msg-bash"><div class="bash-cmd"><code>' + esc(x.cmd.startsWith("!") ? x.cmd : "! " + x.cmd) + '</code>' + (tm ? '<small>' + tm + '</small>' : "") + '</div>' + body + '</div>';
    }
    if (x.t === "text") {
      // Zitieren an jeder Antwort, Vorlesen an der letzten einer Runde
      const k = hashStr(x.v); delete H.quoteTexts[k]; H.quoteTexts[k] = x.v; cap(H.quoteTexts, 600);
      let btns = '<button type="button" class="speakbtn quotebtn" data-copymsg="' + k + '" title="Antwort kopieren" aria-label="Antwort kopieren" data-i18n>' + COPY_SVG + '</button>' +
        '<button type="button" class="speakbtn quotebtn" data-quote="' + k + '" title="Zitieren und antworten (markierter Teil oder ganze Antwort)" aria-label="Zitieren" data-i18n>' + H.QUOTE_SVG + '</button>';
      if (speakable && H.SPEAK) {
        delete H.speakTexts[k]; H.speakTexts[k] = x.v; cap(H.speakTexts, 600);
        btns = '<button type="button" class="speakbtn' + (H.speaking === k ? " on" : "") + '" data-speak="' + k + '" title="' + (H.speaking === k ? "Vorlesen stoppen" : "Vorlesen") + '" aria-label="Vorlesen" data-i18n>' + H.SPEAK_SVG + '</button>' + btns;
      }
      return '<div class="msg-text" data-qk="' + k + '">' + mdText(x.v) + btns + msgTime(x.at) + '</div>';
    }
    if (x.t === "compact") return '<details class="compact"' + detAttr("c" + hashStr(x.v || ""), false) + '><summary><span>' + (x.trigger === "manual" ? "Unterhaltung komprimiert" : "Unterhaltung automatisch komprimiert") + '</span><small>Zusammenfassung</small></summary><div class="msg-text">' + mdText(x.v || "") + '</div></details>';
    const tk = x.t === "tool" ? browserTool(x.k) : null;
    if (tk) {
      return '<div class="tool btool"><span class="k">' + GLOBE_SVG + esc(BROWSER_VERB[tk] || tk) + '</span><code>' + esc(x.a) + '</code>' + (x.s === "ok" ? '<span class="ok">✓</span>' : x.s === "err" ? '<span class="err">Fehler</span>' : '<span class="run">läuft</span>') +
        (H.S.browser ? '<button type="button" class="blive" data-open-browser title="Browser live ansehen">Live</button>' : "") + '</div>';
    }
    if (x.t === "tool") return '<div class="tool"><span class="k">' + esc(x.k) + '</span><code>' + esc(x.a) + '</code>' + (x.s === "ok" ? '<span class="ok">✓</span>' : x.s === "err" ? '<span class="err">Fehler</span>' : '<span class="run">läuft</span>') + '</div>';
    if (x.t === "diff") return diffHTML(x, false);
    return "";
  }
  // Diffs im Chat hängen nur an ihren Zeilen: einmal bauen und merken, sonst rechnet jedes Neuzeichnen alle
  // Wortvergleiche neu (bei ganz geladenen langen Verläufen über eine halbe Sekunde)
  const chatDiffs = new WeakMap();
  function chatDiff(x, lines) {
    let h = chatDiffs.get(x.lines);
    if (h === undefined) chatDiffs.set(x.lines, h = diffBody(lines, "unified"));
    return h;
  }
  function diffHTML(x, withComment, file) {
    // Im Chat kurz und untereinander, im Tab Änderungen vollständig in der gewählten Ansicht
    const lines = withComment ? x.lines : x.lines.slice(0, 40), more = (x.more || 0) + x.lines.length - lines.length;
    return '<div class="diff"><div class="h"><span class="k" style="font-weight:600">' + (/^@@ -0,0 /.test(x.lines[0] || "") ? "Neu" : "Bearbeitet") + '</span><code>' + esc(home(x.f)) + '</code><span class="add">+' + x.add + '</span><span class="del">−' + x.del + '</span>' + (withComment ? '<button type="button" data-comment="' + esc(home(x.f)) + '">Kommentieren</button>' : "") + '</div>' +
      (withComment ? diffBody(lines, diffMode(), file) : chatDiff(x, lines)) + (more > 0 ? '<div class="hint gdpad">' + esc(PL(more, "… und {n} weitere Zeile", "… und {n} weitere Zeilen")) + '</div>' : "") + '</div>';
  }
  // Diff-Ansicht: "split" (vorher links, nachher rechts) oder "unified" (untereinander). Ohne Wahl: breit nebeneinander.
  const diffMode = () => store.get("diffMode", null) || (innerWidth >= 900 ? "split" : "unified");
  // Unified-Diff (git oder Sitzung) in Zeilen zerlegen: Abschnitt, Kontext, Änderung (gelöschte und neue Zeile paarweise)
  function diffRows(lines) {
    const rows = []; let o = null, n = null, del = [], add = [];
    const flush = () => { for (let i = 0; i < Math.max(del.length, add.length); i++) rows.push({ t: "c", l: del[i] || null, r: add[i] || null }); del = []; add = []; };
    for (const l of lines) {
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(l);
      if (h) { flush(); o = +h[1]; n = +h[2]; rows.push({ t: "h", v: h[3].trim() }); continue; }
      if (l.startsWith("\\")) continue;
      if (l[0] === "-") { del.push({ n: o != null ? o++ : null, v: l.slice(1) }); continue; }
      if (l[0] === "+") { add.push({ n: n != null ? n++ : null, v: l.slice(1) }); continue; }
      flush(); rows.push({ t: "s", l: { n: o != null ? o++ : null, v: l.slice(1) }, r: { n: n != null ? n++ : null, v: l.slice(1) } });
    }
    flush(); return rows;
  }
  // Geänderte Wörter markieren (LCS über Wörter, Leerraum und Zeichen); bei kaum Gemeinsamkeit bleibt die Zeile ohne Markierung
  function wordDiff(a, b) {
    const ta = a.match(/\w+|\s+|[^\w\s]/g) || [], tb = b.match(/\w+|\s+|[^\w\s]/g) || [], m = ta.length, n = tb.length;
    if (!m || !n || m * n > 60000) return [esc(a), esc(b)];
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = ta[i] === tb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    if (dp[0][0] * 3 < Math.max(m, n)) return [esc(a), esc(b)];
    let i = 0, j = 0, A = "", B = "";
    while (i < m || j < n) {
      if (i < m && j < n && ta[i] === tb[j]) { A += esc(ta[i++]); B += esc(tb[j++]); }
      else if (j >= n || (i < m && dp[i + 1][j] >= dp[i][j + 1])) A += "<mark>" + esc(ta[i++]) + "</mark>";
      else B += "<mark>" + esc(tb[j++]) + "</mark>";
    }
    return [A.replace(/<\/mark><mark>/g, ""), B.replace(/<\/mark><mark>/g, "")];
  }
  // file: Pfad für Zeilenkommentare (Review); ohne file sind die Zeilen nicht antippbar
  function diffBody(lines, mode, file) {
    const rows = diffRows(lines), num = v => v == null ? "" : String(v);
    if (!rows.length) return "";
    const pair = r => r.l && r.r ? wordDiff(r.l.v, r.r.v) : [r.l ? esc(r.l.v) : "", r.r ? esc(r.r.v) : ""];
    // Review: Zeile antippbar machen (Art, Nummer, Inhalt) und vorhandene Kommentare darunter zeigen
    const cms = file ? reviewOf(state.agent).filter(c => c.f === file) : [];
    const hit = (k, x) => x ? cms.filter(c => c.k === k && c.n === x.n && c.line === x.v) : [];
    const rv = (k, x, extra) => file && x ? ' data-rvk="' + k + '" data-rvn="' + esc(num(x.n)) + '" data-rvl="' + esc(x.v) + '" data-rvf="' + esc(file) + '"' + (hit(k, x).length ? ' class="' + (extra ? extra + " " : "") + 'rvon"' : extra ? ' class="' + extra + '"' : "") : extra ? ' class="' + extra + '"' : "";
    const cmRows = (list, span) => list.map(c => '<tr class="rvc"><td colspan="' + span + '">' + (c.by && H.zmTag ? '<span class="rvby">' + esc(H.zmTag(c)) + '</span>' : "") + '<span class="rvt" data-noi18n>' + esc(c.text) + '</span><button type="button" class="rvdel" data-rvdel="' + esc(c.id) + '" data-i18n title="Kommentar löschen" aria-label="Kommentar löschen">×</button></td></tr>').join("");
    let h = "";
    if (mode === "split") {
      for (const r of rows) {
        if (r.t === "h") { h += '<tr class="hk"><td colspan="4">' + (r.v ? esc(r.v) : "⋯") + '</td></tr>'; continue; }
        if (r.t === "s") { h += '<tr' + rv(" ", r.r) + '><td class="ln">' + num(r.l.n) + '</td><td>' + esc(r.l.v) + '</td><td class="ln">' + num(r.r.n) + '</td><td>' + esc(r.r.v) + '</td></tr>' + cmRows(hit(" ", r.r), 4); continue; }
        const [A, B] = pair(r), cl = r.l ? "m" : "e", cr = r.r ? "p" : "e";
        h += '<tr><td' + rv("-", r.l, "ln " + cl) + '>' + (r.l ? num(r.l.n) : "") + '</td><td' + rv("-", r.l, cl) + '>' + A + '</td><td' + rv("+", r.r, "ln " + cr) + '>' + (r.r ? num(r.r.n) : "") + '</td><td' + rv("+", r.r, cr) + '>' + B + '</td></tr>' +
          cmRows(hit("-", r.l).concat(hit("+", r.r)), 4);
      }
      return '<div class="dwrap"><table class="dt split"><colgroup><col class="lnc"><col><col class="lnc"><col></colgroup>' + h + '</table></div>';
    }
    // Untereinander: je Änderungsblock erst alle alten, dann alle neuen Zeilen, Wortmarkierung über die Paare
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      if (r.t === "h") { h += '<tr class="hk"><td colspan="3">' + (r.v ? esc(r.v) : "⋯") + '</td></tr>'; continue; }
      if (r.t === "s") { h += '<tr' + rv(" ", r.r) + '><td class="ln">' + num(r.l.n) + '</td><td class="ln">' + num(r.r.n) + '</td><td> ' + esc(r.l.v) + '</td></tr>' + cmRows(hit(" ", r.r), 3); continue; }
      const blk = []; while (k < rows.length && rows[k].t === "c") blk.push(rows[k++]); k--;
      const ps = blk.map(pair);
      blk.forEach((b, i) => { if (b.l) h += '<tr' + rv("-", b.l) + '><td class="ln m">' + num(b.l.n) + '</td><td class="ln m"></td><td class="m">-' + ps[i][0] + '</td></tr>' + cmRows(hit("-", b.l), 3); });
      blk.forEach((b, i) => { if (b.r) h += '<tr' + rv("+", b.r) + '><td class="ln p"></td><td class="ln p">' + num(b.r.n) + '</td><td class="p">+' + ps[i][1] + '</td></tr>' + cmRows(hit("+", b.r), 3); });
    }
    return '<div class="dwrap"><table class="dt uni"><colgroup><col class="lnc"><col class="lnc"><col></colgroup>' + h + '</table></div>';
  }
  // Tipp des Plugins "You should know": Text, Erklärung zum Aufklappen, Knöpfe wie im Terminal (1, 2, 0 ...)
  // Von einem Plugin verworfene Nachricht (cache-tax bei kaltem Cache): Claude Code behält den Text nicht, die App schon
  function dropHTML(x) {
    return '<div class="tipcard dropcard"><div class="tiph"><span class="spark">⏸</span>' + esc(x.title) + '</div>' +
      (x.msg ? '<div class="dropq" data-noi18n>' + esc(x.msg) + '</div>' : "") + '<div class="tipt">' + esc(x.text) + '</div>' +
      (x.msg ? '<div class="btnrow"><button type="button" class="btn primary" data-dropsend>Trotzdem senden' + (x.cost ? " (≈ " + esc(x.cost) + ")" : "") + '</button><button type="button" class="btn" data-dropno>Nicht senden</button></div>'
        : '<div class="hint">Die Nachricht wurde im Terminal getippt oder ist der App nicht mehr bekannt. Schreib sie nochmal und sende, dann geht sie durch.</div><div class="btnrow"><button type="button" class="btn" data-dropno>Ausblenden</button></div>') + '</div>';
  }
  const TIP_LABEL = { "Learn more": "Mehr erfahren", "Knew this already": "Wusste ich schon", "Dismiss": "Ausblenden", "Understood": "Verstanden", "Chat in main session": "Im Chat besprechen" };
  const tipOpen = {};
  function tipHTML(t) {
    const a = byId(state.agent) || { id: "" }, opts = t.options || [];
    // "Wusste ich schon" bzw. "Verstanden" blendet den Tipp schon aus, "Ausblenden" daneben wäre doppelt
    const ack = opts.some(o => /^(Knew this already|Understood)$/i.test(o.label));
    const ex = t.explanation ? t.explanation.split("\n").map(l => l.trim()).filter(Boolean).map(l => /^[*-]\s+/.test(l) ? "<li>" + md(l.replace(/^[*-]\s+/, "")) + "</li>" : "<p>" + md(l) + "</p>").join("").replace(/(<li>.*?<\/li>)+/gs, m => "<ul>" + m + "</ul>") : "";
    return '<div class="tipcard"><div class="tiph"><span class="spark">✦</span>' + (t.tag ? '<span data-noi18n>' + esc(t.tag) + '</span>' : "Hinweis") + '</div><div class="tipt" data-noi18n>' + md(t.line) + '</div>' +
      (ex ? '<details class="tipx"' + (tipOpen[a.id] ? " open" : "") + ' data-tipx="' + esc(a.id) + '"><summary>Erklärung</summary><div data-noi18n>' + ex + '</div></details>' : "") +
      (opts.length ? '<div class="btnrow">' + opts.filter(o => !(ex && /^Learn more$/i.test(o.label)) && !(ack && /^Dismiss$/i.test(o.label))).map((o, i) => '<button type="button" class="btn' + (i === 0 ? " primary" : "") + '" data-tipkey="' + esc(o.key) + '">' + esc(TIP_LABEL[o.label] || o.label) + '</button>').join("") +
        // "Mehr erfahren" entfällt, wenn die Erklärung schon aufklappbar ist. Besprechen geht immer.
        (opts.some(o => /^Chat in main session$/i.test(o.label)) ? "" : '<button type="button" class="btn" data-tipchat>Im Chat besprechen</button>') + '</div>'
        : '<div class="hint">Lade Auswahl …</div>') + '</div>';
  }
  // MCP-Anmeldung: Link öffnen, bestätigen, danach die Adresse aus der Adresszeile hier einfügen
  function authHTML(au) {
    const href = webUrl(au.url) ? webUrl(au.url) : "#";
    return '<div class="perm authcard"><div class="q"><span data-noi18n>' + esc(T("{server} anmelden", { server: au.server })) + '</span><small>MCP-Dienst braucht eine Anmeldung im Browser</small></div>' +
      '<div class="opts"><a class="btn primary" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">Anmeldung öffnen</a></div>' +
      (au.paste ? '<ol class="authsteps"><li>Oben auf „Anmeldung öffnen“ tippen und den Zugriff bestätigen.</li><li>Danach zeigt der Browser eine Fehlerseite (localhost). Das ist normal.</li><li>Die komplette Adresse aus der Adresszeile kopieren, unten ins Eingabefeld einfügen und senden.</li></ol>' : '<div class="hint">Nach dem Bestätigen im Browser geht es hier von selbst weiter.</div>') +
      '<div class="btnrow"><button type="button" class="btn ghost" data-authcancel>Anmeldung abbrechen</button></div></div>';
  }
  // Offenes Menü im Terminal (z. B. /mcp): Inhalt zeigen und mit Tasten bedienen
  function panelHTML(p) {
    // Brief von Claude Code (z. B. Jahresgruß): nichts auszuwählen, nur umdrehen oder schließen
    if (p.letter) return '<div class="perm panelcard"><div class="q">Brief von Claude Code<small>Auf der Rückseite ist etwas angehängt</small></div><pre data-noi18n>' + esc(p.text) + '</pre>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-pkey="enter">Umdrehen</button><button type="button" class="btn" data-pkey="esc">Schließen</button></div></div>';
    const K = [["left", "←"], ["up", "↑"], ["down", "↓"], ["right", "→"], ["enter", "Enter"], ["tab", "Tab"], ["esc", "Esc"]];
    return '<div class="perm panelcard"><div class="q">' + (p.codex ? "Codex wartet auf eine Eingabe" : "Menü im Terminal") + '<small' + (p.footer ? " data-noi18n" : "") + '>' + esc(p.footer || "Mit den Pfeiltasten bedienen, Esc schließt") + '</small></div><pre>' + esc(p.text) + '</pre>' +
      '<div class="panelreport"><span>' + (p.unknown ? "Wird das nicht richtig dargestellt? Die App kennt diese Ansicht noch nicht." : "Sieht das falsch aus oder gehört hier keine Karte hin? Dann melde die Ansicht.") + '</span><button type="button" class="btn" data-panelreport>Melden</button></div>' +
      '<div class="btnrow">' + K.map(([k, l]) => '<button type="button" class="btn" data-pkey="' + k + '">' + l + '</button>').join("") + '</div></div>';
  }
  // Countdown "wird automatisch abgelehnt": Ende einmal je Dialog merken, die Uhr läuft dann lokal, ohne neu zu zeichnen
  const autoEnd = {};
  const mmss = s => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  function autoBlockHTML(d) {
    if (d.autoBlock == null) return "";
    const end = autoEnd[d.hash] || (autoEnd[d.hash] = Date.now() + d.autoBlock * 1000);
    cap(autoEnd, 100);
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    const [pre, post] = T("⚠ Wird in {zeit} automatisch abgelehnt").split("{zeit}");
    return '<div class="autoblock" data-noi18n>' + esc(pre) + '<span class="cd" data-end="' + Number(end) + '">' + mmss(left) + '</span>' + esc(post || "") + '</div>';
  }
  function dialogHTML(d, a) {
    if (d.kind === "trust") {
      // Claude: "No, exit" steht oben, Codex: "Trust and continue" steht oben
      const yes = (d.options || []).findIndex(o => /^(Yes, I trust|Trust and continue)/.test(o)) === 0 ? 1 : 2;
      // Erster Start in einem Ordner: der Agent fragt, ob er dem Ordner vertrauen darf
      return '<div class="perm trust"><div class="q">Diesem Ordner vertrauen?<small data-noi18n>' + esc(T("{agent} darf hier Dateien lesen, ändern und Befehle ausführen", { agent: kindName(a) })) + '</small></div>' + (d.detail ? '<code>' + esc(d.detail) + '</code>' : "") +
        '<div class="opts"><button type="button" class="primary" data-opt="' + yes + '" data-hash="' + esc(d.hash) + '">Ja, vertrauen</button><button type="button" data-opt="' + (3 - yes) + '" data-hash="' + esc(d.hash) + '">Nein, beenden</button></div></div>';
    }
    if (d.kind === "question") {
      // Mehrfachauswahl: Freitext-Zeile nur verstecken, solange dort noch kein eigener Text steht
      const hideFree = i => i + 1 === d.freeText && (!d.multi || /^Type (something\.?|your own answer)$/i.test(d.options[i]));
      const opts = d.options.map((o, i) => ({ o, i, desc: (d.descs || [])[i] || "" })).filter(x => !hideFree(x.i));
      // Mehrere Teilfragen: Fortschritt und Reiter (beantwortete abgehakt), statt der rohen Reiterzeile aus dem Terminal
      const tabs = d.tabs && d.tabs.length > 1
        ? '<div class="qstep">' + esc(T("Frage {n} von {m}", { n: d.step + 1, m: d.tabs.length })) + '</div>' + (d.tabs.every(t => /^\d+$/.test(t.label)) ? "" : '<div class="qtabs" data-noi18n>' + d.tabs.map((t, i) => '<span class="' + (i === d.step ? "cur" : t.done ? "done" : "") + '">' + (t.done && i !== d.step ? "✓ " : "") + esc(t.label) + '</span>').join("") + '</div>')
        : "";
      // Titel zusätzlich zum Reiter nur, wenn er etwas anderes sagt (Codex: "MCP server · Enter a number")
      const showTitle = d.title && (!tabs || d.title !== ((d.tabs || [])[d.step] || {}).label);
      return '<div class="perm ask-q">' + tabs + '<div class="q">' + (d.question ? '<span data-noi18n>' + esc(d.question) + '</span>' : "Frage") + (showTitle ? '<small data-noi18n>' + esc(d.title) + '</small>' : "") + '</div>' +
        '<div class="opts' + (d.multi ? ' multi' : "") + '">' + opts.map(x => {
          const box = d.multi && d.checked && x.i + 1 <= (d.submitAt || d.options.length);
          const on = box && d.checked[x.i];
          return '<button type="button" class="' + (on ? "on" : "") + '" data-opt="' + (x.i + 1) + '" data-hash="' + esc(d.hash) + '"' + (box ? ' aria-pressed="' + on + '"' : "") + '><kbd>' + (box ? (on ? "☑" : "☐") : x.i + 1) + '</kbd><span class="ot" data-noi18n>' + esc(d.input ? T(x.o) : x.o) + (x.desc ? '<small>' + esc(x.desc) + '</small>' : "") + '</span></button>';
        }).join("") + '</div>' +
        (d.multi ? '<div class="opts"><button type="button" class="primary" data-opt="submit" data-hash="' + esc(d.hash) + '">' + (d.tabs && d.step < d.tabs.length - 1 ? "Weiter zur nächsten Frage" : "Auswahl absenden") + '</button></div>' : "") +
        (d.input ? '<div class="hint">Antwort unten ins Eingabefeld schreiben und senden.</div>' : d.freeText ? '<div class="hint">' + (d.multi ? "Mehrere antippen, dann absenden. Eigene Antwort unten ins Eingabefeld schreiben und senden, sie wird mit angehakt." : "Oder eigene Antwort unten ins Eingabefeld schreiben und senden.") + '</div>' : "") + '</div>';
    }
    return '<div class="perm"><div class="q">' + (d.question ? '<span data-noi18n>' + esc(d.question) + '</span>' : "Freigabe nötig") + (d.title ? '<small data-noi18n>' + esc(d.title) + '</small>' : "") + '</div>' + (d.detail ? '<code>' + esc(d.detail) + '</code>' : "") + autoBlockHTML(d) +
      '<div class="opts">' + d.options.map((o, i) => {
        const desc = (d.descs || [])[i] || "";
        // Option, die eine Freigabe-Regel anlegt: hervorheben und sagen, wie lange sie gilt
        const al = d.always && d.always.n === i + 1 ? d.always : null;
        const tag = al ? '<em class="always">' + esc(T(al.scope === "persist" ? "Immer erlauben: fragt hierfür nicht mehr" : "Gilt nur für diese Sitzung")) + '</em>' : "";
        return '<button type="button"' + (al ? ' class="always"' : "") + ' data-opt="' + (i + 1) + '" data-hash="' + esc(d.hash) + '"><kbd>' + (i + 1) + '</kbd><span class="ot" data-noi18n>' + esc(o) + (desc ? '<small>' + esc(desc) + '</small>' : "") + tag + '</span></button>';
      }).join("") + '</div></div>';
  }
  function fmtDur(s) {
    s = Math.max(0, Math.floor(s));
    if (s < 60) return T("{s} s", { s });
    if (s < 3600) return T("{m} Min {s} s", { m: Math.floor(s / 60), s: s % 60 });
    return T("{h} Std {m} Min", { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
  }
  // Laufende Runde: seit wann, wie viele Tokens, was Claude gerade tut (aus der Statuszeile im Terminal)
  function thinkingHTML(a, F) {
    const sp = F.spinner;
    const start = F.startAt || a.since || Date.now();
    const bits = [];
    if (sp && sp.tokens) bits.push(esc(T("{n} Tokens", { n: I18N.lang === "de" ? String(sp.tokens).replace(".", ",") : String(sp.tokens) })));
    if (sp && sp.note) { const th = /^thought for (\d+)s$/.exec(sp.note); bits.push(esc(sp.note === "thinking" ? T("denkt nach") : th ? T("hat {n} s nachgedacht", { n: Number(th[1]) }) : sp.note)); }
    const [pre, post] = T("Arbeitet seit {dauer}").split("{dauer}");
    return '<div class="thinking" data-noi18n><i></i><i></i><i></i><span>' + esc(pre) + '<span class="dur" data-start="' + Number(start) + '">' + fmtDur((Date.now() - start) / 1000) + '</span>' + esc(post || "") + '</span>' +
      (bits.length ? '<small>' + bits.join(" · ") + '</small>' : "") +
      (usesBrowser(a) && H.S.browser ? '<button type="button" class="btn blivebtn" data-open-browser>' + GLOBE_SVG + esc(T("Browser live ansehen")) + '</button>' : "") + '</div>';
  }
  // Neue Claude-Sitzung ohne Nachricht: Startkarte statt des rohen Terminals (das bleibt im Tab Terminal)
  function welcomeHTML(a) {
    const w = a.welcome;
    return '<div class="welcomecard">' +
      '<b data-noi18n>' + esc(a.project) + '</b><small data-noi18n>' + esc(home(a.cwd)) + '</small>' +
      '<div class="wmeta"><span data-noi18n>' + esc(w.model) + '</span>' + (w.effort ? '<span>' + esc(EFF[w.effort] || w.effort) + '</span>' : "") + '<span>' + esc((MODE[a.mode] || MODE.default).s) + '</span></div>' +
      '<p data-noi18n>' + esc(T("Bereit. Schreib die erste Nachricht, dann legt {agent} los.", { agent: kindName(a) })) + '</p>' +
      '<small class="wver" data-noi18n>' + esc(H.KIND_CHIP[a.kind] || "Claude Code") + ' ' + esc(w.version) + (w.plan ? ' · ' + esc(w.plan) : "") + '</small></div>';
  }
  // Schnellantwort: endet die letzte Antwort mit einer Ja/Nein-Frage ("Soll ich …?"), Knöpfe Ja und Nein darunter
  const YESNO = /^(soll|sollen|möchtest|willst|darf|dürfen|kann|können|passt|ist|sind|machen|mache|nehme|nehmen|lege|legen|starte|starten|baue|bauen|räume|übernehme|wollen|magst|hast|habe|gibt|klingt)\b/i;
  function quickQuestion(v) {
    const lines = String(v || "").trim().split("\n").map(l => l.trim()).filter(Boolean);
    const last = (lines[lines.length - 1] || "").replace(/[*_`]/g, "");
    if (!/\?$/.test(last) || last.length > 240) return null;
    const q = last.split(/(?<=[.!:])\s+/).pop();
    return YESNO.test(q) ? q : null;
  }
  // opts: [{label, text}] aus dem antworten-Block der Antwort; sonst Ja/Nein mit der Frage als Zusammenhang
  // used: Texte der schon gedrückten Knöpfe (markiert). ref: Verweis auf die Nachricht, wenn danach schon etwas kam;
  // ein später gedrückter Knopf schickt seinen Text dann mit diesem Verweis (withRef)
  function quickHTML(opts, used, ref) {
    return '<div class="quick"' + (ref ? ' data-qref="' + esc(ref) + '"' : "") + ' data-noi18n>' + opts.map((o, i) => {
      const on = !!(used && used.has(o.text));
      return '<button type="button" class="btn' + (on ? " picked" : i === 0 && !ref && !(used && used.size) ? " primary" : "") + '" aria-pressed="' + on + '" data-quick="' + esc(o.text) + '" data-qlabel="' + esc(o.label) + '" title="' + esc(o.text) + '">' + esc(o.label) + '</button>';
    }).join("") + '</div>';
  }
  // Verweis auf eine frühere Antwort: ihre letzte Zeile (meist die Frage), gekürzt, als Zitat vor der Nachricht
  function qref(v) {
    const ls = String(v || "").split("\n").map(l => l.replace(/[*_`#>]/g, "").trim()).filter(Boolean);
    let s = ls[ls.length - 1] || "";
    if (s.length > 120) { const c = s.slice(0, 110), sp = c.search(/\s\S*$/); s = (sp > 60 ? c.slice(0, sp) : c) + " …"; }
    return s;
  }
  const refMarked = (ref, text) => H.marked("> ", { n: "zitat", x: ref }, "\n\n" + text);
  const withRef = (ref, text) => refMarked(ref, text).text;
  function splitRef(v) { const m = /^> ([^\n]+)\n\n([\s\S]+)$/.exec(String(v || "").trim()); return m ? { ref: m[1].trim(), text: m[2].trim() } : null; }
  // Knöpfe einer Antwort mit Markierung: gedrückt ist, was die nächste eigene Nachricht genau sagt oder eine spätere
  // mit Verweis auf genau diese Antwort
  function quickFor(x, later) {
    const ref = qref(x.v), used = new Set(), texts = new Set(x.opts.map(o => o.text));
    later.forEach((v, j) => {
      const s = String(v || "").trim(), r = splitRef(s);
      if (j === 0 && texts.has(s)) used.add(s);
      if (r && r.ref === ref && texts.has(r.text)) used.add(r.text);
    });
    if (ref) { delete H.qrefKeys[ref]; H.qrefKeys[ref] = hashStr(x.v); cap(H.qrefKeys, 300); }
    return quickHTML(x.opts, used, later.length ? ref : "");
  }
  const yesNo = q => [{ label: T("Ja"), text: T("Ja (zu: „{q}“)", { q }) }, { label: T("Nein"), text: T("Nein (zu: „{q}“)", { q }) }];
  // Verlauf als Liste von Stücken (je eine Nachricht, Gruppe, Karte): renderMain gleicht sie einzeln ab, so wird bei
  // neuen Einträgen nur Neues eingelesen
  function feedParts(a) {
    const F = feeds[a.id];
    // Vorhaben (vorhaben.js): Stand bzw. Zeile "Teil von" über dem Verlauf, ein Plan zur Freigabe am Ende
    const vh = H.vorhabenParts ? H.vorhabenParts(a) : { top: [], end: [] };
    if (!F) return [...vh.top, '<div class="loading">Lade Verlauf …</div>', ...vh.end];
    const h = [...vh.top];
    // Der Server schickt nur das Ende des Verlaufs; ältere Einträge per Knopf oder beim Hochscrollen (nav.js, loadOlder)
    if (F.more) h.push('<div class="feedmore"><button type="button" class="btn" data-feedmore' + (H.olderBusy ? ' disabled>Lade …' : '>Ältere Nachrichten laden') + '</button></div>');
    let grp = [];
    const seenGk = {};
    const flush = (live) => {
      if (!grp.length) return;
      if (grp.length === 1) { h.push(itemHTML(grp[0])); grp = []; return; }
      const run = live || grp.some(x => x.s === "run");
      const nd = grp.filter(x => x.t === "diff").length;
      const g0 = grp[0], gk = "w" + hashStr([g0.t, g0.k, g0.a, g0.f].join("|")), gn = (seenGk[gk] = (seenGk[gk] || 0) + 1);
      h.push('<details class="work"' + detAttr(gk + "." + gn, run) + '><summary><b>' + (run ? "Arbeitet gerade" : "Hat gearbeitet") + '</b>' + esc(PL(grp.length, "{n} Schritt", "{n} Schritte") + (nd ? " · " + PL(nd, "{n} Datei geändert", "{n} Dateien geändert") : "")) + CHEV + '</summary><div>' + grp.map(itemHTML).join("") + '</div></details>');
      grp = [];
    };
    if (!F.feed.length && a.welcome) h.push(welcomeHTML(a));
    else if (!F.feed.length && F.screen) h.push('<div class="screenfeed">' + esc(F.screen) + '</div>');
    if (!F.feed.length && !F.screen) h.push('<div class="empty">Noch kein Verlauf. Schreib die erste Nachricht.</div>');
    // Vorlese-Knopf an der letzten Antwort jeder Runde (danach kommt deine nächste Nachricht oder nichts mehr)
    const endsTurn = i => { for (let j = i + 1; j < F.feed.length; j++) { const t = F.feed[j].t; if (t === "user" || t === "compact") return true; if (t === "text") return false; } return a.status !== "working"; };
    // Eigene Nachrichten nach jeder Stelle (Verlauf, dann wartende und eingereihte) für die Markierung der Antwortknöpfe
    const pendU = [...(F.pending || []).filter(v => !sysEvent(v)), ...(a.queue || []).filter(q => !q.cfg).map(q => q.text)];
    const users = F.feed.map((x, i) => (x.t === "user" && !sysEvent(x.v) ? i : -1)).filter(i => i >= 0);
    const laterUsers = i => [...users.filter(j => j > i).map(j => F.feed[j].v), ...pendU];
    const last = F.feed.length - 1, live = a.status === "working" && !F.turnDone;
    // Hinweise zu Modell und Effort nach ihrer Zeit vor den nächsten späteren Eintrag. Liegt einer vor dem geladenen Teil
    // des Verlaufs, erscheint er erst mit den älteren Nachrichten.
    const first = F.feed.find(x => x.at), notes = (F.cfgnotes || []).filter(n => !(F.more && first && n.at < first.at));
    const notesTo = at => { while (notes.length && notes[0].at < at) { flush(); h.push(cfgNoteHTML(a, notes.shift())); } };
    F.feed.forEach((x, i) => {
      if (x.at) notesTo(x.at);
      if (x.t === "tool" || x.t === "diff") { grp.push(x); return; }
      flush(); h.push(itemHTML(x, x.t === "text" && endsTurn(i)));
      // Antwortknöpfe bleiben an ihrer Antwort stehen, nur an der gerade entstehenden noch nicht
      if (x.t === "text" && x.opts && x.opts.length && !(i === last && live)) h.push(quickFor(x, laterUsers(i)));
    });
    // Die letzte Gruppe gehört zur laufenden Runde, auch wenn gerade kein Werkzeug läuft (Claude denkt zwischen zwei Schritten)
    flush(a.status === "working" && F.feed.length && (F.feed[F.feed.length - 1].t === "tool" || F.feed[F.feed.length - 1].t === "diff"));
    notesTo(Infinity);
    if (a.status === "working") h.push(thinkingHTML(a, F) + (H.watchChat ? H.watchChat(a) : ""));
    const lastIt = F.feed[F.feed.length - 1];
    if (lastIt && lastIt.t === "text" && (a.status !== "working" || F.turnDone) && a.status !== "blocked" && !(F.pending || []).length && !(a.queue || []).length) {
      if (!(lastIt.opts && lastIt.opts.length)) { const q = quickQuestion(lastIt.v); if (q) h.push(quickHTML(yesNo(q))); }
    }
    // Während der Arbeit geschickt: Claude Code hat sie eingereiht und nimmt sie nach dem laufenden Schritt auf
    const pendEv = (F.pending || []).filter(v => sysEvent(v)).map(v => ({ ...sysEvent(v), raw: v }));
    if (pendEv.length) h.push(sysHTML(pendEv, true));
    (F.pending || []).filter(v => !sysEvent(v)).forEach(v => { h.push('<div class="msg-user pending" data-uk="' + userKey(v) + '">' + userBody(v) + '<small data-i18n>' + esc(T("wartet, {agent} liest sie nach dem laufenden Schritt", { agent: kindName(a) })) + '</small></div>'); });
    if (a.status === "blocked" && a.dialog) h.push(dialogHTML(a.dialog, a));
    if (F.auth) h.push(authHTML(F.auth));
    if (F.panel) h.push(panelHTML(F.panel));
    if (F.tip) h.push(tipHTML(F.tip));
    if (F.dropped && a.status !== "working") h.push(dropHTML(F.dropped));
    // Plan des Leitagents zur Freigabe: bei den anderen Entscheidungskarten, dort öffnet der Chat
    h.push(...vh.end);
    if (a.budget && a.budget.hit && H.budgetCard) h.push(H.budgetCard(a));
    // Neue Kommentare zum PR (prkommentare.js)
    const prc = H.prcCardHTML ? H.prcCardHTML(a) : ""; if (prc) h.push(prc);
    h.push((a.queue || []).map((q, i, all) => q.cfg ? cfgQueuedHTML(a, q) : '<div class="queued"><div data-noi18n>' + esc(q.text) + '</div><small>' + (q.moving ? esc(T("Wird an einen neuen Chat übergeben …")) + '</small></div>' : a.qlock ? esc(T("Angehalten, wird gerade zusammengefasst")) + '</small></div>' : (q.err ? '<span class="qerr" role="alert"><span>' + esc(T("Übergabe an neuen Chat gescheitert, Nachricht angehalten.")) + '</span> <span>' + esc(T(q.err)) + '</span></span>' : '<span class="qst">' + esc(all.slice(0, i).some(x => x.cfg && x.err) ? T("Wartet auf den gescheiterten Wechsel davor") : q.at ? T("Wird um {zeit} gesendet", { zeit: whenShort(q.at) }) : T("Wird nach diesem Zug gesendet")) + '</span>') + '<button type="button" data-qnow="' + esc(q.id) + '">Jetzt senden</button><button type="button" data-qmove="' + esc(q.id) + '">In neuen Chat</button><button type="button" data-qdel="' + esc(q.id) + '">Verwerfen</button></small></div>')).join("") + (H.qmBtnHTML ? H.qmBtnHTML(a) : ""));
    return h;
  }
  function changesHTML(a) {
    const d = H.changes[a.id];
    const dm = diffMode();
    let h = '<div class="changes' + (dm === "split" ? " wide" : "") + '"><div class="segw dmode"><button type="button" data-diffmode="split" aria-pressed="' + (dm === "split") + '">Nebeneinander</button><button type="button" data-diffmode="unified" aria-pressed="' + (dm === "unified") + '">Untereinander</button></div>' + (H.zmHTML ? H.zmHTML(a) : "") + reviewBarHTML(a) + (H.prcCardHTML ? H.prcCardHTML(a) : "") + gitHTML(a) + '<div class="gsec">In dieser Sitzung</div>';
    if (!d) return h + '<div class="loading">Lade …</div></div>';
    if (d.error) h += '<div class="hint" role="alert" data-noi18n>' + esc(T("Änderungen nicht geladen: {fehler}", { fehler: I18N.tr(d.error) })) + '</div><div class="btnrow"><button type="button" class="btn" data-changes-reload>Neu laden</button></div>';
    if (d.error && !d.length) return h + '</div>';
    if (!d.length) return h + '<div class="empty">Seit Beginn der Sitzung hat dieser Agent keine Dateien geändert.</div></div>';
    const add = d.reduce((n, x) => n + x.add, 0), del = d.reduce((n, x) => n + x.del, 0);
    return h + '<div class="sum"><b>' + esc(PL(d.length, "{n} Datei", "{n} Dateien")) + '</b><span style="color:var(--done);font-weight:600">+' + add + '</span><span style="color:#d14343;font-weight:600">−' + del + '</span><span class="hint">Bearbeitungen dieses Agents, nur lesen</span></div>' +
      d.map(x => diffHTML(x, true, relPath(a, x.f))).join("") + '</div>';
  }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { diffMode, imgs, mmss, qrefKeys: {}, pathsMarked, refMarked, sysEvent, tipOpen, uploading, withRef });
})();
