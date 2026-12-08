// Fehler zu einem Chat melden: Paket, Schwärzen, Bilder, Ansicht, Einreichen über die Inbox, KI-Antwort
import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { buildBundle, chatTail, cleanView, ChatReportError, dateiListe, einreichen, feedMarkdown, imageType, inhaltAus, ladeLocal, nochmalEinreichen, optimizeInput, parseOptimized, Pending, readErrors, readShots, saveLocal, severityOf, type Bundle, type EinreichenDeps, type ReportInput } from "../server/chatreport.ts";
import { instVersion } from "../server/inbox.ts";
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
  expect([...b.files.keys()].sort()).toEqual(["README.md", "ansicht.html", "chat.md", "client-fehler.txt", "diagnose.txt", "feed.json", "meta.json", "screenshots/1.png", "transkript.jsonl"]);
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

test("Paket: Titel und Länge der Beschreibung werden geprüft", () => {
  expect(() => buildBundle(input({ title: "ab" }))).toThrow(ChatReportError);
  // Beschreibung ist freiwillig, der Verlauf zeigt den Fehler
  expect(() => buildBundle(input({ text: "" }))).not.toThrow();
  expect(() => buildBundle(input({ text: "x".repeat(20_001) }))).toThrow(ChatReportError);
});

test("Bilder: nur echte PNG, JPEG, WebP, höchstens sechs", () => {
  expect(imageType(new Uint8Array(PNG))).toBe("png");
  expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
  expect(imageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
  expect(imageType(new TextEncoder().encode("<svg onload=x>"))).toBeNull();
  expect(readShots([{ data: "data:image/png;base64," + PNG.toString("base64") }])[0].name).toBe("1.png");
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
  expect(existsSync(join(out, "screenshots", "1.png"))).toBe(true);
  expect(readFileSync(join(out, "chat.md"), "utf8")).toContain("Bau den Login um");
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

// ---------- Einreichen über die Inbox ----------
// Nachbau der Prüfung des Dienstes (herdr-pocket-inbox, src/module/chat.ts): was hier durchfällt, lehnt die Inbox mit 400
// oder 413 ab. Bewusst abgeschrieben statt importiert, das andere Repo ist kein Teil der App.
const MiB = 1024 * 1024;
const FEST = new Set(["README.md", "chat.md", "feed.json", "meta.json", "diagnose.txt", "client-fehler.txt", "ansicht.html"]);
const ROH = new Set(["transkript.jsonl", "transkript.txt"]);
const BILD = /^screenshots\/[1-6]\.(png|jpg|webp)$/;
const grenzeWieInbox = (p: string) => BILD.test(p) ? 5 * MiB : p === "ansicht.html" ? 4 * MiB : ROH.has(p) ? 8 * MiB : 4 * MiB;
function pruefeWieInbox(inhalt: any): string | null {
  if (typeof inhalt !== "object" || !inhalt || Array.isArray(inhalt)) return "Inhalt ungültig";
  for (const k of Object.keys(inhalt)) if (!["titel", "schwere", "zusammenfassung", "dateien"].includes(k)) return "Unbekanntes Feld " + k;
  if (typeof inhalt.titel !== "string") return "Titel kein Text";
  if (inhalt.titel.trim().length < 4 || inhalt.titel.trim().length > 200) return "Titellänge roh";
  // wie titelSauber des Dienstes: ANSI, Steuer- und Richtungszeichen raus, dann mindestens 4 Zeichen
  const t = inhalt.titel.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u0085\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  if (t.length < 4) return "Titellänge";
  if (!["low", "mid", "high", "block"].includes(inhalt.schwere)) return "Schwere";
  if (typeof inhalt.zusammenfassung !== "string" || inhalt.zusammenfassung.length > 60_000) return "Zusammenfassung";
  if (!Array.isArray(inhalt.dateien) || inhalt.dateien.length > 16) return "Dateien";
  const gesehen = new Set<string>(); let roh = false;
  for (const e of inhalt.dateien) {
    if (typeof e !== "object" || !e || Object.keys(e).some(k => k !== "pfad" && k !== "b64")) return "Dateieintrag";
    const p = e.pfad;
    if (typeof p !== "string" || !(FEST.has(p) || ROH.has(p) || BILD.test(p))) return "Unerlaubter Pfad " + p;
    if (gesehen.has(p)) return "doppelt " + p; gesehen.add(p);
    if (ROH.has(p)) { if (roh) return "zwei Rohverläufe"; roh = true; }
    if (typeof e.b64 !== "string" || e.b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(e.b64)) return "base64 " + p;
    const d = new Uint8Array(Buffer.from(e.b64, "base64"));
    if (!d.length) return "leer " + p;
    if (d.length > grenzeWieInbox(p)) return "zu groß " + p;
    if (BILD.test(p) && imageType(d) !== p.slice(p.lastIndexOf(".") + 1)) return "Bildtyp " + p;
  }
  return null;
}
const b64 = (d: Uint8Array) => Buffer.from(d).toString("base64");
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

test("Inhalt für die Inbox: genau die Dateien des Pakets als base64, besteht die Prüfung des Dienstes", () => {
  const b = buildBundle(input({ raw: { name: "transkript.jsonl", text: '{"a":1}\n' }, view: "<html>ok</html>", shots: readShots([{ data: PNG.toString("base64") }, { data: b64(JPG) }]) }), "2026-12-08-aaaaaa");
  const i = inhaltAus(b);
  expect(pruefeWieInbox(i)).toBeNull();
  expect(i.titel).toBe("Login hängt");
  expect(i.schwere).toBe("high");
  expect(i.zusammenfassung).toBe(b.summary);
  expect(Object.fromEntries(i.dateien.map(f => [f.pfad, f.b64]))).toEqual(Object.fromEntries([...b.files].map(([p, d]) => [p, b64(d)])));
  expect(i.dateien.map(f => f.pfad)).toContain("screenshots/2.jpg");
});

test("Inhalt für die Inbox: Rohverlauf von Codex und Antigravity heißt transkript.jsonl, alte Namen werden umgesetzt", () => {
  const files = new Map<string, Uint8Array>([["README.md", new TextEncoder().encode("# x")], ["codex-sitzung.jsonl", new TextEncoder().encode("{}\n")],
    ["screenshots/01.png", new Uint8Array(PNG)], ["fremd.exe", new Uint8Array([1])], ["client-fehler.txt", new Uint8Array(0)]]);
  const i = inhaltAus({ id: "2026-12-08-bbbbbb", title: "Alter Bericht", severity: "low", files, summary: "s" });
  expect(i.dateien.map(f => f.pfad).sort()).toEqual(["README.md", "screenshots/1.png", "transkript.jsonl"]);
  expect(pruefeWieInbox(i)).toBeNull();
});

test("Inhalt für die Inbox: zu große Dateien werden gekürzt oder weggelassen statt abgelehnt", () => {
  const big = (n: number, z = "x") => new TextEncoder().encode((z.repeat(99) + "\n").repeat(Math.ceil(n / 100)));
  const feedBig = new TextEncoder().encode(JSON.stringify(Array.from({ length: 50_000 }, (_, k) => ({ t: "text", v: k + " " + "y".repeat(100) }))));
  const files = new Map<string, Uint8Array>([["README.md", big(100)], ["chat.md", big(5 * MiB)], ["transkript.jsonl", big(9 * MiB)],
    ["ansicht.html", big(4.5 * MiB)], ["feed.json", feedBig]]);
  expect(feedBig.length).toBeGreaterThan(4 * MiB);
  const i = inhaltAus({ id: "2026-12-08-cccccc", title: "Groß", severity: "mid", files, summary: "z".repeat(70_000) });
  expect(pruefeWieInbox({ ...i, titel: "Großer Bericht" })).toBeNull();
  const pfade = i.dateien.map(f => f.pfad);
  expect(pfade).toContain("chat.md");
  expect(pfade).toContain("transkript.jsonl");
  expect(pfade).not.toContain("ansicht.html");
  const feed = JSON.parse(Buffer.from(i.dateien.find(f => f.pfad === "feed.json")!.b64, "base64").toString());
  expect(feed.at(-1).v).toStartWith("49999 ");   // das Ende des Verlaufs bleibt
  expect(i.zusammenfassung.length).toBeLessThanOrEqual(60_000);
  // Gesamtbudget 20 MiB (base64): der Rohverlauf wird gekürzt statt ganz weggelassen
  const summe = i.zusammenfassung.length + i.dateien.reduce((n, f) => n + f.b64.length, 0);
  expect(summe).toBeLessThanOrEqual(20 * MiB);
  expect(Buffer.from(i.dateien.find(f => f.pfad === "transkript.jsonl")!.b64, "base64").length).toBeLessThan(8 * MiB);
  const marks = Object.fromEntries(dateiListe({ id: "2026-12-08-cccccc", title: "Groß", severity: "mid", files, summary: "z".repeat(70_000) }).map(x => [x.path, x.mark ?? ""]));
  expect(marks).toEqual({ "README.md": "", "chat.md": "gekürzt", "transkript.jsonl": "gekürzt", "ansicht.html": "nur lokal", "feed.json": "gekürzt" });
});

test("Inhalt für die Inbox: höchstens 20 MiB, was nicht mehr passt, bleibt lokal und ist so markiert", () => {
  const big = (n: number) => new TextEncoder().encode(("x".repeat(99) + "\n").repeat(Math.ceil(n / 100)));
  const png = (n: number) => { const d = new Uint8Array(n); d.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return d; };
  const files = new Map<string, Uint8Array>([["README.md", big(100)], ["chat.md", big(3 * MiB)], ["transkript.jsonl", big(7 * MiB)], ["ansicht.html", big(3 * MiB)],
    ["screenshots/1.png", png(4 * MiB)], ["screenshots/2.png", png(4 * MiB)], ["screenshots/3.png", png(4 * MiB)]]);
  const b = { id: "2026-12-08-dddddd", title: "Sehr groß", severity: "mid" as const, files, summary: "s" };
  const i = inhaltAus(b);
  const summe = i.zusammenfassung.length + i.dateien.reduce((n, f) => n + f.b64.length, 0);
  expect(summe).toBeLessThanOrEqual(20 * MiB);
  expect(pruefeWieInbox(i)).toBeNull();
  const marks = Object.fromEntries(dateiListe(b).map(x => [x.path, x.mark ?? ""]));
  const gesendet = new Set(i.dateien.map(f => f.pfad));
  // Markierung passt genau zum gesendeten Inhalt
  for (const [p, d] of files) {
    if (!gesendet.has(p)) expect(marks[p]).toBe("nur lokal");
    else expect(marks[p]).toBe(Buffer.from(i.dateien.find(f => f.pfad === p)!.b64, "base64").length === d.length ? "" : "gekürzt");
  }
  expect(marks["ansicht.html"]).toBe("nur lokal");
  expect(gesendet.has("screenshots/1.png")).toBe(true);
});

test("Version für die Inbox: Release-Tag, sonst 0.0.0 mit Commit", () => {
  expect(instVersion("v1.23.2", "abcdef1234")).toBe("v1.23.2");
  expect(instVersion(null, "abcdef1234567")).toBe("0.0.0+abcdef1");
  expect(instVersion(null, "")).toBe("0.0.0+unbekannt");
  expect(instVersion("main", "zz")).toBe("0.0.0+unbekannt");
});

// Attrappe der Inbox: antwortet der Reihe nach mit den angegebenen Antworten, merkt sich jeden Rumpf
function fakeInbox(antworten: (Response | Error)[]) {
  const rumpfe: any[] = [];
  const f = (async (_u: any, init: any) => {
    rumpfe.push(JSON.parse(new TextDecoder().decode(init.body)));
    const a = antworten.shift() ?? new Response("{}", { status: 500 });
    if (a instanceof Error) throw a;
    return a;
  }) as unknown as typeof fetch;
  return { f, rumpfe };
}
const KEY = { key: "k".repeat(43), sign: async () => "sig" };
function deps(f: typeof fetch, o: Partial<EinreichenDeps> = {}): EinreichenDeps {
  return { fetch: f, inbox: "https://inbox.example", stateDir: mkdtempSync(join(tmpdir(), "cr-in-")), schluessel: async () => KEY,
    inst: () => ({ version: "v1.2.3", name: "Werkbank" }), ...o };
}
const ok = (nummer: string) => Response.json({ nummer }, { status: 202 });
const bundle = (id: string): Bundle => buildBundle(input({ shots: readShots([{ data: PNG.toString("base64") }]) }), id);

test("Einreichen: Inbox nimmt an, Antwort nur mit Nummer, lokale Kopie liegt, Rumpf mit art chat und ohne Kontakt", async () => {
  const { f, rumpfe } = fakeInbox([ok("2026-12-08-8e8f19")]);
  const d = deps(f), b = bundle("2026-12-08-111111");
  const local = saveLocal(d.stateDir, b);
  const r = await einreichen(d, b, local, "tok1");
  expect(r).toEqual({ id: b.id, local, nummer: "2026-12-08-8e8f19" });
  expect(existsSync(join(local, "chat.md"))).toBe(true);
  expect(rumpfe).toHaveLength(1);
  expect(rumpfe[0].art).toBe("chat");
  expect(rumpfe[0].turnstile).toBe("tok1");
  expect(rumpfe[0].inst).toEqual({ version: "v1.2.3", name: "Werkbank" });
  expect(rumpfe[0].inhalt.dateien.map((x: any) => x.pfad).sort()).toEqual([...b.files.keys()].sort());
  expect(rumpfe[0].inhalt.dateien.find((x: any) => x.pfad === "screenshots/1.png").b64).toBe(PNG.toString("base64"));
  // Schon eingereicht: Erneut senden schickt nichts mehr, sondern nennt die Nummer
  const zweit = fakeInbox([ok("nie")]);
  expect(await nochmalEinreichen({ ...d, fetch: zweit.f }, b.id, "tok2")).toEqual({ id: b.id, local, nummer: "2026-12-08-8e8f19" });
  expect(zweit.rumpfe).toHaveLength(0);
});

test("Einreichen: Captcha abgelaufen (403) meldet captcha, Paket bleibt lokal, mit neuem Token dasselbe Paket erneut", async () => {
  const { f, rumpfe } = fakeInbox([Response.json({ fehler: "Prüfung fehlgeschlagen" }, { status: 403 }), ok("2026-12-08-abcdef")]);
  const d = deps(f), b = bundle("2026-12-08-222222");
  const local = saveLocal(d.stateDir, b);
  const r = await einreichen(d, b, local, "alt");
  expect(r).toEqual({ id: b.id, local, gesendet: false, fehler: "Die Prüfung ist abgelaufen oder fehlgeschlagen. Bitte neu bestätigen.", captcha: true });
  const r2 = await nochmalEinreichen(d, b.id, "neu");
  expect(r2).toEqual({ id: b.id, local, nummer: "2026-12-08-abcdef" });
  expect(rumpfe[1].turnstile).toBe("neu");
  expect(rumpfe[1].inhalt).toEqual(rumpfe[0].inhalt);
});

test("Einreichen: Inbox nicht erreichbar, kein Wiederholversuch mit demselben Token, Bericht liegt lokal; Erneut senden schickt dasselbe Paket", async () => {
  const { f, rumpfe } = fakeInbox([new TypeError("fetch failed"), ok("2026-12-08-0f0f0f")]);
  const d = deps(f), b = bundle("2026-12-08-333333");
  const local = saveLocal(d.stateDir, b);
  const r = await einreichen(d, b, local, "t1");
  expect(r).toEqual({ id: b.id, local, gesendet: false, fehler: "Dienst gerade nicht erreichbar, bitte später erneut senden." });
  expect(rumpfe).toHaveLength(1);
  const r2 = await nochmalEinreichen(d, b.id, "t2");
  expect(r2).toEqual({ id: b.id, local, nummer: "2026-12-08-0f0f0f" });
  expect(rumpfe[1].turnstile).toBe("t2");
  expect(rumpfe[1].inhalt.dateien).toEqual(inhaltAus(b).dateien);
  expect(rumpfe[1].inhalt.zusammenfassung).toBe(b.summary);
});

test("Einreichen: ohne Inbox (HERDR_APP_INBOX_URL leer) nur lokal mit Hinweis, ohne Token keine Sendung", async () => {
  const { f, rumpfe } = fakeInbox([ok("x")]);
  const d = deps(f, { inbox: "" }), b = bundle("2026-12-08-444444");
  const local = saveLocal(d.stateDir, b);
  expect(await einreichen(d, b, local, "tok")).toEqual({ id: b.id, local, gesendet: false, fehler: "Einreichen ist abgeschaltet", aus: true });
  const d2 = deps(f);
  expect(await einreichen(d2, b, saveLocal(d2.stateDir, b), "")).toMatchObject({ gesendet: false, captcha: true });
  expect(rumpfe).toHaveLength(0);
});

test("Erneut senden: nur gültige Berichtsnummern, nichts außerhalb von reports/", async () => {
  const d = deps(fakeInbox([]).f);
  expect(ladeLocal(d.stateDir, "../../etc")).toBeNull();
  expect(ladeLocal(d.stateDir, "2026-12-08-999999")).toBeNull();
  expect(await nochmalEinreichen(d, "..%2f", "t")).toBeNull();
  // Ordner aus einer älteren Version ohne eigene Angaben: Titel und Schwere aus meta.json
  const dir = join(d.stateDir, "reports", "2026-12-08-555555");
  mkdirSync(join(dir, "screenshots"), { recursive: true });
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ title: "Alter Bericht", severity: "block" }));
  writeFileSync(join(dir, "chat.md"), "# Verlauf");
  writeFileSync(join(dir, "screenshots", "01.png"), PNG);
  const l = ladeLocal(d.stateDir, "2026-12-08-555555")!;
  expect(l.b.title).toBe("Alter Bericht");
  expect(l.b.severity).toBe("block");
  expect([...l.b.files.keys()].sort()).toEqual(["chat.md", "meta.json", "screenshots/01.png"]);
  expect(pruefeWieInbox(inhaltAus(l.b))).toBeNull();
});

