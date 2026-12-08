import { test, expect } from "bun:test";
import { redact, prepare, sealReport, unsealReport, inhaltVon, meldungEinreichen } from "../server/bugreport.ts";
import { titelSauber } from "../server/inbox.ts";

const ctx = { home: "/home/max", user: "max", host: "werkbank" };

test("Schwärzen: Schlüssel, Tokens, Adressen, Pfade, Nutzer und Rechner", () => {
  const t = [
    "key sk-ant-api03-abcdefghijklmnopqrstuv", "groq gsk_abcdefghijklmnop1234", "gh ghp_abcdefghijklmnopqrstuvwxyz0123",
    "tg 123456789:AAabcdefghijklmnopqrstuvwxyz0123456789", "Authorization: Bearer abcdefghijklmnop0123456789",
    "jwt eyJhbGciOiJI.eyJzdWIiOiIxMjM0.c2lnbmF0dXJlXzEyMw", "password=hunter2hunter2", "Mail an max.mustermann@firma.de",
    "Server 192.168.1.20 und 127.0.0.1", "Pfad /home/max/src/app und /home/anna/x", "Nutzer max auf werkbank",
    "https://user:pass@example.com/x", "commit 0123456789abcdef0123456789abcdef01234567",
  ].join("\n");
  const r = redact(t, ctx);
  for (const bad of ["sk-ant-api03", "gsk_abc", "ghp_abc", "AAabcdef", "abcdefghijklmnop0123456789", "eyJhbGci", "hunter2", "mustermann", "firma.de", "192.168", "/home/max", "anna", "werkbank", "user:pass"])
    expect(r).not.toContain(bad);
  expect(r).toContain("127.0.0.1");
  expect(r).toContain("~/src/app");
  expect(r).toContain("0123456789abcdef0123456789abcdef01234567");
  expect(r).toContain("<user> auf <host>");
});

test("Schwärzen: Variablen mit Präfix und Telegram-Token in Adressen", () => {
  // Erfundenes Token, zur Laufzeit zusammengesetzt: im Quelltext hielte es der Secret-Scan von GitHub für echt
  const TG = ["AAHdqTcvCH1v", "GWJxfSeofSAs", "0K5PALDsaw"].join("");
  const t = [
    "CLOUDFLARE_API_TOKEN=abcdef1234567890xyz", "DB_PASSWORD=hunter2secret", "HERDR_APP_AI_KEY=sk-abc123456789",
    "export my_secret: 'geheimwert99'",
    "https://api.telegram.org/bot123456789:" + TG + "/sendMessage",
  ].join("\n");
  const r = redact(t, ctx);
  for (const bad of ["abcdef1234567890xyz", "hunter2secret", "sk-abc123456789", "geheimwert99", TG])
    expect(r).not.toContain(bad);
  expect(r).toContain("CLOUDFLARE_API_TOKEN=<geheim>");
  expect(r).toContain("DB_PASSWORD=<geheim>");
  expect(r).toContain("HERDR_APP_AI_KEY=<geheim>");
  expect(r).toContain("https://api.telegram.org/bot<telegram-token>/sendMessage");
});

test("Schwärzen: normaler Text mit Token, Schlüssel und Passwort bleibt stehen", () => {
  const t = "Das token ist abgelaufen, der KEY_PATH fehlt und das Passwort wurde nicht gespeichert. Um 12:30 ging es wieder.";
  expect(redact(t, ctx)).toBe(t);
});

test("Schwärzen: Hostnamen der App, des Vorschau-Hosts und von Cloudflare Access, Ordnernamen der Projekte", () => {
  const c = { ...ctx, hosts: ["herdr.example.com", "preview-herdr.example.com", "meinteam.cloudflareaccess.com", ""], names: ["kundenportal", "geheim-projekt", "ab"] };
  const r = redact("App https://herdr.example.com/x, Vorschau preview-herdr.example.com, Login meinteam.cloudflareaccess.com, Ordner ~/src/kundenportal und geheim-projekt-2, ab und zu", c);
  for (const bad of ["herdr.example.com", "meinteam", "kundenportal", "geheim-projekt"]) expect(r).not.toContain(bad);
  expect(r).toContain("https://<host>/x");
  expect(r).toContain("Vorschau <host>");
  expect(r).toContain("~/src/<projekt>");
  // kurze Namen bleiben (sonst wäre jedes "ab" weg)
  expect(r).toContain("ab und zu");
  expect(r).toContain("<projekt>-2");
});


