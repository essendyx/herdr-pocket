import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, appendFileSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { claudeIdent, codexIdent, trackSince, sessionOwner, staleAgents, ownerPrompt, claudeDraft, claudeDraftIsHint } from "../server/accountswitch.ts";
import { Actions } from "../server/actions.ts";
import type { Snapshot } from "../server/model.ts";

const R = "─".repeat(60);
const box = (text: string, title = "") => `✻ Worked for 8s\n\n${"─".repeat(30)}${title ? " " + title : "─".repeat(30)}\n❯ ${text}\n${R}\n  ⏵⏵ auto mode on (shift+tab to cycle)\n`;
const ask = (cur: number) => {
  const o = ["Exit Claude Code", "Change login", "Copy to neu@example.org and continue", "Continue, and don't ask again for alt@example.org → neu@example.org"];
  return "▔".repeat(40) + "\n  This session belongs to another account\n  Started as    alt@example.org\n  Logged in as  neu@example.org\n" +
    o.map((x, i) => (i === cur ? "  ❯ " : "    ") + x).join("\n") + "\n  enter to confirm · esc to exit\n";
};
const confirmAsk = (onContinue: boolean) => "  Continuing this conversation in a new account shares its history, including the files that Claude read, with that\n  account.\n" +
  (onContinue ? "  ❯ Continue\n    Go Back\n" : "    Continue\n  ❯ Go Back\n") + "  enter to confirm · esc to cancel\n";

test("Rückfrage beim Fortsetzen: Weg zu „Copy to … and continue“, danach zu „Continue“", () => {
  expect(ownerPrompt(ask(0))).toEqual({ step: "copy", moves: 2 });
  expect(ownerPrompt(ask(2))).toEqual({ step: "copy", moves: 0 });
  expect(ownerPrompt(ask(3))).toEqual({ step: "copy", moves: -1 });
  expect(ownerPrompt(confirmAsk(false))).toEqual({ step: "confirm", moves: -1 });
  expect(ownerPrompt(confirmAsk(true))).toEqual({ step: "confirm", moves: 0 });
  expect(ownerPrompt(box(""))).toBeNull();
});

test("Text im Eingabefeld: leer, einzeilig, mehrzeilig, mit Sitzungsname in der Linie", () => {
  expect(claudeDraft(box(""))).toBe("");
  expect(claudeDraft(box("räum die worktrees auf"))).toBe("räum die worktrees auf");
  expect(claudeDraft(box("räum auf", "mein Thema"))).toBe("räum auf");
  expect(claudeDraft(`${R}\n❯ erste Zeile\n  zweite Zeile\n${R}\n`)).toBe("erste Zeile\nzweite Zeile");
  // Ohne Eingabefeld (Rückfrage, Shell): unbekannt
  expect(claudeDraft(ask(0))).toBeNull();
  expect(claudeDraft("dennis@herdr:~$ ")).toBeNull();
});

test("Konto aus ~/.claude.json und ~/.codex/auth.json", () => {
  const home = mkdtempSync(join(tmpdir(), "acct-"));
  expect(claudeIdent(home)).toBeNull();
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "u-neu", emailAddress: "neu@example.org" } }));
  expect(claudeIdent(home)).toEqual({ id: "u-neu", label: "neu@example.org" });
  const cx = join(home, ".codex"); mkdirSync(cx);
  const payload = Buffer.from(JSON.stringify({ email: "c@example.org", "https://api.openai.com/auth": { chatgpt_account_id: "acc-1" } })).toString("base64url");
  writeFileSync(join(cx, "auth.json"), JSON.stringify({ tokens: { id_token: "x." + payload + ".y" } }));
  expect(codexIdent(cx)).toEqual({ id: "acc-1", label: "c@example.org" });
});

