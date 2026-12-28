// Web-Oberfläche: Dateipfade im Chat anklickbar (core.js), Einstellung für das eingebundene Laufwerk
import { test, expect } from "bun:test";
import { boot, calls, fake, openSettings, tick, until, useWebServer } from "./helpers/web.ts";
import { cleanMount } from "../server/store.ts";

useWebServer();

test("Pfade unter H: und dem Projektordner werden Links, alles andere bleibt Text", async () => {
  const w = await boot(), H = (w as any).HerdrApp;
  H.settings = { ...H.settings, mount: "H:" }; H.S = { ...H.S, projectsRoot: "/home/u/src" };
  const links = (s: string) => { const d = w.document.createElement("div"); d.innerHTML = H.mdText(s); return [...d.querySelectorAll("a.filelink")].map((a: any) => [a.textContent, decodeURIComponent(a.getAttribute("href").split("path=")[1])]); };
  expect(links("Siehe `H:\\Steuer 2026\\Plan & Co.html`.")).toEqual([["H:\\Steuer 2026\\Plan & Co.html", "Steuer 2026/Plan & Co.html"]]);
  expect(links("Liegt in h:\\proj\\a.md, fertig.")).toEqual([["h:\\proj\\a.md", "proj/a.md"]]);
  expect(links("**H:\\proj\\a.md**")).toEqual([["H:\\proj\\a.md", "proj/a.md"]]);
  expect(links("`/home/u/src/proj/server/x.ts:12`")).toEqual([["/home/u/src/proj/server/x.ts:12", "proj/server/x.ts"]]);
  expect(links("| Datei |\n|---|\n| `H:\\p\\b.pdf` |")).toEqual([["H:\\p\\b.pdf", "p/b.pdf"]]);
  for (const s of ["`H:\\proj`", "`C:\\proj\\a.md`", "/home/u/srcx/a.md", "/etc/passwd.txt", "`H:\\proj\\..\\..\\a.md`", "https://x.de/home/u/src/a.md", "```\nH:\\p\\a.md\n```"]) expect(links(s)).toEqual([]);
  // Eingeschleustes HTML bleibt Text
  const d = w.document.createElement("div"); d.innerHTML = H.mdText('`H:\\p\\"><img src=x onerror=1>.html` H:\\p\\"onclick=1.html');
  expect(d.querySelector("img")).toBeNull();
  expect([...d.querySelectorAll("a")].every((a: any) => !a.hasAttribute("onclick"))).toBe(true);
  // Ohne Laufwerk nur der Projektordner
  H.settings = { ...H.settings, mount: "" };
  expect(links("`H:\\proj\\a.md`")).toEqual([]);
  await w.happyDOM.abort(); w.close();
});

test("Laufwerk in den Einstellungen: speichern ohne Schrägstrich am Ende", async () => {
  const w = await openSettings(), d = w.document;
  (d.getElementById("sMount") as any).value = "H:\\";
  calls.length = 0;
  (d.querySelector("[data-mount-save]") as any).click();
  await until(() => calls.some(c => c.p === "/api/settings" && c.m === "PUT"));
  expect(calls.find(c => c.p === "/api/settings" && c.m === "PUT")!.body).toEqual({ mount: "H:" });
  await w.happyDOM.abort(); w.close();
});

test("cleanMount: Laufwerk, Netzwerkpfad, Ordner; Ungültiges ändert nichts", () => {
  expect(cleanMount("H:\\")).toBe("H:");
  expect(cleanMount(" H:\\src\\ ")).toBe("H:\\src");
  expect(cleanMount("\\\\nas\\src")).toBe("\\\\nas\\src");
  expect(cleanMount("/Volumes/src/")).toBe("/Volumes/src");
  expect(cleanMount("", "H:")).toBe("");
  for (const x of ["src", "H", "javascript:x", "H:\\a<b", "/a`b", 5, undefined]) expect(cleanMount(x, "H:")).toBe("H:");
});