// Nachbau der Prüfung im Dienst (herdr-pocket-inbox, src/module/idee.ts und gemeinsam.ts): nur titel, text, diag;
// Titel 4 bis 200 und nach titelSauber mindestens 4, Text 10 bis 20000, Diagnose bis 12000 (jeweils nach trim).
function pruefeWieDienst(inhalt: any): string[] {
  const f: string[] = [];
  if (typeof inhalt !== "object" || !inhalt || Array.isArray(inhalt)) return ["inhalt"];
  for (const k of Object.keys(inhalt)) if (!["titel", "text", "diag"].includes(k)) f.push("unbekannt " + k);
  const t = (v: any, n: string, min: number, max: number) => { if (typeof v !== "string") { f.push(n + " kein Text"); return ""; } const x = v.trim(); if (x.length < min || x.length > max) f.push(n + " Länge " + x.length); return x; };
  const titel = t(inhalt.titel, "titel", 4, 200);
  if (titelSauber(titel).length < 4) f.push("titel sauber");
  t(inhalt.text, "text", 10, 20_000);
  if (inhalt.diag !== undefined) t(inhalt.diag, "diag", 0, 12_000);
  return f;
}

test("Vorbereiten: Pflichtfelder, geschwärzter Text ohne GitHub-Zusätze, Weg Inbox oder lokal", () => {
  expect(() => prepare({ title: "x", text: "lang genug hier" }, ctx, true)).toThrow("Titel");
  expect(() => prepare({ title: "‪‫‬ ab", text: "lang genug hier" }, ctx, true)).toThrow("Titel");
  expect(() => prepare({ title: "Geht nicht", text: "kurz" }, ctx, true)).toThrow("beschreiben");
  expect(() => prepare({ title: "Dunkles Design", text: "kurz", kind: "idea" }, ctx, true)).toThrow("wünschst");
  // Erst nach dem Schwärzen zählt die Länge: aus "/home/max/ab" wird "~/ab"
  expect(() => prepare({ title: "Geht nicht", text: "/home/max/ab" }, ctx, true)).toThrow("beschreiben");
  const p = prepare({ title: "Fehler bei max", text: "  Absturz in /home/max/src  ", diag: "App: abc\nsk-ant-xyzxyzxyzxyzxyz" }, ctx, true);
  expect(p).toEqual({ kind: "bug", title: "Fehler bei <user>", text: "Absturz in ~/src", diag: "App: abc\n<schlüssel>", via: "inbox" });
  expect(prepare({ title: "Geht nicht", text: "Beschreibung hier" }, ctx, false)).toEqual({ kind: "bug", title: "Geht nicht", text: "Beschreibung hier", via: "local" });
  expect(prepare({ title: "Dunkles Design", text: "Bitte ein dunkles Design", kind: "idea" }, ctx, true).kind).toBe("idea");
  // Nichts mehr von GitHub: kein Repo, kein Label, keine Fußzeile, keine Adresse
  expect(JSON.stringify(p)).not.toMatch(/github|repo|label|Gemeldet aus der App/i);
});

test("Vorbereiten: Kontakt nur, wenn angegeben, ungeschwärzt, ohne Steuerzeichen, höchstens 200 Zeichen", () => {
  expect(prepare({ title: "Geht nicht", text: "Beschreibung hier", kontakt: "   " }, ctx, true)).not.toHaveProperty("kontakt");
  expect(prepare({ title: "Geht nicht", text: "Beschreibung hier", kontakt: " max@example.org‮\n " }, ctx, true).kontakt).toBe("max@example.org");
  expect(prepare({ title: "Geht nicht", text: "Beschreibung hier", kontakt: "a".repeat(300) }, ctx, true).kontakt).toHaveLength(200);
});

