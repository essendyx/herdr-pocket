// herdr App, Teil permrules.js. Freigabe-Regeln der Agents ("immer erlauben"): anzeigen, einzeln löschen, von Hand
// hinzufügen. Der Server liest und schreibt die Dateien der Agents (server/permrules.ts).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, esc, feat, T, toast } = H;
  const NAME = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };
  const HINT = { claude: "Bash(bun test:*)", codex: "git status" };
  let files = null, err = "", armed = null;
  const base = p => String(p || "").replace(/\/+$/, "").split("/").pop();

  // Eine Regeldatei: Kopf (Agent, global oder Projekt, Pfad), Regeln mit Löschen, Feld zum Hinzufügen
  function fileHTML(f, i) {
    const where = f.scope === "global" ? T("Global") : base(f.project);
    const rules = f.rules.length
      ? '<ul class="prlist">' + f.rules.map((r, k) => '<li><code data-noi18n>' + esc(r.rule) + '</code>' +
          (r.decision !== "allow" ? '<span class="prdec" data-noi18n>' + esc(r.decision) + '</span>' : "") +
          (f.editable ? '<button type="button" class="btn" data-pr-del="' + i + ':' + k + '">' + esc(T("Löschen")) + '</button>' : "") + '</li>').join("") + '</ul>'
      : '<div class="hint">' + esc(T("Keine Regeln")) + '</div>';
    const add = f.editable && HINT[f.agent]
      ? '<div class="prr"><input id="prIn' + i + '" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + esc(HINT[f.agent]) + '" aria-label="' + esc(T("Neue Regel")) + '"><button type="button" class="btn" data-pr-add="' + i + '">' + esc(T("Hinzufügen")) + '</button></div>'
      : "";
    const note = f.error ? '<div class="hint warn">' + esc(T("Datei nicht lesbar ({fehler}), die App ändert sie nicht.", { fehler: T(f.error) })) + '</div>'
      : f.agent === "opencode" ? '<div class="hint">' + esc(T("Nur Anzeige, ändern in opencode.json. „Allow always“ in einer Freigabe gilt bei opencode nur bis zum Neustart.")) + '</div>'
      : f.agent === "codex" ? '<div class="hint">' + esc(T("Befehlsanfang als Wörter. Gilt für neu gestartete Codex-Sitzungen.")) + '</div>'
      : "";
    const head = '<b data-noi18n>' + esc(NAME[f.agent] || f.agent) + ' · ' + esc(where) + '</b> <small class="prcount" data-noi18n>' + esc(String(f.rules.length)) + '</small>';
    const body = '<small class="prpath" data-noi18n>' + esc(f.path) + '</small>' + note + rules + add;
    // Projekte eingeklappt, damit die Liste bei vielen Projekten kurz bleibt
    return f.scope === "global"
      ? '<div class="prfile">' + head + body + '</div>'
      : '<details class="prfile"' + (f.rules.length ? " open" : "") + '><summary>' + head + '</summary>' + body + '</details>';
  }
  function bodyHTML() {
    return err ? '<div class="hint warn">' + esc(err) + '</div>'
      : !files ? '<div class="hint">' + esc(T("Lade …")) + '</div>'
      : !files.length ? '<div class="hint">' + esc(T("Kein Agent mit verwaltbaren Regeln eingerichtet.")) + '</div>'
      : files.map(fileHTML).join("");
  }
  function sheetHTML() {
    return '<div class="sheet-wrap" data-close><div class="sheet gutter prsheet" role="dialog" aria-label="' + esc(T("Freigabe-Regeln")) + '"><div class="grab"></div><h2>' + esc(T("Freigabe-Regeln")) + '</h2>' +
      '<div class="hint">' + esc(T("Was die Agents ohne Nachfrage tun dürfen. Neue Regeln entstehen mit „Immer erlauben“ in einer Freigabe oder hier von Hand.")) + '</div>' +
      (feat().kinds.includes("agy") ? '<div class="hint">' + esc(T("Regeln von Antigravity zeigt die App hier nicht an, die verwaltest du in der Antigravity CLI.")) + '</div>' : "") +
      '<div id="prBody">' + bodyHTML() + '</div></div></div>';
  }
  function paint() {
    const b = $("#prBody");
    if (!b) return;
    // Eingaben behalten, wenn nach einer Änderung neu gezeichnet wird
    const keep = {};
    b.querySelectorAll("input[id]").forEach(e => { if (e.value) keep[e.id] = e.value; });
    b.innerHTML = bodyHTML();
    for (const k in keep) { const e = document.getElementById(k); if (e) e.value = keep[k]; }
  }
  function load() {
    return API.get("/api/permrules").then(v => { files = v.files || []; err = ""; paint(); }, e => { err = e.message; paint(); });
  }
  function open() {
    files = null; err = ""; armed = null;
    $("#sheetHost").innerHTML = sheetHTML();
    load();
  }
  function click(t) {
    if (t.hasAttribute("data-permrules")) { open(); return true; }
    if (t.dataset.prDel) {
      const [i, k] = t.dataset.prDel.split(":").map(Number);
      const f = files && files[i], r = f && f.rules[k];
      if (!r) return true;
      // Zweimal tippen statt Bestätigungsdialog
      if (armed !== t.dataset.prDel) {
        armed = t.dataset.prDel; t.textContent = T("Wirklich löschen?"); t.classList.add("warn");
        setTimeout(() => { if (armed === t.dataset.prDel) armed = null; if (t.isConnected) { t.textContent = T("Löschen"); t.classList.remove("warn"); } }, 4000);
        return true;
      }
      armed = null; t.disabled = true;
      API.del("/api/permrules", { file: f.id, rule: r.rule, decision: r.decision }).then(v => { files = v.files || []; paint(); toast("Regel gelöscht"); }, e => { toast(e.message); load(); });
      return true;
    }
    if (t.dataset.prAdd) {
      const i = Number(t.dataset.prAdd), f = files && files[i], inp = $("#prIn" + i);
      if (!f || !inp || !inp.value.trim()) return true;
      API.post("/api/permrules", { file: f.id, rule: inp.value.trim() }).then(v => { inp.value = ""; files = v.files || []; paint(); toast("Regel hinzugefügt"); }, e => toast(e.message));
      return true;
    }
    return false;
  }
  H.share({ permRulesClick: click, permRulesOpen: open });
})();
