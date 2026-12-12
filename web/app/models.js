// herdr App, Teil models.js. Modellkatalog vom Server und die Modellwahl (neuer Agent, laufender Agent, Aufträge, Verbessern).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, aiProv, API, EFF, esc, feat, modelName, store, T } = H;
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ areaPick, engPick, engSelect, loadModels, get MC() { return MC; }, set MC(v) { MC = v; },
    modelDefaultsHTML, normPick, optPick, pickFields, pickOf });
  // ---------- Modellkatalog (eine Quelle für jede Modellwahl: neuer Agent, laufender Agent, Shell, Auftrag, Verbessern, Gespräch) ----------
  // Vom Server (/api/models, models.ts): je KI Modelle mit Effort-Stufen und Vorgabe. null = noch nicht geladen.
  let MC = null, mcLoading = null;
  const mcHooks = [];
  function loadModels(force) {
    if (MC && !force) return Promise.resolve(MC);
    return mcLoading || (mcLoading = API.get("/api/models").then(r => { MC = r && Array.isArray(r.engines) ? r : { engines: [], ai: null }; }, () => { MC = MC || { engines: [], ai: null }; })
      .then(() => { mcLoading = null; mcHooks.forEach(f => { try { f(); } catch (_) {} }); return MC; }));
  }
  const catOf = e => (MC && MC.engines.find(c => c.engine === e)) || null;
  // Vorgabe eines Bereichs wie defaultForArea() im Server: erst der Bereich, dann "Allgemein".
  // engine: nur Vorgaben dieser KI; engines: nur Vorgaben, deren KI hier in Frage kommt.
  function areaPick(area, opts) {
    const d = H.settings.modelDefaults || {}, o = opts || {};
    for (const p of [d[area], d.global]) {
      if (!p || (o.engine && p.engine !== o.engine) || (o.engines && !o.engines.includes(p.engine))) continue;
      if (catOf(p.engine)?.models.some(m => m.id === p.model)) return p;
    }
    return null;
  }
  // Was beim Start bzw. Speichern mitgeht: mit Modell die geprüfte Wahl, mit "Standardmodell" nur ein ausdrücklicher Effort
  // (das Modell bestimmt der Server beim Start bzw. bei jedem Lauf aus den Vorgaben)
  function pickOf(e, sel) { return sel && sel.model ? normPick(e, sel) : { effort: sel && sel.effort || undefined }; }
  function modelDefaultsHTML() {
    if (!MC) { loadModels().then(() => { const el = $("#modelDefaultsGroup"); if (el) el.innerHTML = modelDefaultsHTML(); }); return '<div class="row">Lade Modelle …</div>'; }
    const ds = H.settings.modelDefaults || {};
    return [["global", "Allgemein"], ["agent", "Agenten"], ["optimize", "Optimieren"], ["job", "Aufträge"], ["talk", "Gespräche"]].map(([key, label]) => {
      const current = ds[key], value = current ? current.engine + "|" + current.model : "";
      const available = MC.engines.filter(c => key !== "agent" && key !== "job" || feat().kinds.includes(c.engine));
      return '<div class="row"><div class="field"><label for="md-' + key + '">' + label + '</label><select id="md-' + key + '" data-model-default="' + key + '"><option value="">' + (key === "global" ? "Vorgabe des Anbieters" : "Allgemeiner Standard") + '</option>' + available.map(c => '<optgroup label="' + esc(c.name) + '">' + c.models.map(m => '<option value="' + esc(c.engine + "|" + m.id) + '"' + (value === c.engine + "|" + m.id ? " selected" : "") + ' data-noi18n>' + esc(m.name) + '</option>').join("") + '</optgroup>').join("") + '</select></div></div>';
    }).join("");
  }
  // Gültige Wahl für die Engine: Unbekanntes durch die Vorgabe ersetzt, Effort passend zum Modell (wie pick() im Server)
  function normPick(e, sel) {
    const c = catOf(e), out = { model: sel && sel.model || undefined, effort: sel && sel.effort || undefined };
    if (!c || !c.models.length) return out;
    const m = c.models.find(x => x.id === out.model) || c.models.find(x => x.id === c.model) || c.models[0];
    out.model = m.id;
    out.effort = m.efforts.length ? (m.efforts.includes(out.effort) ? out.effort : m.effort || m.efforts[0]) : undefined;
    return out;
  }
  // Modi je Agent außer Claude: Codex Standard und Plan, opencode seine primären Agents (Liste vom Server, Tab im Programm)
  const OC_MODE_DESC = { build: "Arbeitet mit allen Werkzeugen", plan: "Liest und plant, ändert nichts" };
  function engModes(e) {
    if (e === "codex") return H.CODEX_MODES;
    if (e !== "opencode") return [];
    const c = catOf("opencode"), list = (c && c.modes) || [{ id: "build", name: "Build" }, { id: "plan", name: "Plan" }];
    return list.map(m => ({ v: m.id, s: m.name, d: OC_MODE_DESC[m.id] || "" }));
  }
  const engModeName = (e, v) => { const m = engModes(e).find(x => x.v === v); return m ? m.s : v ? v[0].toUpperCase() + v.slice(1) : engModes(e).length ? engModes(e)[0].s : "?"; };
  const engModelName = (e, id) => { const m = catOf(e) && catOf(e).models.find(x => x.id === id); return m ? m.name : e === "claude" ? modelName(id) : id || "Vorgabe"; };
  // Modell (Liste) und Effort (Stufen) für jede KI gleich dargestellt. ctx: wer den Tipp bekommt (new, cfg, job, here)
  function pickFields(ctx, e, sel) {
    if (!MC) { loadModels(); return '<div class="hint">Lade Modelle …</div>'; }
    const c = catOf(e);
    if (!c || !c.models.length) return '<div class="hint">' + esc(c ? c.hint : "Für diese KI sind keine Modelle bekannt. Es gilt ihre Vorgabe.") + '</div>';
    // "Standardmodell": Effort-Stufen des Modells, das dann tatsächlich läuft (Vorgabe des Bereichs, sonst des Katalogs)
    const area = ctx === "job" ? "job" : ctx === "new" ? "agent" : null, def = area && !(sel && sel.model) ? areaPick(area, { engine: e }) : null;
    const p = normPick(e, def ? { model: def.model, effort: sel && sel.effort } : sel), m = c.models.find(x => x.id === p.model);
    const btn = (k, v, on, inner) => '<button type="button" data-pick="' + ctx + '" data-eng="' + esc(e) + '" data-k="' + k + '" data-val="' + esc(v) + '" aria-pressed="' + on + '">' + inner + '</button>';
    const gid = "pk-" + ctx;
    return '<div class="field" role="group" aria-labelledby="' + gid + 'm"><label id="' + gid + 'm">Modell</label><div class="radios">' + ((ctx === "job" || ctx === "new") ? btn("model", "", !sel?.model, '<span class="r"></span><span><b>Standardmodell</b></span>') : "") + c.models.map(x => btn("model", x.id, !!sel?.model && x.id === p.model || ctx === "cfg" && x.id === p.model, '<span class="r"></span><span><b data-noi18n>' + esc(x.name) + '</b>' + (x.id === c.model && c.models.length > 1 ? ' <small class="muted">Vorgabe</small>' : "") + (x.desc ? '<small' + (e === "claude" ? "" : " data-noi18n") + '>' + esc(x.desc) + '</small>' : "") + '</span>')).join("") + '</div></div>' +
      (ctx === "new" && e === "opencode" ? modeField(engModes(e), sel && sel.mode, x => btn("mode", x.v, x.v === ((sel && sel.mode) || engModes(e)[0].v), esc(x.s)), gid) : "") +
      (m.efforts.length ? '<div class="field" role="group" aria-labelledby="' + gid + 'e"><label id="' + gid + 'e">Effort</label><div class="segw">' + m.efforts.map(x => btn("effort", x, x === p.effort, esc(EFF[x] || x))).join("") + '</div><div class="hint">Mehr Effort heißt gründlicher, aber langsamer und teurer.</div></div>' : "");
  }
  // Feld Modus (Knöpfe nebeneinander) mit der Beschreibung des gewählten
  function modeField(list, cur, btn, gid) {
    if (!list.length) return "";
    const m = list.find(x => x.v === cur) || list[0];
    return '<div class="field" role="group" aria-labelledby="' + gid + 'o"><label id="' + gid + 'o">Modus</label><div class="segw">' + list.map(btn).join("") + '</div>' + (m.d ? '<div class="hint">' + esc(m.d) + '</div>' : "") + '</div>';
  }
  // KI und Modell für einen Aufruf (Verbessern, Gespräch): jede eingerichtete KI mit jedem ihrer Modelle wählbar.
  // Gültige Wahl {engine, model}; Unbekanntes wird zur Hintergrund-KI mit ihrer Vorgabe.
  function engPick(want) {
    const ok = e => !!(catOf(e) && catOf(e).models.length);
    const e = want && ok(want.engine) ? want.engine : ok(aiProv()) ? aiProv() : ((MC && MC.engines.find(c => c.models.length)) || {}).engine;
    const c = catOf(e); if (!c) return { engine: aiProv() || undefined, model: undefined };
    const m = want && want.engine === e && c.models.some(x => x.id === want.model) ? want.model : c.model || c.models[0].id;
    return { engine: e, model: m };
  }
  // Auswahlfeld über alle KIs, nach KI gruppiert; Wert "ki|modell". Nur, wenn es überhaupt etwas zu wählen gibt.
  function engSelect(attr, id, cur, busy, label, none) {
    if (!MC) { loadModels(); return ""; }
    const list = MC.engines.filter(c => c.models.length);
    if (list.reduce((n, c) => n + c.models.length, 0) < 2) return "";
    return '<select class="optsel" ' + attr + (id ? ' id="' + id + '"' : "") + ' aria-label="' + esc(label) + '"' + (busy ? " disabled" : "") + '><option value=""' + (!cur || !cur.engine ? " selected" : "") + '>' + esc(none || "Standardmodell") + '</option>' + list.map(c =>
      '<optgroup label="' + esc(H.AI_NAME[c.engine] || c.name) + '">' + c.models.map(x => '<option value="' + esc(c.engine + "|" + x.id) + '"' + (c.engine === cur.engine && x.id === cur.model ? " selected" : "") + ' data-noi18n>' + esc(x.name) + (x.id === c.model && c.models.length > 1 ? " " + T("(Vorgabe)") : "") + '</option>').join("") + '</optgroup>').join("") + '</select>';
  }
  const splitPick = v => { const i = String(v).indexOf("|"); return { engine: v.slice(0, i), model: v.slice(i + 1) }; };
  // Verbessern: zuletzt gewählte KI samt Modell (gemerkt), sonst die Hintergrund-KI mit dem früher gemerkten Modell
  function optPick() {
    const saved = store.get("opt", null);
    if (saved) return engPick(saved);
    return {};
  }
  const optSelect = (id, busy) => engSelect("data-optmodel", id, optPick(), busy, "KI und Modell zum Verbessern");
  // Für die anderen Teile: Konstanten
  Object.assign(H, { catOf, modeField, engModeName, engModes, engModelName, engSelect, mcHooks, optSelect, splitPick });
})();
