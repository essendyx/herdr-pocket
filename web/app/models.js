// herdr App, Teil models.js. Modellkatalog vom Server und die Modellwahl (neuer Agent, laufender Agent, Aufträge, Verbessern).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, aiProv, API, EFF, esc, feat, modelName, PL, store, T } = H;
  // Für die anderen Teile: Funktionen und Variablen (let über Getter und Setter, also immer der aktuelle Stand)
  H.share({ areaPick, claudeEffort, newCfg, engPick, engSelect, loadModels, get MC() { return MC; }, set MC(v) { MC = v; },
    effortDefaultsHTML, effortSum, repaintModels, freshEffort, modelDefaultsHTML, normPick, optPick, ownEffort, pickFields, pickOf, saveEffort, switchModel });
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
  // Claude ohne ausdrücklichen Effort: der hinterlegte Standard-Effort des Modells, sonst Opus mittel, die anderen hoch (wie
  // startPick() im Server). Ohne Modell zählt das Standardmodell.
  function claudeEffort(model) { return ownEffort("claude", model) || ((model || areaPick("agent", { engine: "claude" })?.model || "opus") === "opus" ? "medium" : "high"); }
  // Claude-Felder im Dialog "Neuer Agent": der Entwurf, ohne gewählten Effort mit dem Standard des Modells
  function newCfg() { return Object.assign({}, H.draft, { effort: H.draft.effort || claudeEffort(H.draft.model) }); }
  // Was beim Start bzw. Speichern mitgeht: mit Modell die geprüfte Wahl, mit "Standardmodell" nur ein ausdrücklicher Effort
  // (das Modell bestimmt der Server beim Start bzw. bei jedem Lauf aus den Vorgaben)
  function pickOf(e, sel) { return sel && sel.model ? normPick(e, sel) : { effort: sel && sel.effort || undefined }; }
  // Einstellungen → Modelle: eine Zeile je Zweck. Neue Agents und Aufträge zeigen daneben den Effort ihres Modells (er gilt je
  // Modell, darum steht dieselbe Stufe auch unter „Effort je Modell“); kurze Aufgaben laufen ohne einstellbaren Effort.
  const PURPOSES = [["global", "Standard", "Gilt überall, wo unten nichts eigenes gewählt ist"], ["agent", "Neue Agents", ""], ["job", "Aufträge", ""],
    ["optimize", "Nachricht verbessern ✨", ""], ["summary", "Zusammenfassungen", "Liste, Push bei „fertig“, Tagesrückblick und Übergabe"], ["talk", "Gespräche", "Kleinere Modelle antworten schneller"]];
  const effSelect = (id, key, m, v, lone) => '<select id="' + id + '" class="effsel" data-effort-default="' + esc(key) + '" aria-label="' + esc(T("Effort für {m}", { m: m.name })) + '"><option value="">' + (lone ? "Vorgabe" : "Effort: Vorgabe") + '</option>' +
    m.efforts.filter(x => x !== "default").map(x => '<option value="' + esc(x) + '"' + (x === v ? " selected" : "") + '>' + esc(EFF[x] || x) + '</option>').join("") + '</select>';
  const effCur = (e, m) => { const v = ((H.settings.effortDefaults || {})[e] || {})[m.id]; return v !== "default" && m.efforts.includes(v) ? v : ""; };
  function repaintModels() { const a = $("#modelDefaultsGroup"), b = $("#effortDefaultsGroup"), s = document.querySelector('[data-foldsum="effortDefaultsGroup"]'); if (a) a.innerHTML = modelDefaultsHTML(); if (s) s.innerHTML = effortSum(); if (b) b.innerHTML = effortDefaultsHTML(); }
  function modelDefaultsHTML() {
    if (!MC) { loadModels().then(repaintModels); return '<div class="row">Lade Modelle …</div>'; }
    const ds = H.settings.modelDefaults || {}, auto = MC.ai && catOf(MC.ai);
    return PURPOSES.map(([key, label, sub]) => {
      const cur = ds[key], value = cur ? cur.engine + "|" + cur.model : "", own = key === "agent" || key === "job";
      const list = MC.engines.filter(c => c.models.length && (!own || feat().kinds.includes(c.engine)));
      const known = !cur || list.some(c => c.engine === cur.engine && c.models.some(m => m.id === cur.model));
      const none = key === "global" ? (auto ? T("Automatisch ({ki})", { ki: engName(MC.ai) }) : T("Automatisch")) : key === "summary" ? T("Automatisch (klein und schnell)") : T("Wie Standard");
      const p = own && (known && cur ? cur : areaPick(key, { engines: feat().kinds }) || (feat().kinds.includes("claude") ? { engine: "claude", model: key === "job" ? "sonnet" : "opus" } : null)), m = p && (catOf(p.engine)?.models || []).find(x => x.id === p.model);
      return '<div class="row mrow"><label class="lbl" for="md-' + key + '">' + label + (known ? (sub ? '<small>' + sub + '</small>' : "") : '<small class="derr">Nicht mehr verfügbar, es gilt der Standard</small>') + '</label>' +
        '<select id="md-' + key + '" data-model-default="' + key + '"><option value="">' + esc(none) + '</option>' + (known ? "" : '<option value="' + esc(value) + '" selected data-noi18n>' + esc(cur.model) + '</option>') +
        list.map(c => '<optgroup label="' + esc(engName(c.engine)) + '">' + c.models.map(x => '<option value="' + esc(c.engine + "|" + x.id) + '"' + (value === c.engine + "|" + x.id ? " selected" : "") + ' data-noi18n>' + esc(x.name) + '</option>').join("") + '</optgroup>').join("") + '</select>' +
        (own && m && m.efforts.length ? effSelect("me-" + key, p.engine + "|" + m.id, m, effCur(p.engine, m)) : '<span class="effsel" aria-hidden="true"></span>') + '</div>';
    }).join("") + optFavRowHTML();
  }
  // Einstellungen → Modelle → Effort je Modell (settings.effortDefaults), gilt für neue Agents und Aufträge ohne eigenen Effort.
  // Zugeklappt, daneben steht nur, wie viele Modelle abweichen; je KI ein Abschnitt, Festgelegtes steht oben.
  function effortSum() {
    if (!MC) return "";
    const n = MC.engines.filter(c => feat().kinds.includes(c.engine)).reduce((k, c) => k + c.models.filter(m => effCur(c.engine, m)).length, 0);
    return esc(n ? PL(n, "{n} Modell angepasst", "{n} Modelle angepasst") : T("Überall Vorgabe"));
  }
  function effortDefaultsHTML() {
    if (!MC) { loadModels().then(repaintModels); return '<div class="row">Lade Modelle …</div>'; }
    const cats = MC.engines.filter(c => feat().kinds.includes(c.engine)).map(c => ({ c, list: c.models.filter(m => m.efforts.length) })).filter(x => x.list.length);
    if (!cats.length) return '<div class="row">Kein Modell mit Effort-Stufen gefunden.</div>';
    return cats.map(({ c, list }) => {
      const sorted = [...list.filter(m => effCur(c.engine, m)), ...list.filter(m => !effCur(c.engine, m))];
      return '<details class="effdef"' + (list.length <= 8 ? " open" : "") + '><summary data-noi18n>' + esc(engName(c.engine)) + '</summary>' + sorted.map(m => {
        const id = "ed-" + esc(c.engine + "-" + m.id);
        return '<div class="row"><label class="lbl" for="' + id + '" data-noi18n>' + esc(m.name) + '</label>' + effSelect(id, c.engine + "|" + m.id, m, effCur(c.engine, m), true) + '</div>';
      }).join("") + '</details>';
    }).join("") + '<div class="row"><small class="muted">Gilt für neue Agents und Aufträge, wenn kein Effort gewählt ist, auch über die Fernsteuerung (MCP).</small></div>';
  }
  function saveEffort(key, val) {
    const { engine, model } = splitPick(key);
    // Katalog neu laden: darin steht der neue Standard für die Startdialoge
    return API.put("/api/settings", { effortDefaults: { [engine]: { [model]: val || "" } } }).then(s => { H.settings = s; H.toast("Gespeichert"); return loadModels(true).then(repaintModels); },
      e => { H.toast(e.message); repaintModels(); });
  }
  // Hinterlegter Standard-Effort des Modells, mit dem ein neuer Agent startet (ohne Modell: das Standardmodell), sonst undefined
  function ownEffort(e, model) {
    const c = catOf(e), id = model || (areaPick("agent", { engine: e }) || {}).model || (c && c.model), m = c && c.models.find(x => x.id === id);
    return m && m.own ? m.effort : undefined;
  }
  // Vor einem neuen Start: ein vom letzten Mal gemerkter Effort zählt nicht, wenn für das Modell ein Standard hinterlegt ist
  function freshEffort() {
    const d = H.draft;
    if (ownEffort("claude", d.model)) d.effort = "";
    for (const e of Object.keys(d.eng)) if (d.eng[e] && ownEffort(e, d.eng[e].model)) d.eng[e] = { ...d.eng[e], effort: undefined };
  }
  // Anderes Modell gewählt: der bisherige Effort bleibt, wenn das neue Modell ihn kennt. Ein hinterlegter Standard des neuen
  // Modells geht vor, und der des alten wandert nicht mit.
  function switchModel(e, cur, model) {
    const c = catOf(e), m = c && c.models.find(x => x.id === model), old = c && c.models.find(x => x.id === (cur.model || c.model));
    const drop = m && m.own || old && old.own && cur.effort === old.effort;
    return normPick(e, { model, effort: drop ? undefined : cur.effort });
  }
  // Einstellungen → Modelle: Favoriten fürs Optimieren (Menü am Knopf), öffnet die ganze Liste mit Sternen
  function optFavRowHTML() {
    const n = optFavs().length, all = optList(), gone = optFavKeys().filter(k => !all.some(x => pkey(x) === k));
    return '<div class="row"><div class="lbl">Favoriten für ✨<small>Stehen im Menü am Knopf ✨ im Chat</small></div><button type="button" class="btn" data-optsheet>' + esc(n === 1 ? T("1 Modell") : T("{n} Modelle", { n: String(n) })) + ' ›</button></div>' +
      gone.map(k => '<div class="row rsub"><div class="lbl"><span data-noi18n>' + esc(splitPick(k).model) + '</span><small>Favorit, nicht mehr verfügbar</small></div><button type="button" class="btn small" data-optfav="' + esc(k) + '">Entfernen</button></div>').join("");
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
      (ctx === "new" && e === "opencode" && !(sel && sel.noMode) ? modeField(engModes(e), sel && sel.mode, x => btn("mode", x.v, x.v === ((sel && sel.mode) || engModes(e)[0].v), esc(x.s)), gid) : "") +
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
  // Optimieren: das in den Einstellungen gewählte Modell (Modelle → Optimieren, auch über das Menü am Knopf); leer = Standard
  function optPick() {
    const d = ((H.settings && H.settings.modelDefaults) || {}).optimize;
    return d && d.engine ? engPick(d) : {};
  }
  const optSelect = (id, busy) => engSelect("data-optmodel", id, optPick(), busy, "KI und Modell zum Verbessern");

  // ---------- Optimieren: ein Knopf mit Kürzel des Modells, Wahl im Menü (Favoriten) ----------
  // Der Knopf zeigt nur ✨ und ein Kürzel (z. B. F5.2), damit lange Modellnamen die Tastenleiste nicht sprengen.
  // Tippen öffnet ein Menü: oben sofort optimieren, darunter die Favoriten zum Auswählen (Haken), dann die ganze Liste
  // mit Suche und Sternen. Langer Druck oder Rechtsklick optimiert sofort. Wahl und Favoriten liegen in den Einstellungen
  // des Servers (modelDefaults.optimize, optFavs) und gelten so auf allen Geräten.
  const pkey = p => (p && p.engine ? p.engine + "|" + p.model : "");
  const engName = e => H.AI_NAME[e] || (catOf(e) || {}).name || e;
  const optList = () => (MC ? MC.engines.filter(c => c.models.length).flatMap(c => c.models.map(m => ({ engine: c.engine, model: m.id, name: m.name }))) : []);
  // Einstellungen vom Server schon da (vorher steht in H.settings nur der Platzhalter ohne Namen)
  const setReady = () => !!(H.settings && "name" in H.settings);
  // Standard, wenn fürs Optimieren nichts gewählt ist: Allgemein, sonst die Hintergrund-KI (wie aiEngine/aiModel im Server)
  function optDefault() { const d = areaPick("global"); return d ? { engine: d.engine, model: d.model } : engPick(null); }
  // Was der Knopf gerade nutzt
  function optEff() { const p = optPick(); return p.engine ? p : optDefault(); }
  // Kürzel: Anfangsbuchstabe und erste Versionsnummer (Fable 5.2 → F5.2), ohne Nummer die Anfänge zweier Wörter (Big Pickle → BP)
  function optShort(name) {
    const n = String(name || "").replace(/\b(free|preview|latest)\b/gi, "").trim();
    const v = (n.match(/\d+(?:\.\d+)?/) || [""])[0];
    const words = n.split(/[\s\-_/:]+/).filter(w => /^[A-Za-z]/.test(w));
    if (!words.length) return v || "?";
    return v ? words[0][0].toUpperCase() + v : words.slice(0, 2).map(w => w[0].toUpperCase()).join("");
  }
  const ENG_K = { claude: "C", codex: "X", opencode: "O", agy: "A", openai: "API" };
  // Favoriten: gespeicherte Liste, sonst die Vorgabe jeder KI
  function optFavKeys() {
    const s = H.settings && H.settings.optFavs;
    return Array.isArray(s) ? s : MC ? MC.engines.filter(c => c.models.length).map(c => c.engine + "|" + (c.model || c.models[0].id)) : [];
  }
  function optFavs() { const all = optList(); return optFavKeys().map(k => all.find(x => pkey(x) === k)).filter(Boolean); }
  // Name im Menü; die KI dazu nur, wenn derselbe Name bei mehreren KIs vorkommt
  function optName(x) { return x.name + (optList().filter(y => y.name === x.name).length > 1 ? " · " + engName(x.engine) : ""); }
  // Speichern in den Einstellungen: sofort anzeigen, bei Fehler zurück. send: nur die Änderung, wenn patch mehr enthält
  function saveSettings(patch, send) {
    if (!setReady()) { H.toast(T("Einstellungen laden noch, bitte gleich nochmal")); return Promise.resolve(false); }
    const before = H.settings;
    H.settings = { ...H.settings, ...patch };
    optRepaint();
    return API.put("/api/settings", send || patch).then(s => { H.settings = s; optRepaint(); return true; }, e => { H.settings = before; optRepaint(); H.toast(e.message); return false; });
  }
  function optRepaint() {
    H.renderMain();
    const g = $("#modelDefaultsGroup"); if (g && MC) g.innerHTML = modelDefaultsHTML();
    const l = $("#optList"), q = $("#optQ"); if (l) l.innerHTML = optListHTML(q ? q.value : "");
  }
  // Modell fürs Optimieren wählen (null: zurück zum Standard)
  function optSave(p) {
    const defs = { ...((H.settings && H.settings.modelDefaults) || {}) };
    if (p && p.engine) defs.optimize = { engine: p.engine, model: p.model }; else delete defs.optimize;
    return saveSettings({ modelDefaults: defs }, { modelDefaults: { optimize: defs.optimize || null } });
  }
  function toggleFav(k) { const cur = optFavKeys(); return saveSettings({ optFavs: cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k] }); }
  // Frühere Wahl, die nur dieses Gerät kannte (herdr:opt): einmal in die Einstellungen übernehmen
  let migrated = false;
  function migrateLocal() {
    if (migrated || !MC || !setReady()) return;
    migrated = true;
    const old = store.get("opt", null);
    if (!old) return;
    try { localStorage.removeItem("herdr:opt"); } catch (_) {}
    const d = H.settings.modelDefaults || {};
    if (!d.optimize && old.engine && catOf(old.engine) && catOf(old.engine).models.some(m => m.id === old.model)) optSave(old);
  }
  function optBtnHTML(busy) {
    if (!MC) loadModels();
    migrateLocal();
    const all = optList(), p = MC ? optEff() : {}, m = all.find(x => pkey(x) === pkey(p));
    if (all.length < 2 || !m) return '<button type="button" class="opt' + (busy ? " optrun" : "") + '" data-optimize' + (busy ? ' disabled aria-busy="true"' : "") + ' title="Nachricht von der KI verbessern lassen">' + (busy ? '<span class="opt-ic" aria-hidden="true">✨</span>' + esc(T("Verbessere …")) : "✨ Optimieren") + '</button>';
    const engs = new Set(all.map(x => x.engine)).size;
    const tip = T("Optimieren mit {m}. Langer Druck oder Rechtsklick: sofort optimieren", { m: optName(m) });
    return '<button type="button" class="opt optbtn' + (busy ? " optrun" : "") + '" data-optimize' + (busy ? ' disabled aria-busy="true"' : "") + ' title="' + esc(tip) + '" aria-label="' + esc(tip) + '" aria-haspopup="menu">' + (busy ? '<span class="opt-ic" aria-hidden="true">✨</span>' : "✨") +
      '<span class="optk" data-noi18n>' + (engs > 1 ? '<span class="ek ek-' + esc(m.engine) + '">' + esc(ENG_K[m.engine] || m.engine[0].toUpperCase()) + '</span>' : "") + esc(optShort(m.name)) + '</span></button>';
  }
  // Tipp auf den Knopf: mit nur einem Modell sofort, sonst das Menü (am Handy als Sheet). Ein Favorit wird nur
  // ausgewählt, das Menü kommt danach mit dem neuen Haken wieder.
  function optMenu(btn, ev, touchWas) {
    const run = () => H.optimizeMsg();
    const all = optList(), cur = optEff(), curM = all.find(x => pkey(x) === pkey(cur));
    if (all.length < 2 || !curM) { run(); return; }
    const touch = touchWas != null ? touchWas : (ev && ev.pointerType === "touch") || !!(window.matchMedia && matchMedia("(hover: none)").matches) || !H.ctxOpen;
    const again = () => setTimeout(() => { const b = $("[data-optimize]"); if (b && !b.disabled) optMenu(b, null, touch); }, 0);
    const favs = optFavs(), list = favs.some(x => pkey(x) === pkey(cur)) ? favs : [curM, ...favs];
    const items = [{ l: T("✨ Jetzt optimieren mit {m}", { m: optName(curM) }), kind: "primary", act: run }, { head: true, l: T("Optimieren mit"), sep: true }];
    list.forEach(x => { const on = pkey(x) === pkey(cur); items.push({ l: optName(x), check: on, act: () => { if (on) { again(); return; } optSave(x).then(again); } }); });
    const def = optDefault(), defM = all.find(x => pkey(x) === pkey(def)), chosen = ((H.settings && H.settings.modelDefaults) || {}).optimize;
    items.push({ l: T("Alle Modelle und Favoriten …"), sep: true, act: () => optSheet() });
    if (chosen && defM && pkey(defM) !== pkey(cur)) items.push({ l: T("Zurück zum Standard ({m})", { m: optName(defM) }), act: () => optSave(null).then(again) });
    if (touch) {
      H.confirmSheet(T("Optimieren"), T("Modell fürs Optimieren: {m}. Gilt nur für ✨, nicht für den Agenten.", { m: optName(curM) }),
        [...items.filter(it => !it.head).map(it => ({ l: (it.check ? "✓ " : "") + it.l, kind: it.kind, act: it.act })), { l: T("Abbrechen") }]);
      return;
    }
    const r = btn.getBoundingClientRect();
    H.ctxOpen(items, r.left, r.top, T("Modell fürs Optimieren"));
  }
  // Ganze Liste: Suche, Wahl (nur fürs Optimieren) und Sterne für die Favoriten im Menü
  function optListHTML(q) {
    if (!MC) return "";
    const cur = pkey(optEff()), favs = optFavKeys(), f = String(q || "").trim().toLowerCase();
    let h = "";
    for (const c of MC.engines.filter(c => c.models.length)) {
      const ms = c.models.filter(m => !f || m.name.toLowerCase().includes(f) || m.id.toLowerCase().includes(f));
      if (!ms.length) continue;
      h += '<div class="optgrp" data-noi18n>' + esc(engName(c.engine)) + '</div>' + ms.map(m => {
        const k = c.engine + "|" + m.id, on = k === cur, fav = favs.includes(k);
        return '<div class="optrow' + (on ? " on" : "") + '"><button type="button" class="optname" data-optset="' + esc(k) + '" aria-pressed="' + on + '"><span class="ck" aria-hidden="true">' + (on ? "✓" : "") + '</span><span class="t" data-noi18n>' + esc(m.name) + '</span>' + (m.id === c.model && c.models.length > 1 ? '<small>Vorgabe</small>' : "") + '</button>' +
          '<button type="button" class="optstar' + (fav ? " on" : "") + '" data-optfav="' + esc(k) + '" aria-pressed="' + fav + '" title="Favorit" aria-label="Favorit">★</button></div>';
      }).join("");
    }
    return h || '<div class="hint">Nichts gefunden</div>';
  }
  function optSheet() {
    if (!MC) { loadModels().then(optSheet); return; }
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter optsheet" role="dialog" aria-label="Modell fürs Optimieren"><div class="grab"></div><h2>Modell fürs Optimieren</h2>' +
      '<div class="hint">Gilt nur für ✨ Optimieren, nicht für den Agenten. Mit ★ kommt ein Modell ins Menü des Knopfs.</div>' +
      '<div class="field"><input id="optQ" type="search" placeholder="Modell suchen …" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Modell suchen"></div>' +
      '<div class="optlist" id="optList">' + optListHTML("") + '</div></div></div>';
  }
  document.addEventListener("click", e => {
    const t = e.target.closest && e.target.closest("[data-optset], [data-optfav], [data-optsheet]");
    if (!t) return;
    if (t.hasAttribute("data-optsheet")) { optSheet(); return; }
    if (t.dataset.optset) { optSave(splitPick(t.dataset.optset)); H.closeSheet(); return; }
    toggleFav(t.dataset.optfav);
  });
  document.addEventListener("input", e => { if (e.target && e.target.id === "optQ") { const l = $("#optList"); if (l) l.innerHTML = optListHTML(e.target.value); } });
  // Langer Druck (Finger) oder Rechtsklick auf den Knopf: sofort optimieren, ohne Menü
  let optT = null, optFired = false, ox = 0, oy = 0;
  document.addEventListener("pointerdown", e => {
    const b = e.target.closest && e.target.closest("[data-optimize]");
    clearTimeout(optT); optT = null; optFired = false;
    if (!b || b.disabled || e.pointerType === "mouse") return;
    ox = e.clientX; oy = e.clientY;
    optT = setTimeout(() => { optT = null; optFired = true; try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {} H.optimizeMsg(); }, 550);
  }, true);
  // Wischen (Tastenleiste seitlich schieben) ist kein langer Druck
  document.addEventListener("pointermove", e => { if (optT && Math.hypot(e.clientX - ox, e.clientY - oy) > 10) { clearTimeout(optT); optT = null; } }, true);
  ["pointerup", "pointercancel"].forEach(n => document.addEventListener(n, () => { clearTimeout(optT); optT = null; }, true));
  document.addEventListener("contextmenu", e => {
    const b = e.target.closest && e.target.closest("[data-optimize]");
    if (!b) return;
    e.preventDefault();
    if (!optFired && !b.disabled) H.optimizeMsg();
  });
  // Nach dem langen Druck öffnet das Loslassen nicht noch das Menü
  document.addEventListener("click", e => { if (!optFired) return; optFired = false; if (e.target.closest && e.target.closest(".keys")) { e.preventDefault(); e.stopPropagation(); } }, true);
  // Für die anderen Teile: Konstanten
  Object.assign(H, { catOf, modeField, engModeName, engModes, engModelName, engSelect, mcHooks, optBtnHTML, optMenu, optSave, optSelect, optShort, splitPick });
})();
