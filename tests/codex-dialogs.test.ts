// Alle Interaktionen, die Codex (0.174) im Terminal anbietet, live erfasst (tests/fixtures/dialogs/cx-*.txt):
// erkennen, im Chat abbilden und mit den richtigen Tasten beantworten.
import { test, expect } from "bun:test";
import { parseDialog } from "../server/prompt.ts";
import { Actions } from "../server/actions.ts";
import type { Snapshot } from "../server/model.ts";

const F = (n: string) => Bun.file(import.meta.dir + "/fixtures/dialogs/" + n + ".txt").text();
const snap = (): Snapshot => ({ ok: true, spaces: [], shells: [], agents: [{ id: "w1:p1", kind: "codex", ws: "w1", tab: "w1:t1", project: "x", cwd: "/x", title: "t", status: "blocked", sessionId: null, since: 0 }] });
async function keysFor(name: string, run: (a: Actions, hash: string) => Promise<unknown>) {
  const text = await F(name);
  const calls: any[] = [];
  const fn = async (m: string, p: any) => { calls.push({ m, p }); return m === "pane.read" ? { read: { text } } : {}; };
  const a = new Actions(fn as any, snap, 0);
  await run(a, parseDialog(text)!.hash);
  return calls.filter(c => c.m !== "pane.read").map(c => c.m === "pane.send_keys" ? c.p.keys : { text: c.p.text, keys: c.p.keys });
}

test("Ordner-Vertrauen: Karte wie bei Claude, Ja mit Enter (Ziffer bestätigt hier nicht)", async () => {
  const d = parseDialog(await F("cx-trust"))!;
  expect(d).toMatchObject({ kind: "trust", options: ["Trust and continue", "Back to Agent Command Center"], cursor: 1, detail: "/tmp/claude-1000/s/700043978864/scratchpad/cxe2e" });
  expect(await keysFor("cx-trust", (a, h) => a.answer("w1:p1", h, 1))).toEqual([["enter"]]);
  expect(await keysFor("cx-trust", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["down", "enter"]]);
  expect(await keysFor("cx-trust", a => a.autoTrust("w1:p1").then(() => {}))).toEqual([["enter"]]);
});

test("Befehl freigeben: Frage, Begründung, Befehl; Kürzel (y) (p) (esc) fallen weg", async () => {
  const d = parseDialog(await F("cx-exec"))!;
  expect(d).toMatchObject({ kind: "permission", question: "Would you like to run the following command?", options: ["Yes, proceed", "Yes, and don't ask again for commands that start with `curl -sI https://example.com`", "No, and tell Codex what to do differently"] });
  expect(d.detail).toContain("$ curl -sI https://example.com | head -1");
  expect(d.detail).toContain("Reason: ");
  expect(d.detail).not.toContain("Running");
});

test("Dateiänderung freigeben: Diff aus dem Block darüber steht im Detail", async () => {
  const d = parseDialog(await F("cx-patch"))!;
  expect(d).toMatchObject({ kind: "permission", question: "Would you like to make the following edits?", options: ["Yes, proceed", "Yes, and don't ask again for these files", "No, and tell Codex what to do differently"] });
  expect(d.detail.split("\n").slice(0, 3)).toEqual(["Edited notiz.txt (+1 -1)", "1 -hallo", "1 +welt"]);
  expect(d.detail).toContain("Destination: /tmp/claude-1000/s/700043978864/scratchpad/cxe2e/notiz.txt");
  expect(d.detail).not.toContain("Show details");
  expect(await keysFor("cx-patch", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["down", "enter"]]);
});

test("Rechte anfordern (request_permissions): alle Kürzel weg, Nein ist die Ablehnung", async () => {
  const d = (await new Actions(async (m: string) => m === "pane.read" ? { read: { text: await F("cx-grant") } } : {}, snap).dialog("w1:p1"))!;
  expect(d).toMatchObject({ kind: "permission", question: "Would you like to grant these permissions?", options: ["Yes, grant these permissions for this turn", "Yes, grant for this turn with strict auto review", "Yes, grant these permissions for this session", "No, continue without permissions"], deny: 4 });
  expect(d.detail).toContain("Permission rule: write `/home/dennis/cx-e2e-probe`");
});

