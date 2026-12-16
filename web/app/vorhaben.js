// herdr App, Teil vorhaben.js. Vorhaben eines Leitagents als Karte im Chat: der Plan zur Freigabe (Teilaufgaben mit Haken,
// Hinweis, Freigeben oder Ablehnen) und danach der Stand (Zustand je Teilaufgabe, Kosten, Alle stoppen). Im Chat eines
// Teilagents steht nur die Zeile "Teil von: <Ziel>". Die Daten kommen aus dem Zustand (missions), gerendert wird im
// Chat über dem Verlauf (feedParts in chat.js ruft vorhabenParts).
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
  // Text, der in der Karte gekürzt wird (drei Zeilen): nur dann gibt es Mehr
  const cut = s => String(s || "").length > 160 || String(s || "").split("\n").length > 3;

  // Eingaben je Vorhaben: { key, off: abgewählte Teilaufgaben, note, open: aufgeklappte, busy }
  const ui = {};
  const planTasks = m => m.tasks.filter(t => t.state === "proposed");
  const isPlan = m => !!m.awaiting && planTasks(m).length > 0;
  const planKey = m => m.id + ":" + planTasks(m).map(t => t.id).join(",");
  function uiOf(m) {
    const key = planKey(m);
    let u = ui[m.id];
    if (!u || u.key !== key) u = ui[m.id] = { key, off: new Set(), note: "", open: new Set(), busy: false };
    return u;
  }
  const chosen = (m, u) => planTasks(m).filter(t => !u.off.has(t.id)).map(t => t.id);

  // Zustand in Worten; status ist der Zustand des laufenden Agents (blocked: wartet auf dich)
  function stateWord(t, live) {
    if (t.state === "approved") return T("freigegeben");
    if (t.state === "dropped") return T("abgelehnt");
    if (t.state === "done") return T("fertig");
    if (t.state === "ended") return T("beendet");
    if (t.state === "running") { const s = t.status || (live && live.status); return s === "blocked" ? T("wartet auf dich") : s === "done" ? T("fertig") : T("läuft"); }
    return "";
  }

  // Eine Teilaufgabe im Plan: Haken, Kopf (Titel oder Projekt), Projekt, Art und Modell, Marken, Text auf drei Zeilen
  function taskHTML(t, u) {
    const id = "vhT" + esc(u.key.split(":")[0]) + "-" + esc(t.id), open = u.open.has(t.id);
    const title = t.title || t.project;
    const meta = [t.title ? t.project : "", kindName(t.kind), t.model ? modelOf(t.kind, t.model) : ""].filter(Boolean).join(" · ");
    return '<div class="vhtask' + (open ? " open" : "") + '" data-vh-task="' + esc(t.id) + '">' +
      '<label class="vhtick"><input type="checkbox" data-vh-tick="' + esc(t.id) + '" id="' + id + 'c" aria-labelledby="' + id + 'h"' + (u.off.has(t.id) ? "" : " checked") + (u.busy ? " disabled" : "") + '></label>' +
      '<div class="vhbody"><div class="vhhead2" id="' + id + 'h" data-noi18n><b>' + esc(title) + '</b>' +
        (t.autonomous ? ' <span class="originmark automark" data-i18n title="' + esc(T("Autonom: arbeitet ohne Rückfragen bis zum gemergten PR und beendet sich dann selbst")) + '">' + esc(T("Autonom")) + '</span>' : "") + '</div>' +
      '<div class="vhmeta" data-noi18n>' + esc(meta) + (t.branch ? (meta ? " · " : "") + '<code>' + esc(t.branch) + '</code>' : "") + '</div>' +
      '<div class="vhtext" data-noi18n>' + esc(t.task) + '</div>' +
      (cut(t.task) ? '<button type="button" class="vhmore" data-vh-more="' + esc(t.id) + '" aria-expanded="' + open + '">' + esc(T(open ? "Weniger" : "Mehr")) + '</button>' : "") + '</div></div>';
  }
  const goLabel = n => (n ? T("{n} freigeben", { n }) : T("Freigeben"));
  // Formular des Plans: bleibt stehen, solange es derselbe Plan ist
  function formHTML(m, u) {
    const n = chosen(m, u).length, nid = "vhN" + esc(m.id);
    return '<div class="vhform" data-vh-plan="' + esc(u.key) + '">' +
      '<div class="vhtitle"><b>' + esc(T("Plan zur Freigabe")) + '</b></div><div class="vhgoal" data-noi18n>' + esc(m.goal) + '</div>' +
      planTasks(m).map(t => taskHTML(t, u)).join("") +
      '<label class="vhlabel" for="' + nid + '">' + esc(T("Hinweis an den Leitagent (optional)")) + '</label>' +
      '<textarea id="' + nid + '" class="vhnote" data-vh-note rows="2"' + (u.busy ? " disabled" : "") + '>' + esc(u.note) + '</textarea>' +
      '<div class="btnrow vhbtns"><button type="button" class="btn primary" data-vh-go' + (!n || u.busy ? " disabled" : "") + '>' + esc(goLabel(n)) + '</button>' +
      '<button type="button" class="btn" data-vh-no' + (u.busy ? " disabled" : "") + '>' + esc(T("Ablehnen")) + '</button></div></div>';
  }
  // Stand: Zeile je Teilaufgabe, die nicht mehr zur Freigabe steht, Kosten, Alle stoppen. Gestartete öffnen ihren Chat.
  function statusHTML(m, agents, plan) {
    const rows = m.tasks.filter(t => t.state !== "proposed");
    if (plan && !rows.length) return "";
    const live = t => (agents || []).find(x => x.id === t.agent);
    const row = t => {
      const inner = '<span class="vhname" data-noi18n>' + esc(t.title || t.task || t.project) + '</span><span class="vhstate vhs-' + esc(t.state) + '">' + esc(stateWord(t, live(t))) + '</span>';
      return t.agent && t.state === "running"
        ? '<button type="button" class="vhrow" data-vh-open="' + esc(t.agent) + '">' + inner + '</button>'
        : '<div class="vhrow">' + inner + '</div>';
    };
    return '<div class="vhstatus">' + (plan ? "" : '<div class="vhtitle"><b>' + esc(T("Vorhaben")) + '</b></div><div class="vhgoal" data-noi18n>' + esc(m.goal) + '</div>') +
      rows.map(row).join("") +
      (typeof m.cost === "number" ? '<div class="vhcost" data-noi18n>' + esc(T("Kosten: {betrag}", { betrag: usd(m.cost) })) + '</div>' : "") +
      '<div class="btnrow vhbtns"><button type="button" class="btn danger" data-vh-stop>' + esc(T("Alle stoppen")) + '</button></div></div>';
  }
  // Die ganze Karte (rein aus Vorhaben und Agents plus den Eingaben; zum Testen und für den ersten Aufbau)
  function cardHTML(m, agents) {
    if (!m) return "";
    const plan = isPlan(m);
    return '<section class="vhcard" data-vh="' + esc(m.id) + '" aria-label="' + esc(T(plan ? "Plan zur Freigabe" : "Vorhaben")) + '">' +
      (plan ? formHTML(m, uiOf(m)) : "") + statusHTML(m, agents, plan) + '</section>';
  }

  // Für den Chat (feedParts): beim Leitagent der Platzhalter der Karte, beim Teilagent die Zeile "Teil von"
  function partsOf(a) {
    if (a.lead) {
      const m = missions().find(x => x.lead === a.id);
      if (m) return ['<div class="vhhost" data-vh-host="' + esc(a.id) + '"></div>'];
    } else if (a.parent) {
      const m = missions().find(x => x.lead === a.parent);
      if (m) return ['<button type="button" class="vhparent" data-vh-lead="' + esc(a.parent) + '" data-noi18n>' + esc(T("Teil von: {ziel}", { ziel: m.goal })) + '</button>'];
    }
    return [];
  }
  let shown = { id: "", html: "" };   // was der Chat zuletzt von hier bekommen hat
  function vorhabenParts(a) {
    const p = partsOf(a);
    shown = { id: a.id, html: p.join("") };
    if (a.lead && p.length) queueMicrotask(() => mount(a.id));
    return p;
  }
  // Nach einer Zustandsmeldung (start.js): Karte nachführen, ohne den Chat neu zu zeichnen. Wahr, wenn der Chat neu
  // gezeichnet werden muss, weil die Karte neu erscheint, verschwindet oder die Zeile "Teil von" sich ändert.
  function vorhabenSync() {
    const a = H.state && H.state.agent ? H.byId(H.state.agent) : null;
    if (!a || H.state.view !== "chat") return false;
    if (partsOf(a).join("") !== (shown.id === a.id ? shown.html : "")) return true;
    if (a.lead) mount(a.id);
    return false;
  }
  // Platzhalter füllen: anderer Plan oder Stand ohne Formular: alles; derselbe Plan: nur den Stand darunter
  function mount(leadId) {
    const host = document.querySelector('[data-vh-host="' + (window.CSS && CSS.escape ? CSS.escape(leadId) : leadId) + '"]');
    if (!host) return;
    const m = missions().find(x => x.lead === leadId);
    if (!m) { host.innerHTML = ""; host._vhAll = ""; return; }
    const plan = isPlan(m), agents = (H.S && H.S.agents) || [];
    if (plan && host._vhKey === planKey(m) && host.querySelector(".vhform")) {
      const html = statusHTML(m, agents, true);
      if (html !== host._vhStatus) { host._vhStatus = html; setStatus(host, html); }
      return;
    }
    const html = cardHTML(m, agents);
    host._vhKey = plan ? planKey(m) : "";
    if (html !== host._vhAll || !host.firstChild) { host._vhAll = html; host.innerHTML = html; }
    host._vhStatus = plan ? statusHTML(m, agents, true) : null;
  }
  function setStatus(host, html) {
    let box = host.querySelector(".vhstatus");
    const t = document.createElement("div"); t.innerHTML = html;
    const n = t.firstElementChild;
    if (box && n) box.replaceWith(n); else if (box) box.remove(); else if (n) host.querySelector(".vhcard").appendChild(n);
  }
  const hostOf = el => el.closest("[data-vh-host]");
  const missionOf = el => { const c = el.closest("[data-vh]"); return c && missions().find(x => x.id === c.dataset.vh); };

  function paintButtons(card, m, u) {
    const n = chosen(m, u).length, go = card.querySelector("[data-vh-go]"), no = card.querySelector("[data-vh-no]");
    if (go) { go.textContent = goLabel(n); go.disabled = !n || u.busy; }
    if (no) no.disabled = u.busy;
    card.querySelectorAll("[data-vh-tick], [data-vh-note]").forEach(e => { e.disabled = u.busy; });
  }
  // Antwort an den Leitagent. Bei Erfolg bleibt die Karte gesperrt, bis der Zustand den Plan nicht mehr zeigt; bei einem
  // Fehler (z. B. der Plan hat sich geändert) kommt der Hinweis als Toast und die Karte ist wieder bedienbar.
  async function decide(card, m, approve) {
    const u = uiOf(m);
    if (u.busy) return;
    u.busy = true; paintButtons(card, m, u);
    try {
      await API.post("/api/missions/" + enc(m.id) + "/decide", { approve, note: u.note });
      if (H.refreshState) H.refreshState();
      // Steht der Plan nach kurzer Zeit noch da (Aktualisierung gescheitert, Server unverändert): wieder freigeben
      setTimeout(() => {
        const cur = missions().find(x => x.id === m.id);
        if (!u.busy || ui[m.id] !== u || !cur || !isPlan(cur) || planKey(cur) !== u.key) return;
        u.busy = false;
        const c = [...document.querySelectorAll("[data-vh]")].find(x => x.dataset.vh === m.id); if (c) paintButtons(c, cur, u);
      }, H.vhUnlockMs || 8000);
    } catch (e) {
      u.busy = false; toast(e.message);
      const c = [...document.querySelectorAll("[data-vh]")].find(x => x.dataset.vh === m.id); if (c) paintButtons(c, m, u);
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
        t.closest(".vhtask").classList.toggle("open", open);
        t.setAttribute("aria-expanded", String(open)); t.textContent = T(open ? "Weniger" : "Mehr");
        return;
      }
      if (t.hasAttribute("data-vh-go")) { if (!t.disabled) decide(card, m, chosen(m, uiOf(m))); return; }
      if (t.hasAttribute("data-vh-no")) { if (!t.disabled) decide(card, m, []); return; }
      if (t.hasAttribute("data-vh-stop")) {
        confirmSheet(T("Alle stoppen?"), T("Die laufenden Teilagents werden beendet, offene Teilaufgaben verworfen und das Vorhaben endet. Der Leitagent selbst bleibt."), [
          { l: T("Alle stoppen"), kind: "danger", act: () => stop(m) }, { l: T("Abbrechen") }]);
      }
    });
  }
  bind(document);
  H.share({ vorhabenParts, vorhabenSync });
  window.Vorhaben = { cardHTML, bind };
})();
