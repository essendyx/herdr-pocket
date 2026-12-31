// Speicherplatz-Warnung (server/diskalert.ts, routes/diskalert.ts): Einstellungen, Auslösen, Wiederholen, Test, Schnittstelle
import { expect, test } from "bun:test";
import { cleanDiskAlert, cleanDiskState, DiskAlarm, diskMsg, mergeDiskAlert, RETRY_MS, type DiskAlertSettings, type DiskMsg } from "../server/diskalert.ts";
import { diskAlertRoutes } from "../server/routes/diskalert.ts";
import { PLAIN } from "../server/backup.ts";
import type { Channel } from "../server/dayreport.ts";

function setup(o: Partial<DiskAlertSettings> = {}, saved: any = {}) {
  const x = { s: { ...cleanDiskAlert({}), ...o }, pct: 50 as number | null, now: 1e9, sent: [] as [Channel, DiskMsg][], broken: new Set<Channel>(), saves: 0, full: false, log: 0 };
  const send = (c: Channel) => async (m: DiskMsg) => { if (x.broken.has(c)) throw new Error("kaputt"); x.sent.push([c, m]); };
  const disk = () => (x.pct === null ? null : { pct: x.pct, free: 8.9 });
  const alarm = new DiskAlarm({
    settings: () => x.s, state: cleanDiskState(saved), save: () => { if (x.full) throw new Error("ENOSPC"); x.saves++; }, disk, now: () => x.now, lang: () => "de",
    send: { push: send("push"), telegram: send("telegram"), email: send("email") }, log: () => { x.log++; },
  });
  const at = async (pct: number | null) => { x.pct = pct; await alarm.tick(); return x.sent.length; };
  return { x, alarm, at, disk };
}

test("Einstellungen: Vorgabe an, 90 %, Push; Kaputtes fällt zurück, Ungültiges wird abgelehnt", () => {
  const d = cleanDiskAlert({});
  expect(d).toEqual({ on: true, pct: 90, channels: ["push"], email: "", tgChat: "", waChat: "" });
  expect(cleanDiskAlert({ on: false, pct: 900, channels: "x", email: "kaputt", tgChat: "x y" })).toEqual({ ...d, on: false });
  expect(mergeDiskAlert(d, { pct: 85, channels: ["email", "telegram"], email: "a@example.com b@example.com" })).toEqual({ ...d, pct: 85, channels: ["telegram", "email"], email: "a@example.com, b@example.com" });
  for (const b of [{ pct: 49 }, { pct: 100 }, { pct: 90.5 }, { pct: "90" }, { on: 1 }, { channels: ["sms"] }, { channels: [] }, { email: "kaputt" }, { tgChat: "x y" }]) expect(() => mergeDiskAlert(d, b)).toThrow();
  expect(PLAIN).toContain("disk-alert.json");
});

test("meldet einmal über der Schwelle, erst 3 Punkte darunter wieder scharf", async () => {
  const { x, at } = setup();
  expect(await at(90)).toBe(0);
  expect(await at(91)).toBe(1);
  expect(x.sent[0][1]).toEqual({ title: "Festplatte fast voll: 91 %", body: "Noch 8,9 GB frei. Bitte bald aufräumen, bei voller Platte bleiben Agents und Updates stehen." });
  expect(await at(95)).toBe(1);
  expect(await at(88)).toBe(1);
  expect(await at(91)).toBe(1);
  expect(await at(null)).toBe(1);
  expect(await at(87)).toBe(1);
  expect(await at(92)).toBe(2);
  expect(x.log).toBe(2);
});

test("Neustart über der Schwelle meldet nicht noch einmal; ausgeschaltet kommt nichts, wieder an schon", async () => {
  expect(await setup({}, { warned: true }).at(95)).toBe(0);
  const b = setup({ on: false });
  expect(await b.at(95)).toBe(0);
  b.x.s.on = true;
  expect(await b.at(95)).toBe(1);
  b.x.s.on = false; await b.at(95); b.x.s.on = true;
  expect(await b.at(95)).toBe(2);
});

test("fehlgeschlagener Kanal: nur dieser wird wiederholt, höchstens dreimal insgesamt", async () => {
  const { x, at, alarm } = setup({ channels: ["push", "telegram"] });
  x.broken.add("telegram");
  expect(await at(95)).toBe(1);
  expect(alarm.state.last!.sent).toEqual([{ channel: "push" }, { channel: "telegram", error: "kaputt" }]);
  expect(await at(95)).toBe(1);
  x.now += RETRY_MS; x.broken.clear();
  expect(await at(95)).toBe(2);
  expect(x.sent[1][0]).toBe("telegram");
  expect(alarm.state.last!.sent).toEqual([{ channel: "push" }, { channel: "telegram" }]);
  x.now += RETRY_MS;
  expect(await at(95)).toBe(2);

  const b = setup(); b.x.broken.add("push");
  for (let i = 0; i < 3; i++) { await b.at(95); b.x.now += RETRY_MS; }
  b.x.broken.clear();
  expect(await b.at(95)).toBe(0);
});

test("volle Platte: Stand lässt sich nicht speichern, die Meldung geht trotzdem genau einmal raus", async () => {
  const { x, at } = setup(); x.full = true;
  expect(await at(100)).toBe(1);
  expect(await at(100)).toBe(1);
});

test("Texte auf Englisch", () => {
  expect(diskMsg({ pct: 91, used: 145, free: 8.9, total: 154 }, false, "en")).toEqual({ title: "Disk almost full: 91 %", body: "8.9 GB free left. Please clean up soon, agents and updates stop working on a full disk." });
  expect(diskMsg({ pct: 75, used: 115, free: 40, total: 154 }, true, "en")).toEqual({ title: "Disk space warning test", body: "Disk: 75 %. 40 GB free left." });
});

test("Schnittstelle: lesen, ändern, nicht eingerichteten Kanal ablehnen, Test warnt nicht vor", async () => {
  const { x, alarm, at, disk } = setup();
  const h = diskAlertRoutes({ alarm, settings: () => x.s, save: s => { x.s = s; }, disk, ready: c => c !== "email", devices: () => 1, sender: () => "me@example.com", tg: () => ({ on: true, groups: [], def: "" }), wa: () => ({ on: false, groups: [], def: "" }) });
  const call = async (method: string, path = "", body?: unknown) => {
    const u = new URL("http://x/api/settings/disk-alert" + path), r = await h(new Request(u, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), u);
    return { status: r!.status, body: await r!.json() as any };
  };
  expect((await call("GET")).body).toMatchObject({ on: true, pct: 90, disk: { pct: 50 }, ready: { push: true, telegram: true, email: false }, last: null });
  expect((await call("PUT", "", { channels: ["push", "telegram"], pct: 80 })).body).toMatchObject({ pct: 80, channels: ["push", "telegram"] });
  expect((await call("PUT", "", { channels: ["email"] })).status).toBe(409);
  expect((await call("PUT", "", { pct: 5 })).status).toBe(400);
  expect((await call("GET", "/test")).status).toBe(405);
  expect((await call("POST", "/test")).body.last).toMatchObject({ test: true, pct: 50, sent: [{ channel: "push" }, { channel: "telegram" }] });
  expect(await at(81)).toBe(4);
  x.pct = null;
  expect((await call("POST", "/test")).status).toBe(503);
  expect(await h(new Request("http://x/api/anderes"), new URL("http://x/api/anderes"))).toBeNull();
});
