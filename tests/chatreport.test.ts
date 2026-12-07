// Fehler zu einem Chat melden: Paket, Schwärzen, Bilder, Ansicht, Issue-Text, Push über die Git-Daten-API, KI-Antwort
import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { buildBundle, chatTail, cleanView, ChatReportError, createIssue, feedMarkdown, imageType, issueText, optimizeInput, parseOptimized, Pending, pushBundle, readErrors, readShots, saveLocal, severityOf, type ReportInput } from "../server/chatreport.ts";
import type { FeedItem } from "../server/transcript.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const feed: FeedItem[] = [
  { t: "user", v: "Bau den Login um", at: Date.UTC(2026, 11, 7, 10, 0, 0) },
  { t: "text", v: "Mach ich. Token ist sk-ant-api03-abcdefghijklmnopqrstuvwxyz" },
  { t: "bash", cmd: "bun test", at: 1, out: "1 fail", err: "Error: boom" },
  { t: "diff", f: "/home/alex/app/server/login.ts", add: 2, del: 1, lines: ["@@ -1 +1,2 @@", "-a", "+b", "+c"] },
  { t: "tool", k: "Read", a: "server/login.ts", s: "ok" },
];
const input = (o: Partial<ReportInput> = {}): ReportInput => ({
  title: "Login hängt", text: "Nach dem Umbau hängt der Login bei 1 fail.", severity: "high",
  agent: { id: "w1:p1", kind: "claude", project: "app", title: "Login", status: "done", cwd: "/home/alex/app", sessionId: "abc-123", model: "opus", branch: "main", commit: "abc1234" },
  feed, truncated: false, diag: "App: abc1234 (main)\nGH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123", client: { ua: "Mozilla/5.0", viewport: "390x844" }, errors: ["GET /api/x: 500"],
  shots: [], ...o,
});
const text = (b: ReturnType<typeof buildBundle>, p: string) => new TextDecoder().decode(b.files.get(p)!);

test("Paket: alle Dateien, Geheimnisse geschwärzt, Pfade bleiben", () => {
  const b = buildBundle(input({ raw: { name: "transkript.jsonl", text: '{"x":"sk-ant-api03-abcdefghijklmnopqrstuvwxyz"}' }, view: "<html>ok</html>", shots: readShots([{ data: PNG.toString("base64") }]) }), "2026-12-07-aaaaaa");
  expect([...b.files.keys()].sort()).toEqual(["README.md", "ansicht.html", "chat.md", "client-fehler.txt", "diagnose.txt", "feed.json", "meta.json", "screenshots/01.png", "transkript.jsonl"]);
  for (const [p, d] of b.files) if (!p.startsWith("screenshots/")) expect(new TextDecoder().decode(d)).not.toContain("sk-ant-api03");
  expect(text(b, "diagnose.txt")).not.toContain("ghp_");
  // Pfade, die beim Beheben helfen, bleiben (anders als beim öffentlichen Melden)
  expect(text(b, "chat.md")).toContain("/home/alex/app/server/login.ts");
  expect(text(b, "chat.md")).toContain("#3 Befehl");
  expect(text(b, "chat.md")).toContain("Error: boom");
  expect(JSON.parse(text(b, "meta.json")).severity).toBe("high");
  expect(b.summary).toContain("| Schwere | Hoch |");
  expect(b.summary).toContain("`main` @ `abc1234`");
});

test("Paket: Titel und Beschreibung werden geprüft", () => {
  expect(() => buildBundle(input({ title: "ab" }))).toThrow(ChatReportError);
  expect(() => buildBundle(input({ text: "kurz" }))).toThrow(ChatReportError);
  expect(() => buildBundle(input({ text: "x".repeat(20_001) }))).toThrow(ChatReportError);
});

