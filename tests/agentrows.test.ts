// Zeilen 2 und 3 der Agent-Liste (server/agentrows.ts): prüfen, Vorgaben, alte Werte
import { test, expect } from "bun:test";
import { cleanRows, ROWS_DEFAULT, rowsOf } from "../server/agentrows.ts";

test("ohne Angabe bleibt es, wie es war", () => {
  expect(cleanRows(undefined, undefined)).toBeUndefined();
  expect(cleanRows("quatsch", undefined)).toBeUndefined();
  const cur = rowsOf({ three: [["plan"], ["model"]] });
  expect(cleanRows(undefined, cur)).toEqual(cur);
  expect(cleanRows({ three: "alles" }, cur)).toEqual(cur);
});
test("Unbekanntes weglassen, feste Reihenfolge, jeder Baustein steht nur einmal", () => {
  expect(cleanRows({ three: [["plan", "title", "x"], ["plan", "model", "model"]] }, undefined)!.three).toEqual([["title", "plan"], ["model"]]);
  expect(cleanRows({ three: [["title"]] }, undefined)).toEqual(ROWS_DEFAULT);
});
test("früher ein- oder zweizeilig gespeichert: wird dreizeilig, die Bausteine der drei Zeilen bleiben", () => {
  const three = [["title"], ["model", "branch"]];
  for (const lines of [1, 2, 3]) {
    const old = { lines, two: ["model"], three };
    expect(rowsOf(old)).toEqual({ lines: 3, two: [], three } as any);
    expect(cleanRows(undefined, old)).toEqual({ lines: 3, two: [], three } as any);
  }
});
test("unlesbare gespeicherte Werte ergeben die Vorgabe", () => {
  for (const v of [null, undefined, 1, "2", [], {}, { lines: 1 }, { lines: 2, two: ["model"] }, { three: null }, { three: [1, 2] }, { three: [["title"], null] }]) expect(rowsOf(v)).toEqual(ROWS_DEFAULT);
});
