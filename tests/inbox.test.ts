import { test, expect } from "bun:test";
import { mkdtempSync, statSync, writeFileSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { schluessel, sende, inboxOrigin } from "../server/inbox.ts";
import { pageHeaders } from "../server/security.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "inbox-"));
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const INST = { version: "v1.2.3", name: "Test" };

// Prüfung wie im Dienst (protocol.ts, pruefeSignatur), mit WebCrypto nachgebaut
async function pruefe(key: string, ts: string, rumpf: Uint8Array, sig: string): Promise<boolean> {
  const hash = Buffer.from(await crypto.subtle.digest("SHA-256", rumpf as BufferSource)).toString("hex");
  const pub = await crypto.subtle.importKey("raw", Buffer.from(key, "base64url"), { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify("Ed25519", pub, Buffer.from(sig, "base64url"), new TextEncoder().encode(`herdr-inbox-v1\n${ts}\n${hash}`));
}

test("Schlüssel wird einmal erzeugt, wiederverwendet, Datei 0600", async () => {
  const d = tmp();
  const a = await schluessel(d);
  expect(Buffer.from(a.key, "base64url").length).toBe(32);
  expect(a.key).not.toContain("=");
  expect(statSync(join(d, "inbox-key.json")).mode & 0o777).toBe(0o600);
  const b = await schluessel(d);
  expect(b.key).toBe(a.key);
  // Signatur des wiederverwendeten Schlüssels gilt für den öffentlichen
  const msg = new TextEncoder().encode("hallo");
  const pub = await crypto.subtle.importKey("raw", Buffer.from(a.key, "base64url"), { name: "Ed25519" }, false, ["verify"]);
  expect(await crypto.subtle.verify("Ed25519", pub, Buffer.from(await b.sign(msg), "base64url"), msg)).toBe(true);
  rmSync(d, { recursive: true });
});

test("Schlüsseldatei kaputt: klarer Fehler, Datei bleibt unangetastet", async () => {
  const d = tmp();
  writeFileSync(join(d, "inbox-key.json"), "{kaputt", { mode: 0o600 });
  await expect(schluessel(d)).rejects.toThrow(/inbox-key\.json/);
  expect(readFileSync(join(d, "inbox-key.json"), "utf8")).toBe("{kaputt");
  rmSync(d, { recursive: true });
});

test("sende: Kopfzeilen, gültige Signatur, 202 ergibt Nummer", async () => {
  const d = tmp();
  const k = await schluessel(d);
  let seen: { url: string; init: RequestInit } | null = null;
  const f = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify({ nummer: "2026-12-08-abc123" }), { status: 202 });
  }) as unknown as typeof fetch;
  const r = await sende(f, "https://inbox.example", k, "idee", "tok", INST, { titel: "Titel", text: "Text lang genug" });
  expect(r).toEqual({ ok: true, nummer: "2026-12-08-abc123" });
  expect(seen!.url).toBe("https://inbox.example/v1/einreichung");
  const h = seen!.init.headers as Record<string, string>;
  expect(h["content-type"]).toBe("application/json");
  expect(h["x-inbox-key"]).toBe(k.key);
  expect(Math.abs(Number(h["x-inbox-ts"]) - Date.now())).toBeLessThan(5000);
  const rumpf = seen!.init.body as Uint8Array;
  expect(await pruefe(h["x-inbox-key"], h["x-inbox-ts"], rumpf, h["x-inbox-sig"])).toBe(true);
  // Rumpf verändert: Signatur gilt nicht mehr
  expect(await pruefe(h["x-inbox-key"], h["x-inbox-ts"], new TextEncoder().encode("x"), h["x-inbox-sig"])).toBe(false);
  expect(JSON.parse(new TextDecoder().decode(rumpf))).toEqual({ art: "idee", turnstile: "tok", inst: INST, inhalt: { titel: "Titel", text: "Text lang genug" } });
  rmSync(d, { recursive: true });
});

