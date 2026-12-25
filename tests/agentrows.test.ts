// Zeilen je Agent in der Seitenleiste (server/agentrows.ts): prüfen und Vorgaben
import { test, expect } from "bun:test";
import { cleanRows, ROWS_DEFAULT } from "../server/agentrows.ts";

test("ohne Angabe bleibt es, wie es war (nicht gesetzt heißt einzeilig)", () => {
  expect(cleanRows(undefined, undefined)).toBeUndefined();
  expect(cleanRows("quatsch", undefined)).toBeUndefined();
  expect(ROWS_DEFAULT.lines).toBe(1);
  const cur = { ...ROWS_DEFAULT, lines: 3 as const };
  expect(cleanRows(undefined, cur)).toEqual(cur);
});
test("gültige Werte übernehmen, Unbekanntes weglassen, feste Reihenfolge", () => {
  expect(cleanRows({ lines: 2 }, undefined)).toEqual({ ...ROWS_DEFAULT, lines: 2 });
  expect(cleanRows({ lines: 2, two: ["branch", "x", "model", "model"] }, undefined)!.two).toEqual(["model", "branch"]);
  expect(cleanRows({ lines: 7, two: "alles" }, { ...ROWS_DEFAULT, lines: 2 })).toEqual({ ...ROWS_DEFAULT, lines: 2 });
  expect(cleanRows({ two: [] }, undefined)!.two).toEqual([]);
});
test("drei Zeilen: jeder Baustein steht nur einmal", () => {
  expect(cleanRows({ three: [["title", "plan"], ["plan", "model"]] }, undefined)!.three).toEqual([["title", "plan"], ["model"]]);
  expect(cleanRows({ three: [["title"]] }, undefined)!.three).toEqual(ROWS_DEFAULT.three);
});
