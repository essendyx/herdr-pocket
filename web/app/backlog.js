// herdr App, Teil backlog.js. Aufgaben-Backlog: Ideen sammeln, sortieren, abhaken und später als Agent starten.
// Die Liste liegt auf dem Server (backlog.json), Änderungen kommen über den WebSocket ("backlog") auf alle Geräte.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, feat, md, state, T, toast } = H;
  let items = null, loading = false, again = false, doneOpen = false, drag = null;
  const find = id => (items || []).find(x => x.id === id);
  const openOnes = () => (items || []).filter(x => !x.done);
  const doneOnes = () => (items || []).filter(x => x.done);
  const kindName = k => (H.KIND_CHIP || {})[k] || k;

  function load() {
    if (loading) { again = true; return; }
    loading = true;
    API.get("/api/backlog").then(r => { items = Array.isArray(r && r.items) ? r.items : []; paintBadge(); rerender(); }, () => {})
      .finally(() => { loading = false; if (again) { again = false; load(); } });
  }
  // Zähler an den Knöpfen: offene Ideen, die noch nicht gestartet sind
  function paintBadge() {
    const n = (items || []).filter(x => !x.done && !x.started).length;
    document.querySelectorAll("[data-bl-badge]").forEach(b => { b.textContent = n > 99 ? "99+" : String(n); b.hidden = !n; });
  }
  // Beim Ziehen nicht neu zeichnen, sonst reißt die Karte unter dem Finger weg
  function rerender() { if (state.tab === "backlog" && !drag) H.renderMain(); }
  // Neu zeichnen, ohne dass die Liste nach oben springt
  function render(m) {
    const sc = m.querySelector(".scroll"), top = sc ? sc.scrollTop : 0;
    m.innerHTML = html();
    const n = m.querySelector(".scroll"); if (n && top) n.scrollTop = top;
  }

  const day = ts => {
    const d = new Date(ts), same = d.getFullYear() === new Date().getFullYear();
    return I18N.date(d, same ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
  };
  // Text als einfaches Markdown (fett, Code, Links), Zeilen bleiben; keine Code-Knöpfe, die an einen Agent senden könnten
  const textHTML = s => s.split("\n").map(md).join("\n");

  function card(x, i, n) {
    const meta = [x.project ? '<span class="blproj">' + esc(x.project) + '</span>' : "", x.kind ? esc(kindName(x.kind)) : "",
      esc(day(x.created)), x.by ? esc(T("von {wer}", { wer: x.by })) : ""].filter(Boolean).join(" · ");
    const started = x.started ? '<button type="button" class="blstarted" data-bl-goto="' + esc(x.id) + '" title="' + esc(T("Zum Agent")) + '">▶ ' +
      esc(T("Gestartet {wann}", { wann: day(x.started.at) })) + (byId(x.started.pane) ? " · " + esc((byId(x.started.pane).title || byId(x.started.pane).project) || "") : "") + '</button>' : "";
    if (x.done) {
      return '<div class="blcard done" data-bl-id="' + esc(x.id) + '"><div class="bltop">' +
        '<button type="button" class="blcheck" role="checkbox" aria-checked="true" data-bl-done="' + esc(x.id) + '" title="' + esc(T("Wieder öffnen")) + '" aria-label="' + esc(T("Wieder öffnen")) + '"></button>' +
        '<div class="bltext" data-noi18n>' + textHTML(x.text) + '</div>' +
        '<button type="button" class="iconbtn" data-bl-del="' + esc(x.id) + '" title="' + esc(T("Löschen")) + '" aria-label="' + esc(T("Löschen")) + '">✕</button></div></div>';
    }
    return '<div class="blcard' + (x.started ? " started" : "") + '" data-bl-id="' + esc(x.id) + '"><div class="bltop">' +
      '<button type="button" class="blgrip" data-bl-grip="' + esc(x.id) + '" title="' + esc(T("Zum Sortieren ziehen")) + '" aria-label="' + esc(T("Zum Sortieren ziehen")) + '">⠿</button>' +
      '<div class="bltext" data-bl-edit="' + esc(x.id) + '" data-noi18n>' + textHTML(x.text) + '</div>' +
      '<button type="button" class="blcheck" role="checkbox" aria-checked="false" data-bl-done="' + esc(x.id) + '" title="' + esc(T("Als erledigt abhaken")) + '" aria-label="' + esc(T("Als erledigt abhaken")) + '"></button></div>' +
      (meta ? '<div class="jmeta" data-noi18n>' + meta + '</div>' : "") + started +
      '<div class="btnrow"><button type="button" class="btn primary" data-bl-start="' + esc(x.id) + '">Starten</button>' +
        '<button type="button" class="btn" data-bl-up="' + esc(x.id) + '"' + (i === 0 ? " disabled" : "") + ' title="' + esc(T("Nach oben")) + '" aria-label="' + esc(T("Nach oben")) + '">↑</button>' +
        '<button type="button" class="btn" data-bl-down="' + esc(x.id) + '"' + (i === n - 1 ? " disabled" : "") + ' title="' + esc(T("Nach unten")) + '" aria-label="' + esc(T("Nach unten")) + '">↓</button>' +
        '<button type="button" class="btn" data-bl-edit="' + esc(x.id) + '">Bearbeiten</button>' +
        '<button type="button" class="btn danger" data-bl-del="' + esc(x.id) + '">Löschen</button></div></div>';
  }

  function html() {
    if (!items) load();
    const head = '<div class="topbar gutter"><button type="button" class="iconbtn mobile-only" data-bl-back title="Zurück"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg></button>' +
      '<div class="brand"><b style="font-size:20px">Backlog</b><span>Ideen für später</span></div><button type="button" class="btn primary" data-bl-new>+ Neu</button></div>';
    if (!items) return head + '<div class="scroll gutter"><div class="empty">Lade …</div></div>';
    const op = openOnes(), dn = doneOnes();
    const list = op.length ? '<div class="bllist" id="blList">' + op.map((x, i) => card(x, i, op.length)).join("") + '</div>'
      : '<div class="jempty"><b>Noch keine Ideen</b><p>Halte hier fest, was ein Agent später erledigen soll. Mit einem Tipp auf Starten wird daraus ein neuer Agent mit dem Text als erster Nachricht.</p><button type="button" class="btn primary" data-bl-new>Erste Idee notieren</button></div>';
    const done = dn.length ? '<details class="bldone" data-bl-doneopen' + (doneOpen ? " open" : "") + '><summary data-noi18n>' + esc(T("Erledigt ({n})", { n: dn.length })) + '</summary><div class="bllist">' + dn.map(x => card(x)).join("") + '</div></details>' : "";
    return head + '<div class="scroll gutter"><div class="jobs">' + list + done + '</div>' +
      '<p class="hint jhint">Agents legen hier über das Werkzeug add_backlog_item des MCP-Servers herdr Folgeaufgaben ab.</p></div>';
  }

  // ---------- Bearbeiten ----------
  let ed = null;
  async function openEditor(id, pre) {
    const x = id ? find(id) : null;
    let projects = [];
    try { projects = (await API.get("/api/projects")).projects || []; } catch (_) {}
    ed = { id: x ? x.id : null, kind: x ? x.kind : (pre && pre.kind) || "", saving: false };
    // Neue Idee ohne Vorgabe: angefangener Text vom letzten Mal (Sheet versehentlich weggewischt)
    const text = x ? x.text : (pre && pre.text) || H.store.get("blDraft", ""), proj = x ? x.project : (pre && pre.project) || "";
    const opts = proj && !projects.includes(proj) ? [proj, ...projects] : projects;
    const kinds = feat().kinds || [];
    const chip = (k, l) => '<button type="button" data-blkind="' + esc(k) + '" aria-pressed="' + (ed.kind === k) + '">' + esc(l) + '</button>';
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter bledit" role="dialog" aria-label="Idee"><div class="grab"></div><h2>' + (x ? "Idee bearbeiten" : "Neue Idee") + '</h2>' +
      '<div class="field"><label for="blText">Aufgabe</label><textarea id="blText" rows="6" placeholder="Was soll ein Agent später tun? Markdown geht.">' + esc(text) + '</textarea>' +
        (H.S.voice ? '<div class="blvoice"><button type="button" class="btn" data-bl-mic>Diktieren</button></div>' : "") + '</div>' +
      '<div class="field"><label for="blProj">Projekt</label><select id="blProj"><option value="">Ohne Projekt</option>' + opts.map(p => '<option' + (p === proj ? " selected" : "") + ' data-noi18n>' + esc(p) + '</option>').join("") + '</select></div>' +
      (kinds.length > 1 || (ed.kind && !kinds.includes(ed.kind)) ? '<div class="field" role="group" aria-labelledby="blKindL"><label id="blKindL">Agent</label><div class="chips">' + chip("", T("Beliebig")) + kinds.map(k => chip(k, kindName(k))).join("") + '</div></div>' : "") +
      '<div class="btnrow"><button type="button" class="btn primary" data-bl-save style="flex:1">Speichern</button>' + '<button type="button" class="btn" data-bl-save="start">Speichern und starten</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>';
    const ta = $("#blText"); if (ta) setTimeout(() => { try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {} }, 0);
  }
  async function save(andStart) {
    if (!ed || ed.saving) return;
    const e = ed, text = ($("#blText") || {}).value || "", project = ($("#blProj") || {}).value || "";
    if (!text.trim()) { toast("Text fehlt"); return; }
    e.saving = true;
    try {
      const body = { text, project, kind: e.kind };
      const r = e.id ? await API.put("/api/backlog/" + encodeURIComponent(e.id), body) : await API.post("/api/backlog", body);
      if (ed === e) { ed = null; H.closeSheet(); }
      if (!e.id) H.store.set("blDraft", "");
      const it = r && r.item;
      if (it && items) { const i = items.findIndex(y => y.id === it.id); if (i >= 0) items[i] = it; else items.unshift(it); paintBadge(); rerender(); }
      if (andStart && it) start(it.id); else toast("Gespeichert");
    } catch (err) { toast(err.message); e.saving = false; }
  }

  // ---------- Starten ----------
  // Öffnet "Neuer Agent" mit Projekt, Agent-Art und Text als erster Nachricht. Das Sheet trägt die ID des Eintrags,
  // startNew (actions.js) meldet nach dem Start den neuen Agent über started() zurück.
  async function start(id) {
    const x = find(id); if (!x) return;
    await H.openSheet(x.project || undefined);
    const sh = $("#sheetHost .sheet"); if (!sh || !$("#nt")) return;
    sh.dataset.backlog = x.id;
    if (x.kind && (feat().kinds || []).includes(x.kind)) { const c = document.querySelector('#kindChips [data-kind="' + x.kind + '"]'); if (c) c.click(); }
    const nt = $("#nt"); nt.value = x.text; nt.rows = Math.min(10, Math.max(3, x.text.split("\n").length));
  }
  function started(id, pane) {
    API.put("/api/backlog/" + encodeURIComponent(id), { started: { pane } }).then(r => {
      if (r && r.item && items) { const i = items.findIndex(y => y.id === id); if (i >= 0) items[i] = r.item; paintBadge(); rerender(); }
    }, e => toast(e.message));
  }
  function gotoAgent(id) {
    const x = find(id), pane = x && x.started && x.started.pane;
    if (pane && byId(pane)) H.openAgent(pane); else toast("Agent läuft nicht mehr");
  }

  // ---------- Ändern, Sortieren, Löschen ----------
  function setDone(id, on) {
    const x = find(id); if (!x) return;
    x.done = on ? Date.now() : null; paintBadge(); rerender();
    API.put("/api/backlog/" + encodeURIComponent(id), { done: on }).catch(e => { toast(e.message); load(); });
  }
  function sendOrder() {
    API.post("/api/backlog/order", { ids: items.map(x => x.id) }).catch(e => { toast(e.message); load(); });
  }
  // Offene Einträge neu anordnen, erledigte bleiben dahinter
  function reorder(ids) {
    const byKey = new Map(items.map(x => [x.id, x]));
    items = [...ids.map(i => byKey.get(i)).filter(Boolean), ...items.filter(x => !ids.includes(x.id))];
    rerender(); sendOrder();
  }
  function move(id, dir) {
    const ids = openOnes().map(x => x.id), i = ids.indexOf(id), j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder(ids);
  }
  function del(id) {
    API.del("/api/backlog/" + encodeURIComponent(id)).then(r => {
      if (items) { items = items.filter(x => x.id !== id); paintBadge(); rerender(); }
      H.showUndo(T("Idee gelöscht"), () => API.post("/api/backlog/restore", { item: r.item, index: r.index }).then(load, e => toast(e.message)));
    }, e => toast(e.message));
  }

  // Ziehen am Griff: die Karte wandert in der Liste mit, beim Loslassen geht die neue Reihenfolge an den Server
  document.addEventListener("pointerdown", e => {
    const g = e.target.closest && e.target.closest("[data-bl-grip]"); if (!g) return;
    const el = g.closest(".blcard"), list = el && el.parentElement; if (!list) return;
    e.preventDefault();
    drag = { el, list, id: el.dataset.blId, moved: false };
    el.classList.add("dragging");
    try { g.setPointerCapture(e.pointerId); } catch (_) {}
  });
  document.addEventListener("pointermove", e => {
    if (!drag) return;
    const y = e.clientY;
    const others = [...drag.list.children].filter(c => c !== drag.el);
    const before = others.find(c => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
    if (before ? before.previousElementSibling !== drag.el : drag.list.lastElementChild !== drag.el) {
      drag.list.insertBefore(drag.el, before || null); drag.moved = true;
    }
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag; drag = null;
    d.el.classList.remove("dragging");
    if (d.moved) reorder([...d.list.children].map(c => c.dataset.blId)); else rerender();
  };
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);
  document.addEventListener("toggle", e => { if (e.target && e.target.hasAttribute && e.target.hasAttribute("data-bl-doneopen")) doneOpen = e.target.open; }, true);

  // ---------- Diktieren über die eingerichtete Transkription ----------
  let rec = null;
  async function mic(btn) {
    if (rec) { rec.stop(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { toast("Aufnehmen geht in diesem Browser nicht"); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (_) { toast("Mikrofon nicht erlaubt (Einstellungen > Safari > Mikrofon)"); return; }
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
    const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined), chunks = [], t0 = Date.now();
    const label = s => { const b = document.querySelector("[data-bl-mic]"); if (b) { b.textContent = T(s); b.classList.toggle("rec", s === "Stopp"); } };
    // Pegel und Stille-Warnung wie im Chat (actions.js meter), neben dem Knopf
    const v = { start: t0 };
    const draw = () => {
      const box = document.querySelector(".blvoice"); if (!box) return;
      box.classList.toggle("vumute", !!v.silent);
      H.vuBars(box, rec === mr && v.levels);
      let hint = box.querySelector(".vuhint");
      if (v.silent && rec === mr) { if (!hint) { hint = document.createElement("span"); hint.className = "vuhint"; box.appendChild(hint); } hint.textContent = T("Kein Ton vom Mikrofon"); }
      else if (hint) hint.remove();
    };
    rec = mr;
    mr.ondataavailable = ev => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    mr.onstop = () => {
      rec = null; if (v.vuStop) v.vuStop(); draw(); stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(chunks, { type: mr.mimeType || type || "audio/webm" });
      if (Date.now() - t0 < 700 || !blob.size) { label("Diktieren"); toast("Zu kurz, nichts aufgenommen"); return; }
      label("Wird in Text umgewandelt …");
      const ext = (/(webm|mp4|ogg|wav|mpeg|aac)/.exec(blob.type || "") || [, "mp4"])[1];
      const form = new FormData(); form.append("audio", blob, "aufnahme." + ext);
      API.upload("/api/transcribe", form).then(r => {
        const text = String((r && r.text) || "").trim(), ta = $("#blText");
        if (!text) { toast("Nichts verstanden"); return; }
        if (ta) { ta.value = (ta.value ? ta.value.replace(/\s*$/, " ") : "") + text; ta.focus(); if (ed && !ed.id) H.store.set("blDraft", ta.value); }
      }, err => toast(err.message)).finally(() => label("Diktieren"));
    };
    try { mr.start(1000); label("Stopp"); H.vuMeter(stream, v, draw); } catch (_) { rec = null; stream.getTracks().forEach(t => t.stop()); toast("Aufnehmen ging nicht"); }
  }

  // Neue Idee anlegen, optional vorbelegt (Teilen-Menü) und mit Wechsel in den Backlog (Kurzbefehl am App-Symbol)
  function openNew(pre) {
    if (pre && pre.tab && state.tab !== "backlog") H.setTab("backlog");
    openEditor(null, pre);
  }

  document.addEventListener("input", e => { if (e.target && e.target.id === "blText" && ed && !ed.id) H.store.set("blDraft", e.target.value); });
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-bl-new], [data-bl-back], [data-bl-edit], [data-bl-start], [data-bl-up], [data-bl-down], [data-bl-del], [data-bl-done], [data-bl-goto], [data-bl-save], [data-bl-mic], [data-blkind]");
    if (!t || (e.target.closest("a") && !t.matches("button"))) return;
    const d = t.dataset;
    if (t.hasAttribute("data-bl-new")) { openNew(); return; }
    if (t.hasAttribute("data-bl-back")) { H.setTab(state.list); return; }
    if (d.blEdit) { openEditor(d.blEdit); return; }
    if (d.blStart) { start(d.blStart); return; }
    if (d.blUp) { move(d.blUp, -1); return; }
    if (d.blDown) { move(d.blDown, 1); return; }
    if (d.blDel) { del(d.blDel); return; }
    if (d.blDone) { setDone(d.blDone, t.getAttribute("aria-checked") !== "true"); return; }
    if (d.blGoto) { gotoAgent(d.blGoto); return; }
    if (t.hasAttribute("data-bl-save")) { save(d.blSave === "start"); return; }
    if (t.hasAttribute("data-bl-mic")) { mic(t); return; }
    if (t.hasAttribute("data-blkind") && ed) {
      ed.kind = d.blkind;
      t.parentElement.querySelectorAll("[data-blkind]").forEach(c => c.setAttribute("aria-pressed", String(c === t)));
    }
  });

  window.HerdrBacklog = { html, render, load, openNew, started };
  load();
})();
