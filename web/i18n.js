// Sprache der Oberfläche: Englisch als Standard, Deutsch umschaltbar (Einstellungen, auf jedem Gerät gemerkt).
// Die Texte stehen im Code auf Deutsch. lang-en.js ordnet ihnen die englische Fassung zu, und ein Beobachter tauscht
// sichtbare Texte und die Attribute title, placeholder und aria-label aus, sobald sie im Dokument erscheinen.
// Zuerst ganze Texte, sonst bekannte Teilstücke (Texte, die der Code mit Zahlen oder Namen zusammensetzt).
// Inhalte bleiben, wie sie sind: Chat, Terminal, Code, Diffs, Eingabefelder und Namen von Agents und Spaces. Inhalt steht in
// den Klassen von SKIP oder trägt data-noi18n; App-Texte innerhalb solcher Inhalte (Knöpfe an einer Antwort) tragen data-i18n.
// Texte, die der Code mit Zahlen oder Namen zusammensetzt, kommen fertig aus t() mit Platzhaltern.
(function () {
  // Sprache, Zeit- und Datumsformat gelten für alle Geräte: der Server schreibt sie als data-pref-* an <html> (routes/web.ts).
  // Fehlen sie (älterer Server, noch nichts übertragen), gilt der Zwischenspeicher im localStorage.
  const pref = (name, key) => {
    const v = document.documentElement.getAttribute("data-pref-" + name);
    if (v !== null) { try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch (_) {} return v; }
    try { return localStorage.getItem(key) || ""; } catch (_) { return ""; }
  };
  const KEY = "herdr-lang";
  let lang = pref("lang", KEY) || "en";
  if (lang !== "de") lang = "en";
  document.documentElement.lang = lang;
  // Die englischen Texte (lang-en.js, gut 100 KB) lädt nur, wer Englisch nutzt. Die Seite nennt die Datei in
  // <template id="lang-en"> (dort hängt der Server die Version an, ausgeführt wird im template nichts). i18n.js läuft
  // ohne defer und schreibt das Skript direkt hinter sich, so steht window.I18N_EN vor allen Skripten mit defer bereit.
  // Umschalten der Sprache lädt die Seite neu (set), dann greift das hier wieder.
  if (lang === "en" && !window.I18N_EN && document.readyState === "loading") {
    const tpl = document.getElementById("lang-en");
    const s = tpl && tpl.content && tpl.content.querySelector("script[src]");
    if (s) document.write('<script src="' + s.getAttribute("src").replace(/[&"<>]/g, "") + '"><\/script>');
  }
  // Erst beim ersten Gebrauch nachsehen: lang-en.js läuft nach diesem Skript
  let EN0 = null;
  const en = () => EN0 || (EN0 = window.I18N_EN || null) || {};
  const has = k => Object.prototype.hasOwnProperty.call(en(), k);
  const SKIP = ".msg-text,.msg-user,.term,.screenfeed,.codeblock,.dwrap,.tablewrap,.prt,.rp-body,.secret,.title,.space-h,.nm,pre,code,textarea,input,script,style,[data-noi18n]";

  // Teilstücke, längste zuerst; an Wortgrenzen nur, wenn das Stück dort mit einem Buchstaben beginnt oder endet
  let frag = null;
  function fragments() {
    if (frag !== null) return frag;
    const EN = en();
    if (!EN0) return false;
    // Einzelne Wörter erst ab 4 Buchstaben als Teilstück (sonst träfe z. B. "aus" zu viel), ganze Wendungen immer
    const keys = Object.keys(EN).filter(k => EN[k] !== k && !k.includes("{") && (/\s/.test(k.trim()) ? k.trim().length >= 3 : k.trim().length >= 4)).sort((a, b) => b.length - a.length);
    if (!keys.length) return (frag = false);
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const L = /^\p{L}/u, R = /\p{L}$/u;
    frag = new RegExp(keys.map(k => (L.test(k) ? "(?<!\\p{L})" : "") + esc(k) + (R.test(k) ? "(?!\\p{L})" : "")).join("|"), "gu");
    return frag;
  }

  // Satzbau, den Teilstücke nicht abbilden: "vor 5 Min" wird "5 min ago"
  const UNIT = { Min: "min", Std: "hr", Sek: "s", Tag: "day", Tagen: "days", Tage: "days", Woche: "week", Wochen: "weeks", Monat: "month", Monaten: "months" };
  const PATTERNS = [
    [/^vor (\d+) (Min|Std|Sek|Tag|Tagen|Tage|Woche|Wochen|Monat|Monaten)\.?$/, (_, n, u) => n + " " + UNIT[u] + " ago"],
    [/^in (\d+) (Min|Std|Sek|Tag|Tagen|Tage|Woche|Wochen)\.?$/, (_, n, u) => "in " + n + " " + UNIT[u]],
  ];
  // Ein Text: ganz bekannt, oder Teilstücke ersetzen. Leerraum am Rand bleibt.
  function tr(s) {
    if (lang !== "en" || !s) return s;
    const t = s.trim();
    if (!t) return s;
    if (has(t)) return s.replace(t, () => en()[t]);
    for (const [re, f] of PATTERNS) if (re.test(t)) return s.replace(t, () => t.replace(re, f));
    const re = fragments();
    return re ? s.replace(re, m => (has(m) ? en()[m] : m)) : s;
  }
  // Für Code: t("Noch {n} Minuten", { n: 5 }). Zahlen in den Platzhaltern werden nach der Sprache formatiert.
  const loc = () => (lang === "de" ? "de-DE" : "en-US");
  // Zeitformat: "12" oder "24" erzwingt die Stundenzählung, sonst gilt die der Sprache (de 24h, en 12h)
  const CKEY = "herdr-clock";
  let clock = "";
  clock = pref("clock", CKEY);
  if (clock !== "12" && clock !== "24") clock = "";
  const dtloc = () => loc() + (clock === "12" ? "-u-hc-h12" : clock === "24" ? "-u-hc-h23" : "");
  // Datumsformat: Reihenfolge und Trenner der Zahlen (Tag, Monat, Jahr); leer heißt wie die Sprache.
  // Nur Daten mit Monat als Zahl ändern sich, ausgeschriebene Monate ("6. Dez.") und Wochentage bleiben, wie die Sprache sie setzt.
  const DKEY = "herdr-datefmt";
  const DFMT = { "dmy.": ["dmy", "."], "dmy/": ["dmy", "/"], "mdy/": ["mdy", "/"], "ymd-": ["ymd", "-"] };
  let datefmt = "";
  datefmt = pref("datefmt", DKEY);
  if (!DFMT[datefmt]) datefmt = "";
  const FIELDS = ["weekday", "year", "month", "day", "hour", "minute", "second"];
  const dtf = {};
  // fmt(d, o, mitZeit): wie toLocaleString bzw. toLocaleDateString mit dtlocale(), aber mit dem gewählten Datumsformat
  function fmt(d, o, withTime) {
    o = o || {};
    if (!FIELDS.some(k => o[k])) o = { ...o, year: "numeric", month: "numeric", day: "numeric", ...(withTime ? { hour: "numeric", minute: "2-digit", second: "2-digit" } : {}) };
    const k = JSON.stringify(o);
    if (!dtf[k]) try { dtf[k] = new Intl.DateTimeFormat(dtloc(), o); } catch (_) { dtf[k] = new Intl.DateTimeFormat(loc(), o); }
    d = d instanceof Date ? d : new Date(d);
    if (!datefmt || !(o.month === "numeric" || o.month === "2-digit") || !o.day) return dtf[k].format(d);
    const parts = dtf[k].formatToParts(d), idx = parts.map((p, i) => (p.type === "day" || p.type === "month" || p.type === "year" ? i : -1)).filter(i => i >= 0);
    if (!idx.length) return dtf[k].format(d);
    const [order, sep] = DFMT[datefmt], two = n => String(n).padStart(2, "0");
    const v = { d: two(d.getDate()), m: two(d.getMonth() + 1), y: String(d.getFullYear()) };
    const ds = order.split("").filter(c => c !== "y" || o.year).map(c => v[c]).join(sep) + (sep === "." && !o.year ? "." : "");
    const a = idx[0], b = idx[idx.length - 1];
    // Ein Punkt direkt hinter dem Datum gehört zum deutschen Format ("06.12."), der neue Text bringt seinen eigenen mit
    return parts.slice(0, a).map(p => p.value).join("") + ds + parts.slice(b + 1).map(p => p.value).join("").replace(/^\./, "");
  }
  const nf = {};
  function num(x, opts) {
    const k = JSON.stringify(opts || {});
    if (!nf[k]) try { nf[k] = new Intl.NumberFormat(loc(), opts); } catch (_) { nf[k] = { format: v => String(v) }; }
    return nf[k].format(x);
  }
  function t(s, vars) {
    let r = lang === "en" && has(s) ? en()[s] : s;
    if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : typeof vars[k] === "number" ? num(vars[k]) : vars[k]));
    return r;
  }
  // Einzahl oder Mehrzahl: pl(3, "{n} Datei", "{n} Dateien")
  const pl = (n, one, other, vars) => t(n === 1 ? one : other, Object.assign({ n }, vars));

  const done = new WeakMap();
  // Übersprungen, wenn ein Inhalt (SKIP) das Element umschließt, außer ein data-i18n liegt näher dran als der Inhalt
  const skip = el => {
    const s = el && el.closest && el.closest(SKIP);
    if (!s) return false;
    const k = el.closest("[data-i18n]");
    return !(k && k !== s && s.contains(k));
  };
  function textNode(n) {
    if (done.get(n) === n.data || skip(n.parentElement)) return;
    const v = tr(n.data);
    if (v !== n.data) n.data = v;
    done.set(n, n.data);
  }
  const ATTRS = ["title", "placeholder", "aria-label"];
  function attrs(el) {
    if (skip(el) && !(el.matches && el.matches("input,textarea,select"))) return;
    for (const a of ATTRS) {
      const v = el.getAttribute && el.getAttribute(a);
      if (v) { const w = tr(v); if (w !== v) el.setAttribute(a, w); }
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType === 1) {
      attrs(root);
      if (skip(root)) {
        root.querySelectorAll("[title],[placeholder],[aria-label]").forEach(attrs);
        root.querySelectorAll("[data-i18n]").forEach(k => { if (!skip(k)) for (let c = k.firstChild; c; c = c.nextSibling) walk(c); });
        return;
      }
    }
    else if (root.nodeType !== 9 && root.nodeType !== 11) return;
    for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
  }
  function apply(root) { if (lang === "en") walk(root || document.body); }

  if (lang === "en") {
    const start = () => {
      walk(document.body);
      document.title = tr(document.title);
      // Festgehalten am body: ohne Referenz darf die Speicherbereinigung den Beobachter einsammeln
      document.body._i18nObserver = new MutationObserver(list => {
        // Fehler bei einem Knoten dürfen die übrigen Änderungen nicht liegen lassen
        for (const m of list) {
          try {
            if (m.type === "characterData") textNode(m.target);
            else if (m.type === "attributes") attrs(m.target);
            else m.addedNodes.forEach(walk);
          } catch (e) { console.error("i18n:", e && e.message); }
        }
      });
      document.body._i18nObserver.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    };
    // Während die Seite noch lädt, erst wenn sie steht: dann sind lang-en.js und die Skripte mit defer durch
    if (document.readyState === "loading" || !document.body) document.addEventListener("DOMContentLoaded", start); else start();
  }

  function set(l) { try { localStorage.setItem(KEY, l === "de" ? "de" : "en"); } catch (_) {} location.reload(); }
  function setDateFmt(f) { try { if (DFMT[f]) localStorage.setItem(DKEY, f); else localStorage.removeItem(DKEY); } catch (_) {} location.reload(); }
  function setClock(c) { try { if (c === "12" || c === "24") localStorage.setItem(CKEY, c); else localStorage.removeItem(CKEY); } catch (_) {} location.reload(); }
  window.I18N = { t, tr, pl, num, apply, set, setClock, setDateFmt, get lang() { return lang; }, get clock() { return clock; }, get datefmt() { return datefmt; }, locale: loc, dtlocale: dtloc,
    date: (d, o) => fmt(d, o, false), dt: (d, o) => fmt(d, o, true) };
})();