test("Zeitpunkt des Wechsels: beim ersten Sehen unbekannt, bei neuem Konto jetzt", () => {
  let s = trackSince({}, "codex", { id: "a", label: null }, 1000);
  expect(s.codex).toEqual({ id: "a", since: 0 });
  expect(trackSince(s, "codex", { id: "a", label: null }, 2000)).toBe(s);
  s = trackSince(s, "codex", { id: "b", label: null }, 3000);
  expect(s.codex).toEqual({ id: "b", since: 3000 });
  expect(trackSince(s, "codex", null, 4000)).toBe(s);
});

test("Konto einer Claude-Sitzung: letzte session-owner-Zeile, auch nach Anhängen", () => {
  const f = join(mkdtempSync(join(tmpdir(), "owner-")), "s.jsonl");
  const line = (u: string) => JSON.stringify({ type: "session-owner", accountUuid: u, organizationUuid: "o", via: "login", sessionId: "s" }) + "\n";
  writeFileSync(f, line("alt") + "x".repeat(300_000) + "\n");
  expect(sessionOwner(f)).toBe("alt");
  appendFileSync(f, '{"type":"user"}\n');
  expect(sessionOwner(f)).toBe("alt");
  appendFileSync(f, line("neu"));
  expect(sessionOwner(f)).toBe("neu");
  expect(sessionOwner(f + ".fehlt")).toBeNull();
});

test("Sitzungen mit vorherigem Konto: Claude nach Verlauf, Codex nach Startzeit", () => {
  const dir = mkdtempSync(join(tmpdir(), "stale-"));
  const own = (n: string, u: string) => { const f = join(dir, n); writeFileSync(f, JSON.stringify({ type: "session-owner", accountUuid: u }) + "\n"); return f; };
  const files: Record<string, string> = { a: own("a.jsonl", "alt"), b: own("b.jsonl", "neu") };
  const ag = (id: string, kind: string) => ({ id, kind, project: "p", title: "t", status: "idle" });
  const r = staleAgents([ag("a", "claude"), ag("b", "claude"), ag("c", "claude"), ag("x", "codex"), ag("y", "codex")], {
    claude: { id: "neu", label: "neu@example.org" }, codex: { id: "k2", label: null }, since: { codex: { id: "k2", since: 5000 } },
    claudeFile: a => files[a.id] || null, codexStart: a => a.id === "x" ? 4000 : 6000,
  });
  expect(r.map(a => a.id)).toEqual(["a", "x"]);
  // Wechselzeit unbekannt (App lief beim Wechsel nicht): Codex gilt nicht als veraltet
  const r2 = staleAgents([ag("x", "codex")], { claude: null, codex: { id: "k2", label: null }, since: { codex: { id: "k2", since: 0 } }, claudeFile: () => null, codexStart: () => 4000 });
  expect(r2).toEqual([]);
});

test("restartForAccount: Text sichern, neu starten, Rückfrage beantworten, Text wieder eintragen", async () => {
  const snap: Snapshot = { ok: true, spaces: [], shells: [],
    agents: [{ id: "w1:p1", ws: "w1", tab: "w1:t1", project: "x", cwd: "/home/alex/src/x", title: "t", status: "idle", sessionId: "sid-1", since: 0, kind: "claude" }] };
  let screen = box("räum auf", "mein Thema"), alive = true, cur = 0, phase = "";
  const calls: { m: string; p: any }[] = [];
  const fn = async (m: string, p: any) => {
    calls.push({ m, p });
    if (m === "pane.read") return { read: { text: screen } };
    if (m === "pane.get") return { pane: { agent: alive ? "claude" : null } };
    if (m === "agent.prompt" && p.text === "/exit") { alive = false; screen = "dennis@herdr:~$ "; }
    if (m === "agent.start") { alive = true; phase = "copy"; cur = 0; screen = ask(0); }
    if (m === "pane.send_keys") {
      const k = p.keys[0];
      if (k === "ctrl+c") screen = box("", "mein Thema");
      if (phase === "copy") {
        if (k === "down") cur++; if (k === "up") cur--;
        if (k === "enter") { expect(cur).toBe(2); phase = "confirm"; cur = 1; }
        screen = phase === "copy" ? ask(cur) : confirmAsk(cur === 0);
      } else if (phase === "confirm") {
        if (k === "up") cur = 0; if (k === "down") cur = 1;
        if (k === "enter") { expect(cur).toBe(0); phase = "done"; screen = box("", "mein Thema"); }
        else screen = confirmAsk(cur === 0);
      }
    }
    return {};
  };
  const a = new Actions(fn as any, () => snap, 0, () => 1);
  await a.restartForAccount("w1:p1", {});
  expect(phase).toBe("done");
  const start = calls.findIndex(c => c.m === "agent.start");
  expect(calls[start].p.args.slice(0, 2)).toEqual(["--resume", "sid-1"]);
  // Feld vor /exit geleert, Text danach wieder eingetragen, ohne Enter
  const clear = calls.findIndex(c => c.m === "pane.send_keys" && c.p.keys[0] === "ctrl+c");
  expect(clear).toBeGreaterThanOrEqual(0);
  expect(clear).toBeLessThan(start);
  const last = calls[calls.length - 1];
  expect(last).toEqual({ m: "pane.send_input", p: { pane_id: "w1:p1", text: "räum auf" } });
});