test("sende: jede Sendung mit frischer Zeit und Signatur", async () => {
  const d = tmp();
  const k = await schluessel(d);
  const sigs: string[] = [];
  const f = (async (_u: string, init: RequestInit) => {
    sigs.push((init.headers as Record<string, string>)["x-inbox-sig"]);
    return new Response("{}", { status: 202 });
  }) as unknown as typeof fetch;
  await sende(f, "https://inbox.example", k, "meldung", "t", INST, {});
  await Bun.sleep(3);
  await sende(f, "https://inbox.example", k, "meldung", "t", INST, {});
  expect(sigs[0]).not.toBe(sigs[1]);
  rmSync(d, { recursive: true });
});

test("sende: Statuscodes und Netzfehler", async () => {
  const d = tmp();
  const k = await schluessel(d);
  const mit = (status: number, body: string) => (async () => new Response(body, { status })) as unknown as typeof fetch;
  const s = (f: typeof fetch) => sende(f, "https://inbox.example", k, "chat", "t", INST, {});
  for (const st of [400, 401, 409, 413]) {
    const r = await s(mit(st, JSON.stringify({ fehler: "nö" })));
    expect(r).toEqual({ ok: false, status: st, fehler: "nö", nochmal: false });
  }
  const r403 = await s(mit(403, JSON.stringify({ fehler: "Turnstile fehlgeschlagen" })));
  expect(r403).toEqual({ ok: false, status: 403, fehler: "Turnstile fehlgeschlagen", nochmal: false });
  const r403b = await s(mit(403, "kein json"));
  expect(r403b.ok === false && r403b.nochmal === false && r403b.fehler.length > 0).toBe(true);
  for (const st of [429, 503, 500, 502]) {
    const r = await s(mit(st, JSON.stringify({ fehler: "später" })));
    expect(r.ok === false && r.nochmal === true && r.status === st).toBe(true);
  }
  const net = await s((async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch);
  expect(net.ok === false && net.nochmal === true && net.status === 0).toBe(true);
  // 202 ohne lesbare Nummer gilt als Fehler, nicht als Erfolg
  const kaputt = await s(mit(202, "{}"));
  expect(kaputt.ok).toBe(false);
  rmSync(d, { recursive: true });
});

test("inboxOrigin: Standard, leer schaltet ab, nur https, nur Origin", () => {
  expect(inboxOrigin(undefined)).toBe("https://inbox.dennis-buerger.de");
  expect(inboxOrigin("")).toBe("");
  expect(inboxOrigin("  ")).toBe("");
  expect(inboxOrigin("https://inbox.example/")).toBe("https://inbox.example");
  expect(inboxOrigin("http://localhost:8123")).toBe("http://localhost:8123");
  expect(inboxOrigin("http://127.0.0.1:8123")).toBe("http://127.0.0.1:8123");
  expect(() => inboxOrigin("http://inbox.example")).toThrow(/HERDR_APP_INBOX_URL/);
  expect(() => inboxOrigin("https://inbox.example/pfad")).toThrow(/HERDR_APP_INBOX_URL/);
  expect(() => inboxOrigin("https://inbox.example/?a=1")).toThrow(/HERDR_APP_INBOX_URL/);
  expect(() => inboxOrigin("ftp://x")).toThrow(/HERDR_APP_INBOX_URL/);
  expect(() => inboxOrigin("kein url")).toThrow(/HERDR_APP_INBOX_URL/);
});

test("CSP: Inbox-Origin nur in frame-src, nicht in connect-src", () => {
  const csp = pageHeaders("", "https://inbox.example")["content-security-policy"];
  expect(csp).toContain("frame-src 'self' https://inbox.example;");
  expect(csp).toContain("connect-src 'self';");
  const beide = pageHeaders("https://pv.example", "https://inbox.example")["content-security-policy"];
  expect(beide).toContain("frame-src 'self' https://pv.example https://inbox.example;");
  expect(beide).toContain("connect-src 'self' https://pv.example;");
  // Leere Inbox: keine Origin
  expect(pageHeaders("", "")["content-security-policy"]).toContain("frame-src 'self';");
  expect(inboxOrigin("")).toBe("");
});
