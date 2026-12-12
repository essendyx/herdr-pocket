import { test, expect } from "bun:test";
import { claudeRewind, claudeInput, nthFromEnd, parseRewindConfirm, parseRewindList, rewoundFeed, sameMsg, typedInput, type RewindIO } from "../server/rewind.ts";

// Bildschirme wie bei Claude Code 2.1.346 (aufgenommen an einer eigenen Test-Sitzung mit erfundenem Verlauf)
const RULE = "─".repeat(100);
const inputScreen = (text: string, ghost = false) => [
  "❯ Erste Frage", "", "● Vier.", "", "", RULE,
  ghost ? "\x1b[39m❯ \x1b[38;5;246m" + text + "\x1b[39m" : "❯ " + text, RULE, "", "  ⏵⏵ auto mode on (shift+tab to cycle)"].join("\n");
function listScreen(entries: string[], cursor: number, code = false) {
  const out = ["❯ Erste Frage", "", "● Vier.", "▔".repeat(100), "  Rewind", "", "  Restore the code and/or conversation to the point before…", ""];
  entries.forEach((e, i) => { out.push((i === cursor ? "  ❯ " : "    ") + e, "    " + (code ? "datei.txt +1 -1" : "⚠ No code restore"), ""); });
  out.push((cursor === entries.length ? "  ❯ " : "    ") + "(current)", "", "", "", "  ↑/↓ to navigate · enter to continue · esc to cancel");
  return out.join("\n");
}
function confirmScreen(msg: string, options: string[], cursor: number) {
  return ["▔".repeat(100), "  Rewind", "", "  Restore the conversation to the point before you sent this message:", "",
    ...msg.split("\n").map(l => "  │ " + l), "  │ (1h ago)", "", "  The conversation goes back to before this message.", "  The code will be unchanged.", "",
    ...options.map((o, i) => (i + 1 === cursor ? "  ❯ " : "    ") + (i + 1) + ". " + o), "", "  enter to confirm · esc to go back"].join("\n");
}

test("Menü erkennen: Liste mit Auswahl, Rückfrage mit Optionen, Eingabefeld", () => {
  expect(parseRewindList(listScreen(["Erste", "Zweite"], 2))).toEqual({ entries: ["Erste", "Zweite"], cursor: 2 });
  expect(parseRewindList(listScreen(["Erste", "Zweite"], 0))).toEqual({ entries: ["Erste", "Zweite"], cursor: 0 });
  expect(parseRewindList(inputScreen(""))).toBeNull();
  const c = parseRewindConfirm(confirmScreen("Zweite Frage\nzweite Zeile", ["Restore conversation", "Summarize from here", "Never mind"], 1))!;
  expect(c).toEqual({ msg: "Zweite Frage\nzweite Zeile", options: ["Restore conversation", "Summarize from here", "Never mind"], cursor: 1 });
  expect(claudeInput(inputScreen(""))).toBe("");
  expect(claudeInput(inputScreen("Hallo"))).toBe("Hallo");
  expect(claudeInput(listScreen(["a"], 1))).toBeNull();
});

test("Getippter Text vs. grauer Vorschlag im Eingabefeld", () => {
  expect(typedInput("\x1b[39m❯ abc\n")).toBe(false); // ohne Rahmen kein Eingabefeld
  expect(typedInput(inputScreen("abc"))).toBe(true);
  expect(typedInput(inputScreen("run the tests", true))).toBe(false);
  expect(typedInput(inputScreen(""))).toBe(false);
});

test("sameMsg: gekürzt mit …, einzeilig, sonst exakt", () => {
  expect(sameMsg("Hallo", "Hallo")).toBe(true);
  expect(sameMsg("Hallo", "Hallo Welt")).toBe(false);
  expect(sameMsg("Bitte prüfe die lange Nachricht, die über…", "Bitte prüfe die lange Nachricht, die über die Zeile geht")).toBe(true);
  expect(sameMsg("Zeile eins Zeile zwei", "Zeile eins\nZeile zwei")).toBe(true);
  expect(sameMsg("", "x")).toBe(false);
});

test("nthFromEnd zählt gleichlautende Nachrichten ab der gewählten", () => {
  const u = ["Weiter", "A", "Weiter", "B", "Weiter"];
  expect(nthFromEnd(u, 4)).toBe(1);
  expect(nthFromEnd(u, 2)).toBe(2);
  expect(nthFromEnd(u, 0)).toBe(3);
  expect(nthFromEnd(u, 1)).toBe(1);
});