test("Inhalt für die Inbox: genau Titel, Text und Diagnose der Vorschau, besteht die Prüfung des Dienstes", () => {
  const p = prepare({ title: "  Fehler\tbeim\nStart  ", text: "Absturz beim Start der App", diag: "x".repeat(30_000) }, ctx, true);
  const i = inhaltVon(p);
  expect(i).toEqual({ titel: p.title, text: p.text, diag: p.diag });
  expect(pruefeWieDienst(i)).toEqual([]);
  expect(i.diag!.length).toBeLessThanOrEqual(12_000);
  expect(inhaltVon(prepare({ title: "Geht nicht", text: "Beschreibung hier" }, ctx, true))).toEqual({ titel: "Geht nicht", text: "Beschreibung hier" });
  // Langer Titel: höchstens 200, kein halbes Ersatzzeichenpaar
  const lang = prepare({ title: "a".repeat(199) + "😀😀", text: "Beschreibung hier" }, ctx, true);
  expect(lang.title.length).toBeLessThanOrEqual(200);
  expect(lang.title).not.toMatch(/[\ud800-\udbff]$/);
  expect(pruefeWieDienst(inhaltVon(lang))).toEqual([]);
  // Schwärzen macht den Text länger (Adressen werden zu <e-mail>): dann lieber ablehnen als den Dienst
  expect(() => prepare({ title: "Geht nicht", text: "a@b.de ".repeat(2800) }, ctx, true)).toThrow("zu lang");
});

test("Siegel: Absenden nur mit genau dem Text der Vorschau, nichts Untergeschobenes", () => {
  const key = new Uint8Array(32).fill(7);
  const p = prepare({ title: "Geht nicht", text: "Beschreibung hier, Pfad /home/max/x", diag: "App: abc", kontakt: "max@example.org" }, ctx, true);
  const sig = sealReport(key, p);
  const b = { kind: "bug", title: p.title, text: p.text, diag: p.diag, kontakt: p.kontakt, sig };
  expect(unsealReport(key, b, true)).toEqual(p);
  expect(unsealReport(key, b, false)).toEqual({ ...p, via: "local" });
  // Text, Titel, Diagnose, Kontakt oder Art geändert, anderer Schlüssel, fehlendes Siegel: abgelehnt
  const bad = (x: any, k = key) => { try { unsealReport(k, x, true); return 0; } catch (e: any) { return e.status; } };
  expect(bad({ ...b, text: p.text + "\nPfad /home/max/geheim" })).toBe(409);
  expect(bad({ ...b, title: "Anders" })).toBe(409);
  expect(bad({ ...b, diag: "andere Diagnose" })).toBe(409);
  expect(bad({ ...b, diag: undefined })).toBe(409);
  expect(bad({ ...b, kontakt: "boese@example.org" })).toBe(409);
  expect(bad({ ...b, kind: "idea" })).toBe(409);
  expect(bad(b, new Uint8Array(32))).toBe(409);
  expect(bad({ ...b, sig: undefined })).toBe(400);
  expect(bad({ title: p.title, sig })).toBe(400);
});

const schl = { key: "k".repeat(43), sign: async () => "sig" };
function fakeInbox(antworten: [number, any][]) {
  const rumpfe: any[] = [];
  const f = (async (_u: any, init: any) => { rumpfe.push(JSON.parse(new TextDecoder().decode(init.body))); const [s, j] = antworten.shift() || [202, { nummer: "2026-12-08-abcdef" }]; return Response.json(j, { status: s }); }) as any;
  return { f, rumpfe };
}

