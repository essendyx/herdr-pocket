import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ChatFallbacks, excerpt, fallbackReason } from "../server/chatfallback.ts";
import { findTranscript, transcriptPath } from "../server/transcript.ts";
import { buildSnapshot, liveDir } from "../server/model.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "chatfb-"));
const SID = "62988cc5-5df3-470a-9184-d5bc628d17dd";

test("liveDir entfernt das Anhängsel eines gelöschten Ordners", () => {
  expect(liveDir("/home/a/src/app-wt (deleted)")).toBe("/home/a/src/app-wt");
  expect(liveDir("/home/a/src/app")).toBe("/home/a/src/app");
});

test("transcriptPath: gelöschter Worktree zeigt auf denselben Projektordner wie vorher", () => {
  expect(transcriptPath("/home/a/src/app-wt (deleted)", "x", "/r")).toBe(transcriptPath("/home/a/src/app-wt", "x", "/r"));
  expect(transcriptPath("/home/a/src/app_wt", "x", "/r")).toBe("/r/-home-a-src-app-wt/x.jsonl");
});

test("buildSnapshot: Agent in gelöschtem Worktree hat Ordner und Projekt ohne (deleted)", () => {
  const p = { pane_id: "w1:p1", agent: "claude", agent_status: "done", workspace_id: "w1", tab_id: "t1",
    cwd: "/home/a/src/app-feat (deleted)", foreground_cwd: "/home/a/src/app-feat (deleted)", agent_session: { value: SID } };
  const a = buildSnapshot([p], [], undefined, 1).agents[0];
  expect(a.cwd).toBe("/home/a/src/app-feat");
  expect(a.home).toBe("/home/a/src/app-feat");
  expect(a.project).toBe("app-feat");
});

test("findTranscript: erst die bekannten Ordner, sonst Suche über alle Projektordner", () => {
  const root = tmp();
  try {
    // Claude startete in /home/a/src/app, der Vordergrundprozess steht gerade woanders
    mkdirSync(join(root, "-home-a-src-app"), { recursive: true });
    writeFileSync(join(root, "-home-a-src-app", SID + ".jsonl"), "{}\n");
    expect(findTranscript(SID, ["/home/a/src/app"], root)).toBe(join(root, "-home-a-src-app", SID + ".jsonl"));
    expect(findTranscript(SID, ["/tmp/build", "/home/a/src/app/sub"], root)).toBe(join(root, "-home-a-src-app", SID + ".jsonl"));
    expect(findTranscript(SID, ["/home/a/src/app (deleted)"], root)).toBe(join(root, "-home-a-src-app", SID + ".jsonl"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("findTranscript: fehlende Datei, Fehlschlag gilt kurz, danach wird neu gesucht", () => {
  const root = tmp();
  try {
    const sid = "aaaaaaaa-0000-0000-0000-000000000001";
    expect(findTranscript(sid, ["/x"], root, 1000)).toBeNull();
    mkdirSync(join(root, "-y"), { recursive: true });
    writeFileSync(join(root, "-y", sid + ".jsonl"), "{}\n");
    expect(findTranscript(sid, ["/x"], root, 2000)).toBeNull();          // noch im Zwischenspeicher
    expect(findTranscript(sid, ["/x"], root, 20_000)).toBe(join(root, "-y", sid + ".jsonl"));
    expect(findTranscript("../etc/passwd", [], root)).toBeNull();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("fallbackReason: nur echte Rückfälle, kein Startbildschirm, keine Sitzung ohne ID", () => {
  const base = { sessionId: SID, hasInfo: false, fileFound: false, screen: "› Hallo\n  ⎿ fertig", welcome: false };
  expect(fallbackReason(base)).toBe("transcript-missing");
  expect(fallbackReason({ ...base, fileFound: true })).toBe("parse-failed");
  expect(fallbackReason({ ...base, hasInfo: true })).toBeNull();
  expect(fallbackReason({ ...base, sessionId: null })).toBeNull();
  expect(fallbackReason({ ...base, screen: null })).toBeNull();
  expect(fallbackReason({ ...base, screen: "  \n " })).toBeNull();
  expect(fallbackReason({ ...base, welcome: true })).toBeNull();
});

test("excerpt: letzte Zeilen ohne Steuerzeichen, begrenzt", () => {
  const s = Array.from({ length: 60 }, (_, i) => "\x1b[31mZeile " + i + "\x1b[0m   ").join("\n") + "\n\n";
  const e = excerpt(s, 3);
  expect(e).toBe("Zeile 57\nZeile 58\nZeile 59");
  expect(excerpt("x".repeat(5000), 40, 100).length).toBe(100);
});

test("ChatFallbacks: protokolliert mit Agent, Version und Ausschnitt, gleicher Vorfall nur alle 10 Minuten", () => {
  const dir = tmp();
  try {
    const file = join(dir, "sub", "chat-fallbacks.jsonl"), logs: string[] = [];
    const fb = new ChatFallbacks(file, m => logs.push(m), 3);
    const inc = { reason: "transcript-missing" as const, pane: "w1:p1", kind: "claude", version: "2.1.346", project: "app", status: "done",
      cwd: "/home/a/src/app", home: "/home/a/src/app", sessionId: SID, expected: ["/r/-home-a-src-app/" + SID + ".jsonl"], screen: "Zeile 1\nZeile 2" };
    expect(fb.record(inc, 1000)).toBe(true);
    expect(fb.record(inc, 2000)).toBe(false);
    expect(fb.record(inc, 1000 + 11 * 60_000)).toBe(true);
    expect(fb.record({ ...inc, reason: "parse-failed", transcript: "{kaputt" }, 3000)).toBe(true);
    const l = fb.list();
    expect(l.length).toBe(3);
    expect(l[0]).toMatchObject({ kind: "claude", version: "2.1.346", sessionId: SID, screen: "Zeile 1\nZeile 2", reason: "transcript-missing" });
    expect(l[2].transcript).toBe("{kaputt");
    expect(logs.length).toBe(3);
    expect(logs[0]).toContain("Chat zeigt Terminal statt Verlauf (transcript-missing)");
    expect(logs[0]).toContain("claude 2.1.346");
    // Nur die letzten keep Einträge bleiben
    for (let i = 0; i < 5; i++) fb.record({ ...inc, pane: "w9:p" + i }, 5000);
    expect(fb.list().length).toBe(3);
    expect(readFileSync(file, "utf8").endsWith("\n")).toBe(true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("ChatFallbacks: nicht schreibbare Datei bricht nichts ab", () => {
  const fb = new ChatFallbacks("/proc/gibt-es-nicht/x.jsonl", () => {});
  expect(fb.record({ reason: "transcript-missing", pane: "p", kind: "codex", version: "", project: "x", status: "idle", cwd: "/", sessionId: "s", expected: [], screen: "a" })).toBe(true);
  expect(fb.list()).toEqual([]);
  expect(existsSync("/proc/gibt-es-nicht")).toBe(false);
});
