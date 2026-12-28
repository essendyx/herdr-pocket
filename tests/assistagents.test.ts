// Agents für den persönlichen Assistenten (server/assistagents.ts)
import { expect, test } from "bun:test";
import { mkdtempSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { assistantAgents, serveAssistantAgents, type AgentDeps } from "../server/assistagents.ts";
import type { OvAgent } from "../server/talkall.ts";

const D = { hash: "h1", kind: "permission", title: "Bash command", question: "Do you want to proceed?", detail: "rm -r dist", options: ["Yes", "No"], freeText: null };
const agent = (o: Partial<OvAgent>): OvAgent => ({ id: "w1:p1", kind: "claude", project: "shop", title: "Kasse", status: "working", since: 0, lastActive: 0, queued: 0, dialog: null, feed: [], ...o });
function setup(o: Partial<AgentDeps> = {}) {
  const log: any[] = [];
  const d: AgentDeps = {
    on: () => true,
    agents: async () => [agent({}), agent({ id: "w2:p1", project: "blog", title: "blog", status: "blocked", dialog: D }), agent({ id: "sleep:x", status: "sleep" })],
    brief: async () => null,
    dialog: async id => id === "w2:p1" ? D : null,
    answer: async (...a) => { log.push(["answer", ...a]); },
    answerText: async (...a) => { log.push(["text", ...a]); },
    forward: async (...a) => { log.push(["send", ...a]); return true; },
    ...o,
  };
  return { log, d, call: assistantAgents(d) };
}

test("Überblick und Stand: echte Kennungen, wartende mit Frage, schlafende nicht im Stand", async () => {
  const { call } = setup();
  const o = await call("overview", {});
  expect(o.text).toContain("[w2:p1]");
  expect(o.text.indexOf("w2:p1")).toBeLessThan(o.text.indexOf("w1:p1"));
  const s = await call("state", {});
  expect(s.map((x: any) => [x.id, x.status, x.hash])).toEqual([["w1:p1", "working", null], ["w2:p1", "blocked", "h1"]]);
  expect(s[0]).toMatchObject({ name: "shop, Kasse", since: 0 });
  expect(s[1].line).toContain("Do you want to proceed?");
});
test("Frage lesen, beantworten, Auftrag geben", async () => {
  const { call, log } = setup();
  expect(await call("dialog", { agent: "w2:p1" })).toMatchObject({ name: "blog", hash: "h1", detail: "rm -r dist", options: ["Yes", "No"] });
  expect(await call("dialog", { agent: "w1:p1" })).toBeNull();
  await call("answer", { agent: "w2:p1", hash: "h1", option: 1 });
  await call("answer", { agent: "w2:p1", hash: "h1", text: "Blau" });
  expect(await call("send", { agent: "w1:p1", text: "Weiter" })).toEqual({ queued: true });
  expect(log).toEqual([["answer", "w2:p1", "h1", 1], ["text", "w2:p1", "h1", "Blau"], ["send", "w1:p1", "Weiter"]]);
  for (const [t, a] of [["send", { agent: "weg", text: "x" }], ["send", { agent: "sleep:x", text: "x" }], ["send", { agent: "w1:p1", text: " " }], ["answer", { agent: "w2:p1", hash: "h1", option: "esc" }], ["kill", {}]] as [string, any][])
    await expect(call(t, a)).rejects.toThrow();
  expect(log.length).toBe(3);
});
test("Socket: nur für den eigenen Benutzer, ausgeschaltet 503, Fehler als Text", async () => {
  let on = false;
  const path = join(mkdtempSync(join(tmpdir(), "asst-")), "app.sock"), { d } = setup({ on: () => on });
  const s = serveAssistantAgents(path, d);
  const ask = (tool: string, args = {}) => fetch("http://app/", { unix: path, method: "POST", body: JSON.stringify({ tool, args }) } as any);
  try {
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect((await ask("state")).status).toBe(503);
    on = true;
    expect(((await (await ask("state")).json()) as any).length).toBe(2);
    const bad = await ask("kill");
    expect([bad.status, typeof ((await bad.json()) as any).error]).toEqual([400, "string"]);
  } finally { s.stop(true); }
});
