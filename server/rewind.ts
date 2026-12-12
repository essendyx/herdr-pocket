// Zurückspulen ("Ab hier neu"): Claude Code bis vor eine eigene Nachricht zurücksetzen, auf Wunsch samt Code.
// Claude kennt dafür nur das Menü /rewind; die versteckte Option --resume-session-at gilt nur im Druckmodus (-p).
// Das Menü wird deshalb Schritt für Schritt bedient: nach jeder Taste den Bildschirm lesen und prüfen, dass genau die
// gewünschte Nachricht bzw. Option markiert ist. Passt etwas nicht, bleibt das Menü offen (die App zeigt es als
// Menü-Karte) und es wird nichts bestätigt. Nach dem Zurücksetzen legt Claude die Nachricht in sein Eingabefeld;
// von dort holt die App sie heraus (Strg+C leert das Feld), damit man sie in der App bearbeitet und neu schickt.
// Codex (Esc Esc) und opencode (/undo) sind nicht angebunden: dort fehlt eine prüfbare Ansicht der Auswahl.

export const REWIND_KINDS = new Set(["claude"]);

export type RewindList = { entries: string[]; cursor: number };
export type RewindConfirm = { msg: string; options: string[]; cursor: number };
// open(0): Esc Esc (öffnet bei leerem Eingabefeld das Menü, schickt nie etwas ab), open(1): Befehl /rewind
export type RewindIO = { open(attempt: number): Promise<void>; read(ansi?: boolean): Promise<string>; keys(k: string[]): Promise<void>; sleep(ms: number): Promise<void> };
export type RewindResult = { ok: true; cleared: boolean } | { ok: false; reason: string; menu: boolean };

const norm = (s: string) => String(s || "").replace(/\s+/g, " ").trim();
const LIST_HEAD = /Restore the (?:code and\/or )?conversation to the point before…?\s*$/;
const CONFIRM_HEAD = /to the point before you sent this message:?\s*$/;
const FOOT = /to navigate|esc to cancel|esc to go back|enter to (?:continue|confirm)/;

// Steht der Text so im Menü? Claude kürzt lange Nachrichten (mit "…") und zeigt sie einzeilig.
export function sameMsg(shown: string, full: string): boolean {
  const cut = /…\s*$/.test(shown);
  const a = norm(shown).replace(/…$/, "").trim(), b = norm(full);
  if (!a) return false;
  if (a === b) return true;
  return (cut || a.length >= 40) && b.startsWith(a);
}

const lastIndex = (lines: string[], re: RegExp) => { for (let i = lines.length - 1; i >= 0; i--) if (re.test(lines[i])) return i; return -1; };

// Liste der Nachrichten: Blöcke durch Leerzeilen getrennt, erste Zeile ist die Nachricht, "❯" markiert die Auswahl,
// zuletzt "(current)" (= cursor gleich entries.length)
export function parseRewindList(screen: string): RewindList | null {
  const lines = String(screen || "").split("\n");
  const h = lastIndex(lines, LIST_HEAD);
  if (h < 0) return null;
  const entries: string[] = [];
  let cursor = -1, current = false, inBlock = false;
  for (let i = h + 1; i < lines.length; i++) {
    const l = lines[i];
    if (FOOT.test(l)) break;
    if (!l.trim()) { inBlock = false; continue; }
    if (inBlock) continue;
    inBlock = true;
    const m = /^\s*(❯)?\s*(.*?)\s*$/.exec(l)!;
    if (m[2] === "(current)") { current = true; if (m[1]) cursor = entries.length; break; }
    if (m[1]) cursor = entries.length;
    entries.push(m[2]);
  }
  if (!current || cursor < 0) return null;
  return { entries, cursor };
}

// Rückfrage nach der Wahl: zitierte Nachricht ("│ …") und nummerierte Optionen
export function parseRewindConfirm(screen: string): RewindConfirm | null {
  const lines = String(screen || "").split("\n");
  const h = lastIndex(lines, CONFIRM_HEAD);
  if (h < 0) return null;
  const quoted: string[] = [];
  const options: string[] = [];
  let cursor = 0;
  for (let i = h + 1; i < lines.length; i++) {
    const l = lines[i];
    const q = /^\s*│\s?(.*)$/.exec(l);
    if (q && !options.length) { quoted.push(q[1]); continue; }
    const o = /^\s*(❯)?\s*(\d+)\.\s+(.*?)\s*$/.exec(l);
    if (o && Number(o[2]) === options.length + 1) { options.push(o[3]); if (o[1]) cursor = options.length; continue; }
    if (options.length && FOOT.test(l)) break;
  }
  // Letzte zitierte Zeile ist die Zeitangabe ("(1h ago)")
  if (quoted.length > 1 && /^\(.*\)$/.test(quoted[quoted.length - 1].trim())) quoted.pop();
  if (!options.length || !cursor) return null;
  return { msg: quoted.join("\n"), options, cursor };
}

