// herdr App, Teil whatsapp.js. WhatsApp (server/whatsapp.ts): Einstellungen unter Verbindungen (an/aus, QR-Code, Status, Trennen,
// Passkeys, Ziele für App-Meldungen, Direktversand je Chat) und die Freigabe der Entwürfe als Sheet, das auch die Push-Nachricht öffnet (#whatsapp).
// Jede Freigabe unterschreibt ein Passkey, geprüft im WhatsApp-Prozess: ein Klick allein, etwa von einem Agent im Browser, reicht nicht.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, esc, PL, setRow: row, T, toast } = H;
  const URL_WA = "/api/whatsapp";
  let v = null, mcp = null, hits = null, thits = null, busy = false, known = null, qT = 0, poll = 0;

  const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const post = (op, b) => API.post(URL_WA + "/" + op, b || {});
  const drafts = () => (v && v.on && v.drafts) || [];
  const REASON = {
    loggedOut: "Am Handy abgemeldet. Zum Weitermachen neu koppeln.", qrTimeout: "Der QR-Code ist abgelaufen.", network: "Keine Verbindung zu WhatsApp, bitte noch einmal versuchen.",
    replaced: "Eine andere Anwendung hat diese Verbindung übernommen.", forbidden: "WhatsApp lehnt die Anmeldung ab. Bitte am Handy nachsehen, ob das Konto eingeschränkt ist.",
  };
  function sum() {
    if (!v) return "";
    if (!v.on) return T("Aus");
    const n = drafts().length;
    return n ? PL(n, "{n} Entwurf wartet", "{n} Entwürfe warten") : T({ open: "Verbunden", pairing: "Wartet auf den QR-Code", connecting: "Verbindet …", starting: "Startet …" }[v.state] || "Nicht verbunden");
  }

  // ---------- Einstellungen ----------
  const btn = (attr, label, cls, off) => '<button type="button" class="btn' + (cls ? " " + cls : "") + '" ' + attr + (off ? " disabled" : "") + ">" + esc(T(label)) + "</button>";
  const who = c => '<span data-noi18n>' + esc(c ? c.name : "?") + "<small> " + esc((c && c.phone) || "") + "</small></span>";
  function linkHTML() {
    if (v.state === "open") return row(T("Verbunden"), T("{nummer}, {chats} Chats, {n} Nachrichten. Heute gesendet: {x} von {max}, direkt: {y} von {dmax}", { nummer: v.me, chats: v.chats, n: v.messages, x: v.sentToday, max: v.limits.perDay, y: v.directToday, dmax: v.limits.directPerDay }), btn("data-wa-unlink", "Trennen"));
    if (v.state === "pairing" && v.svg) return row(T("Mit dem Handy koppeln"), T("In WhatsApp auf dem Handy: Einstellungen, Verknüpfte Geräte, Gerät hinzufügen, dann diesen Code scannen. Er erneuert sich von selbst."), '<div class="qrbox">' + H.safeSvg(v.svg) + "</div>", true);
    if (v.state === "connecting" || v.state === "starting") return row(T("Verbindet …"), v.me || v.chats ? "" : T("Der QR-Code erscheint gleich."), v.chats ? btn("data-wa-unlink", "Trennen") : "");
    // Vom Handy aus getrennt oder nie gekoppelt: neuer Code. Bei übernommener Verbindung gilt die Kopplung noch.
    return row(T("Nicht verbunden"), v.reason && REASON[v.reason] ? T(REASON[v.reason]) : T("Die App wird ein verknüpftes Gerät, wie WhatsApp Web."), '<div class="btnrow">' + btn("data-wa-pair", v.chats ? "Neu verbinden" : "QR-Code anzeigen", "primary") + (v.chats ? btn("data-wa-unlink", "Trennen") : "") + "</div>", true);
  }
  // MCP-Zugang der Agents (server/mcpself.ts): die App trägt ihn selbst ein und ergänzt ihn, wenn er fehlt
  const MCP = { ok: "eingerichtet", missing: "fehlt", off: "beim Agent abgeschaltet", taken: "Name herdr schon anders belegt", error: "ließ sich nicht eintragen" };
  const KIND = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", agy: "Antigravity" };
  function mcpHTML() {
    const l = Object.entries(mcp || {}); if (!l.length) return "";
    const st = l.map(x => x[1]), fix = st.some(s => s === "missing" || s === "off" || s === "error");
    return row(T("Zugang für die Agents"), l.map(x => KIND[x[0]] + ": " + T(MCP[x[1]] || x[1])).join(", ") + ". " +
      T(st.includes("taken") ? "Einen eigenen Eintrag mit dem Namen herdr ändert die App nicht. Benenne ihn um, dann trägt sie ihren ein." : "Die App hält den MCP-Server herdr selbst aktuell. Agents, die beim Einrichten schon liefen, brauchen einen Neustart."),
      fix ? btn("data-wa-mcp", "Reparieren") : "");
  }
  function passkeyHTML() {
    const can = v.passkeyPossible && window.PublicKeyCredential;
    return '<div class="row col"><div class="lbl">' + esc(T("Freigabe mit Passkey")) + "<small>" + esc(T("Jede Nachricht gibst du mit Fingerabdruck, Gesicht oder Geräte-PIN frei. So kann kein Agent selbst auf Senden drücken.")) + "</small></div>" +
      v.passkeys.map(p => '<div class="pkrow"><span data-noi18n>' + esc(p.name) + "<small> " + esc(T("seit {datum}", { datum: I18N.date(new Date(p.created)) })) + "</small></span>" + btn('data-wa-pk-del="' + esc(p.id) + '"', "Entfernen") + "</div>").join("") +
      (can ? '<div class="btnrow">' + btn("data-wa-pk-add", "Passkey hinzufügen", v.passkeys.length ? "" : "primary") + "</div>"
        : '<div class="hint">' + esc(T(v.passkeyPossible ? "Dieser Browser kann keine Passkeys." : "Zum Senden die App über HTTPS mit einem Namen öffnen, Passkeys gehen nicht über eine IP-Adresse. Lesen und Entwerfen geht trotzdem.")) + "</div>") + "</div>";
  }
  function hitsHTML() {
    if (!hits) return "";
    const l = hits.filter(c => !c.direct);
    return l.length ? l.map(c => '<div class="pkrow">' + who(c) + btn('data-wa-direct="' + esc(c.id) + '" data-stamp="' + esc(c.stamp) + '"', "Freischalten") + "</div>").join("") : '<div class="hint">' + esc(T("Kein passender Chat")) + "</div>";
  }
  function directHTML() {
    return '<div class="row col"><div class="lbl">' + esc(T("Direktversand")) + "<small>" + esc(T("In diesen Chats dürfen Agents auf deinen Auftrag hin ohne Einzelfreigabe senden, höchstens {n} Nachrichten je Stunde. Die App kann nicht prüfen, ob der Auftrag wirklich von dir kam: schalte nur Chats frei, bei denen ein Fehlversand verkraftbar ist.", { n: v.limits.directPerHour })) + "</small></div>" +
      v.direct.map(c => '<div class="pkrow">' + who(c) + btn('data-wa-lock="' + esc(c.id) + '"', "Sperren") + "</div>").join("") +
      '<div class="field"><label for="waQ">' + esc(T("Chat suchen und freischalten")) + '</label><input id="waQ" type="search" autocomplete="off"></div><div id="waHits">' + hitsHTML() + "</div></div>";
  }
  // Ziele für App-Meldungen: Gruppen und Chats, die als Kanal WhatsApp zur Wahl stehen (wie die Gruppen bei Telegram)
  const SET = "/api/settings/whatsapp";
  function thitsHTML() {
    if (!thits) return "";
    const l = thits.filter(c => !c.notify);
    return l.length ? l.map(c => '<div class="pkrow">' + who(c) + (c.group ? "<small>" + esc(T("Gruppe")) + "</small>" : "") + btn('data-wa-notify="' + esc(c.id) + '" data-stamp="' + esc(c.stamp) + '"', "Hinzufügen") + "</div>").join("") : '<div class="hint">' + esc(T("Kein passender Chat")) + "</div>";
  }
  function targetsHTML() {
    const key = v.passkeys.length > 0;
    return '<div class="row col"><div class="lbl">' + esc(T("App-Meldungen")) + "<small>" + esc(T("Gruppen und Chats, in die die App selbst schreiben darf: Ergebnisse von Aufträgen, Tagesrückblick, PR-Wächter und Speicherplatz-Warnung. Alle Mitglieder lesen mit. Heute {x} von {max} Nachrichten.", { x: v.appToday, max: v.limits.appPerDay })) + "</small></div></div>" +
      v.targets.map(c => {
        const def = c.id === v.targetDef;
        return '<div class="row tgrow"><div class="lbl"><span data-noi18n>' + esc(c.name) + "</span>" + (def ? ' <span class="tgdef">Standard</span>' : "") + "<small>" + esc(c.group ? T("Gruppe") : c.phone) + (def ? " · " + esc(T("alles, wofür keine andere Gruppe gewählt ist")) : "") + "</small></div>" +
          '<details class="rmore"><summary class="btn small" aria-label="Aktionen" title="Aktionen">…</summary><div class="btnrow">' + (def ? "" : btn('data-wa-tdef="' + esc(c.id) + '"', "Als Standard")) +
          btn('data-wa-ttest="' + esc(c.id) + '"', "Test") + btn('data-wa-tdel="' + esc(c.id) + '"', "Entfernen", "danger") + "</div></details></div>";
      }).join("") +
      (v.targets.length ? row(T("Allgemeine Meldungen"), T("Auch Selbsttest von Codex, unbekannte Codex-Ansichten (mit Bildschirminhalt) und Rückfall auf Production an das Standardziel schicken."), '<button type="button" class="switch" role="switch" data-wa-sys aria-checked="' + !!v.sys + '" aria-label="' + esc(T("Allgemeine Meldungen")) + '"></button>') : "") +
      '<div class="row col">' + (key ? '<div class="field"><label for="waTq">' + esc(T("Gruppe oder Chat suchen und hinzufügen")) + '</label><input id="waTq" type="search" autocomplete="off"></div><div id="waThits">' + thitsHTML() + "</div>"
        : '<div class="hint">' + esc(T("Zum Hinzufügen erst einen Passkey einrichten.")) + "</div>") + "</div>";
  }
  function setHTML() {
    if (!v) return '<div class="row"><div class="lbl">Lade …</div></div>';
    let h = row(T("WhatsApp"), T("Agents lesen deine Chats, finden Unbeantwortetes und schreiben Entwürfe. Inoffizielle Anbindung: WhatsApp kann Nummern dafür im schlimmsten Fall sperren. Gelesene Chats gehen an den Anbieter des jeweiligen Agents."),
      '<button type="button" class="switch" role="switch" data-wa-on aria-checked="' + !!v.on + '" aria-label="WhatsApp"></button>');
    if (!v.on) return h;
    h += linkHTML() + mcpHTML();
    if (!v.limits) return h;
    if (drafts().length) h += '<div class="row col"><div class="lbl">' + esc(T("Entwürfe zur Freigabe")) + "</div>" + drafts().map(d => '<div class="pkrow">' + who(d.chat) + btn('data-wa-draft="' + esc(d.id) + '"', "Ansehen", "primary") + "</div>").join("") + "</div>";
    return h + passkeyHTML() + (v.chats ? targetsHTML() + directHTML() : "");
  }
  function paint() {
    const s = document.querySelector('[data-foldsum="waGroup"]'); if (s) s.textContent = sum();
    card();
    const g = $("#waGroup"); if (!g) return;
    // Beim Suchen bleibt das Feld stehen, sonst ginge der Fokus verloren
    const ids = ["waQ", "waTq"], q = ids.map(i => $("#" + i)); if (q.some(x => x && document.activeElement === x)) return;
    const text = q.map(x => (x ? x.value : "")); g.innerHTML = setHTML(); ids.forEach((i, k) => { const n = $("#" + i); if (n) n.value = text[k]; });
  }
  // Karte über der Agent-Liste, solange Entwürfe warten
  function card() {
    const at = $("#listBody"); if (!at) return;
    let c = $("#waCard"); const n = drafts().length;
    if (!n) { if (c) c.remove(); return; }
    if (!c) { c = document.createElement("button"); c.type = "button"; c.id = "waCard"; c.className = "btn wacard"; c.setAttribute("data-wa-open", ""); at.before(c); }
    c.textContent = "WhatsApp: " + sum();
  }
  function got(x) {
    // Ziele oder Schalter anders: die Kanal-Auswahl der anderen Einstellungen nachziehen
    const chan = y => JSON.stringify(y && [y.on, y.targetDef, (y.targets || []).map(c => [c.id, c.name])]), moved = v && x.state !== "starting" && chan(v) !== chan(x);
    v = x; if (moved && H.chReload) H.chReload();
    const ids = drafts().filter(d => d.state === "pending").map(d => d.id);
    if (known && ids.some(i => !known.includes(i)) && document.visibilityState === "visible") toast(T("WhatsApp: ein Entwurf wartet auf deine Freigabe"));
    known = ids; paint();
    // Der Prozess meldet Änderungen selbst; nur der Start braucht Nachfragen
    clearTimeout(poll); if (v.on && v.state === "starting") poll = setTimeout(load, 1500);
  }
  const loadMcp = () => (v && v.on ? API.get("/api/mcp-servers/self").then(r => { mcp = r.agents; paint(); }).catch(() => {}) : null);
  const load = () => API.get(URL_WA).then(got).then(loadMcp).catch(() => {});
  const fail = e => { if (e && e.name === "NotAllowedError") toast(T("Abgebrochen")); else toast((e && e.message) || T("Ging nicht")); };

  // ---------- Passkeys ----------
  async function sign(action) {
    const o = await post("ask", action);
    const c = await navigator.credentials.get({ publicKey: Object.assign({}, o, { challenge: unb64u(o.challenge), allowCredentials: o.allowCredentials.map(k => ({ type: k.type, id: unb64u(k.id) })) }) });
    return post("confirm", { id: c.id, clientDataJSON: b64u(c.response.clientDataJSON), authenticatorData: b64u(c.response.authenticatorData), signature: b64u(c.response.signature) });
  }
  async function addPasskey() {
    const o = v.passkeys.length ? (await sign({ kind: "pk-add" })).register : await post("register-options");
    const c = await navigator.credentials.create({ publicKey: Object.assign({}, o, { challenge: unb64u(o.challenge), user: Object.assign({}, o.user, { id: unb64u(o.user.id) }), excludeCredentials: o.excludeCredentials.map(k => ({ type: k.type, id: unb64u(k.id) })) }) });
    const r = c.response, key = r.getPublicKey && r.getPublicKey();
    if (!key) throw new Error(T("Dieser Passkey wird nicht unterstützt"));
    await post("register", { id: c.id, clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.getAuthenticatorData()), publicKey: b64u(key), alg: r.getPublicKeyAlgorithm(), name: H.deviceName() });
    toast(T("Passkey eingerichtet"));
  }
  // Eine Handlung zur Zeit: doppeltes Tippen öffnet keine zweite Freigabe
  async function once(fn) { if (busy) return; busy = true; try { await fn(); } catch (e) { fail(e); } finally { busy = false; load(); } }

  // ---------- Freigabe ----------
  function sheet(d) {
    const again = d.state === "failed", ready = v.passkeys.length > 0;
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter" role="dialog" aria-labelledby="waTitle" data-wa-sheet="' + esc(d.id) + '"><div class="grab"></div><h2 id="waTitle">' + esc(T("WhatsApp-Nachricht senden?")) + "</h2>" +
      '<div class="wato" data-noi18n><small>' + esc(T("Empfänger")) + "</small><b>" + esc(d.chat ? d.chat.name : "?") + "</b><span>" + esc(d.chat ? d.chat.phone || (d.chat.group ? T("Gruppe") : "") : "") + "</span></div>" +
      (d.reply ? '<div class="hint waq" data-noi18n>' + esc((d.reply.from || T("Du")) + ": " + (d.reply.text || "…")) + "</div>" : "") +
      '<div class="field"><label for="waText">' + esc(T("Nachricht")) + '</label><textarea id="waText" rows="6" maxlength="' + v.limits.text + '" data-noi18n></textarea></div>' +
      (again ? '<div class="hint" role="alert">' + esc(T("Beim letzten Versuch kam keine Bestätigung. Sieh erst am Handy nach, ob die Nachricht schon da ist.")) + "</div>" : "") +
      (ready ? "" : '<div class="hint">' + esc(T("Zum Senden erst unter Einstellungen, Verbindungen, WhatsApp einen Passkey einrichten.")) + "</div>") +
      '<div class="stack">' + btn('data-wa-send="' + esc(d.id) + '" data-stamp="' + esc(d.stamp) + '"', again ? "Noch einmal senden" : "Senden", "primary", !ready || v.state !== "open") +
      btn('data-wa-discard="' + esc(d.id) + '"', "Verwerfen", "danger") + '<button type="button" class="btn" data-close-btn>' + esc(T("Später")) + "</button></div></div></div>";
    $("#waText").value = d.text;
  }
  function next() { const d = drafts().find(x => x.state !== "sending"); if (d) sheet(d); else H.closeSheet(); return !!d; }
  async function show() { await load(); if (!v || !v.on || !next()) { H.setTab("settings"); H.openSec("conn"); H.openFold("waGroup"); } }

  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    const has = a => t.hasAttribute("data-wa-" + a);
    if (has("on")) { const on = !v.on; API.put(URL_WA, { on }).then(load).catch(fail); return true; }
    if (has("pair")) {
      const go = () => post("pair").then(load).catch(fail);
      // Schon gekoppelt: nur neu verbinden. Sonst erst die Risiken bestätigen lassen
      if (v.chats) { go(); return true; }
      H.confirmSheet("Vor dem Koppeln", "Das ist eine inoffizielle Anbindung: WhatsApp kann deine Nummer dafür einschränken oder dauerhaft sperren. Chats, die ein Agent liest, gehen an den Anbieter seines KI-Modells und bleiben in seinem Sitzungsverlauf.",
        [{ l: "Verstanden, QR-Code anzeigen", kind: "primary", act: go }, { l: "Abbrechen" }]);
      return true;
    }
    if (has("settings")) { H.openSec("conn"); H.openFold("waGroup"); const f = document.querySelector('[data-fold="waGroup"]'); if (f && f.scrollIntoView) f.scrollIntoView({ block: "start" }); return true; }
    if (has("mcp")) { t.disabled = true; API.post("/api/mcp-servers/self/repair").then(r => { mcp = r.agents; paint(); toast(T(Object.values(mcp).every(s => s === "ok") ? "Zugang eingerichtet" : "Nicht bei allen Agents möglich")); }).catch(e => { t.disabled = false; fail(e); }); return true; }
    if (has("unlink")) {
      H.confirmSheet("WhatsApp trennen?", "Die App wird am Handy abgemeldet. Der gelesene Verlauf, Entwürfe und Freischaltungen werden hier gelöscht, auf dem Handy bleibt alles. App-Meldungen kommen dann nicht mehr per WhatsApp.",
        [{ l: "Trennen", kind: "danger", act: () => once(async () => { const r = await post("unlink"); hits = null; toast(T(r.phone ? "WhatsApp getrennt" : "Hier getrennt. Entferne das Gerät noch am Handy unter Verknüpfte Geräte.")); }) }, { l: "Abbrechen" }]);
      return true;
    }
    if (has("open")) { show(); return true; }
    if (has("draft")) { const d = drafts().find(x => x.id === t.dataset.waDraft); if (d) sheet(d); return true; }
    if (has("send")) {
      const text = $("#waText").value;
      once(async () => { t.disabled = true; try { await sign({ kind: "send", draft: t.dataset.waSend, text, stamp: t.dataset.stamp }); } catch (e) { t.disabled = false; throw e; } toast(T("Gesendet")); await load(); next(); });
      return true;
    }
    if (has("discard")) { once(async () => { await post("discard", { draft: t.dataset.waDiscard }); await load(); next(); }); return true; }
    if (has("pk-add")) { once(addPasskey); return true; }
    if (has("pk-del")) { once(async () => { await sign({ kind: "pk-del", id: t.dataset.waPkDel }); toast(T("Passkey entfernt")); }); return true; }
    if (has("direct")) { once(async () => { await sign({ kind: "direct", chat: t.dataset.waDirect, stamp: t.dataset.stamp }); hits = null; const q = $("#waQ"); if (q) q.value = ""; toast(T("Direktversand an")); }); return true; }
    if (has("notify")) { once(async () => { await sign({ kind: "notify", chat: t.dataset.waNotify, stamp: t.dataset.stamp }); thits = null; const q = $("#waTq"); if (q) q.value = ""; toast(T("Hinzugefügt")); }); return true; }
    if (has("tdef")) { once(async () => { await API.put(SET, { chat: t.dataset.waTdef }); toast(T("Standardgruppe geändert")); }); return true; }
    if (has("sys")) { once(async () => { await API.put(SET, { sys: !v.sys }); toast(T("Gespeichert")); }); return true; }
    if (has("ttest")) { once(async () => { t.disabled = true; await API.post(SET + "/test", { chat: t.dataset.waTtest }); toast(T("Testnachricht gesendet")); }); return true; }
    if (has("tdel")) {
      const id = t.dataset.waTdel, c = v.targets.find(x => x.id === id) || {}, rest = v.targets.filter(x => x.id !== id), def = id === v.targetDef;
      const del = next => once(async () => { await API.del(SET + "/groups/" + encodeURIComponent(id), next ? { next } : undefined); toast(T("Entfernt")); });
      // Standard: fragen, wer nachrückt, wie bei Telegram
      H.confirmSheet(T("„{name}“ entfernen?", { name: c.name }), def && rest.length ? "Alles, wofür keine andere Gruppe gewählt ist, geht danach in die neue Standardgruppe. Welche soll das sein?"
        : rest.length ? "Die App schreibt dort dann nicht mehr hinein." : "Es ist die letzte Gruppe. Danach kommt nichts mehr per WhatsApp, bis du wieder eine hinzufügst.",
        [...(def && rest.length ? rest.map(g => ({ l: T("Entfernen, neuer Standard: {name}", { name: g.name }), act: () => del(g.id) })) : [{ l: "Entfernen", kind: "danger", act: () => del() }]), { l: "Abbrechen" }]);
      return true;
    }
    if (has("lock")) { once(async () => { await post("lock", { chat: t.dataset.waLock }); toast(T("Direktversand aus")); }); return true; }
    return false;
  }
  document.addEventListener("input", e => {
    const forTargets = !!e.target && e.target.id === "waTq"; if (!forTargets && (!e.target || e.target.id !== "waQ")) return;
    clearTimeout(qT); const query = e.target.value.trim();
    qT = setTimeout(async () => {
      try {
        const l = query ? (await post("chats", forTargets ? { query, groups: true } : { query })).chats : null;
        if (forTargets) thits = l; else hits = l;
      } catch (x) { fail(x); return; }
      const b = $(forTargets ? "#waThits" : "#waHits"); if (b) b.innerHTML = forTargets ? thitsHTML() : hitsHTML();
    }, 250);
  });
  // Direkt-Link aus der Push-Nachricht, beim Start und in der offenen App
  function hash() {
    if (location.hash !== "#whatsapp") return;
    history.replaceState(history.state, "", location.pathname);
    const w = setInterval(() => { if (H.loaded) { clearInterval(w); show(); } }, 100);
    setTimeout(() => clearInterval(w), 10000);
  }
  hash();
  window.addEventListener("hashchange", hash);

  Object.assign(H, { waSetHTML: setHTML, waSum: sum, waLoad: load, waShow: show, waClick: click, waOn: () => !!(v && v.on) });
})();