test("Einreichen: Meldung und Idee gehen an die Inbox, genau der Inhalt der Vorschau, zurück nur die Nummer", async () => {
  const { f, rumpfe } = fakeInbox([]);
  const deps = { fetch: f, inbox: "https://inbox.example.org", schluessel: async () => schl, inst: () => ({ version: "v1.2.3", name: "werkbank" }) };
  const p = prepare({ title: "Geht nicht", text: "Beschreibung hier", diag: "App: abc", kontakt: "max@example.org" }, ctx, true);
  expect(await meldungEinreichen(deps, p, "tok")).toEqual({ nummer: "2026-12-08-abcdef" });
  expect(rumpfe[0]).toEqual({ art: "meldung", turnstile: "tok", inst: { version: "v1.2.3", name: "werkbank", kontakt: "max@example.org" }, inhalt: { titel: "Geht nicht", text: "Beschreibung hier", diag: "App: abc" } });
  const q = prepare({ title: "Dunkles Design", text: "Bitte ein dunkles Design", kind: "idea" }, ctx, true);
  const r = await meldungEinreichen(deps, q, "tok2");
  expect(rumpfe[1]).toEqual({ art: "idee", turnstile: "tok2", inst: { version: "v1.2.3", name: "werkbank" }, inhalt: { titel: "Dunkles Design", text: "Bitte ein dunkles Design" } });
  expect(JSON.stringify(r)).not.toMatch(/github|https?:/i);
  for (const x of rumpfe) expect(pruefeWieDienst(x.inhalt)).toEqual([]);
});

test("Einreichen: Prüfung abgelehnt, ohne Token, Inbox aus, Inbox nicht erreichbar", async () => {
  const p = prepare({ title: "Geht nicht", text: "Beschreibung hier" }, ctx, true);
  const { f, rumpfe } = fakeInbox([[403, { fehler: "Prüfung fehlgeschlagen" }], [429, { fehler: "Zu viele Einreichungen", nach: 60 }]]);
  const deps = { fetch: f, inbox: "https://inbox.example.org", schluessel: async () => schl, inst: () => ({ version: "v1.2.3" }) };
  expect(await meldungEinreichen(deps, p, "tok")).toEqual({ gesendet: false, fehler: "Die Prüfung ist abgelaufen oder fehlgeschlagen. Bitte neu bestätigen.", captcha: true });
  expect(await meldungEinreichen(deps, p, "tok")).toEqual({ gesendet: false, fehler: "Zu viele Einreichungen, bitte in {n} Minuten erneut versuchen.", werte: { n: "1" } });
  expect(await meldungEinreichen(deps, p, "")).toEqual({ gesendet: false, fehler: "Bitte erst die Prüfung lösen", captcha: true });
  expect(await meldungEinreichen({ ...deps, inbox: "" }, p, "tok")).toEqual({ gesendet: false, fehler: "Einreichen ist abgeschaltet", aus: true });
  expect(rumpfe).toHaveLength(2);
  const weg = { ...deps, fetch: (async () => { throw new TypeError("fetch failed"); }) as any };
  expect(await meldungEinreichen(weg, p, "tok")).toEqual({ gesendet: false, fehler: "Dienst gerade nicht erreichbar, bitte später erneut senden." });
});

test("main.ts: Vorschau schwärzt mit Hosts und Projektnamen, Absenden nimmt den versiegelten Text, kein GitHub-Weg mehr", async () => {
  const src = await Bun.file(new URL("../server/main.ts", import.meta.url)).text();
  expect(src).toContain("unsealReport(REPORT_KEY, b, !!INBOX_ORIGIN)");
  expect(src).toContain("meldungEinreichen(inboxDeps(), prep, String(b.turnstile || \"\"))");
  expect(src).toMatch(/hosts: \[hostOf\(ORIGIN\), hostOf\(PREVIEW_ORIGIN\), CFG\.auth\.kind === "cloudflare"/);
  for (const weg of ["newIssueUrl", "ghReady", "submit(exec", "REPORT_REPO", "reportRepo"]) expect(src).not.toContain(weg);
});

test("PRIVACY.md: Einreichungsdienst, privates Repo, Turnstile, Schlüssel je Installation, 90 Tage, Kontaktadresse", async () => {
  const t = await Bun.file(new URL("../PRIVACY.md", import.meta.url)).text();
  for (const s of ["inbox.dennis-buerger.de", "private GitHub repository", "Cloudflare Turnstile", "IP address", "90 days", "dennis@db-itsolutions.de", "report number", "derived"]) expect(t).toContain(s);
  expect(t).toMatch(/[Bb]ug reports? and ideas/);
  expect(t).not.toContain("| GitHub issue |");
  expect(t).not.toMatch(/[\u2013\u2014]/);
});
