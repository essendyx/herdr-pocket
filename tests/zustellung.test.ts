// Aufträge: Zustellung über mehrere Wege, E-Mail als Funktion aus; Freigabe mit typografischem Apostroph
import { test, expect } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { deliverAll, DeliverError, JobStore } from "../server/jobs.ts";
import { alwaysOption } from "../server/permrules.ts";

const ok = async () => {}, bad = async () => { throw new Error("kaputt"); };
const OUT = '{"result":"Fertig","total_cost_usd":0}';

test("deliverAll: ein gescheiterter Weg hält die anderen nicht auf", async () => {
  let sent = 0;
  const e: any = await deliverAll([["telegram", bad], ["mail", async () => { sent++; }], ["push", async () => { sent++; }]]).catch(x => x);
  expect(e).toBeInstanceOf(DeliverError);
  expect(e.done).toEqual(["mail", "push"]);
  expect(e.message).toBe("telegram: kaputt");
  expect(sent).toBe(2);
  expect(await deliverAll([["telegram", null], ["push", ok]])).toEqual(["push"]);
  // Push ist nur Beigabe: ohne angemeldetes Gerät kein Fehler
  expect(await deliverAll([["telegram", ok], ["push", bad]])).toEqual(["telegram"]);
});

test("Lauf mit gescheiterter Zustellung: geklappte Wege und Fehler stehen am Lauf und in der Liste", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zust-"));
  const s = new JobStore(dir, async () => ({ code: 0, out: OUT, err: "" }), () => deliverAll([["telegram", bad], ["push", ok]]));
  const j = s.upsert({ name: "A", prompt: "x", cwd: dir, cron: "0 7 * * *", model: "sonnet", effort: "medium" });
  const r = await s.run(j.id);
  expect(r).toMatchObject({ ok: true, delivered: ["push"], error: "Zustellung: telegram: kaputt" });
  expect(s.view()[0].last).toMatchObject({ ok: true, error: "Zustellung: telegram: kaputt" });
});

test("E-Mail in den Funktionen aus: der Agent bekommt keinen Mailauftrag, die Adresse bleibt gespeichert", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zust-")), prompts: string[] = [];
  const s = new JobStore(dir, async cmd => { prompts.push(cmd.at(-1)!); return { code: 0, out: OUT, err: "" }; }, async () => []);
  const j = s.upsert({ name: "A", prompt: "x", cwd: dir, cron: "0 7 * * *", model: "sonnet", effort: "medium", email: "a@example.com" });
  await s.run(j.id);
  s.mailOn = () => false;
  await s.run(j.id);
  expect(prompts[0]).toContain("a@example.com");
  expect(prompts[1]).not.toContain("a@example.com");
  expect(s.get(j.id)!.email).toBe("a@example.com");
});

test("alwaysOption: gerader und typografischer Apostroph", () => {
  for (const a of ["'", "’"]) expect(alwaysOption({ kind: "permission", title: "", options: ["Yes", "Yes, and don" + a + "t ask again for: ls", "No"] } as any)).toEqual({ n: 2, scope: "persist" });
});
