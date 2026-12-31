// Abo-Anzeige am echten Server: eine geweckte Sitzung mit frisch geschriebenem Verlauf drückt sie nicht auf ihren alten Stand
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { appServer } from "./helpers/app.ts";

let home1 = "";
const t = appServer({ kinds: ["claude"], before(home) { home1 = home; } });
beforeAll(() => t.start(), 30000);
afterAll(() => t.stop());

test("geweckte Sitzung mit altem Stand: Anzeige bleibt, auch in der Datei für den Neustart", async () => {
  const dir = join(home1, ".claude", "projects", "-x"), reset = Math.floor(Date.now() / 1000) + 86400;
  mkdirSync(dir, { recursive: true });
  const say = async (s: string, pct: number) => {
    const tp = join(dir, s + ".jsonl"); writeFileSync(tp, "{}\n");
    writeFileSync(join(home1, "state", "usage.json"), JSON.stringify({ at: Math.floor(Date.now() / 1000), tp, rate_limits: { seven_day: { used_percentage: pct, resets_at: reset } } }));
    await Bun.sleep(30);
    return (await t.api("GET", "/api/state")).body.usage.week.pct;
  };
  expect(await say("aktiv", 80)).toBe(80);
  expect(await say("geweckt", 61)).toBe(80);
  expect(await say("geweckt", 81)).toBe(81);
  expect(JSON.parse(readFileSync(join(home1, "state", "usage-good.json"), "utf8")).good.week.pct).toBe(81);
}, 20000);

test("Zustand nennt den Speicherplatz der Root-Partition", async () => {
  const { disk } = (await t.api("GET", "/api/state")).body;
  expect(disk.pct).toBeGreaterThan(0);
  expect(disk.pct).toBeLessThanOrEqual(100);
  expect(disk.free).toBeGreaterThanOrEqual(0);
}, 20000);
