// Einstellungen des PR-Wächters: lesen, ändern, sofort prüfen (siehe prwatch.ts)
import { mergePrWatch, PrWatchError, eventText, reasonText, type PrWatcher, type PrWatchSettings } from "../prwatch.ts";
import { NOT_READY, type Channel } from "../dayreport.ts";
import type { Lang } from "../i18n.ts";
import { type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type PrWatchRouteDeps = {
  watcher: PrWatcher; settings: () => PrWatchSettings; save: (s: PrWatchSettings) => void;
  gh: () => boolean; ready: (c: Channel) => boolean; devices: () => number; sender: () => string; lang: () => Lang; quiet: () => boolean;
  tg: () => { on: boolean; groups: { id: string; title: string }[]; def: string }; wa: () => { on: boolean; groups: { id: string; title: string }[]; def: string };
};
const PATH = "/api/settings/pr-watch";

export function prWatchRoutes(d: PrWatchRouteDeps): Route {
  const view = () => {
    const s = d.watcher.state;
    return json({
      ...d.settings(), gh: d.gh(), ready: { push: d.devices() > 0, telegram: d.ready("telegram"), whatsapp: d.ready("whatsapp"), email: d.ready("email") }, sender: d.sender(), tg: d.tg(), wa: d.wa(), running: d.watcher.running, next: d.watcher.next, quiet: d.quiet(),
      log: (s.log || []).map(e => ({ ...e, text: eventText(e, d.lang()) })),
      last: s.at || s.error ? { at: s.at ?? null, checked: s.checked ?? 0, hanging: (s.hanging || []).map(h => ({ ...h, text: reasonText(h, d.lang()) })), sent: s.sent || [], error: s.error || "", mainError: s.mainError || "" } : null,
    });
  };
  return async (req, url) => {
    if (url.pathname === PATH + "/run") {
      if (req.method !== "POST") return fail(405, "Methode nicht erlaubt");
      if (!d.gh()) return fail(409, "Keine GitHub-Verbindung eingerichtet");
      if (d.watcher.running) return fail(409, "Prüfung läuft schon");
      void d.watcher.check(false).catch(e => console.error("PR-Wächter:", e?.message || e));
      return view();
    }
    if (url.pathname !== PATH) return null;
    if (req.method === "GET") return view();
    if (req.method !== "PUT") return fail(405, "Methode nicht erlaubt");
    try {
      const old = d.settings(), next = mergePrWatch(old, await req.json().catch(() => ({})));
      const missing = next.channels.find(c => !old.channels.includes(c) && !d.ready(c));
      if (missing) return fail(409, NOT_READY[missing]);
      if (next.on && !old.on && !d.gh()) return fail(409, "Keine GitHub-Verbindung eingerichtet");
      d.save(next);
    } catch (e) { if (e instanceof PrWatchError) return fail(e.status, e.message); throw e; }
    return view();
  };
}
