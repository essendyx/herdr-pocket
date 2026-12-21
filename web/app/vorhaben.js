// herdr App, Teil vorhaben.js. Vorhaben eines Leitagents als Karte im Chat: der Plan zur Freigabe (Teilaufgaben mit Haken,
// Hinweis, Freigeben oder Ablehnen) und danach der Stand (Zustand je Teilaufgabe, Kosten, Alle stoppen). Im Chat eines
// Teilagents steht nur die Zeile "Teil von: <Ziel>". Die Daten kommen aus dem Zustand (missions), gerendert wird im
// Chat (feedParts in chat.js ruft vorhabenParts): ein Plan zur Freigabe am Ende des Verlaufs bei den anderen
// Entscheidungskarten (dort öffnet der Chat), der Stand und die Zeile "Teil von" über dem Verlauf. Gefüllt wird die Karte
// in renderMain, bevor der Chat seine Scroll-Position setzt (vorhabenMount).
// Der Chat zeichnet bei jeder Zustandsmeldung neu. Damit Haken, Hinweis, Fokus und aufgeklappte Texte nicht verloren gehen,
// steht die Karte in einem festen Platzhalter (der Chat lässt ihn stehen), den mount füllt: das Formular des Plans nur
// dann neu, wenn es ein anderer Plan ist (gleiche Vorhaben-Kennung und gleiche vorgeschlagene Teilaufgaben), sonst nur
// der Stand darunter. Die Eingaben stehen zusätzlich in ui, damit sie auch einen Wechsel des Chats überstehen.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { API, esc, T } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const toast = (...a) => H.toast(...a);
  const openAgent = (...a) => H.openAgent(...a);
  const confirmSheet = (...a) => H.confirmSheet(...a);
  const usd = x => (H.usd ? H.usd(x) : String(x));

  const enc = encodeURIComponent;
  const missions = () => (H.S && H.S.missions) || [];
  const kindName = k => (H.KIND_CHIP || {})[k] || (H.KIND_NAME || {})[k] || k || "";
  // Modellname der Art entsprechend (agent-neutral, wie im Chat)
  const modelOf = (kind, m) => (H.engModelName ? H.engModelName(kind || "claude", m) : m);
  // Modus und Effort mit den Anzeigenamen der App (wie in der Zeile über dem Chat)
  const modeOf = (kind, v) => ((kind || "claude") === "claude" ? ((H.MODE || {})[v] || {}).s || v : H.engModeName ? H.engModeName(kind, v) : v);
  const effOf = v => (H.EFF || {})[v] || v;

  // Eingaben je Vorhaben: { key, off: abgewählte Teilaufgaben, note, open: aufgeklappte, busy, fresh, hold }
  // fresh: dieses Formular hat ein anderes desselben Vorhabens ersetzt (Hinweis "Neuer Vorschlag"); hold: Knöpfe danach kurz
  // gesperrt, damit ein Tipp, der dem alten Plan galt, nicht den neuen freigibt
  const ui = {};
  const planTasks = m => m.tasks.filter(t => t.state === "proposed");
  const isPlan = m => !!m.awaiting && planTasks(m).length > 0;
  const planKey = m => m.id + ":" + planTasks(m).map(t => t.id).join(",");
  function uiOf(m) {
    const key = planKey(m);
    let u = ui[m.id];
    if (!u || u.key !== key) {
      const fresh = !!u;
      u = ui[m.id] = { key, off: new Set(), note: "", open: new Set(), busy: false, fresh, hold: fresh };
      if (fresh) setTimeout(() => { if (ui[m.id] !== u) return; u.hold = false; repaint(m.id); }, H.vhHoldMs || 1500);
    }
    return u;
  }
  const chosen = (m, u) => planTasks(m).filter(t => !u.off.has(t.id)).map(t => t.id);
  const cardOf = id => [...document.querySelectorAll("[data-vh]")].find(x => x.dataset.vh === id);
  function repaint(id) {
    const m = missions().find(x => x.id === id), c = cardOf(id);
    if (m && c && isPlan(m)) paintButtons(c, m, uiOf(m));
  }

  // Zustand in Worten; status ist der Zustand des laufenden Agents (blocked: wartet auf dich)
  function stateWord(t, live) {
    if (t.state === "approved") return T("freigegeben");
    if (t.state === "dropped") return T("abgelehnt");
    if (t.state === "done") return T("fertig");
    if (t.state === "ended") return T("beendet");
    if (t.state === "running") { const s = t.status || (live && live.status); return s === "blocked" ? T("wartet auf dich") : s === "done" ? T("fertig") : T("läuft"); }
    return "";
  }

  // Eine Teilaufgabe im Plan: Haken, fett der Titel (ohne Titel "Teilaufgabe n"), darunter immer an derselben Stelle Projekt,
  // Art, Modell, Modus, Effort und Branch, Marken, Text auf drei Zeilen. Mehr steht immer im HTML; fitMore blendet es aus,
  // wo der Text nach dem Messen ganz zu sehen ist.
  function taskHTML(t, u, n) {
    const id = "vhT" + esc(u.key.split(":")[0]) + "-" + esc(t.id), open = u.open.has(t.id);
    const head = t.title || T("Teilaufgabe {n}", { n });
    const meta = [t.project, kindName(t.kind), t.model ? modelOf(t.kind, t.model) : "", t.mode ? T(modeOf(t.kind, t.mode)) : "", t.effort ? T(effOf(t.effort)) : ""].filter(Boolean).join(" · ");
    return '<div class="vhtask' + (open ? " open" : "") + '" data-vh-task="' + esc(t.id) + '">' +
      '<label class="vhtick"><input type="checkbox" data-vh-tick="' + esc(t.id) + '" id="' + id + 'c" aria-label="' + esc(T("{name}, Projekt {projekt}", { name: head, projekt: t.project })) + '"' + (u.off.has(t.id) ? "" : " checked") + (u.busy ? " disabled" : "") + '></label>' +
      '<div class="vhbody"><div class="vhhead2" id="' + id + 'h" data-noi18n><b>' + esc(head) + '</b>' +
        (t.autonomous ? ' <span class="originmark automark" data-i18n title="' + esc(T("Autonom: arbeitet ohne Rückfragen bis zum gemergten PR und beendet sich dann selbst")) + '">' + esc(T("Autonom")) + '</span>' : "") + '</div>' +
      '<div class="vhmeta" data-noi18n>' + esc(meta) + (t.branch ? (meta ? " · " : "") + '<code>' + esc(t.branch) + '</code>' : "") + '</div>' +
      '<div class="vhtext" data-noi18n>' + esc(t.task) + '</div>' +
      '<button type="button" class="vhmore" data-vh-more="' + esc(t.id) + '" aria-expanded="' + open + '">' + esc(T(open ? "Weniger" : "Mehr")) + '</button></div></div>';
  }
  // Mehr nur, wo der Text wirklich gekürzt ist: nach dem Einsetzen messen, ebenso nach einer Größenänderung. Ohne
  // Messmöglichkeit (nichts ausgelegt, Höhe 0) bleibt Mehr stehen: lieber einmal zu viel als still gekürzt. Aufgeklappt
  // bleibt Weniger stehen.
  function fitMore(root) {
    if (!root) return;
    root.querySelectorAll(".vhtask").forEach(el => {
      const b = el.querySelector("[data-vh-more]"), x = el.querySelector(".vhtext");
      if (!b || !x) return;
      const fits = !el.classList.contains("open") && x.clientHeight > 0 && x.scrollHeight <= x.clientHeight + 1;
      if (b.hidden !== fits) b.hidden = fits;
    });
  }
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(es => {
    for (const e of es) { if (e.target.isConnected) fitMore(e.target); else ro.unobserve(e.target); }
  }) : null;
  if (!ro) window.addEventListener("resize", () => document.querySelectorAll("[data-vh-host]").forEach(fitMore));
  const goLabel = n => (n ? T("{n} freigeben", { n }) : T("Freigeben"));
  // Formular des Plans: bleibt stehen, solange es derselbe Plan ist
  function formHTML(m, u) {
    const n = chosen(m, u).length, nid = "vhN" + esc(m.id), locked = u.busy || u.hold;
    return '<div class="vhform" data-vh-plan="' + esc(u.key) + '">' +
      '<div class="vhtitle"><b>' + esc(T("Plan zur Freigabe")) + '</b>' + (u.fresh ? '<span class="vhnew">' + esc(T("Neuer Vorschlag")) + '</span>' : "") + '</div><div class="vhgoal" data-noi18n>' + esc(m.goal) + '</div>' +
      planTasks(m).map((t, i) => taskHTML(t, u, i + 1)).join("") +
      '<label class="vhlabel" for="' + nid + '">' + esc(T("Hinweis an den Leitagent (optional)")) + '</label>' +
      '<textarea id="' + nid + '" class="vhnote" data-vh-note rows="2"' + (u.busy ? " disabled" : "") + '>' + esc(u.note) + '</textarea>' + (u.busy ? "" : H.dictBtn("vhN" + m.id)) +
      '<div class="btnrow vhbtns"><button type="button" class="btn primary" data-vh-go' + (!n || locked ? " disabled" : "") + '>' + esc(goLabel(n)) + '</button>' +
      '<button type="button" class="btn" data-vh-no' + (locked ? " disabled" : "") + '>' + esc(T("Ablehnen")) + '</button></div></div>';
  }
  // Stand: Zeile je Teilaufgabe, die nicht mehr zur Freigabe steht, Kosten, Alle stoppen (nur wenn etwas freigegeben ist oder
  // läuft). Jede Zeile mit offenem Teilagent (auch fertig) öffnet seinen Chat.
  function statusHTML(m, agents, plan) {
    const rows = m.tasks.filter(t => t.state !== "proposed");
    if (plan && !rows.length) return "";
    const live = t => (agents || []).find(x => x.id === t.agent);
    const row = t => {
      const inner = '<span class="vhname" data-noi18n>' + esc(t.title || t.task || t.project) + '</span><span class="vhstate vhs-' + esc(t.state) + '">' + esc(stateWord(t, live(t))) + '</span>';
      return t.agent
        ? '<button type="button" class="vhrow" data-vh-open="' + esc(t.agent) + '">' + inner + '</button>'
        : '<div class="vhrow">' + inner + '</div>';
    };
    return '<div class="vhstatus">' + (plan ? "" : '<div class="vhtitle"><b>' + esc(T("Vorhaben")) + '</b></div><div class="vhgoal" data-noi18n>' + esc(m.goal) + '</div>') +
      rows.map(row).join("") +
      (typeof m.cost === "number" ? '<div class="vhcost" data-noi18n>' + esc(T("Kosten: {betrag}", { betrag: usd(m.cost) })) + '</div>' : "") +
      (m.tasks.some(t => t.state === "approved" || t.state === "running" || t.state === "done") ? '<div class="btnrow vhbtns"><button type="button" class="btn danger" data-vh-stop>' + esc(T("Alle stoppen")) + '</button></div>' : "") + '</div>';
  }
  // Die ganze Karte (rein aus Vorhaben und Agents plus den Eingaben; zum Testen und für den ersten Aufbau)
  function cardHTML(m, agents) {
    if (!m) return "";
    const plan = isPlan(m);
    return '<section class="vhcard" data-vh="' + esc(m.id) + '" aria-label="' + esc(T(plan ? "Plan zur Freigabe" : "Vorhaben")) + '">' +
      (plan ? formHTML(m, uiOf(m)) : "") + statusHTML(m, agents, plan) + '</section>';
  }

  // Für den Chat (feedParts): beim Leitagent der Platzhalter der Karte (top: über dem Verlauf, end: Plan zur Freigabe am
  // Ende bei den Entscheidungskarten), beim Teilagent die Zeile "Teil von" oben
  function partsOf(a) {
    const out = { top: [], end: [] };
    if (a.lead) {
      const m = missions().find(x => x.lead === a.id);
      if (m) { const at = isPlan(m) ? "end" : "top"; out[at].push('<div class="vhhost" data-vh-host="' + esc(a.id) + '" data-vh-at="' + at + '"></div>'); }
    } else if (a.parent) {
      const m = missions().find(x => x.lead === a.parent);
      if (m) out.top.push('<button type="button" class="vhparent" data-vh-lead="' + esc(a.parent) + '" data-noi18n>' + esc(T("Teil von: {ziel}", { ziel: m.goal })) + '</button>');
    }
    return out;
  }
  const sig = p => p.top.join("") + "|" + p.end.join("");
  let shown = { id: "", html: "" };   // was der Chat zuletzt von hier bekommen hat
  function vorhabenParts(a) {
    const p = partsOf(a);
    shown = { id: a.id, html: sig(p) };
    return p;
  }
  // renderMain nach dem Abgleich des Verlaufs, bevor die Scroll-Position gesetzt wird: Karte füllen
  function vorhabenMount(a) { if (a && a.lead) mount(a.id); }
  // Nach einer Zustandsmeldung (start.js): Karte nachführen, ohne den Chat neu zu zeichnen. Wahr, wenn der Chat neu
  // gezeichnet werden muss, weil die Karte neu erscheint, verschwindet oder die Zeile "Teil von" sich ändert.
  function vorhabenSync() {
    // Eingaben zu Plänen, über die schon entschieden ist, vergessen (ein späterer Plan ist dann kein "Neuer Vorschlag")
    for (const id of Object.keys(ui)) { const m = missions().find(x => x.id === id); if (!m || !isPlan(m)) delete ui[id]; }
    const a = H.state && H.state.agent ? H.byId(H.state.agent) : null;
    if (!a || H.state.view !== "chat") return false;
    if (sig(partsOf(a)) !== (shown.id === a.id ? shown.html : "")) return true;
    if (!a.lead) return false;
    // Stand der Chat unten, bleibt er dort, auch wenn die Karte wächst
    const fs = document.getElementById("feedScroll"), stick = !!fs && fs.clientHeight > 0 && fs.scrollHeight - fs.scrollTop - fs.clientHeight < 60;
    mount(a.id);
    if (stick) fs.scrollTop = fs.scrollHeight;
    return false;
  }
  // Platzhalter füllen: anderer Plan oder Stand ohne Formular: alles; derselbe Plan: nur den Stand darunter
  function mount(leadId) {
    const host = document.querySelector('[data-vh-host="' + (window.CSS && CSS.escape ? CSS.escape(leadId) : leadId) + '"]');
    if (!host) return;
    const m = missions().find(x => x.lead === leadId);
    if (!m) { host.innerHTML = ""; host._vhAll = ""; return; }
    const plan = isPlan(m), agents = (H.S && H.S.agents) || [];
    if (!plan) delete ui[m.id];
    if (ro && !host._vhRo) { ro.observe(host); host._vhRo = true; }
    if (plan && host._vhKey === planKey(m) && host.querySelector(".vhform")) {
      const html = statusHTML(m, agents, true);
      if (html !== host._vhStatus) { host._vhStatus = html; setStatus(host, html); }
      return;
    }
    const html = cardHTML(m, agents);
    host._vhKey = plan ? planKey(m) : "";
    if (html !== host._vhAll || !host.firstChild) { host._vhAll = html; host.innerHTML = html; fitMore(host); }
    host._vhStatus = plan ? statusHTML(m, agents, true) : null;
  }
  function setStatus(host, html) {
    let box = host.querySelector(".vhstatus");
    const t = document.createElement("div"); t.innerHTML = html;
    const n = t.firstElementChild;
    if (box && n) box.replaceWith(n); else if (box) box.remove(); else if (n) host.querySelector(".vhcard").appendChild(n);
  }
  const missionOf = el => { const c = el.closest("[data-vh]"); return c && missions().find(x => x.id === c.dataset.vh); };

  function paintButtons(card, m, u) {
    const n = chosen(m, u).length, go = card.querySelector("[data-vh-go]"), no = card.querySelector("[data-vh-no]");
    if (go) { go.textContent = goLabel(n); go.disabled = !n || u.busy || u.hold; }
    if (no) no.disabled = u.busy || u.hold;
    card.querySelectorAll("[data-vh-tick], [data-vh-note]").forEach(e => { e.disabled = u.busy; });
  }
  // Antwort an den Leitagent. approve und shown kommen aus dem, was die Karte zeigt (angehakte und gezeigte Teilaufgaben); der
  // Server lehnt mit 409 ab, wenn shown nicht mehr der vorgeschlagene Plan ist. Bei Erfolg bleibt die Karte gesperrt, bis der
  // Zustand den Plan nicht mehr zeigt; bei einem Fehler kommt der Hinweis als Toast, die Karte ist wieder bedienbar und der
  // Zustand wird neu geladen.
  async function decide(card, m, approve, shown) {
    const u = uiOf(m);
    if (u.busy || u.hold) return;
    u.busy = true; paintButtons(card, m, u);
    try {
      await API.post("/api/missions/" + enc(m.id) + "/decide", { approve, note: u.note, shown });
      if (H.refreshState) H.refreshState();
      // Steht der Plan nach kurzer Zeit noch da (Aktualisierung gescheitert, Server unverändert): wieder freigeben
      setTimeout(() => {
        const cur = missions().find(x => x.id === m.id);
        if (!u.busy || ui[m.id] !== u || !cur || !isPlan(cur) || planKey(cur) !== u.key) return;
        u.busy = false;
        const c = cardOf(m.id); if (c) paintButtons(c, cur, u);
      }, H.vhUnlockMs || 8000);
    } catch (e) {
      u.busy = false; toast(e.message);
      const c = cardOf(m.id); if (c) paintButtons(c, m, u);
      if (H.refreshState) H.refreshState();
    }
  }
  const stopping = new Set();
  async function stop(m) {
    if (stopping.has(m.id)) return;
    stopping.add(m.id);
    try { await API.post("/api/missions/" + enc(m.id) + "/stop"); toast(T("Alles gestoppt")); if (H.refreshState) H.refreshState(); }
    catch (e) { toast(e.message); }
    finally { stopping.delete(m.id); }
  }

  // Ereignisse, einmal für das ganze Dokument (die Karte wird nur eingesetzt, nie neu gebunden)
  function bind(root) {
    root.addEventListener("change", e => {
      const t = e.target.closest && e.target.closest("[data-vh-tick]"), m = t && missionOf(t);
      if (!m) return;
      const u = uiOf(m);
      if (t.checked) u.off.delete(t.dataset.vhTick); else u.off.add(t.dataset.vhTick);
      paintButtons(t.closest("[data-vh]"), m, u);
    });
    root.addEventListener("input", e => {
      const t = e.target.closest && e.target.closest("[data-vh-note]"), m = t && missionOf(t);
      if (m) uiOf(m).note = t.value;
    });
    root.addEventListener("click", e => {
      const t = e.target.closest && e.target.closest("[data-vh-more], [data-vh-go], [data-vh-no], [data-vh-stop], [data-vh-open], [data-vh-lead]");
      if (!t) return;
      if (t.dataset.vhLead) { openAgent(t.dataset.vhLead); return; }
      if (t.dataset.vhOpen) { openAgent(t.dataset.vhOpen); return; }
      const m = missionOf(t);
      if (!m) return;
      const card = t.closest("[data-vh]");
      if (t.dataset.vhMore) {
        const u = uiOf(m), id = t.dataset.vhMore, open = !u.open.has(id);
        if (open) u.open.add(id); else u.open.delete(id);
        const task = t.closest(".vhtask");
        task.classList.toggle("open", open);
        t.setAttribute("aria-expanded", String(open)); t.textContent = T(open ? "Weniger" : "Mehr");
        if (!open) fitMore(task.parentNode);
        return;
      }
      if (t.hasAttribute("data-vh-go") || t.hasAttribute("data-vh-no")) {
        if (t.disabled) return;
        // Nur, was die Karte zeigt: zeigt sie einen anderen Plan als der Zustand, nichts senden und neu aufbauen
        const form = t.closest(".vhform");
        if (!form || !isPlan(m) || form.dataset.vhPlan !== planKey(m)) { const h = t.closest("[data-vh-host]"); if (h) mount(h.dataset.vhHost); return; }
        const shown = [...form.querySelectorAll("[data-vh-task]")].map(x => x.dataset.vhTask);
        const approve = t.hasAttribute("data-vh-go") ? [...form.querySelectorAll("[data-vh-tick]")].filter(x => x.checked).map(x => x.dataset.vhTick) : [];
        decide(card, m, approve, shown);
        return;
      }
      if (t.hasAttribute("data-vh-stop")) {
        confirmSheet(T("Alle stoppen?"), T("Alle gestarteten Teilagents, deren Fenster noch offen ist, werden beendet (auch fertige), offene Teilaufgaben verworfen und das Vorhaben endet. Der Leitagent selbst bleibt."), [
          { l: T("Alle stoppen"), kind: "danger", act: () => stop(m) }, { l: T("Abbrechen") }]);
      }
    });
  }
  bind(document);
  H.share({ vorhabenParts, vorhabenSync, vorhabenMount });
  window.Vorhaben = { cardHTML, bind };
})();
