import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, utimesSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { assetVersions, versionPage } from "../server/assets.ts";
import { cacheControl, etagMatches, readWebFile, webFileResponse, IMMUTABLE } from "../server/static.ts";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "static-"));
  writeFileSync(join(dir, "app.js"), "console.log(1);\n");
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
  const res = webFileResponse(get("/app.js?v=" + v), "/app.js", f, "text/javascript");
  expect(res.headers.get("cache-control")).toBe(IMMUTABLE);
  expect(await res.text()).toBe("console.log(1);\n");
});

test("alte Version nach einem Update: neuer Inhalt, aber nicht dauerhaft unter der alten URL", async () => {
  const alt = assetVersions(dir, ["/app.js"])["/app.js"];
  writeFileSync(join(dir, "app.js"), "console.log(22);\n");
  utimesSync(join(dir, "app.js"), new Date(), new Date(Date.now() + 5000));
  const f = (await readWebFile(join(dir, "app.js")))!;
  expect(f.version).not.toBe(alt);
  const res = webFileResponse(get("/app.js?v=" + alt), "/app.js", f, "text/javascript");
  expect(res.headers.get("cache-control")).toBe("no-cache");
  expect(await res.text()).toBe("console.log(22);\n");
});

test("ohne ?v (Service Worker, Neuladen): no-cache mit ETag, unveränderte Datei ergibt 304", async () => {
  const f = (await readWebFile(join(dir, "app.js")))!;
  const res = webFileResponse(get("/app.js"), "/app.js", f, "text/javascript");
  expect(res.headers.get("cache-control")).toBe("no-cache");
  const etag = res.headers.get("etag")!;
  expect(etag).toBe(`"${f.version}"`);
  const again = webFileResponse(get("/app.js", { "if-none-match": etag }), "/app.js", f, "text/javascript");
  expect(again.status).toBe(304);
  expect(await again.text()).toBe("");
  expect(webFileResponse(get("/app.js", { "if-none-match": '"anders"' }), "/app.js", f, "text/javascript").status).toBe(200);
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
