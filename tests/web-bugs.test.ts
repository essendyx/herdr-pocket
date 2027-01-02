// Web-Oberfläche: Seite „Offene Bugs“ (bugs.js), nur mit Freischaltung
import { expect, test } from "bun:test";
import { boot, calls, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const withBugs = async (n: number | undefined, fn: (w: any, d: any, H: any) => Promise<void>) => {
  const st = STATE as any; if (n === undefined) delete st.bugs; else st.bugs = n;
  const w = await boot();
  try { await fn(w, w.document, (w as any).HerdrApp); } finally { delete st.bugs; await w.happyDOM.abort(); w.close(); }
};

test("Ohne Freischaltung: kein Knopf, keine Seite, keine Anfrage", async () => {
  await withBugs(undefined, async (w, d, H) => {
    calls.length = 0;
    expect(d.querySelector('[data-tab="bugs"], [data-bugs-nav]')).toBeNull();
    expect(d.body.textContent).not.toContain("Offene Bugs");
    H.setTab("bugs"); H.openRoute("#bugs"); H.bugsLoad(true);
    expect(H.state.tab).not.toBe("bugs"); expect(d.querySelector(".bugwrap")).toBeNull();
    expect(calls.some(c => c.p.startsWith("/api/bugs"))).toBe(false);
  });
});

test("Knöpfe mit Zähler unter Aktivität und am Handy oben; Meldung lesen, Agent starten, Zustände", async () => {
  await withBugs(3, async (w, d, H) => {
    const nav = await until(() => d.querySelectorAll("[data-bugs-nav]").length === 2 && d.querySelectorAll("[data-bugs-nav]"));
    expect(d.querySelector('#rail [data-tab="activity"]').nextElementSibling.dataset.tab).toBe("bugs");
    expect(d.querySelector("#p-list .topbar [data-bugs-nav]")).not.toBeNull();
    expect([...nav].map((b: any) => b.querySelector(".badge").textContent)).toEqual(["3", "3"]);
    const bug = (number: number, work: any) => ({ number, title: "<b>Fehler</b> " + number, url: "https://github.com/me/reports/issues/" + number, created: "2027-01-02T10:00:00Z", kind: "chat", severity: "high", version: "v3.9.0", body: "<img src=x> Text", cut: false, starting: false, work });
    const v = { at: Date.now(), error: "", running: false, items: [bug(3, null), bug(2, { pane: "w1:p1", dir: "/x", live: true }), bug(1, { pane: "w1:p8", dir: "/y", live: false, pr: { number: 9, url: "https://github.com/me/app/pull/9", state: "open" } })] };
    const post = H.API.post, get = H.API.get, posts: string[] = [];
    H.API.get = (p: string) => (p === "/api/bugs" ? Promise.resolve(v) : get(p));
    H.API.post = (p: string, b: any) => { if (!p.startsWith("/api/bugs")) return post(p, b); posts.push(p); return Promise.resolve(p.endsWith("/start") ? { pane: "w1:p1" } : v); };
    (nav[0] as any).click();
    const cards = await until(() => d.querySelectorAll(".bugcard").length === 3 && d.querySelectorAll(".bugcard"));
    expect(cards[0].querySelector(".bugname").textContent).toBe("<b>Fehler</b> 3");
    expect([...cards].map((c: any) => c.querySelector(".btn.primary").textContent)).toEqual(["Agent starten", "Zum Chat", "PR ansehen"]);
    cards[0].querySelector("[data-bug-more]").click();
    expect((await until(() => d.querySelector(".bugbody"))).textContent).toBe("<img src=x> Text");
    expect(d.querySelector(".bugbody img")).toBeNull();
    const go = () => d.querySelector('[data-bug-start="3"]');
    go().click(); expect(go().disabled).toBe(true); go().click();
    await until(() => posts.includes("/api/bugs/3/start"));
    expect(posts.filter(p => p.endsWith("/start"))).toHaveLength(1);
  });
});