test("Bilder: nur echte PNG, JPEG, WebP, höchstens sechs", () => {
  expect(imageType(new Uint8Array(PNG))).toBe("png");
  expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
  expect(imageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
  expect(imageType(new TextEncoder().encode("<svg onload=x>"))).toBeNull();
  expect(readShots([{ data: "data:image/png;base64," + PNG.toString("base64") }])[0].name).toBe("01.png");
  expect(() => readShots([{ data: Buffer.from("<svg/>").toString("base64"), type: "image/png" }])).toThrow("Nur PNG");
  expect(() => readShots(Array(7).fill({ data: PNG.toString("base64") }))).toThrow("Höchstens 6");
  expect(readShots(undefined)).toEqual([]);
});

test("Ansicht: Skripte, Ereignisse und Rahmen fliegen raus", () => {
  const v = cleanView('<div onclick="x()">a</div><script>alert(1)</script><iframe src="y"></iframe><a href="javascript:z">b</a>')!;
  expect(v).not.toMatch(/script|onclick|iframe|javascript:/i);
  expect(v).toContain(">a</div>");
  expect(cleanView("")).toBeUndefined();
  expect(readErrors(Array(80).fill("x".repeat(2000)))).toHaveLength(50);
  expect(readErrors("nein")).toEqual([]);
});

test("Issue: Screenshots aus dem Branch, Weg zum Paket, Länge begrenzt", () => {
  const b = buildBundle(input({ shots: readShots([{ data: PNG.toString("base64") }]) }), "2026-12-07-bbbbbb");
  const t = issueText(b, "me/reports");
  expect(t).toContain("https://github.com/me/reports/blob/report/2026-12-07-bbbbbb/reports/2026-12-07-bbbbbb/screenshots/01.png?raw=true");
  expect(t).toContain("git fetch https://github.com/me/reports report/2026-12-07-bbbbbb");
  expect(t).toContain("Letzte Einträge im Verlauf");
  const big = buildBundle(input({ feed: Array.from({ length: 400 }, (_, i) => ({ t: "text", v: "Antwort " + i + " " + "x".repeat(400) }) as FeedItem) }));
  expect(issueText(big, "me/reports").length).toBeLessThanOrEqual(60_000);
});

test("Verlauf: Codeblöcke mit Backticks im Inhalt bleiben heil", () => {
  const md = feedMarkdown([{ t: "bash", cmd: "cat x", at: 1, out: "```\ninnen\n```" }], "Claude Code");
  expect(md).toContain("````\n```\ninnen\n```\n````");
  expect(chatTail("### #1 A\n\nx\n### #2 B\n\ny", 12)).toBe("…\n### #2 B\n\ny");
});

test("Lokal speichern legt alle Dateien ab", () => {
  const dir = mkdtempSync(join(tmpdir(), "cr-"));
  const b = buildBundle(input({ shots: readShots([{ data: PNG.toString("base64") }]) }), "2026-12-07-cccccc");
  const out = saveLocal(dir, b);
  expect(out).toBe(join(dir, "reports", "2026-12-07-cccccc"));
  expect(existsSync(join(out, "screenshots", "01.png"))).toBe(true);
  expect(readFileSync(join(out, "chat.md"), "utf8")).toContain("Bau den Login um");
});

test("Push: Blobs, Baum, Commit und Branch über gh api, dann Issue mit Label", async () => {
  const calls: string[][] = [], bodies: any[] = [];
  const exec = async (cmd: string[]) => {
    calls.push(cmd);
    const i = cmd.indexOf("--input"); if (i > 0) bodies.push(JSON.parse(readFileSync(cmd[i + 1], "utf8")));
    const path = cmd[2] || "";
    if (cmd[1] === "issue") return { code: 0, out: "https://github.com/me/reports/issues/7\n", err: "" };
    if (cmd.includes("--jq")) return { code: 0, out: "main\n", err: "" };
    if (path.endsWith("git/ref/heads/main")) return { code: 0, out: JSON.stringify({ object: { sha: "p1" } }), err: "" };
    if (path.endsWith("git/commits/p1")) return { code: 0, out: JSON.stringify({ tree: { sha: "t0" } }), err: "" };
    if (path.endsWith("git/blobs")) return { code: 0, out: JSON.stringify({ sha: "b" + bodies.length }), err: "" };
    if (path.endsWith("git/trees")) return { code: 0, out: JSON.stringify({ sha: "t1" }), err: "" };
    if (path.endsWith("git/commits")) return { code: 0, out: JSON.stringify({ sha: "c1" }), err: "" };
    if (path.endsWith("git/refs")) return { code: 0, out: "{}", err: "" };
    return { code: 1, out: "", err: "unerwartet " + cmd.join(" ") };
  };
  const b = buildBundle(input(), "2026-12-07-dddddd");
  expect(await pushBundle(exec, "gh", "me/reports", b)).toBe("c1");
  const tree = bodies.find(x => x.base_tree);
  expect(tree.base_tree).toBe("t0");
  expect(tree.tree.map((x: any) => x.path)).toContain("reports/2026-12-07-dddddd/chat.md");
  expect(bodies.find(x => x.ref)).toEqual({ ref: "refs/heads/report/2026-12-07-dddddd", sha: "c1" });
  expect(bodies.find(x => x.message).parents).toEqual(["p1"]);
  expect(await createIssue(exec, "gh", "me/reports", b)).toBe("https://github.com/me/reports/issues/7");
  expect(calls.at(-1)).toContain("--label");
});

test("Push: Fehler von GitHub kommt als ChatReportError", async () => {
  const exec = async () => ({ code: 1, out: "", err: "HTTP 404" });
  await expect(pushBundle(exec, "gh", "me/reports", buildBundle(input()))).rejects.toThrow("nicht erreichbar");
});

test("Vorschau bleibt 30 Minuten und nur einmal abholbar", () => {
  const p = new Pending(1000, 2), b = buildBundle(input(), "x1");
  p.put(b, 0);
  expect(p.take("x1", 2000)).toBeNull();
  p.put(b, 0);
  expect(p.take("x1", 500)).toBe(b);
  expect(p.take("x1", 500)).toBeNull();
  p.put(buildBundle(input(), "a"), 0); p.put(buildBundle(input(), "b"), 0); p.put(buildBundle(input(), "c"), 0);
  expect(p.take("a", 1)).toBeNull();
  expect(p.take("c", 1)?.id).toBe("c");
});

test("KI: Eingabe mit geschwärztem Verlauf, Antwort in Titel und Text getrennt", () => {
  const u = optimizeInput("", "geht nicht", input().agent, feed);
  expect(u).toContain("Bau den Login um");
  expect(u).not.toContain("sk-ant-api03");
  expect(parseOptimized("Titel: Login hängt nach Umbau\n\n## Zusammenfassung\nx", "alt")).toEqual({ title: "Login hängt nach Umbau", text: "## Zusammenfassung\nx" });
  expect(parseOptimized("**Titel:** A\n\nB", "alt")).toEqual({ title: "A", text: "B" });
  expect(parseOptimized("nur Text", "alt")).toEqual({ title: "alt", text: "nur Text" });
  expect(severityOf("block")).toBe("block");
  expect(severityOf("x")).toBe("mid");
});