// Nachgebautes Claude Code: Eingabefeld, Liste, Rückfrage
function fakeClaude(msgs: string[], o: { input?: string; ghost?: boolean; code?: boolean; noMenu?: boolean; stuck?: boolean } = {}) {
  const st = { phase: "input" as "input" | "list" | "confirm", cursor: msgs.length, opt: 1, input: o.input ?? "", sent: [] as string[], keys: [] as string[] };
  const options = () => [...(o.code ? ["Restore code and conversation"] : []), "Restore conversation", "Summarize from here", "Summarize up to here", "Never mind"];
  const screen = () => st.phase === "list" ? listScreen(msgs, st.cursor, o.code) : st.phase === "confirm" ? confirmScreen(msgs[st.cursor], options(), st.opt) : inputScreen(st.input, o.ghost);
  const io: RewindIO = {
    async open(n) { st.keys.push("open" + n); if (!o.noMenu && (n === 1 || !st.input || o.ghost)) { st.phase = "list"; st.cursor = msgs.length; } },
    async read(ansi) { const s = screen(); return ansi ? s : s.replace(/\x1b\[[0-9;]*m/g, ""); },
    async keys(k) {
      for (const x of k) {
        st.keys.push(x);
        if (st.phase === "list") {
          if (x === "up" && !o.stuck) st.cursor = Math.max(0, st.cursor - 1);
          if (x === "down") st.cursor = Math.min(msgs.length, st.cursor + 1);
          if (x === "enter" && st.cursor < msgs.length) { st.phase = "confirm"; st.opt = 1; }
          if (x === "esc") st.phase = "input";
        } else if (st.phase === "confirm") {
          if (x === "up") st.opt = Math.max(1, st.opt - 1);
          if (x === "down") st.opt = Math.min(options().length, st.opt + 1);
          if (x === "enter") {
            const c = options()[st.opt - 1];
            if (/^Restore/.test(c)) { st.sent.push(c); st.input = msgs[st.cursor]; msgs.length = st.cursor; }
            st.phase = "input";
          }
        } else if (x === "ctrl+c") st.input = "";
      }
    },
    sleep: async () => {},
  };
  return { st, io };
}

test("Zurückspulen: richtige Nachricht wählen, nur Gespräch, Eingabefeld leeren", async () => {
  const f = fakeClaude(["Weiter", "A", "Weiter", "B"]);
  // vor das erste "Weiter" (zweites von hinten)
  const r = await claudeRewind(f.io, { text: "Weiter", nth: 2 }, false);
  expect(r).toEqual({ ok: true, cleared: true });
  expect(f.st.sent).toEqual(["Restore conversation"]);
  expect(f.st.keys.filter(k => k === "up").length).toBe(4);
  expect(f.st.input).toBe("");
});

test("Zurückspulen mit Code wählt die Option mit Code, sonst bleibt das Menü offen", async () => {
  const f = fakeClaude(["Erste", "Zweite"], { code: true });
  expect(await claudeRewind(f.io, { text: "Zweite", nth: 1 }, true)).toEqual({ ok: true, cleared: true });
  expect(f.st.sent).toEqual(["Restore code and conversation"]);
  // Mit Code-Option, aber nur Gespräch gewünscht: zweite Option, per Pfeil und Prüfung
  const g = fakeClaude(["Erste", "Zweite"], { code: true });
  expect(await claudeRewind(g.io, { text: "Erste", nth: 1 }, false)).toEqual({ ok: true, cleared: true });
  expect(g.st.sent).toEqual(["Restore conversation"]);
  // Ohne Prüfpunkt: nichts bestätigen, Menü bleibt für die Menü-Karte offen
  const h = fakeClaude(["Erste", "Zweite"]);
  const r = await claudeRewind(h.io, { text: "Zweite", nth: 1 }, true);
  expect(r.ok).toBe(false);
  expect((r as any).menu).toBe(true);
  expect(h.st.sent).toEqual([]);
  expect(h.st.phase).toBe("confirm");
});

test("Nicht im Menü oder Menü klemmt: abbrechen ohne zu bestätigen", async () => {
  const f = fakeClaude(["Erste", "Zweite"]);
  const r = await claudeRewind(f.io, { text: "Gibt es nicht", nth: 1 }, false);
  expect(r.ok).toBe(false);
  expect(f.st.keys).not.toContain("enter");
  expect(f.st.phase).toBe("list");
  const g = fakeClaude(["Erste", "Zweite"], { stuck: true });
  expect((await claudeRewind(g.io, { text: "Erste", nth: 1 }, false)).ok).toBe(false);
  expect(g.st.keys).not.toContain("enter");
});

test("Getippter Text im Terminal: gar nicht erst öffnen; grauer Vorschlag stört nicht", async () => {
  const f = fakeClaude(["Erste"], { input: "halb getippt" });
  const r = await claudeRewind(f.io, { text: "Erste", nth: 1 }, false);
  expect(r).toEqual({ ok: false, reason: expect.stringContaining("Eingabefeld"), menu: false });
  expect(f.st.keys).toEqual([]);
  const g = fakeClaude(["Erste"], { input: "run the tests", ghost: true });
  expect((await claudeRewind(g.io, { text: "Erste", nth: 1 }, false)).ok).toBe(true);
});

test("Esc Esc öffnet nichts: zweiter Versuch mit /rewind, sonst Fehler ohne offenes Menü", async () => {
  const f = fakeClaude(["Erste"], { noMenu: true });
  const r = await claudeRewind(f.io, { text: "Erste", nth: 1 }, false);
  expect(r.ok).toBe(false);
  expect((r as any).menu).toBe(false);
  expect(f.st.keys).toEqual(["open0", "open1"]);
});

test("rewoundFeed blendet bis zur nächsten Nachricht aus", () => {
  const feed = [{ t: "user", v: "A" }, { t: "text", v: "a" }, { t: "user", v: "B" }, { t: "text", v: "b" }];
  const m = { sid: "s1", last: 100, cut: 2, text: "B" };
  expect(rewoundFeed(feed, m, "s1", 100)).toEqual(feed.slice(0, 2));
  expect(rewoundFeed(feed, m, "s1", 101)).toBeNull();
  expect(rewoundFeed(feed, m, "s2", 100)).toBeNull();
  expect(rewoundFeed(feed, { ...m, text: "X" }, "s1", 100)).toBeNull();
  expect(rewoundFeed(feed, undefined, "s1", 100)).toBeNull();
});
