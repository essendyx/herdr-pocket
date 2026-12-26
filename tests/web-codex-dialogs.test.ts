// Codex-Dialoge im Chat: jede live erfasste Codex-Ansicht (tests/fixtures/dialogs/cx-*.txt) wird als Karte gezeigt,
// Antippen schickt die Option, eigener Text geht als Antwort an die Frage.
import { test, expect } from "bun:test";
import { boot, calls, STATE, useWebServer } from "./helpers/web.ts";
import { parseDialog, denyOption } from "../server/prompt.ts";

useWebServer();
const F = async (n: string) => { const d = parseDialog(await Bun.file(import.meta.dir + "/fixtures/dialogs/" + n + ".txt").text())!; return { ...d, deny: denyOption(d) }; };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

async function openWith(dialog: any) {
  const a: any = STATE.agents[0], old = { dialog: a.dialog, kind: a.kind };
  a.dialog = dialog; a.kind = "codex";
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await wait(120);
  const done = async () => { a.dialog = old.dialog; a.kind = old.kind; await w.happyDOM.abort(); w.close(); };
  return { w, d, done, card: () => d.querySelector(".feed .perm") as any };
}
async function click(d: any, sel: string) {
  // Neue Dialoge sind kurz gegen versehentliches Tippen gesperrt
  await wait(900);
  calls.length = 0;
  d.querySelector(sel).click();
  await wait(50);
  return calls.find(c => c.p.endsWith("/answer"))?.body;
}
async function send(d: any, text: string) {
  await wait(900);
  (d.getElementById("msg") as any).value = text;
  calls.length = 0;
  d.querySelector("[data-send]").click();
  await wait(60);
  return calls.find(c => c.p.endsWith("/answer"))?.body;
}

test("Codex-Frage: Frage, Fortschritt, Optionen mit Beschreibung, None of the above wird zur eigenen Antwort", async () => {
  const dlg = await F("cx-input-plan");
  const { d, done, card } = await openWith(dlg);
  try {
    const t = card().textContent;
    expect(t).toContain("Wie sollen die geplanten Dienste grundsätzlich betrieben werden?");
    expect(t).toContain("Frage 1 von 3");
    expect(t).toContain("Lokal bevorzugt (Recommended)");
    expect(t).toContain("oder ausdrücklich gewünscht.");
    expect(t).not.toContain("None of the above");
    expect(t).toContain("eigene Antwort");
    expect(await click(d, '.feed .perm button[data-opt="2"]')).toEqual({ hash: dlg.hash, option: 2 });
    expect(await send(d, "Nur lokal, bitte")).toEqual({ hash: dlg.hash, text: "Nur lokal, bitte" });
  } finally { await done(); }
});

test("Codex-Freigaben (Befehl, Datei, Rechte, MCP-Werkzeug): Karte mit Detail, Optionen mit Beschreibung", async () => {
  for (const [n, q, det] of [["cx-exec", "Would you like to run the following command?", "$ curl -sI https://example.com | head -1"],
    ["cx-patch", "Would you like to make the following edits?", "1 +welt"],
    ["cx-grant", "Would you like to grant these permissions?", "Permission rule: write"],
    ["cx-mcp-approve", 'Allow the cxtest MCP server to run tool "loeschen"?', "name: probe"]]) {
    const dlg = await F(n);
    const { d, done, card } = await openWith(dlg);
    try {
      expect(card().textContent).toContain(q);
      expect(card().querySelector("code").textContent).toContain(det);
      expect(card().querySelectorAll("button[data-opt]").length).toBe(dlg.options.length);
      if (n === "cx-mcp-approve") expect(card().textContent).toContain("Run the tool and remember this choice for this session");
      const last = dlg.options.length;
      expect(await click(d, '.feed .perm button[data-opt="' + last + '"]')).toEqual({ hash: dlg.hash, option: last });
    } finally { await done(); }
  }
}, 20000);

