// Erkennt einen Freigabe-Dialog von Claude Code im sichtbaren Bildschirmtext.
import { createHash } from "crypto";

// kind: "permission" = Freigabe (Bash, Write ...), "question" = Auswahlfrage von Claude (AskUserQuestion)
// descs: Beschreibung je Option (nur bei Fragen), freeText: Nummer der Option "Type something." oder null
// "trust" = Ordner-Vertrauen beim ersten Start in einem Ordner: Optionen ohne Nummern, Auswahl per Pfeiltasten ab cursor
export type Dialog = { hash: string; kind: "permission" | "question" | "trust"; title: string; question: string; detail: string; options: string[]; descs: string[]; freeText: number | null; cursor?: number; tabs?: { label: string; done: boolean }[]; step?: number; autoBlock?: number;
  // Mehrfachauswahl (multiSelect): Ziffern schalten Kästchen um, "Submit" (bei Teilfragen "Next") steht ohne Nummer hinter Option submitAt.
  // cursor: Option mit ❯, 0 = auf "Submit"
  multi?: boolean; checked?: boolean[]; submitAt?: number;
  // behind: Claude hat die Ansicht hochgescrollt ("Waiting for your answer (ctrl+End) ↓"), die erste Taste würde nur zurückscrollen
  behind?: boolean;
  // nav "row": Optionen nebeneinander (opencode), Auswahl mit links/rechts ab cursor (läuft im Kreis), dann Enter
  // "list": Codex, vom Zeiger › aus mit Pfeiltasten zur Option, dann Enter (Ziffern wirken je nach Fenster unterschiedlich)
  // "digits": opencode-Frage, Ziffern wählen direkt bzw. schalten um, tab geht zur nächsten Frage
  nav?: "row" | "list" | "digits";
  // editing: opencode-Frage, das leere Textfeld der eigenen Antwort ist offen (Ziffern landeten im Text)
  editing?: boolean;
  // input: Codex-Formularfeld ohne Auswahl, die Antwort wird getippt (Option freeText ist nur Platzhalter)
  input?: boolean;
  // notes: Codex-Frage (request_user_input), eigener Text geht als Notiz an die Option freeText (Pfeile, Tab, tippen, Enter)
  notes?: boolean };

const OPTION = /^\s*(?:❯\s*)?(\d+)\.\s+(.*\S)\s*$/;
const RULE = /^\s*[─━]{10,}\s*$/;
const DASHED = /^\s*╌{10,}\s*$/;
// Claude Code bis 2.1.340: "Esc to cancel · Tab to amend", ab 2.1.341 klein und am Ende: "tab to amend · … · esc to cancel".
// Nicht Codex' "Press enter to confirm or esc to cancel", das liest parseCodexDialog.
const FOOTER = /Esc to cancel|(?:^|·)\s*esc to cancel\b/;
// Ab 2.1.346 klein, bei Mehrfachauswahl "space to toggle", in der Freitext-Zeile "enter to submit"; Freigaben haben kein "to navigate"
const QFOOTER = /Enter to select|↑\/↓ to navigate|space to toggle/i;
const REVIEW = /^\s*Review your answers\s*$/;
const TABS = /^\s*←.*Submit.*→\s*$/;
// Kopfzeile der Fragen ab Claude Code 2.1.346: "Ask · Titel" bei einer Frage, sonst Reiter "Ask  Farbe ✔   Tier   Submit"
// (beantwortete mit ✔, der aktuelle nur invers hinterlegt). Der Fragetext steht manchmal hinter einem Randstrich "│".
const ASK_ONE = /^\s*Ask · (.+?)\s*$/;
export const ASK_TABS = /^\s*Ask\s{2,}\S.*\s{2,}▸?Submit\s*$/;
const FREE = /^Type something(?: else)?\.?$/i;
const BOX = /^\[([ ✔✓x×])\]\s+/;
const SUBMIT_ROW = /^\s*(❯\s*)?(Submit|Next)\s*$/;
// Countdown bei unbeaufsichtigten Sitzungen, ändert sich jede Sekunde und darf den Dialog deshalb nicht verändern
const AUTOBLOCK = /automatically (?:block|deny|reject)s? this request in (\d+):(\d\d)/i;
// Scroll-Hinweis bei langen Dialogen ("↑ 83 more lines"), eigene Zeile oder am Zeilenende
const SCROLLHINT = /\s*[↑↓]\s*\d+ more lines?\s*$/;
// Neue Ausgabe während einer offenen Frage: Claude scrollt die Ansicht, die Fußzeile fehlt dann
const BEHIND = /\s*Waiting for your answer \(ctrl\+End\) ↓\s*/;

// Ordner-Vertrauen: "Accessing workspace:", Pfad, zwei Optionen ohne Nummern, "Enter to confirm".
// Neuere Claude-Code-Versionen: "Yes, I trust this folder and its repository", dazu Hinweise auf das ganze Repository und
// vorab erlaubte Werkzeuge aus .claude/settings.local.json. Die stehen als Beschreibung an der Ja-Option.
// Ab 2.1.358 kürzer: "Trust this folder?" bzw. "Trust this repository?" (dann mit dem Pfad des Repos), Pfad, Optionen;
// in schmalen Fenstern bricht der Pfad um, jede Zeile mit "│" davor.
export const TRUST_YES = /^Yes, I trust this (?:folder|repository)\b.*$|^Trust and continue$/;
const TRUST_HEAD = /^(?:Accessing workspace:|Trust this (folder|repository)\?)$/;
function parseTrust(lines: string[]): Dialog | null {
  const head = lines.findLastIndex(l => TRUST_HEAD.test(l.trim()));
  if (head < 0) return null;
  const what = TRUST_HEAD.exec(lines[head].trim())![1], repo = what === "repository";
  const foot = lines.findIndex((l, k) => k > head && /Enter to confirm/i.test(l));
  if (foot < 0) return null;
  // Die echte Abfrage steht ganz unten. Folgt noch etwas (Eingabefeld), ist es nur ihr Text in einer Antwort
  if (what && lines.slice(foot + 1).some(l => l.trim())) return null;
  const body = lines.slice(head + 1, foot).map(l => l.trim());
  const yes = body.findIndex(l => /^(❯\s*)?Yes, I trust this (?:folder|repository)\b/.test(l));
  if (yes < 1 || !/^(❯\s*)?No, exit$/.test(body[yes - 1])) return null;
  const opts = [body[yes - 1], body[yes]];
  const options = opts.map(o => o.replace(/^❯\s*/, ""));
  const cursor = opts[1].startsWith("❯") ? 2 : 1;
  const wrapped = body.filter(l => l.startsWith("│")).map(l => l.replace(/^│\s?/, "")).join("");
  const detail = body.find(l => l.startsWith("/")) || (wrapped.startsWith("/") ? wrapped : "");
  const notes: string[] = [];
  if (repo && detail) notes.push("Trusts the whole repository " + detail);
  const pre = body.findIndex(l => /pre-approves \d+ tool permissions?/i.test(l));
  if (pre >= 0) {
    // Liste der Werkzeuge: Zeilen nach dem Hinweis bis "These will apply without asking"
    const tools: string[] = [];
    for (let k = pre + 1; k < yes - 1 && body[k] && !/^These will apply/i.test(body[k]); k++) tools.push(body[k]);
    notes.push(body[pre].replace(/^⚠\s*/, "").replace(/:$/, "") + (tools.length ? ": " + tools.join(" ") : ""));
  }
  const rk = body.findIndex(l => /^This folder is part of the repository at:?$/i.test(l));
  if (rk >= 0 && body[rk + 1]?.startsWith("/")) notes.push("Trusts the whole repository " + body[rk + 1]);
  const hash = createHash("sha256").update(["trust", detail, options.join("|")].join("\n")).digest("hex").slice(0, 16);
  return { hash, kind: "trust", title: "", question: "Diesem Ordner vertrauen?", detail, options, descs: ["", notes.join(". ")], freeText: null, cursor };
}