test("restartForAccount: ohne Rückfrage (Sitzung schon beim neuen Konto) einfach weiter", async () => {
  const snap: Snapshot = { ok: true, spaces: [], shells: [],
    agents: [{ id: "w1:p1", ws: "w1", tab: "w1:t1", project: "x", cwd: "/x", title: "t", status: "done", sessionId: "sid-1", since: 0, kind: "claude" }] };
  let alive = true, screen = box("");
  const calls: string[] = [];
  const fn = async (m: string, p: any) => {
    calls.push(m);
    if (m === "pane.read") return { read: { text: screen } };
    if (m === "pane.get") return { pane: { agent: alive ? "claude" : null } };
    if (m === "agent.prompt" && p.text === "/exit") alive = false;
    return {};
  };
  await new Actions(fn as any, () => snap, 0, () => 1).restartForAccount("w1:p1", {});
  expect(calls).toContain("agent.start");
  expect(calls).not.toContain("pane.send_input");
});

test("claudeDraftIsHint: grauer Vorschlag ist kein Text im Eingabefeld, echter (auch zurückgelegter) schon", () => {
  // Zeilen wie herdr sie mit format ansi liefert (aufgenommen mit Claude Code 2.1.346)
  const line = "─".repeat(30) + "─".repeat(30);
  const ansi = (input: string) => `\x1b[0m✻ Worked\n\n\x1b[38;2;136;136;136m${line}\x1b[0m\n${input}\n\x1b[38;2;136;136;136m${line}\x1b[0m\n  ⏵⏵ auto mode on\n`;
  const plain = (text: string) => `✻ Worked\n\n${line}\n❯ ${text}\n${line}\n  ⏵⏵ auto mode on\n`;
  const hint = "❯ \x1b[0m\x1b[2mSchreibe jetzt das Gedicht über Kühe\x1b[0m";
  const real = "❯ Erzähle die Geschichte Roms in 100 Absätzen.";
  expect(claudeDraft(plain("Schreibe jetzt das Gedicht über Kühe"))).toBe("Schreibe jetzt das Gedicht über Kühe");
  expect(claudeDraftIsHint(plain("Schreibe jetzt das Gedicht über Kühe"), ansi(hint))).toBe(true);
  expect(claudeDraftIsHint(plain("Erzähle die Geschichte Roms in 100 Absätzen."), ansi(real))).toBe(false);
  // Echtfarbe mit 2 im Wert (38;2;…) ist kein Dimmen; Zurücksetzen (22) hebt es auf
  expect(claudeDraftIsHint(plain("x"), ansi("❯ \x1b[38;2;153;153;153mx"))).toBe(false);
  expect(claudeDraftIsHint(plain("x"), ansi("❯ \x1b[2m\x1b[22mx"))).toBe(false);
  expect(claudeDraftIsHint(plain("x"), ansi("❯ \x1b[1;2mx"))).toBe(true);
  // Kein Eingabefeld
  expect(claudeDraftIsHint("nichts", "nichts")).toBe(false);
});
