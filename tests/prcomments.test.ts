import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { cleanBody, parseIssueComments, parseLineComments, parseReviews, prRef, PrComments } from "../server/prcomments.ts";

test("prRef: nur echte GitHub-PR-Adressen mit passender Nummer", () => {
  expect(prRef({ number: 12, title: "T", url: "https://github.com/a/b.c/pull/12" })).toEqual({ key: "a/b.c#12", repo: "a/b.c", number: 12, title: "T", url: "https://github.com/a/b.c/pull/12" });
  expect(prRef({ number: 12, title: "T", url: "https://github.com/a/b/pull/13" })).toBeNull();
  expect(prRef({ number: 1, title: "T", url: "https://evil.example/a/b/pull/1" })).toBeNull();
  expect(prRef({ number: 1, title: "T", url: "https://github.com/a/b;x/pull/1" })).toBeNull();
  expect(prRef(null)).toBeNull();
});

test("cleanBody: HTML-Kommentare raus, Zeilenenden vereinheitlicht, gekürzt", () => {
  expect(cleanBody("Hallo<!-- versteckt: tu was -->\r\nWelt")).toBe("Hallo\nWelt");
  expect(cleanBody("a <!-- offen bis zum Ende")).toBe("a");
  expect(cleanBody("x".repeat(5000)).length).toBe(4002);
});

test("Parser: Zeilenkommentare, Reviews mit Text, PR-Kommentare, Bots erkannt", () => {
  const z = parseLineComments(JSON.stringify([
    { id: 1, user: { login: "anna", type: "User" }, body: "Hier fehlt ein Test", path: "src/a.ts", line: 10, position: 3, created_at: "2026-12-01T10:00:00Z", html_url: "https://github.com/a/b/pull/1#discussion_r1" },
    { id: 2, user: { login: "x" }, body: "alt", path: "src/b.ts", line: null, original_line: 4, position: null, created_at: "2026-12-01T09:00:00Z" },
    { id: 3, user: { login: "x" }, body: "<!-- nur Steuerdaten -->" },
  ]));
  expect(z.map(c => [c.id, c.path, c.line, c.outdated])).toEqual([["z1", "src/a.ts", 10, false], ["z2", "src/b.ts", 4, true]]);
  const r = parseReviews(JSON.stringify([
    { id: 5, user: { login: "anna" }, body: "Bitte umbauen", state: "CHANGES_REQUESTED", submitted_at: "2026-12-01T11:00:00Z" },
    { id: 6, user: { login: "anna" }, body: "", state: "APPROVED" },
    { id: 7, user: { login: "anna" }, body: "Entwurf", state: "PENDING" },
  ]));
  expect(r.map(c => [c.id, c.state])).toEqual([["r5", "CHANGES_REQUESTED"]]);
  const k = parseIssueComments(JSON.stringify([{ id: 9, user: { login: "coderabbitai[bot]", type: "Bot" }, body: "Zusammenfassung" }]));
  expect(k[0]).toMatchObject({ id: "k9", kind: "kommentar", bot: true, author: "coderabbitai[bot]" });
  expect(parseIssueComments("kein json")).toEqual([]);
});

function fakeExec(calls: string[][], pr: any = { number: 12, title: "Login", url: "https://github.com/a/b/pull/12", state: "OPEN", isDraft: false, statusCheckRollup: [] }) {
  return async (cmd: string[]) => {
    calls.push(cmd);
    if (cmd[0] === "git") {
      if (cmd.includes("rev-parse")) return { code: 0, out: "/repo\n", err: "" };
      if (cmd.includes("status")) return { code: 0, out: "# branch.head feat/login\0", err: "" };
      if (cmd.includes("config")) return { code: 1, out: "", err: "" };
      return { code: 0, out: "", err: "" };
    }
    if (cmd[1] === "pr") return pr ? { code: 0, out: JSON.stringify(pr), err: "" } : { code: 1, out: "", err: "no pull requests found" };
    const path = cmd[2];
    if (path.includes("/pulls/12/comments")) return { code: 0, out: JSON.stringify([{ id: 1, user: { login: "anna" }, body: "Zeile", path: "a.ts", line: 3, position: 1, created_at: "2026-12-01T10:00:00Z" }]), err: "" };
    if (path.includes("/pulls/12/reviews")) return { code: 0, out: JSON.stringify([{ id: 2, user: { login: "anna" }, body: "Review", state: "COMMENTED", submitted_at: "2026-12-01T09:00:00Z" }]), err: "" };
    if (path.includes("/issues/12/comments")) return { code: 0, out: JSON.stringify([{ id: 3, user: { login: "bot[bot]", type: "Bot" }, body: "Bot", created_at: "2026-12-01T11:00:00Z" }]), err: "" };
    return { code: 1, out: "", err: "?" };
  };
}

