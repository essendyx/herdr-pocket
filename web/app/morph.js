// herdr App, Teil morph.js. Sparsam neu zeichnen: ein Bereich bekommt neues HTML, angefasst wird nur, was sich geändert hat.
// Ein Teil von mehreren (Reihenfolge in index.html), gemeinsame Namen über window.HerdrApp, siehe core.js.
//
// Jeder Knoten merkt sich die Quelle, aus der er entstand (_src: sein HTML bzw. Text, vor der Übersetzung durch i18n.js).
// Gleiche Quelle heißt: der Knoten bleibt, wie er ist, mit Fokus, Scrollstand, Textauswahl, aufgeklapptem Zustand und
// geladenen Bildern. Elemente mit id, data-card, data-key, data-k oder data-dk werden über diesen Schlüssel zugeordnet,
// die übrigen der Reihe nach. Ein geändertes Element gleichen Typs wird angepasst (Attribute, dann seine Kinder);
// Eingabefelder, Rahmen und Medien sowie Elemente anderen Typs werden ersetzt, wie bisher beim Neuzeichnen.
// Wer ein Element selbst verändert (etwa Knöpfe sperren) und danach auf das Neuzeichnen zum Zurücksetzen baut, ruft
// vorher stale(el): dann vergleicht morph es wieder Stück für Stück.
(function () {
  const H = window.HerdrApp;
  H.share({ chunks, fill, morph, stale });
  const KEYS = ["id", "data-card", "data-key", "data-k", "data-dk"];
  const REPLACE = /^(INPUT|TEXTAREA|SELECT|IFRAME|VIDEO|AUDIO|CANVAS|OBJECT|EMBED)$/;
  // Übersetzbare Attribute: in Englisch steht im Dokument schon die Übersetzung der Quelle
  const TR_ATTR = new Set(["title", "placeholder", "aria-label"]);

  const keyOf = n => {
    if (n.nodeType !== 1) return null;
    for (const k of KEYS) { const v = n.getAttribute(k); if (v != null) return k + "=" + v; }
    return null;
  };
  const srcOf = n => (n.nodeType === 1 ? n.outerHTML : n.data);
  // Neuer Knoten kommt ins Dokument: Quelle merken, bei Texten darin auch (Elemente darin vergleicht morph bei Bedarf)
  function adopt(n, src) {
    n._src = src;
    if (n.nodeType === 1) {
      const it = document.createTreeWalker(n, 4 /* Text */);
      for (let t = it.nextNode(); t; t = it.nextNode()) t._src = t.data;
    }
    return n;
  }
  function same(o, src) {
    if (o._src === src) return true;
    // Noch ohne gemerkte Quelle (Inhalt eines neu eingefügten Elements): direkt vergleichen
    if (o._src === undefined && (o.nodeType === 1 ? o.outerHTML : o.data) === src) { o._src = src; return true; }
    return false;
  }
  function syncAttrs(o, n) {
    const tr = window.I18N && I18N.lang === "en" ? I18N.tr : null;
    for (const a of [...o.attributes]) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name);
    for (const a of n.attributes) {
      const v = o.getAttribute(a.name);
      if (v === a.value || (tr && TR_ATTR.has(a.name) && v === tr(a.value))) continue;
      o.setAttribute(a.name, a.value);
    }
  }
  function kids(box, from, opts) {
    const olds = [...box.childNodes];
    const byKey = new Map();
    for (const o of olds) { const k = keyOf(o); if (k && !byKey.has(k)) byKey.set(k, o); }
    const used = new Set(), out = [];
    let i = 0;
    for (const n of [...from.childNodes]) {
      const src = srcOf(n), k = keyOf(n);
      let o = null;
      if (k) o = byKey.get(k) || null;
      else {
        while (i < olds.length && (used.has(olds[i]) || keyOf(olds[i]))) i++;
        if (i < olds.length) o = olds[i];
      }
      if (o && (used.has(o) || o.nodeType !== n.nodeType || (o.nodeType === 1 && o.tagName !== n.tagName))) o = null;
      if (o && !k) i++;
      if (!o) { out.push(adopt(n, src)); continue; }
      used.add(o);
      if (opts.keep && opts.keep(o, n)) { out.push(o); continue; }
      if (same(o, src)) { out.push(o); continue; }
      if (o.nodeType !== 1) { if (o.data !== src) o.data = src; o._src = src; out.push(o); continue; }
      if (REPLACE.test(o.tagName)) { out.push(adopt(n, src)); continue; }
      syncAttrs(o, n);
      kids(o, n, opts);
      o._src = src;
      out.push(o);
    }
    for (const o of olds) if (!used.has(o) && o.parentNode === box) box.removeChild(o);
    let ref = box.firstChild;
    for (const n of out) {
      if (n === ref) { ref = ref.nextSibling; continue; }
      box.insertBefore(n, ref);
    }
    while (ref) { const nx = ref.nextSibling; box.removeChild(ref); ref = nx; }
  }
  // box auf den Stand von html (Text) oder den Kindern eines Elements bringen.
  // opts.keep(alt, neu): true lässt das alte Element unverändert stehen, in jeder Tiefe (patchMain: Eingabefeld, Verlauf)
  function morph(box, html, opts) {
    if (!box) return;
    let from = html;
    if (typeof html === "string") {
      // Gleiches HTML wie beim letzten Mal: nichts zu tun
      if (box._html === html && !(opts && opts.force)) return;
      from = document.createElement("div"); from.innerHTML = html;
      box._html = html;
    } else box._html = undefined;
    kids(box, from, opts || {});
  }
  // Alles ersetzen wie mit innerHTML, aber mit gemerkter Quelle: das nächste morph vergleicht dann genau
  function fill(box, from) {
    box.replaceChildren(...[...from.childNodes].map(n => adopt(n, srcOf(n))));
    box._html = undefined;
  }
  // Liste aus Stücken (HTML-Texte, je eins oder mehrere Elemente, z. B. Nachrichten im Chat): ein Stück, das genau so
  // schon dasteht, bleibt stehen (auch wenn es verrückt ist); nur neue oder geänderte Stücke werden eingelesen und
  // eingefügt, weggefallene entfernt. Das erste Element eines Stücks trägt seinen Text (_chunk) und die Zahl seiner Knoten.
  function chunks(box, parts) {
    const groups = new Map();
    for (let n = box.firstChild; n;) {
      const k = n._chunk, len = k !== undefined ? n._chunkLen : 1, g = [];
      for (let i = 0; i < len && n; i++, n = n.nextSibling) g.push(n);
      if (k === undefined) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(g);
    }
    const out = [];
    for (const p of parts) {
      if (!p) continue;
      const g = groups.get(p);
      if (g && g.length) { out.push(...g.shift()); continue; }
      const t = document.createElement("div"); t.innerHTML = p;
      const ns = [...t.childNodes].map(n => adopt(n, srcOf(n)));
      if (!ns.length) continue;
      ns[0]._chunk = p; ns[0]._chunkLen = ns.length;
      out.push(...ns);
    }
    let ref = box.firstChild;
    const keep = new Set(out);
    for (let n = ref; n;) { const nx = n.nextSibling; if (!keep.has(n)) box.removeChild(n); n = nx; }
    ref = box.firstChild;
    for (const n of out) {
      if (n === ref) { ref = ref.nextSibling; continue; }
      box.insertBefore(n, ref);
    }
    box._html = undefined;
  }
  // Element (und seine Vorfahren) beim nächsten Abgleich wieder vergleichen
  function stale(el) {
    for (let n = el; n; n = n.parentNode) { n._src = undefined; n._html = undefined; n._main = undefined; n._chunk = undefined; }
  }
})();
