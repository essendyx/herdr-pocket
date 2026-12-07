// Codex robust gegen Updates: Fragen aus dem Sitzungsprotokoll, Auffangnetz für unbekannte Ansichten
import { test, expect } from "bun:test";
import { mkdtempSync, readdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseDialog, codexWaitPanel } from "../server/prompt.ts";
import { pendingQuestion, pendingQuestionFile, codexQuestionDialog } from "../server/codexask.ts";
import { UnknownScreens } from "../server/unknownscreen.ts";
import { Actions } from "../server/actions.ts";

const F = (n: string) => Bun.file(import.meta.dir + "/fixtures/dialogs/" + n).text();
const S = (n: string) => Bun.file(import.meta.dir + "/fixtures/screens/" + n).text();
const cxQ1 = await F("cx-input-q1.txt"), cxQ2 = await F("cx-input-q2.txt"), cxNotes = await F("cx-input-notes.txt");

const ARGS = { questions: [
  { header: "Color", id: "favorite_color", question: "What is your favorite color?", options: [
    { label: "Blue (Recommended)", description: "Choose blue as your favorite color." },
    { label: "Green", description: "Choose green as your favorite color." },
    { label: "Purple", description: "Choose purple as your favorite color." }] },
  { header: "Fruit", id: "favorite_fruit", question: "What is your favorite fruit?", options: [
    { label: "Apple (Recommended)", description: "Choose apple as your favorite fruit." },
    { label: "Mango", description: "Choose mango as your favorite fruit." }] }] };
const line = (payload: unknown) => JSON.stringify({ timestamp: "2026-12-07T14:37:22.094Z", type: "response_item", payload });
const CALL = line({ type: "function_call", status: "completed", id: "fc_1", name: "request_user_input", arguments: JSON.stringify(ARGS), call_id: "call_1" });
const OUT = line({ type: "function_call_output", call_id: "call_1", output: '{"answers":{}}' });
const OTHER = line({ type: "function_call", name: "exec_command", arguments: "{}", call_id: "call_0" });

test("offene Codex-Frage im Protokoll: Aufruf ohne Antwort", () => {
  const p = pendingQuestion([OTHER, CALL].join("\n"))!;
  expect(p.callId).toBe("call_1");
  expect(p.questions.map(q => q.header)).toEqual(["Color", "Fruit"]);
  expect(p.questions[0].options[2]).toEqual({ label: "Purple", description: "Choose purple as your favorite color." });
  // beantwortet: nichts offen, auch nicht eine ältere Frage davor
  expect(pendingQuestion([CALL, OUT].join("\n"))).toBeNull();
  expect(pendingQuestion([CALL, OUT, OTHER].join("\n"))).toBeNull();
  expect(pendingQuestion("kaputt\n{\"payload\":")).toBeNull();
});

test("Protokolldatei: nur das Ende lesen, Ergebnis je Stand zwischengespeichert", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cxask-"));
  try {
    const f = join(dir, "rollout.jsonl");
    writeFileSync(f, "x".repeat(2 << 20) + "\n" + CALL + "\n");
    expect((await pendingQuestionFile(f))!.callId).toBe("call_1");
    writeFileSync(f, CALL + "\n" + OUT + "\n");
    expect(await pendingQuestionFile(f)).toBeNull();
    expect(await pendingQuestionFile(join(dir, "fehlt.jsonl"))).toBeNull();
  } finally { rmSync(dir, { recursive: true }); }
});

test("erkannter Bildschirm: Texte aus dem Protokoll, Frage-Nummer und Zeiger vom Bildschirm", () => {
  const p = pendingQuestion(CALL)!;
  const d = codexQuestionDialog(p, cxQ2, parseDialog(cxQ2))!;
  expect(d).toMatchObject({ kind: "question", title: "Fruit", question: "What is your favorite fruit?", step: 1, nav: "list", notes: true, freeText: 3,
    options: ["Apple (Recommended)", "Mango", "None of the above"] });
  expect(d.tabs).toEqual([{ label: "Color", done: true }, { label: "Fruit", done: false }]);
  expect(d.hash).toBe(parseDialog(cxQ2)!.hash);
  // offenes Notizfeld: dieselbe Frage, Zeiger auf None of the above
  expect(codexQuestionDialog(p, cxNotes, parseDialog(cxNotes))).toMatchObject({ step: 1, cursor: 3 });
});

// So könnte ein künftiges Codex die Frage zeigen: andere Kopfzeile, anderer Zeiger, Nummern mit Klammer, andere Fußzeile
const changed = cxQ1.replace("Question 1/2 (2 unanswered)", "Frage eins von zwei").replace("  › 1. Blue", "  ❯ 1) Blue")
  .replace(/^(\s+)(\d)\. /gm, "$1$2) ").replace("tab to add notes | enter to submit answer | ←/→ to navigate questions | esc to interrupt", "⏎ submit · ⇥ notes");

test("geänderte Codex-Darstellung: Bildschirm-Erkennung scheitert, das Protokoll rettet die Frage", () => {
  expect(parseDialog(changed)).toBeNull();
  const d = codexQuestionDialog(pendingQuestion(CALL)!, changed, null)!;
  expect(d).toMatchObject({ question: "What is your favorite color?", step: 0, cursor: 1, options: ["Blue (Recommended)", "Green", "Purple", "None of the above"] });
  expect(d.descs[1]).toBe("Choose green as your favorite color.");
  // Zeiger auf Option 3
  const on3 = changed.replace("❯ 1) Blue", "  1) Blue").replace("    3) Purple", "  ❯ 3) Purple");
  expect(codexQuestionDialog(pendingQuestion(CALL)!, on3, null)!.cursor).toBe(3);
});

