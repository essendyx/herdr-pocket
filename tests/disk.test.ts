import { test, expect } from "bun:test";
import { rootDisk } from "../server/disk.ts";
import { runCmd } from "../server/proc.ts";

const GiB = 2 ** 30 / 4096;
const fs = (blocks: number, bfree: number, bavail: number) => () => ({ blocks: blocks * GiB, bfree: bfree * GiB, bavail: bavail * GiB, bsize: 4096 });

test("rootDisk: rechnet wie df, reservierter Platz zählt nicht als frei, beides aufgerundet", () => {
  // 100 GiB, 30 frei, davon 5 für root: 70 / 95 = 73,7 %
  expect(rootDisk(fs(100, 30, 25))).toEqual({ pct: 74, used: 70, free: 25, total: 100 });
  expect(rootDisk(fs(100, 30, 24.2))!.free).toBe(25);
  expect(rootDisk(fs(154, 8.93, 8.93))).toEqual({ pct: 95, used: 146, free: 9, total: 154 });
  expect(rootDisk(fs(154, 8.81, 8.81))!.free).toBe(8.9);
  expect(rootDisk(fs(154, 9.97, 9.97))!.free).toBe(10);
  expect(rootDisk(fs(100, 5, 0))).toEqual({ pct: 100, used: 95, free: 0, total: 100 });
});

test("rootDisk: Fehler und unbrauchbare Werte ergeben null", () => {
  expect(rootDisk(() => { throw new Error("EACCES"); })).toBeNull();
  expect(rootDisk(fs(0, 0, 0))).toBeNull();
  expect(rootDisk(() => ({ blocks: NaN, bfree: 0, bavail: 0, bsize: 4096 }))).toBeNull();
});

test("rootDisk: echte Werte passen zu df /", async () => {
  // -P -k gibt es unter Linux und macOS; 1 Punkt Spielraum, weil andere Prozesse gleichzeitig schreiben
  const r = await runCmd(["df", "-Pk", "/"], { timeoutMs: 10_000 });
  const c = r.out.trim().split("\n").pop()!.trim().split(/\s+/), d = rootDisk()!;
  if (process.platform === "linux") expect(Math.abs(d.pct - parseInt(c[4]))).toBeLessThanOrEqual(1);
  expect(Math.abs(d.free - Number(c[3]) / 2 ** 20)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(d.used - Number(c[2]) / 2 ** 20)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(d.total - Number(c[1]) / 2 ** 20)).toBeLessThanOrEqual(1);
});
