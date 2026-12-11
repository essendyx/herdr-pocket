// herdr App, Teil status.js. Statusabfrage zu einem Agent, ohne ihn zu unterbrechen: Fenster über dem Chat, der Server
// liest Verlauf und Bildschirm von außen und lässt ein Modell einen Lagebericht schreiben (server/statuscheck.ts).
// Das Fenster fragt erst nach dem Tippen auf „Abfragen“ ab: vorher lässt sich eine andere KI samt Modell wählen,
// ohne Wahl läuft die Abfrage mit dem Modell des Agents.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, T } = H;
  let st = null;   // offene Abfrage: { agent, busy, text, err, engine, model, at, want }
  const isOpen = () => !!document.querySelector("#sheetHost .stq");

  function html() {
    const a = byId(st.agent), head = T("Status des Agents");
    const cur = st.want !== undefined ? st.want : st.engine ? { engine: st.engine, model: st.model } : {};
    const own = a && a.model ? H.engModelName(a.kind, a.model) : "";
    const sel = H.engSelect("data-stmodel", "stModel", cur || {}, st.busy, T("KI und Modell für die Statusabfrage"), T("Modell des Agents") + (own ? " (" + own + ")" : ""));
    const used = st.engine ? (H.AI_NAME[st.engine] || st.engine) + (st.model ? " · " + H.engModelName(st.engine, st.model) : "") : "";
    return '<div class="sheet-wrap" data-close><div class="sheet gutter report stq" role="dialog" aria-label="' + esc(head) + '"><div class="grab"></div><h2>' + esc(head) + '</h2>' +
      (a ? '<div class="cr-agent" data-noi18n>' + esc(a.project + (a.title && a.title !== a.project ? ": " + a.title : "")) + '</div>' : "") +
      '<div class="hint">' + esc(T("Der Agent arbeitet ungestört weiter. Verlauf und Bildschirm werden von außen gelesen.")) + '</div>' +
      (sel ? '<div class="field"><label for="stModel">' + esc(T("Modell")) + '</label>' + sel + '</div>' : "") +
      (st.busy ? '<div class="loading" role="status">' + esc(T("Frage den Status ab …")) + '</div>'
        : st.err ? '<div class="hint" role="alert">' + esc(st.err) + '</div>'
        : st.text ? '<div class="stq-text md">' + H.mdText(st.text) + '</div><div class="hint" data-noi18n>' + esc(used + " · " + I18N.dt(new Date(st.at), { hour: "2-digit", minute: "2-digit" })) + '</div>' : "") +
      '<div class="stack"><button type="button" class="btn primary" data-st-run' + (st.busy ? " disabled" : "") + '>' + esc(st.at || st.err ? T("Erneut abfragen") : T("Abfragen")) + '</button>' +
      '<button type="button" class="btn" data-close-btn>' + esc(T("Schließen")) + '</button></div></div></div>';
  }
  const paint = () => { if (st) $("#sheetHost").innerHTML = html(); };

  async function run() {
    if (!st || st.busy) return;
    const s = st, w = s.want && s.want.engine ? s.want : null;
    s.busy = true; s.err = ""; paint();
    try {
      const r = await API.post("/api/agents/" + encodeURIComponent(s.agent) + "/status", w ? { engine: w.engine, model: w.model } : {});
      Object.assign(s, { text: r.text, engine: r.engine, model: r.model, at: r.at, want: undefined });
    } catch (e) { s.err = e.message || T("Ging nicht"); }
    s.busy = false;
    if (st === s && isOpen()) paint();
  }
  function open(id) {
    if (!byId(id)) return;
    st = { agent: id, busy: false, text: "", err: "", engine: "", model: "", at: 0 };
    paint();
  }
  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (!st || !isOpen()) return false;
    if (t.hasAttribute("data-st-run")) { if (!t.disabled) run(); return true; }
    return false;
  }
  document.addEventListener("change", e => {
    if (!st || !e.target || !e.target.matches || !e.target.matches("[data-stmodel]")) return;
    st.want = e.target.value ? H.splitPick(e.target.value) : null;
  });
  Object.assign(H, { statusOpen: open, statusClick: click });
})();