test("Plan umsetzen? wird trotz nummerierter Liste im Plan erkannt, mit Beschreibungen", async () => {
  const d = parseDialog(await F("cx-implement"))!;
  expect(d).toMatchObject({ kind: "question", question: "Implement this plan?", options: ["Yes, implement this plan", "Yes, clear context and implement", "No, stay in Plan mode"], cursor: 1 });
  expect(d.descs[0]).toBe("Switch to Default and start coding");
  expect(await keysFor("cx-implement", (a, h) => a.answer("w1:p1", h, 3))).toEqual([["down", "down", "enter"]]);
});

test("Menü /permissions: Auswahl mit Beschreibung und umgebrochenen Zeilen", async () => {
  const d = parseDialog(await F("cx-permissions"))!;
  expect(d).toMatchObject({ kind: "question", question: "Update Model Permissions", options: ["Ask for approval (current)", "Approve for me", "Full Access", "Read Only"] });
  expect(d.descs[0]).toBe("Read and edit workspace files and run commands, with approval required for internet access or edits outside the workspace");
});

test("Absenden trotz offener Fragen: Proceed / Go back mit Beschreibung", async () => {
  const d = parseDialog(await F("cx-unanswered"))!;
  expect(d).toMatchObject({ kind: "question", question: "Submit with unanswered questions?", options: ["Proceed", "Go back"], descs: ["Submit with 1 unanswered question", "Return to the first unanswered question"] });
  // Ziffer 2 bewegt hier nur den Zeiger: deshalb Pfeil und Enter
  expect(await keysFor("cx-unanswered", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["down", "enter"]]);
});

test("MCP-Werkzeug freigeben: Freigabe mit Argumenten, Optionen mit Beschreibung", async () => {
  const d = parseDialog(await F("cx-mcp-approve"))!;
  expect(d).toMatchObject({ kind: "permission", question: 'Allow the cxtest MCP server to run tool "loeschen"?', detail: "name: probe", options: ["Allow", "Allow for this session", "Always allow", "Cancel"] });
  expect(d.descs[1]).toBe("Run the tool and remember this choice for this session");
});

test("MCP-Bestätigung (leeres Formular): Frage mit Allow, Deny, Cancel", async () => {
  const d = parseDialog(await F("cx-confirm"))!;
  expect(d).toMatchObject({ kind: "question", question: "Soll der Testvorgang fortgesetzt werden?", options: ["Allow", "Deny", "Cancel"], detail: "" });
  expect(await keysFor("cx-confirm", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["down", "enter"]]);
});

test("MCP-Formular: Zahlenfeld optional, Auswahlfeld, Textfeld, Ja/Nein mit Vorgabe, optionale Notiz", async () => {
  const num = parseDialog(await F("cx-form1"))!;
  expect(num).toMatchObject({ kind: "question", title: "MCP cxtest · Enter a whole number", question: "Bitte Testdaten eingeben · Alter", input: true, freeText: 1, options: ["Eigene Antwort", "Leer lassen"], step: 0 });
  expect(num.tabs!.length).toBe(5);
  expect(await keysFor("cx-form1", (a, h) => a.answerText("w1:p1", h, "42"))).toEqual([{ text: "42", keys: ["enter"] }]);
  expect(await keysFor("cx-form1", (a, h) => a.answer("w1:p1", h, 2))).toEqual([["enter"]]);

  const pick = parseDialog(await F("cx-form2"))!;
  expect(pick).toMatchObject({ question: "Bitte Testdaten eingeben · Farbe", options: ["rot", "gruen", "blau"], freeText: null, step: 1 });
  expect(pick.input).toBeUndefined();
  expect(await keysFor("cx-form2", (a, h) => a.answer("w1:p1", h, 3))).toEqual([["down", "down", "enter"]]);

  const name = parseDialog(await F("cx-form3"))!;
  expect(name).toMatchObject({ title: "MCP cxtest", question: "Bitte Testdaten eingeben · Name · Dein Name", input: true, options: ["Eigene Antwort"] });
  // Pflichtfeld: leer abschicken gibt es nicht
  await expect(keysFor("cx-form3", (a, h) => a.answer("w1:p1", h, 2))).rejects.toThrow();

  const bool = parseDialog(await F("cx-form4"))!;
  expect(bool).toMatchObject({ options: ["True", "False"], cursor: 2 });
  expect(await keysFor("cx-form4", (a, h) => a.answer("w1:p1", h, 1))).toEqual([["up", "enter"]]);

  const note = parseDialog(await F("cx-form5"))!;
  expect(note).toMatchObject({ question: "Bitte Testdaten eingeben · Notiz (optional)", options: ["Eigene Antwort", "Leer lassen"], step: 4 });
});
