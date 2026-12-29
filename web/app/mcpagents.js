// herdr App, Teil mcpagents.js. Alle MCP-Server, die die Agents tatsächlich sehen (auch nicht von der App angelegte), global und
// je Projekt: anzeigen, prüfen, ein- und ausschalten. Der Server liest und schaltet die Dateien der Agents (server/mcpagents.ts).
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, esc, T, toast } = H;
  const NAME = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", agy: "Antigravity" };
  const SOURCE = { app: "App", user: "eigener Eintrag", local: "nur dieses Projekt", file: "Projektdatei", plugin: "Plugin", connector: "claude.ai-Connector", herdr: "gehört zur App, wird von ihr aktuell gehalten" };
  const OFF = { global: "global aus", project: "im Projekt aus", shared: "gesperrt in .claude/settings.json", menu: "in Claude Code über /mcp aus", untrusted: "Codex vertraut dem Projekt nicht", approval: "noch nicht in Claude Code freigegeben", connectors: "alle Connectors aus" };
  const STATUS = { connected: "erreichbar", needs_auth: "Anmeldung nötig", failed: "nicht erreichbar", disabled: "aus", pending_approval: "nicht freigegeben", not_checked: "nicht geprüft" };
  let view = null, err = "", project = "", checking = false, seq = 0;

  function rowHTML(e, i) {
    const bad = e.status === "failed" || e.status === "needs_auth";
    const dot = e.status && e.enabled ? '<span class="mcpl-dot' + (e.status === "connected" ? " ok" : bad ? " bad" : "") + '" title="' + esc(T(STATUS[e.status] || e.status)) + '"></span>' : "";
    const info = [T(SOURCE[e.source] || e.source)];
    if (e.source === "herdr" && H.waOn && H.waOn()) info.push(T("wird von WhatsApp benötigt"));
    if (!e.enabled && e.offBy) info.push(T(OFF[e.offBy] || e.offBy));
    else if (e.status) info.push(typeof e.tools === "number" ? T("ok, {n} Werkzeuge", { n: e.tools }) : T(STATUS[e.status] || e.status));
    return '<li><div class="ma-main"><b data-noi18n>' + esc(e.name) + '</b>' + dot + '<small>' + esc(info.join(" · ")) + '</small>' +
      (e.target ? '<code data-noi18n>' + esc(e.target) + '</code>' : "") + (e.error && bad ? '<small class="ma-err">' + esc(T(e.error)) + '</small>' : "") + '</div>' +
      '<button type="button" class="mcpl-chip" role="switch" aria-checked="' + !!e.enabled + '" aria-label="' + esc(e.name + ", " + NAME[e.kind]) + '" data-ma-sw="' + i + '"' + (e.switchable ? "" : " disabled") + '>' + esc(T(e.enabled ? "An" : "Aus")) + '</button></li>';
  }
  function bodyHTML() {
    if (err) return '<div class="hint warn">' + esc(err) + '</div>';
    if (!view) return '<div class="hint">' + esc(T("Lade …")) + '</div>';
    const pick = '<div class="ma-top"><select id="maProject" aria-label="' + esc(T("Gültig für")) + '" data-noi18n><option value="">' + esc(T("Global (alle Projekte)")) + '</option>' +
      view.projectNames.map(n => '<option' + (n === project ? " selected" : "") + '>' + esc(n) + '</option>').join("") + '</select>' +
      '<button type="button" class="btn small" data-ma-check' + (checking ? " disabled" : "") + '>' + esc(T(checking ? "Prüfe …" : "Status prüfen")) + '</button></div>';
    const kinds = view.kinds.map(k => {
      const rows = view.entries.map((e, i) => (e.kind === k ? rowHTML(e, i) : "")).join("");
      return '<div class="ma-kind"><h3 data-noi18n>' + esc(NAME[k] || k) + '</h3>' + (rows ? '<ul>' + rows + '</ul>' : '<div class="hint">' + esc(T("Keine MCP-Server")) + '</div>') +
        (k === "agy" && project ? '<div class="hint">' + esc(T("Antigravity: Server lassen sich nur global schalten")) + '</div>' : "") + '</div>';
    }).join("");
    const diff = !project && view.projects && view.projects.length ? '<div class="ma-kind"><h3>' + esc(T("Projekte mit Abweichungen")) + '</h3><div class="ma-projs">' +
      view.projects.map(p => '<button type="button" class="btn small" data-ma-proj="' + esc(p.name) + '" data-noi18n>' + esc(p.name) + ' (' + p.entries.length + ')</button>').join("") + '</div></div>' : "";
    return pick + (view.unreadable ? '<div class="hint warn">' + esc(T("Datei nicht lesbar")) + ': <span data-noi18n>' + esc(view.unreadable.join(", ")) + '</span></div>' : "") + kinds + diff;
  }
  function paint() { const b = $("#maBody"); if (b) b.innerHTML = bodyHTML(); }
  // seq: Antworten eines vorher gewählten Projekts nicht mehr zeigen
  function load(check) {
    const n = ++seq;
    checking = !!check; paint();
    const q = [project ? "project=" + encodeURIComponent(project) : "", check ? "check=1" : ""].filter(Boolean).join("&");
    return API.get("/api/mcp-servers/agents" + (q ? "?" + q : "")).then(v => { if (n !== seq) return; view = v; err = ""; checking = false; paint(); },
      e => { if (n !== seq) return; checking = false; if (view) { toast(e.message); paint(); } else { err = e.message; paint(); } });
  }
  function open() {
    view = null; err = ""; project = "";
    $("#sheetHost").innerHTML = '<div class="sheet-wrap" data-close><div class="sheet gutter masheet" role="dialog" aria-label="' + esc(T("Alle MCP-Server der Agents")) + '"><div class="grab"></div><h2>' + esc(T("Alle MCP-Server der Agents")) + '</h2>' +
      '<div class="hint">' + esc(T("Was die Agents wirklich sehen, auch Einträge, die nicht aus der App kommen. Ausschalten löscht nichts. Laufende Agents sehen Änderungen erst beim nächsten Start, Worktrees sind eigene Ordner.")) + '</div>' +
      '<div id="maBody"></div></div></div>';
    load();
  }
  function click(t) {
    const d = t.dataset;
    if (t.hasAttribute("data-mcpagents")) { open(); return true; }
    if (t.hasAttribute("data-ma-check")) { load(true); return true; }
    if (d.maProj) { project = d.maProj; load(); return true; }
    if (d.maSw) {
      const e = view && view.entries[Number(d.maSw)]; if (!e) return true;
      t.disabled = true;
      const b = { name: e.name, kind: e.kind, enabled: !e.enabled };
      if (project) b.project = project;
      API.post("/api/mcp-servers/agents/switch", b).then(() => { toast(T(b.enabled ? "Eingeschaltet" : "Ausgeschaltet")); if (H.mcpsReload) H.mcpsReload(); }, x => toast(x.message)).then(() => load());
      return true;
    }
    return false;
  }
  document.addEventListener("change", e => { if (e.target && e.target.id === "maProject") { project = e.target.value; load(); } });
  H.share({ mcpAgentsClick: click });
})();
