// Fernsteuerung per MCP (server/mcp.ts): Werkzeuge je Stufe, Agent-Suche, Schutz beim Beantworten, HTTP-Teil
import { test, expect } from "bun:test";
import { handleMcp, mcpHttp, findAgent, toolsFor, autoBranch, resolveStart, WAIT_MAX_JSON, type McpDeps, type McpMode, type McpAgent, type McpDialog, type McpProject } from "../server/mcp.ts";
import { mcpAudience, ConfigError } from "../server/config.ts";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const OPTIONS = [
  { kind: "claude", name: "Claude", model: "opus", mode: "auto", title: true,
    models: [{ id: "opus", name: "Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], effort: "high" }, { id: "sonnet", name: "Sonnet 5.5", efforts: ["low", "medium", "high"], effort: "high" }, { id: "haiku", name: "Haiku 5.5", efforts: [], effort: null }],
    modes: [{ id: "default", desc: "asks" }, { id: "acceptEdits", desc: "edits" }, { id: "plan", desc: "plans" }, { id: "auto", desc: "auto" }] },
  { kind: "codex", name: "Codex", model: "gpt-6.2-sol", mode: null, title: true, modes: [], models: [{ id: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["low", "medium", "high"], effort: "medium" }] },
  { kind: "agy", name: "Antigravity", model: "gemini-4", mode: null, title: false, modes: [], models: [{ id: "gemini-4", name: "Gemini 4", efforts: ["low", "high"], effort: "high" }] },
];
const DIFF = {
  repo: true as const, root: "/h/src/shop", branch: "feat/checkout", upstream: "origin/feat/checkout", ahead: 1, behind: 0,
  changes: [{ path: "src/a.ts", status: "geändert", added: 3, removed: 1 }, { path: "notiz.md", status: "unverfolgt" }, { path: ".env", status: "geändert", added: 1, removed: 0, hidden: true }],
  base: "origin/main", commits: ["abc123 Checkout"], branchFiles: [{ path: "src/b.ts", added: 10, removed: 2 }],
  patch: "### src/a.ts\n@@ -1 +1 @@\n-x\n+y", patchOf: "changes" as const, truncated: false, omitted: [],
  pr: { number: 7, title: "Checkout", url: "https://github.com/a/b/pull/7", state: "OPEN", draft: false, checks: [{ name: "test", state: "ok" as const }, { name: "lint", state: "fail" as const }] },
};
function fakeDeps(mode: McpMode = "full", extra: McpProject[] = []) {
  const agents: McpAgent[] = [
    { id: "w1:p1", project: "shop", kind: "claude", status: "blocked", title: "Checkout", waiting: true },
    { id: "w1:p2", project: "blog", kind: "codex", status: "working", title: "", waiting: false },
    { id: "w2:p1", project: "api", kind: "claude", status: "done", title: "Auth", waiting: false, origin: "mcp" },
    { id: "w2:p2", project: "api", kind: "opencode", status: "idle", title: "Docs", waiting: false },
  ];
  const dialogs: Record<string, McpDialog> = { "w1:p1": { question: "Bash command\nrm -rf dist", options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }], hash: "h1" } };
  const calls: any[] = [];
  const sched: any[] = [];
  const d: McpDeps = {
    mode: () => mode,
    agents: () => agents,
    chat: async (id, limit) => [{ role: "user" as const, text: "Hallo " + id }, { role: "assistant" as const, text: "x".repeat(3000) }].slice(-limit),
    dialog: async id => dialogs[id] || null,
    send: async (id, text) => { calls.push(["send", id, text]); return id === "w1:p2" ? "queued" : "sent"; },
    urgent: async (id, o) => {
      calls.push(["urgent", id, o]);
      if (id === "w2:p1") return { result: o.text ? "sent" : "nothing_to_cancel", interrupted: false, dropped: [], queued: 0 };
      return { result: o.text ? "interrupted_and_sent" : "cancelled", interrupted: true, queued: o.dropQueued ? 0 : 2,
        dropped: o.dropQueued ? [{ text: "Danach drucken" }, { text: "Später", at: Date.UTC(2026, 11, 14, 18) }] : [] };
    },
    mergeQueue: async (id, o) => {
      calls.push(["mergeQueue", id, o]);
      if (o.action === "cancel") return null;
      if (o.action === "apply") { if (o.mergeId !== "m1") throw Object.assign(new Error("This draft no longer exists. Please merge again."), { status: 404 }); return { text: o.text ?? "Entwurf" }; }
      return { mergeId: "m1", text: "Entwurf", missing: ["/a/b.png"], messages: [{ text: "eins" }, { text: "zwei" }], separate: 0, holdMs: 300_000 };
    },
    answer: async (id, option, hash) => { calls.push(["answer", id, option, hash]); },
    log: (what, a, detail) => calls.push(["log", what, a.id, detail]),
    projects: () => [{ name: "api", path: "~/src/api", agents: 2, git: true }, { name: "blog", path: "~/src/blog", agents: 1 }, { name: "leer", path: "~/src/leer", agents: 0 }, { name: "shop", path: "~/src/shop", agents: 1, git: true }, ...extra],
    archive: async (name, on) => { calls.push(["archive", name, on]); },
    kinds: () => ["claude", "codex", "agy"],
    maxAgents: () => 20,
    options: () => OPTIONS,
    cleanupCands: () => [
      { id: "w2:p1", project: "api", kind: "claude", title: "Auth", status: "done", waiting: false, queued: 0, idleSince: Date.now() - 3_600_000, origin: "mcp" },
      { id: "w2:p2", project: "api", kind: "opencode", title: "Docs", status: "idle", waiting: false, queued: 0, idleSince: Date.now() - 3_600_000 },
      { id: "w1:p2", project: "blog", kind: "codex", title: "", status: "working", waiting: false, queued: 0, idleSince: Date.now() },
      { id: "w3:p1", project: "shop", kind: "claude", title: "", status: "done", waiting: false, queued: 0, idleSince: Date.now() - 60_000 },
    ],
    autonomous: id => { calls.push(["autonomous", id]); },
    setAutonomous: async (id, on) => { calls.push(["setAutonomous", id, on]); return id === "w1:p2" ? "queued" : id === "w2:p2" && !on ? "unchanged" : "sent"; },
    closeMany: async ids => { calls.push(["closeMany", ids]); return ids.map(id => id === "w2:p2" ? { id, ok: false, error: "started working again" } : { id, ok: true }); },
    stop: async (id, o) => { calls.push(["stop", id, o]); if (id === "w2:p2") throw Object.assign(new Error("Agent hat sich nicht beendet"), { status: 504 }); return { session: id === "w2:p1" ? "sess-1" : null }; },
    start: async o => { calls.push(["start", o]); return { id: "w9:p1", model: o.model || "opus", effort: o.effort || "high", mode: o.mode || "auto" }; },
    createProject: async o => { calls.push(["project", o]); return { name: o.name, path: "~/src/" + o.name, agents: 0, git: o.git || !!o.clone }; },
    search: async o => { calls.push(["search", o]); return { hits: [], notes: [] }; },
    usage: () => [],
    summary: async id => { calls.push(["summary", id]); return id === "w2:p2" ? { lines: [], source: "extract", cached: false } : { lines: ["Aufgabe: Checkout bauen.", "Erledigt, Tests grün.", "PR: https://github.com/a/b/pull/7"], source: "ai", cached: false, pr_url: "https://github.com/a/b/pull/7", branch: "feat/checkout" }; },
    diff: async id => { calls.push(["diff", id]); return id === "w1:p2" ? { repo: false } : DIFF; },
    tokenUsage: async sc => { calls.push(["usage", sc]); return sc.since && !sc.agent && !sc.project ? { total: { cost_usd: 12.34, tokens: 5000 }, claude: { by_project: [{ project: "shop", cost_usd: 10 }] } } : { scope: sc }; },
    dayFacts: async () => ({
      running: [
        { id: "w2:p1", project: "api", kind: "claude", title: "Auth", status: "done", waiting: false, started: Date.now() - 60_000, lastActive: Date.now() - 30_000, stalledSince: null, origin: "mcp" },
        { id: "w1:p2", project: "blog", kind: "agy", title: "", status: "working", waiting: false, started: null, lastActive: Date.now(), stalledSince: Date.now() - 20 * 60_000 },
      ],
      ended: [{ project: "old", kind: "codex", title: "x", started: null, endedAt: Date.now() - 5 * 60_000 }],
    }),
    prStatus: async o => {
      calls.push(["prs", o]);
      const open = (n: number, branch: string, over: any = {}) => ({ number: n, title: "T" + n, url: "u" + n, branch, base: "main", draft: false, ci: "ok" as const, failed: [], running: 0, mergeable: "yes" as const, merge_state: "CLEAN", auto_merge: "squash", labels: [], updated_at: "", next: "x", ...over });
      if (o.agent) return { repos: [{ project: "shop", repo: "a/shop", open: [open(7, "feat/checkout", { ci: "fail", failed: ["Tests"] })], merged: [] }], branch: "feat/checkout" };
      if (o.project) return { repos: [{ project: o.project, repo: "a/" + o.project, open: [], merged: [{ number: 3, title: "x", url: "u", branch: "b", merged_at: "2026-12-14T10:00:00Z", released_in: "v1.2.0" }], latest_release: { tag: "v1.2.0", published_at: "2026-12-14T10:05:00Z" }, main: { branch: "main", runs: [] } }] };
      return { repos: [
        { project: "api", repo: "a/api", open: [open(1, "f1"), open(2, "f2", { mergeable: "conflict", auto_merge: null })], merged: [] },
        { project: "leer", repo: "a/leer", open: [], merged: [] },
        { project: "kaputt", repo: "a/kaputt", open: [], merged: [], error: "HTTP 404" },
      ] };
    },
    ghRepo: async o => { calls.push(["repo", o]); return o.project === "leer" ? null : "a/" + (o.project || "agent"); },
    mergePr: async (p, o) => {
      calls.push(["merge", p, o]);
      if (p.number === 5) return { merged: false, repo: p.repo, number: 5, reason: "CI failed (Tests): it needs a fix first.", failed_checks: ["Tests"] };
      if (p.number === 6) return { merged: true, already_merged: true, repo: p.repo, number: 6, commit: "c0ffee" };
      return { merged: true, repo: p.repo, number: p.number, title: "Export", method: o.method || "squash", commit: "fff999",
        release: { workflow: "Release", bump: "patch", latest: "v1.0.0", hint: "The workflow Release usually publishes a new patch version after the merge." } };
    },
    prState: async p => ({ 1: "open", 2: "merged", 3: "closed" } as Record<number, any>)[p.number] || "unknown",
    schedule: it => { const x = { ...it, id: "s" + (sched.length + 1), created: 0 }; sched.push(x); calls.push(["schedule", x]); return x; },
    scheduled: () => sched,
    unschedule: id => { const i = sched.findIndex(x => x.id === id); return i < 0 ? null : sched.splice(i, 1)[0]; },
    watch: id => { calls.push(["watch", id]); },
    modelOf: async id => ({
      "w1:p1": { model: "claude-opus-5-5", effort: "high" }, "w1:p2": { model: "gpt-6.2-sol", effort: "medium" },
      "w2:p1": { model: "sonnet", effort: null },
    } as Record<string, { model: string | null; effort: string | null }>)[id] || { model: null, effort: null },
  };
  return { d, calls, dialogs };
}
const call = (d: McpDeps, name: string, args: any = {}) => handleMcp(d, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
const text = (r: any) => r.result.content[0].text as string;

test("initialize, Benachrichtigung, unbekannte Methode", async () => {
  const { d } = fakeDeps();
  const i = await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, "Alfred");
  expect(i.result.protocolVersion).toBe("2025-06-18");
  expect(i.result.serverInfo.title).toBe("Alfred");
  expect(i.result.capabilities.tools).toBeTruthy();
  const old = await handleMcp(d, { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } });
  expect(old.result.protocolVersion).toBe("2025-06-18");
  expect(await handleMcp(d, { jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  expect((await handleMcp(d, { jsonrpc: "2.0", id: 3, method: "server/discover" })).error.code).toBe(-32601);
});

test("Werkzeuge je Stufe: aus keine, lesen ohne Schreibwerkzeuge, voll alle", async () => {
  expect(toolsFor("off")).toEqual([]);
  const READ = ["list_agents", "read_chat", "list_projects", "agent_summary", "agent_diff", "usage", "agent_options", "search", "wait_for_agent", "get_usage", "pr_status", "list_scheduled", "daily_overview", "list_schedules", "pending_questions", "list_settings", "get_setting", "list_agent_mcp_servers"];
  expect(toolsFor("read").map(t => t.name)).toEqual(READ);
  expect(toolsFor("full").map(t => t.name)).toEqual([...READ, "send_message", "merge_queued_messages", "answer_question", "start_agent", "stop_agent", "close_finished_agents", "rebase_agent", "merge_pr", "cancel_scheduled", "watch_agent", "set_autonomous", "create_project", "archive_project", "unarchive_project", "create_schedule", "update_schedule", "pause_schedule", "resume_schedule", "delete_schedule", "run_schedule_now", "set_settings", "set_agent_mcp_server", "add_agent_mcp_server"]);
  for (const t of toolsFor("read")) expect(t.annotations).toEqual({ readOnlyHint: true });
  const { d, calls } = fakeDeps("read");
  const l = await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(l.result.tools.map((t: any) => t.name)).not.toContain("send_message");
  // Auch ein direkter Aufruf an der Liste vorbei geht nicht durch
  const r = await call(d, "send_message", { agent: "shop", text: "los" });
  expect(r.result.isError).toBe(true);
  expect(calls).toEqual([]);
  const off = await call(fakeDeps("off").d, "list_agents");
  expect(off.result.isError).toBe(true);
  expect(text(off)).toContain("switched off");
});

test("Kein Browser per Fernsteuerung: tools/list ohne browser_*, auch mit browser: full in mcp.json", async () => {
  // Alte Einstellung: mcp.json mit browser: "full" und ein Browser-Eintrag in den Deps wie früher in main.ts
  const { d } = fakeDeps("full");
  const old = { ...d, browser: { mode: () => "full", call: async () => ({ content: [{ type: "text", text: "geklickt" }] }) } } as any as McpDeps;
  const l = await handleMcp(old, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  expect(l.result.tools.length).toBeGreaterThan(0);
  expect(l.result.tools.filter((t: any) => t.name.startsWith("browser_"))).toEqual([]);
  const i = await handleMcp(old, { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  expect(i.result.instructions).not.toContain("browser_");
  const c = await call(old, "browser_click", { ref: "e1" });
  expect(c.result.isError).toBe(true);
  expect(text(c)).toContain("browser_click");
  expect(text(c)).toContain("not available");
  // main.ts liest browser aus mcp.json nicht mehr und gibt den Deps keinen Browser
  const src = await Bun.file(new URL("../server/main.ts", import.meta.url)).text();
  expect(src).not.toContain("mcpBrowserMode");
  expect(src).not.toContain("mcpbrowser.ts");
  const deps = src.slice(src.indexOf("const mcpDeps: McpDeps"), src.indexOf("// Aufgaben-Backlog"));
  expect(deps).not.toMatch(/\bbrowser:/);
});

test("Agent per ID oder eindeutigem Projektnamen, mehrdeutig mit Hinweis", () => {
  const { d } = fakeDeps();
  const list = d.agents();
  expect(findAgent(list, "w1:p2").project).toBe("blog");
  expect(findAgent(list, "SHOP").id).toBe("w1:p1");
  expect(() => findAgent(list, "api")).toThrow(/Several agents.*w2:p1.*w2:p2/);
  expect(() => findAgent(list, "nix")).toThrow(/No agent/);
  expect(() => findAgent(list, "")).toThrow(/missing/);
});

test("list_agents, read_chat (gekürzt), pending_questions mit Hash", async () => {
  const { d } = fakeDeps();
  const l = JSON.parse(text(await call(d, "list_agents")));
  expect(l).toHaveLength(4);
  expect(l[0]).toMatchObject({ id: "w1:p1", project: "shop", waiting_for_user: true });
  // Über start_agent gestartet: started_via, sonst fehlt das Feld
  expect(l[2].started_via).toBe("mcp");
  expect("started_via" in l[0]).toBe(false);
  const c = JSON.parse(text(await call(d, "read_chat", { agent: "blog", limit: 99 })));
  expect(c.messages).toHaveLength(2);
  expect(c.messages[1].text.length).toBeLessThan(1600);
  const p = JSON.parse(text(await call(d, "pending_questions")));
  expect(p).toEqual([{ agent: "w1:p1", project: "shop", kind: "claude", question: "Bash command\nrm -rf dist", options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }], hash: "h1" }]);
});

test("send_message: gesendet oder in der Warteschlange, protokolliert", async () => {
  const { d, calls } = fakeDeps();
  expect(text(await call(d, "send_message", { agent: "shop", text: " Bitte testen " }))).toBe("Sent to shop.");
  expect(text(await call(d, "send_message", { agent: "w1:p2", text: "Und dann" }))).toContain("queued");
  expect(calls).toEqual([["send", "w1:p1", "Bitte testen"], ["log", "send", "w1:p1", "Bitte testen"], ["send", "w1:p2", "Und dann"], ["log", "send", "w1:p2", "Und dann"]]);
  expect((await call(d, "send_message", { agent: "shop", text: "  " })).result.isError).toBe(true);
  expect((await call(d, "send_message", { agent: "shop", text: "x".repeat(8001) })).result.isError).toBe(true);
});

test("send_message ohne mode: Verhalten wie bisher, mode queue gleichwertig; drop_queued nur mit force/cancel", async () => {
  const { d, calls } = fakeDeps();
  expect(text(await call(d, "send_message", { agent: "w1:p2", text: "Und dann", mode: "queue" }))).toBe("blog is busy, the message is queued and will be sent when it is free.");
  expect(calls.filter(c => c[0] === "urgent")).toEqual([]);
  const bad = await call(d, "send_message", { agent: "blog", text: "x", drop_queued: true });
  expect(bad.result.isError).toBe(true);
  expect(text(bad)).toContain("force or cancel");
  expect(text(await call(d, "send_message", { agent: "blog", text: "x", mode: "sofort" }))).toContain("Unknown mode");
  expect(text(await call(d, "send_message", { agent: "blog", text: "x", mode: "force", drop_queued: "ja" }))).toContain("true or false");
  expect(text(await call(d, "send_message", { agent: "blog", mode: "force" }))).toBe("text is missing");
  expect(text(await call(d, "send_message", { agent: "blog" }))).toBe("text is missing");
  expect(calls.filter(c => c[0] === "urgent" || c[0] === "send")).toEqual([["send", "w1:p2", "Und dann"]]);
});

test("send_message force: unterbricht und sendet, Eingereihtes bleibt in der Vorgabe; Ergebnis als JSON", async () => {
  const { d, calls } = fakeDeps();
  // Uhr weit vor denen der wait_for_agent-Tests: der gemerkte Sendezeitpunkt reicht nicht hinein
  d.now = () => 0;
  const r = JSON.parse(text(await call(d, "send_message", { agent: "blog", text: " STOPP, nicht drucken ", mode: "force" })));
  expect(r).toMatchObject({ agent: "w1:p2", project: "blog", kind: "codex", mode: "force", result: "interrupted_and_sent", interrupted: true, dropped_queued: 0, queued_remaining: 2 });
  expect(r.note).toContain("interrupted");
  expect(r.note).toContain("2 queued messages kept; they follow");
  expect(calls).toContainEqual(["urgent", "w1:p2", { mode: "force", text: "STOPP, nicht drucken", dropQueued: false }]);
  expect(calls).toContainEqual(["log", "force", "w1:p2", "STOPP, nicht drucken"]);
  // Agent arbeitet nicht: einfach gesendet
  const idle = JSON.parse(text(await call(d, "send_message", { agent: "w2:p1", text: "Korrektur", mode: "force" })));
  expect(idle).toMatchObject({ result: "sent", interrupted: false });
  expect(idle.note).toContain("nothing was interrupted");
});

test("send_message cancel: ohne Text, verwirft Eingereihtes in der Vorgabe und nennt die Texte; drop_queued false behält sie", async () => {
  const { d, calls } = fakeDeps();
  const r = JSON.parse(text(await call(d, "send_message", { agent: "blog", mode: "cancel" })));
  expect(r).toMatchObject({ result: "cancelled", interrupted: true, dropped_queued: 2, queued_remaining: 0 });
  expect(r.dropped_messages).toEqual([{ text: "Danach drucken" }, { text: "Später", scheduled_for: "2026-12-14T18:00:00.000Z" }]);
  expect(r.note).toContain("2 queued messages were dropped");
  expect(calls).toContainEqual(["urgent", "w1:p2", { mode: "cancel", text: undefined, dropQueued: true }]);
  expect(calls).toContainEqual(["log", "cancel", "w1:p2", "(ohne Nachricht)"]);
  const keep = JSON.parse(text(await call(d, "send_message", { agent: "blog", mode: "cancel", drop_queued: false })));
  expect(keep).toMatchObject({ result: "cancelled", dropped_queued: 0, queued_remaining: 2 });
  expect(keep.note).toContain("the next one is delivered now");
  expect(JSON.parse(text(await call(d, "send_message", { agent: "w2:p1", mode: "cancel" }))).result).toBe("nothing_to_cancel");
});

test("send_message force/cancel: Agent wartet auf eine Antwort oder existiert nicht: Fehler, nichts unterbrochen", async () => {
  const { d, calls } = fakeDeps();
  const w = await call(d, "send_message", { agent: "shop", text: "Halt", mode: "force" });
  expect(w.result.isError).toBe(true);
  expect(text(w)).toContain("pending_questions");
  expect((await call(d, "send_message", { agent: "nix", mode: "cancel" })).result.isError).toBe(true);
  expect(calls).toEqual([]);
  // Fehler aus der App (z. B. hört nicht auf) kommen als Text zurück
  d.urgent = async () => { throw Object.assign(new Error("Esc ist angekommen, aber der Agent arbeitet nach 10 Sekunden noch."), { status: 504 }); };
  const e = await call(d, "send_message", { agent: "blog", mode: "cancel" });
  expect(e.result.isError).toBe(true);
  expect(text(e)).toContain("arbeitet nach 10 Sekunden noch");
});

test("send_message: Beschreibung erklärt force/cancel und die nötige Zustimmung", () => {
  const t = toolsFor("full").find(x => x.name === "send_message")! as any;
  expect(t.inputSchema.required).toEqual(["agent"]);
  expect(t.inputSchema.properties.mode.enum).toEqual(["queue", "force", "cancel"]);
  expect(t.inputSchema.properties.drop_queued.type).toBe("boolean");
  expect(t.description).toContain("emergency stop");
  expect(t.description).toContain("clear yes");
  expect(t.description).toContain("never interrupt an agent on your own judgement");
});

test("answer_question: nur mit passendem Hash und gültiger Option, sonst nichts", async () => {
  const { d, calls, dialogs } = fakeDeps();
  const bad = await call(d, "answer_question", { agent: "shop", option: 1, hash: "alt" });
  expect(bad.result.isError).toBe(true);
  expect(text(bad)).toContain("changed");
  expect((await call(d, "answer_question", { agent: "shop", option: 3, hash: "h1" })).result.isError).toBe(true);
  expect((await call(d, "answer_question", { agent: "blog", option: 1, hash: "h1" })).result.isError).toBe(true);
  expect(calls).toEqual([]);
  expect(text(await call(d, "answer_question", { agent: "shop", option: 2, hash: "h1" }))).toBe("Answered shop: No.");
  expect(calls).toEqual([["answer", "w1:p1", 2, "h1"], ["log", "answer", "w1:p1", "No"]]);
  // Mehrfachauswahl und Texteingabe nur in der App
  dialogs["w1:p1"] = { ...dialogs["w1:p1"], unsupported: "Multiple choice question, please answer it in the app" };
  const multi = await call(d, "answer_question", { agent: "shop", option: 1, hash: "h1" });
  expect(text(multi)).toContain("in the app");
});

test("Fehler der App (ActionError) kommen als Text zurück, interne Fehler nicht im Detail", async () => {
  const { d } = fakeDeps();
  d.send = async () => { throw Object.assign(new Error("Too many write actions"), { status: 429 }); };
  expect(text(await call(d, "send_message", { agent: "shop", text: "x" }))).toBe("Too many write actions");
  d.send = async () => { throw new Error("geheimer Pfad /home/x"); };
  const orig = console.error; console.error = () => {};
  try { expect(text(await call(d, "send_message", { agent: "shop", text: "x" }))).toBe("Internal error"); } finally { console.error = orig; }
});

test("HTTP: POST einzeln und als Stapel, Benachrichtigung 202, GET 405, Unsinn 400, zu groß 413", async () => {
  const { d } = fakeDeps();
  const post = (b: string) => mcpHttp(d, new Request("http://x/mcp", { method: "POST", body: b, headers: { "content-type": "application/json" } }));
  const one = await post(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" }));
  expect(one.status).toBe(200);
  expect(await one.json()).toEqual({ jsonrpc: "2.0", id: 7, result: {} });
  const batch = await post(JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }]));
  expect(await batch.json()).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
  expect((await post(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).status).toBe(202);
  expect((await post("{kaputt")).status).toBe(400);
  expect((await post("x".repeat(70_000))).status).toBe(413);
  expect((await mcpHttp(d, new Request("http://x/mcp"))).status).toBe(405);
  expect((await mcpHttp(d, new Request("http://x/mcp", { method: "DELETE" }))).status).toBe(204);
});

test("mcpAudience: aus der Umgebung oder Datei, leer ohne Einrichtung", () => {
  expect(mcpAudience({})).toBe("");
  expect(mcpAudience({ HERDR_APP_MCP_AUD: " abc " })).toBe("abc");
  const dir = mkdtempSync(join(tmpdir(), "mcpaud-"));
  writeFileSync(join(dir, "aud"), "def\n");
  expect(mcpAudience({ HERDR_APP_MCP_AUD_FILE: join(dir, "aud") })).toBe("def");
  expect(() => mcpAudience({ HERDR_APP_MCP_AUD_FILE: join(dir, "fehlt") })).toThrow(ConfigError);
});

test("normMcpUrl: https, /mcp ergänzt, anderer Pfad oder http abgelehnt", async () => {
  const { normMcpUrl, McpConfigError } = await import("../server/mcp.ts");
  expect(normMcpUrl("")).toBe("");
  expect(normMcpUrl("mcp.example.com")).toBe("https://mcp.example.com/mcp");
  expect(normMcpUrl("https://mcp.example.com/")).toBe("https://mcp.example.com/mcp");
  expect(normMcpUrl(" https://mcp.example.com/mcp ")).toBe("https://mcp.example.com/mcp");
  expect(() => normMcpUrl("http://mcp.example.com")).toThrow(McpConfigError);
  expect(() => normMcpUrl("https://mcp.example.com/api")).toThrow(/mcp/);
  expect(() => normMcpUrl("https://u:p@mcp.example.com")).toThrow(McpConfigError);
  expect(() => normMcpUrl("https://mcp.example.com/mcp?x=1")).toThrow(McpConfigError);
});

test("validAud: genau 64 Hex-Zeichen", async () => {
  const { validAud } = await import("../server/mcp.ts");
  expect(validAud("a".repeat(64))).toBe(true);
  expect(validAud("A".repeat(64))).toBe(false);
  expect(validAud("a".repeat(63))).toBe(false);
});

test("checkMcpSetup: alles bereit, Managed OAuth aus, falsches Team, ohne Registrierung, nicht erreichbar", async () => {
  const { checkMcpSetup } = await import("../server/mcp.ts");
  const TEAM = "https://team.cloudflareaccess.com";
  const fake = (o: { status?: number; www?: string; servers?: string[]; reg?: boolean; down?: boolean }) => (async (u: any, init?: any) => {
    if (o.down) throw new Error("getaddrinfo ENOTFOUND");
    const url = String(u);
    if (init?.method === "POST") return new Response("", { status: o.status ?? 401, headers: o.www === "" ? {} : { "www-authenticate": o.www ?? 'Bearer realm="OAuth", resource_metadata="https://mcp.example.com/.well-known/cloudflare-access-protected-resource/mcp"' } });
    if (url.includes("protected-resource")) return Response.json({ resource: "https://mcp.example.com", authorization_servers: o.servers ?? [TEAM] });
    if (url.endsWith("/.well-known/oauth-authorization-server")) return Response.json(o.reg === false ? { issuer: TEAM } : { issuer: TEAM, registration_endpoint: TEAM + "/cdn-cgi/access/oauth/registration" });
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  const url = "https://mcp.example.com/mcp";
  expect(await checkMcpSetup(url, TEAM, fake({}))).toEqual({ reach: true, oauth: true, issuer: true, registration: true, detail: "" });
  const redirect = await checkMcpSetup(url, TEAM, fake({ status: 302, www: "" }));
  expect(redirect).toMatchObject({ reach: true, oauth: false });
  expect(redirect.detail).toContain("Managed OAuth");
  expect(await checkMcpSetup(url, TEAM, fake({ status: 404, www: "" }))).toMatchObject({ reach: true, oauth: false });
  expect(await checkMcpSetup(url, TEAM, fake({ servers: ["https://anderes.cloudflareaccess.com"] }))).toMatchObject({ oauth: true, issuer: false, registration: false });
  const noReg = await checkMcpSetup(url, TEAM, fake({ reg: false }));
  expect(noReg).toMatchObject({ issuer: true, registration: false });
  expect(noReg.detail).toContain("Dynamic Client Registration");
  const down = await checkMcpSetup(url, TEAM, fake({ down: true }));
  expect(down.reach).toBe(false);
  expect(down.detail).toContain("Nicht erreichbar");
});

test("list_projects: alle Projekte samt leeren, mit Pfad und Zahl laufender Agents, schon ab Nur lesen", async () => {
  const { d } = fakeDeps("read");
  const r = await call(d, "list_projects");
  expect(r.result.isError).toBeUndefined();
  const ps = JSON.parse(text(r));
  expect(ps.projects).toContainEqual({ name: "leer", path: "~/src/leer", running_agents: 0 });
  expect(ps.projects).toContainEqual({ name: "api", path: "~/src/api", running_agents: 2 });
  expect(ps.archived_hidden).toBeUndefined();
  const none = fakeDeps("read"); none.d.projects = () => [];
  expect(text(await call(none.d, "list_projects"))).toContain("No projects");
});

const MORE: McpProject[] = [
  { name: "api-live", path: "~/src/api-live", agents: 1, git: true, main: "api", branch: "live" },
  { name: "BB-wt", path: "~/src/BB-wt", agents: 0, main: "api" },
  { name: "alt", path: "~/src/alt", agents: 0, archived: true },
  { name: "alt-wt", path: "~/src/alt-wt", agents: 0, main: "alt", archived: true },
];

test("list_projects: Worktrees unter dem Hauptprojekt, archivierte nur auf Wunsch, Zahl der ausgeblendeten", async () => {
  const { d } = fakeDeps("read", MORE);
  const ps = JSON.parse(text(await call(d, "list_projects")));
  expect(ps.projects.map((p: any) => p.name)).toEqual(["api", "blog", "leer", "shop"]);
  expect(ps.projects[0].worktrees).toEqual([{ name: "api-live", path: "~/src/api-live", branch: "live", running_agents: 1 }, { name: "BB-wt", path: "~/src/BB-wt", running_agents: 0 }]);
  expect(ps.projects[1].worktrees).toBeUndefined();
  expect(ps.archived_hidden).toBe(1);
  const all = JSON.parse(text(await call(d, "list_projects", { include_archived: true })));
  const alt = all.projects.find((p: any) => p.name === "alt");
  expect(alt).toEqual({ name: "alt", path: "~/src/alt", running_agents: 0, archived: true, worktrees: [{ name: "alt-wt", path: "~/src/alt-wt", running_agents: 0 }] });
  expect(all.archived_hidden).toBeUndefined();
});

test("start_agent und search finden auch Worktrees und archivierte Projekte; die Fehlerliste nennt nur sichtbare", async () => {
  const { d, calls } = fakeDeps("full", MORE);
  expect(text(await call(d, "start_agent", { project: "api-live" }))).toContain('"project":"api-live"');
  expect(text(await call(d, "start_agent", { project: "alt" }))).toContain('"project":"alt"');
  const bad = text(await call(d, "start_agent", { project: "gibtsnicht" }));
  expect(bad).toContain("api, blog, leer, shop");
  expect(bad).not.toContain("alt");
  await call(d, "search", { query: "login", project: "alt" });
  expect(calls.find(c => c[0] === "search")[1].project).toBe("alt");
});

test("archive_project / unarchive_project: nur bei Lesen und steuern, Name geprüft, schon archiviert, Worktree eines archivierten Projekts", async () => {
  const ro = fakeDeps("read", MORE);
  expect((await call(ro.d, "archive_project", { project: "leer" })).result.isError).toBe(true);
  const { d, calls } = fakeDeps("full", MORE);
  const r = JSON.parse(text(await call(d, "archive_project", { project: "LEER" })));
  expect(r).toMatchObject({ project: "leer", archived: true });
  expect(calls).toContainEqual(["archive", "leer", true]);
  expect(calls.some(c => c[0] === "log" && c[1] === "archive")).toBe(true);
  calls.length = 0;
  expect(JSON.parse(text(await call(d, "archive_project", { project: "alt" }))).note).toContain("Already");
  expect(calls).toEqual([]);
  expect(text(await call(d, "unarchive_project", { project: "alt-wt" }))).toContain("Unarchive alt instead");
  expect(JSON.parse(text(await call(d, "unarchive_project", { project: "alt" })))).toMatchObject({ project: "alt", archived: false });
  expect(calls).toContainEqual(["archive", "alt", false]);
  const unk = await call(d, "archive_project", { project: "nix" });
  expect(unk.result.isError).toBe(true);
  expect(text(unk)).toContain("Unknown project");
});

test("start_agent: nur bei Lesen und steuern, Projekt und Art geprüft, Obergrenze, ID zurück", async () => {
  const ro = fakeDeps("read");
  expect((await call(ro.d, "start_agent", { project: "leer" })).result.isError).toBe(true);
  expect(ro.calls).toEqual([]);
  const { d, calls } = fakeDeps();
  const unknown = await call(d, "start_agent", { project: "gibtsnicht" });
  expect(unknown.result.isError).toBe(true);
  expect(text(unknown)).toContain("Unknown project gibtsnicht");
  expect(text(unknown)).toContain("api, blog, leer, shop");
  expect(text(await call(d, "start_agent", {}))).toContain("project is missing");
  const kind = await call(d, "start_agent", { project: "leer", kind: "gemini" });
  expect(text(kind)).toBe("Unknown kind gemini. Kinds set up on this server: claude, codex, antigravity");
  const notSet = await call(d, "start_agent", { project: "leer", kind: "opencode" });
  expect(text(notSet)).toContain("opencode is not set up");
  expect(text(notSet)).toContain("claude, codex, antigravity");
  expect(calls).toEqual([]);
  // Obergrenze: so viele laufen schon, wie erlaubt sind
  const full = fakeDeps(); full.d.maxAgents = () => 4;
  const lim = await call(full.d, "start_agent", { project: "leer" });
  expect(lim.result.isError).toBe(true);
  expect(text(lim)).toContain("Limit reached: 4 agents are running, at most 4");
  expect(full.calls).toEqual([]);
  // Erfolg: Standard claude, Projektname ohne Groß/klein, antigravity heißt intern agy
  const ok = JSON.parse(text(await call(d, "start_agent", { project: "LEER", prompt: "  Lies die README  ", title: "Doku" })));
  expect(ok).toMatchObject({ agent: "w9:p1", project: "leer", kind: "claude", first_message: "sent", model: "opus", mode: "auto" });
  expect(calls[0]).toEqual(["start", { project: "leer", kind: "claude", prompt: "Lies die README", title: "Doku" }]);
  expect(calls[1]).toEqual(["log", "start", "w9:p1", "claude opus: Lies die README"]);
  await call(d, "start_agent", { project: "blog", kind: "antigravity" });
  expect(calls[2]).toEqual(["start", { project: "blog", kind: "agy", prompt: undefined }]);
  expect(text(await call(d, "start_agent", { project: "leer", prompt: "x".repeat(8001) }))).toContain("too long");
});

test("start_agent, dann send_message mit der neuen ID, read_chat zeigt beide Nachrichten", async () => {
  const { d } = fakeDeps();
  const list = [...d.agents()];
  const chats: Record<string, { role: "user" | "assistant"; text: string }[]> = {};
  d.agents = () => list;
  d.start = async o => {
    const id = "w9:p" + (list.length + 1);
    list.push({ id, project: o.project, kind: o.kind, status: o.prompt ? "working" : "idle", title: o.title || "", waiting: false });
    chats[id] = o.prompt ? [{ role: "user", text: o.prompt }] : [];
    return { id };
  };
  d.send = async (id, t) => { (chats[id] ||= []).push({ role: "user", text: t }); return "sent"; };
  d.chat = async (id, limit) => (chats[id] || []).slice(-limit);
  const started = JSON.parse(text(await call(d, "start_agent", { project: "leer", prompt: "Erste Aufgabe" })));
  const id = started.agent;
  expect(JSON.parse(text(await call(d, "list_agents"))).some((a: any) => a.id === id)).toBe(true);
  const sent = await call(d, "send_message", { agent: id, text: "Zweite Aufgabe" });
  expect(sent.result.isError).toBeUndefined();
  expect(text(sent)).toBe("Sent to leer.");
  const chat = JSON.parse(text(await call(d, "read_chat", { agent: id })));
  expect(chat.messages.map((m: any) => m.text)).toEqual(["Erste Aufgabe", "Zweite Aufgabe"]);
});

test("main.ts: Projekte aus derselben Quelle wie Neuer Agent, Start wie in der App, wartet auf den neuen Agent", async () => {
  const src = await Bun.file(new URL("../server/main.ts", import.meta.url)).text();
  expect(src).toContain('if (req.method === "GET" && p === "/api/projects") return json(listProjects());');
  const deps = src.slice(src.indexOf("const mcpDeps: McpDeps"), src.indexOf("// Aufgaben-Backlog"));
  expect(deps).toContain("const l = listProjects();");
  expect(deps).toContain("if (!isProjectDir(o.project))");
  expect(deps).toContain("mcpWrite();");
  // Derselbe Weg wie POST /api/agents, mit Warten auf die Bereitschaft
  expect(src).toContain('if (req.method === "POST" && p === "/api/agents") return json(await startNewAgent(await body()));');
  expect(deps).toContain("r = await startNewAgent({ agent: o.kind, project: o.project, mode, model: o.model, effort: o.effort, prompt: o.prompt, name: o.title, worktree: o.branch, costLimit: o.costLimit }, true, {");
  expect(deps).toContain('const mode = o.mode || (o.kind === "claude" ? "auto" : undefined);');
  expect(deps).toContain("poller.snapshot.agents.some(a => a.id === r.pane)");
  expect(deps).toContain("newProject(PROJECTS_ROOT, o.name, { git: o.git, clone: o.clone }, gitRun)");
  expect(deps).toContain("kinds: () => FEATURES.kinds");
  // Obergrenze nur aus der festen Auswahl
  expect(src).toContain("MCP_MAX_AGENTS.includes(Number(b.maxAgents))");
});

test("agent_options: in der App hinterlegter Standard-Effort ist als solcher erkennbar", async () => {
  const { d } = fakeDeps("read"), was = d.options;
  d.options = () => was().map(o => o.kind === "claude" ? { ...o, models: o.models.map((m, i) => i ? m : { ...m, effort: "medium", own: true }) } : o);
  const c = JSON.parse(text(await call(d, "agent_options", { kind: "claude" })))[0];
  expect(c.models[0]).toMatchObject({ id: "opus", default_effort: "medium", default_effort_source: "app_setting" });
  expect(c.models.slice(1).every((m: any) => m.default_effort_source === undefined)).toBe(true);
});

test("agent_options: Modelle mit Effort, Modi und Vorgaben je Art, Antigravity unter seinem Namen", async () => {
  const { d } = fakeDeps("read");
  const all = JSON.parse(text(await call(d, "agent_options")));
  expect(all.map((o: any) => o.kind)).toEqual(["claude", "codex", "antigravity"]);
  const c = all[0];
  expect(c).toMatchObject({ default_model: "opus", default_mode: "auto", title: true });
  expect(c.models[0]).toEqual({ id: "opus", name: "Opus 5.5", model_id: "claude-opus-5-5", model_id_source: "running_session", efforts: ["low", "medium", "high", "xhigh", "max"], default_effort: "high" });
  expect(c.modes.map((m: any) => m.id)).toEqual(["default", "acceptEdits", "plan", "auto"]);
  expect(all[2].modes).toBeUndefined();
  expect(JSON.parse(text(await call(d, "agent_options", { kind: "antigravity" }))).length).toBe(1);
  expect(text(await call(d, "agent_options", { kind: "gemini" }))).toBe("Unknown or not set up kind gemini. Kinds set up: claude, codex, antigravity");
});

test("list_agents: je Agent model, model_id und effort, unbekannt ist null mit Hinweis", async () => {
  const { d } = fakeDeps("read");
  const l = JSON.parse(text(await call(d, "list_agents")));
  expect(l[0]).toMatchObject({ model: "opus", model_id: "claude-opus-5-5", effort: "high" });
  expect(l[0].model_id_note).toBeUndefined();
  expect(l[1]).toMatchObject({ model: "gpt-6.2-sol", model_id: "gpt-6.2-sol", effort: "medium" });
  // Nur das Alias bekannt (Modell gerade im Menü gewechselt): keine ID raten
  expect(l[2]).toMatchObject({ model: "sonnet", model_id: null, effort: null });
  expect(l[2].model_id_note).toContain("not known yet");
  expect(l[3]).toMatchObject({ model: null, model_id: null, effort: null });
  // Fehler beim Lesen eines Verlaufs lässt die Liste stehen
  d.modelOf = async () => { throw new Error("weg"); };
  expect(JSON.parse(text(await call(d, "list_agents")))[0]).toMatchObject({ id: "w1:p1", model_id: null });
});

test("agent_options: model_id aus Konfiguration oder laufender Sitzung, sonst null mit Hinweis", async () => {
  const { d } = fakeDeps("read");
  d.options = () => OPTIONS.map(o => o.kind === "claude" ? { ...o, models: o.models.map(m => m.id === "sonnet" ? { ...m, modelId: "claude-sonnet-5-5" } : m) } : o);
  const [c, x] = JSON.parse(text(await call(d, "agent_options")));
  expect(c.default_model_id).toBe("claude-opus-5-5");
  expect(c.models[0]).toMatchObject({ id: "opus", model_id: "claude-opus-5-5", model_id_source: "running_session" });
  expect(c.models[1]).toMatchObject({ id: "sonnet", model_id: "claude-sonnet-5-5", model_id_source: "config" });
  expect(c.models[2].model_id).toBeNull();
  expect(c.models[2].model_id_note).toContain("not known");
  expect(x.models[0]).toMatchObject({ id: "gpt-6.2-sol", model_id: "gpt-6.2-sol" });
});

test("start_agent: model_id aus der Sitzung, sonst aus der Konfiguration, sonst null mit Hinweis", async () => {
  const { d } = fakeDeps();
  const start = async (args: any = {}) => JSON.parse(text(await call(d, "start_agent", { project: "leer", ...args })));
  d.start = async () => ({ id: "w9:p1", model: "opus", effort: "high", modelId: "claude-opus-5-5" });
  expect(await start()).toMatchObject({ model: "opus", model_id: "claude-opus-5-5", effort: "high" });
  d.start = async () => ({ id: "w9:p1", model: "opus", effort: "high" });
  const none = await start();
  expect(none.model_id).toBeNull();
  expect(none.model_id_note).toContain("list_agents");
  d.options = () => OPTIONS.map(o => ({ ...o, models: o.models.map(m => m.id === "opus" ? { ...m, modelId: "claude-opus-5" } : m) }));
  expect((await start()).model_id).toBe("claude-opus-5");
  d.start = async () => ({ id: "w9:p1", model: "gpt-6.2-sol" });
  expect((await start({ kind: "codex" })).model_id).toBe("gpt-6.2-sol");
});

test("start_agent: Modell, Effort, Modus, Name und Branch werden geprüft und weitergegeben", async () => {
  const { d, calls } = fakeDeps();
  const ok = JSON.parse(text(await call(d, "start_agent", { project: "api", model: "Sonnet", effort: "LOW", mode: "plan", title: "Review", branch: "feature/x", prompt: "Los" })));
  expect(calls[0]).toEqual(["start", { project: "api", kind: "claude", prompt: "Los", model: "sonnet", effort: "low", mode: "plan", title: "Review", branch: "feature/x" }]);
  expect(ok).toMatchObject({ model: "sonnet", effort: "low", mode: "plan", title: "Review" });
  // Name statt ID: "Opus 5.5" und "opus" treffen dasselbe Modell
  await call(d, "start_agent", { project: "leer", model: "Opus 5.5" });
  expect(calls.at(-2)![1].model).toBe("opus");
  // Effort ohne Modell gilt für das Standardmodell
  await call(d, "start_agent", { project: "leer", effort: "max" });
  expect(calls.at(-2)![1].effort).toBe("max");
  const n = calls.length;
  const bad = async (args: any) => { const r = await call(d, "start_agent", { project: "api", ...args }); expect(r.result.isError).toBe(true); return text(r); };
  expect(await bad({ model: "gpt-9" })).toBe("Unknown model gpt-9 for claude. Models: opus (Opus 5.5), sonnet (Sonnet 5.5), haiku (Haiku 5.5)");
  expect(await bad({ model: "sonnet", effort: "max" })).toBe("Effort max is not available for sonnet. Efforts: low, medium, high");
  expect(await bad({ model: "haiku", effort: "low" })).toBe("Model haiku of claude has no effort levels");
  expect(await bad({ mode: "yolo" })).toBe("Unknown mode yolo for claude. Modes: default, acceptEdits, plan, auto");
  expect(await bad({ kind: "codex", mode: "plan" })).toBe("codex has no permission modes at start");
  expect(await bad({ kind: "antigravity", title: "x" })).toBe("title works only for claude and codex, not for antigravity");
  expect(await bad({ project: "leer", branch: "feature/x" })).toContain("leer is not a git repository");
  expect(await bad({ branch: "../../etc" })).toContain("Invalid branch name");
  expect(await bad({ branch: "-f" })).toContain("Invalid branch name");
  expect(calls.length).toBe(n);
});

test("start_agent: Fehler beim Start nennt den Schritt und die ID, wenn der Agent weiterläuft", async () => {
  const { ActionError, StartError } = await import("../server/actions.ts");
  const { d, calls } = fakeDeps();
  d.start = async () => { throw new StartError(502, "Erste Nachricht senden", "herdr: weg", "w9:p4", true); };
  const r = await call(d, "start_agent", { project: "leer", prompt: "Los" });
  expect(r.result.isError).toBe(true);
  expect(text(r)).toBe("start_agent failed. Erste Nachricht senden: herdr: weg (der Agent läuft trotzdem, ID w9:p4)");
  d.start = async () => { throw new ActionError(504, "x"); };
  expect(text(await call(d, "start_agent", { project: "leer" }))).toBe("start_agent failed. x");
  d.start = async () => { throw new Error("geheim"); };
  expect(text(await call(d, "start_agent", { project: "leer" }))).toBe("start_agent failed. Internal error");
  expect(calls.filter(c => c[0] === "log")).toEqual([]);
});

test("create_project: Name geprüft, keine Kollision, git init oder Klon, nur bei Lesen und steuern", async () => {
  const ro = fakeDeps("read");
  expect((await call(ro.d, "create_project", { name: "neu" })).result.isError).toBe(true);
  const { d, calls } = fakeDeps();
  const ok = JSON.parse(text(await call(d, "create_project", { name: "neu", git_init: true })));
  expect(ok).toEqual({ project: "neu", path: "~/src/neu", git: true, note: "Use this name with start_agent." });
  expect(calls[0]).toEqual(["project", { name: "neu", git: true, clone: undefined }]);
  await call(d, "create_project", { name: "klon", clone_url: "https://github.com/x/y.git" });
  expect(calls.at(-2)).toEqual(["project", { name: "klon", git: false, clone: "https://github.com/x/y.git" }]);
  const n = calls.length;
  for (const name of ["../x", "a/b", ".versteckt", "", "x".repeat(65), "mit leer"]) expect(text(await call(d, "create_project", { name }))).toContain("Invalid name");
  expect(text(await call(d, "create_project", { name: "API" }))).toBe("Project api already exists. Use it with start_agent or choose another name.");
  expect(text(await call(d, "create_project", { name: "z", git_init: true, clone_url: "https://github.com/x/y" }))).toContain("either git_init or clone_url");
  expect(calls.length).toBe(n);
});

test("start_agent: Name oder erste Nachricht gescheitert, trotzdem die ID mit Hinweis statt Fehler", async () => {
  const { d } = fakeDeps();
  d.start = async () => ({ id: "w22:pC", model: "opus", mode: "auto", warnings: ["Namen setzen: herdr: agent w22:pC is not an active named agent"] });
  const r = await call(d, "start_agent", { project: "leer", title: "Test", prompt: "Los" });
  expect(r.result.isError).toBeUndefined();
  const o = JSON.parse(text(r));
  expect(o).toMatchObject({ agent: "w22:pC", title: "not set", first_message: "sent" });
  expect(o.warnings[0]).toContain("Namen setzen");
  expect(o.note).toContain("The agent is running");
  d.start = async () => ({ id: "w22:pD", warnings: ["Erste Nachricht senden: herdr: weg"] });
  expect(JSON.parse(text(await call(d, "start_agent", { project: "leer", prompt: "Los" })))).toMatchObject({ agent: "w22:pD", first_message: "failed" });
});

// wait_for_agent mit falscher Uhr: jede Pause rückt die Zeit vor, step() ändert danach den Stand der Agents
// Jede Uhr startet woanders, damit der gemerkte Zeitpunkt von send_message nicht in den nächsten Test reicht
let clockBase = 1_000_000;
function waitDeps(step: (t: number, agents: McpAgent[]) => void = () => {}) {
  const f = fakeDeps();
  const base = (clockBase += 10_000_000);
  let t = base;
  const agents = f.d.agents();
  f.d.now = () => t;
  f.d.sleep = async ms => { t += ms; step(t - base, agents); };
  f.d.chat = async (id, limit) => [{ role: "user" as const, text: "Mach " + id }, { role: "assistant" as const, text: "y".repeat(5000) }].slice(-limit);
  return { ...f, agents, elapsed: () => t - base };
}
const wait = async (d: McpDeps, args: any) => JSON.parse(text(await call(d, "wait_for_agent", args)));

test("wait_for_agent: ruhiger Agent sofort, letzte Nachricht länger als bei read_chat", async () => {
  const { d, elapsed } = waitDeps();
  const r = await wait(d, { agent: "w2:p1", limit: 1 });
  expect(r).toMatchObject({ agent: "w2:p1", result: "finished", status: "done", waited_seconds: 0 });
  expect(r.messages).toHaveLength(1);
  expect(r.messages[0].text.length).toBeGreaterThan(3000);
  expect(r.messages[0].text.length).toBeLessThan(4100);
  expect(elapsed()).toBe(0);
});

test("wait_for_agent: arbeitet, dann fertig, erst nach zwei ruhigen Abfragen", async () => {
  let flicker = true;
  const { d, elapsed } = waitDeps((t, ag) => {
    const b = ag.find(a => a.id === "w1:p2")!;
    // kurzes Flackern auf idle nach 4 s, wirklich fertig ab 20 s
    if (t === 4000 && flicker) { b.status = "idle"; flicker = false; }
    else if (t < 20_000) b.status = "working";
    else b.status = "done";
  });
  const r = await wait(d, { agent: "blog" });
  expect(r).toMatchObject({ result: "finished", status: "done", kind: "codex" });
  expect(elapsed()).toBe(22_000);
  expect(r.messages).toHaveLength(2);
});

test("wait_for_agent: Frage kommt, mit Optionen und Hash; offene Frage gleich zu Beginn", async () => {
  const { d } = waitDeps((t, ag) => { if (t >= 6000) { const b = ag.find(a => a.id === "w1:p2")!; b.status = "blocked"; b.waiting = true; } });
  d.dialog = async id => id === "w1:p2" ? { question: "Edit file?", options: [{ n: 1, label: "Yes" }, { n: 2, label: "No" }], hash: "h9" } : null;
  const r = await wait(d, { agent: "w1:p2" });
  expect(r).toMatchObject({ result: "question", status: "blocked", waited_seconds: 6, question: { question: "Edit file?", hash: "h9" } });
  expect(r.note).toContain("answer_question");
  const now = await wait(waitDeps().d, { agent: "shop" });
  expect(now).toMatchObject({ result: "question", waited_seconds: 0, question: { hash: "h1" } });
});

test("wait_for_agent: Zeitlimit gibt den Stand zurück, Grenzen 10 bis 300 s, ohne SSE höchstens 90 s", async () => {
  const a = waitDeps();
  const r = await wait(a.d, { agent: "blog", timeout_seconds: 30 });
  expect(r).toMatchObject({ result: "timeout", status: "working", waited_seconds: 30 });
  expect(r.note).toContain("wait_for_agent again");
  const b = waitDeps();
  expect((await wait(b.d, { agent: "blog", timeout_seconds: 9999 })).waited_seconds).toBe(300);
  const c = waitDeps();
  expect((await wait(c.d, { agent: "blog", timeout_seconds: 1 })).waited_seconds).toBe(10);
  const e = waitDeps();
  const post = await mcpHttp(e.d, new Request("http://x/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "wait_for_agent", arguments: { agent: "blog", timeout_seconds: 300 } } }) }));
  expect(post.headers.get("content-type")).toContain("application/json");
  expect(JSON.parse((await post.json()).result.content[0].text).waited_seconds).toBe(WAIT_MAX_JSON);
});

test("wait_for_agent: nach send_message wartet es, bis der Agent losläuft; Warteschlange zählt als beschäftigt", async () => {
  const { d, elapsed } = waitDeps((t, ag) => {
    const b = ag.find(a => a.id === "w2:p1")!;
    b.status = t >= 6000 && t < 12_000 ? "working" : "done";
  });
  await call(d, "send_message", { agent: "w2:p1", text: "Weiter" });
  const r = await wait(d, { agent: "w2:p1" });
  expect(r.result).toBe("finished");
  expect(elapsed()).toBe(14_000);
  // Startet der Agent nie, ist nach der Schonfrist Schluss
  const n = waitDeps();
  await call(n.d, "send_message", { agent: "w2:p2", text: "Hallo" });
  expect((await wait(n.d, { agent: "w2:p2" })).result).toBe("finished");
  expect(n.elapsed()).toBe(30_000);
  const q = waitDeps((t, ag) => { ag.find(a => a.id === "w2:p2")!.queued = t >= 8000 ? 0 : 1; });
  q.agents.find(a => a.id === "w2:p2")!.queued = 1;
  expect((await wait(q.d, { agent: "w2:p2" })).result).toBe("finished");
  expect(q.elapsed()).toBe(8000);
});

test("wait_for_agent: beendeter Agent, unbekannter Agent", async () => {
  const { d } = waitDeps((t, ag) => { if (t >= 4000) ag.splice(ag.findIndex(a => a.id === "w1:p2"), 1); });
  const r = await wait(d, { agent: "blog" });
  expect(r).toMatchObject({ result: "ended", status: "ended", messages: [] });
  expect((await call(d, "wait_for_agent", { agent: "nix" })).result.isError).toBe(true);
});

test("wait_for_agent als SSE: Lebenszeichen als Fortschritt, am Ende das Ergebnis", async () => {
  const { d } = waitDeps((t, ag) => { ag.find(a => a.id === "w1:p2")!.status = t >= 25_000 ? "done" : "working"; });
  const res = await mcpHttp(d, new Request("http://x/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "wait_for_agent", arguments: { agent: "blog" }, _meta: { progressToken: "p1" } } }) }));
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  const body = await res.text();
  const events = body.split("\n\n").filter(x => x.startsWith("event: message")).map(x => JSON.parse(x.split("data: ")[1]));
  const prog = events.filter(e => e.method === "notifications/progress");
  expect(prog.map(e => e.params.progress)).toEqual([10, 20]);
  expect(prog[0].params).toMatchObject({ progressToken: "p1", total: 180, message: "blog: working" });
  const last = events.at(-1);
  expect(last.id).toBe(9);
  expect(JSON.parse(last.result.content[0].text)).toMatchObject({ result: "finished", status: "done" });
  // Ohne progressToken nur SSE-Kommentare als Lebenszeichen
  const p = waitDeps((t, ag) => { ag.find(a => a.id === "w1:p2")!.status = t >= 25_000 ? "done" : "working"; });
  const plain = await (await mcpHttp(p.d, new Request("http://x/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "wait_for_agent", arguments: { agent: "blog" } } }) }))).text();
  expect(plain.match(/^: waiting$/gm)).toHaveLength(3);
  expect(plain).not.toContain("notifications/progress");
});

test("wait_for_agent: Client geht, das Warten endet", async () => {
  const ac = new AbortController();
  const { d, elapsed } = waitDeps(t => { if (t >= 6000) ac.abort(); });
  const r = await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "wait_for_agent", arguments: { agent: "blog" } } }, "x", { signal: ac.signal });
  expect(JSON.parse(text(r)).result).toBe("timeout");
  expect(elapsed()).toBe(6000);
});

test("get_usage: Claude und Codex mit Fenstern, andere Arten ohne Grenzen, noch kein Stand", async () => {
  const { d } = fakeDeps();
  const now = Date.parse("2026-12-14T12:00:00Z");
  d.now = () => now;
  d.usage = () => [
    { kind: "claude", usage: { at: now - 60_000, five: { pct: 42, resetsAt: now + 90 * 60_000 }, week: { pct: 71, resetsAt: now + 3 * 86_400_000 } } },
    { kind: "codex", usage: null },
    { kind: "agy", usage: null },
  ];
  const r = JSON.parse(text(await call(d, "get_usage")));
  expect(r[0]).toEqual({ kind: "claude", five_hour: { used_percent: 42, resets_at: "2026-12-14T13:30:00.000Z", resets_in_minutes: 90 },
    weekly: { used_percent: 71, resets_at: "2026-12-17T12:00:00.000Z", resets_in_minutes: 4320 }, updated_at: "2026-12-14T11:59:00.000Z" });
  expect(r[1]).toEqual({ kind: "codex", note: expect.stringContaining("No usage known yet") });
  expect(r[2]).toEqual({ kind: "antigravity", note: "antigravity does not report subscription limits" });
  d.usage = () => [];
  expect(text(await call(d, "get_usage"))).toContain("No agent kinds");
  expect((await call(fakeDeps("read").d, "get_usage")).result.isError).toBeFalsy();
});

test("agent_summary: Zeilen als Text, PR-Link, Agent per Projektname, leerer Chat", async () => {
  const { d, calls } = fakeDeps("read");
  const r = JSON.parse(text(await call(d, "agent_summary", { agent: "shop" })));
  expect(r).toEqual({ agent: "w1:p1", project: "shop", status: "blocked", summary: "Aufgabe: Checkout bauen.\nErledigt, Tests grün.\nPR: https://github.com/a/b/pull/7", pr_url: "https://github.com/a/b/pull/7", branch: "feat/checkout", source: "ai" });
  expect(calls).toEqual([["summary", "w1:p1"]]);
  expect(text(await call(d, "agent_summary", { agent: "w2:p2" }))).toBe("No messages yet for api.");
  // Mehrdeutiger Projektname: Fehler mit den IDs
  const amb = await call(d, "agent_summary", { agent: "api" });
  expect(amb.result.isError).toBe(true);
  expect(text(amb)).toContain("w2:p1");
});

test("agent_diff: Status, Branch gegen Basis, PR mit Checks, versteckte Inhalte, kein Repository", async () => {
  const { d } = fakeDeps("read");
  const r = JSON.parse(text(await call(d, "agent_diff", { agent: "w1:p1" })));
  expect(r).toMatchObject({ agent: "w1:p1", branch: "feat/checkout", upstream: "origin/feat/checkout", ahead: 1, behind: 0, patch_of: "changes" });
  expect(r.pull_request).toEqual({ number: 7, title: "Checkout", url: "https://github.com/a/b/pull/7", state: "OPEN", checks: { ok: 1, failed: ["lint"], running: 0 } });
  expect(r.uncommitted).toMatchObject({ files: 3, added: 4, removed: 1 });
  expect(r.uncommitted.list).toEqual([
    { path: "src/a.ts", status: "modified", added: 3, removed: 1 }, { path: "notiz.md", status: "untracked" }, { path: ".env", status: "modified", added: 1, removed: 0, content_hidden: true },
  ]);
  expect(r.branch_vs_base).toMatchObject({ base: "origin/main", commits: ["abc123 Checkout"], files: 1, added: 10, removed: 2 });
  expect(r.patch).toContain("+y");
  expect(text(await call(d, "agent_diff", { agent: "blog" }))).toBe("blog (w1:p2) does not work in a git repository.");
});

test("usage: Agent oder Projekt, Zeitraum, Vorgabe 7 Tage ohne Agent, Fehler", async () => {
  const { d, calls } = fakeDeps("read");
  const before = Date.now();
  await call(d, "usage", {});
  const all = calls.pop()[1];
  expect(all.agent).toBeUndefined();
  expect(all.since).toBeGreaterThanOrEqual(before - 7 * 864e5);
  expect(all.since).toBeLessThanOrEqual(Date.now() - 7 * 864e5);
  await call(d, "usage", { agent: "shop" });
  expect(calls.pop()[1]).toEqual({ agent: { id: "w1:p1", project: "shop", kind: "claude", session: undefined }, since: undefined, until: undefined });
  await call(d, "usage", { project: "API", since: "2026-12-01", until: "2026-12-02" });
  const p = calls.pop()[1];
  expect(p.project).toBe("api");
  expect(p.since).toBe(new Date(2026, 11, 1).getTime());
  expect(p.until).toBe(new Date(2026, 11, 3).getTime() - 1);
  for (const [args, msg] of [
    [{ agent: "shop", project: "api" }, "either agent or project"], [{ project: "gibtsnicht" }, "Unknown project"],
    [{ since: "gestern" }, "Invalid since"], [{ since: "2026-12-05", until: "2026-12-01" }, "since is after until"],
  ] as [any, string][]) {
    const r = await call(d, "usage", args);
    expect(r.result.isError).toBe(true);
    expect(text(r)).toContain(msg);
  }
  expect(calls).toEqual([]);
});

test("daily_overview: heute mit Kosten, gestern ohne Hänger, falsches Datum", async () => {
  const { d, calls } = fakeDeps("read");
  const o = JSON.parse(text(await call(d, "daily_overview")));
  expect(o.counts).toEqual({ started: 1, finished: 2, stuck: 1, working: 0, running_now: 2 });
  expect(o.started[0]).toMatchObject({ project: "api", started_via: "mcp" });
  expect(o.finished.map((x: any) => [x.project, x.kind, x.state])).toEqual([["old", "codex", "ended"], ["api", "claude", "done"]]);
  expect(o.stuck[0]).toMatchObject({ project: "blog", kind: "antigravity", minutes: 20 });
  expect(o.cost).toMatchObject({ total_usd: 12.34, total_tokens: 5000, by_project: [{ project: "shop", cost_usd: 10 }] });
  const u = calls.find(c => c[0] === "usage")[1];
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  expect(u.since).toBe(midnight.getTime());
  const y = JSON.parse(text(await call(d, "daily_overview", { date: "yesterday" })));
  expect(y.stuck).toBeUndefined();
  expect(y.working).toBeUndefined();
  expect(text(await call(d, "daily_overview", { date: "7d" }))).toContain("Invalid date");
  expect(text(await call(d, "daily_overview", { date: "2999-01-01" }))).toContain("not begun");
});

test("notify und watch_agent: Push mit Fazit merken, erst nach erfolgreichem Senden", async () => {
  const { d, calls } = fakeDeps();
  const st = JSON.parse(text(await call(d, "start_agent", { project: "api", prompt: "Baue X", notify: true })));
  expect(st.notify).toBe(true);
  expect(calls.filter(c => c[0] === "watch")).toEqual([["watch", "w9:p1"]]);
  await call(d, "send_message", { agent: "w2:p1", text: "weiter", notify: true });
  await call(d, "send_message", { agent: "w1:p2", text: "jetzt", mode: "force", notify: true });
  expect(calls.filter(c => c[0] === "watch").map(c => c[1])).toEqual(["w9:p1", "w2:p1", "w1:p2"]);
  // Abgelehnt: keine Wache
  expect(text(await call(d, "send_message", { agent: "w2:p1", mode: "cancel", notify: true }))).toContain("queue or force");
  expect(text(await call(d, "send_message", { agent: "shop", text: "x", mode: "force", notify: true }))).toContain("waits for the user");
  expect(text(await call(d, "start_agent", { project: "api", notify: "ja" }))).toContain("notify must be true or false");
  expect(calls.filter(c => c[0] === "watch").length).toBe(3);
  // watch_agent
  const w = JSON.parse(text(await call(d, "watch_agent", { agent: "blog" })));
  expect(w).toMatchObject({ agent: "w1:p2", watching: true });
  expect(w.note).toContain("is working");
  expect(JSON.parse(text(await call(d, "watch_agent", { agent: "shop" }))).note).toContain("already waits");
  expect(JSON.parse(text(await call(d, "watch_agent", { agent: "w2:p1" }))).note).toContain("not working right now");
  expect(calls.find(c => c[0] === "log" && c[1] === "watch")).toEqual(["log", "watch", "w1:p2", "blog"]);
  expect((await call(fakeDeps("read").d, "watch_agent", { agent: "blog" })).result.isError).toBe(true);
});

test("after_pr: Start und Nachricht vormerken, gemergt sofort, geschlossen oder unlesbar Fehler; auflisten und verwerfen", async () => {
  const { d, calls } = fakeDeps();
  const st = JSON.parse(text(await call(d, "start_agent", { project: "api", prompt: "Weiter mit Teil 2", model: "sonnet", after_pr: "#1" })));
  expect(st).toMatchObject({ scheduled: "s1", waits_for: "a/api#1", action: "start_agent", project: "api", kind: "claude" });
  expect(calls.find(c => c[0] === "start")).toBeUndefined();
  expect(calls.find(c => c[0] === "schedule")[1].start).toMatchObject({ project: "api", kind: "claude", prompt: "Weiter mit Teil 2", model: "sonnet" });
  expect(calls.find(c => c[0] === "log" && c[1] === "schedule")[3]).toContain("starten nach a/api#1");
  // Nachricht an einen Agent, PR als URL
  const m = JSON.parse(text(await call(d, "send_message", { agent: "w2:p1", text: "Jetzt rebasen", after_pr: "https://github.com/x/y/pull/1" })));
  expect(m).toMatchObject({ scheduled: "s2", waits_for: "x/y#1", action: "send_message", agent: "w2:p1" });
  expect(calls.find(c => c[0] === "send")).toBeUndefined();
  // Auflisten und verwerfen
  const l = JSON.parse(text(await call(fakeDeps("read").d, "list_scheduled").then(() => call(d, "list_scheduled"))));
  expect(l.map((x: any) => [x.id, x.action, x.waits_for])).toEqual([["s1", "start_agent", "a/api#1"], ["s2", "send_message", "x/y#1"]]);
  expect(JSON.parse(text(await call(d, "cancel_scheduled", { id: "s1" }))).cancelled).toBe("s1");
  expect(text(await call(d, "cancel_scheduled", { id: "s1" }))).toContain("Nothing scheduled");
  // Schon gemergt: sofort
  const now = JSON.parse(text(await call(d, "start_agent", { project: "api", after_pr: "a/api#2" })));
  expect(now.agent).toBe("w9:p1");
  expect(now.note).toContain("already merged");
  expect(text(await call(d, "send_message", { agent: "w2:p1", text: "los", after_pr: "#2" }))).toStartWith("The pull request was already merged. Sent");
  // Fehler
  expect(text(await call(d, "start_agent", { project: "api", after_pr: "#3" }))).toContain("closed without merge");
  expect(text(await call(d, "start_agent", { project: "api", after_pr: "#9" }))).toContain("Could not read");
  expect(text(await call(d, "start_agent", { project: "leer", after_pr: "#1" }))).toContain("no GitHub remote");
  expect(text(await call(d, "start_agent", { project: "api", after_pr: "irgendwas" }))).toContain("after_pr: use a pull request URL");
  expect(text(await call(d, "send_message", { agent: "w2:p1", text: "x", mode: "force", after_pr: "#1" }))).toContain("only with mode queue");
  expect(text(await call(fakeDeps("read").d, "cancel_scheduled", { id: "s2" }))).toContain("not available");
  // Autonom vorgemerkt: Auftrag ohne Zusatz, eigener Branch, Merkmal für den späteren Start
  const au = fakeDeps();
  JSON.parse(text(await call(au.d, "start_agent", { project: "api", prompt: "Teil 3", autonomous: true, after_pr: "#1" })));
  const sch = au.calls.find(c => c[0] === "schedule")[1].start;
  expect(sch).toMatchObject({ prompt: "Teil 3", autonomous: true });
  expect(sch.branch).toMatch(/^auto\/teil-[0-9a-z]+$/);
  expect(au.calls.find(c => c[0] === "autonomous")).toBeUndefined();
  // notify wird mit vorgemerkt, nicht sofort gesetzt
  await call(au.d, "start_agent", { project: "api", prompt: "Teil 4", notify: true, after_pr: "#1" });
  await call(au.d, "send_message", { agent: "w2:p1", text: "Weiter", notify: true, after_pr: "#1" });
  const sc = au.calls.filter(c => c[0] === "schedule").map(c => c[1]);
  expect(sc[1].start.notify).toBe(true);
  expect(sc[2].message.notify).toBe(true);
  expect(au.calls.find(c => c[0] === "watch")).toBeUndefined();
});

test("rebase_agent: Anweisung mit Hauptbranch, Sprache, Zusatz; Fehler ohne Repo, auf main, bei offener Frage", async () => {
  const { d, calls } = fakeDeps();
  const r = JSON.parse(text(await call(d, "rebase_agent", { agent: "w2:p1", note: "Danach PR aktualisieren." })));
  expect(r).toMatchObject({ agent: "w2:p1", branch: "feat/checkout", onto: "origin/main", delivered: "sent", uncommitted_files: 3 });
  const sent = calls.find(c => c[0] === "send");
  expect(sent[1]).toBe("w2:p1");
  expect(sent[2]).toContain("git rebase origin/main");
  expect(sent[2]).toContain("--force-with-lease");
  expect(sent[2]).toEndWith("Danach PR aktualisieren.");
  expect(calls.find(c => c[0] === "log")).toEqual(["log", "send", "w2:p1", "Rebase auf main"]);
  // Englisch, eigener Basisbranch
  const en = fakeDeps(); en.d.lang = () => "en";
  JSON.parse(text(await call(en.d, "rebase_agent", { agent: "w2:p1", base: "origin/develop" })));
  expect(en.calls.find(c => c[0] === "send")[2]).toStartWith("Please bring your branch up to date with develop");
  // Fehler
  expect(text(await call(d, "rebase_agent", { agent: "blog" }))).toContain("does not work in a git repository");
  expect(text(await call(d, "rebase_agent", { agent: "shop" }))).toContain("waits for the user");
  expect(text(await call(d, "rebase_agent", { agent: "w2:p1", base: "feat/checkout" }))).toContain("nothing to rebase");
  expect(text(await call(d, "rebase_agent", { agent: "w2:p1", base: "-x" }))).toContain("Invalid base");
  expect((await call(fakeDeps("read").d, "rebase_agent", { agent: "w2:p1" })).result.isError).toBe(true);
});

test("stop_agent: beendet sauber, archiviert auf Wunsch, lehnt arbeitende und wartende ohne force ab", async () => {
  const { d, calls } = fakeDeps();
  // Fertiger Agent: beendet, ohne Archiv
  const r = JSON.parse(text(await call(d, "stop_agent", { agent: "w2:p1" })));
  expect(r).toMatchObject({ agent: "w2:p1", project: "api", stopped: true, archived: false, session: "sess-1" });
  expect(calls).toContainEqual(["stop", "w2:p1", { archive: false, force: false }]);
  expect(calls.find(c => c[0] === "log")).toEqual(["log", "stop", "w2:p1", "ohne Archiv: Auth"]);
  // Archivieren
  calls.length = 0;
  expect(JSON.parse(text(await call(d, "stop_agent", { agent: "w2:p1", archive: true }))).archived).toBe(true);
  expect(calls[0]).toEqual(["stop", "w2:p1", { archive: true, force: false }]);
  // Arbeitet oder wartet: nur mit force
  calls.length = 0;
  for (const agent of ["w1:p2", "w1:p1"]) {
    const e = await call(d, "stop_agent", { agent });
    expect(e.result.isError).toBe(true);
    expect(text(e)).toMatch(/force true/);
  }
  expect(calls.some(c => c[0] === "stop")).toBe(false);
  expect(JSON.parse(text(await call(d, "stop_agent", { agent: "blog", force: true }))).stopped).toBe(true);
  expect(calls).toContainEqual(["stop", "w1:p2", { archive: false, force: true }]);
  // Falsche Typen und Fehler beim Beenden
  expect(text(await call(d, "stop_agent", { agent: "w2:p1", archive: "ja" }))).toMatch(/archive must be true or false/);
  const f = await call(d, "stop_agent", { agent: "w2:p2" });
  expect(f.result.isError).toBe(true);
  expect(text(f)).toContain("Agent hat sich nicht beendet");
});

test("stop_agent nur bei Lesen und steuern", async () => {
  const { d, calls } = fakeDeps("read");
  const e = await call(d, "stop_agent", { agent: "w2:p1" });
  expect(e.error || e.result.isError).toBeTruthy();
  expect(calls.some(c => c[0] === "stop")).toBe(false);
});

test("close_finished_agents: Probelauf, Beenden mit Archiv, Filter und Fehler", async () => {
  const { d, calls } = fakeDeps();
  const dry = JSON.parse(text(await call(d, "close_finished_agents", { dry_run: true })));
  expect(dry.would_end.map((x: any) => x.agent)).toEqual(["w2:p1"]);
  expect(Object.fromEntries(dry.kept.map((x: any) => [x.agent, x.reason]))).toEqual({ "w2:p2": "idle, not finished (include_idle closes it too)", "w1:p2": "is working", "w3:p1": "active 1 min ago" });
  expect(calls.find(c => c[0] === "closeMany")).toBeUndefined();
  const r = JSON.parse(text(await call(d, "close_finished_agents", { include_idle: true, min_idle_minutes: 0 })));
  expect(calls.find(c => c[0] === "closeMany")[1]).toEqual(["w2:p1", "w2:p2", "w3:p1"]);
  expect(r.ended.map((x: any) => x.agent)).toEqual(["w2:p1", "w3:p1"]);
  expect(r.failed).toEqual([{ agent: "w2:p2", project: "api", error: "started working again" }]);
  expect(r.note).toContain("2 agents ended and archived");
  expect(calls.filter(c => c[0] === "log" && c[1] === "stop").map(c => c[2])).toEqual(["w2:p1", "w3:p1"]);
  // Filter
  const m = JSON.parse(text(await call(d, "close_finished_agents", { dry_run: true, only_started_via_mcp: true, include_idle: true })));
  expect(m.would_end.map((x: any) => x.agent)).toEqual(["w2:p1"]);
  const p = JSON.parse(text(await call(d, "close_finished_agents", { dry_run: true, project: "SHOP", min_idle_minutes: 0 })));
  expect(p.would_end.map((x: any) => x.agent)).toEqual(["w3:p1"]);
  expect(text(await call(d, "close_finished_agents", { project: "gibtsnicht" }))).toContain("No agent works on gibtsnicht");
  expect(JSON.parse(text(await call(d, "close_finished_agents", { project: "blog" }))).note).toBe("Nothing to clean up.");
  expect(text(await call(d, "close_finished_agents", { min_idle_minutes: -1 }))).toContain("0 to 10080");
  expect(text(await call(d, "close_finished_agents", { dry_run: "ja" }))).toContain("must be true or false");
  expect((await call(fakeDeps("read").d, "close_finished_agents", { dry_run: true })).result.isError).toBe(true);
});

test("pr_status: alle Projekte, ein Projekt, PR des Agents; Fehler bei falschen Angaben", async () => {
  const { d, calls } = fakeDeps("read");
  const all = JSON.parse(text(await call(d, "pr_status")));
  expect(all.scope).toBe("all projects");
  expect(all.repos.map((r: any) => r.repo)).toEqual(["a/api"]);
  expect(all.summary).toMatchObject({ open: 2, conflicts: ["a/api#2"], auto_merge_off: ["a/api#2"] });
  expect(all.errors).toEqual([{ project: "kaputt", repo: "a/kaputt", error: "HTTP 404" }]);
  expect(all.note).toContain("3 repositories checked");
  const p = JSON.parse(text(await call(d, "pr_status", { project: "API", since: "7d" })));
  expect(p.repos[0].merged[0].released_in).toBe("v1.2.0");
  expect(calls.at(-1)[1].project).toBe("api");
  const a = JSON.parse(text(await call(d, "pr_status", { agent: "shop" })));
  expect(a.agent_branch).toBe("feat/checkout");
  expect(a.agent_pull_request).toMatchObject({ repo: "a/shop", number: 7, ci: "fail", failed: ["Tests"] });
  expect(calls.at(-1)[1]).toMatchObject({ agent: "w1:p1" });
  expect(text(await call(d, "pr_status", { project: "blog" }))).toContain("not a git repository");
  expect(text(await call(d, "pr_status", { project: "x", agent: "shop" }))).toContain("either agent or project");
  expect(text(await call(d, "pr_status", { since: "gestern" }))).toContain("Invalid since");
});

test("merge_pr: URL, owner/repo#n, #n mit Projekt oder Agent; Ablehnung mit Begründung; Fehler bei falschen Angaben", async () => {
  const { d, calls } = fakeDeps();
  const r = JSON.parse(text(await call(d, "merge_pr", { pr: "https://github.com/a/b/pull/7" })));
  expect(r).toMatchObject({ merged: true, commit: "fff999", method: "squash" });
  expect(r.note).toContain("Merged. The workflow Release");
  expect(calls.find(c => c[0] === "merge")).toEqual(["merge", { repo: "a/b", number: 7 }, { method: undefined }]);
  expect(calls.find(c => c[0] === "log")).toEqual(["log", "merge", "", "a/b#7 Export (squash)"]);
  expect(JSON.parse(text(await call(d, "merge_pr", { pr: "a/b#8", method: "Rebase" }))).method).toBe("rebase");
  JSON.parse(text(await call(d, "merge_pr", { pr: "#9", project: "API" })));
  expect(calls.filter(c => c[0] === "merge").at(-1)[1]).toEqual({ repo: "a/api", number: 9 });
  JSON.parse(text(await call(d, "merge_pr", { pr: "10", agent: "shop" })));
  expect(calls.filter(c => c[0] === "repo").at(-1)[1]).toEqual({ agent: "w1:p1" });
  // Nicht grün: kein Fehler, sondern merged false mit Begründung, nichts im Protokoll
  const logs = calls.filter(c => c[0] === "log").length;
  const red = JSON.parse(text(await call(d, "merge_pr", { pr: "a/b#5" })));
  expect(red).toMatchObject({ merged: false, failed_checks: ["Tests"] });
  expect(red.note).toBe("Not merged: CI failed (Tests): it needs a fix first.");
  expect(JSON.parse(text(await call(d, "merge_pr", { pr: "a/b#6" }))).note).toContain("Already merged");
  expect(calls.filter(c => c[0] === "log").length).toBe(logs);
  expect(text(await call(d, "merge_pr", {}))).toContain("pr is missing");
  expect(text(await call(d, "merge_pr", { pr: "#9" }))).toContain("needs project or agent");
  expect(text(await call(d, "merge_pr", { pr: "#9", project: "leer" }))).toContain("pr: give the pull request as URL");
  expect(text(await call(d, "merge_pr", { pr: "kaputt" }))).toContain("pr: use a pull request URL");
  expect(text(await call(d, "merge_pr", { pr: "a/b#7", method: "fast-forward" }))).toContain("squash, merge or rebase");
  expect(text(await call(d, "merge_pr", { pr: "#9", project: "x", agent: "shop" }))).toContain("either agent or project");
  // Nur mit voller Stufe
  expect((await call(fakeDeps("read").d, "merge_pr", { pr: "a/b#7" })).result.isError).toBe(true);
  // Fehler aus gh gehen als Werkzeugfehler zurück
  d.mergePr = async () => { throw new Error("gh missing"); };
  expect(text(await call(d, "merge_pr", { pr: "a/b#7" }))).toBe("Could not merge a/b#7: gh missing");
});

test("start_agent autonomous: Zusatz zum Auftrag, eigener Branch, Markierung; Fehler ohne Auftrag, ohne Git, mit anderem Modus", async () => {
  const { d, calls } = fakeDeps();
  const r = JSON.parse(text(await call(d, "start_agent", { project: "api", prompt: "Baue den Export", autonomous: true })));
  expect(r).toMatchObject({ agent: "w9:p1", autonomous: true, first_message: "sent" });
  expect(r.branch).toMatch(/^auto\/baue-den-export-[0-9a-z]{1,5}$/);
  const st = calls.find(c => c[0] === "start")[1];
  expect(st.branch).toBe(r.branch);
  expect(st.prompt).toStartWith("Baue den Export\n\n---\nAutonomer Modus");
  expect(st.prompt).toContain("end_session");
  expect(st.prompt).toContain("Auto-Merge");
  expect(calls.find(c => c[0] === "autonomous")).toEqual(["autonomous", "w9:p1"]);
  // Eigener Branch bleibt, Englisch
  const en = fakeDeps(); en.d.lang = () => "en";
  const e = JSON.parse(text(await call(en.d, "start_agent", { project: "api", prompt: "Export", autonomous: true, branch: "feat/export", mode: "auto" })));
  expect(e.branch).toBe("feat/export");
  expect(en.calls.find(c => c[0] === "start")[1].prompt).toContain("Autonomous mode: work without asking");
  // Fehler
  expect(text(await call(d, "start_agent", { project: "api", autonomous: true }))).toContain("needs prompt");
  expect(text(await call(d, "start_agent", { project: "leer", prompt: "x", autonomous: true }))).toContain("not a git repository");
  expect(text(await call(d, "start_agent", { project: "api", prompt: "x", autonomous: true, mode: "plan" }))).toContain("mode auto");
  expect(text(await call(d, "start_agent", { project: "api", prompt: "x", autonomous: "ja" }))).toContain("must be true or false");
  expect(calls.filter(c => c[0] === "autonomous").length).toBe(1);
  // Ohne autonomous kein Zusatz
  await call(d, "start_agent", { project: "api", prompt: "Nur das" });
  expect(calls.filter(c => c[0] === "start").at(-1)[1].prompt).toBe("Nur das");
});

test("autoBranch: Umlaute, Satzzeichen, Länge", () => {
  expect(autoBranch("Größe der Übersicht ändern!", 1_000_000)).toBe("auto/groesse-der-uebersicht-aendern-lfls");
  expect(autoBranch("??", 36 ** 5 + 5)).toBe("auto/00005");
  expect(autoBranch("a".repeat(80), 1).length).toBeLessThanOrEqual(5 + 32 + 1 + 5);
});

test("start_agent: erster Auftrag hängt an einem Startdialog, first_message queued mit Hinweis auf pending_questions", async () => {
  const { d } = fakeDeps();
  d.start = async () => ({ id: "w36:p1", model: "opus", mode: "auto", warnings: ["Startdialog offen (z. B. Ordner-Vertrauen): Claude wartet auf eine Antwort. Name und Auftrag warten in der Warteschlange."] });
  const o = JSON.parse(text(await call(d, "start_agent", { project: "leer", prompt: "Los" })));
  expect(o).toMatchObject({ agent: "w36:p1", first_message: "queued" });
  expect(o.note).toContain("did not get the first message yet");
  expect(o.note).toContain("pending_questions");
});

test("pending_questions: wartet laut herdr, aber die Abfrage ist unbekannt: trotzdem genannt, mit Bildschirmende ohne lange Schlüssel", async () => {
  const { d } = fakeDeps();
  const list = d.agents();
  d.agents = () => [...list, { id: "w9:p1", project: "neu", kind: "claude", status: "blocked", title: "", waiting: true }];
  d.screen = async id => id === "w9:p1" ? "alt\n\n─────\n Update available\n token " + "a".repeat(40) + "\n ❯ Update now\n   Skip\n" : "";
  const p = JSON.parse(text(await call(d, "pending_questions")));
  expect(p).toHaveLength(2);
  expect(p[0].hash).toBe("h1");
  expect(p[1]).toMatchObject({ agent: "w9:p1", project: "neu", question: null });
  expect(p[1].screen).toContain("❯ Update now");
  expect(p[1].screen).not.toContain("a".repeat(40));
  expect(p[1].screen).not.toContain("─────");
  expect(p[1].note).toContain("does not recognize");
});

test("set_autonomous: an und aus, Git nötig, list_agents zeigt autonomous, Fehler ohne on", async () => {
  const { d, calls } = fakeDeps();
  // Einschalten: Git-Prüfung über agent_diff, Anweisung gesendet
  const on = JSON.parse(text(await call(d, "set_autonomous", { agent: "shop", on: true })));
  expect(on).toMatchObject({ agent: "w1:p1", project: "shop", autonomous: true, delivered: "sent" });
  expect(calls.find(c => c[0] === "diff")).toEqual(["diff", "w1:p1"]);
  expect(calls.find(c => c[0] === "setAutonomous")).toEqual(["setAutonomous", "w1:p1", true]);
  expect(calls.find(c => c[0] === "log" && c[1] === "send")).toEqual(["log", "send", "w1:p1", "Autonom an"]);
  // Arbeitet der Agent: in der Warteschlange
  const q = JSON.parse(text(await call(d, "set_autonomous", { agent: "blog", on: false })));
  expect(q).toMatchObject({ autonomous: false, delivered: "queued" });
  expect(q.note).toContain("queued");
  // Schon aus: nichts gesendet
  const u = JSON.parse(text(await call(d, "set_autonomous", { agent: "w2:p2", on: false })));
  expect(u.delivered).toBe("unchanged");
  expect(u.note).toContain("already off");
  // Ohne Git: Fehler, nichts umgeschaltet
  const n = calls.filter(c => c[0] === "setAutonomous").length;
  expect(text(await call(d, "set_autonomous", { agent: "blog", on: true }))).toContain("not work in a git repository");
  expect(calls.filter(c => c[0] === "setAutonomous").length).toBe(n);
  expect(text(await call(d, "set_autonomous", { agent: "shop" }))).toContain("on must be true or false");
  expect(text(await call(d, "set_autonomous", { agent: "shop", on: "ja" }))).toContain("on must be true or false");
  // list_agents nennt autonome Agents
  (d.agents() as any[])[0].autonomous = true;
  const l = JSON.parse(text(await call(d, "list_agents")));
  expect(l[0].autonomous).toBe(true);
  expect(l[1].autonomous).toBeUndefined();
  // Nur in der Stufe voll
  const r = fakeDeps("read");
  expect(JSON.stringify(await call(r.d, "set_autonomous", { agent: "shop", on: true }))).not.toContain("Sent");
  expect(r.calls.find(c => c[0] === "setAutonomous")).toBeUndefined();
});

test("resolveStart: dieselben Prüfungen wie start_agent, ohne zu starten", () => {
  const { d, calls } = fakeDeps();
  const r = resolveStart(d, { project: "shop", kind: "codex", prompt: "Tests" });
  expect(r.project.name).toBe("shop"); expect(r.kind).toBe("codex"); expect(r.auto).toBe(false);
  expect(() => resolveStart(d, { project: "gibtsnicht" })).toThrow(/Unknown project/);
  expect(() => resolveStart(d, { project: "shop", kind: "foo" })).toThrow(/Unknown kind/);
  expect(() => resolveStart(d, { project: "shop", prompt: "x".repeat(8001) })).toThrow(/too long/);
  expect(resolveStart(d, { project: "shop", prompt: "Feature bauen", autonomous: true }).opts.branch).toMatch(/^auto\//);
  expect(calls).toEqual([]);
});

test("merge_queued_messages: Entwurf ersetzt nichts, apply und cancel nur mit merge_id, list_agents nennt queued", async () => {
  const { d, calls } = fakeDeps();
  const r = JSON.parse(text(await call(d, "merge_queued_messages", { agent: "blog", kind: "antigravity", model: "gemini-4" })));
  expect(r).toMatchObject({ agent: "w1:p2", merge_id: "m1", draft: "Entwurf", missing_refs: ["/a/b.png"], messages: [{ text: "eins" }, { text: "zwei" }] });
  expect(r.note).toContain("Nothing is replaced yet");
  expect(calls).toEqual([["mergeQueue", "w1:p2", { action: "draft", engine: "agy", model: "gemini-4" }]]);
  expect(JSON.parse(text(await call(d, "merge_queued_messages", { agent: "blog", action: "apply", merge_id: "m1", text: " Neu " })))).toMatchObject({ result: "merged", message: "Neu" });
  expect(calls.at(-1)).toEqual(["log", "queuemerge", "w1:p2", "Neu"]);
  expect(JSON.parse(text(await call(d, "merge_queued_messages", { agent: "blog", action: "cancel", merge_id: "m1" }))).result).toBe("cancelled");
  const n = calls.length;
  for (const [args, msg] of [[{ action: "apply" }, "merge_id is missing"], [{ action: "weg" }, "Unknown action"], [{ action: "apply", merge_id: "m1", text: " " }, "text is empty"], [{ text: "x" }, "belong to action apply"], [{ kind: "foo" }, "Unknown kind"]] as const)
    expect(text(await call(d, "merge_queued_messages", { agent: "blog", ...args }))).toContain(msg);
  expect(calls.length).toBe(n);
  const alt = await call(d, "merge_queued_messages", { agent: "blog", action: "apply", merge_id: "alt" });
  expect(alt.result.isError).toBe(true);
  expect(text(alt)).toContain("no longer exists");
  (d.agents() as any[])[1].queued = 2;
  const l = JSON.parse(text(await call(d, "list_agents")));
  expect(l[1].queued).toBe(2);
  expect("queued" in l[0]).toBe(false);
  const ro = fakeDeps("read");
  expect((await call(ro.d, "merge_queued_messages", { agent: "blog" })).result.isError).toBe(true);
  expect(ro.calls).toEqual([]);
});

test("start_agent mit cost_limit_usd: Betrag, 0 = keiner, nur Claude; list_agents zeigt das Limit", async () => {
  const { d, calls } = fakeDeps();
  const start = () => calls.filter(c => c[0] === "start").at(-1)![1];
  await call(d, "start_agent", { project: "shop", kind: "claude", cost_limit_usd: 2.5 });
  expect(start().costLimit).toBe(2.5);
  await call(d, "start_agent", { project: "shop", kind: "claude", cost_limit_usd: 0 });
  expect(start().costLimit).toBe(0);
  await call(d, "start_agent", { project: "shop", kind: "claude" });
  expect(start().costLimit).toBeUndefined();
  const n = calls.length;
  for (const bad of [{ cost_limit_usd: "5" }, { cost_limit_usd: -1 }, { cost_limit_usd: 0.001 }, { kind: "codex", cost_limit_usd: 5 }])
    expect(text(await call(d, "start_agent", { project: "shop", ...bad }))).toContain("cost_limit_usd");
  expect(calls.slice(n).some(c => c[0] === "start")).toBe(false);
  const list = d.agents();
  d.agents = () => list.map((a, i) => i ? a : { ...a, budget: { min: null, usd: 5, usedMin: 3, usedUsd: 5.1, hit: { at: 1, why: "cost", stopped: true }, cap: true } });
  const out = JSON.parse(text(await call(d, "list_agents")));
  expect(out[0].cost_limit).toEqual({ limit_usd: 5, used_usd: 5.1, reached: true });
  expect(out[1].cost_limit).toBeUndefined();
});
