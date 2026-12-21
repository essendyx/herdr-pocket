// Web-Oberfläche: Sicherheit: Escaping und nur sichere Adressen. Server-Attrappe und Hilfen in helpers/web.ts
import { test, expect } from "bun:test";
import { eventually, boot, fake, GIT, openSettings, SEC, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

// ---------- Härtung: Werte vom Server nie roh ins HTML ----------
test("esc maskiert auch einfache Anführungszeichen", async () => {
  const w = await boot();
  expect((w as any).HerdrUI.esc(`a'b"<c>&`)).toBe("a&#39;b&quot;&lt;c&gt;&amp;");
  await w.happyDOM.abort(); w.close();
});

test("Backup prüfen: Zahlen aus der Datei werden nie als HTML eingesetzt", async () => {
  fake.bkCheckOverride = { files: { length: '<img id="xss1" src=x>' }, secret: false, hasSecrets: false, created: "2026-12-03T10:00:00.000Z", jobs: '<img id="xss2" src=x>' };
  try {
    const w = await openSettings();
    const d = w.document;
    (d.querySelector("[data-bk-pick]") as any).click();
    const inp = d.getElementById("bkFile") as any;
    Object.defineProperty(inp, "files", { value: [new w.File([JSON.stringify({ format: "herdr-export", version: 1, files: {} })], "x.json")] });
    inp.onchange();
    await tick(150);
    await eventually(() => {
      expect(d.getElementById("xss1")).toBeNull();
      expect(d.getElementById("xss2")).toBeNull();
      expect(d.getElementById("bkGroup")!.textContent).toContain("0 Dateien");
    });
    await w.happyDOM.abort(); w.close();
  } finally { fake.bkCheckOverride = null; }
});

test("QR-Code der Authenticator-App: SVG mit Skript oder Ereignis-Attribut wird verworfen", async () => {
  SEC.local = true; SEC.state = { configured: true, totp: false, passkeys: [] };
  fake.totpSvg = '<svg id="qr" onload="alert(1)"></svg>';
  try {
    const w = await openSettings();
    await tick(150);
    const d = w.document;
    (d.querySelector("[data-sec-totp]") as any).click();
    await tick(100);
    await eventually(() => {
      expect(d.getElementById("qr")).toBeNull();
      expect(d.querySelector(".secret")!.textContent).toBe("JBSW Y3DP EHPK 3PXP");
    });
    await w.happyDOM.abort(); w.close();
  } finally { SEC.local = false; fake.totpSvg = '<svg id="qr"></svg>'; }
});

test("PR-Link nur mit http(s)-Adresse", async () => {
  const keep = GIT.pr.url;
  GIT.pr.url = "javascript:alert(1)";
  try {
    const w = await boot();
    const d = w.document;
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await tick(100);
    (d.querySelector('[data-view="changes"]') as any).click();
    await tick(150);
    const row = d.querySelector(".prrow")!;
    expect(row.tagName).toBe("DIV");
    expect(row.getAttribute("href")).toBeNull();
    await w.happyDOM.abort(); w.close();
  } finally { GIT.pr.url = keep; }
});
