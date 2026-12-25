// herdr App, Teil waechter.js. Hänger-Wächter und Budget je Agent (server/waechter.ts): Hinweis „keine Ausgabe seit …“
// in Chat und Liste, Budget im Agent-Menü setzen, Anzeige am Kopf und auf der Karte, Karte „Budget erreicht“ im Chat,
// Schwelle des Wächters und der Budget-Warnung je Agent (Anteil am Wochenlimit) in den Einstellungen unter Benachrichtigungen.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, esc, T, toast } = H;
  const enc = encodeURIComponent;
  const HANG_OPTS = [0, 5, 10, 15, 30, 60];
  // Budget-Warnung je Agent (server/weekshare.ts): Anteil einer Sitzung am Wochenlimit, Vorgabe 5 %
  const WEEK_OPTS = [0, 2, 5, 10, 20];
  const weekWarn = () => { const n = Number(H.settings && H.settings.weekWarn); return H.settings && H.settings.weekWarn != null && WEEK_OPTS.includes(n) ? n : 5; };
  const hangMin = () => { const n = Number(H.settings && H.settings.hangMin); return H.settings && H.settings.hangMin != null && HANG_OPTS.includes(n) ? n : 15; };
  const isClaude = a => !a.kind || a.kind === "claude";
  const de = (x, d) => I18N.num(x, { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false });
  const usd = x => { const v = x >= 100 ? String(Math.round(x)) : de(x, 2); return I18N.lang === "de" ? v + " $" : "$" + v; };
  const stallMin = at => Math.max(1, Math.floor((Date.now() - at) / 60000));
  // Text mit laufender Minute: data-at und data-k, der Takt unten schreibt ihn jede Minute neu
  const stallSpan = (a, k) => '<span class="stalltx" data-at="' + Number(a.stallAt) + '" data-k="' + esc(k) + '">' + esc(T(k, { n: String(stallMin(a.stallAt)) })) + '</span>';
  const stalled = a => a.status === "working" && !!a.stallAt;

  // Budget als Kurztext: "3,20 $ von 5 $ · 12 von 30 Min"
  function budgetText(b) {
    const p = [];
    if (b.usd != null) p.push(T("{x} von {y}", { x: usd(b.usedUsd || 0), y: usd(b.usd) }));
    if (b.min != null) p.push(T("{x} von {y} Min", { x: String(b.usedMin), y: String(b.min) }));
    return p.join(" · ");
  }
  const budgetChip = (a, cls) => a.budget ? '<button type="button" class="' + cls + (a.budget.hit ? " hit" : "") + '" data-budget="' + esc(a.id) + '" title="' + esc(T("Budget")) + '" data-noi18n>' + esc(budgetText(a.budget)) + '</button>' : "";

  // Kopf des Chats: Budget neben dem Stopp-Knopf
  const head = a => budgetChip(a, "bchip");
  // Karte in der Liste: Hänger-Hinweis mit Stopp, Budget
  function card(a) {
    const h = stalled(a) ? '<span class="stallmark" data-noi18n>' + stallSpan(a, "keine Ausgabe seit {n} Min") +
      '<button type="button" class="btn danger' + (H.armed === "stop:" + a.id ? " armed" : "") + '" data-armkey data-wstop="' + esc(a.id) + '">' + esc(T("Stopp")) + '</button></span>' : "";
    return h + budgetChip(a, "bmark bchip");
  }
  // Im Chat unter "Arbeitet seit …": dezenter Hinweis mit dem Stopp-Knopf
  const chat = a => stalled(a) ? '<div class="stallhint" data-noi18n>' + stallSpan(a, "Keine Ausgabe seit {n} Min, der Agent scheint zu hängen.") +
    '<button type="button" class="btn danger' + (H.armed === "stop:" + a.id ? " armed" : "") + '" data-armkey data-stop>' + esc(T("Stopp")) + '</button></div>' : "";
  // Karte "Budget erreicht"; beim Kostendeckel fragt sie, ob er weitermachen soll, und bietet einen anderen Betrag an
  function hitCard(a) {
    const b = a.budget; if (!b || !b.hit) return "";
    const cap = !!b.cap;
    const lim = b.hit.why === "cost" ? usd(b.usd) : T("{n} Min", { n: String(b.min) });
    const note = b.hit.stopped ? T("Der Agent wurde angehalten.") : a.status === "blocked" ? T("Er wartet gerade auf dich, darum nicht angehalten.") : "";
    return '<div class="tipcard budgetcard" data-noi18n><div class="tiph"><span class="spark">⏸</span>' + esc(T(cap ? "Kostendeckel von {x} erreicht. Weitermachen?" : "Budget von {x} erreicht", { x: lim })) + '</div>' +
      '<div class="tipt">' + esc(budgetText(b) + (note ? ". " + note : "") + (cap ? (note ? " " : ". ") + T("Nachrichten warten so lange.") : "")) + '</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-budget-more="' + esc(a.id) + '">' + esc(T(cap ? "Weitermachen (+gleicher Betrag)" : "Weitermachen (+gleiches Budget)")) + '</button>' +
      (cap && b.usd != null ? '<button type="button" class="btn" data-budget-raise="' + esc(a.id) + '">' + esc(T("Limit erhöhen …")) + '</button>' : "") +
      '<button type="button" class="btn" data-budget-del="' + esc(a.id) + '">' + esc(T(cap ? "Limit entfernen" : "Budget entfernen")) + '</button></div></div>';
  }
  // Limit um einen eigenen Betrag erhöhen, danach macht der Agent weiter
  function raiseSheet(id) {
    const a = byId(id); if (!a || !a.budget) return;
    const head = T("Limit erhöhen");
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter budgetsheet" role="dialog" aria-label="' + esc(head) + '"><div class="grab"></div><h2>' + esc(head) + '</h2>' +
      '<div class="hint" data-noi18n>' + esc(T("Aktuell: {x}", { x: budgetText(a.budget) })) + '</div>' +
      '<div class="field"><label for="bdRaise">' + esc(T("Um wie viel $ erhöhen?")) + '</label><input id="bdRaise" type="text" inputmode="decimal" autocomplete="off"></div>' +
      '<div class="hint" id="bdErr" role="alert"></div>' +
      '<div class="stack"><button type="button" class="btn primary" data-budget-raise-go="' + esc(a.id) + '">' + esc(T("Erhöhen und weitermachen")) + '</button>' +
      '<button type="button" class="btn" data-close-btn>' + esc(T("Abbrechen")) + '</button></div></div></div>';
    setTimeout(() => { const i = $("#bdRaise"); if (i) i.focus(); }, 0);
  }
  async function raise(id) {
    const v = ($("#bdRaise") || {}).value || "", err = $("#bdErr");
    if (!v.trim()) { if (err) err.textContent = T("Bitte einen Betrag angeben"); return; }
    try {
      await API.post("/api/agents/" + enc(id) + "/budget/continue", { usd: v.trim() });
      $("#sheetHost").innerHTML = ""; toast(T("Budget erhöht, es geht weiter")); H.refreshState();
    } catch (e) { if (err) err.textContent = e.message; else toast(e.message); }
  }

  // Sheet: Budget setzen (Zeit für alle, Kosten nur bei Claude)
  function sheet(id) {
    const a = byId(id); if (!a) return;
    const b = a.budget, c = isClaude(a);
    const head = T("Budget");
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter budgetsheet" role="dialog" aria-label="' + esc(head) + '"><div class="grab"></div><h2>' + esc(head) + '</h2>' +
      '<div class="hint">' + esc(c ? T("Ist eine Grenze erreicht, hält die App den Agent an wie der Stopp-Knopf und meldet sich. Wartet er gerade auf dich, meldet sie es nur.")
        : T("Ist die Zeit erreicht, hält die App den Agent an wie der Stopp-Knopf und meldet sich. Wartet er gerade auf dich, meldet sie es nur.")) + '</div>' +
      (b ? '<div class="hint" data-noi18n>' + esc(T("Aktuell: {x}", { x: budgetText(b) })) + '</div>' : "") +
      '<div class="field"><label for="bdMin">' + esc(T("Arbeitszeit in Minuten (ab jetzt)")) + '</label><input id="bdMin" type="number" inputmode="numeric" min="1" max="1440" step="1" autocomplete="off"></div>' +
      (c ? '<div class="field"><label for="bdUsd">' + esc(T("Kosten in $ zu API-Listenpreisen (ab jetzt)")) + '</label><input id="bdUsd" type="text" inputmode="decimal" autocomplete="off"></div>' : "") +
      '<div class="hint" id="bdErr" role="alert"></div>' +
      '<div class="stack"><button type="button" class="btn primary" data-budget-save="' + esc(a.id) + '">' + esc(T("Budget setzen")) + '</button>' +
      (b ? '<button type="button" class="btn danger" data-budget-del="' + esc(a.id) + '">' + esc(T("Budget entfernen")) + '</button>' : "") +
      '<button type="button" class="btn" data-close-btn>' + esc(T("Abbrechen")) + '</button></div></div></div>';
    setTimeout(() => { const i = $("#bdMin"); if (i) i.focus(); }, 0);
  }
  async function save(id) {
    const min = ($("#bdMin") || {}).value || "", u = ($("#bdUsd") || {}).value || "";
    const err = $("#bdErr");
    if (!min.trim() && !u.trim()) { if (err) err.textContent = T("Bitte Zeit oder Kosten angeben"); return; }
    try {
      await API.put("/api/agents/" + enc(id) + "/budget", { min: min.trim() || undefined, usd: u.trim() || undefined });
      $("#sheetHost").innerHTML = ""; toast(T("Budget gesetzt")); H.refreshState();
    } catch (e) { if (err) err.textContent = e.message; else toast(e.message); }
  }

  // Einstellungen > Benachrichtigungen: Schwelle des Wächters
  const setHTML = () => '<div class="row col"><div class="lbl">' + esc(T("Agent scheint zu hängen")) + '<small>' + esc(T("Mitteilung, wenn ein arbeitender Agent so lange weder Verlauf noch Bildschirm ändert. Ruhezeit und stummgeschaltete Agents gelten.")) + '</small></div><div class="chips">' +
    HANG_OPTS.map(m => '<button type="button" data-hang-min="' + m + '" aria-pressed="' + (hangMin() === m) + '">' + esc(m ? T("{n} Min", { n: String(m) }) : T("Aus")) + '</button>').join("") + '</div></div>';

  // Einstellungen > Benachrichtigungen: Schwelle der Budget-Warnung je Agent
  const weekSetHTML = () => '<div class="row col"><div class="lbl">' + esc(T("Agent verbraucht viel vom Wochenlimit")) + '<small>' + esc(T("Mitteilung, sobald eine einzelne Agent-Sitzung diesen Anteil des Wochenlimits verbraucht hat, einmal je Sitzung und Schwelle. Geschätzt aus dem Anstieg des Abo-Verbrauchs, verteilt nach den Kosten (Claude) bzw. der Arbeitszeit (Codex) der arbeitenden Sitzungen. Ruhezeit und stummgeschaltete Agents gelten.")) + '</small></div><div class="chips">' +
    WEEK_OPTS.map(p => '<button type="button" data-week-warn="' + p + '" aria-pressed="' + (weekWarn() === p) + '">' + esc(p ? p + " %" : T("Aus")) + '</button>').join("") + '</div></div>';

  // Einstellungen > Agents: Standard-Kostendeckel neuer Claude-Agents, leer = keiner
  const capNow = () => { const n = Number(H.settings && H.settings.costCap); return n > 0 ? n : 0; };
  const capNum = n => I18N.num(n, { maximumFractionDigits: 2, useGrouping: false });
  const capSetHTML = () => '<div class="row"><div class="field" style="flex:1;margin:0"><label for="capUsd">' + esc(T("Standard-Kostendeckel in $")) + '</label>' +
    '<input id="capUsd" type="text" inputmode="decimal" autocomplete="off" placeholder="' + esc(T("Kein Limit")) + '" value="' + (capNow() ? esc(capNum(capNow())) : "") + '">' +
    '<small>' + esc(T("Für neu gestartete Claude-Agents, zu API-Listenpreisen. Ist er erreicht, hält die App den Agent an und fragt per Push, ob er weitermachen soll. Beim Start änderbar. Leer: kein Limit.")) + '</small></div>' +
    '<button type="button" class="btn" data-cap-save>' + esc(T("Speichern")) + '</button></div>';
  async function saveCap() {
    const v = ($("#capUsd") || {}).value || "";
    try {
      const s = await API.put("/api/settings", { ...H.settings, costCap: v.trim() });
      H.settings.costCap = (s && s.costCap) || 0;
      const g = $("#capGroup"); if (g) g.innerHTML = capSetHTML();
      toast(T(capNow() ? "Kostendeckel gespeichert" : "Kostendeckel aus"));
    } catch (e) { toast(e.message); }
  }
  // Feld im Dialog "Neuer Agent"
  const capField = shown => '<div class="field" id="capBox"' + (shown ? "" : " hidden") + '><label for="ncap">' + esc(T("Kostendeckel in $")) + ' <span class="opt-l">optional</span></label>' +
    '<input id="ncap" type="text" inputmode="decimal" autocomplete="off" placeholder="' + esc(capNow() ? T("Standard: {x}", { x: usd(capNow()) }) : T("Kein Limit")) + '">' +
    '<div class="hint">' + esc(T("Zu API-Listenpreisen. Leer: Standard aus den Einstellungen, 0: kein Limit.")) + '</div></div>';

  // Klicks aus events.js: true, wenn erledigt
  function click(t) {
    if (t.hasAttribute("data-cap-save")) { saveCap(); return true; }
    if (t.dataset.budgetRaise) { raiseSheet(t.dataset.budgetRaise); return true; }
    if (t.dataset.budgetRaiseGo) { raise(t.dataset.budgetRaiseGo); return true; }
    if (t.dataset.weekWarn != null) {
      H.settings.weekWarn = Number(t.dataset.weekWarn);
      const g = $("#weekGroup"); if (g) g.innerHTML = weekSetHTML();
      API.put("/api/settings", H.settings).catch(e => toast(e.message));
      return true;
    }
    if (t.dataset.hangMin != null) {
      H.settings.hangMin = Number(t.dataset.hangMin);
      const g = $("#hangGroup"); if (g) g.innerHTML = setHTML();
      API.put("/api/settings", H.settings).catch(e => toast(e.message));
      return true;
    }
    if (t.dataset.wstop) {
      H.stopTwice(t, t.dataset.wstop);
      return true;
    }
    if (t.dataset.budget) { sheet(t.dataset.budget); return true; }
    if (t.dataset.budgetSave) { save(t.dataset.budgetSave); return true; }
    if (t.dataset.budgetDel) {
      const id = t.dataset.budgetDel;
      $("#sheetHost").innerHTML = "";
      API.del("/api/agents/" + enc(id) + "/budget").then(() => { toast(T("Budget entfernt")); H.refreshState(); }).catch(e => toast(e.message));
      return true;
    }
    if (t.dataset.budgetMore) {
      const id = t.dataset.budgetMore;
      API.post("/api/agents/" + enc(id) + "/budget/continue", {}).then(() => { toast(T("Budget erhöht, es geht weiter")); H.refreshState(); }).catch(e => toast(e.message));
      return true;
    }
    return false;
  }
  // Minuten im Hinweis laufen weiter, auch ohne neuen Zustand vom Server
  setInterval(() => {
    document.querySelectorAll(".stalltx[data-at]").forEach(el => { el.textContent = T(el.dataset.k, { n: String(stallMin(Number(el.dataset.at))) }); });
  }, 30_000);

  Object.assign(H, { watchHead: head, watchCard: card, watchChat: chat, budgetCard: hitCard, budgetSheet: sheet, hangSetHTML: setHTML, weekSetHTML, capSetHTML, capField, watchClick: click });
})();
