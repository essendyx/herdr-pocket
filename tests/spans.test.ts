// Eingesetzte Variablen im Prompt: die Stellen entstehen beim Zusammensetzen (server/spans.ts)
import { test, expect } from "bun:test";
import { cleanSpans, joinMarked, mark, Marked, shift, tpl, v, MAX_SPANS } from "../server/spans.ts";
import { fillOpt } from "../server/optprompts.ts";
import { askParts } from "../server/promptlog.ts";

const cut = (m: { text: string; vars?: { n: string; a: number; b: number }[] }) => (m.vars || []).map(s => [s.n, m.text.slice(s.a, s.b)]);

test("mark, tpl und joinMarked merken sich, wo welcher Wert steht", () => {
  const m = mark("Projekt ", v("projekt", "Größe 😀"), ", ", tpl`Ordner ${v("ordner", "/a")} und ${"fest"}`, null, false, v("leer", ""));
  expect(m.text).toBe("Projekt Größe 😀, Ordner /a und fest");
  expect(cut(m)).toEqual([["projekt", "Größe 😀"], ["ordner", "/a"]]);
  const j = joinMarked([m, "x", mark(v("ende", 7))], "\n");
  expect(j.text).toBe(m.text + "\nx\n7");
  expect(cut(j)).toEqual([["projekt", "Größe 😀"], ["ordner", "/a"], ["ende", "7"]]);
});

test("Ein Wert, der wie ein anderer Teil des Textes aussieht, wird nur dort markiert, wo er eingesetzt wurde", () => {
  const m = fillOpt("ab {{nachricht}} ab {{verlauf}} {{unbekannt}}", { nachricht: "ab {{verlauf}}", verlauf: "ab" });
  expect(m.text).toBe("ab ab {{verlauf}} ab ab {{unbekannt}}");
  expect(m.vars).toEqual([{ n: "nachricht", a: 3, b: 17 }, { n: "verlauf", a: 21, b: 23 }]);
});

test("Bei Agents ohne eigenen Systemprompt stimmen die Stellen auch im zusammengefügten Text", () => {
  const s = mark("S ", v("ordner", "/x")), u = mark("N ", v("nachricht", "hallo"));
  for (const p of ["codex", "opencode", "agy"]) {
    const parts = askParts(p, s.text, u.text, { system: s.vars, user: u.vars });
    expect(parts).toHaveLength(1);
    expect(parts[0].text).toBe("S /x\n\nN hallo");
    expect(cut(parts[0])).toEqual([["ordner", "/x"], ["nachricht", "hallo"]]);
  }
  expect(askParts("claude", s.text, u.text, { user: u.vars }).map(p => p.k)).toEqual(["system", "user"]);
});

test("Angaben von außen: nur gültige Stellen ohne Überschneidung, verschoben beim Kürzen vorne", () => {
  const ok = [{ n: "bild 1", a: 2, b: 5 }];
  expect(cleanSpans(ok, "0123456")).toEqual(ok);
  expect(cleanSpans([{ n: "bild 1", a: 4, b: 7 }], "0123456", -2)).toEqual(ok);
  expect(cleanSpans([{ n: "a", a: 0, b: 4 }, { n: "b", a: 3, b: 6 }, { n: "c", a: 4, b: 99 }], "0123456")).toEqual([{ n: "a", a: 0, b: 4 }, { n: "c", a: 4, b: 7 }]);
  for (const x of [null, "x", {}, [null], [{ n: 1, a: 0, b: 1 }], [{ n: " ", a: 0, b: 1 }], [{ n: "a", a: 0.5, b: 1 }], [{ n: "a", a: 3, b: 3 }], [{ n: "a", a: 50, b: 60 }]]) expect(cleanSpans(x, "0123456")).toEqual([]);
  expect(cleanSpans(Array.from({ length: MAX_SPANS + 5 }, (_, i) => ({ n: "a", a: i, b: i + 1 })), "x".repeat(2000))).toHaveLength(MAX_SPANS);
  expect(shift(undefined, 3)).toEqual([]);
  expect(String(new Marked("t"))).toBe("t");
});
