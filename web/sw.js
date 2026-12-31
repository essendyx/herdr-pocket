// Service Worker: zeigt Push-Nachrichten, öffnet beim Antippen den Agent und beantwortet Freigaben per Knopf direkt.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

// Ohne Verbindung zum Server: statt der leeren Fehlerseite des Browsers eine kleine Seite, die es von selbst
// wieder versucht. Nur Seitenaufrufe der App; API, Vorschau und Dateien laufen unverändert am Worker vorbei,
// nichts wird zwischengespeichert.
function offlinePage() {
  const de = /^de\b/i.test(self.navigator.language || "");
  const t = de
    ? { title: "Keine Verbindung", text: "Der Server ist gerade nicht erreichbar. Die App versucht es gleich noch einmal.", btn: "Neu laden" }
    : { title: "No connection", text: "The server cannot be reached right now. The app will try again shortly.", btn: "Reload" };
  const html = '<!DOCTYPE html><html lang="' + (de ? "de" : "en") + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark"><title>' + t.title + '</title>' +
    '<style>body{font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;text-align:center}' +
    'main{max-width:360px}h1{font-size:20px;margin:0 0 8px}p{margin:0 0 16px}button{font:inherit;font-weight:600;padding:10px 18px;border-radius:10px;border:1px solid currentColor;background:none;color:inherit;cursor:pointer}</style></head>' +
    '<body><main><h1>' + t.title + '</h1><p role="status">' + t.text + '</p><button type="button" onclick="location.reload()">' + t.btn + '</button></main>' +
    '<script>setTimeout(function(){location.reload()},15000);addEventListener("online",function(){location.reload()});</script></body></html>';
  return new Response(html, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  const p = new URL(req.url).pathname;
  if (p.startsWith("/api/") || p.startsWith("/preview/") || p.startsWith("/browser")) return;
  e.respondWith(fetch(req).catch(() => offlinePage()));
});

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: "herdr", body: e.data ? e.data.text() : "" }; }
  const max = typeof Notification !== "undefined" && Notification.maxActions ? Notification.maxActions : 2;
  // Antwort-Knöpfe nur bei offener Freigabe mit Hash; Browser ohne Knöpfe (iOS) öffnen beim Antippen den Agent
  // oder bei erreichtem Kostendeckel (budget: Zeitpunkt)
  const actions = (d.hash || d.budget) && Array.isArray(d.actions) ? d.actions.slice(0, max) : [];
  const opts = {
    body: d.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: d.tag || d.pane || "herdr",
    // Neue Freigabe im selben Agent: noch einmal melden, nicht still ersetzen
    renotify: !!(d.pane && (d.status === "blocked" || d.budget)),
    data: { pane: d.pane || "", hash: d.hash || "", actions, view: d.view || "", ...(d.budget ? { budget: d.budget } : {}) },
  };
  // Mit Knöpfen bleibt die Mitteilung stehen, bis man reagiert (wo der Browser das kann)
  if (actions.length) { opts.actions = actions; opts.requireInteraction = true; }
  e.waitUntil(Promise.all([self.registration.showNotification(d.title || "herdr", opts), setBadge(d)]));
});

// Zähler am App-Symbol: so viele Agents warten (vom Server mitgeschickt), bei älteren Servern nur ein Punkt für wartend.
// Ohne Badging-API (Firefox, ältere Browser) passiert nichts.
function setBadge(d) {
  const nav = self.navigator || {};
  try {
    if (typeof d.waiting === "number") {
      if (d.waiting > 0 && nav.setAppBadge) return nav.setAppBadge(d.waiting).catch(() => {});
      if (d.waiting <= 0 && nav.clearAppBadge) return nav.clearAppBadge().catch(() => {});
    } else if (d.status === "blocked" && nav.setAppBadge) { return nav.setAppBadge().catch(() => {}); }
  } catch (_) {}
  return Promise.resolve();
}
// view: eigene Ansicht statt eines Agents (dayreport: Tagesrückblick, prwatch: hängende Pull Requests, whatsapp: Entwürfe zur Freigabe)
async function openApp(pane, view) {
  const url = view === "dayreport" || view === "prwatch" || view === "whatsapp" ? "/#" + view : pane ? "/#agent-" + pane.replace(/:/g, "-") : "/";
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of all) {
    // Rahmen der geteilten Ansicht sind keine eigenen Fenster
    if (c.frameType === "nested") continue;
    if ("focus" in c) { c.postMessage({ type: "open", pane, view: view || "" }); return c.focus(); }
  }
  return self.clients.openWindow(url);
}

// Texte des Workers in der Sprache des Geräts (die App-Einstellung kennt er nicht)
const swText = () => /^de\b/i.test(self.navigator.language || "")
  ? { answered: "Beantwortet", more: "Limit erhöht, es geht weiter", failed: "Ging nicht, bitte in der App antworten" }
  : { answered: "Answered", more: "Limit raised, continuing", failed: "Did not work, please answer in the app" };

// Antwort-Knopf: dieselbe Schnittstelle wie die App, der Hash sorgt dafür, dass nur genau diese Frage beantwortet wird.
// Klappt das nicht (Frage geändert, Anmeldung abgelaufen, offline), öffnet sich der Agent.
const answer = (pane, hash, option, label) => act(pane, "/answer", { hash, option }, swText().answered + (label ? ": " + label : ""));
// tag: Kennung der Mitteilung, die der Knopf ersetzt
async function act(pane, path, body, done, tag = pane) {
  const t = swText(), icon = "/icon-192.png";
  try {
    const res = await fetch("/api/agents/" + encodeURIComponent(pane) + path, {
      method: "POST", credentials: "same-origin", redirect: "manual",
      headers: { "Content-Type": "application/json", "X-Herdr-App": "1" },
      body: JSON.stringify(body),
    });
    if (res.ok && (res.headers.get("content-type") || "").includes("application/json")) {
      return self.registration.showNotification(done, { icon, badge: icon, tag, data: { pane } });
    }
  } catch (_) {}
  await self.registration.showNotification(t.failed, { icon, badge: icon, tag, data: { pane } });
  return openApp(pane);
}

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const data = e.notification.data || {};
  const m = /^opt:(\d+)$/.exec(e.action || "");
  if (m && data.pane && data.hash) {
    const a = (data.actions || []).find(x => x.action === e.action);
    e.waitUntil(answer(data.pane, data.hash, Number(m[1]), a ? a.title : ""));
    return;
  }
  // Kostendeckel: weitermachen mit demselben Betrag obendrauf; der Zeitpunkt verhindert, dass ein alter Knopf noch einmal erhöht.
  // "Limit erhöhen" öffnet wie Antippen den Agent, dort steht die Karte mit dem Betrag
  if (e.action === "budget:more" && data.pane && data.budget) {
    e.waitUntil(act(data.pane, "/budget/continue", { hit: data.budget }, swText().more, "budget:" + data.pane));
    return;
  }
  e.waitUntil(openApp(data.pane || "", data.view || ""));
});
