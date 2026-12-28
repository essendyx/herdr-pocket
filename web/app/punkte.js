// herdr App, Teil punkte.js. Seite „Offene Punkte“ (Tab points, #points): was Agents offen gelassen haben (server/uebergabe.ts), nach
// Projekt gruppiert, mit einem Tipp erledigt, auf Knopfdruck von einem Agent am Projektstand geprüft (server/punktecheck.ts).
// Änderungen kommen über den WebSocket ("handover") auf alle Geräte.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { API, esc, state, T, PL, toast, store } = H;
  const FEW = 10;   // bis hier stehen alle Projekte offen, darüber zugeklappt
  let v = null, loading = false, again = false, filter = "all", doneOpen = false, busy = new Set(), starting = new Set();
  const folds = {};   // Projekt: vom Nutzer auf- (true) oder zugeklappt (false)

  function load() {
    if (loading) { again = true; return; }
    loading = true;
    API.get("/api/handover").then(got, () => {}).finally(() => { loading = false; if (again) { again = false; load(); } });
  }
  function got(x) { if (!x || !Array.isArray(x.points)) return; v = x; H.setHandover(v); if (state.tab === "points") H.renderMain(); }
  const openOnes = () => (v ? v.points.filter(p => !p.done) : []);
  const doneOnes = () => (v ? v.points.filter(p => p.done).sort((a, b) => b.done - a.done) : []);
  const check = () => (v && v.check) || { avail: [], preferred: null, job: null, results: {} };
  const running = () => !!(check().job && check().job.state === "running");
  // Gemerkter Prüfer, solange es ihn noch gibt, sonst die Vorgabe des Servers (Hintergrund-KI)
  const reviewer = () => { const c = check(), k = store.get("ptBy", ""); return c.avail.some(a => a.kind === k) ? k : c.preferred; };
  const nameOf = k => { const a = check().avail.find(x => x.kind === k); return a ? a.name : (H.KIND_CHIP || {})[k] || k; };

  const clock = d => d.toLocaleTimeString(I18N.dtlocale(), { hour: "2-digit", minute: "2-digit" });
  const day = ts => I18N.date(new Date(ts), { day: "numeric", month: "short" });
  const when = ts => { const d = new Date(ts); return d.toDateString() === new Date().toDateString() ? clock(d) : day(ts) + ", " + clock(d); };
  const svg = d => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";

  function groups() {
    const by = new Map();
    for (const p of openOnes()) if (filter === "all" || p.kind === filter) by.set(p.project, [...(by.get(p.project) || []), p]);
    // Was auf dich wartet zuerst, sonst das Neueste
    return [...by].map(([name, ps]) => ({ name, ps: ps.sort((a, b) => (b.kind === "user") - (a.kind === "user") || b.created - a.created) })).sort((a, b) => a.name.localeCompare(b.name));
  }
  const isOpen = (g, few) => (g.name in folds ? folds[g.name] : few);
  const few = gs => gs.length < 2 || gs.reduce((n, g) => n + g.ps.length, 0) <= FEW;

  // Urteil der letzten Prüfung an einem Punkt, der offen geblieben ist
  function verdict(p) {
    const r = check().results[p.id];
    if (!r || r.verdict === "done") return "";
    return '<div class="ptverdict ' + r.verdict + '"><b>' + esc(r.verdict === "open" ? T("Geprüft: noch offen") : T("Geprüft: unklar")) + "</b>" + (r.evidence ? " " + esc(r.evidence) : "") + "</div>";
  }
  // Punkt mit einem Agent bearbeiten: neuer Chat im Projekt, der Text wartet im Eingabefeld. Der Punkt bleibt offen
  const chatBtn = p => '<button type="button" class="btn small ptchat" data-pt-chat="' + esc(p.id) + '" aria-label="' + esc(T("In neuen Chat übernehmen") + ": " + p.text) + '"' + (starting.has(p.id) ? ' disabled aria-busy="true"' : "") + ">" +
    svg('<path d="M21 12a8 8 0 0 1-8 8H4l2.3-3A8 8 0 1 1 21 12z"/><path d="M13 9v6M10 12h6"/>') + "<span>" + esc(T("In neuen Chat übernehmen")) + "</span></button>";
  function row(p) {
    const r = check().results[p.id], byAi = p.done && r && r.verdict === "done", l = p.done ? T("Wieder öffnen") : T("Als erledigt abhaken");
    const meta = p.done ? [p.project, byAi ? T("von {agent} abgehakt", { agent: nameOf(r.by) }) : "", when(p.done)] : [p.kind === "user" ? "" : T("Zu tun"), day(p.created), p.saved ? "" : T("noch nicht in Recollect")];
    return '<li class="ptrow' + (p.done ? " done" : "") + '"><button type="button" class="ptcheck" role="checkbox" aria-checked="' + !!p.done + '" data-pt-done="' + esc(p.id) + '" title="' + esc(l) + '" aria-label="' + esc(l + ": " + p.text) + '"' + (busy.has(p.id) ? " disabled" : "") + "><span>" + svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>') + '</span></button><div class="ptbody"><div class="pttext">' + esc(p.text) + "</div>" +
      '<div class="ptmeta">' + (!p.done && p.kind === "user" ? '<span class="pill blocked">' + esc(T("Wartet auf dich")) + "</span>" : "") + "<span>" + meta.filter(Boolean).map(esc).join(" · ") + "</span></div>" +
      (byAi ? '<div class="ptverdict done">' + esc(r.evidence) + "</div>" : p.done ? "" : verdict(p)) + "</div>" + (p.done ? "" : chatBtn(p)) + "</li>";
  }
  function group(g, i, f) {
    const op = isOpen(g, f), wait = g.ps.filter(p => p.kind === "user").length, can = !running() && !!reviewer(), job = check().job;
    return '<section class="ptgroup"><div class="pthead"><button type="button" class="ptfold" data-pt-fold="' + esc(g.name) + '" aria-expanded="' + op + '" aria-controls="ptl' + i + '">' + svg('<path d="m9 6 6 6-6 6"/>') +
        '<span class="ptname">' + esc(g.name) + '</span><span class="ptsub">' + esc(PL(g.ps.length, "{n} Punkt", "{n} Punkte")) + (wait && filter === "all" ? " · " + esc(T("{n} für dich", { n: wait })) : "") + "</span></button>" +
      '<button type="button" class="btn small" data-pt-run="' + esc(g.name) + '"' + (can ? "" : " disabled") + ' aria-label="' + esc(T("{projekt} prüfen", { projekt: g.name })) + '">' + esc(running() && job.current === g.name ? T("Prüft …") : T("Prüfen")) + "</button></div>" +
      '<ul class="ptlist" id="ptl' + i + '"' + (op ? "" : " hidden") + ">" + (op ? g.ps.map(row).join("") : "") + "</ul></section>";
  }

  function checkHTML() {
    const c = check(), j = c.job, run = running();
    if (!c.avail.length) return '<div class="group ptcheckbox"><div class="row"><div class="lbl">' + esc(T("Prüfen lassen")) + "<small>" + esc(T("Dafür muss Claude Code, Codex, Antigravity oder opencode eingerichtet sein.")) + "</small></div></div></div>";
    const counts = j ? [PL(j.done, "{n} abgehakt", "{n} abgehakt"), PL(j.open, "{n} noch offen", "{n} noch offen"), PL(j.unclear, "{n} unklar", "{n} unklar")].join(", ") : "";
    const title = run ? T("{agent} prüft {projekt}", { agent: j.name, projekt: j.current || "…" }) : !j ? T("Prüfen lassen") : j.state === "cancelled" ? T("Prüfung abgebrochen") : j.state === "error" ? T("Prüfung gescheitert") : T("Letzte Prüfung {wann}", { wann: when(j.ended || j.at) });
    const sub = run ? T("{n} von {m} Punkten, {stand}", { n: j.checked, m: j.total, stand: counts }) : !j ? T("Ein Agent liest im Projekt nach und hakt ab, was nachweislich erledigt ist. Unklares bleibt offen. Verbraucht dein Kontingent.")
      : (j.scope || T("Alle Projekte")) + " · " + j.name + " · " + counts;
    return '<div class="group ptcheckbox" aria-live="polite"><div class="row"><div class="lbl">' + esc(title) + "<small>" + esc(sub) + "</small>" +
        (j && j.errors.length ? j.errors.map(e => '<small class="derr">' + esc(e.project + ": " + T(e.error)) + "</small>").join("") : "") + "</div>" +
        (run ? '<button type="button" class="btn" data-pt-cancel>' + esc(T("Abbrechen")) + "</button>"
          : c.avail.length > 1 ? '<label class="ptby"><span>' + esc(T("Prüfer")) + '</span><select id="ptBy">' + c.avail.map(a => '<option value="' + esc(a.kind) + '"' + (a.kind === reviewer() ? " selected" : "") + ">" + esc(a.name) + "</option>").join("") + "</select></label>" : "") + "</div>" +
      (run ? '<div class="ptbar" role="progressbar" aria-valuemin="0" aria-valuemax="' + j.total + '" aria-valuenow="' + j.checked + '"><i style="width:' + Math.max(3, Math.round(100 * j.checked / (j.total || 1))) + '%"></i></div>' : "") + "</div>";
  }
  function html() {
    const all = openOnes(), run = running();
    const head = '<div class="topbar gutter"><button type="button" class="iconbtn mobile-only" data-pt-back title="' + esc(T("Zurück")) + '" aria-label="' + esc(T("Zurück")) + '">' + svg('<path d="m15 18-6-6 6-6"/>') + "</button>" +
      '<div class="brand"><b style="font-size:20px">' + esc(T("Offene Punkte")) + "</b></div>" +
      '<button type="button" class="btn primary" data-pt-run=""' + (run || !all.length || !reviewer() ? " disabled" : "") + ">" + esc(run ? T("Prüft …") : T("Alle prüfen")) + "</button></div>";
    if (!v) return '<div class="ptwrap" data-noi18n>' + head + '<div class="scroll gutter"><div class="empty">' + esc(T("Lade …")) + "</div></div></div>";
    const user = all.filter(p => p.kind === "user").length, dn = doneOnes(), gs = groups(), f = few(gs), allOpen = gs.every(g => isOpen(g, f));
    const seg = (k, l, n) => '<button type="button" data-pt-filter="' + k + '" aria-pressed="' + (filter === k) + '">' + esc(l) + " <span>" + n + "</span></button>";
    const list = !all.length ? '<div class="jempty"><b>' + esc(T("Keine offenen Punkte")) + "</b><p>" + esc(v.on === false ? T("Die Übergabe ist ausgeschaltet. Einschalten unter Einstellungen, Agents.") : v.ready === false ? T("Unter Verbindungen einen entfernten MCP-Server mit dem Namen recollect eintragen, bis dahin passiert nichts.") : T("Ist ein Agent fertig, steht hier, was er offen gelassen hat.")) + "</p></div>"
      : '<div class="pttools"><div class="segw">' + seg("all", T("Alle"), all.length) + seg("user", T("Für dich"), user) + seg("todo", T("Zu tun"), all.length - user) + "</div>" +
        (gs.length > 1 ? '<button type="button" class="btn small" data-pt-all="' + (allOpen ? 0 : 1) + '">' + esc(allOpen ? T("Alle zuklappen") : T("Alle aufklappen")) + "</button>" : "") + "</div>" +
        (gs.length ? gs.map((g, i) => group(g, i, f)).join("") : '<div class="jempty"><p>' + esc(T("Hier ist nichts offen.")) + "</p></div>");
    const done = dn.length ? '<section class="ptgroup ptdone"><div class="pthead"><button type="button" class="ptfold" data-pt-doneopen aria-expanded="' + doneOpen + '" aria-controls="ptdone">' + svg('<path d="m9 6 6 6-6 6"/>') + '<span class="ptname">' + esc(T("Zuletzt erledigt")) + '</span><span class="ptsub">' + esc(PL(dn.length, "{n} Punkt", "{n} Punkte")) + "</span></button></div>" +
      '<ul class="ptlist" id="ptdone"' + (doneOpen ? "" : " hidden") + ">" + (doneOpen ? dn.map(row).join("") : "") + "</ul></section>" : "";
    return '<div class="ptwrap" data-noi18n>' + head + '<div class="scroll gutter"><div class="ptpage">' + (all.length || check().job ? checkHTML() : "") + list + done +
      '<p class="hint">' + esc(T("Agents hinterlassen diese Punkte am Ende ihrer Arbeit. Der nächste Agent im selben Projekt bekommt sie als Hintergrund. Erledigtes bleibt eine Woche zum Zurückholen stehen.")) + "</p></div></div></div>";
  }
  // Neu zeichnen, ohne dass die Liste springt oder der Fokus verloren geht. Eine offene Auswahl nicht zuschlagen
  const KEYS = ["data-pt-done", "data-pt-chat", "data-pt-fold", "data-pt-run", "data-pt-filter", "data-pt-all", "data-pt-doneopen"];
  function render(m) {
    const h = html(), old = m.querySelector(".ptwrap"), a = document.activeElement;
    if (old && (m.dataset.pt === h || (a && a.id === "ptBy" && m.contains(a)))) return;
    const sc = m.querySelector(".ptwrap .scroll"), top = sc ? sc.scrollTop : 0, k = a && m.contains(a) && KEYS.find(x => a.hasAttribute(x)), val = k && a.getAttribute(k);
    m.innerHTML = h; m.dataset.pt = h;
    const n = m.querySelector(".scroll"); if (n && top) n.scrollTop = top;
    const again = k && [...m.querySelectorAll("[" + k + "]")].find(x => k === "data-pt-all" || x.getAttribute(k) === val);
    if (again) again.focus({ preventScroll: true });
  }
  const rerender = () => { if (state.tab === "points") H.renderMain(); };

  function setDone(id) {
    const p = v.points.find(x => x.id === id); if (!p || busy.has(id)) return;
    const on = !p.done; busy.add(id); rerender();
    API.put("/api/handover/" + id, { done: on }).then(x => { busy.delete(id); got(x); toast(on ? T("Erledigt, unten zurückholbar") : T("Wieder offen")); }, e => { busy.delete(id); rerender(); toast(e.message); });
  }
  function toChat(id) {
    const p = v.points.find(x => x.id === id); if (!p || starting.has(id)) return;
    starting.add(id); rerender();
    H.startWithDraft(p.project, p.text).catch(e => toast(e.message)).finally(() => { starting.delete(id); rerender(); });
  }
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (t.dataset.ptDone) { setDone(t.dataset.ptDone); return true; }
    if (t.dataset.ptChat) { toChat(t.dataset.ptChat); return true; }
    if (t.dataset.ptFold !== undefined) { folds[t.dataset.ptFold] = t.getAttribute("aria-expanded") !== "true"; rerender(); return true; }
    if (t.hasAttribute("data-pt-doneopen")) { doneOpen = !doneOpen; rerender(); return true; }
    if (t.dataset.ptAll) { for (const g of groups()) folds[g.name] = t.dataset.ptAll === "1"; rerender(); return true; }
    if (t.dataset.ptFilter) { filter = t.dataset.ptFilter; rerender(); return true; }
    if (t.dataset.ptRun !== undefined) { API.post("/api/handover/check", { project: t.dataset.ptRun, reviewer: reviewer() }).then(got, e => toast(e.message)); return true; }
    if (t.hasAttribute("data-pt-cancel")) { API.del("/api/handover/check").then(got, e => toast(e.message)); return true; }
    if (t.hasAttribute("data-pt-back")) { H.setTab(state.list); return true; }
    return false;
  }
  document.addEventListener("change", e => { if (e.target && e.target.id === "ptBy") { store.set("ptBy", e.target.value); e.target.blur(); rerender(); } });
  Object.assign(H, { ptLoad: load, ptRender: render, ptClick: click });
  load();
})();
