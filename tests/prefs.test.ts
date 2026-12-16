// Anzeige-Einstellungen für alle Geräte: Prüfen beim Speichern, Vorgaben für die Seite, Attribute an <html>
import { test, expect } from "bun:test";
import { pickPrefs, pagePrefs, DEFAULT_SETTINGS } from "../server/store.ts";
import { withPrefs } from "../server/routes/web.ts";

test("pickPrefs: gültige Werte übernehmen, ungültige und fehlende lassen den bisherigen Stand", () => {
  expect(pickPrefs({ clock: "24", datefmt: "ymd-", theme: "dark" }, {})).toEqual({ clock: "24", datefmt: "ymd-", theme: "dark" });
  expect(pickPrefs({ clock: "", datefmt: "", theme: "auto" }, { clock: "12" })).toEqual({ clock: "", datefmt: "", theme: "auto" });
  expect(pickPrefs({ clock: "13", datefmt: "x", theme: "blau" }, { clock: "12", theme: "light" })).toEqual({ clock: "12", theme: "light" });
  // Ältere Seite ohne die Felder: nichts geht verloren, nichts wird erfunden
  expect(pickPrefs({ notify: {} }, { clock: "24", datefmt: "dmy.", theme: "dark" })).toEqual({ clock: "24", datefmt: "dmy.", theme: "dark" });
  expect(pickPrefs({}, {})).toEqual({});
});

test("pagePrefs: erst wenn ein Gerät die Werte übertragen hat", () => {
  expect(pagePrefs({ ...DEFAULT_SETTINGS, lang: "de" })).toBeNull();
  expect(pagePrefs({ ...DEFAULT_SETTINGS, lang: "de", clock: "" })).toEqual({ lang: "de", clock: "", datefmt: "", theme: "auto" });
  expect(pagePrefs({ ...DEFAULT_SETTINGS, clock: "24", datefmt: "dmy.", theme: "dark" })).toEqual({ lang: "en", clock: "24", datefmt: "dmy.", theme: "dark" });
});

test("withPrefs: Attribute an <html>, Werte maskiert, ohne Vorgaben unverändert", () => {
  const html = '<!doctype html>\n<html lang="de">\n<head></head>';
  expect(withPrefs(html, null)).toBe(html);
  expect(withPrefs(html, { lang: "en", clock: "24", datefmt: "", theme: "dark" })).toContain('<html lang="de" data-pref-lang="en" data-pref-clock="24" data-pref-datefmt="" data-pref-theme="dark">');
  expect(withPrefs(html, { lang: '"><script>' })).toContain('data-pref-lang="&quot;&gt;&lt;script&gt;"');
  expect(withPrefs(html, { "x y": "1" })).toBe('<!doctype html>\n<html lang="de">\n<head></head>');
});
