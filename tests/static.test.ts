import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, utimesSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { assetVersions, versionPage } from "../server/assets.ts";
import { gunzipSync, brotliDecompressSync } from "node:zlib";
import { cacheControl, etagMatches, readWebFile, webFileResponse, textResponse, pickEncoding, PackCache, IMMUTABLE } from "../server/static.ts";

let dir = "";
let packs = new PackCache();
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "static-"));
  writeFileSync(join(dir, "app.js"), "console.log(1);\n");
  packs = new PackCache();
  writeFileSync(join(dir, "index.html"), '<script src="/app.js"></script>');
});
const get = (path: string, h: Record<string, string> = {}) => new Request("http://x" + path, { headers: h });

test("passende Version: ein Jahr zwischenspeichern, sonst nachfragen", () => {
  expect(cacheControl("/app.js", "abc", "abc")).toBe(IMMUTABLE);
  expect(cacheControl("/app.js", "alt", "abc")).toBe("no-cache");
  expect(cacheControl("/app.js", null, "abc")).toBe("no-cache");
  expect(cacheControl("/app.js", "abc", null)).toBe("no-cache");
  expect(cacheControl("/app.js", "", "")).toBe("no-cache");
  expect(cacheControl("/fonts/x.woff2", null, null)).toBe(IMMUTABLE);
});

test("die Version aus der Seite passt zur ausgelieferten Datei", async () => {
  const v = assetVersions(dir, ["/app.js"])["/app.js"];
  expect(versionPage('<script src="/app.js"></script>', dir)).toContain("/app.js?v=" + v);
  const f = (await readWebFile(join(dir, "app.js")))!;
  expect(f.version).toBe(v);
  const res = await webFileResponse(get("/app.js?v=" + v), "/app.js", f, "text/javascript", packs);
  expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
  expect(await res.text()).toBe("console.log(1);\n");
});

test("alte Version nach einem Update: neuer Inhalt, aber nicht dauerhaft unter der alten URL", async () => {
  const alt = assetVersions(dir, ["/app.js"])["/app.js"];
  writeFileSync(join(dir, "app.js"), "console.log(22);\n");
  utimesSync(join(dir, "app.js"), new Date(), new Date(Date.now() + 5000));
  const f = (await readWebFile(join(dir, "app.js")))!;
  expect(f.version).not.toBe(alt);
  const res = await webFileResponse(get("/app.js?v=" + alt), "/app.js", f, "text/javascript", packs);
  expect(res.headers.get("cache-control")).toBe("no-cache");
  expect(await res.text()).toBe("console.log(22);\n");
});

test("ohne ?v (Service Worker, Neuladen): no-cache mit ETag, unveränderte Datei ergibt 304", async () => {
  const f = (await readWebFile(join(dir, "app.js")))!;
  const res = await webFileResponse(get("/app.js"), "/app.js", f, "text/javascript", packs);
  expect(res.headers.get("cache-control")).toBe("no-cache");
  const etag = res.headers.get("etag")!;
  expect(etag).toBe(`"${f.version}"`);
  const again = await webFileResponse(get("/app.js", { "if-none-match": etag }), "/app.js", f, "text/javascript", packs);
  expect(again.status).toBe(304);
  expect(await again.text()).toBe("");
  expect((await webFileResponse(get("/app.js", { "if-none-match": '"anders"' }), "/app.js", f, "text/javascript", packs)).status).toBe(200);
});

test("If-None-Match: Liste, schwache Tags und *", () => {
  expect(etagMatches('"a", W/"b"', '"b"')).toBe(true);
  expect(etagMatches("*", '"b"')).toBe(true);
  expect(etagMatches('"a"', '"b"')).toBe(false);
  expect(etagMatches(null, '"b"')).toBe(false);
});

test("fehlende Datei und Ordner gibt es nicht", async () => {
  expect(await readWebFile(join(dir, "fehlt.js"))).toBeNull();
  expect(await readWebFile(dir)).toBeNull();
});

const big = "const x = 1;\n".repeat(400);

test("Accept-Encoding: Brotli vor gzip, Gewichte und Ausschlüsse", () => {
  expect(pickEncoding("gzip, deflate, br")).toBe("br");
  expect(pickEncoding("gzip")).toBe("gzip");
  expect(pickEncoding("br;q=0, gzip")).toBe("gzip");
  expect(pickEncoding("br;q=0.5, gzip;q=1")).toBe("gzip");
  expect(pickEncoding("*")).toBe("br");
  expect(pickEncoding("*;q=0, gzip")).toBe("gzip");
  expect(pickEncoding("identity")).toBeNull();
  expect(pickEncoding("gzip;q=0")).toBeNull();
  expect(pickEncoding(null)).toBeNull();
  expect(pickEncoding("")).toBeNull();
});

