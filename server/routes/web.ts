// Statische Auslieferung aus web/: Favicon und App-Icons mit dem Buchstaben des Namens, Manifest, HTML-Seiten mit
// Versionen, alle anderen Dateien mit Zwischenspeichern und Kompression (static.ts)
import { join, extname, normalize } from "path";
import { faviconSvg, versionPage } from "../assets.ts";
import { AppIcons, iconLetter, manifestFor, pngToIco, type IconSize } from "../appicon.ts";
import { pageHeaders } from "../security.ts";
import { readWebFile, webFileResponse, textResponse, PackCache } from "../static.ts";
import { MIME } from "../http.ts";

export type WebDeps = { webDir: string; previewOrigin: string; inboxOrigin?: string; appName: () => string; appIcons: AppIcons; prefs?: () => Record<string, string> | null };

// Anzeige-Einstellungen (Sprache, Zeit- und Datumsformat, Darstellung) als data-pref-* an <html>: theme.js und i18n.js
// lesen sie, bevor etwas gezeichnet wird. So gelten sie auf jedem Gerät, auch wenn der Browser seinen Speicher verliert.
export function withPrefs(html: string, prefs: Record<string, string> | null | undefined): string {
  if (!prefs) return html;
  const attr = (v: string) => v.replace(/[&"<>]/g, c => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" }[c]!));
  const extra = Object.entries(prefs).filter(([k]) => /^[a-z]+$/.test(k)).map(([k, v]) => " data-pref-" + k + '="' + attr(String(v)) + '"').join("");
  return html.replace(/<html\b([^>]*)>/, (_, a) => "<html" + a + extra + ">");
}

export function webRoutes(d: WebDeps): (p: string, req?: Request) => Promise<Response> {
  const { webDir, previewOrigin: PREVIEW_ORIGIN, inboxOrigin: INBOX_ORIGIN = "", appName, appIcons, prefs } = d;
  // Gepackte Fassungen der Web-Dateien (nur web/, nicht API, Vorschau oder Datei-Downloads)
  const PACKS = new PackCache();
  return async function serveStatic(p: string, req?: Request): Promise<Response> {
    if (p === "/favicon.svg") return new Response(faviconSvg(appName(), req ? new URL(req.url).searchParams.get("dot") : null), { headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" } });
    // App-Icons mit dem Buchstaben des Namens (von der Seite gezeichnet, siehe appicon.ts), sonst die festen aus web/
    const ic = /^\/icon-(192|512)\.png$/.exec(p);
    const own = ic ? appIcons.file(Number(ic[1]) as IconSize, iconLetter(appName())) : null;
    if (own) return new Response(own as unknown as BodyInit, { headers: { "content-type": "image/png", "cache-control": "no-cache" } });
    // favicon.ico mit demselben Buchstaben (aus dem 192er PNG); ohne eigene Icons die feste Datei aus web/
    if (p === "/favicon.ico") {
      const png = appIcons.file(192, iconLetter(appName()));
      const ico = png ? pngToIco(png) : null;
      if (ico) return new Response(ico as unknown as BodyInit, { headers: { "content-type": "image/x-icon", "cache-control": "no-cache" } });
    }
    if (p === "/manifest.webmanifest") {
      const base = await Bun.file(join(webDir, "manifest.webmanifest")).json();
      return textResponse(req, "/manifest.webmanifest", JSON.stringify(manifestFor(base, appName(), appIcons.version(iconLetter(appName())))), { "content-type": "application/manifest+json", "cache-control": "no-cache" }, PACKS);
    }
    const rel = normalize(p === "/" ? "/index.html" : p).replace(/^(\.\.[/\\])+/, "");
    const f = rel.startsWith("/") ? await readWebFile(join(webDir, rel)) : null;
    if (!f) return new Response("Nicht gefunden", { status: 404 });
    if (rel.endsWith(".html")) {
      let html = versionPage(new TextDecoder().decode(f.body), webDir);
      if (rel === "/index.html" && prefs) html = withPrefs(html, prefs());
      return textResponse(req, rel, html, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...pageHeaders(PREVIEW_ORIGIN, INBOX_ORIGIN) }, PACKS, false);
    }
    return webFileResponse(req, rel, f, MIME[extname(rel)] || "application/octet-stream", PACKS);
  };
}
