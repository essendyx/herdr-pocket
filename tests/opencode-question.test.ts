import { test, expect } from "bun:test";
import { parseDialog, markOpencodeQuestion } from "../server/prompt.ts";
import { Actions } from "../server/actions.ts";
import type { Snapshot } from "../server/model.ts";

// Werkzeug "question" von opencode 1.19.5: echte Bildschirme einer eigenen Instanz mit Schein-Modell
const F = (n: string) => Bun.file(import.meta.dir + "/fixtures/dialogs/" + n).text();
const both = async (n: string) => ({ text: await F(n + ".txt"), ansi: await F(n + ".ansi") });
const dlg = async (n: string) => { const s = await both(n); return parseDialog(markOpencodeQuestion(s.text, s.ansi)); };
const LONG = "Ruhig, passt gut zu Pflanzen und zu allem anderen, was man draußen im Garten bei schönem Wetter sehen kann, auch im Winter bei Schnee";
const FARBEN = { question: "Welche Farbe magst du?", options: ["Rot (Empfohlen)", "Grün", "Blau", "Type your own answer"], descs: ["Warm und kräftig", LONG, "Kühl", ""], freeText: 4 };

test("Einzelfrage: Optionen, Beschreibungen, Freitext; die nummerierte Liste darüber stört nicht", async () => {
  expect(await dlg("oc-ask-single")).toMatchObject({ kind: "question", title: "opencode", nav: "digits", cursor: 1, ...FARBEN });
  expect((await dlg("oc-ask-single"))!.tabs).toBeUndefined();
  expect((await dlg("oc-ask-single-c3"))!.cursor).toBe(3);
  // Zeiger und offenes Textfeld machen keinen neuen Dialog
  expect((await dlg("oc-ask-single-c3"))!.hash).toBe((await dlg("oc-ask-single"))!.hash);
  expect(await dlg("oc-ask-single-edit")).toMatchObject({ ...FARBEN, editing: true, hash: (await dlg("oc-ask-single"))!.hash });
});

test("Mehrere Fragen: Reiter, Mehrfachauswahl mit Haken, Prüfseite", async () => {
  const tabs = (n: number) => ["Farbe", "Obst", "Ort"].map((label, k) => ({ label, done: k < n }));
  expect(await dlg("oc-ask-q1")).toMatchObject({ ...FARBEN, title: "Farbe", step: 0, tabs: tabs(0) });
  const m = (await dlg("oc-ask-multi"))!;
  expect(m).toMatchObject({ title: "Obst", question: "Welches Obst magst du?", step: 1, tabs: tabs(1), multi: true, options: ["Apfel", "Birne", "Kirsche", "Type your own answer"], checked: [true, false, true, false], freeText: 4 });
  const own = (await dlg("oc-ask-multi-own"))!;
  expect(own).toMatchObject({ options: ["Apfel", "Birne", "Kirsche", "Mango und Kiwi"], descs: ["Knackig", "Weich", "Klein", ""], checked: [true, false, true, true], hash: m.hash });
  expect(own.editing).toBeUndefined();
  expect(await dlg("oc-ask-review")).toMatchObject({ kind: "question", question: "Antworten prüfen und absenden", options: ["Submit answers", "Cancel"], detail: "Farbe: Grün\nObst: Apfel, Kirsche, Mango und Kiwi\nOrt: Lieber Wald", freeText: null });
});

test("Breites Fenster mit Seitenleiste und schmales mit umgebrochener Fußzeile", async () => {
  for (const n of ["oc-ask-wide.txt", "oc-ask-narrow.txt"]) expect(parseDialog(await F(n))).toMatchObject(FARBEN);
});

test("Beantwortete Frage im Verlauf ist kein Dialog", () => {
  expect(parseDialog("  ┃\n  ┃  # Questions\n  ┃\n  ┃  Welche Farbe?\n  ┃  Rot\n  ┃\n\n  ┃\n  ┃  Build · Mock Mock\n  ╹▀▀▀▀▀▀▀▀▀▀▀▀")).toBeNull();
});

const snap = (): Snapshot => ({ ok: true, spaces: [], shells: [], agents: [{ id: "w1:p1", kind: "opencode", ws: "w1", tab: "w1:t1", project: "x", cwd: "/x", title: "t", status: "blocked", sessionId: null, since: 0 }] });
async function run(n: string, act: (a: Actions, hash: string) => Promise<unknown>) {
  const s = await both(n), sent: any[] = [];
  const a = new Actions((async (m: string, p: any) => {
    if (m === "pane.read") return { read: { text: p.format === "ansi" ? s.ansi : s.text } };
    sent.push(p.text !== undefined ? [p.text, ...p.keys] : p.keys); return {};
  }) as any, snap, 0);
  await act(a, (await a.dialog("w1:p1"))!.hash);
  return sent;
}

test("Beantworten: Ziffer wählt, tab geht weiter, Prüfseite mit Enter oder Esc", async () => {
  expect(await run("oc-ask-single", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["2"]]);
  // Offenes Textfeld: erst schließen, sonst landet die Ziffer im Text
  expect(await run("oc-ask-single-edit", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["esc"], ["2"]]);
  expect(await run("oc-ask-single-edit", (a, h) => a.answer("w1:p1", h, "esc"))).toEqual([["esc"], ["esc"]]);
  expect(await run("oc-ask-multi", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["2"]]);
  expect(await run("oc-ask-multi", (a, h) => a.answer("w1:p1", h, "submit"))).toEqual([["tab"]]);
  expect(await run("oc-ask-review", (a, h) => a.answer("w1:p1", h, 1))).toEqual([["enter"]]);
  expect(await run("oc-ask-review", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["esc"]]);
  await expect(run("oc-ask-single", (a, h) => a.answer("w1:p1", h, 4))).rejects.toThrow("Eingabefeld");
});

test("Eigene Antwort: Textfeld öffnen, leeren, tippen, Enter", async () => {
  expect(await run("oc-ask-single", (a, h) => a.answerText("w1:p1", h, "Lila"))).toEqual([["4"], ["ctrl+u"], ["Lila", "enter"]]);
  // Schon angehakter eigener Text: die Ziffer nimmt erst den Haken weg, die zweite öffnet das Feld
  expect(await run("oc-ask-multi-own", (a, h) => a.answerText("w1:p1", h, "Feige"))).toEqual([["4"], ["4"], ["ctrl+u"], ["Feige", "enter"]]);
});
