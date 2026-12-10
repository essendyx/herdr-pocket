import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { claudePaneSessions, classicTuiSettings } from "../server/claudesessions.ts";

// Nachgebautes /proc und ~/.claude/sessions: pid, Startzeit, Pane, Sitzungsdatei
function fake(list: { pid: number; start: number; pane: string | null; sid?: string; procStart?: string | null; kind?: string; socket?: string; alive?: boolean }[]) {
  const proc = mkdtempSync(join(tmpdir(), "proc-"));
  const home = mkdtempSync(join(tmpdir(), "home-"));
  const sdir = join(home, ".claude", "sessions"); mkdirSync(sdir, { recursive: true });
  for (const p of list) {
    if (p.alive !== false) {
      const d = join(proc, String(p.pid)); mkdirSync(d);
      const env = ["PATH=/bin", ...(p.pane ? ["HERDR_PANE_ID=" + p.pane] : []), ...(p.socket ? ["HERDR_SOCKET_PATH=" + p.socket] : [])];
      writeFileSync(join(d, "environ"), env.join("\0") + "\0");
      // Feld 22 ist die Startzeit; der Name in Klammern darf Leerzeichen enthalten
      const rest = Array.from({ length: 50 }, (_, i) => (i === 19 ? String(p.start) : "0"));
      writeFileSync(join(d, "stat"), `${p.pid} (claude x) ${rest.join(" ")}`);
    }
    if (p.sid) writeFileSync(join(sdir, p.pid + ".json"), JSON.stringify({
      pid: p.pid, sessionId: p.sid, kind: p.kind ?? "interactive", ...(p.procStart === null ? {} : { procStart: p.procStart ?? String(p.start) }),
    }));
  }
  return { proc, home };
}

test("Claude-Sitzung je Fenster aus ~/.claude/sessions: aktuelle ID statt der von herdr gemerkten", () => {
  const { proc, home } = fake([
    { pid: 100, start: 5000, pane: "wR:p8", sid: "1f303e4b" },
    { pid: 200, start: 6000, pane: "wR:p6", sid: "6beac065" },
    { pid: 300, start: 7000, pane: null, sid: "ohne-fenster" },
  ]);
  const m = claudePaneSessions(home, proc);
  expect(m.get("wR:p8")).toEqual({ sid: "1f303e4b", pid: 100 });
  expect(m.get("wR:p6")?.sid).toBe("6beac065");
  expect(m.size).toBe(2);
});

test("Beendete Prozesse, neu vergebene PIDs und claude -p zählen nicht", () => {
  const { proc, home } = fake([
    { pid: 100, start: 5000, pane: "w1:p1", sid: "tot", alive: false },
    { pid: 101, start: 9999, pane: "w1:p2", sid: "alte-datei", procStart: "1234" },
    { pid: 102, start: 5000, pane: "w1:p3", sid: "druck", kind: "print" },
  ]);
  expect(claudePaneSessions(home, proc).size).toBe(0);
});

test("Ältere Claude-Versionen ohne procStart: die Datei zählt, solange der Prozess lebt", () => {
  const { proc, home } = fake([{ pid: 100, start: 5000, pane: "w1:p1", sid: "alt", procStart: null }]);
  expect(claudePaneSessions(home, proc).get("w1:p1")?.sid).toBe("alt");
});

test("Ruft der Agent selbst claude auf, bleibt der zuerst gestartete der Agent des Fensters", () => {
  const { proc, home } = fake([
    { pid: 500, start: 9000, pane: "w1:p1", sid: "kind" },
    { pid: 100, start: 5000, pane: "w1:p1", sid: "agent" },
  ]);
  expect(claudePaneSessions(home, proc).get("w1:p1")?.sid).toBe("agent");
});

test("Nur Prozesse dieses herdr, wenn ein Socket vorgegeben ist", () => {
  const { proc, home } = fake([
    { pid: 100, start: 5000, pane: "w1:p1", sid: "hier", socket: "/a/herdr.sock" },
    { pid: 200, start: 5000, pane: "w1:p2", sid: "fremd", socket: "/b/herdr.sock" },
    { pid: 300, start: 5000, pane: "w1:p3", sid: "ohne-socket" },
  ]);
  const m = claudePaneSessions(home, proc, "/a/herdr.sock");
  expect([...m.keys()].sort()).toEqual(["w1:p1", "w1:p3"]);
});

test("Ohne Sitzungsordner: leer, kein Fehler", () => {
  expect(claudePaneSessions(mkdtempSync(join(tmpdir(), "leer-")), "/nicht/da").size).toBe(0);
});

test("Klassische Oberfläche: Einstellungsdatei für --settings, nicht bei Pfaden mit Leerzeichen", () => {
  const d = mkdtempSync(join(tmpdir(), "state-"));
  const f = classicTuiSettings(d)!;
  expect(f).toBe(join(d, "claude-tui.json"));
  expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ tui: "classic" });
  expect(classicTuiSettings(join(d, "mit leerzeichen"))).toBeNull();
});
