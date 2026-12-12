// herdr App, Teil rewind.js. "Ab hier neu": langer Druck (oder Rechtsklick) auf eine eigene Nachricht im Chat springt
// zurück bis vor diese Nachricht, auf Wunsch samt Code. Vorher eine Bestätigung, die klar sagt, was zurückgesetzt wird.
// Danach steht die Nachricht im Eingabefeld zum Bearbeiten. Der Server bedient dafür das Menü /rewind und prüft jeden
// Schritt (server/rewind.ts); geht etwas nicht eindeutig, bleibt das Menü offen und erscheint als Menü-Karte.
// Nur bei Agents, die es können (bisher Claude Code); sonst gibt es den Eintrag nicht.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
(function () {
  const H = window.HerdrApp;
  const { $, API, byId, feeds, state, store, T } = H;
  // Aus späteren Teilen, aufgelöst erst beim Aufruf
  const confirmSheet = (...a) => H.confirmSheet(...a);
  const loadFeed = (...a) => H.loadFeed(...a);
  const toast = (...a) => H.toast(...a);
  const enc = encodeURIComponent;
  const KINDS = ["claude"];
  const canRewind = a => !!a && KINDS.includes(a.kind || "claude");
  H.share({ canRewind, rewindTarget });

  // Welche Nachricht: von hinten gezählt (1 = letzte eigene), dazu ihr Text. Nachrichten vor der letzten Kompaktierung
  // kennt Claude im Menü nicht mehr, dort gibt es den Eintrag nicht.
  function rewindTarget(el, feed) {
    const box = el && el.closest && el.closest("#feedScroll");
    if (!box || !el.classList.contains("msg-user") || el.classList.contains("pending")) return null;
    const els = [...box.querySelectorAll(".msg-user:not(.pending)")];
    const users = [];
    let afterCompact = 0;
    (feed || []).forEach(x => { if (x.t === "user") { users.push(x); afterCompact++; } else if (x.t === "compact") afterCompact = 0; });
    const back = els.length - els.indexOf(el);
    if (els.length !== users.length || back < 1 || back > afterCompact) return null;
    return { back, text: String(users[users.length - back].v || "") };
  }

  function ask(a, tg) {
    if (a.status === "working" || a.status === "blocked") { toast("Der Agent ist gerade beschäftigt. Erst warten, dann zurückspulen."); return; }
    confirmSheet(T("Ab hier neu"), T("Claude springt zurück bis vor diese Nachricht. Sie und alles danach verschwinden aus dem Gespräch. Die Nachricht kommt ins Eingabefeld, dort kannst du sie ändern und neu senden."), [
      { l: "Nur das Gespräch zurücksetzen", kind: "primary", act: () => run(a, tg, false) },
      { l: "Gespräch und Code zurücksetzen", act: () => run(a, tg, true) },
      { l: "Abbrechen" },
    ]);
    // Klar sagen, was mit den Dateien passiert
    const hint = document.querySelector("#sheetHost .sheet .hint");
    if (hint) hint.insertAdjacentHTML("afterend", '<div class="hint">' + H.esc(T("Nur das Gespräch: Dateien bleiben, wie sie jetzt sind. Mit Code: Dateien, die Claude seitdem geändert hat, gehen auf den Stand vor dieser Nachricht zurück (nur Änderungen durch Claude, keine Befehle im Terminal).")) + '</div>');
  }

  let busy = false;
  async function run(a, tg, code) {
    if (busy) return;
    busy = true;
    toast("Springe zurück …");
    try {
      const r = await API.post("/api/agents/" + enc(a.id) + "/rewind", { text: tg.text, back: tg.back, code });
      if (r && r.text) {
        const ta = $("#msg");
        if (ta && state.agent === a.id) {
          ta.value = ta.value.trim() ? r.text + "\n\n" + ta.value : r.text;
          H.drafts[a.id] = ta.value; store.set("drafts", H.drafts); H.autoGrow(ta); H.syncClear();
          ta.focus();
        } else { H.drafts[a.id] = H.drafts[a.id] ? r.text + "\n\n" + H.drafts[a.id] : r.text; store.set("drafts", H.drafts); }
        toast(code ? "Gespräch und Code zurückgesetzt. Die Nachricht steht im Eingabefeld." : "Gespräch zurückgesetzt. Die Nachricht steht im Eingabefeld.");
      } else toast("Zurückgesetzt. Die Nachricht steht im Eingabefeld des Terminals.");
    } catch (e) { toast(e.message || "Fehler"); }
    finally { busy = false; if (feeds[a.id]) feeds[a.id].sig = null; loadFeed(a.id); }
  }

  function open(el) {
    const a = byId(state.agent);
    if (!canRewind(a) || state.shell || state.view !== "chat") return false;
    const tg = rewindTarget(el, (feeds[a.id] || {}).feed);
    if (!tg) return false;
    ask(a, tg);
    return true;
  }

  // Langer Druck auf eine eigene Nachricht (nicht beim Wischen oder Markieren); am Rechner Rechtsklick
  let timer = null, sx = 0, sy = 0, fired = false;
  document.addEventListener("pointerdown", e => {
    const el = e.target.closest && e.target.closest("#feedScroll .msg-user:not(.pending)");
    clearTimeout(timer); fired = false;
    if (!el || e.button > 0 || !canRewind(byId(state.agent))) return;
    sx = e.clientX; sy = e.clientY;
    timer = setTimeout(() => { timer = null; const s = window.getSelection && String(window.getSelection() || ""); if (!s && open(el)) fired = true; }, 600);
  });
  document.addEventListener("pointermove", e => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) { clearTimeout(timer); timer = null; } }, true);
  ["pointerup", "pointercancel"].forEach(t => document.addEventListener(t, () => { clearTimeout(timer); timer = null; if (fired) setTimeout(() => { fired = false; }, 400); }, true));
  // Nach dem langen Druck keinen Klick auf die Nachricht (Bild, Datei) auslösen
  document.addEventListener("click", e => {
    if (!fired || !(e.target.closest && e.target.closest("#feedScroll"))) return;
    fired = false; e.preventDefault(); e.stopPropagation();
  }, true);
  document.addEventListener("contextmenu", e => {
    const el = e.target.closest && e.target.closest("#feedScroll .msg-user:not(.pending)");
    if (!el) return;
    if (fired) { e.preventDefault(); return; }
    if (open(el)) e.preventDefault();
  });
})();
