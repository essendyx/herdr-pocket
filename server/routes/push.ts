// Web Push: Schlüssel für das Abo, Abo anmelden, Testnachricht
import { PushHub } from "../push.ts";
import type { Settings } from "../store.ts";
import { tr, type Lang } from "../i18n.ts";
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type PushDeps = { vapidKey: string; pushHub: PushHub; settings: () => Settings; lang: () => Lang };

export function pushRoutes(d: PushDeps): Route {
  const { vapidKey, pushHub } = d;
  return async (req, url) => {
    if (req.method === "GET" && url.pathname === "/api/push/key") return json({ key: vapidKey, subscribed: pushHub.count() });
    if (req.method === "POST" && url.pathname === "/api/push/subscribe") {
      try { pushHub.subscribe(await req.json()); } catch { return fail(400, "Ungültiges Abo"); }
      return json({ ok: true });
    }
    if (req.method === "POST" && url.pathname === "/api/push/test") {
      await pushHub.notifyAll({ title: d.settings().name || "herdr", body: tr("Testnachricht: Push funktioniert.", d.lang()), pane: "" });
      return json({ ok: true, subscribed: pushHub.count() });
    }
    return null;
  };
}
