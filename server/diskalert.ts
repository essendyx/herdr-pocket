// Speicherplatz-Warnung: steigt die Belegung der Root-Partition über die eingestellte Schwelle, kommt eine Meldung als Push,
// per Telegram, WhatsApp oder E-Mail (auch mehrere). Einmal je Anstieg: scharf ist sie erst wieder, wenn die Belegung REARM Punkte
// unter der Schwelle liegt, sonst käme bei jedem Schwanken eine neue. Gilt auch in der Ruhezeit.
// Schlägt ein Kanal fehl, wird nur dieser noch zweimal versucht. Reines Modul: Platte, Zeit und Versand kommen von main.ts.
import { cleanChannels, cleanEmail, cleanTgChat, mergeChannels, mergeEmail, mergeTgChat, cleanWaChat, mergeWaChat, DayReportError, type Channel, type Sent } from "./dayreport.ts";
import type { RootDisk } from "./disk.ts";
import { tr, type Lang } from "./i18n.ts";

// ---------- Einstellungen (disk-alert.json) ----------
export type DiskAlertSettings = { on: boolean; pct: number; channels: Channel[]; email: string; tgChat: string; waChat: string };
export const PCT_DEFAULT = 90, PCT_MIN = 50, PCT_MAX = 99;
export class DiskAlertError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const okPct = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= PCT_MIN && (n as number) <= PCT_MAX;

export function cleanDiskAlert(raw: any): DiskAlertSettings {
  return { on: raw?.on !== false, pct: okPct(raw?.pct) ? raw.pct : PCT_DEFAULT, channels: cleanChannels(raw?.channels), email: cleanEmail(raw?.email), tgChat: cleanTgChat(raw?.tgChat), waChat: cleanWaChat(raw?.waChat) };
}
// Anfrage der App: nur genannte Felder ändern, Ungültiges ablehnen
export function mergeDiskAlert(prev: DiskAlertSettings, b: any): DiskAlertSettings {
  const next = { ...prev };
  if (b?.on !== undefined) { if (typeof b.on !== "boolean") throw new DiskAlertError(400, "Ungültiger Wert"); next.on = b.on; }
  if (b?.pct !== undefined) { if (!okPct(b.pct)) throw new DiskAlertError(400, "Ungültige Schwelle"); next.pct = b.pct; }
  try {
    if (b?.channels !== undefined) next.channels = mergeChannels(b.channels);
    if (b?.email !== undefined) next.email = mergeEmail(b.email);
    if (b?.tgChat !== undefined) next.tgChat = mergeTgChat(b.tgChat);
    if (b?.waChat !== undefined) next.waChat = mergeWaChat(b.waChat);
  } catch (e) { if (e instanceof DayReportError) throw new DiskAlertError(e.status, e.message); throw e; }
  if (next.on && !next.channels.length) throw new DiskAlertError(400, "Mindestens einen Kanal wählen");
  return next;
}

// ---------- Text ----------
export type DiskMsg = { title: string; body: string };
export function diskMsg(d: RootDisk, test: boolean, l: Lang): DiskMsg {
  const free = tr("Noch {n} GB frei", l).replace("{n}", d.free.toLocaleString(l === "en" ? "en-GB" : "de-DE"));
  return test
    ? { title: tr("Test der Speicherplatz-Warnung", l), body: tr("Festplatte", l) + ": " + d.pct + " %. " + free + "." }
    : { title: tr("Festplatte fast voll", l) + ": " + d.pct + " %", body: free + ". " + tr("Bitte bald aufräumen, bei voller Platte bleiben Agents und Updates stehen.", l) };
}

