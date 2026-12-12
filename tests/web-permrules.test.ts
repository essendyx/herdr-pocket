// Web-Oberfläche: "Immer erlauben" auf der Freigabe-Karte und die Verwaltung der Freigabe-Regeln in den Einstellungen
import { test, expect } from "bun:test";
import { boot, calls, DIALOG, FakeWS, STATE, useWebServer } from "./helpers/web.ts";

useWebServer();
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const withAlways = (always: unknown) => ({ ...STATE, agents: STATE.agents.map(a => a.id === "w1:p1" ? { ...a, dialog: { ...DIALOG, always } } : a) });

test("Liste: Knopf Immer erlauben wählt die Regel-Option des Agents", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withAlways({ n: 2, scope: "persist" }) });
  await wait(800);
  const b = d.querySelector('#listBody [data-always="w1:p1"]') as any;
  expect(b.textContent).toBe("Immer erlauben");
  expect(b.getAttribute("title")).toBe("Yes, always");
  calls.length = 0;
  b.click();
  await wait(30);
  expect(calls.filter(c => c.p === "/api/agents/w1:p1/answer").map(c => c.body)).toEqual([{ hash: "abcdef0123456789", option: 2 }]);
  // Nur für die Sitzung: anderer Text; ohne Regel-Option kein Knopf
  FakeWS.last!.push({ type: "state", data: withAlways({ n: 2, scope: "session" }) });
  await wait(30);
  expect(d.querySelector('#listBody [data-always="w1:p1"]')!.textContent).toBe("Für die Sitzung erlauben");
  FakeWS.last!.push({ type: "state", data: withAlways(null) });
  await wait(30);
  expect(d.querySelector("#listBody [data-always]")).toBeNull();
  await w.happyDOM.abort(); w.close();
});

test("Chat: Regel-Option ist hervorgehoben und sagt, wie lange sie gilt", async () => {
  const w = await boot();
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withAlways({ n: 2, scope: "persist" }) });
  await wait(30);
  (d.querySelector('[data-agent="w1:p1"]') as any).click();
  await wait(200);
  const b = d.querySelector(".perm .opts button.always") as any;
  expect(b.getAttribute("data-opt")).toBe("2");
  expect(b.textContent).toContain("fragt hierfür nicht mehr");
  await w.happyDOM.abort(); w.close();
});

test("Einstellungen: Regeln anzeigen, löschen mit zweitem Tippen, hinzufügen", async () => {
  let files: any[] = [
    { id: "claude:global", agent: "claude", scope: "global", path: "/home/alex/.claude/settings.json", exists: true, editable: true, rules: [{ rule: "Bash(git status:*)", decision: "allow" }] },
    { id: "opencode:global", agent: "opencode", scope: "global", path: "/home/alex/.config/opencode/opencode.json", exists: true, editable: false, rules: [{ rule: "bash: rm *", decision: "ask" }] },
  ];
  const sent: any[] = [];
  const w = await boot(win => {
    const orig = win.fetch.bind(win);
    win.fetch = async (path: string, o: any) => {
      if (String(path) !== "/api/permrules") return orig(path, o);
      const body = o && o.body ? JSON.parse(o.body) : null;
      if (body) sent.push({ m: o.method, ...body });
      if (o && o.method === "DELETE") files = [{ ...files[0], rules: [] }, files[1]];
      if (o && o.method === "POST") files = [{ ...files[0], rules: [...files[0].rules, { rule: body.rule, decision: "allow" }] }, files[1]];
      return new win.Response(JSON.stringify({ files }), { headers: { "content-type": "application/json" } });
    };
  });
  const d = w.document;
  (d.querySelector('[data-tab="settings"]') as any).click();
  await wait(150);
  (d.querySelector("[data-permrules]") as any).click();
  await wait(50);
  const sheet = d.querySelector(".prsheet")!;
  expect(sheet.textContent).toContain("Bash(git status:*)");
  expect(sheet.textContent).toContain("bash: rm *");
  // opencode nur anzeigen: kein Löschen, kein Feld
  expect(sheet.querySelectorAll("[data-pr-del]").length).toBe(1);
  expect(sheet.querySelector("#prIn1")).toBeNull();
  const del = sheet.querySelector('[data-pr-del="0:0"]') as any;
  del.click();
  await wait(20);
  expect(sent.length).toBe(0);
  expect(del.textContent).toBe("Wirklich löschen?");
  del.click();
  await wait(50);
  expect(sent[0]).toEqual({ m: "DELETE", file: "claude:global", rule: "Bash(git status:*)", decision: "allow" });
  expect(d.querySelector(".prsheet")!.textContent).not.toContain("Bash(git status:*)");
  (d.getElementById("prIn0") as any).value = "Bash(bun test:*)";
  (d.querySelector('[data-pr-add="0"]') as any).click();
  await wait(50);
  expect(sent[1]).toEqual({ m: "POST", file: "claude:global", rule: "Bash(bun test:*)" });
  expect(d.querySelector(".prsheet")!.textContent).toContain("Bash(bun test:*)");
  await w.happyDOM.abort(); w.close();
});
