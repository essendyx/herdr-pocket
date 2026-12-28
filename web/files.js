// Tab Dateien: Dateien im Ordner des Agents durchblättern und nach Namen suchen, öffnen, bearbeiten und speichern.
// Am Handy eine Ansicht zur Zeit (Liste oder Editor), auf breiten Flächen Liste links und Editor rechts.
// Der Bereich bleibt beim Neuzeichnen der App stehen (die App lässt #fpane in Ruhe), damit Eingabe, Auswahl und
// Tastatur erhalten bleiben. Ungespeicherte Änderungen bleiben je Agent im Speicher und zusätzlich im Browser
// (localStorage), so gehen sie auch nicht verloren, wenn das Handy die App im Hintergrund beendet.
// Gespeichert wird nur, wenn die Datei seit dem Öffnen unverändert ist; sonst fragt die App (der Agent schreibt mit).
// Nutzt window.HerdrUI aus app/start.js.
(function () {
  const U = () => window.HerdrUI;
  const T = (s, v) => I18N.t(s, v);
  const esc = s => U().esc(s);
  const enc = encodeURIComponent;
  const LS = "herdr-fdraft:";
  const S = {};            // Agent -> { dir, lists, q, hits, open, checkAt, sel }; sel = Map Pfad -> "file"|"dir" im Auswählmodus
  let busySave = false, searchT = null, draftT = null, posRaf = 0;

  const ICON = {
    dir: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M10 12.5 8 14.5l2 2M14 12.5l2 2-2 2"/></svg>',
    img: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/></svg>',
    right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 11v6M9 14h6"/></svg>',
    reload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m6 15 6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 16.5h4"/></svg>',
    media: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M10 11.5v6l5-3z"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></svg>',
    pick: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="3.5"/><path d="m8 12.5 2.8 2.8L16.5 9"/></svg>',
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="4" y="4" width="16" height="16" rx="4"/></svg>',
    boxOn: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4.5" fill="currentColor"/><path d="m7.8 12.4 2.9 2.9 5.6-6" fill="none" stroke="var(--accent-fg)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  };
  const CODE_EXT = /\.(m?[jt]sx?|c?js|json5?|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|bash|zsh|fish|ps1|lua|sql|ya?ml|toml|ini|conf|cfg|env|xml|html?|css|scss|less|vue|svelte|astro|dart|ex|exs|erl|hs|ml|scala|r|pl|nix|tf|gradle|lock|dockerfile|makefile)$/i;
  const IMG_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i;
  const MEDIA_EXT = /\.(mp4|m4v|webm|mov|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;

  const st = id => S[id] || (S[id] = { dir: "", lists: {}, q: "", hits: null, open: null, checkAt: 0, sel: null });
  const agentOf = id => U().agent(id);
  const homeOf = a => (a && (a.home || a.cwd)) || "";
  const baseName = p => p.slice(p.lastIndexOf("/") + 1);
  const dirName = p => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const fsUrl = (id, op, q) => "/api/agents/" + enc(id) + "/fs/" + op + (q ? "?" + q : "");
  const coarse = () => !!(window.matchMedia && matchMedia("(pointer: coarse)").matches);
  const norm = s => String(s).replace(/\r\n?/g, "\n");
  // Rohe Datei: zum Ansehen (Prüfsumme im Link, damit eine geänderte Datei neu lädt) oder zum Herunterladen
  const rawUrl = (id, o, dl) => fsUrl(id, "raw", "path=" + enc(o.path) + (dl ? "&dl=1" : "&h=" + enc((o.view && (o.view.hash || o.view.mtime)) || "")));
  function size(n) {
    if (n < 1024) return T("{n} B", { n });
    if (n < 1024 * 1024) return I18N.num(n / 1024, { maximumFractionDigits: 1 }) + " KB";
    return I18N.num(n / 1024 / 1024, { maximumFractionDigits: 1 }) + " MB";
  }
  // Änderungszeit: kürzlich relativ, sonst Datum
  const when = ms => (Date.now() - ms < 2 * 86400_000 ? U().ago(ms) : I18N.date(new Date(ms), { day: "numeric", month: "short", year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : "numeric" }));
  // Datum und Uhrzeit für die Spalte Geändert (breite Liste), im eingestellten Datumsformat
  const stamp = ms => I18N.dt(new Date(ms), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

  // Sortierung der Ordnerliste wie im Explorer: Name, Änderungsdatum oder Größe, auf- oder absteigend. Ordner bleiben
  // oben. Gilt für alle Agents und bleibt im Browser gemerkt. Name aufsteigend liefert schon der Server.
  const SORT_FIRST = { name: "asc", mtime: "desc", size: "desc" };   // Richtung beim ersten Tippen auf die Spalte
  const SORT_KEY = "herdr-fsort";
  let sort = (() => { try { const [k, d] = (localStorage.getItem(SORT_KEY) || "").split(":"); if (SORT_FIRST[k] && (d === "asc" || d === "desc")) return { k, d }; } catch (_) {} return { k: "name", d: "asc" }; })();
  const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
  function sorted(entries) {
    if (sort.k === "name" && sort.d === "asc") return entries;
    const byName = (a, b) => collator.compare(a.name, b.name), dir = sort.d === "asc" ? 1 : -1;
    const by = sort.k === "mtime" ? (a, b) => (a.mtime - b.mtime) || byName(a, b) : sort.k === "size" ? (a, b) => (a.size - b.size) || byName(a, b) : byName;
    return entries.slice().sort((a, b) => {
      const g = (a.type === "dir" ? 0 : 1) - (b.type === "dir" ? 0 : 1);
      if (g) return g;
      // Ordner haben keine Größe: nach Größe sortiert stehen sie nach Namen
      if (sort.k === "size" && a.type === "dir") return byName(a, b);
      return dir * by(a, b);
    });
  }
  function setSort(id, k) {
    sort = sort.k === k ? { k, d: sort.d === "asc" ? "desc" : "asc" } : { k, d: SORT_FIRST[k] };
    try { localStorage.setItem(SORT_KEY, sort.k + ":" + sort.d); } catch (_) {}
    paintList(id);
  }
  function sortHead() {
    const b = (k, label, cls) => {
      const on = sort.k === k, word = T(sort.d === "asc" ? "aufsteigend" : "absteigend");
      return '<button type="button" class="fh ' + cls + (on ? " on" : "") + '" data-fsort="' + k + '" title="' + esc(on ? T("{spalte}, {richtung}. Tippen kehrt um.", { spalte: T(label), richtung: word }) : T("Nach {spalte} sortieren", { spalte: T(label) })) + '"' + (on ? ' aria-pressed="true"' : "") + ' data-noi18n><span>' + esc(T(label)) + '</span>' + (on ? '<i>' + (sort.d === "asc" ? ICON.up : ICON.down) + '</i>' : "") + '</button>';
    };
    return '<span class="fic"></span>' + b("name", "Name", "fh-name") + b("mtime", "Geändert", "fdate") + b("size", "Größe", "fsize") + '<span class="fmk"></span>';
  }
  const wrapPref = () => { try { const v = localStorage.getItem("herdr-fwrap"); if (v) return v === "1"; } catch (_) {} return coarse(); };

  // Ungespeicherte Fassung im Browser, Schlüssel aus Ordner und Pfad (die Fenster-ID eines Agents wechselt beim Neustart)
  const draftKey = (id, path) => LS + homeOf(agentOf(id)) + "\0" + path;
  function draftGet(id, path) { try { return JSON.parse(localStorage.getItem(draftKey(id, path)) || "null"); } catch (_) { return null; } }
  function draftDrop(id, path) { try { localStorage.removeItem(draftKey(id, path)); } catch (_) {} }
  function draftPut(id, o) {
    clearTimeout(draftT);
    draftT = setTimeout(() => {
      try {
        if (!o.dirty || o.text.length > 400_000) draftDrop(id, o.path);
        else localStorage.setItem(draftKey(id, o.path), JSON.stringify({ base: o.view.hash, text: o.text, at: Date.now() }));
      } catch (_) {}
    }, 600);
  }

  // Git-Markierungen: Pfade aus git status gelten ab der Wurzel des Repositories, die Liste ab dem Agent-Ordner
  function gitMarks(id) {
    const g = U().git(id), a = agentOf(id);
    const out = { files: {}, dirs: {} };
    if (!g || !g.repo || !g.root || !a) return out;
    const h = homeOf(a).replace(/\/+$/, ""), r = g.root.replace(/\/+$/, "");
    const pre = h === r ? "" : h.startsWith(r + "/") ? h.slice(r.length + 1) + "/" : null;
    if (pre === null) return out;
    const L = { neu: "A", unverfolgt: "U", "gelöscht": "D", "geändert": "M", umbenannt: "R", konflikt: "!" };
    for (const f of g.status.files) {
      if (!f.path.startsWith(pre)) continue;
      const p = f.path.slice(pre.length).replace(/\/$/, "");
      out.files[p] = L[f.kind] || "M";
      let d = dirName(p);
      while (d) { out.dirs[d] = true; d = dirName(d); }
      if (f.kind === "unverfolgt" && f.path.endsWith("/")) out.dirs[p] = true;
    }
    return out;
  }
  const MARK_CLS = { A: "add", U: "add", D: "del", "!": "warn", M: "mod", R: "mod" };
  const MARK_TITLE = { A: "neu", U: "unverfolgt", D: "gelöscht", M: "geändert", R: "umbenannt", "!": "Konflikt" };

  // ---------- Laden ----------
  async function loadList(id, dir, quiet) {
    const F = st(id);
    if (!quiet || !F.lists[dir]) { F.lists[dir] = F.lists[dir] && F.lists[dir].entries ? F.lists[dir] : "load"; paintList(id); }
    try { F.lists[dir] = await U().API.get(fsUrl(id, "list", "path=" + enc(dir))); }
    catch (e) { if (!quiet || !F.lists[dir] || !F.lists[dir].entries) F.lists[dir] = { error: e.message || "Ordner ging nicht" }; }
    paintList(id);
  }
  async function runSearch(id) {
    const F = st(id), q = F.q.trim();
    if (!q) { F.hits = null; paintList(id); return; }
    if (!F.hits || F.hits.q !== q) F.hits = { q, load: true, hits: (F.hits && F.hits.hits) || [] };
    paintList(id);
    try { const r = await U().API.get(fsUrl(id, "search", "q=" + enc(q))); if (F.q.trim() === q) F.hits = { q, hits: r.hits, truncated: r.truncated }; }
    catch (e) { if (F.q.trim() === q) F.hits = { q, hits: [], error: e.message }; }
    paintList(id);
  }

  async function openFile(id, path, force) {
    const F = st(id);
    if (!force && F.open && F.open.path === path) { paint(id); return; }
    if (!force && F.open && F.open.dirty) { askLeave(id, () => openFile(id, path, true)); return; }
    F.open = { path, load: true, wrap: wrapPref() };
    paint(id);
    let v;
    try { v = await U().API.get(fsUrl(id, "read", "path=" + enc(path))); }
    catch (e) { if (F.open && F.open.path === path) { F.open = { path, error: e.message || "Datei ging nicht" }; paint(id); } return; }
    if (!F.open || F.open.path !== path) return;
    const orig = v.text != null ? norm(v.text) : "";
    const o = { path, view: v, orig, text: orig, dirty: false, wrap: wrapPref(), sel: [0, 0], scroll: 0, note: null, find: null };
    // Ungespeicherte Fassung von früher
    const d = v.text != null ? draftGet(id, path) : null;
    if (d && typeof d.text === "string" && d.text !== orig) {
      if (d.base === v.hash) { o.text = d.text; o.dirty = true; o.note = { kind: "restored" }; }
      else o.note = { kind: "olddraft", draft: d };
    } else if (d) draftDrop(id, path);
    if (!v.writable && v.text != null) o.note = { kind: "readonly" };
    F.open = o;
    paint(id, true);
  }

  // Datei auf dem Datenträger mit dem Editor vergleichen (der Agent schreibt mit): sauber = übernehmen, sonst Hinweis
  async function checkOpen(id, quietOk) {
    const F = st(id), o = F.open;
    if (!o || !o.view || o.view.text == null) return;
    let v;
    try { v = await U().API.get(fsUrl(id, "read", "path=" + enc(o.path))); }
    catch (e) { if (/gibt es nicht|not exist|404/i.test(String(e.message)) && F.open === o) { o.note = { kind: "gone" }; paintNote(id); paintTool(id); } return; }
    // o.kept: diese fremde Fassung hat der Nutzer schon mit "Behalten" abgelehnt
    if (F.open !== o || v.hash === o.view.hash || v.hash === o.kept) return;
    if (!o.dirty && v.text != null) {
      const ta = editorTa(id), sel = ta ? [ta.selectionStart, ta.selectionEnd] : o.sel, top = ta ? ta.scrollTop : o.scroll;
      o.view = v; o.orig = o.text = norm(v.text);
      if (ta) { ta.value = o.text; try { ta.setSelectionRange(Math.min(sel[0], o.text.length), Math.min(sel[1], o.text.length)); } catch (_) {} ta.scrollTop = top; }
      o.note = quietOk ? null : { kind: "reloaded" };
      paintNote(id); paintGutter(id, true); paintStatus(id);
      if (!quietOk) setTimeout(() => { if (F.open === o && o.note && o.note.kind === "reloaded") { o.note = null; paintNote(id); } }, 4000);
    } else { o.disk = v; o.note = { kind: "changed" }; paintNote(id); }
  }

  async function save(id, force) {
    const F = st(id), o = F.open, ta = editorTa(id);
    if (!o || !o.view || busySave) return;
    if (ta) o.text = ta.value;
    // Datei inzwischen gelöscht: Speichern legt sie neu an, auch ohne eigene Änderung
    if (o.note && o.note.kind === "gone") { busySave = true; paintTool(id); try { await create(id, o.path, o.text, true); } finally { busySave = false; paintTool(id); } return; }
    // Der Editor bleibt beim Speichern bedienbar: als gespeichert gilt nur, was wirklich mitging
    const sent = o.text;
    if (!o.dirty && !force) { U().toast("Keine Änderungen zu speichern"); return; }
    busySave = true; paintTool(id);
    try {
      const r = await U().API.post(fsUrl(id, "save"), { path: o.path, text: sent, base: o.view.hash, eol: o.view.eol, force: !!force });
      o.view = { ...o.view, hash: r.hash, size: r.size, mtime: r.mtime, text: sent };
      o.orig = sent; o.dirty = o.text !== sent; o.disk = null; o.kept = "";
      if (o.note && /changed|restored|olddraft|gone/.test(o.note.kind)) o.note = null;
      if (o.dirty) draftPut(id, o); else draftDrop(id, o.path);
      U().toast("Gespeichert");
      const dl = F.lists[dirName(o.path)];
      if (dl && dl.entries) loadList(id, dirName(o.path), true);
      U().loadGit(id);
    } catch (e) {
      const d = e.data || {};
      if (d.conflict) {
        U().confirm("Datei wurde inzwischen geändert", T("{datei} hat sich seit dem Öffnen geändert, vielleicht durch den Agent. Deine Fassung ersetzt dann die neue.", { datei: o.path }), [
          { l: "Meine Fassung speichern", kind: "danger", act: () => save(id, true) },
          { l: "Neue Fassung laden, meine verwerfen", act: () => { draftDrop(id, o.path); openFile(id, o.path, true); } },
          { l: "Abbrechen" }]);
      } else if (d.gone) {
        U().confirm("Datei gibt es nicht mehr", T("{datei} wurde inzwischen gelöscht oder verschoben.", { datei: o.path }), [
          { l: "Neu anlegen", kind: "primary", act: () => create(id, o.path, o.text, true) },
          { l: "Abbrechen" }]);
      } else U().toast(e.message || "Speichern ging nicht");
    } finally { busySave = false; paintTool(id); paintNote(id); markTab(id); }
  }

  async function create(id, path, text, keep) {
    try {
      await U().API.post(fsUrl(id, "save"), { path, text: text || "", create: true });
      const F = st(id);
      Object.keys(F.lists).forEach(k => { delete F.lists[k]; });
      if (F.open && F.open.path === path && keep) { F.open.dirty = false; draftDrop(id, path); }
      U().toast(keep ? "Gespeichert" : "Datei angelegt");
      F.dir = dirName(path); F.q = ""; F.hits = null;
      loadList(id, F.dir);
      await openFile(id, path, true);
      U().loadGit(id);
    } catch (e) {
      if ((e.data || {}).exists) U().toast("Diese Datei gibt es schon");
      else U().toast(e.message || "Anlegen ging nicht");
    }
  }

  function closeFile(id, force) {
    const F = st(id);
    if (!F.open) return;
    if (!force && F.open.dirty) { askLeave(id, () => closeFile(id, true)); return; }
    if (force && F.open.dirty) draftDrop(id, F.open.path);
    F.open = null; paint(id); markTab(id);
  }
  function askLeave(id, then) {
    const o = st(id).open;
    U().confirm("Ungespeicherte Änderungen", T("{datei} wurde geändert.", { datei: o.path }), [
      { l: "Speichern", kind: "primary", act: async () => { await save(id); if (!st(id).open || !st(id).open.dirty) then(); } },
      { l: "Verwerfen", kind: "danger", act: () => { o.dirty = false; draftDrop(id, o.path); then(); } },
      { l: "Abbrechen" }]);
  }

  // ---------- Zeichnen ----------
  let cur = null;   // { el, id }
  const pane = id => (cur && cur.id === id && cur.el.isConnected ? cur.el : null);
  const editorTa = id => { const p = pane(id); return p ? p.querySelector("textarea.fcode") : null; };

  function mount(el, a) {
    if (!el || !a) return;
    const id = a.id, F = st(id);
    if (el.dataset.mounted === id && cur && cur.el === el) { paintList(id); return; }
    el.dataset.mounted = id; cur = { el, id };
    el.innerHTML = '<div class="fwrap"><div class="fbrowse">' +
        '<div class="fbar"><label class="search fsearch">' + ICON.search + '<input type="search" data-fq placeholder="Datei suchen" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></label>' +
        '<button type="button" class="iconbtn" data-fselmode title="Auswählen" aria-label="Auswählen">' + ICON.pick + '</button>' +
        '<button type="button" class="iconbtn" data-fnew title="Neue Datei" aria-label="Neue Datei">' + ICON.plus + '</button>' +
        '<button type="button" class="iconbtn" data-freload title="Neu laden" aria-label="Neu laden">' + ICON.reload + '</button></div>' +
        '<nav class="fcrumbs" aria-label="Ordner"></nav>' +
        '<div class="fhead" hidden></div>' +
        '<div class="flist" role="list"></div>' +
        '<div class="fselbar" hidden></div>' +
      '</div><div class="fedit"></div></div>';
    el.querySelector("[data-fq]").value = F.q;
    paint(id, true);
    if (!F.lists[F.dir] || F.lists[F.dir].error) loadList(id, F.dir); else loadList(id, F.dir, true);
    if (F.q) runSearch(id);
    U().loadGit(id);
    if (F.open && F.open.view) checkOpen(id, true);
  }

  function paint(id, editorToo) {
    const p = pane(id); if (!p) return;
    const F = st(id);
    p.classList.toggle("open", !!F.open);
    paintList(id);
    const fe = p.querySelector(".fedit");
    const key = F.open ? F.open.path + (F.open.view ? ":" + F.open.view.hash : F.open.error ? ":e" : ":l") : "";
    if (editorToo || fe.dataset.key !== key || !F.open || !F.open.view) { fe.dataset.key = key; paintEditor(id); }
    markTab(id);
  }

  function crumbs(id) {
    const F = st(id), a = agentOf(id);
    const rootName = baseName(homeOf(a).replace(/\/+$/, "")) || "/";
    const parts = F.dir ? F.dir.split("/") : [];
    let h = '<button type="button" class="fcrumb" data-fdir="" data-noi18n' + (parts.length ? "" : ' aria-current="page"') + '>' + esc(rootName) + '</button>';
    parts.forEach((x, i) => {
      const p = parts.slice(0, i + 1).join("/");
      h += '<span class="fsep" aria-hidden="true">/</span><button type="button" class="fcrumb" data-fdir="' + esc(p) + '" data-noi18n' + (i === parts.length - 1 ? ' aria-current="page"' : "") + '>' + esc(x) + '</button>';
    });
    return h;
  }
  function fileIcon(name) { return IMG_EXT.test(name) ? ICON.img : /\.pdf$/i.test(name) ? ICON.pdf : MEDIA_EXT.test(name) ? ICON.media : CODE_EXT.test(name) || /^(Dockerfile|Makefile)$/.test(name) ? ICON.code : ICON.file; }
  function hl(name, q) {
    const i = name.toLowerCase().indexOf(q.toLowerCase().split(/\s+/).filter(Boolean)[0] || "\0");
    if (i < 0 || !q) return esc(name);
    const n = q.trim().split(/\s+/)[0].length;
    return esc(name.slice(0, i)) + "<mark>" + esc(name.slice(i, i + n)) + "</mark>" + esc(name.slice(i + n));
  }

  function paintList(id) {
    const p = pane(id); if (!p) return;
    const F = st(id), list = p.querySelector(".flist"), cr = p.querySelector(".fcrumbs"), hd = p.querySelector(".fhead");
    const marks = gitMarks(id), openPath = F.open && F.open.path;
    cr.hidden = !!F.q.trim();
    if (!cr.hidden) { const h = crumbs(id); if (cr.innerHTML !== h) { cr.innerHTML = h; cr.scrollLeft = cr.scrollWidth; } }
    let h = "";
    if (F.q.trim()) {
      const r = F.hits;
      if (!r || (r.load && !r.hits.length)) h = '<div class="loading">Suche …</div>';
      else if (r.error) h = '<div class="hint fpad" data-noi18n>' + esc(T(r.error)) + '</div>';
      else if (!r.hits.length) h = '<div class="fempty">' + esc(T("Keine Datei passt zu „{q}“", { q: r.q })) + '</div>';
      else h = r.hits.map(f => {
        const m = marks.files[f];
        return pickWrap(F, f, "file", true) + '<button type="button" class="frow" role="listitem" data-fopen="' + esc(f) + '"' + (f === openPath ? ' aria-current="true"' : "") + '><span class="fic">' + fileIcon(baseName(f)) + '</span>' +
          '<span class="fn"><b data-noi18n>' + hl(baseName(f), r.q) + '</b><small data-noi18n>' + esc(dirName(f) || "./") + '</small></span>' +
          (m ? '<span class="fgit ' + MARK_CLS[m] + '" title="' + esc(T(MARK_TITLE[m])) + '">' + m + '</span>' : "") + '</button>' + pickEnd(F);
      }).join("") + (r.truncated ? '<div class="hint fpad">Nur die besten Treffer. Genauer suchen für mehr.</div>' : "");
    } else {
      const l = F.lists[F.dir];
      if (!l || l === "load") h = '<div class="loading">Lade …</div>';
      else if (l.error) h = '<div class="hint fpad" data-noi18n>' + esc(T(l.error)) + '</div>' + (F.dir ? '<div class="btnrow fpad"><button type="button" class="btn" data-fdir="">Zum Projektordner</button></div>' : "");
      else if (!l.entries.length) h = '<div class="fempty">Dieser Ordner ist leer.</div>';
      else {
        const pre = F.dir ? F.dir + "/" : "";
        h = sorted(l.entries).map(e => {
          const p = pre + e.name;
          const dot = e.name.startsWith(".") ? " dim" : "";
          if (e.outside) return pickWrap(F, p, "", false) + '<div class="frow off' + dot + '" role="listitem"><span class="fic">' + ICON.link + '</span><span class="fn"><b data-noi18n>' + esc(e.name) + '</b><small>Link aus dem Projekt hinaus</small></span></div>' + pickEnd(F);
          if (e.type === "dir") return pickWrap(F, p, "dir", true) + '<button type="button" class="frow dir' + dot + '" role="listitem" data-fdir="' + esc(p) + '"><span class="fic">' + ICON.dir + '</span><span class="fn"><b data-noi18n>' + esc(e.name) + '</b>' + (e.link || e.mtime ? '<small class="fmeta" data-noi18n' + (e.mtime ? ' title="' + esc(stamp(e.mtime)) + '"' : "") + '>' + esc([e.link ? T("Link") : "", e.mtime ? when(e.mtime) : ""].filter(Boolean).join(" · ")) + '</small>' : "") + '</span>' +
            cols(e) + '<span class="fmk">' + (marks.dirs[p] ? '<span class="fgit dot" title="' + esc(T("enthält Änderungen")) + '"></span>' : "") + '<span class="fchev">' + ICON.right + '</span></span></button>' + pickEnd(F);
          if (e.type !== "file") return pickWrap(F, p, "", false) + '<div class="frow off' + dot + '" role="listitem"><span class="fic">' + ICON.file + '</span><span class="fn"><b data-noi18n>' + esc(e.name) + '</b><small>Keine normale Datei</small></span></div>' + pickEnd(F);
          const m = marks.files[p];
          return pickWrap(F, p, "file", true) + '<button type="button" class="frow' + dot + '" role="listitem" data-fopen="' + esc(p) + '"' + (p === openPath ? ' aria-current="true"' : "") + '><span class="fic">' + fileIcon(e.name) + '</span>' +
            '<span class="fn"><b data-noi18n>' + esc(e.name) + '</b><small class="fmeta" data-noi18n' + (e.mtime ? ' title="' + esc(stamp(e.mtime)) + '"' : "") + '>' + esc(size(e.size) + (e.mtime ? " · " + when(e.mtime) : "")) + '</small></span>' +
            cols(e) + '<span class="fmk">' + (m ? '<span class="fgit ' + MARK_CLS[m] + '" title="' + esc(T(MARK_TITLE[m])) + '">' + m + '</span>' : "") + '</span></button>' + pickEnd(F);
        }).join("") + (l.truncated ? '<div class="hint fpad">Sehr viele Einträge, nicht alle gezeigt. Über die Suche findest du jede Datei.</div>' : "");
      }
    }
    if (list.innerHTML !== h) { const top = list.scrollTop; list.innerHTML = h; list.scrollTop = top; }
    // Spaltenköpfe zum Sortieren, nur in der Ordneransicht (die Suche ordnet nach Treffergüte)
    const lst = F.lists[F.dir];
    hd.hidden = !!F.q.trim() || !lst || !lst.entries || !lst.entries.length;
    if (!hd.hidden) { const hh = sortHead(); if (hd.innerHTML !== hh) hd.innerHTML = hh; }
    p.classList.toggle("picking", !!F.sel);
    paintSelbar(id);
  }

  // Spalten Geändert und Größe, nur in der breiten Liste sichtbar (sonst steht beides klein unter dem Namen)
  const cols = e => '<span class="fcol fdate" data-noi18n>' + (e.mtime ? esc(stamp(e.mtime)) : "") + '</span><span class="fcol fsize" data-noi18n>' + (e.type === "file" ? esc(size(e.size)) : "") + '</span>';

  // ---------- Auswählen und herunterladen ----------
  // Im Auswählmodus steht vor jeder Zeile ein Häkchen; Tippen auf eine Datei hakt sie an, Ordner öffnen sich weiter
  function pickWrap(F, p, type, ok) {
    if (!F.sel) return "";
    const on = F.sel.has(p);
    return '<div class="fsrow' + (on ? " on" : "") + '">' + (ok ? '<button type="button" class="fchk" role="checkbox" aria-checked="' + on + '" data-fsel="' + esc(p) + '" data-ftype="' + type + '" aria-label="' + esc(T("{datei} auswählen", { datei: baseName(p) })) + '" data-noi18n>' + (on ? ICON.boxOn : ICON.box) + '</button>' : '<span class="fchk"></span>');
  }
  const pickEnd = F => (F.sel ? "</div>" : "");
  // Was gerade in der Liste steht und sich auswählen lässt
  function visible(id) {
    const F = st(id);
    if (F.q.trim()) return F.hits && F.hits.hits ? F.hits.hits.map(f => [f, "file"]) : [];
    const l = F.lists[F.dir], pre = F.dir ? F.dir + "/" : "";
    return l && l.entries ? l.entries.filter(e => !e.outside && (e.type === "dir" || e.type === "file")).map(e => [pre + e.name, e.type]) : [];
  }
  function paintSelbar(id) {
    const p = pane(id); if (!p) return;
    const F = st(id), bar = p.querySelector(".fselbar"); if (!bar) return;
    bar.hidden = !F.sel;
    if (!F.sel) { if (bar.innerHTML) bar.innerHTML = ""; return; }
    const n = F.sel.size, vis = visible(id), all = vis.length && vis.every(([f]) => F.sel.has(f));
    const h = '<span class="fseln" data-noi18n>' + esc(n ? I18N.pl(n, "{n} ausgewählt", "{n} ausgewählt") : T("Nichts ausgewählt")) + '</span>' +
      (vis.length ? '<button type="button" class="btn ghost" data-fselall>' + esc(T(all ? "Keine" : "Alle")) + '</button>' : "") +
      '<button type="button" class="btn primary" data-fseldl' + (n && !busyZip ? "" : " disabled") + '>' + ICON.dl + '<span>' + esc(T(busyZip ? "Packe …" : "Herunterladen")) + '</span></button>' +
      '<button type="button" class="iconbtn" data-fselmode title="' + esc(T("Auswahl beenden")) + '" aria-label="' + esc(T("Auswahl beenden")) + '">' + ICON.close + '</button>';
    if (bar.innerHTML !== h) bar.innerHTML = h;
  }
  function togglePick(id, path, type) {
    const F = st(id); if (!F.sel) return;
    if (F.sel.has(path)) F.sel.delete(path); else F.sel.set(path, type);
    paintList(id);
  }
  function pickAll(id) {
    const F = st(id); if (!F.sel) return;
    const vis = visible(id), all = vis.every(([f]) => F.sel.has(f));
    for (const [f, t] of vis) { if (all) F.sel.delete(f); else F.sel.set(f, t); }
    paintList(id);
  }
  function clickLink(href, name) {
    const a = document.createElement("a");
    a.href = href; if (name) a.download = name; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
  }
  let busyZip = false;
  // Eine einzelne Datei kommt direkt, sonst holt die App einen ZIP-Link (der Server prüft die Auswahl vorher)
  async function downloadPicked(id) {
    const F = st(id); if (!F.sel || !F.sel.size || busyZip) return;
    const list = [...F.sel.entries()];
    if (list.length === 1 && list[0][1] === "file") { clickLink(rawUrl(id, { path: list[0][0] }, true), baseName(list[0][0])); return; }
    busyZip = true; paintSelbar(id);
    try {
      const r = await U().API.post(fsUrl(id, "zip"), { paths: list.map(x => x[0]) });
      clickLink(r.url);
      U().toast(T("ZIP mit {n} wird geladen", { n: I18N.pl(r.files, "einer Datei", "{n} Dateien") }));
    } catch (e) { U().toast(e.message || "ZIP ging nicht"); }
    finally { busyZip = false; paintSelbar(id); }
  }
  function setPicking(id, on) {
    const F = st(id);
    F.sel = on ? new Map() : null;
    paintList(id);
  }

  function noteHTML(o) {
    const n = o && o.note; if (!n) return "";
    const m = {
      restored: ['Ungespeicherte Änderungen von vorhin wiederhergestellt.', '<button type="button" class="btn ghost" data-fnote="discard">Verwerfen</button>'],
      olddraft: ['Es gibt eine ungespeicherte Fassung von früher, die Datei hat sich seitdem geändert.', '<button type="button" class="btn" data-fnote="loaddraft">Laden</button><button type="button" class="btn ghost" data-fnote="dropdraft">Verwerfen</button>'],
      changed: ['Die Datei wurde gerade außerhalb geändert, vielleicht vom Agent.', '<button type="button" class="btn" data-fnote="reload">Neue Fassung laden</button><button type="button" class="btn ghost" data-fnote="hide">Behalten</button>'],
      reloaded: ['Neu geladen: Die Datei wurde außerhalb geändert.', ""],
      readonly: ['Nur lesen: Für diese Datei fehlt das Schreibrecht.', ""],
      gone: ['Die Datei gibt es nicht mehr. Speichern legt sie neu an.', ""],
    }[n.kind];
    if (!m) return "";
    return '<div class="fnote ' + esc(n.kind) + '" role="status"><span>' + esc(T(m[0])) + '</span>' + (m[1] ? '<span class="fnb">' + m[1] + '</span>' : "") + '</div>';
  }
  function paintNote(id) { const p = pane(id); if (!p) return; const n = p.querySelector(".fnotes"); if (n) { const h = noteHTML(st(id).open); if (n.innerHTML !== h) n.innerHTML = h; } }
  function paintTool(id) {
    const p = pane(id); if (!p) return;
    const o = st(id).open, b = p.querySelector("[data-fsave]"), dt = p.querySelector(".fdirty");
    if (b) { b.disabled = busySave || !o || !(o.dirty || (o.note && o.note.kind === "gone")) || !o.view.writable; b.textContent = T(busySave ? "Speichere …" : "Speichern"); }
    if (dt) dt.hidden = !(o && o.dirty);
  }

  function paintEditor(id) {
    const p = pane(id); if (!p) return;
    const F = st(id), o = F.open, fe = p.querySelector(".fedit");
    if (!o) {
      fe.innerHTML = '<div class="fplace">' + ICON.file + '<b>Keine Datei offen</b><span>Wähle links eine Datei oder suche nach ihrem Namen.</span></div>';
      return;
    }
    const name = baseName(o.path), dir = dirName(o.path);
    const head = '<div class="ftool">' +
      '<button type="button" class="iconbtn" data-fclose title="Schließen" aria-label="Schließen"><span class="fx-back">' + ICON.back + '</span><span class="fx-close">' + ICON.close + '</span></button>' +
      '<div class="ft"><b data-noi18n><span>' + esc(name) + '</span><i class="fdirty" title="' + esc(T("Ungespeichert")) + '" hidden></i></b><small data-noi18n>' + esc(dir ? dir + "/" : "./") + '</small></div>';
    if (o.load || o.error) {
      fe.innerHTML = head + '<span class="fgrow"></span></div>' + (o.error ? '<div class="hint fpad" data-noi18n>' + esc(T(o.error)) + '</div>' : '<div class="loading">Lade …</div>');
      return;
    }
    const v = o.view, text = v.text != null, kind = v.kind || (v.image ? "image" : "");
    const src = esc(rawUrl(id, o)), dl = esc(rawUrl(id, o, true));
    // Öffnen im eigenen Tab (dort zeigt auch ein Handy ohne eingebettete PDF-Anzeige die Datei) und Herunterladen
    const acts = (open) => '<div class="facts">' + (open ? '<a class="btn" href="' + src + '" target="_blank" rel="noopener">' + ICON.ext + '<span>' + esc(T("Im neuen Tab öffnen")) + '</span></a>' : "") +
      '<a class="btn" href="' + dl + '" download="' + esc(name) + '">' + ICON.dl + '<span>' + esc(T("Herunterladen")) + '</span></a><small data-noi18n>' + esc(size(v.size)) + '</small></div>';
    let body;
    if (kind === "image") body = '<div class="fimg"><img alt="' + esc(name) + '" src="' + src + '"><small data-noi18n>' + esc(size(v.size)) + '</small></div>';
    else if (kind === "pdf") body = '<div class="fview fpdf"><iframe src="' + src + '" title="' + esc(name) + '" data-noi18n></iframe></div>' + acts(true);
    else if (kind === "video") body = '<div class="fview fmedia"><video src="' + src + '" controls playsinline preload="metadata"></video></div>' + acts(false);
    else if (kind === "audio") body = '<div class="fview fmedia"><audio src="' + src + '" controls preload="metadata"></audio></div>' + acts(false);
    else if (v.tooLarge) body = '<div class="fplace">' + ICON.file + '<b>Zu groß zum Bearbeiten</b><span>' + esc(T("{größe}, bearbeiten geht bis 2 MB.", { "größe": size(v.size) })) + '</span></div>' + acts(false);
    else if (!text) body = '<div class="fplace">' + ICON.file + '<b>Binärdatei</b><span>' + esc(T("{größe}, kein Text in UTF-8. Bearbeiten geht hier nicht.", { "größe": size(v.size) })) + '</span></div>' + acts(false);
    else body = '<div class="fbody' + (o.wrap ? " wrap" : "") + '"><pre class="fgutter" aria-hidden="true"></pre>' +
        '<textarea class="fcode" data-fcode spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="' + (o.wrap ? "soft" : "off") + '"' + (v.writable ? "" : " readonly") + ' aria-label="' + esc(T("Inhalt von {datei}", { datei: name })) + '"></textarea></div>';
    fe.innerHTML = head +
        (text ? '<button type="button" class="iconbtn" data-ffind title="Im Text suchen" aria-label="Im Text suchen">' + ICON.search + '</button>' : "") +
        '<button type="button" class="iconbtn" data-fmore title="Mehr" aria-label="Mehr">' + ICON.more + '</button>' +
        (text ? '<button type="button" class="btn primary fsave" data-fsave>Speichern</button>' : "") + '</div>' +
      (text ? '<div class="ffind" hidden><input type="search" data-ffq placeholder="Im Text suchen" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"><span class="fcount" data-noi18n></span>' +
        '<button type="button" class="iconbtn" data-ffprev title="Vorheriger Treffer" aria-label="Vorheriger Treffer">' + ICON.up + '</button><button type="button" class="iconbtn" data-ffnext title="Nächster Treffer" aria-label="Nächster Treffer">' + ICON.down + '</button>' +
        '<button type="button" class="iconbtn" data-ffclose title="Suche schließen" aria-label="Suche schließen">' + ICON.close + '</button></div>' : "") +
      '<div class="fnotes">' + noteHTML(o) + '</div>' + body +
      (text && v.writable ? '<div class="fkeys" role="toolbar" aria-label="Bearbeiten">' +
        '<button type="button" data-fkey="indent">⇥ Tab</button><button type="button" data-fkey="outdent">⇤</button>' +
        '<button type="button" data-fkey="undo" title="Rückgängig" aria-label="Rückgängig">↶</button><button type="button" data-fkey="redo" title="Wiederholen" aria-label="Wiederholen">↷</button>' +
        ['{', '}', '(', ')', '[', ']', '<', '>', '"', "'", '`', '=', ';', ':', '/', '\\', '|', '#', '$', '-', '_'].map(c => '<button type="button" data-fins="' + esc(c) + '" data-noi18n>' + esc(c) + '</button>').join("") + '</div>' : "") +
      (text ? '<div class="fstat"><span data-fpos data-noi18n></span><span data-fmeta data-noi18n></span></div>' : "");
    const ta = fe.querySelector("textarea.fcode");
    if (ta) {
      ta.value = o.text;
      try { ta.setSelectionRange(o.sel[0], o.sel[1]); } catch (_) {}
      requestAnimationFrame(() => { if (ta.isConnected) { ta.scrollTop = o.scroll; syncGutter(ta); } });
      paintGutter(id, true);
    }
    if (o.find) { const fb = fe.querySelector(".ffind"); if (fb) { fb.hidden = false; fb.querySelector("[data-ffq]").value = o.find.q; countFind(id); } }
    paintTool(id); paintStatus(id);
  }

  // Zeilennummern nur ohne Umbruch (mit Umbruch passen sie nicht zu den Zeilen)
  function paintGutter(id, force) {
    const p = pane(id); if (!p) return;
    const o = st(id).open, g = p.querySelector(".fgutter"), ta = p.querySelector("textarea.fcode");
    if (!g || !ta || !o) return;
    if (o.wrap) { g.hidden = true; return; }
    g.hidden = false;
    const n = (ta.value.match(/\n/g) || []).length + 1;
    if (!force && Number(g.dataset.n) === n) return;
    g.dataset.n = n;
    let s = ""; for (let i = 1; i <= n; i++) s += i + "\n";
    g.textContent = s;
    g.style.width = (String(n).length + 2) + "ch";
    syncGutter(ta);
  }
  function syncGutter(ta) { const g = ta.parentElement && ta.parentElement.querySelector(".fgutter"); if (g && !g.hidden) g.scrollTop = ta.scrollTop; }
  function paintStatus(id) {
    const p = pane(id); if (!p) return;
    const o = st(id).open, ta = p.querySelector("textarea.fcode"), pos = p.querySelector("[data-fpos]"), meta = p.querySelector("[data-fmeta]");
    if (!o || !ta || !pos) return;
    const before = ta.value.slice(0, ta.selectionStart), line = (before.match(/\n/g) || []).length + 1, col = before.length - before.lastIndexOf("\n");
    const sel = Math.abs(ta.selectionEnd - ta.selectionStart);
    pos.textContent = T("Zeile {z}, Spalte {s}", { z: line, s: col }) + (sel ? " · " + T("{n} markiert", { n: sel }) : "");
    const lines = (ta.value.match(/\n/g) || []).length + 1;
    meta.textContent = PLn(lines) + " · " + (o.view.eol === "crlf" ? "CRLF" : "LF") + " · UTF-8";
  }
  const PLn = n => I18N.pl(n, "{n} Zeile", "{n} Zeilen");


  // Tab im Agent-Kopf: Punkt bei ungespeicherten Änderungen
  function markTab(id) {
    const b = document.querySelector('#p-main [data-view="files"]');
    if (b) b.classList.toggle("dirty", !!(S[id] && S[id].open && S[id].open.dirty));
  }

  // ---------- Bearbeiten ----------
  function indentUnit(text) {
    if (/^\t/m.test(text)) return "\t";
    if (/^ {2}(?! )\S/m.test(text)) return "  ";
    if (/^ {4}\S/m.test(text)) return "    ";
    return "  ";
  }
  function insert(ta, text) {
    ta.focus();
    let ok = false;
    try { ok = document.execCommand("insertText", false, text); } catch (_) {}
    if (!ok) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input", { bubbles: true })); }
  }
  // Ein- und Ausrücken: ohne Markierung über mehrere Zeilen fügt Tab an der Schreibmarke ein
  function indent(ta, out) {
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, unit = indentUnit(v);
    const multi = v.slice(s, e).includes("\n");
    if (!out && !multi) { insert(ta, unit); return; }
    const ls = v.lastIndexOf("\n", s - 1) + 1, le = e > s && v[e - 1] === "\n" ? e - 1 : (v.indexOf("\n", e) < 0 ? v.length : v.indexOf("\n", e));
    const lines = v.slice(ls, le).split("\n");
    let first = 0, total = 0;
    const done = lines.map((l, i) => {
      if (!out) { if (i === 0) first = unit.length; total += unit.length; return unit + l; }
      const m = l.match(unit === "\t" ? /^\t/ : new RegExp("^ {1," + unit.length + "}"));
      const n = m ? m[0].length : 0; if (i === 0) first = -n; total -= n; return l.slice(n);
    });
    ta.setSelectionRange(ls, le);
    insert(ta, done.join("\n"));
    const ns = Math.max(ls, s + first), ne = Math.max(ns, e + total);
    try { ta.setSelectionRange(multi || out ? ns : ns, multi ? ne : ns); } catch (_) {}
  }
  function onInput(id, ta) {
    const o = st(id).open; if (!o) return;
    o.text = ta.value;
    const was = o.dirty;
    o.dirty = o.text !== o.orig;
    if (was !== o.dirty) { paintTool(id); markTab(id); }
    if (o.note && o.note.kind === "reloaded") { o.note = null; paintNote(id); }
    draftPut(id, o);
    paintGutter(id);
    queuePos(id);
    if (o.find) countFind(id);
  }
  function queuePos(id) { cancelAnimationFrame(posRaf); posRaf = requestAnimationFrame(() => paintStatus(id)); }

  // ---------- Suche im Text ----------
  function matches(text, q) {
    const out = []; if (!q) return out;
    const t = text.toLowerCase(), n = q.toLowerCase();
    for (let i = t.indexOf(n); i >= 0 && out.length < 10000; i = t.indexOf(n, i + Math.max(1, n.length))) out.push(i);
    return out;
  }
  function countFind(id) {
    const p = pane(id), o = st(id).open; if (!p || !o || !o.find) return;
    const c = p.querySelector(".fcount"), ta = p.querySelector("textarea.fcode");
    const list = matches(ta ? ta.value : o.text, o.find.q);
    o.find.list = list;
    const at = o.find.i != null && o.find.i < list.length ? o.find.i + 1 : 0;
    if (c) c.textContent = o.find.q ? (!list.length ? T("keine Treffer") : at ? at + "/" + list.length : I18N.pl(list.length, "Ein Treffer", "{n} Treffer")) : "";
  }
  function findStep(id, dir) {
    const p = pane(id), o = st(id).open; if (!p || !o || !o.find || !o.find.q) return;
    const ta = p.querySelector("textarea.fcode"); if (!ta) return;
    countFind(id);
    const list = o.find.list; if (!list.length) return;
    let i;
    if (o.find.i == null) { const from = ta.selectionEnd; i = list.findIndex(x => x >= from); if (i < 0) i = 0; if (dir < 0) i = (i - 1 + list.length) % list.length; }
    else i = (o.find.i + dir + list.length) % list.length;
    o.find.i = i;
    const s = list[i], e = s + o.find.q.length;
    ta.focus({ preventScroll: true });
    try { ta.setSelectionRange(s, e); } catch (_) {}
    scrollToPos(ta, s);
    countFind(id); paintStatus(id);
  }
  // Schreibmarke sichtbar machen: Höhe über eine unsichtbare Kopie des Textfelds messen (stimmt auch mit Umbruch)
  function scrollToPos(ta, pos) {
    const cs = getComputedStyle(ta), m = document.createElement("div");
    ["fontFamily", "fontSize", "lineHeight", "letterSpacing", "tabSize", "paddingTop", "paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth", "boxSizing", "whiteSpace", "wordBreak", "overflowWrap"].forEach(k => { m.style[k] = cs[k]; });
    m.style.cssText += ";position:absolute;visibility:hidden;left:-9999px;top:0;height:auto;";
    m.style.width = ta.clientWidth + "px";
    if (ta.getAttribute("wrap") === "off") m.style.whiteSpace = "pre"; else { m.style.whiteSpace = "pre-wrap"; m.style.overflowWrap = "anywhere"; }
    m.textContent = ta.value.slice(0, pos);
    const mk = document.createElement("span"); mk.textContent = "​"; m.appendChild(mk);
    document.body.appendChild(m);
    const top = mk.offsetTop, left = mk.offsetLeft;
    m.remove();
    ta.scrollTop = Math.max(0, top - ta.clientHeight / 3);
    if (ta.getAttribute("wrap") === "off" && (left < ta.scrollLeft + 20 || left > ta.scrollLeft + ta.clientWidth - 60)) ta.scrollLeft = Math.max(0, left - ta.clientWidth / 2);
    syncGutter(ta);
  }
  function openFind(id) {
    const p = pane(id), o = st(id).open; if (!p || !o) return;
    const fb = p.querySelector(".ffind"); if (!fb) return;
    const ta = p.querySelector("textarea.fcode");
    const picked = ta && ta.selectionEnd > ta.selectionStart && ta.selectionEnd - ta.selectionStart < 200 ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : "";
    o.find = { q: picked && !picked.includes("\n") ? picked : (o.find ? o.find.q : ""), i: null };
    fb.hidden = false;
    const inp = fb.querySelector("[data-ffq]"); inp.value = o.find.q; inp.focus(); inp.select();
    countFind(id);
  }
  function closeFind(id) {
    const p = pane(id), o = st(id).open; if (!p || !o) return;
    o.find = null; const fb = p.querySelector(".ffind"); if (fb) fb.hidden = true;
    const ta = p.querySelector("textarea.fcode"); if (ta && !coarse()) ta.focus({ preventScroll: true });
  }

  function setWrap(id, on) {
    const p = pane(id), o = st(id).open; if (!o) return;
    try { localStorage.setItem("herdr-fwrap", on ? "1" : "0"); } catch (_) {}
    const ta = p && p.querySelector("textarea.fcode");
    if (ta) { o.text = ta.value; o.sel = [ta.selectionStart, ta.selectionEnd]; }
    o.wrap = on;
    if (ta) { ta.setAttribute("wrap", on ? "soft" : "off"); ta.parentElement.classList.toggle("wrap", on); paintGutter(id, true); }
  }

  function moreMenu(id) {
    const o = st(id).open; if (!o) return;
    const text = o.view && o.view.text != null;
    U().confirm(baseName(o.path), o.path, [
      ...(text ? [{ l: o.wrap ? "Zeilen nicht umbrechen" : "Lange Zeilen umbrechen", act: () => setWrap(id, !o.wrap) }] : []),
      { l: "Im Chat ansprechen", act: () => U().comment(o.path) },
      { l: "Pfad kopieren", act: () => U().copy(o.path, "Pfad kopiert") },
      ...(o.view ? [{ l: "Herunterladen", act: () => download(id, o) }] : []),
      ...(text ? [{ l: o.dirty ? "Neu laden, Änderungen verwerfen" : "Neu laden", kind: o.dirty ? "danger" : undefined, act: () => { draftDrop(id, o.path); openFile(id, o.path, true); } }] : []),
      { l: "Schließen", act: () => closeFile(id) },
      { l: "Abbrechen" }], { raw: true });
  }

  const download = (id, o) => clickLink(rawUrl(id, o, true), baseName(o.path));

  function newFileSheet(id) {
    const F = st(id), pre = F.dir ? F.dir + "/" : "";
    $sheet('<div class="sheet-wrap" data-close><div class="sheet gutter fnsheet" role="dialog" aria-label="Neue Datei"><div class="grab"></div><h2>Neue Datei</h2>' +
      '<div class="field"><label for="fnName">Pfad im Projekt</label><input id="fnName" data-fnname autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="z. B. docs/notizen.md" value="' + esc(pre) + '"></div>' +
      '<div class="hint">Fehlende Ordner werden mit angelegt.</div>' +
      '<div class="btnrow"><button type="button" class="btn primary" data-fnew-ok style="flex:1">Anlegen</button><button type="button" class="btn" data-close-btn>Abbrechen</button></div></div></div>');
    const i = document.getElementById("fnName"); if (i) { i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (_) {} }
  }
  function $sheet(h) { document.getElementById("sheetHost").innerHTML = h; }
  function newFileOk(id) {
    const i = document.getElementById("fnName"); if (!i) return;
    const p = i.value.trim().replace(/^\.?\/+/, "");
    if (!p || p.endsWith("/")) { U().toast("Bitte einen Dateinamen angeben"); return; }
    if (p.split("/").some(x => x === ".." || x === "." || !x)) { U().toast("Pfad ungültig"); return; }
    U().closeSheet();
    create(id, p, "");
  }

  // ---------- Ereignisse ----------
  function click(t) {
    if (!cur || !t.closest) return false;
    const id = cur.id;
    if (t.hasAttribute("data-fnew-ok")) { newFileOk(id); return true; }
    if (!cur.el.contains(t)) return false;
    const F = st(id);
    if (t.dataset.fsort) { setSort(id, t.dataset.fsort); return true; }
    if (t.hasAttribute("data-fselmode")) { setPicking(id, !F.sel); return true; }
    if (t.dataset.fsel != null) { togglePick(id, t.dataset.fsel, t.dataset.ftype); return true; }
    if (t.hasAttribute("data-fselall")) { pickAll(id); return true; }
    if (t.hasAttribute("data-fseldl")) { downloadPicked(id); return true; }
    if (F.sel && t.dataset.fopen != null && t.closest(".flist")) { togglePick(id, t.dataset.fopen, "file"); return true; }
    if (t.dataset.fdir != null && t.closest(".fpane")) { F.dir = t.dataset.fdir; F.q = ""; F.hits = null; const q = cur.el.querySelector("[data-fq]"); if (q) q.value = ""; cur.el.querySelector(".flist").scrollTop = 0; loadList(id, F.dir, !!F.lists[F.dir]); paintList(id); return true; }
    if (t.dataset.fopen != null) { openFile(id, t.dataset.fopen); return true; }
    if (t.hasAttribute("data-fnew")) { newFileSheet(id); return true; }
    if (t.hasAttribute("data-freload")) { if (F.q.trim()) runSearch(id); else loadList(id, F.dir); U().loadGit(id, true); return true; }
    if (t.hasAttribute("data-fclose")) { closeFile(id); return true; }
    if (t.hasAttribute("data-fsave")) { save(id); return true; }
    if (t.hasAttribute("data-fmore")) { moreMenu(id); return true; }
    if (t.hasAttribute("data-ffind")) { const o = F.open; if (o && o.find) closeFind(id); else openFind(id); return true; }
    if (t.hasAttribute("data-ffnext")) { findStep(id, 1); return true; }
    if (t.hasAttribute("data-ffprev")) { findStep(id, -1); return true; }
    if (t.hasAttribute("data-ffclose")) { closeFind(id); return true; }
    if (t.dataset.fkey || t.dataset.fins) {
      const ta = editorTa(id); if (!ta) return true;
      const k = t.dataset.fkey;
      if (t.dataset.fins) insert(ta, t.dataset.fins);
      else if (k === "indent" || k === "outdent") indent(ta, k === "outdent");
      else { ta.focus(); try { document.execCommand(k); } catch (_) {} }
      return true;
    }
    if (t.dataset.fnote) {
      const o = F.open; if (!o) return true;
      const k = t.dataset.fnote;
      if (k === "discard") { draftDrop(id, o.path); openFile(id, o.path, true); }
      else if (k === "loaddraft") { const ta = editorTa(id); o.text = o.note.draft.text; o.dirty = true; o.note = null; if (ta) ta.value = o.text; paintNote(id); paintTool(id); paintGutter(id, true); paintStatus(id); markTab(id); }
      else if (k === "dropdraft") { draftDrop(id, o.path); o.note = null; paintNote(id); }
      else if (k === "reload") { draftDrop(id, o.path); openFile(id, o.path, true); }
      else if (k === "hide") { o.kept = o.disk ? o.disk.hash : ""; o.note = null; paintNote(id); }
      return true;
    }
    return false;
  }

  document.addEventListener("input", e => {
    if (!cur || !cur.el.contains(e.target)) return;
    const id = cur.id, F = st(id);
    if (e.target.matches("[data-fq]")) {
      F.q = e.target.value;
      clearTimeout(searchT);
      if (!F.q.trim()) { F.hits = null; paintList(id); return; }
      searchT = setTimeout(() => runSearch(id), 160);
    } else if (e.target.matches("textarea.fcode")) onInput(id, e.target);
    else if (e.target.matches("[data-ffq]") && F.open) { F.open.find = { q: e.target.value, i: null }; countFind(id); }
  });
  document.addEventListener("keydown", e => {
    if (!cur || !cur.el.isConnected || e.isComposing) return;
    const id = cur.id, F = st(id), tg = e.target, mod = e.ctrlKey || e.metaKey;
    const inPane = cur.el.contains(tg) || (tg === document.body && document.querySelector("#p-main .fpane") === cur.el);
    if (!inPane) return;
    if (mod && !e.altKey && (e.key === "s" || e.key === "S")) { e.preventDefault(); if (F.open && F.open.view) save(id); return; }
    if (mod && !e.altKey && (e.key === "f" || e.key === "F") && F.open && F.open.view && F.open.view.text != null) { e.preventDefault(); openFind(id); return; }
    if (tg.matches && tg.matches("[data-fq]")) {
      if (e.key === "Enter") { e.preventDefault(); const first = cur.el.querySelector(".flist [data-fopen]"); if (first) first.click(); }
      else if (e.key === "Escape" && F.q) { e.preventDefault(); tg.value = ""; F.q = ""; F.hits = null; paintList(id); }
      return;
    }
    if (tg.matches && tg.matches("[data-ffq]")) {
      if (e.key === "Enter") { e.preventDefault(); findStep(id, e.shiftKey ? -1 : 1); }
      else if (e.key === "Escape") { e.preventDefault(); closeFind(id); }
      return;
    }
    if (tg.matches && tg.matches("textarea.fcode") && !tg.readOnly) {
      if (e.key === "Tab" && !mod && !e.altKey) { e.preventDefault(); indent(tg, e.shiftKey); return; }
      if (e.key === "Escape" && F.open && F.open.find) { e.preventDefault(); closeFind(id); return; }
      // Neue Zeile übernimmt die Einrückung der aktuellen
      if (e.key === "Enter" && !mod && !e.altKey && !e.shiftKey && tg.selectionStart === tg.selectionEnd) {
        const v = tg.value, ls = v.lastIndexOf("\n", tg.selectionStart - 1) + 1, ind = (v.slice(ls, tg.selectionStart).match(/^[ \t]*/) || [""])[0];
        if (ind) { e.preventDefault(); insert(tg, "\n" + ind); }
      }
    }
  });
  // Name der neuen Datei: das Feld liegt im Sheet, außerhalb des Bereichs
  document.addEventListener("keydown", e => { if (cur && e.target.id === "fnName" && e.key === "Enter" && !e.isComposing) { e.preventDefault(); newFileOk(cur.id); } });
  document.addEventListener("selectionchange", () => { const a = document.activeElement; if (cur && a && a.matches && a.matches("textarea.fcode") && cur.el.contains(a)) queuePos(cur.id); });
  document.addEventListener("scroll", e => { if (e.target && e.target.matches && e.target.matches("textarea.fcode")) syncGutter(e.target); }, true);
  // Auswahl und Scrollstand merken, damit ein späteres Neuzeichnen (anderer Tab, anderer Agent) sie wiederherstellt
  document.addEventListener("focusout", e => {
    if (!cur || !e.target.matches || !e.target.matches("textarea.fcode")) return;
    const o = st(cur.id).open; if (o) { o.sel = [e.target.selectionStart, e.target.selectionEnd]; o.scroll = e.target.scrollTop; }
  });
  // Tasten der Leiste unter dem Editor nehmen dem Textfeld den Fokus nicht (Tastatur bleibt offen)
  document.addEventListener("pointerdown", e => { const b = e.target.closest && e.target.closest(".fkeys button, .ffind [data-ffnext], .ffind [data-ffprev]"); if (b) e.preventDefault(); });

  // Bildschirmtastatur am Handy: Editor auf die sichtbare Höhe begrenzen, die Leiste sitzt über der Tastatur
  if (window.visualViewport) {
    const fit = () => {
      if (!cur || !cur.el.isConnected) return;
      const a = document.activeElement, typing = a && cur.el.contains(a) && /^(TEXTAREA|INPUT)$/.test(a.tagName);
      const kb = typing ? Math.max(0, window.innerHeight - visualViewport.height) : 0;
      cur.el.style.setProperty("--kb", kb > 80 ? kb + "px" : "0px"); cur.el.classList.toggle("kbd", kb > 80);
      if (kb > 80 && (window.scrollY || document.documentElement.scrollTop)) window.scrollTo(0, 0);
    };
    visualViewport.addEventListener("resize", fit);
    visualViewport.addEventListener("scroll", fit);
    document.addEventListener("focusin", () => setTimeout(fit, 50));
    document.addEventListener("focusout", () => setTimeout(fit, 50));
  }

  // Der Agent hat etwas getan (neuer Verlauf): Liste und offene Datei nachsehen, höchstens alle zwei Sekunden
  function onFeed(id) {
    const F = S[id]; if (!F || !pane(id)) return;
    if (Date.now() - F.checkAt < 2000) return;
    F.checkAt = Date.now();
    if (F.lists[F.dir] && F.lists[F.dir].entries) loadList(id, F.dir, true);
    if (F.q.trim()) runSearch(id);
    checkOpen(id);
  }

  window.HerdrFiles = {
    mount, click, onFeed,
    dirty: id => !!(S[id] && S[id].open && S[id].open.dirty),
    repaintMarks: id => { if (pane(id)) paintList(id); },
  };
})();
