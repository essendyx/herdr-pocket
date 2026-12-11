// Web-Oberfläche: nach einem Kontowechsel zeigt die Liste Sitzungen mit vorherigem Konto, Neustart nach Rückfrage
import { test, expect } from "bun:test";
import { boot, STATE, useWebServer } from "./helpers/web.ts";

useWebServer();

test("Hinweis unter der Abo-Anzeige, Neu starten fragt nach und ruft den Server", async () => {
  const w = await boot();
  const d = w.document, H = (w as any).HerdrApp;
  expect(d.querySelector("[data-old-acct]")).toBeNull();
  const posts: any[] = [];
  const orig = H.API.post;
  H.API.post = (p: string, b: any) => { posts.push({ p, b }); return Promise.resolve({ now: 1, later: 1 }); };
  H.onState({ ...STATE, staleAccounts: [
    { id: "w1:p1", kind: "claude", project: "x", title: "Thema", status: "idle", pending: false },
    { id: "w1:p2", kind: "claude", project: "y", title: "y", status: "working", pending: false }] });
  const btn = d.querySelector("#quota [data-old-acct]") as any;
  expect(btn).not.toBeNull();
  expect(d.getElementById("quota")!.hidden).toBe(false);
  expect(d.getElementById("quota")!.textContent).toContain("2");
  btn.click();
  await new Promise(r => setTimeout(r, 50));
  const sheet = d.querySelector(".sheet, [role=dialog]") as any;
  expect(sheet?.textContent || "").toContain("x: Thema");
  const go = [...d.querySelectorAll("button")].find((b: any) => /^(Neu starten|Restart)$/.test(b.textContent.trim()) && !b.hasAttribute("data-old-acct")) as any;
  go.click();
  await new Promise(r => setTimeout(r, 50));
  expect(posts).toEqual([{ p: "/api/accounts/restart-stale", b: { kind: undefined } }]);
  H.API.post = orig;
  // Läuft schon: kein Knopf mehr
  H.onState({ ...STATE, staleAccounts: [{ id: "w1:p1", kind: "claude", project: "x", title: "x", status: "idle", pending: true }] });
  expect(d.querySelector("#quota [data-old-acct]")).toBeNull();
  await w.happyDOM.abort(); w.close();
});
