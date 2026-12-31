// Einstellungen der Speicherplatz-Warnung: lesen, ändern, Testnachricht (siehe diskalert.ts)
import { DiskAlertError, mergeDiskAlert, type DiskAlarm, type DiskAlertSettings } from "../diskalert.ts";
import { NOT_READY, type Channel } from "../dayreport.ts";
import type { RootDisk } from "../disk.ts";
import { type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type DiskAlertRouteDeps = {
  alarm: DiskAlarm; settings: () => DiskAlertSettings; save: (s: DiskAlertSettings) => void; disk: () => RootDisk | null;
  ready: (c: Channel) => boolean; devices: () => number; sender: () => string;
  tg: () => { on: boolean; groups: { id: string; title: string }[]; def: string }; wa: () => { on: boolean; groups: { id: string; title: string }[]; def: string };
};
const PATH = "/api/settings/disk-alert";

export function diskAlertRoutes(d: DiskAlertRouteDeps): Route {
  const view = () => json({
    ...d.settings(), disk: d.disk(), ready: { push: d.devices() > 0, telegram: d.ready("telegram"), whatsapp: d.ready("whatsapp"), email: d.ready("email") }, sender: d.sender(), tg: d.tg(), wa: d.wa(), last: d.alarm.state.last,
  });
  return async (req, url) => {
    if (url.pathname !== PATH && url.pathname !== PATH + "/test") return null;
    try {
      if (url.pathname === PATH + "/test") {
        if (req.method !== "POST") return fail(405, "Methode nicht erlaubt");
        await d.alarm.test();
        return view();
      }
      if (req.method === "GET") return view();
      if (req.method !== "PUT") return fail(405, "Methode nicht erlaubt");
      const old = d.settings(), next = mergeDiskAlert(old, await req.json().catch(() => ({})));
      const missing = next.channels.find(c => !old.channels.includes(c) && !d.ready(c));
      if (missing) return fail(409, NOT_READY[missing]);
      d.save(next);
      return view();
    } catch (e) { if (e instanceof DiskAlertError) return fail(e.status, e.message); throw e; }
  };
}