test("große Skripte gepackt, je Version nur einmal, mit Vary und eigenem ETag je Kodierung", async () => {
  writeFileSync(join(dir, "app.js"), big);
  const f = (await readWebFile(join(dir, "app.js")))!;
  const br = await webFileResponse(get("/app.js", { "accept-encoding": "gzip, br" }), "/app.js", f, "text/javascript", packs);
  expect(br.headers.get("content-encoding")).toBe("br");
  expect(br.headers.get("vary")).toBe("Accept-Encoding");
  expect(br.headers.get("etag")).toBe(`"${f.version}-br"`);
  expect(brotliDecompressSync(Buffer.from(await br.arrayBuffer())).toString()).toBe(big);
  const gz = await webFileResponse(get("/app.js", { "accept-encoding": "gzip" }), "/app.js", f, "text/javascript", packs);
  expect(gz.headers.get("content-encoding")).toBe("gzip");
  const gzBody = Buffer.from(await gz.arrayBuffer());
  expect(gzBody.length).toBeLessThan(big.length / 5);
  expect(gunzipSync(gzBody).toString()).toBe(big);
  // aus dem Speicher, nicht neu gepackt
  await webFileResponse(get("/app.js", { "accept-encoding": "br" }), "/app.js", f, "text/javascript", packs);
  await webFileResponse(get("/app.js", { "accept-encoding": "gzip" }), "/app.js", f, "text/javascript", packs);
  expect(packs.packs).toBe(2);
  // ohne Accept-Encoding: ungepackt, aber mit Vary, weil es von der Anfrage abhängt
  const raw = await webFileResponse(get("/app.js"), "/app.js", f, "text/javascript", packs);
  expect(raw.headers.get("content-encoding")).toBeNull();
  expect(raw.headers.get("vary")).toBe("Accept-Encoding");
  expect(await raw.text()).toBe(big);
  // 304 nur für die passende Kodierung
  expect((await webFileResponse(get("/app.js", { "accept-encoding": "br", "if-none-match": `"${f.version}-br"` }), "/app.js", f, "text/javascript", packs)).status).toBe(304);
  expect((await webFileResponse(get("/app.js", { "accept-encoding": "gzip", "if-none-match": `"${f.version}-br"` }), "/app.js", f, "text/javascript", packs)).status).toBe(200);
});

test("neue Version ersetzt den Eintrag im Speicher", async () => {
  writeFileSync(join(dir, "app.js"), big);
  const f1 = (await readWebFile(join(dir, "app.js")))!;
  await webFileResponse(get("/app.js", { "accept-encoding": "gzip" }), "/app.js", f1, "text/javascript", packs);
  writeFileSync(join(dir, "app.js"), big + "// neu\n");
  const f2 = (await readWebFile(join(dir, "app.js")))!;
  const res = await webFileResponse(get("/app.js", { "accept-encoding": "gzip" }), "/app.js", f2, "text/javascript", packs);
  expect(gunzipSync(Buffer.from(await res.arrayBuffer())).toString()).toBe(big + "// neu\n");
  expect(packs.packs).toBe(2);
  expect(packs.size).toBe(1);
});

test("kleine Dateien und Bilder bleiben ungepackt", async () => {
  const small = (await readWebFile(join(dir, "app.js")))!;
  const res = await webFileResponse(get("/app.js", { "accept-encoding": "br" }), "/app.js", small, "text/javascript", packs);
  expect(res.headers.get("content-encoding")).toBeNull();
  expect(res.headers.get("vary")).toBeNull();
  writeFileSync(join(dir, "bild.png"), Buffer.alloc(4096, 1));
  const png = (await readWebFile(join(dir, "bild.png")))!;
  const r2 = await webFileResponse(get("/bild.png", { "accept-encoding": "br, gzip" }), "/bild.png", png, "image/png", packs);
  expect(r2.headers.get("content-encoding")).toBeNull();
  expect(packs.packs).toBe(0);
});

test("erzeugte HTML-Seite: gepackt, Zwischenspeicher je Inhalt, ohne ETag bei no-store", async () => {
  const html = "<!DOCTYPE html>" + "<p>Hallo</p>".repeat(200);
  const res = await textResponse(get("/", { "accept-encoding": "gzip" }), "/index.html", html, { "content-type": "text/html", "cache-control": "no-store" }, packs, false);
  expect(res.headers.get("content-encoding")).toBe("gzip");
  expect(res.headers.get("etag")).toBeNull();
  expect(gunzipSync(Buffer.from(await res.arrayBuffer())).toString()).toBe(html);
  await textResponse(get("/", { "accept-encoding": "gzip" }), "/index.html", html, {}, packs, false);
  expect(packs.packs).toBe(1);
});
