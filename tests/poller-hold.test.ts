import { test, expect } from "bun:test";
import { Poller } from "../server/poller.ts";

test("Neustart: Agent bleibt im Zustand, solange die Pane kurz ohne Agent ist", async () => {
  let agent: any = { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: "/x", agent: "claude", agent_status: "idle", agent_session: { value: "s1" } };
  const shell = { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: "/x" };
  let panes: any[] = [agent];
  const p = new Poller(async (m: string) => m === "pane.list" ? { panes } : { workspaces: [{ workspace_id: "w1", number: 1 }] });
  await p.tick();
  p.hold(p.snapshot.agents[0]);
  panes = [shell];                       // Claude beendet, Shell sichtbar
  await p.tick();
  expect(p.snapshot.agents.map(a => a.id)).toEqual(["w1:p1"]);
  expect(p.snapshot.shells).toEqual([]);
  panes = [{ ...agent, agent_session: { value: "s1" }, agent_status: "working" }];   // fortgesetzt
  await p.tick();
  expect(p.snapshot.agents[0].status).toBe("working");
  panes = [shell];                       // danach wirklich beendet: nicht mehr gehalten
  await p.tick();
  expect(p.snapshot.agents).toEqual([]);
});

test("Neustart: Halten übersteht Abrufe, in denen der alte Agent noch läuft", async () => {
  const agent: any = { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: "/x", agent: "claude", agent_status: "idle", agent_session: { value: "s1" } };
  const shell = { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: "/x" };
  let panes: any[] = [agent];
  const p = new Poller(async (m: string) => m === "pane.list" ? { panes } : { workspaces: [{ workspace_id: "w1", number: 1 }] });
  await p.tick();
  p.hold(p.snapshot.agents[0]);
  await p.tick();                        // /exit ist unterwegs, Claude läuft noch
  panes = [shell];                       // jetzt beendet
  await p.tick();
  expect(p.snapshot.agents.map(a => a.id)).toEqual(["w1:p1"]);
  expect(p.snapshot.shells).toEqual([]);
  panes = [{ ...agent, agent_status: "working" }];   // fortgesetzt
  await p.tick();
  panes = [shell];                       // danach wirklich beendet: nicht mehr gehalten
  await p.tick();
  expect(p.snapshot.agents).toEqual([]);
});

test("ein fehlgeschlagener Abruf verschluckt keinen Statuswechsel und setzt since nicht zurück", async () => {
  let status = "working", down = false;
  const p = new Poller(async (m: string) => {
    if (down) throw new Error("timeout");
    return m === "pane.list" ? { panes: [{ pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: "/x", agent: "claude", agent_status: status, agent_session: { value: "s1" } }] } : { workspaces: [{ workspace_id: "w1", number: 1 }] };
  });
  const seen: string[] = [];
  p.addEventListener("status", (e: any) => seen.push(e.detail.from + ">" + e.detail.to));
  await p.tick();
  const since = p.snapshot.agents[0].since;
  down = true; await p.tick();
  expect(p.snapshot.ok).toBe(false);
  down = false; status = "done";
  await Bun.sleep(5);
  await p.tick();
  expect(seen).toEqual(["working>done"]);
  status = "done"; await Bun.sleep(5); await p.tick();
  down = true; await p.tick(); down = false; await Bun.sleep(5); await p.tick();
  expect(p.snapshot.agents[0].since).toBeGreaterThan(since);   // seit dem Wechsel auf done
  const s2 = p.snapshot.agents[0].since;
  down = true; await p.tick(); down = false; await Bun.sleep(5); await p.tick();
  expect(p.snapshot.agents[0].since).toBe(s2);
});

test("Worktree-Agent zählt zum Hauptprojekt", async () => {
  const pane: any = { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", cwd: "/s/app-agent-1", agent: "claude", agent_status: "idle" };
  const p = new Poller(async (m: string) => m === "pane.list" ? { panes: [pane] } : { workspaces: [{ workspace_id: "w1", number: 1 }] });
  p.projectOf = () => ({ main: "/s/app", branch: "agent/1" });
  await p.tick();
  const a = p.snapshot.agents[0];
  expect(a.project).toBe("app");
  expect(a.proj).toBe("/s/app");
  expect(a.branch).toBe("agent/1");
  expect(a.cwd).toBe("/s/app-agent-1");
  expect(a.home).toBe("/s/app-agent-1");
  p.projectOf = () => { throw new Error("kaputt"); };
  await p.tick();
  expect(p.snapshot.ok).toBe(true);
});
