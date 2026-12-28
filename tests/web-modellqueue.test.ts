// Web-Oberfläche: Modell und Effort während der Arbeit wechseln (Warteschlange, Hinweis im Chat), Marke für Entwürfe in der Liste
import { test, expect } from "bun:test";
import { boot, calls, fake, FakeWS, STATE, until, useWebServer } from "./helpers/web.ts";

useWebServer();
const withP2 = (o: any) => ({ ...STATE, agents: [STATE.agents[0], { ...STATE.agents[1], ...o }] });
const push = (o: any) => FakeWS.last!.push({ type: "state", data: withP2(o) });

test("Agent arbeitet: Tipp auf ein Modell reiht ein, statt abzulehnen; der Modus bleibt gesperrt", async () => {
  fake.cfgReply = { ok: true, queued: true };
  const w = await boot(), d = w.document;
  try {
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    (await until(() => d.querySelector('[data-cfg="model"]')) as any).click();
    expect((await until(() => d.querySelector("#sheetHost .sheet"))).textContent).toContain("kommen in die Warteschlange");
    calls.length = 0;
    (d.querySelector('#sheetHost [data-set="model"][data-val="opus"]') as any).click();
    const c = await until(() => calls.find(x => x.p === "/api/agents/w1:p2/config"));
    expect(c.body).toEqual({ model: "opus" });
    await until(() => d.getElementById("toast")!.textContent === "Eingereiht, gilt nach diesem Zug");
    (d.querySelector('[data-cfg="mode"]') as any).click();
    calls.length = 0;
    (await until(() => d.querySelector('#sheetHost [data-set="mode"][data-val="plan"]')) as any).click();
    await until(() => d.getElementById("toast")!.textContent === "Der Agent arbeitet gerade");
    expect(calls.some(x => x.p.endsWith("/config"))).toBe(false);
  } finally { fake.cfgReply = null; await w.happyDOM.abort(); w.close(); }
});

test("Codex: der nächste Wechsel baut auf dem wartenden auf", async () => {
  const w = await boot(), d = w.document;
  try {
    push({ kind: "codex", model: "gpt-6-luna", effort: "low", queue: [{ id: "c", text: "", cfg: { model: "gpt-6.2-sol", effort: "low" } }] });
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    (await until(() => d.querySelector('[data-cfg="effort"]')) as any).click();
    (await until(() => d.querySelector('#sheetHost [data-pick="cfg"][data-k="effort"][data-val="high"]')) as any).click();
    expect((await until(() => calls.find(x => x.p.endsWith("/config")))).body).toEqual({ model: "gpt-6.2-sol", effort: "high" });
  } finally { await w.happyDOM.abort(); w.close(); }
});

test("Wartender Wechsel steht in der Reihenfolge bei den Nachrichten: wartend, gerade dabei, gescheitert", async () => {
  const w = await boot(), d = w.document;
  const cfg = { model: "opus", effort: "medium" }, card = () => d.querySelector(".queued.qcfg") as any;
  try {
    push({ queue: [{ id: "a", text: "davor" }, { id: "c", text: "", cfg }, { id: "b", text: "danach" }] });
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelectorAll(".queued").length === 3);
    const t = [...d.querySelectorAll(".queued")].map(x => x.textContent);
    expect(t[0]).toContain("davor"); expect(t[2]).toContain("danach");
    expect(t[1]).toMatch(/Modell wechseln: Opus.*, Effort mittel/); expect(t[1]).toContain("Gilt nach diesem Zug");
    expect(card().querySelector("[data-qnow],[data-qmove]")).toBeNull();
    push({ queue: [{ id: "c", text: "", cfg, applying: true }] });
    await until(() => card().textContent.includes("Wird gerade umgestellt"));
    expect(card().querySelector("button")).toBeNull();
    push({ queue: [{ id: "c", text: "", cfg, err: "Agent hat sich nicht beendet" }, { id: "b", text: "danach" }] });
    await until(() => card().classList.contains("bad"));
    expect([...d.querySelectorAll(".queued")].at(-1)!.textContent).toContain("Wartet auf den gescheiterten Wechsel davor");
    expect(card().querySelector("[role=alert]").textContent).toContain("Agent hat sich nicht beendet");
    calls.length = 0;
    card().querySelector("[data-qnow]").click();
    expect((await until(() => calls.find(x => x.m === "POST"))).p).toBe("/api/agents/w1:p2/queue/c/send");
  } finally { await w.happyDOM.abort(); w.close(); }
});

test("Hinweis im Chat: erst mit der Übernahme, an der Stelle im Verlauf", async () => {
  const at = Date.parse("2026-12-20T10:00:00Z");
  fake.quickFeed = [{ t: "user", v: "alt", at }, { t: "text", v: "Antwort", at: at + 1000 }, { t: "user", v: "neu", at: at + 9000 }];
  fake.quickFeedExtra = { cfgnotes: [] };
  const w = await boot(), d = w.document;
  try {
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    await until(() => d.querySelectorAll(".msg-user").length === 2);
    expect(d.querySelector(".msg-cfg")).toBeNull();
    fake.quickFeedExtra = { cfgnotes: [{ at: at + 5000, model: "opus", effort: "medium" }, { at: at + 10000, effort: "low" }] };
    FakeWS.last!.push({ type: "feed", pane: "w1:p2" });
    await until(() => d.querySelectorAll(".msg-cfg").length === 2);
    const order = [...d.querySelectorAll(".msg-user, .msg-cfg, .msg-text")].map(x => x.textContent!);
    expect(order[2]).toMatch(/^Modell geändert: Opus.*, Effort mittel/);
    expect(order[3]).toContain("neu");
    expect(order[4]).toStartWith("Effort geändert: niedrig");
  } finally { fake.quickFeed = null; fake.quickFeedExtra = undefined; await w.happyDOM.abort(); w.close(); }
});

test("Liste: Entwurf ist markiert, sofort beim Tippen und weg nach dem Leeren", async () => {
  const w = await boot(x => x.localStorage.setItem("herdr:drafts", JSON.stringify({ "w1:p1": "noch offen", "w1:p2": "  " }))), d = w.document;
  const mark = (id: string) => d.querySelector('[data-card="' + id + '"] .draftmark');
  try {
    expect((await until(() => mark("w1:p1"))).textContent).toBe("Entwurf");
    expect(mark("w1:p2")).toBeNull();
    // Handy: keine Liste neben dem Chat, der Eintrag blinkt
    expect([...d.querySelectorAll(".card.hasdraft")].map((c: any) => c.dataset.card)).toEqual(["w1:p1"]);
    (d.querySelector('[data-agent="w1:p2"]') as any).click();
    const ta: any = await until(() => d.getElementById("msg"));
    const type = (v: string) => { ta.value = v; ta.dispatchEvent(new w.Event("input", { bubbles: true })); };
    type("Hallo");
    await until(() => mark("w1:p2"));
    type("");
    await until(() => !mark("w1:p2"));
    expect(mark("w1:p1")).not.toBeNull();
  } finally { await w.happyDOM.abort(); w.close(); }
});