test("Titel wie beim Dienst: nur Steuer- und Richtungszeichen gilt als leer, die Vorschau lehnt ab", () => {
  expect(() => buildBundle(input({ title: "\u202e\u202e\u202e\u202e" }))).toThrow("Bitte einen kurzen Titel angeben");
  expect(() => buildBundle(input({ title: "\x1b[31m\u0085a\u2066b" }))).toThrow("Bitte einen kurzen Titel angeben");
  // Altes Paket von der Platte mit so einem Titel: Ersatztitel statt Ablehnung durch den Dienst
  const i = inhaltAus({ id: "2026-12-08-dddddd", title: "\u202e\u202e\u202e\u202e\u0085", severity: "mid", files: new Map([["chat.md", new TextEncoder().encode("x")]]), summary: "" });
  expect(i.titel).toBe("Fehlerbericht 2026-12-08-dddddd");
  expect(pruefeWieInbox(i)).toBeNull();
  const j = inhaltAus({ id: "2026-12-08-dddddd", title: "Login \u202ehängt\u0085 sehr", severity: "mid", files: new Map(), summary: "" });
  expect(j.titel).toBe("Login hängt sehr");
});

test("Dateiliste der Vorschau: gekürzt oder nur lokal markiert", () => {
  const big = (n: number) => new TextEncoder().encode(("x".repeat(99) + "\n").repeat(Math.ceil(n / 100)));
  const files = new Map<string, Uint8Array>([["README.md", big(100)], ["chat.md", big(5 * MiB)], ["ansicht.html", big(4.5 * MiB)], ["fremd.bin", new Uint8Array([1])], ["client-fehler.txt", new Uint8Array(0)]]);
  const l = dateiListe({ id: "2026-12-08-eeeeee", title: "Groß", severity: "mid", files, summary: "" });
  const m = Object.fromEntries(l.map(x => [x.path, x.mark ?? ""]));
  expect(m).toEqual({ "README.md": "", "chat.md": "gekürzt", "ansicht.html": "nur lokal", "fremd.bin": "nur lokal", "client-fehler.txt": "nur lokal" });
  expect(l.find(x => x.path === "chat.md")!.size).toBe("5.0 MB");
});