test("ohne sichtbare Frage oder ohne erkennbaren Zeiger keine Knöpfe", () => {
  const p = pendingQuestion(CALL)!;
  expect(codexQuestionDialog(p, "› Ask Codex to do anything\n", null)).toBeNull();
  expect(codexQuestionDialog(p, changed.replace("❯ 1) Blue", "  1) Blue"), null)).toBeNull();
  // eine Freigabe auf dem Bildschirm bleibt eine Freigabe
  expect(codexQuestionDialog(p, cxQ1, { ...parseDialog(cxQ1)!, kind: "permission" })).toBeNull();
});

test("Actions.dialog nimmt bei Codex die Frage aus dem Protokoll", async () => {
  const home = mkdtempSync(join(tmpdir(), "cxhome-"));
  const old = process.env.CODEX_HOME;
  try {
    const sid = "01a250ef-df71-7fc0-aeb9-aaed8b98a837";
    const dir = join(home, "sessions/2026/12/07"); require("fs").mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "rollout-2026-12-07T15-37-07-" + sid + ".jsonl"), CALL + "\n");
    process.env.CODEX_HOME = home;
    const snap = () => ({ ok: true, spaces: [], shells: [], agents: [{ id: "w:1", kind: "codex", ws: "w", tab: "", project: "x", cwd: "/x", title: "", status: "blocked", sessionId: sid, since: 0 }] });
    const call = async (m: string) => m === "pane.read" ? { read: { text: changed } } : {};
    const a = new Actions(call as any, snap as any);
    const d = await a.dialog("w:1");
    expect(d).toMatchObject({ kind: "question", title: "Color", cursor: 1, deny: expect.any(Number) });
    // beantworten geht über denselben Dialog: vom Zeiger zwei nach unten, Enter
    const sent: any[] = [];
    const b = new Actions((async (m: string, p: any) => { if (m === "pane.read") return { read: { text: changed } }; sent.push(p.keys ?? p.text); return {}; }) as any, snap as any);
    await b.answer("w:1", d!.hash, 3);
    expect(sent).toEqual([["down", "down", "enter"]]);
  } finally { if (old === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = old; rmSync(home, { recursive: true }); }
});

test("Auffangnetz: unbekannte Auswahl mit Tastenhinweis wird zur Tasten-Karte", () => {
  const unknown = "  >_ OpenAI Codex (v0.199.0)\n\n\n  Neue Abfrage von Codex\n  Darf ich etwas Neues tun?\n\n  ◉ Ja\n  ○ Nein\n\n  enter wählen · esc abbrechen\n";
  expect(parseDialog(unknown)).toBeNull();
  expect(codexWaitPanel(unknown)).toEqual({ text: "Neue Abfrage von Codex\nDarf ich etwas Neues tun?\n\n◉ Ja\n○ Nein", footer: "enter wählen · esc abbrechen", codex: true });
});

test("Auffangnetz: normales Eingabefeld ist keine Abfrage, außer herdr meldet wartet", async () => {
  for (const n of ["screen-codex-default.txt", "screen-codex-plan.txt", "screen-codex-plan-narrow.txt"]) expect(codexWaitPanel(await S(n))).toBeNull();
  // Eingabefeld mit Text und anderer Fußzeile (z. B. künftige Tastenhinweise beim Tippen) bleibt ein Eingabefeld
  const typing = (await S("screen-codex-default.txt")).replace("› Ask Codex to do anything", "› hallo").replace(/← for agents · \? for shortcuts/, "enter to send · shift+enter newline");
  expect(codexWaitPanel(typing)).toBeNull();
  const p = codexWaitPanel(await S("screen-codex-default.txt"), true)!;
  expect(p.codex).toBe(true);
  expect(p.footer).toBe("");
});

test("unbekannte Ansicht: erst nach drei gleichen Sekunden einmal melden, Bildschirm ablegen", () => {
  const dir = mkdtempSync(join(tmpdir(), "unk-"));
  try {
    const got: string[] = [];
    const u = new UnknownScreens(dir, x => got.push(x.version + " " + x.project));
    const panel = { text: "Neue Abfrage 12s", footer: "enter · esc", codex: true };
    u.check("w:1", "proj", "0.199.0", panel, "BILDSCHIRM");
    u.check("w:1", "proj", "0.199.0", { ...panel, text: "Neue Abfrage 13s" }, "BILDSCHIRM");
    expect(got).toEqual([]);
    u.check("w:1", "proj", "0.199.0", panel, "BILDSCHIRM");
    expect(got).toEqual(["0.199.0 proj"]);
    for (let k = 0; k < 5; k++) u.check("w:1", "proj", "0.199.0", panel, "BILDSCHIRM");
    u.check("w:1", "proj", "0.199.0", null, "");
    for (let k = 0; k < 3; k++) u.check("w:1", "proj", "0.199.0", panel, "BILDSCHIRM");
    expect(got.length).toBe(1);
    const files = readdirSync(dir);
    expect(files.length).toBe(1);
    expect(files[0]).toMatch(/^codex-0\.199\.0-[0-9a-f]{12}\.txt$/);
  } finally { rmSync(dir, { recursive: true }); }
});