// ---------- Wächter ----------
export const REARM = 3, RETRY_MS = 5 * 60_000, TRIES = 3;
// retry: Kanäle, die beim letzten Versuch fehlschlugen; last: letzte Meldung für die Einstellungen
export type DiskAlertState = { warned: boolean; retry: Channel[]; tries: number; last: { at: number; pct: number; test: boolean; sent: Sent[] } | null };
export function cleanDiskState(raw: any): DiskAlertState {
  const l = raw?.last;
  return {
    warned: raw?.warned === true, retry: Array.isArray(raw?.retry) ? cleanChannels(raw.retry) : [], tries: Number.isInteger(raw?.tries) ? raw.tries : 0,
    last: l && Number.isFinite(l.at) && Number.isFinite(l.pct) && Array.isArray(l.sent) ? l : null,
  };
}
export type DiskAlarmDeps = {
  settings: () => DiskAlertSettings; state: DiskAlertState; save: (s: DiskAlertState) => void; disk: () => RootDisk | null; now: () => number; lang: () => Lang;
  send: Record<Channel, (m: DiskMsg) => Promise<void>>; log: (m: DiskMsg) => void;
};
export class DiskAlarm {
  running = false;
  constructor(private d: DiskAlarmDeps) {}
  get state() { return this.d.state; }
  // Auf voller Platte scheitert auch das Speichern: der Stand gilt dann im Speicher weiter, die Meldung geht trotzdem raus
  private save() { try { this.d.save(this.d.state); } catch (e: any) { console.error("Speicherplatz-Warnung, Stand nicht gespeichert:", e?.message || e); } }
  private async deliver(m: DiskMsg, channels: Channel[]): Promise<Sent[]> {
    return Promise.all(channels.map(async (channel): Promise<Sent> => {
      try { await this.d.send[channel](m); return { channel }; }
      catch (e: any) { console.error("Speicherplatz-Warnung (" + channel + "):", e?.message || e); return { channel, error: String(e?.message || e).slice(0, 200) }; }
    }));
  }
  async tick() {
    if (this.running) return;
    const s = this.d.settings(), st = this.d.state, disk = this.d.disk();
    if (!s.on || (disk && disk.pct <= s.pct - REARM)) {
      if (st.warned) { Object.assign(st, { warned: false, retry: [], tries: 0 }); this.save(); }
      return;
    }
    if (!disk) return;
    const first = !st.warned && disk.pct > s.pct;
    // Inzwischen abgewählte Kanäle nicht noch einmal versuchen
    const again = st.warned && st.tries < TRIES && this.d.now() - (st.last?.at ?? 0) >= RETRY_MS ? st.retry.filter(c => s.channels.includes(c)) : [];
    if (!first && !again.length) return;
    this.running = true;
    try {
      const m = diskMsg(disk, false, this.d.lang());
      if (first) { Object.assign(st, { warned: true, tries: 0 }); try { this.d.log(m); } catch (e) { console.error("Aktivität:", e); } }
      const got = await this.deliver(m, first ? s.channels : again);
      st.tries++;
      st.retry = got.filter(x => x.error).map(x => x.channel);
      const kept = first || !st.last || st.last.test ? [] : st.last.sent.filter(x => !got.some(y => y.channel === x.channel));
      st.last = { at: this.d.now(), pct: disk.pct, test: false, sent: [...kept, ...got] };
      this.save();
    } finally { this.running = false; }
  }
  // Testknopf: an alle gewählten Kanäle, ändert nichts daran, ob schon gewarnt wurde
  async test() {
    const disk = this.d.disk();
    if (this.running) throw new DiskAlertError(409, "Es wird gerade eine Nachricht verschickt");
    if (!disk) throw new DiskAlertError(503, "Speicherplatz ist nicht abrufbar");
    if (!this.d.settings().channels.length) throw new DiskAlertError(400, "Mindestens einen Kanal wählen");
    this.running = true;
    try {
      const sent = await this.deliver(diskMsg(disk, true, this.d.lang()), this.d.settings().channels);
      this.d.state.last = { at: this.d.now(), pct: disk.pct, test: true, sent };
      this.save();
    } finally { this.running = false; }
  }
}