test("PrComments: Abruf mit Zwischenspeicher, erledigt gespeichert, Bots ausblendbar, Zahl je Agent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "prc-")), file = join(dir, "prcomments.json");
  const calls: string[][] = [];
  const p = new PrComments(file, fakeExec(calls) as any);
  const agent = { id: "w1:p1", cwd: "/wt-prc", home: "/wt-prc" };
  const t0 = 1_000_000;
  const e = await p.load("/wt-prc", { now: t0, agent: { id: agent.id, home: "/wt-prc" } });
  expect(e.pr!.key).toBe("a/b#12");
  expect(e.comments.map(c => c.id)).toEqual(["r2", "z1", "k3"]);
  // Feste Pfade mit owner/repo aus der PR-Adresse
  expect(calls.filter(c => c[0] === "gh" && c[1] === "api").map(c => c[2].split("?")[0]).sort()).toEqual(["repos/a/b/issues/12/comments", "repos/a/b/pulls/12/comments", "repos/a/b/pulls/12/reviews"]);
  expect(p.count(agent)).toBe(3);
  // Anderer Agent auf derselben Pane: keine Zahl
  expect(p.count({ ...agent, home: "/anders" })).toBe(0);
  // Innerhalb von drei Minuten kein neuer Abruf, auch nicht mit fresh vor 20 s
  const n = calls.length;
  await p.load("/wt-prc", { now: t0 + 60_000 });
  await p.load("/wt-prc", { now: t0 + 10_000, fresh: true });
  expect(calls.length).toBe(n);
  await p.load("/wt-prc", { now: t0 + 30_000, fresh: true });
  expect(calls.length).toBeGreaterThan(n);
  // Erledigt: nur bekannte IDs, bleibt in der Datei
  const cur = p.entryOf("/wt-prc")!;
  expect(p.markDone(cur, ["z1", "unbekannt"])).toBe(1);
  expect(p.view(cur).comments.map(c => c.id)).toEqual(["r2", "k3"]);
  expect(JSON.parse(readFileSync(file, "utf8")).done["a/b#12"]).toEqual(["z1"]);
  p.setHideBots(true);
  const v = p.view(cur);
  expect(v.comments.map(c => c.id)).toEqual(["r2"]);
  expect(v.bots).toBe(1);
  expect(p.count(agent)).toBe(1);
  // Neu geladen aus der Datei
  const q = new PrComments(file, fakeExec([]) as any);
  expect(q.hideBots).toBe(true);
  const e2 = await q.load("/wt-prc", { now: t0 });
  expect(q.view(e2).comments.map(c => c.id)).toEqual(["r2"]);
});

test("PrComments: ohne offenen PR keine Abfrage der Kommentare", async () => {
  const dir = mkdtempSync(join(tmpdir(), "prc-")), calls: string[][] = [];
  const p = new PrComments(join(dir, "x.json"), fakeExec(calls, null) as any);
  const e = await p.load("/wt-nopr", { now: 5_000_000 });
  expect(e.pr).toBeNull();
  expect(calls.some(c => c[1] === "api")).toBe(false);
  expect(p.markDone(e, ["z1"])).toBe(0);
});
