// Versionsnummern für CSS und Skripte: Jede Änderung ergibt eine neue URL, so lädt auch die iOS-App die neue Fassung.
// Welche Dateien das sind, steht in der HTML-Seite selbst: jedes eigene src/href auf .js oder .css bekommt eine
// Version. So kann keine neu eingebundene Datei vergessen werden.
import { statSync } from "fs";
import { join } from "path";
import { iconLetter } from "./appicon.ts";

// Punkt rechts unten im Favicon (Browser-Tab): orange, wenn ein Agent auf dich wartet, grün, wenn einer fertig und noch
// nicht gesehen ist. Andere Werte ergeben keinen Punkt.
const FAVICON_DOT: Record<string, string> = { blocked: "#f59e0b", done: "#22c55e" };

// Der erste Buchstabe wird als Textknoten ausgegeben; nur Unicode-Buchstaben sind erlaubt.
export function faviconSvg(name: string, dot?: string | null): string {
  const letter = iconLetter(name);
  const color = dot ? FAVICON_DOT[dot] : undefined;
  const mark = color ? `<circle cx="24.5" cy="24.5" r="7" fill="${color}" stroke="#fff" stroke-width="2"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0d7a70"/><text x="16" y="23" text-anchor="middle" font-family="Arial,sans-serif" font-size="23" font-weight="700" fill="#fff">${letter}</text>${mark}</svg>`;
}

const REF = /\b(src|href)="(\/[A-Za-z0-9._/-]+\.(?:js|css))"/g;

// Eigene Skripte und Stylesheets, die die Seite einbindet
export function localAssets(html: string): string[] {
  return [...new Set([...html.matchAll(REF)].map(m => m[2]))];
}

export function versionAssets(html: string, versions: Record<string, string>): string {
  return html.replace(REF, (all, attr, p) => versions[p] ? `${attr}="${p}?v=${versions[p]}"` : all);
}

// Version aus Änderungszeit und Größe, ohne die Datei zu lesen; null, wenn es keine Datei ist
export function fileVersion(path: string): string | null {
  try { const s = statSync(path); return s.isFile() ? Math.floor(s.mtimeMs).toString(36) + s.size.toString(36) : null; } catch { return null; }
}

export function assetVersions(webDir: string, paths: string[]): Record<string, string> {
  const v: Record<string, string> = {};
  for (const p of paths) {
    if (p.includes("..")) continue;
    const ver = fileVersion(join(webDir, p));
    if (ver) v[p] = ver;
  }
  return v;
}

export function versionPage(html: string, webDir: string): string {
  return versionAssets(html, assetVersions(webDir, localAssets(html)));
}