test("Codex-Auswahl (Plan umsetzen, /permissions, offene Fragen, MCP-Bestätigung): als Frage mit Beschreibungen", async () => {
  for (const [n, q, desc] of [["cx-implement", "Implement this plan?", "Switch to Default and start coding"],
    ["cx-permissions", "Update Model Permissions", "Only ask for actions detected as potentially unsafe"],
    ["cx-unanswered", "Submit with unanswered questions?", "Return to the first unanswered question"],
    ["cx-confirm", "Soll der Testvorgang fortgesetzt werden?", "Decline this request and continue"]]) {
    const dlg = await F(n);
    const { d, done, card } = await openWith(dlg);
    try {
      expect(card().classList.contains("ask-q")).toBe(true);
      expect(card().textContent).toContain(q);
      expect(card().textContent).toContain(desc);
      expect(card().querySelectorAll("button[data-opt]").length).toBe(dlg.options.length);
      expect(await click(d, '.feed .perm button[data-opt="1"]')).toEqual({ hash: dlg.hash, option: 1 });
    } finally { await done(); }
  }
}, 20000);

test("Codex-Ordner-Vertrauen: Ja ist Option 1, Nein Option 2", async () => {
  const dlg = await F("cx-trust");
  const { d, done, card } = await openWith(dlg);
  try {
    expect(card().textContent).toContain("Diesem Ordner vertrauen?");
    expect(card().textContent).toContain("Codex darf");
    expect(await click(d, ".feed .perm.trust button.primary")).toEqual({ hash: dlg.hash, option: 1 });
    expect(await click(d, ".feed .perm.trust button:not(.primary)")).toEqual({ hash: dlg.hash, option: 2 });
  } finally { await done(); }
});

test("MCP-Formular: Textfeld ohne Knopf außer Leer lassen, Eingabe geht als Antwort; Auswahlfeld mit Knöpfen", async () => {
  const num = await F("cx-form1");
  let o = await openWith(num);
  try {
    const t = o.card().textContent;
    expect(t).toContain("Bitte Testdaten eingeben · Alter");
    expect(t).toContain("Enter a whole number");
    expect(t).toContain("Frage 1 von 5");
    expect(t).toContain("Antwort unten ins Eingabefeld");
    expect([...o.card().querySelectorAll("button[data-opt]")].map((b: any) => b.dataset.opt)).toEqual(["2"]);
    expect((o.d.getElementById("msg") as any).placeholder).toBe("Eigene Antwort");
    expect(await send(o.d, "42")).toEqual({ hash: num.hash, text: "42" });
    expect(await click(o.d, '.feed .perm button[data-opt="2"]')).toEqual({ hash: num.hash, option: 2 });
  } finally { await o.done(); }
  const name = await F("cx-form3");
  o = await openWith(name);
  try { expect(o.card().querySelectorAll("button[data-opt]").length).toBe(0); } finally { await o.done(); }
  const pick = await F("cx-form2");
  o = await openWith(pick);
  try {
    expect([...o.card().querySelectorAll("button[data-opt]")].map((b: any) => b.textContent)).toEqual(["1rot", "2gruen", "3blau"]);
    expect(o.card().textContent).not.toContain("eigene Antwort");
  } finally { await o.done(); }
});

// Für die Sichtprüfung im Browser: alle Karten als eine Seite mit dem echten CSS
test("Karten-Galerie schreiben", async () => {
  const out = process.env.CX_GALLERY;
  if (!out) return;
  const parts: string[] = [];
  for (const n of ["cx-input-plan", "cx-exec", "cx-patch", "cx-grant", "cx-mcp-approve", "cx-implement", "cx-permissions", "cx-unanswered", "cx-confirm", "cx-trust", "cx-form1", "cx-form2", "cx-form3", "cx-form4", "cx-form5", "cx-input-notes"]) {
    const o = await openWith(await F(n));
    try { parts.push('<h3 style="font:12px monospace;margin:18px 0 4px">' + n + "</h3>" + o.card().outerHTML); } finally { await o.done(); }
  }
  const css = await Bun.file(import.meta.dir + "/../web/app.css").text();
  await Bun.write(out, '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + css + '</style><body><div class="feed" style="max-width:420px;margin:auto;padding:12px">' + parts.join("") + "</div></body>");
}, 60_000);
