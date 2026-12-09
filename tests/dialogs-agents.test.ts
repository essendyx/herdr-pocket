import { test, expect } from "bun:test";
import { parseDialog, markOpencodeCursor, denyOption } from "../server/prompt.ts";
import { Actions } from "../server/actions.ts";
import type { Snapshot } from "../server/model.ts";

const F = (n: string) => Bun.file(import.meta.dir + "/fixtures/dialogs/" + n).text();
const cxApprove = await F("cx-approve.txt"), cxHooks = await F("cx-hooks.txt"), cxUpdate = await F("cx-update.txt");
const ocText = await F("oc-approve.txt"), ocRow = await F("oc-approve-row.ansi");

test("Codex-Freigabe: Frage, Befehl, drei Optionen ohne Tastenkürzel, Ablehnen ist Nein", () => {
  const d = parseDialog(cxApprove)!;
  expect(d.kind).toBe("permission");
  expect(d.question).toBe("Would you like to run the following command?");
  expect(d.detail).toContain("$ date");
  expect(d.options).toEqual(["Yes, proceed", "Yes, and don't ask again for commands that start with `date`", "No, and tell Codex what to do differently"]);
  expect(denyOption(d)).toBe(3);
});

test("Codex-Auswahl (Hooks, Update) wird zur Frage", () => {
  expect(parseDialog(cxHooks)).toMatchObject({ kind: "question", question: "Hooks need review", options: ["Review hooks", "Trust all and continue", "Continue without trusting (hooks won't run)"] });
  expect(parseDialog(cxUpdate)!.options[1]).toBe("Skip");
});

test("opencode-Freigabe: Knöpfe nebeneinander, Markierung aus den Farben", () => {
  expect(parseDialog(ocText)).toMatchObject({ kind: "permission", title: "opencode", detail: "$ ls -la .", options: ["Allow once", "Allow always", "Reject"], nav: "row", cursor: 1 });
  // Markierung auf "Reject" verschieben: Hintergrund tauschen
  const moved = ocRow.replace("48;2;245;167;66m Allow once", "48;2;30;30;30m Allow once").replace(/48;2;245;167;66mAllow once/, "48;2;30;30;30mAllow once").replace(/48;2;30;30;30mReject/, "48;2;245;167;66mReject");
  expect(parseDialog(markOpencodeCursor(ocText, moved))!.cursor).toBe(3);
  expect(parseDialog(markOpencodeCursor(ocText, ocRow))!.cursor).toBe(1);
});

const snap = (): Snapshot => ({ ok: true, spaces: [], shells: [], agents: [{ id: "w1:p1", kind: "opencode", ws: "w1", tab: "w1:t1", project: "x", cwd: "/x", title: "t", status: "blocked", sessionId: null, since: 0 }] });
function fake(text: string, ansi: string) {
  const calls: any[] = [];
  const fn = async (m: string, p: any) => { calls.push({ m, p }); if (m === "pane.read") return { read: { text: p.format === "ansi" ? ansi : text } }; return {}; };
  return { calls, fn };
}

test("opencode beantworten: vom markierten Knopf nach rechts zählen, dann Enter", async () => {
  const { calls, fn } = fake(ocText, ocRow);
  const a = new Actions(fn as any, snap);
  const d = (await a.dialog("w1:p1"))!;
  expect(d.deny).toBe(3);
  await a.answer("w1:p1", d.hash, 3);
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["right", "right", "enter"] } });
  await a.answer("w1:p1", d.hash, 1);
  expect(calls.at(-1).p.keys).toEqual(["enter"]);
});

const ocAlways = await F("oc-always.txt"), ocAlwaysRow = await F("oc-always-row.ansi");

test("opencode-Nachfrage nach Allow always: Confirm/Cancel, Muster im Detail, Cancel lehnt ab", () => {
  const d = parseDialog(markOpencodeCursor(ocAlways, ocAlwaysRow))!;
  expect(d).toMatchObject({ kind: "permission", title: "opencode", options: ["Confirm", "Cancel"], nav: "row", cursor: 1 });
  expect(d.detail).toContain("- /tmp/*");
  expect(denyOption(d)).toBe(2);
  const moved = ocAlwaysRow.replace(/48;2;245;167;66m/g, "48;2;1;1;1m").replace(/48;2;30;30;30mCancel/, "48;2;245;167;66mCancel");
  expect(parseDialog(markOpencodeCursor(ocAlways, moved))!.cursor).toBe(2);
});

