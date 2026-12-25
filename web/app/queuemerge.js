// herdr App, Teil queuemerge.js. Wartende Nachrichten eines Agents zu einer zusammenfassen (server/queuemerge.ts).
// Knopf unter der Warteschlange im Chat ab zwei passenden Nachrichten. Solange das Fenster offen ist, steht die
// Warteschlange auf dem Server still; es verlängert die Sperre regelmäßig und gibt sie beim Schließen sofort frei.
// Ersetzt wird erst mit "Übernehmen". Ein Teil von mehreren (Reihenfolge in index.html), siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, aiProv, API, byId, catOf, engPick, engSelect, esc, kindName, loadModels, mcHooks, PL, splitPick, store, T, toast } = H;
  const BEAT = 20_000;
  // Offenes Fenster: { agent, token, entries, rest, ids, text, missing, busy: "lock" | "draft" | "save" | "", err, lost, timer }
  // token: Sperre auf dem Server, leer ohne Sperre. ids: Einträge, aus denen der Entwurf entstand
  let M = null;
  const url = (id, op) => "/api/agents/" + H.enc(id) + "/queue-merge/" + op;

  // Vorgabe: ein kleines Modell der Hintergrund-KI (Haiku, GPT Luna, Mini, Flash …), sonst deren Vorgabe
  const SMALL = /haiku|luna|mini(?!max)|flash|lite|nano|small/i;
  function smallPick() {
    const base = engPick(null), c = catOf(base.engine), m = c && c.models.find(x => SMALL.test(x.id + " " + x.name));
    return m ? { engine: base.engine, model: m.id } : base;
  }
  // Eigene Wahl merkt sich das Gerät; gibt es das Modell nicht mehr, gilt wieder die Vorgabe
  function chosen() {
    const p = store.get("qmerge", null), c = p && catOf(p.engine);
    return c && c.models.some(m => m.id === p.model) ? p : null;
  }
  const pick = () => chosen() || smallPick();
  const nameOf = p => { const c = catOf(p.engine), m = c && c.models.find(x => x.id === p.model); return m ? m.name : ""; };

  function btnHTML(a) {
    return a.qmerge > 1 && !a.qlock && aiProv() ? '<div class="qmerge"><button type="button" data-qmerge>' + esc(PL(a.qmerge, "✨ {n} Nachrichten zusammenfassen", "✨ {n} Nachrichten zusammenfassen")) + '</button></div>' : "";
  }

  // Nachrichten, die seit dem Entwurf bzw. dem Öffnen dazugekommen sind: sie bleiben hinter der neuen stehen
  function noteHTML() {
    const a = byId(M.agent), known = new Set([...M.entries.map(e => e.id), ...M.rest]);
    const n = a && M.entries.length ? (a.queue || []).filter(e => !e.cfg && !known.has(e.id)).length : 0;
    return (M.err ? '<div class="qmerr" role="alert">' + esc(T(M.err)) + '</div>' : "") +
      (M.lost && M.text !== null ? '<div class="hint">' + esc(T("Die Warteschlange ist wieder frei. Übernehmen geht noch, solange keine der Nachrichten zugestellt ist.")) + '</div>' : "") +
      (n ? '<div class="hint">' + esc(PL(n, "{n} neue Nachricht ist dazugekommen und bleibt dahinter stehen.", "{n} neue Nachrichten sind dazugekommen und bleiben dahinter stehen.")) + '</div>' : "");
  }
  function sheetHTML() {
    const a = byId(M.agent), draft = M.text !== null, busy = !!M.busy, p = pick();
    const spin = t => '<span class="spin" aria-hidden="true"></span>' + esc(T(t));
    return '<div class="sheet-wrap" data-close><div class="sheet gutter qmsheet" role="dialog" aria-label="Nachrichten zusammenfassen"><div class="grab"></div><h2>Nachrichten zusammenfassen</h2>' +
      '<div class="hint">' + esc(T("Solange dieses Fenster offen ist, bekommt {agent} keine wartende Nachricht. Eine laufende Antwort läuft zu Ende.", { agent: a ? kindName(a) : "" })) + '</div>' +
      (M.entries.length ? '<details class="qmlist"' + (draft ? "" : " open") + '><summary>' + esc(PL(M.entries.length, "{n} wartende Nachricht", "{n} wartende Nachrichten")) + '</summary><ol>' + M.entries.map(e => '<li data-noi18n>' + esc(e.text) + '</li>').join("") + '</ol></details>' : "") +
      (M.rest.length ? '<div class="hint">Befehle wie /compact und Nachrichten mit anderem Zeitpunkt bleiben einzeln.</div>' : "") +
      '<div class="field"><label for="qmModel">Modell</label>' + (engSelect("data-qmmodel", "qmModel", chosen() || {}, busy, T("Modell zum Zusammenfassen"), T("Vorgabe: {m}", { m: nameOf(smallPick()) })) || '<div class="hint" data-noi18n>' + esc(nameOf(p)) + '</div>') + '</div>' +
      (draft ? '<div class="field"><label for="qmText">Entwurf</label><textarea id="qmText" rows="9"' + (busy ? " disabled" : "") + '>' + esc(M.text) + '</textarea></div>' +
        (M.missing.length ? '<div class="hint">' + esc(T("Nicht mehr im Entwurf:")) + ' <span data-noi18n>' + M.missing.map(x => '<code>' + esc(x) + '</code>').join(" ") + '</span></div>' : "") : "") +
      '<div id="qmNote" class="qmnote">' + noteHTML() + '</div>' +
      '<div class="btnrow">' + (draft ? '<button type="button" class="btn primary" data-qmsave style="flex:1"' + (busy ? " disabled" : "") + '>' + (M.busy === "save" ? spin("Übernehme …") : "Übernehmen") + '</button>' : "") +
        '<button type="button" class="btn' + (draft ? "" : " primary") + '" data-qmdraft' + (draft ? "" : ' style="flex:1"') + (busy ? " disabled" : "") + '>' +
          (M.busy === "lock" ? spin("Halte die Warteschlange an …") : M.busy === "draft" ? spin("Fasse zusammen …") : draft ? "Neu zusammenfassen" : "Zusammenfassen") + '</button>' +
        '<button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
  }
  const paint = () => { if (M) $("#sheetHost").innerHTML = sheetHTML(); };
  const paintNote = () => { const n = $("#qmNote"); if (M && n) { const h = noteHTML(); if (n.innerHTML !== h) n.innerHTML = h; } };

  // Sperre holen und regelmäßig verlängern. Läuft sie trotzdem ab (Handy lange im Hintergrund), sagt das Fenster es.
  async function lock(m) {
    const r = await API.post(url(m.agent, "lock"));
    // Inzwischen geschlossen: gleich wieder freigeben
    if (M !== m) { release(m.agent, r.token); return false; }
    Object.assign(m, { token: r.token, entries: r.entries, rest: r.rest || [], lost: false });
    clearInterval(m.timer);
    m.timer = setInterval(() => {
      if (M !== m || !m.token) { clearInterval(m.timer); return; }
      const t = m.token;
      API.post(url(m.agent, "renew"), { token: t }).catch(e => { if (e.status === 410 && M === m && m.token === t && !m.busy) { unlocked(m); m.lost = true; paintNote(); } });
    }, BEAT);
    return true;
  }
  const unlocked = m => { m.token = ""; clearInterval(m.timer); };
  function release(agent, token) { if (token) API.post(url(agent, "release"), { token }).catch(() => {}); }

  async function open(id) {
    const a = byId(id); if (!a || M) return;
    const m = M = { agent: id, token: "", entries: [], rest: [], ids: [], text: null, missing: [], busy: "lock", err: "", lost: false, timer: null };
    loadModels(); paint();
    try { if (!(await lock(m))) return; }
    catch (e) { if (M === m) { M = null; H.closeSheet(); } toast(e.message); return; }
    m.busy = ""; paint();
  }
  async function draft() {
    const m = M; if (!m || m.busy) return;
    m.err = "";
    try {
      // Nach einem Fehler oder abgelaufener Sperre neu sperren
      if (!m.token) { m.busy = "lock"; paint(); if (!(await lock(m))) return; }
      m.busy = "draft"; paint();
      const p = pick(), r = await API.post(url(m.agent, "draft"), { token: m.token, engine: p.engine, model: p.model });
      if (M !== m) return;
      Object.assign(m, { text: r.text, missing: r.missing || [], entries: r.entries, rest: r.rest || [], ids: r.entries.map(e => e.id) });
    } catch (e) { if (M !== m) return; failed(m, e); }
    m.busy = ""; paint();
  }
  // Bei einem Fehler hat der Server die Sperre schon aufgehoben; ohne Verbindung holt es release nach
  function failed(m, e) { m.err = e.message; release(m.agent, m.token); unlocked(m); m.lost = e.status !== 409; }
  async function save() {
    const m = M; if (!m || m.busy || m.text === null) return;
    if (!m.text.trim()) { toast("Der Entwurf ist leer"); return; }
    m.busy = "save"; m.err = ""; paint();
    try {
      await API.post(url(m.agent, "commit"), { token: m.token, ids: m.ids, text: m.text });
      if (M === m) { unlocked(m); M = null; H.closeSheet(); }
      toast("Nachrichten zusammengefasst");
    } catch (e) { if (M !== m) { toast(e.message); return; } failed(m, e); m.busy = ""; paint(); }
  }
  // Fenster weg (Abbrechen, Wischen, Escape, anderes Fenster): Sperre sofort aufheben. Ruft sheets.js bei jeder Änderung.
  function sync() {
    if (!M || $("#sheetHost .qmsheet")) return;
    // Beim Übernehmen nicht freigeben: das macht der Server im selben Schritt
    const m = M; M = null; clearInterval(m.timer);
    if (m.busy !== "save") release(m.agent, m.token);
  }
  // Seite wird geschlossen oder neu geladen: keepalive, damit die Anfrage noch rausgeht (sonst läuft die Sperre ab)
  window.addEventListener("pagehide", () => {
    if (!M || !M.token) return;
    try { fetch(url(M.agent, "release"), { method: "POST", keepalive: true, credentials: "same-origin", headers: { "X-Herdr-App": "1", "Content-Type": "application/json" }, body: JSON.stringify({ token: M.token }) }).catch(() => {}); } catch (_) {}
  });
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-qmerge], [data-qmdraft], [data-qmsave]");
    if (!t || t.disabled) return;
    if (t.hasAttribute("data-qmerge")) open(H.state.agent);
    else if (t.hasAttribute("data-qmdraft")) draft();
    else save();
  });
  document.addEventListener("input", e => { if (M && e.target && e.target.id === "qmText") M.text = e.target.value; });
  document.addEventListener("change", e => {
    if (!e.target || !e.target.matches || !e.target.matches("[data-qmmodel]")) return;
    store.set("qmerge", e.target.value ? splitPick(e.target.value) : null);
  });
  mcHooks.push(() => { if (M && !M.busy && $("#sheetHost .qmsheet")) paint(); });
  Object.assign(H, { qmBtnHTML: btnHTML, qmSync: sync, qmState: paintNote });
})();
