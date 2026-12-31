// herdr App, Teil feedtools.js. Rund um den Chat: Verlauf teilen, Vorschau, Zusammenfassung, Suche im Verlauf, Vorlesen, Zitieren.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, act, ago, API, byId, CHEV, engModelName, esc, feat, feeds, hasAi, home, isClaude, kindName, modelName,
    paneHome, PL, relPath, renderList, state, store, T, toast, waitMs, wake } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const closeSheet = (...a) => H.closeSheet(...a);
  const confirmSheet = (...a) => H.confirmSheet(...a);
  const isListTab = (...a) => H.isListTab(...a);
  const loadFeed = (...a) => H.loadFeed(...a);
  const openAgent = (...a) => H.openAgent(...a);
  const refreshState = (...a) => H.refreshState(...a);
  const renderMain = (...a) => H.renderMain(...a);
  const usd = (...a) => H.usd(...a);
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ appVoice, autoSpeak, get brief() { return brief; }, set brief(v) { brief = v; }, briefHTML, briefSummarize,
    get briefT() { return briefT; }, set briefT(v) { briefT = v; }, chatMarkdown, closePreview, gitPrompt, loadBrief,
    openHit, openPreview, openSession, previewBtns, previewLogin, previewSignin, promptAgent, quoteInto, runSearch, speak,
    get speaking() { return speaking; }, set speaking(v) { speaking = v; }, stopSpeak, tsearchHTML });
  // Verlauf als Markdown (kopieren, teilen): Kopf mit Projekt, Agent und Datum, dann die Nachrichten im Wechsel,
  // Werkzeuge, Befehle und Dateiänderungen knapp als Zeile
  const chatTitle = a => a.project + (a.title && a.title !== a.project ? ": " + a.title : "");
  // Naheliegende Geheimnisse maskieren, bevor der Verlauf das Gerät verlässt (dieselben Regeln wie redact() in server/bugreport.ts;
  // Werte nach token= u. Ä. enden zusätzlich am &, damit der Rest einer URL lesbar bleibt)
  const SECRET_RULES = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "<privater-schlüssel>"],
    [/\bsk-ant-[\w-]{10,}/g, "<schlüssel>"],
    [/\bsk-[A-Za-z0-9_-]{20,}/g, "<schlüssel>"],
    [/\bgsk_[A-Za-z0-9]{10,}/g, "<schlüssel>"],
    [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, "<schlüssel>"],
    [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "<schlüssel>"],
    [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "<schlüssel>"],
    [/\bAKIA[0-9A-Z]{16}\b/g, "<schlüssel>"],
    [/\bAIza[0-9A-Za-z_-]{30,}/g, "<schlüssel>"],
    [/\b\d{6,12}:AA[A-Za-z0-9_-]{30,}/g, "<telegram-token>"],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "<jwt>"],
    [/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, "$1 <geheim>"],
    [/\b(Authorization["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic|token)\s)[^\s"',;<]{6,}/gi, "$1<geheim>"],
    [/\b((?:api[_-]?key|secret|token|password|passwort|pwd|auth)["']?\s*[:=]\s*["']?)[^\s"',;&<]{6,}/gi, "$1<geheim>"],
    [/(https?:\/\/)[^\s/:@]+:[^\s/@]+@/g, "$1<zugang>@"],
  ];
  const redactSecrets = t => SECRET_RULES.reduce((s, [re, rep]) => s.replace(re, rep), String(t));
  // Farb- und Steuercodes aus dem Terminal raus, Zeilenumbruch und Tab bleiben
  const stripCtl = t => String(t).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  async function chatMarkdown(a) {
    if (!feeds[a.id]) await loadFeed(a.id);
    const F = feeds[a.id] || {}, feed = F.feed || [];
    // Der Server schickt nur das Ende des Verlaufs: ausdrücklich (truncated) oder erkennbar an voller Länge bzw. einem Anfang ohne deine Nachricht
    const cut = typeof F.truncated === "boolean" ? F.truncated : typeof F.more === "boolean" ? F.more : feed.length >= 300 || (feed.length > 0 && feed[0].t !== "user" && feed[0].t !== "bash");
    const code = v => { let s = String(v || "").replace(/\s+/g, " ").trim(); if (s.length > 200) s = s.slice(0, 199) + "…"; return s.includes("`") ? "`` " + s + " ``" : "`" + s + "`"; };
    const who = kindName(a), model = a.model ? (isClaude(a) ? modelName(a.model) : engModelName(a.kind, a.model)) : "";
    const out = ["# " + chatTitle(a), "", "- " + T("Agent") + ": " + who + (model ? " (" + model + ")" : ""), "- " + T("Ordner") + ": " + home(paneHome(a)), "- " + T("Datum") + ": " + I18N.dt(new Date())];
    if (cut) out.push("", T("(Ältere Nachrichten sind nicht enthalten.)"));
    let role = null;
    const say = (r, text) => { if (r !== role) { out.push("", "## " + (r === "user" ? T("Du") : who)); role = r; } out.push("", text); };
    for (const x of feed) {
      if (x.t === "user") say("user", String(x.v || "").trim());
      else if (x.t === "text") say("agent", String(x.v || "").trim());
      else if (x.t === "tool") say("agent", "- " + T("Werkzeug") + " " + x.k + ": " + code(x.a));
      else if (x.t === "bash") say("user", "- " + T("Befehl") + ": " + code(x.cmd));
      else if (x.t === "diff") say("agent", "- " + T(/^@@ -0,0 /.test((x.lines || [])[0] || "") ? "Neu" : "Bearbeitet") + ": " + relPath(a, x.f) + " (+" + x.add + " −" + x.del + ")");
      else if (x.t === "compact") say("agent", "- " + T("Verlauf zusammengefasst"));
    }
    return redactSecrets(stripCtl(out.join("\n"))).replace(/\n{3,}/g, "\n\n") + "\n";
  }
  // Nachricht an einen Agent mit ehrlicher Meldung: arbeitet er, liegt sie erst in der Warteschlange
  function promptAgent(id, body, label) {
    return act(() => API.post("/api/agents/" + H.enc(id) + "/prompt", body)).then(r => { H.toast(r && r.queued ? "In der Warteschlange" : label); return r; });
  }
  function gitPrompt(text, label) {
    const id = state.agent; if (!id) return;
    promptAgent(id, { text }, label).then(() => { state.view = "chat"; renderMain(); loadFeed(id); }).catch(() => {});
  }

  // Vorschau der Dev-Server: Ports, die ein Prozess im Projektordner des Agents öffnet, hinter derselben Anmeldung
  const previewsOf = a => (H.S.previews || []).filter(p => p.cwd === a.cwd);
  function previewBtns(a) {
    return previewsOf(a).map(p => '<button type="button" class="cfg prev" data-preview="' + Number(p.port) + '" title="Dev-Server ansehen"><span class="k">Vorschau</span>:' + Number(p.port) + '</button>').join("");
  }
  function openPreview(port) {
    const p = (H.S.previews || []).find(x => x.port === port);
    $("#sheetHost").innerHTML = '<div class="pview" role="dialog" aria-label="Vorschau"><div class="pvhead gutter">' +
      '<div class="t"><b>Vorschau</b><small data-noi18n>' + esc((p ? p.cwd.split("/").pop() + " · " + p.name + " · " : "") + T("Port {port}", { port: String(port) })) + '</small></div>' +
      '<button type="button" class="iconbtn" data-pv-reload title="Neu laden"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button>' +
      '<a class="iconbtn" href="' + esc((H.S.previewOrigin || "") + "/preview/" + port + "/") + '" target="_blank" rel="noopener" title="In neuem Tab öffnen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>' +
      '<button type="button" class="iconbtn" data-pv-close title="Schließen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>' +
      (H.S.previewOrigin ? '<div class="pvbody" data-port="' + Number(port) + '"></div>' : '<iframe src="/preview/' + port + '/" title="' + esc(T("Vorschau Port {port}", { port: String(port) })) + '" data-noi18n></iframe>') + '</div>';
    if (H.S.previewOrigin) previewLogin();
  }
  // Eigener Vorschau-Host: erst nachsehen, ob er erreichbar ist (Cloudflare Access lässt sich nicht im Rahmen anmelden),
  // dann meldet sich der Rahmen dort mit einem Einmal-Link aus der App an
  const previewFrame = (port, url) => '<iframe src="' + esc(url) + '" title="' + esc(T("Vorschau Port {port}", { port: String(port) })) + '" data-noi18n></iframe>';
  async function previewLogin() {
    const box = $(".pview .pvbody"); if (!box) return;
    const port = Number(box.dataset.port);
    let ok = false;
    try { ok = (await fetch(H.S.previewOrigin + "/__herdr/ping", { credentials: "include", cache: "no-store" })).ok; } catch {}
    if (!box.isConnected) return;
    if (!ok) {
      box.innerHTML = '<div class="pvsignin"><p>' + esc(T("Die Vorschau läuft unter einer eigenen Adresse. Dort einmal anmelden, danach erscheint sie hier.")) + '</p>' +
        '<button type="button" class="btn primary" data-pv-signin>' + esc(T("Vorschau anmelden")) + '</button></div>';
      return;
    }
    try { const r = await API.post("/api/preview/ticket", { port }); if (box.isConnected) box.innerHTML = previewFrame(port, r.url); }
    catch (e) { toast(e.message || T("Vorschau nicht erreichbar")); }
  }
  // Anmelden im neuen Tab: Fenster sofort öffnen (sonst blockt der Browser), Adresse mit frischem Ticket danach
  async function previewSignin() {
    const box = $(".pview .pvbody"); if (!box) return;
    const win = window.open("about:blank", "_blank");
    try { const r = await API.post("/api/preview/ticket", { port: Number(box.dataset.port) }); if (win) { win.opener = null; win.location.href = r.url; } }
    catch (e) { if (win) win.close(); toast(e.message || T("Vorschau nicht erreichbar")); }
  }
  window.addEventListener("focus", () => { if ($(".pview [data-pv-signin]")) previewLogin(); });
  function closePreview() { closeSheet(); API.del("/api/preview").catch(() => {}); }

  // Zusammenfassung oben in der Liste: was seit dem letzten "Gelesen" passiert ist, auf Wunsch von Haiku in zwei Sätzen
  let brief = null, briefBusy = false, briefT = 0;
  async function loadBrief() {
    if (H.settings.brief !== true || H.up) return;
    try { brief = await API.get("/api/brief"); } catch (_) { return; }
    if (isListTab(state.tab)) renderList();
  }
  const plain = s => String(s || "").replace(/```[\s\S]*?```/g, " ").replace(/[*#`>|]/g, "").replace(/\s+/g, " ").trim();
  function briefHTML() {
    if (H.settings.brief !== true || !brief || !brief.items || !brief.items.length || state.filter || state.q) return "";
    const it = brief.items, open = store.get("briefOpen", true);
    const sum = f => it.reduce((n, x) => n + f(x), 0);
    const commits = sum(x => x.commits.length), files = sum(x => x.files.length), cost = sum(x => x.cost);
    const d = new Date(brief.since), today = new Date().toDateString() === d.toDateString();
    const when = (today ? "" : I18N.date(d, { weekday: "short" }) + " ") + d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
    const stats = [PL(it.length, "{n} Agent", "{n} Agents"), commits ? PL(commits, "{n} Commit", "{n} Commits") : "", files ? PL(files, "{n} Datei", "{n} Dateien") : "", cost >= 0.01 ? usd(cost) : ""].filter(Boolean).join(" · ");
    let h = '<div class="brief' + (open ? " open" : "") + '"><button type="button" class="bhd" data-brief-toggle aria-expanded="' + open + '"><span class="bt">' + esc(T("Seit {zeit}", { zeit: when })) + '</span><span class="bs">' + esc(stats) + '</span>' + CHEV + '</button>';
    if (open) {
      h += '<div class="bitems">' + it.map(x => {
        const st = x.sleeping ? "sleep" : x.status === "done" ? "done" : x.status;
        const bits = [x.prompts ? PL(x.prompts, "{n} Nachricht", "{n} Nachrichten") : "", x.steps ? PL(x.steps, "{n} Schritt", "{n} Schritte") : "", x.files.length ? PL(x.files.length, "{n} Datei", "{n} Dateien") : "", x.commits.length ? PL(x.commits.length, "{n} Commit", "{n} Commits") : ""].filter(Boolean).join(" · ");
        const txt = x.summary || plain(x.lastText).slice(0, 220) + (plain(x.lastText).length > 220 ? " …" : "");
        return '<button type="button" class="bitem" ' + (x.pane ? 'data-brief-open="' + esc(x.pane) + '"' : 'data-wake="' + esc(x.sessionId) + '"') + '>' +
          '<span class="dot ' + esc(st) + '"></span><span class="bp" data-noi18n><b>' + esc(x.project) + '</b> · ' + esc(x.title) + '</span><span class="bw">' + esc(ago(x.lastAt)) + '</span>' +
          '<span class="bm">' + esc(bits) + '</span>' + (txt ? '<span class="bx' + (x.summary ? " ai" : "") + '" data-noi18n>' + esc(txt) + '</span>' : "") +
          (x.commits.length ? '<span class="bc" data-noi18n>' + x.commits.slice(0, 3).map(c => '<span>' + esc(c) + '</span>').join("") + '</span>' : "") + '</button>';
      }).join("") + '</div><div class="btnrow bbtns">' +
        (hasAi() && it.some(x => !x.summary) ? '<button type="button" class="btn" data-brief-sum' + (briefBusy ? " disabled" : "") + '>' + (briefBusy ? "Fasst zusammen …" : "Kurz zusammenfassen") + '</button>' : "") +
        '<button type="button" class="btn primary" data-brief-seen>Gelesen</button></div>';
    }
    return h + '</div>';
  }
  async function briefSummarize() {
    if (briefBusy) return; briefBusy = true; renderList();
    try { const r = await API.post("/api/brief/summarize"); brief = r; if (r.errors && r.errors.length) toast(T("Nicht alles ging: {fehler}", { fehler: r.errors[0] })); }
    catch (e) { toast(e.message || "Zusammenfassen ging nicht"); }
    briefBusy = false; renderList();
  }

  // Volltextsuche über alle Verläufe (auch beendete): Treffer öffnet den Chat, weckt auf oder setzt die Sitzung fort
  const tsearch = { q: "", busy: false, res: null, err: "" };
  async function runSearch() {
    const q = state.q.trim(); if (!feat().search || q.length < 3 || (tsearch.busy && tsearch.q === q)) return;
    Object.assign(tsearch, { q, busy: true, res: null, err: "" }); renderList();
    try { const r = await API.get("/api/search?q=" + H.enc(q)); if (tsearch.q === q) tsearch.res = r; }
    catch (e) { if (tsearch.q === q) tsearch.err = e.message || "Suche ging nicht"; }
    if (tsearch.q === q) { tsearch.busy = false; renderList(); }
  }
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const markQ = (s, q) => esc(s).replace(new RegExp(reEsc(esc(q)), "gi"), m => "<mark>" + m + "</mark>");
  function tsearchHTML() {
    if (!feat().search) return "";
    const q = state.q.trim();
    if (state.list !== "agents" || q.length < 3) return "";
    const SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    if (tsearch.q !== q) return '<button type="button" class="btn tsbtn" data-tsearch>' + SVG + '<span data-noi18n>' + esc(T("„{q}“ in allen Verläufen suchen", { q })) + '</span></button>';
    if (tsearch.busy) return '<div class="loading">Durchsuche alle Verläufe …</div>';
    if (tsearch.err) return '<div class="empty">' + esc(tsearch.err) + '</div>';
    const ss = (tsearch.res && tsearch.res.sessions) || [];
    let h = '<div class="section-h"><span>In Verläufen</span><span class="tsn">' + (ss.length ? esc(PL(ss.length, "{n} Sitzung", "{n} Sitzungen")) : "") + '</span></div>';
    if (!ss.length) return h + '<div class="empty" data-noi18n>' + esc(T("Kein Verlauf enthält „{q}“.", { q })) + '</div>';
    h += '<div class="list">' + ss.map(s => {
      const st = s.pane ? '<span class="pill working">läuft</span>' : s.sleeping ? '<span class="pill">schläft</span>' : '<span class="pill">beendet</span>';
      return '<button type="button" class="card tshit" data-ts-open="' + esc(s.sessionId) + '"><span class="proj" data-noi18n>' + esc(s.project) + '</span>' +
        '<span class="tsh">' + st + '<span class="tsd">' + esc(I18N.date(new Date(s.last), { day: "numeric", month: "short", year: new Date(s.last).getFullYear() === new Date().getFullYear() ? undefined : "numeric" })) + '</span></span>' +
        s.hits.map(x => '<span class="tsx"><b>' + esc(x.role === "du" ? T("Du") : s.kind === "codex" ? "Codex" : s.kind === "agy" ? "Antigravity" : s.kind === "opencode" ? "opencode" : "Claude") + ':</b> <span data-noi18n>' + markQ(x.snippet, q) + '</span></span>').join("") + '</button>';
    }).join("") + '</div>';
    if (tsearch.res.truncated) h += '<div class="hint">Sehr viele Treffer, nicht alle durchsucht. Genauer suchen hilft.</div>';
    return h;
  }
  function openHit(sid) {
    const s = ((tsearch.res && tsearch.res.sessions) || []).find(x => x.sessionId === sid);
    if (s) openSession(s);
  }
  // Sitzung aus Suche oder Kostenübersicht: laufend öffnen, schlafend aufwecken, sonst nach Rückfrage fortsetzen
  async function openSession(s) {
    const sid = s.sessionId;
    if (s.pane && byId(s.pane)) { openAgent(s.pane); return; }
    if (s.sleeping) { wake(sid, null); return; }
    const how = H.resumeCmd(s.kind);
    confirmSheet("Sitzung fortsetzen?", T(s.kind && s.kind !== "claude" ? "{projekt}: startet {befehl} in {ordner}." : "{projekt}: startet {befehl} in {ordner}, mit dem Modell und Modus von damals.", { projekt: s.project, befehl: how, ordner: home(s.cwd) }), [
      { l: "Fortsetzen", kind: "primary", act: async () => {
        try {
          const r = await API.post("/api/sessions/" + H.enc(sid) + "/resume", { cwd: s.cwd, kind: s.kind || "claude" });
          toast("Wird fortgesetzt …");
          for (let i = 0; i < 40 && !byId(r.pane); i++) { if (i % 4 === 3) refreshState(); await waitMs(250); }
          if (byId(r.pane)) openAgent(r.pane); else toast("Fortgesetzt, erscheint gleich in der Liste");
        } catch (e) { toast(e.message || "Fortsetzen ging nicht"); }
      } }, { l: "Abbrechen" }]);
  }

  // Vorlesen mit der Sprachausgabe des Browsers: Knopf an jeder Antwort, auf Wunsch automatisch, wenn der Agent fertig ist
  const SPEAK = "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  const SPEAK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
  let speaking = null;
  const speakTexts = {};
  // Merklisten für Texte am Feed: nur die jüngsten behalten (Objekte behalten die Einfügereihenfolge)
  const cap = (o, max) => { const ks = Object.keys(o); if (ks.length > max) for (const k of ks.slice(0, ks.length - max)) delete o[k]; };
  const autoRead = H.up ? H.up.autoRead : store.get("autoRead", {});
  const readKey = a => a.sessionId || a.id;
  const hashStr = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return "t" + (h >>> 0).toString(36); };
  function speechText(s) {
    return String(s || "")
      .replace(/```[\s\S]*?```/g, " " + T("Codeblock") + ". ")
      .split("\n").filter(l => !/^\s*\|/.test(l)).join("\n")
      .replace(/https?:\/\/\S+/g, T("Link"))
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*|[*#>]/g, "")
      .replace(/^\s*[-•]\s+/gm, "")
      .replace(/\s*[\u2013\u2014]\s*/g, ", ")
      .replace(/\n{2,}/g, ". ").replace(/\s+/g, " ").replace(/\.\s*\./g, ".").trim().slice(0, 6000);
  }
  // Stimme passend zur Sprache der App (Englisch: en-US, sonst irgendeine englische)
  function appVoice() {
    const v = speechSynthesis.getVoices(), en = I18N.lang === "en";
    const full = en ? /^en[-_]US/i : /^de[-_]DE/i, any = en ? /^en/i : /^de/i;
    return v.find(x => full.test(x.lang) && x.localService) || v.find(x => full.test(x.lang)) || v.find(x => any.test(x.lang)) || null;
  }
  // Safari bricht lange Äußerungen ab: in Stücke bis etwa 220 Zeichen an Satzgrenzen teilen
  function chunks(t) {
    const out = []; let cur = "";
    for (const s of t.match(/[^.!?;:]+[.!?;:]*\s*/g) || [t]) {
      if ((cur + s).length > 220 && cur) { out.push(cur.trim()); cur = ""; }
      cur += s;
      while (cur.length > 260) { out.push(cur.slice(0, 220)); cur = cur.slice(220); }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function speak(text, key) {
    if (!SPEAK) { toast("Vorlesen geht in diesem Browser nicht"); return; }
    speechSynthesis.cancel();
    const parts = chunks(speechText(text));
    if (!parts.length) return;
    speaking = key; markSpeak();
    const v = appVoice();
    parts.forEach((c, i) => {
      const u = new SpeechSynthesisUtterance(c);
      u.lang = I18N.locale(); if (v) u.voice = v; u.rate = 1.05;
      if (i === parts.length - 1) u.onend = u.onerror = () => { if (speaking === key) { speaking = null; markSpeak(); } };
      speechSynthesis.speak(u);
    });
  }
  function stopSpeak() { if (SPEAK) speechSynthesis.cancel(); speaking = null; markSpeak(); }
  // Zitieren: markierten Teil (sonst die Antwort, lang gekürzt) als Markdown-Zitat ins Eingabefeld, dahinter weiterschreiben.
  // Die Markierung wird schon beim Drücken gemerkt, weil das Tippen auf den Knopf sie am Handy aufhebt.
  const quoteTexts = {};
  // Eigene Nachrichten (chat.js legt sie ab): Kopieren und Wiederverwenden im Kontextmenü
  const userTexts = {};
  const QUOTE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 18v-4.5C4 9.4 6.1 7 9.5 6l.8 1.6C8.3 8.4 7.4 9.7 7.3 11.5H10V18H4Zm10 0v-4.5c0-4.1 2.1-6.5 5.5-7.5l.8 1.6c-2 .8-2.9 2.1-3 3.9H20V18h-6Z"/></svg>';
  let quoteSel = { k: "", text: "", at: 0 };
  function selectionIn(k) {
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return "";
    const box = document.querySelector('.msg-text[data-qk="' + k + '"]');
    const n = sel.getRangeAt(0).commonAncestorContainer;
    return box && box.contains(n.nodeType === 1 ? n : n.parentNode) ? sel.toString().trim() : "";
  }
  function quoteInto(k) {
    const ta = $("#msg"); if (!ta) return;
    let t = (quoteSel.k === k && Date.now() - quoteSel.at < 5000 && quoteSel.text) || selectionIn(k);
    if (!t) { t = (quoteTexts[k] || "").trim(); if (t.length > 600) { const c = t.slice(0, 500), sp = c.search(/\s\S*$/); t = (sp > 420 ? c.slice(0, sp) : c) + " …"; } }
    if (!t) return;
    const q = t.split("\n").map(l => "> " + l).join("\n") + "\n\n";
    ta.value = ta.value.trim() ? ta.value.replace(/\s+$/, "") + "\n\n" + q : q;
    quoteSel = { k: "", text: "", at: 0 };
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    toast("Zitat eingefügt, schreib deine Antwort dahinter");
  }
  document.addEventListener("pointerdown", e => {
    const b = e.target.closest && e.target.closest("[data-quote]");
    if (b) quoteSel = { k: b.dataset.quote, text: selectionIn(b.dataset.quote), at: Date.now() };
  }, true);
  function markSpeak() { document.querySelectorAll("[data-speak]").forEach(b => { b.classList.toggle("on", b.dataset.speak === speaking); b.title = T(b.dataset.speak === speaking ? "Vorlesen stoppen" : "Vorlesen"); }); }
  // Ein Agent hört auf zu arbeiten: letzte Antwort bzw. die Frage vorlesen, wenn für ihn eingeschaltet und die App offen ist
  function autoSpeak(prev) {
    if (!SPEAK || document.visibilityState !== "visible") return;
    H.S.agents.forEach(a => {
      if (!autoRead[readKey(a)]) return;
      // Geteilte Ansicht: jede Seite liest ihren Agent vor, die App außen alle übrigen
      if (H.up ? a.id !== H.state.agent || !H.up.splitShows(a.id) : H.splitShows(a.id)) return;
      const o = prev.agents.find(x => x.id === a.id);
      if (!o || o.status !== "working" || a.status === "working") return;
      if (a.status === "blocked" && a.dialog) {
        const d = a.dialog;
        speak(d.kind === "question" ? T("{projekt} fragt: {frage}.", { projekt: a.project, frage: d.question }) + " " + (d.options || []).map((x, i) => (i + 1) + ": " + x).join(". ") : T("{projekt} wartet auf Freigabe: {was}", { projekt: a.project, was: d.detail || d.question }), "auto:" + a.id);
        return;
      }
      API.get("/api/agents/" + H.enc(a.id) + "/feed").then(F => {
        const t = [...(F.feed || [])].reverse().find(x => x.t === "text");
        if (t) speak(a.project + ". " + t.v, hashStr(t.v));
      }).catch(() => {});
    });
  }
  // Für die anderen Teile: Konstanten
  Object.assign(H, { autoRead, cap, chatTitle, hashStr, previewsOf, QUOTE_SVG, quoteTexts, readKey, SPEAK, SPEAK_SVG,
    speakTexts, userTexts });
})();