// Ab 2.1.346: Reiter "Ask  Farbe ✔   Tier   Submit", der aktuelle ist invers (SGR 7)
function markAskTab(text: string, ansi: string): string {
  const row = ansi.split("\n").find(l => ASK_TABS.test(l.replace(ESC_SEQ, "").replace(/\r$/, "")));
  if (!row) return text;
  const seg = row.match(/\x1b\[(?:[0-9;]*;)?7(?:;[0-9;]*)?m(?:\x1b\[[0-9;]*m)*([^\x1b]*)/)?.[1].trim();
  if (!seg) return text;
  return text.split("\n").map(l => {
    if (!ASK_TABS.test(l) || l.includes("▸")) return l;
    const parts = l.split(/(\s{2,})/);
    const k = parts.findIndex((x, i) => i > 0 && x.trim() === seg);
    if (k < 0) return l;
    parts[k] = "▸" + parts[k];
    return parts.join("");
  }).join("\n");
}

// Reiterzeile bei Teilfragen: welcher Reiter dran ist, zeigt das Terminal nur mit Hintergrundfarbe.
// Aus der ANSI-Fassung den hinterlegten Reiter suchen und im reinen Text mit "▸" davor markieren.
const ESC_SEQ = /\x1b\[[0-9;?]*[A-Za-z]/g;
export function markCurrentTab(text: string, ansi: string): string {
  const row = ansi.split("\n").find(l => TABS.test(l.replace(ESC_SEQ, "").replace(/\r$/, "")));
  if (!row) return markAskTab(text, ansi);
  const seg = [...row.matchAll(/\x1b\[[0-9;]*\b48;[0-9;]*m([^\x1b]*)/g)].map(m => m[1].trim()).find(t => /^[☐☒✔✓■□]\s*\S/.test(t));
  if (!seg) return text;
  return text.split("\n").map(l => (TABS.test(l) && l.includes(seg) ? l.replace(seg, "▸" + seg) : l)).join("\n");
}

export function parseDialog(screen: string): Dialog | null {
  let autoBlock: number | undefined, scrolled = false, behind = false;
  const lines = screen.split("\n").flatMap(l => {
    if (BEHIND.test(l)) {
      behind = true;
      const rest = l.replace(BEHIND, " ");
      // Hinweis mitten in der Linie: bleibt eine Linie; hinten an einer Zeile: nur den Hinweis weg
      if (/^[\s─━]*$/.test(rest)) return rest.trim() ? ["─".repeat(20)] : [];
      l = rest.replace(/\s+$/, "");
    }
    const m = l.match(AUTOBLOCK);
    if (m) { autoBlock = Number(m[1]) * 60 + Number(m[2]); return []; }
    if (SCROLLHINT.test(l)) { scrolled = true; const rest = l.replace(SCROLLHINT, ""); return rest.trim() ? [rest] : []; }
    return [l];
  });
  const trust = parseTrust(lines);
  if (trust) return trust;
  // opencode-Frage: ebenfalls vorweg, eine nummerierte Liste in der Antwort darüber sähe sonst mit ihrer Fußzeile wie ein Codex-Dialog aus
  const ocq = parseOpencodeQuestion(lines);
  if (ocq) return ocq;
  // Codex-Frage zuerst: der Plan darüber hat oft eigene Listen mit "1.", die sonst als Claude-Dialog gelesen würden
  const cxq = parseCodexQuestion(lines);
  if (cxq) return cxq;
  // Antigravity: Fußzeile "↑/↓ Navigate · …" unter den Optionen ("> 1. Yes, run command")
  const ag = parseAgyDialog(lines);
  if (ag) return ag;
  // Letzte Option "1." suchen, von dort die Optionen einsammeln
  let first = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(OPTION);
    if (m && m[1] === "1") { first = i; break; }
  }
  if (first < 0) return parseCodexDialog(lines) ?? parseOpencodeDialog(lines);
  let footerAt = lines.findIndex((l, k) => k > first && FOOTER.test(l));
  // Bestätigungsseite nach mehreren Teilfragen: keine Fußzeile, aber "Review your answers" und die Reiterzeile mit Submit
  let review = false;
  if (footerAt < 0 && behind) footerAt = lines.length;
  else if (footerAt < 0) {
    let top0 = first - 1;
    while (top0 >= 0 && !RULE.test(lines[top0])) top0--;
    const above = lines.slice(top0 + 1, first);
    if (!above.some(l => REVIEW.test(l)) || !above.some(l => TABS.test(l))) return parseCodexDialog(lines) ?? parseOpencodeDialog(lines);
    review = true;
    footerAt = lines.length;
  }
  // Ohne Fußzeile (hochgescrollt): Frage, wenn es Kästchen oder "Type something" gibt
  const looksQuestion = behind && footerAt === lines.length && lines.slice(first).some(l => { const m = l.match(OPTION); return !!m && (BOX.test(m[2]) || FREE.test(m[2])); });
  // Kopfzeile ab 2.1.346 ("Ask · …" oder Reiter "Ask  …  Submit") macht es zur Frage, auch ohne passende Fußzeile
  let top1 = first - 1;
  while (top1 >= 0 && !RULE.test(lines[top1])) top1--;
  const askHead = lines.slice(top1 + 1, first).find(l => l.trim()) || "";
  const asked = ASK_ONE.test(askHead) || ASK_TABS.test(askHead);
  const kind: Dialog["kind"] = review || looksQuestion || asked || QFOOTER.test(lines[footerAt] || "") ? "question" : "permission";
  const options: string[] = [];
  const descs: string[] = [];
  let submitAt = 0, cursor = 0, onSubmit = false;
  for (let i = first; i < footerAt; i++) {
    const l = lines[i];
    if (kind === "question" && options.length && SUBMIT_ROW.test(l)) { submitAt = options.length; onSubmit = /❯/.test(l); continue; }
    if (/^\s*❯\s*\d+\./.test(l)) cursor = options.length + 1;
    // Bei Fragen trennt eine Linie "Type something." von "Chat about this": weiterlesen, wenn danach die nächste Nummer kommt
    if (RULE.test(l)) {
      const next = lines.slice(i + 1, footerAt).find(x => x.trim());
      const nm = next?.match(OPTION);
      if (kind === "question" && nm && Number(nm[1]) === options.length + 1) continue;
      break;
    }
    const m = l.match(OPTION);
    if (m && Number(m[1]) === options.length + 1) { options.push(m[2]); descs.push(""); }
    else if (l.trim() && options.length) {
      const k = options.length - 1;
      if (kind === "question") descs[k] = (descs[k] ? descs[k] + " " : "") + l.trim();
      else options[k] += " " + l.trim();
    }
  }
  if (options.length < 2) return parseCodexDialog(lines) ?? parseOpencodeDialog(lines);
  // Mehrfachauswahl: "[ ] Rot" / "[✔] Gruen"; der Zustand gehört nicht in den Hash, damit Umschalten keinen neuen Dialog macht
  const boxed = options.map(o => o.match(BOX));
  const multi = kind === "question" && boxed.filter(Boolean).length >= 2;
  const checked = boxed.map(b => !!b && b[1] !== " ");
  if (multi) boxed.forEach((b, k) => { if (b) options[k] = options[k].slice(b[0].length); });

  // Block über den Optionen bis zur letzten durchgezogenen Linie
  const top = top1;
  const block = lines.slice(top + 1, first).map(l => l.trim().replace(/^│\s*/, "")).filter(Boolean);
  let question = block.length ? block[block.length - 1] : "";
  // Fragen haben oben einen Reiter wie "☐ Test"
  let title = block[0] && block[0] !== question ? block[0].replace(/^▸?[☐☒✔✓■□]\s*/, "") : "";
  // Freigabe, deren letzte Zeile keine Frage ist (z. B. "Try the new fullscreen renderer?" mit Punkten darunter):
  // Frage ist die letzte Zeile mit "?"; steht sie ganz oben, gibt es keinen eigenen Titel
  let qAt = block.length - 1;
  if (kind === "permission" && !scrolled && question && !/\?\s*$/.test(question)) {
    const k = block.map(l => /\?\s*$/.test(l)).lastIndexOf(true);
    if (k >= 0) { qAt = k; question = block[k]; if (k === 0) title = ""; }
  }
  // Mehrere Teilfragen: Reiterzeile "← ☒ Codex ☐ Conda-Envs ✔ Submit →"; beantwortete sind abgehakt, die erste offene ist dran
  let tabs: { label: string; done: boolean }[] | undefined, step: number | undefined;
  if (kind === "question" && block[0] && TABS.test(block[0])) {
    const found = [...block[0].matchAll(/(▸?)([☐☒✔✓■□])\s*(.+?)(?=\s+▸?[☐☒✔✓■□]|\s*→)/g)]
      .map(m => ({ label: m[3].trim(), done: m[2] !== "☐" && m[2] !== "□", cur: !!m[1] }))
      .filter(t => t.label !== "Submit");
    tabs = found.map(({ label, done }) => ({ label, done }));
    // Der aktuelle Reiter ist nur farbig hinterlegt (markCurrentTab setzt "▸"). Ohne Markierung: der erste offene.
    // Bei Mehrfachauswahl heißt ☒ nur "schon etwas angehakt", deshalb ist die Markierung dort wichtig.
    const marked = found.findIndex(t => t.cur);
    const open = tabs.findIndex(t => !t.done);
    step = marked >= 0 ? marked : open >= 0 ? open : tabs.length - 1;
    title = tabs[step]?.label || "";
  }
  if (kind === "question" && block[0] && ASK_ONE.test(block[0])) title = block[0].match(ASK_ONE)![1];
  if (kind === "question" && block[0] && ASK_TABS.test(block[0])) {
    const found = block[0].trim().split(/\s{2,}/).slice(1).map(x => ({ label: x.replace(/^▸/, "").replace(/\s*✔$/, ""), done: /✔$/.test(x), cur: x.startsWith("▸") }));
    const submit = found.find(t => t.label === "Submit");
    const qs = found.filter(t => t !== submit);
    // Prüfseite: Reiter "Submit" ist dran bzw. "Submit answers" / "Cancel", darüber die Antworten ("Farbe:  Blau")
    if (submit?.cur || options.join("|") === "Submit answers|Cancel") {
      const hash = createHash("sha256").update(["review", block.join("\n"), options.join("|")].join("\n")).digest("hex").slice(0, 16);
      return { hash, kind, title: "", question: "Antworten prüfen und absenden", detail: block.slice(1).join("\n"), options, descs, freeText: null };
    }
    tabs = qs.map(({ label, done }) => ({ label, done }));
    const marked = qs.findIndex(t => t.cur);
    const open = tabs.findIndex(t => !t.done);
    step = marked >= 0 ? marked : open >= 0 ? open : tabs.length - 1;
    title = tabs[step]?.label || "";
  }
  // Lange Fragen bricht das Terminal um: alles unter dem Reiter gehört zur Frage
  if (kind === "question" && block.length > 1) question = block.slice(1).filter(l => !/^Tip:/.test(l)).join(" ");
  if (review) {
    // Zusammenfassung der Antworten als Detail anzeigen
    const hash = createHash("sha256").update(["review", block.join("\n"), options.join("|")].join("\n")).digest("hex").slice(0, 16);
    const detail = block.filter(l => !REVIEW.test(l) && !TABS.test(l)).join("\n");
    return { hash, kind, title: "", question: "Antworten prüfen und absenden", detail, options, descs, freeText: null };
  }
  // Detail: alles zwischen gestrichelten Linien, sonst die Zeilen zwischen Titel und Frage ohne Tipps
  const raw = lines.slice(top + 1, first);
  const dashed = raw.map((l, k) => (DASHED.test(l) ? k : -1)).filter(k => k >= 0);
  let detailLines: string[];
  if (dashed.length >= 2) {
    let inner = raw.slice(dashed[0] + 1, dashed[dashed.length - 1]).filter(l => l.trim());
    // Vollbild-Renderer (ab 2.1.341): umgebrochene Befehle stehen hinter einem Randstrich "│", der gehört nicht dazu
    if (inner.length && inner.every(l => /^\s*│/.test(l))) inner = inner.map(l => l.replace(/^\s*│/, ""));
    detailLines = inner.map(l => l.trim()).filter(Boolean);
    const before = raw.slice(0, dashed[0]).map(l => l.trim()).filter(Boolean).slice(1).filter(l => !/^Tip:/.test(l));
    detailLines = before.concat(detailLines);
  } else {
    // Weggescrollt: die erste sichtbare Zeile ist Inhalt, kein Titel
    // Ohne Titel (Frage ganz oben) gehört auch die erste Zeile zum Detail
    const from = scrolled && kind === "permission" ? 0 : 1;
    detailLines = block.filter((l, k) => k !== qAt && (k >= from || qAt === 0) && !/^Tip:/.test(l) && !DASHED.test(l));
  }
  const detail = detailLines.join("\n");
  const hash = createHash("sha256").update([kind, title, detail, question, options.join("|"), descs.join("|")].join("\n")).digest("hex").slice(0, 16);
  let fi = kind === "question" ? options.findIndex(o => FREE.test(o)) : -1;
  // Eigener Text steht schon in der Freitext-Zeile: das ist die Zeile direkt vor "Submit"
  if (fi < 0 && multi && submitAt && boxed[submitAt - 1]) fi = submitAt - 1;
  if (scrolled && kind === "permission") title = "";
  const d: Dialog = { hash, kind, title, question, detail: kind === "question" ? "" : detail, options, descs, freeText: fi >= 0 ? fi + 1 : null };
  if (tabs) { d.tabs = tabs; d.step = step; }
  if (behind) d.behind = true;
  if (multi) { d.multi = true; d.checked = checked; d.submitAt = submitAt || undefined; d.cursor = onSubmit ? 0 : cursor || 1; }
  if (autoBlock !== undefined) d.autoBlock = autoBlock;
  return d;
}

// Nummer der ablehnenden Option ("No ..."), sonst die letzte
export function denyOption(d: Dialog): number {
  const i = d.options.findIndex(o => /^No\b/i.test(o));
  return i >= 0 ? i + 1 : d.options.length;
}

// MCP-Anmeldung ("Authenticate with X"): die im Terminal umgebrochene URL wieder zusammensetzen.
// paste: Claude wartet auf die Adresse aus dem Browser (Weiterleitung auf localhost geht vom Handy aus ins Leere)
export type Auth = { server: string; url: string; paste: boolean };
export function parseAuth(screen: string): Auth | null {
  const lines = screen.split("\n");
  let h = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*Authenticate with \S/.test(lines[i])) { h = i; break; }
  if (h < 0) return null;
  const server = lines[h].trim().replace(/^Authenticate with\s+/, "");
  const u = lines.findIndex((l, k) => k > h && /^\s*https?:\/\//.test(l));
  if (u < 0) return null;
  let url = "";
  for (let k = u; k < lines.length && lines[k].trim(); k++) url += lines[k].trim();
  const rest = lines.slice(u);
  const paste = rest.some(l => /paste the URL/i.test(l)) && rest.some(l => /Enter to submit/i.test(l));
  return { server, url, paste };
}

// Offenes Menü im Terminal (z. B. /mcp, /model): erkennbar an der Fußzeile mit "Esc to …", "Enter to …" oder "to navigate".
// Liefert den Block darüber ohne Rahmen, damit der Chat ihn zeigen und mit Pfeiltasten bedienen kann.
// codex: Auffangnetz für eine unbekannte Codex-Ansicht (siehe codexWaitPanel)
// unknown: der Agent wartet, aber kein Erkenner kennt die Ansicht (typisch nach einem Agent-Update); ver: Version des Agents
// letter: Brief von Claude Code (siehe LETTER_FLIP)
export type Panel = { text: string; footer: string; codex?: boolean; unknown?: boolean; ver?: string; letter?: boolean };
// Brief von Claude Code (z. B. Jahresgruß): beginnt mit ✉ und endet mit "[ something's attached · enter to flip ]" über "esc to close"
const LETTER_FLIP = /^\s*\[.*\benter to flip\b.*\]\s*$/i;
function letterOf(block: string[]): string[] | null {
  const top = block.findLastIndex(l => l.trim() === "✉");
  if (top < 0 || !LETTER_FLIP.test(block[block.length - 1])) return null;
  const body = block.slice(top + 1, -1);
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body[body.length - 1].trim()) body.pop();
  return body.length ? body : null;
}
// "esc to interrupt" zählt nicht: das steht in der normalen Statuszeile, solange der Agent arbeitet
const PANEL_FOOT = /\b(Esc to (?!interrupt\b)\w|Enter to \w|to navigate)/i;
const SEP = /^\s*[─━▔]{10,}\s*$/;
// claude: bei Claude Code gilt außerdem jede Anzeige als Menü, die das normale Eingabefeld (❯ zwischen zwei Linien) verdrängt hat,
// z. B. /usage oder /status ohne Fußzeile. Inhalt ist dann alles unter der obersten ▔-Linie.
const TOPBAR = /^\s*▔{10,}\s*$/;
// Obere Linie des Eingabefelds: ab Claude Code 2.1.341 steht rechts der Sitzungsname ("───── mein Thema")
const BOX_TOP = /^\s*[─━]{10,}(?:\s+\S.*)?$/;
function hasPromptBox(lines: string[]): boolean {
  const tail = lines.slice(-12);
  return tail.some((l, k) => /^\s*❯/.test(l) && k > 0 && BOX_TOP.test(tail[k - 1]));
}
export function parsePanel(screen: string, claude = false): Panel | null {
  const lines = screen.split("\n").map(l => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return null;
  const footer = lines[lines.length - 1].trim();
  if (!PANEL_FOOT.test(footer)) {
    if (!claude || hasPromptBox(lines)) return null;
    // Nur mit ▔-Linie oben (so zeichnet Claude seine Vollbild-Anzeigen). Ohne sie ist es eher ein Eingabefeld, das die App
    // nicht erkennt (z. B. neue Form der Linie): dann lieber keine Karte, die das Senden sperrt.
    let top = -1;
    for (let k = lines.length - 1; k >= 0; k--) if (TOPBAR.test(lines[k])) { top = k; break; }
    if (top < 0) return null;
    const block = lines.slice(top + 1);
    while (block.length && !block[0].trim()) block.shift();
    if (!block.length) return null;
    const ind = Math.min(...block.filter(l => l.trim()).map(l => l.match(/^\s*/)![0].length));
    return { text: block.map(l => l.slice(ind)).join("\n"), footer: "" };
  }
  let i = lines.length - 2;
  while (i >= 0 && !lines[i].trim()) i--;
  if (i < 0) return null;
  let block: string[] = [];
  if (/^\s*╰/.test(lines[i])) {
    let k = i - 1;
    while (k >= 0 && !/^\s*╭/.test(lines[k])) k--;
    if (k < 0) return null;
    block = lines.slice(k + 1, i).map(l => l.replace(/^\s*│\s?/, "").replace(/\s*│\s*$/, ""));
  } else {
    let k = i;
    while (k >= 0 && i - k < 30 && !SEP.test(lines[k])) k--;
    block = lines.slice(k + 1, i + 1);
  }
  while (block.length && !block[0].trim()) block.shift();
  while (block.length && !block[block.length - 1].trim()) block.pop();
  if (!block.length) return null;
  const letter = claude ? letterOf(block) : null;
  if (letter) block = letter;
  const ind = Math.min(...block.filter(l => l.trim()).map(l => l.match(/^\s*/)![0].length));
  return { text: block.map(l => l.slice(ind).replace(/\s+$/, "")).join("\n"), footer, ...(letter ? { letter: true } : {}) };
}

// Statuszeile, solange Claude arbeitet, z. B. "* Vibing… (10m 47s · ↓ 11.2k tokens · thinking)".
// Zeigt im Chat, dass wirklich noch etwas passiert und seit wann.
export type Spinner = { secs: number | null; tokens: string; note: string };
const SPIN = /^\s*[·✢✳✶✻✽*]\s+[A-Z][\w'-]*…(?:\s+\((.*)\))?\s*$/;
export function parseSpinner(screen: string): Spinner | null {
  const lines = screen.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(SPIN);
    if (!m) continue;
    let secs: number | null = null, tokens = "", note = "";
    for (const part of (m[1] || "").split("·").map(x => x.trim()).filter(Boolean)) {
      const t = part.match(/^[↑↓]?\s*([\d.,]+k?)\s+tokens?$/);
      if (/^(\d+h\s*)?(\d+m\s*)?(\d+s)?$/.test(part)) {
        const n = (u: string) => Number(part.match(new RegExp("(\\d+)" + u))?.[1] || 0);
        secs = n("h") * 3600 + n("m") * 60 + n("s");
      } else if (t) tokens = t[1];
      else if (!/esc to interrupt/.test(part)) note = note || part;
    }
    return { secs, tokens, note };
  }
  return null;
}

// Hintergrund-Agents von Claude Code: Liste unter der Fußzeile, solange welche laufen oder gerade liefen, z. B.
//   ● main
//   ◯ general-purpose  Tests prüfen                                   7m 10s · ↓ 253.2k tokens
//   ◯ general-purpose  Schlaf eins                          stopped · 20s · ↓ 39.3k tokens
// Gezählt werden nur laufende: im letzten Feld steht die Dauer vorn, ohne Zustandswort wie "stopped".
const BG_MAIN = /^\s*[●◯]\s+main\s*$/;
const BG_RUNNING = /^(\d+[hms]\s*)+·\s*[↑↓]\s*[\d.,]+k?\s+tokens?$/;
export function parseBgAgents(screen: string): number {
  const lines = screen.split("\n");
  const i = lines.findLastIndex(l => BG_MAIN.test(l));
  if (i < 0) return 0;
  let n = 0;
  for (const l of lines.slice(i + 1)) {
    if (!/^\s*[●◯]\s/.test(l)) continue;
    const parts = l.trim().split(/\s{2,}/);
    if (parts.length >= 3 && BG_RUNNING.test(parts[parts.length - 1])) n++;
  }
  return n;
}

// Startbildschirm von Claude Code, solange noch keine Nachricht geschickt wurde:
//  ▐▛███▛█   Claude Code v2.1.330
// ▝▜██████▀  Haiku 5.5 with low effort · Claude Ultra
//  ▝▝   ▝▝   ~/src/projekt
export type Welcome = { version: string; model: string; modelId: string; effort: string | null; plan: string | null; cwd: string };
export function parseWelcome(screen: string): Welcome | null {
  const lines = screen.split("\n");
  const i = lines.findIndex(l => /Claude Code v\d/.test(l));
  if (i < 0) return null;
  const clean = (l?: string) => (l || "").replace(/^[\s▐▛█▜▝▘▀▄▌▙▟▞▚▗▖▔▁]+/, "").trim();
  const version = /Claude Code v([\d.]+)/.exec(lines[i])![1];
  const info = clean(lines[i + 1]);
  const m = /^(.+?)(?: with (\S+) effort)?(?: · (.+))?$/.exec(info);
  const model = (m?.[1] || info).trim();
  // Modellnamen beginnen mit einem Buchstaben; die Einrichtung beim ersten Start zeigt dort eine Punkt- oder Strichlinie
  if (!/^\p{L}/u.test(model)) return null;
  return { version, model, modelId: "claude-" + model.toLowerCase().replace(/\s+/g, "-").replace(/\./g, "-"), effort: m?.[2] || null, plan: m?.[3] || null, cwd: clean(lines[i + 2]) };
}

// ---------- Codex und opencode ----------
// Codex: nummerierte Optionen mit "›" als Zeiger, rechts daneben oft eine Beschreibung (zwei Leerzeichen Abstand).
// Fußzeilen: "Press enter to confirm or esc to cancel" (Freigaben), "enter select · esc back" (Plan umsetzen, /permissions),
// "enter continue · esc back" (Ordner-Vertrauen), "enter to submit | esc to cancel" (MCP-Werkzeug, MCP-Bestätigung).
// Beantwortet wird immer mit Pfeiltasten und Enter: Ziffern wählen manchmal direkt, manchmal bewegen sie nur den Zeiger.
const CX_OPT = /^(\s*(?:›\s*)?)(\d+)\.\s+(.*?)(?:\s{2,}(\S.*?))?\s*$/;
const CX_FOOT = /(press enter to confirm|esc to cancel|enter (?:confirm|continue|select)\b.*esc|enter to submit\b)/i;
const CX_KEY = /\s*\((?:[a-z]|esc)\)$/i;
const CX_PERM = /^(Would you like to|Allow the .+ to run tool|Approve app tool call)/i;
export function parseCodexDialog(lines: string[]): Dialog | null {
  let foot = -1;
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 12; i--) if (CX_FOOT.test(lines[i])) { foot = i; break; }
  if (foot < 0) return null;
  let first = -1;
  for (let i = foot - 1; i >= 0 && i >= foot - 40; i--) { const m = lines[i].match(CX_OPT); if (m && m[2] === "1") { first = i; break; } }
  if (first < 0) return null;
  const options: string[] = [], descs: string[] = [];
  let cursor = 1;
  for (let i = first; i < foot; i++) {
    const m = lines[i].match(CX_OPT);
    if (m && Number(m[2]) === options.length + 1) {
      options.push(m[3].replace(CX_KEY, "")); descs.push((m[4] || "").replace(CX_KEY, ""));
      if (m[1].includes("›")) cursor = options.length;
    } else if (lines[i].trim() && options.length) {
      const k = options.length - 1;
      // Umbruch: eingerückt unter der Beschreibung gehört er zur Beschreibung, sonst zur Option
      if (descs[k]) descs[k] += " " + lines[i].trim(); else options[k] += " " + lines[i].trim();
    }
  }
  if (options.length < 2) return null;
  // Block darüber bis zur ersten Leerzeilen-Lücke von zwei Zeilen oder höchstens 12 Zeilen
  const block: string[] = [];
  let top = first;
  for (let i = first - 1, gap = 0; i >= 0 && block.length < 12; i--) {
    const t = lines[i].trim();
    if (!t) { if (++gap >= 2 && block.length) break; continue; }
    gap = 0;
    if (/^[•›▸■✔✗]\s/.test(t) || /^[╭╰│]/.test(t)) break;
    block.unshift(t); top = i;
  }
  // "Field 1/1" (MCP) ist nur Zählerei
  const body = block.filter(l => !/^Field \d+\/\d+\b/.test(l));
  // Ordner-Vertrauen beim ersten Start in einem Ordner
  const yes = options.findIndex(o => /^Trust and continue$/.test(o));
  if (yes >= 0) {
    const detail = body.find(l => l.startsWith("/")) || "";
    const hash = createHash("sha256").update(["codex-trust", detail, options.join("|")].join("\n")).digest("hex").slice(0, 16);
    return { hash, kind: "trust", title: "Codex", question: "Diesem Ordner vertrauen?", detail, options, descs, freeText: null, cursor, nav: "list" };
  }
  const found = body.findIndex(l => CX_PERM.test(l) || /\?$/.test(l));
  const qi = found >= 0 ? found : 0;
  const question = body[qi] || "";
  let detail = body.filter((l, k) => k !== qi).join("\n");
  const perm = CX_PERM.test(question) || body.some(l => /^\$ /.test(l));
  // Dateiänderung: der Diff steht darüber als eigener Block "• Edited datei (+1 -1)"
  if (/make the following edits/i.test(question)) {
    let e = -1;
    for (let i = top - 1; i >= 0 && i >= top - 60; i--) { if (/^•\s+(Edited|Added|Deleted|Updated|Created|Moved)\b/.test(lines[i].trim())) { e = i; break; } if (/^[•›]\s/.test(lines[i].trim())) break; }
    if (e >= 0) {
      const diff = lines.slice(e, top).map(l => l.replace(/\s+$/, "")).filter(l => l.trim() && !/^\s*\+ Show details$/.test(l));
      const ind = Math.min(...diff.slice(1).map(l => l.match(/^\s*/)![0].length), 99);
      detail = [diff[0].trim().replace(/^•\s+/, ""), ...diff.slice(1).map(l => l.slice(ind === 99 ? 0 : ind))].join("\n") + (detail ? "\n" + detail : "");
    }
  }
  const kind: Dialog["kind"] = perm ? "permission" : "question";
  const hash = createHash("sha256").update(["codex", kind, question, detail, options.join("|"), descs.join("|")].join("\n")).digest("hex").slice(0, 16);
  return { hash, kind, title: "Codex", question, detail, options, descs, freeText: null, cursor, nav: "list" };
}

// Codex-Frage (request_user_input), z. B. im Plan-Modus:
//   Question 1/2 (2 unanswered)
//   What is your favorite color?
//   › 1. Blue (Recommended)  Choose blue as your favorite color.
//     2. Green               Choose green ...           (lange Beschreibungen brechen eingerückt um)
//     3. None of the above   Optionally, add details in notes (tab)
//   tab to add notes | enter to submit answer | ←/→ to navigate questions | esc to interrupt
// Bei offener Notiz steht zwischen zwei Linien das Notizfeld, Fußzeile dann "tab or esc to clear notes | enter to submit all".
// Gleich aufgebaut sind Formulare eines MCP-Servers (elicitation), ein Feld nach dem anderen:
//   Field 3/5 (1 required unanswered)
//   Server: cxtest
//   Bitte Testdaten eingeben          (Nachricht des Servers)
//   Name                              (Feld, darunter evtl. Beschreibung)
//   ─────────
//   › Type your answer                (Textfeld; Auswahlfelder und Ja/Nein haben stattdessen Optionen)
//   ─────────
//   enter to submit answer | ^p / ^n change field | f6 to decline | esc to cancel
const CXQ_FOOT = /\benter to submit (?:answer|all)\b/;
const CXQ_HEAD = /^\s*(Question|Field) (\d+)\/(\d+)\b/;
const CXQ_OPT = /^(\s*(?:›\s*)?)(\d+)\.\s+(.*?)(?:\s{2,}(\S.*?))?\s*$/;
export function parseCodexQuestion(lines: string[]): Dialog | null {
  let foot = -1;
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 8; i--) if (CXQ_FOOT.test(lines[i])) { foot = i; break; }
  if (foot < 0) return null;
  let head = -1;
  for (let i = foot - 1; i >= 0 && i >= foot - 50; i--) if (CXQ_HEAD.test(lines[i])) { head = i; break; }
  let first = -1;
  for (let i = foot - 1; i > head && i >= foot - 40; i--) { const m = lines[i].match(CXQ_OPT); if (m && m[2] === "1") { first = i; break; } }
  // Textfeld: zwischen zwei Linien eine Zeile mit "›", darüber keine Optionen
  let box = -1;
  if (first < 0 && head >= 0) for (let i = head + 1; i < foot; i++) if (RULE.test(lines[i]) && /^\s*›/.test(lines[i + 1] || "") && RULE.test(lines[i + 2] || "")) { box = i; break; }
  if (first < 0 && box < 0) return null;
  const options: string[] = [], descs: string[] = [];
  let cursor = 1;
  if (first >= 0) for (let i = first; i < foot; i++) {
    const l = lines[i];
    if (RULE.test(l)) break;
    const m = l.match(CXQ_OPT);
    if (m && Number(m[2]) === options.length + 1) {
      options.push(m[3]); descs.push(m[4] || "");
      if (m[1].includes("›")) cursor = options.length;
    } else if (l.trim() && options.length) {
      const k = options.length - 1;
      descs[k] = (descs[k] ? descs[k] + " " : "") + l.trim();
    }
  }
  if (first >= 0 && options.length < 2) return null;
  const end = first >= 0 ? first : box;
  const field = head >= 0 && lines[head].match(CXQ_HEAD)![1] === "Field";
  let question = "", title = "Codex", step: number | undefined, tabs: Dialog["tabs"];
  if (head >= 0) {
    let text = lines.slice(head + 1, end).map(l => l.trim()).filter(Boolean);
    if (field) {
      // MCP-Formular: Servername als Titel, Nachricht des Servers und Feldname als Frage
      const srv = text.find(l => /^Server: /.test(l));
      if (srv) title = "MCP " + srv.replace(/^Server:\s*/, "");
      text = text.filter(l => l !== srv);
    }
    question = text.join(field ? " · " : " ");
    const [, , n, m] = lines[head].match(CXQ_HEAD)!;
    if (Number(m) > 1) { step = Number(n) - 1; tabs = Array.from({ length: Number(m) }, (_, k) => ({ label: String(k + 1), done: k < step! })); }
  } else {
    for (let i = first - 1; i >= 0 && i >= first - 4; i--) { const t = lines[i].trim(); if (!t) { if (question) break; continue; } if (/^[•›]\s/.test(t)) break; question = question ? t + " " + question : t; }
  }
  const headKey = head >= 0 ? lines[head].replace(/\(.*$/, "").trim() : "";
  if (box >= 0) {
    // Textfeld: Antwort wird getippt; optionale Felder lassen sich leer abschicken
    const hint = lines[box + 1].trim().replace(/^›\s*/, "");
    const optional = /\(optional\)$/.test(hint);
    const place = hint.replace(/\s*\(optional\)$/, "");
    const opts = ["Eigene Antwort", ...(optional ? ["Leer lassen"] : [])];
    const hash = createHash("sha256").update(["codex-field", headKey, question, place].join("\n")).digest("hex").slice(0, 16);
    const d: Dialog = { hash, kind: "question", title: place && place !== "Type your answer" ? title + " · " + place : title, question, detail: "", options: opts, descs: opts.map(() => ""), freeText: 1, cursor: 1, nav: "list", input: true };
    if (tabs) { d.tabs = tabs; d.step = step; }
    return d;
  }
  const fi = field ? -1 : options.findIndex(o => /^None of the above$/i.test(o));
  const hash = createHash("sha256").update(["codex-q", headKey, question, options.join("|"), descs.join("|")].join("\n")).digest("hex").slice(0, 16);
  const d: Dialog = { hash, kind: "question", title, question, detail: "", options, descs, freeText: fi >= 0 ? fi + 1 : null, cursor, nav: "list" };
  if (fi >= 0) d.notes = true;
  if (tabs) { d.tabs = tabs; d.step = step; }
  return d;
}

// opencode: "△ Permission required", darunter Art und Befehl, dann eine Zeile "Allow once   Allow always   Reject"
// mit "enter confirm" rechts. Der gewählte Knopf ist nur farbig hinterlegt: markOpencodeCursor setzt "▸" davor.
const OC_ROW = /^[\s┃│]*(▸?Allow once)\s{2,}(▸?Allow always)\s{2,}(▸?Reject)\b.*enter confirm/;
export function parseOpencodeDialog(lines: string[]): Dialog | null {
  const row = lines.findIndex(l => OC_ROW.test(l));
  if (row < 0) return parseOpencodeAlways(lines);
  const m = lines[row].match(OC_ROW)!;
  const raw = [m[1], m[2], m[3]];
  const cursor = Math.max(1, raw.findIndex(o => o.startsWith("▸")) + 1);
  const options = raw.map(o => o.replace(/^▸/, ""));
  let head = -1;
  for (let i = row - 1; i >= 0 && i >= row - 30; i--) if (/Permission required/.test(lines[i])) { head = i; break; }
  if (head < 0) return null;
  const body = lines.slice(head + 1, row).map(l => l.replace(/^[\s┃│]+/, "").trim()).filter(Boolean);
  const title = (body.find(l => l.startsWith("#")) || "").replace(/^#\s*/, "");
  const detail = body.filter(l => !l.startsWith("#")).join("\n");
  const hash = createHash("sha256").update(["opencode", title, detail].join("\n")).digest("hex").slice(0, 16);
  return { hash, kind: "permission", title: "opencode", question: title ? title + " freigeben?" : "Freigeben?", detail, options, descs: ["", "", ""], freeText: null, cursor, nav: "row" };
}
// Nach "Allow always" fragt opencode noch einmal nach: "△ Always allow", Hinweistext, Muster ("- /tmp/*"),
// dann eine Zeile "Confirm   Cancel" mit "enter confirm" rechts (Confirm vorgewählt). Ohne Antwort bleibt opencode hängen.
const OC_ALWAYS_ROW = /^[\s┃│]*(▸?Confirm)\s{2,}(▸?Cancel)\b.*enter confirm/;
export function isOpencodeAlways(d: Dialog | null): boolean {
  return !!d && d.title === "opencode" && d.options.join("|") === "Confirm|Cancel";
}
function parseOpencodeAlways(lines: string[]): Dialog | null {
  const row = lines.findIndex(l => OC_ALWAYS_ROW.test(l));
  if (row < 0) return null;
  const m = lines[row].match(OC_ALWAYS_ROW)!;
  const raw = [m[1], m[2]];
  const cursor = Math.max(1, raw.findIndex(o => o.startsWith("▸")) + 1);
  let head = -1;
  for (let i = row - 1; i >= 0 && i >= row - 30; i--) if (/△\s*Always allow/.test(lines[i])) { head = i; break; }
  if (head < 0) return null;
  const detail = lines.slice(head + 1, row).map(l => l.replace(/^[\s┃│]+/, "").trim()).filter(Boolean).join("\n");
  const hash = createHash("sha256").update(["opencode-always", detail].join("\n")).digest("hex").slice(0, 16);
  return { hash, kind: "permission", title: "opencode", question: "Immer erlauben bestätigen?", detail, options: raw.map(o => o.replace(/^▸/, "")), descs: ["", ""], freeText: null, cursor, nav: "row" };
}

// Farbfassung: in der Knopfzeile den Knopf mit hellem Hintergrund (Text dunkel) suchen und im Text mit "▸" markieren
const OC_BUTTONS = /(Allow once|Allow always|Reject|Confirm|Cancel)/;
const ocButtonRow = (l: string) => /Allow once.*Reject/.test(l) || /Confirm\s{2,}Cancel\b/.test(l);
export function markOpencodeCursor(text: string, ansi: string): string {
  const row = ansi.split("\n").find(l => ocButtonRow(l.replace(ESC_SEQ, "")));
  if (!row) return text;
  const segs = [...row.matchAll(new RegExp("((?:\\x1b\\[[0-9;]*m)+)" + OC_BUTTONS.source, "g"))];
  const bg = (esc: string) => (esc.match(/48;2;(\d+);(\d+);(\d+)/) || []).slice(1).map(Number).reduce((a, b) => a + b, 0);
  if (segs.length < 2) return text;
  const best = segs.reduce((a, b) => (bg(b[1]) > bg(a[1]) ? b : a));
  if (segs.filter(x => bg(x[1]) === bg(best[1])).length > 1) return text;
  return text.split("\n").map(l => (ocButtonRow(l) && !l.includes("▸") ? l.replace(new RegExp("(\\s)" + best[2] + "\\b"), "$1▸" + best[2]) : l)).join("\n");
}

// opencode-Frage (Werkzeug question), ein Block mit "┃" am Rand, darunter kein Eingabefeld:
//    Farbe   Obst   Ort   Confirm          (Reiter nur bei mehreren Fragen oder Mehrfachauswahl, der aktuelle ist farbig hinterlegt)
//   Welches Obst magst du? (select all that apply)
//   1. [✓] Apfel                           (Kästchen nur bei Mehrfachauswahl, sonst "✓" hinter der gewählten Option)
//      Knackig
//   4. [ ] Type your own answer            (darunter das Textfeld oder der gespeicherte Text)
//   ⇆ tab  ↑↓ select  enter toggle  esc dismiss      (schmal: umgebrochen)
// Unter dem letzten Reiter "Confirm" steht "Review" mit allen Antworten. Zeiger und Reiter markiert markOpencodeQuestion mit "▸".
const OC_BAR = /^\s*┃/;
const OCQ_OPT = /^\s{0,3}(▸?)(\d+)\.\s+(.*\S)\s*$/;
const OCQ_OWN = "Type your own answer";
function ocQuestionBlock(lines: string[]): { from: number; to: number; tabbed: boolean } | null {
  let end = lines.length - 1;
  while (end >= 0 && !OC_BAR.test(lines[end])) { if (/^\s*╹/.test(lines[end])) return null; end--; }
  let from = end;
  while (from > 0 && OC_BAR.test(lines[from - 1])) from--;
  if (end < 0) return null;
  const bare = (i: number) => lines[i].replace(OC_BAR, "").trim();
  let last = end;
  // Rechts neben der letzten, leeren Zeile kann die Seitenleiste stehen, deshalb die Fußzeile selbst suchen
  while (last > from && !/\besc\b/.test(bare(last))) last--;
  if (end - last > 3) return null;
  const foot = lines.slice(last, end + 1).map((_, k) => bare(last + k)).join(" ");
  if (!/\benter\b/.test(foot) || !/\b(submit|confirm|toggle)\b/.test(foot) || !/\bdismiss\b/.test(foot)) return null;
  return { from, to: last, tabbed: /⇆/.test(foot) };
}
export function parseOpencodeQuestion(lines: string[]): Dialog | null {
  const b = ocQuestionBlock(lines);
  if (!b) return null;
  // Seitenleiste (breites Fenster) abschneiden: sie ist durch viele Leerzeichen abgesetzt
  const body = lines.slice(b.from, b.to).map(l => l.replace(OC_BAR, "").replace(/\s{6,}\S.*$/, "").replace(/\s+$/, ""));
  let at = body.findIndex(l => l.trim());
  if (at < 0) return null;
  let tabs: Dialog["tabs"], step = 0;
  if (b.tabbed) {
    const row = body[at++].trim().split(/\s{2,}/);
    while (at < body.length && body[at].trim()) at++;
    const names = row.filter(x => x.replace(/^▸/, "") !== "Confirm");
    step = Math.max(0, names.findIndex(x => x.startsWith("▸")));
    tabs = names.map((x, k) => ({ label: x.replace(/^▸/, ""), done: k < step }));
  }
  const id = (...p: string[]) => createHash("sha256").update(["opencode-q", (tabs || []).map(t => t.label).join("|"), ...p].join("\n")).digest("hex").slice(0, 16);
  let first = -1;
  for (let i = at; i < body.length; i++) if (OCQ_OPT.exec(body[i])?.[2] === "1" && !(body[i - 1] || "").trim()) first = i;
  const head = body.slice(at, first < 0 ? undefined : first).map(l => l.trim()).filter(Boolean);
  if (first < 0) {
    if (!tabs || head[0] !== "Review") return null;
    const detail = head.slice(1).join("\n");
    return { hash: id("review", detail), kind: "question", title: "", question: "Antworten prüfen und absenden", detail, options: ["Submit answers", "Cancel"], descs: [head.slice(1).join(" · "), ""], freeText: null, nav: "digits" };
  }
  const options: string[] = [], descs: string[] = [];
  let cursor = 1;
  for (const l of body.slice(first)) {
    const m = OCQ_OPT.exec(l);
    if (m && Number(m[2]) === options.length + 1) { options.push(m[3].replace(/\s*✓$/, "")); descs.push(""); if (m[1]) cursor = options.length; }
    else if (l.trim()) descs[descs.length - 1] = (descs[descs.length - 1] + " " + l.trim()).trim();
  }
  const boxed = options.map(o => o.match(BOX)), multi = boxed.every(Boolean);
  if (multi) boxed.forEach((x, k) => { options[k] = options[k].slice(x![0].length); });
  const question = head.join(" ").replace(/\s*\(select all that apply\)$/, "");
  // Eigene Antwort: Text darunter ist das offene, leere Feld (Platzhalter) oder der gespeicherte Text. Beides gehört nicht in den Hash
  const own = options.length - 1, free = options[own] === OCQ_OWN, typed = free ? descs[own] : "";
  if (free) descs[own] = "";
  const d: Dialog = { hash: id(question, options.join("|"), descs.join("|")), kind: "question", title: tabs?.[step]?.label || "opencode", question, detail: "", options, descs, freeText: free ? own + 1 : null, cursor, nav: "digits" };
  if (typed === OCQ_OWN) d.editing = true; else if (typed) options[own] = typed;
  if (tabs) { d.tabs = tabs; d.step = step; }
  if (multi) { d.multi = true; d.checked = boxed.map(x => x![1] !== " "); }
  return d;
}
// Aus der Farbfassung: aktueller Reiter und Option unter dem Zeiger haben einen anderen Hintergrund als der Block
export function markOpencodeQuestion(text: string, ansi: string): string {
  const lines = text.split("\n"), b = ocQuestionBlock(lines);
  if (!b) return text;
  // Zuordnen nach Inhalt, die Zeilennummern beider Fassungen können auseinanderliegen; die Frage steht unten, also die letzte
  const colored = new Map(ansi.split("\n").map(l => [l.replace(ESC_SEQ, "").trimEnd(), l.replace(/\r$/, "")]));
  let tabRow = b.tabbed;
  for (let i = b.from; i < b.to; i++) {
    if (!lines[i].replace(OC_BAR, "").trim()) continue;
    const isTabs = tabRow; tabRow = false;
    if (!isTabs && !OCQ_OPT.test(lines[i].replace(OC_BAR, ""))) continue;
    const raw = colored.get(lines[i].trimEnd());
    if (!raw) continue;
    // Hintergrund je Stück Text; der erste Leerraum nach dem Rand zeigt die Farbe des Blocks
    let bg = "", base: string | null = null, seen = false, pos = 0, mark = -1;
    for (const p of raw.split(/(\x1b\[[0-9;?]*[A-Za-z])/)) {
      if (p.startsWith("\x1b[")) { const c = /\b48;(?:2;\d+;\d+;\d+|5;\d+)/.exec(p); if (c) bg = c[0]; else if (/^\x1b\[0?m$/.test(p)) bg = ""; continue; }
      if (!p) continue;
      if (seen && base === null) base = bg;
      if (p.includes("┃")) seen = true;
      if (base !== null && mark < 0 && p.trim() && bg !== base) mark = pos + p.search(/\S/);
      pos += p.length;
      // Die Seitenleiste rechts hat eigene Farben und zählt nicht
      if (base !== null && /\s{6,}$/.test(p)) break;
      if (!isTabs && base !== null && p.trim()) break;
    }
    if (mark >= 0) lines[i] = lines[i].slice(0, mark) + "▸" + lines[i].slice(mark);
  }
  return lines.join("\n");
}

// ---------- Antigravity ----------
// Dialoge ersetzen das Eingabefeld und enden mit einer Hinweiszeile über "esc to cancel":
//   Freigabe:  "Command" / Linie / "Requesting permission for:" / Befehl / "Run this command?" / "> 1. Yes, run command" …
//              Hinweis "↑/↓ Navigate · tab Amend · ctrl+g edit/expand command" (bei Änderungen "· f full diff")
//   Frage:     "Question" / Linie / "Question 1/1: …?" / "> 1. Rot" … "4. Write-in..." / "↑/↓ Navigate · enter Select · esc Skip"
//   Vertrauen: "Do you trust the contents of this project?" / "> Yes, I trust this folder" / "No, exit" / "… enter Confirm"
// ">" markiert die gewählte Option; eine Ziffer wählt sofort (von Hand geprüft mit agy 1.5.26 in herdr).
const AG_HINT = /^\s*↑\/↓ Navigate\b/;
const AG_OPT = /^\s*(>\s+)?(\d+)\.\s+(.*\S)\s*$/;
const AG_RULE = /^\s*─{10,}/;
const AG_FREE = /^Write-in\.*$/i;
export function parseAgyDialog(lines: string[]): Dialog | null {
  let hint = -1;
  // in den letzten 8 nicht leeren Zeilen (darunter höchstens "esc to cancel" und die Modellzeile)
  for (let i = lines.length - 1, n = 0; i >= 0 && n < 8; i--) {
    if (!lines[i].trim()) continue;
    n++;
    if (AG_HINT.test(lines[i])) { hint = i; break; }
  }
  if (hint < 0) return null;
  const hintText = lines[hint];
  // Optionen direkt über dem Hinweis einsammeln (nach oben)
  const raw: string[] = [];
  let top = hint;
  for (let i = hint - 1; i >= 0 && raw.length < 30; i--) {
    const l = lines[i];
    if (!l.trim()) { if (raw.length) break; continue; }
    if (AG_RULE.test(l)) break;
    if (!/^\s{0,4}(>\s+|\s{2})?\S/.test(l)) break;
    raw.unshift(l); top = i;
    if (/^\s*(>\s+)?1\.\s/.test(l)) break;
  }
  const numbered = raw.length > 0 && AG_OPT.test(raw[0]) && AG_OPT.exec(raw[0])![2] === "1";
  const opts: string[] = [];
  let cursor = 1;
  if (numbered) {
    for (const l of raw) {
      const m = l.match(AG_OPT);
      if (m && Number(m[2]) === opts.length + 1) { opts.push(m[3]); if (m[1]) cursor = opts.length; }
      else if (opts.length) opts[opts.length - 1] += " " + l.trim();   // umgebrochene Option
    }
  } else {
    // Vertrauen: Optionen ohne Nummern
    // nur eingerückte Zeilen bzw. die mit ">" (von unten), der Text darüber steht am Zeilenanfang
    for (let k = raw.length - 1; k >= 0; k--) {
      const m = raw[k].match(/^(>\s+|\s{2,})(\S.*\S)\s*$/);
      if (!m) break;
      opts.unshift(m[2]);
    }
    cursor = Math.max(1, raw.slice(raw.length - opts.length).findIndex(l => /^>\s/.test(l)) + 1);
  }
  if (opts.length < 2) return null;
  // Kopf: alles zwischen der letzten Linie über den Optionen und den Optionen
  let rule = -1;
  for (let i = top - 1; i >= 0 && i >= top - 60; i--) if (AG_RULE.test(lines[i])) { rule = i; break; }
  const head = lines.slice(rule + 1, top).map(l => l.trim()).filter(Boolean);
  const title0 = rule > 0 ? lines[rule - 1].trim() : "";
  if (!numbered) {
    const near = [...lines.slice(Math.max(0, top - 8), top), ...raw].map(l => l.trim()).filter(Boolean);
    if (!near.some(l => /trust the contents of this project/i.test(l))) return null;
    const path = near.find(l => l.startsWith("/")) || "";
    const hash = createHash("sha256").update(["agy-trust", path, opts.join("|")].join("\n")).digest("hex").slice(0, 16);
    return { hash, kind: "trust", title: "Antigravity", question: "Diesem Ordner vertrauen?", detail: path, options: opts, descs: opts.map(() => ""), freeText: null, cursor, nav: "list" };
  }
  const isQuestion = /enter Select/i.test(hintText) || /^Question\b/.test(title0);
  if (isQuestion) {
    const qline = [...head].reverse().find(l => /^Question \d+\/\d+:/.test(l)) || head[head.length - 1] || "";
    const question = qline.replace(/^Question \d+\/\d+:\s*/, "");
    const fi = opts.findIndex(o => AG_FREE.test(o));
    const step = /^Question (\d+)\/(\d+):/.exec(qline);
    const hash = createHash("sha256").update(["agy-q", question, opts.join("|")].join("\n")).digest("hex").slice(0, 16);
    return { hash, kind: "question", title: step && step[2] !== "1" ? `Antigravity · Frage ${step[1]}/${step[2]}` : "Antigravity", question, detail: "", options: fi >= 0 ? opts.map((o, k) => (k === fi ? "Eigene Antwort" : o)) : opts, descs: opts.map(() => ""), freeText: fi >= 0 ? fi + 1 : null, cursor };
  }
  // Freigabe: Frage ist die letzte Zeile mit "?", Detail dazwischen (ohne "Requesting permission for:")
  const qi = head.map(l => /\?\s*$/.test(l)).lastIndexOf(true);
  const question = qi >= 0 ? head[qi] : "Freigeben?";
  const detail = head.slice(0, qi < 0 ? head.length : qi).filter(l => !/^Requesting permission for:?$/i.test(l)).join("\n").slice(0, 4000);
  const title = title0 && title0.length < 40 ? title0 : "Antigravity";
  const hash = createHash("sha256").update(["agy", title, question, detail, opts.join("|")].join("\n")).digest("hex").slice(0, 16);
  return { hash, kind: "permission", title, question, detail, options: opts, descs: opts.map(() => ""), freeText: null, cursor };
}

// Auffangnetz für Codex: eine Auswahl oder Abfrage, die keiner der Erkenner kennt (z. B. nach einem Codex-Update).
// Erkannt an der Fußzeile mit Tastenhinweisen (enter/esc ...), die das normale Eingabefeld ("? for shortcuts") ersetzt.
// blocked: herdr meldet "wartet", dann zur Not auch ohne solche Fußzeile das Ende des Bildschirms zeigen.
const CX_HINT = /\b(enter|esc|tab|space)\b/i;
const CX_IDLE = /\bfor (?:shortcuts|agents)\b|\besc to interrupt\b/i;
export function codexWaitPanel(screen: string, blocked = false): Panel | null {
  const lines = screen.split("\n").map(l => l.replace(/\s+$/, ""));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return null;
  const footer = lines[lines.length - 1].trim();
  // Normales Eingabefeld (Linie, "› …", Linie) in den letzten Zeilen: Codex wartet nur auf eine neue Nachricht
  const tail = lines.slice(-8);
  const composer = tail.some((l, k) => /^\s*›/.test(l) && k > 0 && RULE.test(tail[k - 1]) && RULE.test(tail[k + 1] || ""));
  const hinted = CX_HINT.test(footer) && !CX_IDLE.test(footer) && !composer;
  if (!hinted && !blocked) return null;
  // Block über der Fußzeile: bis zu einer Lücke von zwei Leerzeilen, höchstens 30 Zeilen
  const end = hinted ? lines.length - 1 : lines.length;
  let k = end - 1, gap = 0;
  const block: string[] = [];
  for (; k >= 0 && block.length < 30; k--) {
    if (!lines[k].trim()) { if (++gap >= 2 && block.some(l => l.trim())) break; block.unshift(""); continue; }
    gap = 0; block.unshift(lines[k]);
  }
  while (block.length && !block[0].trim()) block.shift();
  while (block.length && !block[block.length - 1].trim()) block.pop();
  if (!block.length) return null;
  const ind = Math.min(...block.filter(l => l.trim()).map(l => l.match(/^\s*/)![0].length));
  return { text: block.map(l => l.slice(ind)).join("\n"), footer: hinted ? footer : "", codex: true };
}
