// Web-Oberfläche: WhatsApp (whatsapp.js) in den Einstellungen und die Freigabe eines Entwurfs. Namen und Nummern sind erfunden.
import { test, expect } from "bun:test";
import { boot, tick, useWebServer } from "./helpers/web.ts";

useWebServer();

test("WhatsApp: einschalten, QR-Code, Entwurf mit Empfänger freigeben, Direktversand je Chat", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp;
  const chat = { id: "c_1", name: "<b>Alice</b>", phone: "+15550001", group: false, direct: false, stamp: "sC" };
  let v: any = { on: false }; const posts: any[] = [], get = H.API.get, put = H.API.put, post = H.API.post;
  const base = { on: true, passkeyPossible: true, passkeys: [], drafts: [], direct: [], targets: [], targetDef: "", sys: false, appToday: 0, chats: 0, messages: 0, sentToday: 0, directToday: 0, me: "", limits: { perDay: 200, directPerDay: 30, directPerHour: 5, appPerDay: 100, text: 4000 } };
  let mcp: any = { claude: "ok", codex: "missing" };
  H.API.get = (p: string) => (p === "/api/whatsapp" ? Promise.resolve(v) : p === "/api/mcp-servers/self" ? Promise.resolve({ agents: mcp }) : get(p));
  H.API.put = (p: string, b: any) => { if (p !== "/api/whatsapp") return put(p, b); v = { ...base, state: "off" }; return Promise.resolve({ on: b.on }); };
  H.API.post = (p: string, b: any) => {
    if (p === "/api/mcp-servers/self/repair") { mcp = { claude: "ok", codex: "ok" }; return Promise.resolve({ agents: mcp }); }
    if (!p.startsWith("/api/whatsapp/")) return post(p, b);
    const op = p.slice(14); posts.push([op, b]);
    if (op === "ask") return Promise.resolve({ challenge: "AAAA", rpId: "x", allowCredentials: [{ type: "public-key", id: "AAAA" }] });
    if (op === "chats") return Promise.resolve({ chats: [chat] });
    if (op === "confirm") v = { ...v, drafts: [] };
    return Promise.resolve({ ok: true });
  };
  Object.defineProperty(w.navigator, "credentials", { configurable: true, value: { get: async () => ({ id: "AAAA", response: { clientDataJSON: new ArrayBuffer(1), authenticatorData: new ArrayBuffer(1), signature: new ArrayBuffer(1) } }) } });
  (d.querySelector('[data-tab="settings"]') as any).click(); await tick(150);
  const g = () => d.getElementById("waGroup")!;
  expect(g().querySelector("[data-wa-on]")!.getAttribute("aria-checked")).toBe("false");
  (g().querySelector("[data-wa-on]") as any).click(); await tick(30);
  expect(g().textContent).toContain("Codex: fehlt"); (g().querySelector("[data-wa-mcp]") as any).click(); await tick(30);
  expect(g().textContent).toContain("Codex: eingerichtet"); expect(g().querySelector("[data-wa-mcp]")).toBeNull();
  (g().querySelector("[data-wa-pair]") as any).click(); await tick(30);
  // Erst der Hinweis auf die Risiken, dann der QR-Code
  expect(posts).toEqual([]); expect(d.getElementById("sheetHost")!.textContent).toContain("sperren");
  ([...d.querySelectorAll("#sheetHost .stack button")][0] as any).click(); await tick(30);
  expect(posts.map(p => p[0])).toEqual(["pair"]);
  v = { ...v, state: "pairing", svg: "<svg><path/></svg>" }; await H.waLoad();
  expect(g().querySelector(".qrbox svg")).toBeTruthy();

  v = { ...base, state: "open", me: "+15559999", chats: 3, messages: 9, passkeys: [{ id: "AAAA", name: "Handy", created: Date.now(), used: 0 }], drafts: [{ id: "d_1", stamp: "sD", text: "Ja, um 10", state: "pending", created: Date.now(), chat, reply: null }] };
  await H.waLoad();
  expect(d.getElementById("waCard")!.textContent).toContain("1");
  (g().querySelector("[data-wa-draft]") as any).click();
  const sheet = d.querySelector("[data-wa-sheet]")!;
  expect(sheet.querySelector(".wato")!.textContent).toContain("<b>Alice</b>"); expect(sheet.querySelector(".wato")!.textContent).toContain("+15550001");
  const t = d.getElementById("waText") as any; expect(t.value).toBe("Ja, um 10"); t.value = "Ja, um 11";
  posts.length = 0; (sheet.querySelector("[data-wa-send]") as any).click(); await tick(60);
  expect(posts[0]).toEqual(["ask", { kind: "send", draft: "d_1", text: "Ja, um 11", stamp: "sD" }]); expect(posts[1][0]).toBe("confirm");
  expect(d.querySelector("[data-wa-sheet]")).toBeNull(); expect(d.getElementById("waCard")).toBeNull();

  const q = d.getElementById("waQ") as any; q.value = "ali"; q.dispatchEvent(new (w as any).Event("input", { bubbles: true })); await tick(320);
  posts.length = 0; (g().querySelector('#waHits [data-wa-direct="c_1"]') as any).click(); await tick(60);
  expect(posts[0]).toEqual(["ask", { kind: "direct", chat: "c_1", stamp: "sC" }]);
  await w.happyDOM.abort(); w.close();
});