test("opencode: Allow always in der App bestätigt die Nachfrage gleich mit", async () => {
  let screen = ocText, ansi = ocRow;
  const calls: any[] = [];
  const fn = async (m: string, p: any) => {
    calls.push({ m, p });
    if (m === "pane.read") return { read: { text: p.format === "ansi" ? ansi : screen } };
    if (m === "pane.send_keys" && p.keys.at(-1) === "enter" && screen === ocText) { screen = ocAlways; ansi = ocAlwaysRow; }
    return {};
  };
  const a = new Actions(fn as any, snap, 0);
  const d = (await a.dialog("w1:p1"))!;
  await a.answer("w1:p1", d.hash, 2);
  const keys = calls.filter(c => c.m === "pane.send_keys").map(c => c.p.keys);
  expect(keys).toEqual([["right", "enter"], ["enter"]]);
});

test("opencode: Allow once bestätigt nichts nach", async () => {
  const { calls, fn } = fake(ocText, ocRow);
  const a = new Actions(fn as any, snap, 0);
  await a.answer("w1:p1", (await a.dialog("w1:p1"))!.hash, 1);
  expect(calls.filter(c => c.m === "pane.send_keys").length).toBe(1);
});

test("Codex beantworten: Pfeiltasten vom Zeiger aus, dann Enter", async () => {
  const { calls, fn } = fake(cxApprove, "");
  const a = new Actions(fn as any, snap);
  await a.answer("w1:p1", parseDialog(cxApprove)!.hash, 1);
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["enter"] } });
  await a.answer("w1:p1", parseDialog(cxApprove)!.hash, 3);
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["down", "down", "enter"] } });
});

test("Fortsetzen: jeder Agent mit eigener Schreibweise", () => {
  expect(Actions.resumeArgs("claude", "s1")).toEqual(["--resume", "s1"]);
  expect(Actions.resumeArgs("codex", "s1")).toEqual(["resume", "s1"]);
  expect(Actions.resumeArgs("opencode", "ses_1")).toEqual(["--session", "ses_1"]);
});

const cxQ1 = await F("cx-input-q1.txt"), cxQ2 = await F("cx-input-q2.txt"), cxNotes = await F("cx-input-notes.txt"), cxPlan = await F("cx-input-plan.txt");

test("Codex-Frage (request_user_input): Frage, Optionen mit Beschreibung, None of the above als eigene Antwort", () => {
  const d = parseDialog(cxQ1)!;
  expect(d).toMatchObject({ kind: "question", question: "What is your favorite color?", options: ["Blue (Recommended)", "Green", "Purple", "None of the above"], freeText: 4, cursor: 1, notes: true, step: 0 });
  expect(d.descs[1]).toBe("Choose green as your favorite color.");
  expect(d.tabs!.length).toBe(2);
  expect(parseDialog(cxQ2)).toMatchObject({ question: "What is your favorite fruit?", options: ["Apple (Recommended)", "Mango", "None of the above"], step: 1 });
  // Offenes Notizfeld: dieselbe Frage, Cursor auf None of the above
  const n = parseDialog(cxNotes)!;
  expect(n).toMatchObject({ options: ["Apple (Recommended)", "Mango", "None of the above"], cursor: 3 });
  expect(n.hash).toBe(parseDialog(cxQ2)!.hash);
});

test("Codex-Frage unter einem Plan mit eigener Liste: umgebrochene Beschreibung", () => {
  const d = parseDialog(cxPlan)!;
  expect(d.question).toBe("Wie sollen die geplanten Dienste grundsätzlich betrieben werden?");
  expect(d.options).toEqual(["Lokal bevorzugt (Recommended)", "Hybrid", "Cloud bevorzugt", "None of the above"]);
  expect(d.descs[0]).toBe("Dienste auf deiner Infrastruktur betreiben; externe Angebote nur, wenn sinnvoll oder ausdrücklich gewünscht.");
  expect(d.tabs!.length).toBe(3);
});

test("Codex-Frage beantworten: Pfeile und Enter; eigener Text über Pfeile, Tab, tippen, Enter", async () => {
  const { calls, fn } = fake(cxQ1, "");
  const a = new Actions(fn as any, snap);
  (a as any).waitMs = 0;
  const h = parseDialog(cxQ1)!.hash;
  await a.answer("w1:p1", h, 2);
  expect(calls.at(-1)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["down", "enter"] } });
  await a.answerText("w1:p1", h, "Türkis");
  expect(calls.at(-2)).toEqual({ m: "pane.send_keys", p: { pane_id: "w1:p1", keys: ["down", "down", "down", "tab"] } });
  expect(calls.at(-1)).toEqual({ m: "pane.send_input", p: { pane_id: "w1:p1", text: "Türkis", keys: ["enter"] } });
});