// Eingabefeld von Claude Code: zwischen den beiden letzten waagrechten Linien, beginnt mit "❯"
export function claudeInput(screen: string): string | null {
  const lines = String(screen || "").split("\n");
  const rules: number[] = [];
  lines.forEach((l, i) => { if (/^\s*─{10,}\s*$/.test(l)) rules.push(i); });
  for (let k = rules.length - 1; k > 0; k--) {
    const box = lines.slice(rules[k - 1] + 1, rules[k]);
    if (!box.length || !/^\s*❯/.test(box[0])) continue;
    return box.map((l, i) => (i ? l : l.replace(/^\s*❯\s?/, ""))).join("\n").trim();
  }
  return null;
}

// Steht im Eingabefeld selbst getippter Text? Claude zeigt dort auch Vorschläge in Grau (nicht getippt). Getippt ist,
// was in der normalen Schriftfarbe steht: nicht abgeblendet und ohne eigene graue Farbe.
export function typedInput(ansi: string): boolean {
  const lines = String(ansi || "").split("\n");
  const plain = lines.map(l => l.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ""));
  if (!claudeInput(plain.join("\n"))) return false;
  const rules: number[] = [];
  plain.forEach((l, i) => { if (/^\s*─{10,}\s*$/.test(l)) rules.push(i); });
  for (let k = rules.length - 1; k > 0; k--) {
    if (!/^\s*❯/.test(plain[rules[k - 1] + 1] || "")) continue;
    for (let i = rules[k - 1] + 1; i < rules[k]; i++) {
      let dim = false, grey = false, seenPrompt = i > rules[k - 1] + 1;
      const parts = lines[i].split(/(\x1b\[[0-9;?]*[A-Za-z])/);
      for (const part of parts) {
        const m = /^\x1b\[([0-9;]*)m$/.exec(part);
        if (m) {
          const c = m[1] === "" ? ["0"] : m[1].split(";");
          for (let j = 0; j < c.length; j++) {
            const n = Number(c[j]);
            if (n === 0) { dim = false; grey = false; }
            else if (n === 2) dim = true;
            else if (n === 22) dim = false;
            else if (n === 39) grey = false;
            else if (n === 38 && c[j + 1] === "5") { const x = Number(c[j + 2]); grey = x === 8 || (x >= 237 && x <= 250); j += 2; }
            else if (n === 38 && c[j + 1] === "2") { const r = Number(c[j + 2]), g = Number(c[j + 3]), b = Number(c[j + 4]); grey = Math.max(r, g, b) - Math.min(r, g, b) < 16 && r >= 64 && r <= 200; j += 4; }
            else if (n === 48) j += c[j + 1] === "5" ? 2 : c[j + 1] === "2" ? 4 : 0;
            else if (n === 90 || n === 37) grey = true;
            else if ((n >= 30 && n <= 37) || (n >= 90 && n <= 97)) grey = false;
          }
          continue;
        }
        if (part.startsWith("\x1b")) continue;
        for (const ch of part) {
          if (!seenPrompt) { if (ch === "❯") seenPrompt = true; continue; }
          if (ch.trim() && !dim && !grey) return true;
        }
      }
    }
    return false;
  }
  return false;
}

// Wievielte gleichlautende Nachricht von hinten (1 = die letzte mit diesem Text)
export function nthFromEnd(users: string[], index: number): number {
  const t = norm(users[index] ?? "");
  let n = 0;
  for (let i = index; i < users.length; i++) if (norm(users[i]) === t) n++;
  return n;
}

const STEP_MAX = 200;
async function poll<T>(io: RewindIO, f: (s: string) => T | null, tries = 12, ms = 250): Promise<{ v: T | null; screen: string }> {
  let screen = "";
  for (let i = 0; i < tries; i++) {
    screen = await io.read();
    const v = f(screen);
    if (v) return { v, screen };
    await io.sleep(ms);
  }
  return { v: null, screen };
}
const sig = (l: RewindList) => l.cursor + "|" + l.entries.join("\n");

export async function claudeRewind(io: RewindIO, target: { text: string; nth: number }, code: boolean): Promise<RewindResult> {
  const stay = (reason: string): RewindResult => ({ ok: false, reason, menu: true });
  const before = await io.read();
  if (parseRewindList(before) || parseRewindConfirm(before)) return stay("Das Menü zum Zurückspulen ist schon offen. Bitte dort wählen.");
  if (claudeInput(before) === null) return { ok: false, reason: "Das Eingabefeld von Claude ist nicht zu sehen. Bitte im Terminal nachsehen.", menu: false };
  if (claudeInput(before) && typedInput(await io.read(true))) return { ok: false, reason: "Im Terminal steht noch Text im Eingabefeld. Erst leeren, dann zurückspulen.", menu: false };
  let list: RewindList | null = null;
  for (let attempt = 0; attempt < 2 && !list; attempt++) {
    // Den Befehl nur in ein sichtbar leeres Eingabefeld tippen
    if (attempt && (await io.read().then(claudeInput)) !== "") break;
    await io.open(attempt);
    list = (await poll(io, parseRewindList, 8)).v;
  }
  if (!list) return { ok: false, reason: "Das Menü zum Zurückspulen ging nicht auf.", menu: false };
  // Von "(current)" aus nach oben, bis die gewünschte Nachricht (die nth-te gleichlautende von hinten) markiert ist
  let seen = 0;
  for (let step = 0; ; step++) {
    if (list.cursor < list.entries.length && sameMsg(list.entries[list.cursor], target.text) && ++seen === target.nth) break;
    if (step >= STEP_MAX) return stay("Die Nachricht steht nicht im Menü. Bitte dort selbst wählen.");
    const was = sig(list);
    await io.keys(["up"]);
    const r = await poll(io, s => { const l = parseRewindList(s); return l && sig(l) !== was ? l : null; }, 8, 120);
    // Oben angekommen (nichts bewegt sich mehr) oder Menü weg: nicht raten
    if (!r.v) return stay(parseRewindList(r.screen) ? "Die Nachricht steht nicht im Menü (z. B. vor einer Kompaktierung). Bitte dort selbst wählen." : "Das Menü hat sich unerwartet verändert.");
    list = r.v;
  }
  await io.keys(["enter"]);
  const c = (await poll(io, parseRewindConfirm)).v;
  if (!c) return stay("Die Rückfrage von Claude kam nicht wie erwartet. Bitte im Menü weitermachen.");
  if (!sameMsg(c.msg, target.text) && !sameMsg(c.msg.split("\n")[0], target.text)) return stay("Im Menü ist eine andere Nachricht gewählt. Bitte dort prüfen.");
  const want = code ? /^Restore code and conversation\b/ : /^Restore conversation\b/;
  const idx = c.options.findIndex(o => want.test(o)) + 1;
  if (!idx) return stay(code ? "Den Code kann Claude hier nicht zurücksetzen (kein Prüfpunkt für diese Nachricht). Bitte im Menü wählen." : "Die Option zum Zurücksetzen fehlt. Bitte im Menü wählen.");
  if (idx !== c.cursor) {
    const d = idx - c.cursor;
    await io.keys(Array(Math.abs(d)).fill(d > 0 ? "down" : "up"));
    const r = await poll(io, s => { const x = parseRewindConfirm(s); return x && x.cursor === idx ? x : null; }, 8, 120);
    if (!r.v || !want.test(r.v.options[idx - 1])) return stay("Die Option ließ sich nicht sicher wählen. Bitte im Menü weitermachen.");
  }
  await io.keys(["enter"]);
  // Menü zu, Nachricht steht in Claudes Eingabefeld: dort leeren, die App legt sie in ihr eigenes Feld
  const done = await poll(io, s => (!parseRewindConfirm(s) && !parseRewindList(s) && claudeInput(s) !== null ? s : null));
  if (!done.v) return stay("Claude hat das Zurückspulen nicht abgeschlossen. Bitte im Terminal nachsehen.");
  const shown = claudeInput(done.v) || "";
  if (!shown) return { ok: true, cleared: true };
  if (!sameMsg(shown.split("\n")[0], target.text) && !sameMsg(shown, target.text)) return { ok: true, cleared: false };
  await io.keys(["ctrl+c"]);
  const empty = await poll(io, s => (claudeInput(s) === "" ? s : null), 6, 150);
  return { ok: true, cleared: !!empty.v };
}

// Nach dem Zurückspulen schreibt Claude erst mit der nächsten Nachricht in den Verlauf. Bis dahin blendet die App die
// zurückgenommenen Einträge selbst aus. Gilt nur, solange seitdem nichts Neues kam und der Eintrag noch derselbe ist.
export type Rewound = { sid: string; last: number; cut: number; text: string };
export function rewoundFeed<T extends { t: string; v?: string }>(feed: T[], m: Rewound | undefined, sid: string | null, last: number): T[] | null {
  if (!m || m.sid !== sid || last > m.last) return null;
  const x = feed[m.cut];
  if (!x || x.t !== "user" || x.v !== m.text) return null;
  return feed.slice(0, m.cut);
}