test("WhatsApp als Kanal: Gruppe hinzufügen, Standard, Test, Entfernen mit Nachfolger, allgemeine Meldungen", async () => {
  const w = await boot(), d = w.document, H = (w as any).HerdrApp;
  const G = (id: string, name: string) => ({ id, name, phone: "", group: true, direct: false, notify: true, stamp: "s" + id });
  const base = { on: true, state: "open", me: "+15559999", passkeyPossible: true, passkeys: [], drafts: [], direct: [], targets: [] as any[], targetDef: "", sys: false, chats: 3, messages: 9, sentToday: 0, directToday: 0, appToday: 2, limits: { perDay: 200, directPerDay: 30, directPerHour: 5, appPerDay: 100, text: 4000 } };
  let v: any = base; const calls: any[] = [], get = H.API.get;
  H.API.get = (p: string) => (p === "/api/whatsapp" ? Promise.resolve(v) : p === "/api/mcp-servers/self" ? Promise.resolve({ agents: {} }) : get(p));
  H.API.put = (p: string, b: any) => { calls.push(["PUT", p, b]); return Promise.resolve({}); };
  H.API.del = (p: string, b: any) => { calls.push(["DELETE", p, b]); return Promise.resolve({}); };
  H.API.post = (p: string, b: any) => {
    calls.push(["POST", p, b]);
    if (p.endsWith("/chats")) return Promise.resolve({ chats: [{ ...G("c_neu111", "<i>Neu</i>"), notify: false }, G("c_aaa111", "Familie")] });
    if (p.endsWith("/ask")) return Promise.resolve({ challenge: "AAAA", rpId: "x", allowCredentials: [{ type: "public-key", id: "AAAA" }] });
    return Promise.resolve({ ok: true });
  };
  Object.defineProperty(w.navigator, "credentials", { configurable: true, value: { get: async () => ({ id: "AAAA", response: { clientDataJSON: new ArrayBuffer(1), authenticatorData: new ArrayBuffer(1), signature: new ArrayBuffer(1) } }) } });
  (d.querySelector('[data-tab="settings"]') as any).click(); await tick(150);
  const g = () => d.getElementById("waGroup")!, click = async (s: string) => { (d.querySelector(s) as any).click(); await tick(40); };
  // Ohne Passkey lässt sich nichts freischalten
  expect(d.getElementById("waTq")).toBeNull(); expect(g().textContent).toContain("erst einen Passkey");
  v = { ...base, passkeys: [{ id: "AAAA", name: "Handy", created: Date.now(), used: 0 }], targets: [G("c_aaa111", "Familie"), G("c_bbb111", "Alfred")], targetDef: "c_bbb111" }; await H.waLoad();
  const q = d.getElementById("waTq") as any; q.value = "neu"; q.dispatchEvent(new (w as any).Event("input", { bubbles: true })); await tick(320);
  expect(calls.at(-1)).toEqual(["POST", "/api/whatsapp/chats", { query: "neu", groups: true }]);
  // Schon Hinzugefügtes fehlt in den Treffern, Namen bleiben Text
  expect(d.querySelectorAll("#waThits [data-wa-notify]").length).toBe(1); expect(d.getElementById("waThits")!.textContent).toContain("<i>Neu</i>");
  calls.length = 0; await click('[data-wa-notify="c_neu111"]');
  expect(calls[0]).toEqual(["POST", "/api/whatsapp/ask", { kind: "notify", chat: "c_neu111", stamp: "sc_neu111" }]); expect(calls[1][1]).toBe("/api/whatsapp/confirm");
  calls.length = 0; await click('[data-wa-tdef="c_aaa111"]'); await click('[data-wa-ttest="c_bbb111"]'); await click("[data-wa-sys]");
  expect(calls).toEqual([["PUT", "/api/settings/whatsapp", { chat: "c_aaa111" }], ["POST", "/api/settings/whatsapp/test", { chat: "c_bbb111" }], ["PUT", "/api/settings/whatsapp", { sys: true }]]);
  expect(d.querySelector('[data-wa-tdef="c_bbb111"]')).toBeNull();
  // Standard entfernen fragt nach dem Nachfolger
  calls.length = 0; await click('[data-wa-tdel="c_bbb111"]'); expect(calls).toEqual([]);
  await click("#sheetHost .stack button");
  expect(calls).toEqual([["DELETE", "/api/settings/whatsapp/groups/c_bbb111", { next: "c_aaa111" }]]);
  // Auswahl je Funktion: sichtbar mit Kanal, Ungültiges verständlich benannt
  const html = H.chanHTML("day", { channels: ["whatsapp"], ready: { push: true, telegram: false, whatsapp: true, email: false }, tg: { on: true, groups: [], def: "" }, wa: { on: true, groups: [{ id: "c_aaa111", title: "Familie" }], def: "c_aaa111" }, waChat: "c_weg111", email: "" }, "{namen}");
  expect(html).toContain('id="dayWa"'); expect(html).toContain("Standard (Familie)"); expect(html).toContain("Nicht mehr freigeschaltet"); expect(html).not.toContain('id="dayTg"');
  await w.happyDOM.abort(); w.close();
});
