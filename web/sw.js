// Service Worker: zeigt Push-Nachrichten und öffnet beim Antippen den Agent.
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
  const opts = {
    body: d.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: d.pane || "herdr",
    data: { pane: d.pane || "" },
  };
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
async function openApp(pane) {
  const url = pane ? "/#agent-" + pane.replace(/:/g, "-") : "/";
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const c of all) {
    if ("focus" in c) { c.postMessage({ type: "open", pane }); return c.focus(); }
  }
  return self.clients.openWindow(url);
}

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const data = e.notification.data || {};
  e.waitUntil(openApp(data.pane || ""));
});
