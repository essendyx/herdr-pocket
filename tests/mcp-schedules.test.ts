// Fernsteuerung per MCP: geplante Aufträge der App (server/mcpjobs.ts) mit echtem JobStore, also derselben Prüfung wie in der App
import { test, expect } from "bun:test";
import { handleMcp, toolsFor, toolScope, SCOPE_READ, SCOPE_WRITE, type McpDeps, type McpMode } from "../server/mcp.ts";
import { scheduleBody, localIso, jobErrorText, ScheduleArgError, type McpJobs } from "../server/mcpjobs.ts";
import { JobStore, JobError } from "../server/jobs.ts";
import { mkdtempSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const NAMES = ["list_schedules", "create_schedule", "update_schedule", "pause_schedule", "resume_schedule", "delete_schedule", "run_schedule_now"];

function setup(o: { mode?: McpMode; canRun?: boolean; tg?: { ready: boolean; groups: string[] } } = {}) {
  const base = mkdtempSync(join(tmpdir(), "mcp-jobs-")), root = join(base, "src");
  mkdirSync(join(root, "shop"), { recursive: true }); mkdirSync(join(root, "blog"));
  let release = () => {};
  const spawned: { cmd: string[]; cwd: string }[] = [];
  const store = new JobStore(join(base, "state"), async (cmd, cwd) => {
    spawned.push({ cmd, cwd });
    await new Promise<void>(r => { release = r; });
    return { code: 0, out: JSON.stringify({ result: "Fertig: 3 neue Mails", total_cost_usd: 0.12 }), err: "" };
  }, async () => ["push"]);
  const jobs: McpJobs = {
    list: () => store.view(), runs: id => store.runs(id),
    save: (b, id) => store.upsert(b, id), remove: id => store.remove(id),
    run: id => {
      if (!store.get(id)) throw new JobError(404, "Auftrag nicht gefunden");
      if (store.running.has(id)) throw new JobError(409, "Läuft schon");
      void store.run(id, true);
    },
    canRun: () => o.canRun ?? true, engines: () => ["claude"], root: () => root,
    telegram: () => o.tg ?? { ready: true, groups: ["-100123"] },
  };
  const calls: any[] = [];
  const d = {
    mode: () => o.mode ?? "full", agents: () => [],
    projects: () => [{ name: "shop", path: "~/src/shop", agents: 0 }, { name: "blog", path: "~/src/blog", agents: 0 }],
    log: (what: string, a: any, detail: string) => calls.push([what, a.project, detail]),
    jobs,
  } as unknown as McpDeps;
  return { d, store, root, calls, spawned, release: () => release() };
}
const call = async (d: McpDeps, name: string, args: any = {}) => {
  const r = await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return { err: !!r.result.isError, text: r.result.content[0].text as string, json: () => JSON.parse(r.result.content[0].text) };
};
const NEW = { name: "Mails", project: "shop", prompt: "Prüfe neue Mails", cron: "0 7 * * *" };

test("Werkzeuge: list_schedules liest (alfred:read), die übrigen steuern (alfred:write, nur Stufe voll)", () => {
  const read = toolsFor("read").map(t => t.name), full = toolsFor("full").map(t => t.name);
  expect(read).toContain("list_schedules");
  for (const n of NAMES) expect(full).toContain(n);
  for (const n of NAMES.slice(1)) expect(read).not.toContain(n);
  expect(toolScope("list_schedules")).toBe(SCOPE_READ);
  for (const n of NAMES.slice(1)) expect(toolScope(n)).toBe(SCOPE_WRITE);
  const t = toolsFor("full").find(x => x.name === "create_schedule")!;
  expect((t.inputSchema as any).required).toEqual(["name", "project", "prompt", "cron"]);
  expect(t.description).toContain("wait for a clear yes");
  expect(toolsFor("full").find(x => x.name === "delete_schedule")!.annotations).toEqual({ destructiveHint: true });
});

test("create_schedule: Projektname wird zum Ordner, Ergebnis mit nächstem Lauf, Protokoll in der App", async () => {
  const { d, store, root, calls } = setup();
  const r = await call(d, "create_schedule", { ...NEW, email: "a@b.de, c@d.de", telegram: true });
  expect(r.err).toBe(false);
  const o = r.json();
  expect(store.jobs).toHaveLength(1);
  expect(store.jobs[0]).toMatchObject({ name: "Mails", cwd: join(root, "shop"), cron: "0 7 * * *", engine: "claude", model: "sonnet", effort: "medium", enabled: true, telegram: true, email: "a@b.de, c@d.de" });
  expect(o.created).toBe(store.jobs[0].id);
  expect(o.schedule).toMatchObject({ name: "Mails", project: "shop", status: "active", cron: "0 7 * * *", when: "täglich 07:00", kind: "claude", prompt: "Prüfe neue Mails", last_run: null });
  expect(o.schedule.next_run).toMatch(/T07:00:00[+-]\d\d:\d\d$/);
  expect(o.warnings).toBeUndefined();
  expect(calls).toEqual([["job", "shop", "„Mails“ angelegt (0 7 * * *)"]]);
  // Pausiert anlegen, absoluter Ordner
  const p = (await call(d, "create_schedule", { ...NEW, name: "Blog", project: join(root, "blog"), enabled: false })).json();
  expect(p.schedule).toMatchObject({ status: "paused", next_run: null, project: "blog" });
  expect(p.note).toContain("resume_schedule");
});

test("create_schedule: Prüfung wie in der App, Fehler auf Englisch mit Hinweis", async () => {
  const { d, store, root } = setup({ tg: { ready: false, groups: [] } });
  const e = async (args: any) => { const r = await call(d, "create_schedule", args); expect(r.err).toBe(true); return r.text; };
  expect(await e({ ...NEW, cron: undefined })).toStartWith("cron is missing: five fields");
  expect(await e({ ...NEW, cron: "7 Uhr" })).toStartWith('Invalid cron "7 Uhr"');
  expect(await e({ ...NEW, cron: "0 25 * * *" })).toContain("außerhalb von 0 bis 23");
  expect(await e({ ...NEW, project: "gibtsnicht" })).toBe("Unknown project gibtsnicht. Use a name from list_projects or an absolute folder path.");
  expect(await e({ ...NEW, project: join(root, "fehlt") })).toBe("Not saved: the folder does not exist on the server");
  expect(await e({ ...NEW, project: root + "/../x" })).toContain("without ..");
  expect(await e({ ...NEW, kind: "codex" })).toBe("codex is not set up for schedules on this server. Kinds: claude");
  expect(await e({ ...NEW, kind: "gemini" })).toBe("Unknown kind gemini. Kinds that can run schedules here: claude");
  expect(await e({ ...NEW, model: "gpt-9" })).toContain("Not saved: unknown model");
  expect(await e({ ...NEW, email: "kaputt" })).toBe("Not saved: invalid e-mail address kaputt");
  expect(await e({ ...NEW, telegram: "ja" })).toBe("telegram must be true or false");
  expect(await e({ ...NEW, telegram_group: "x y" })).toContain("telegram_group is invalid");
  expect(await e({ ...NEW, prompt: "x".repeat(20001) })).toContain("prompt is too long");
  expect(store.jobs).toHaveLength(0);
  // Telegram gewünscht, aber nicht eingerichtet: angelegt mit Warnung
  const ok = (await call(d, "create_schedule", { ...NEW, telegram: true })).json();
  expect(ok.warnings[0]).toContain("Telegram is not set up");
});

test("create_schedule und run_schedule_now brauchen einen Agent für Aufträge, lesen geht trotzdem", async () => {
  const { d, store } = setup({ canRun: false });
  expect((await call(d, "create_schedule", NEW)).text).toBe("Schedules need Claude Code, Codex, Antigravity or opencode on the server");
  expect((await call(d, "list_schedules")).text).toBe("No timed schedules yet. Schedules need Claude Code, Codex, Antigravity or opencode on the server.");
  store.upsert({ ...NEW, cwd: store.jobs[0]?.cwd || "/tmp" });
  expect((await call(d, "run_schedule_now", { id: store.jobs[0].id })).text).toBe("Schedules need Claude Code, Codex, Antigravity or opencode on the server");
  expect((await call(d, "list_schedules")).json().note).toContain("they do not run now");
});

test("Stufe lesen: nur list_schedules", async () => {
  const { d } = setup({ mode: "read" });
  expect((await call(d, "list_schedules")).text).toBe("No timed schedules yet. create_schedule makes one.");
  const r = await call(d, "create_schedule", NEW);
  expect(r.err).toBe(true);
  expect(r.text).toBe("Tool create_schedule is not available (app setting: read)");
});

test("update_schedule: nur Übergebenes ändert sich, per id oder eindeutigem Namen", async () => {
  const { d, store, calls } = setup();
  const id = (await call(d, "create_schedule", { ...NEW, model: "opus", effort: "high" })).json().created;
  const u = (await call(d, "update_schedule", { id: "mails", cron: "30 8 * * 1-5", name: "Mails werktags" })).json();
  expect(u).toMatchObject({ updated: id, changed: ["name", "cron"] });
  expect(u.schedule).toMatchObject({ name: "Mails werktags", cron: "30 8 * * 1-5", when: "werktags 08:30", model: "opus", effort: "high", prompt: "Prüfe neue Mails" });
  expect(store.jobs[0]).toMatchObject({ model: "opus", effort: "high", enabled: true });
  expect(calls.at(-1)).toEqual(["job", "shop", "„Mails werktags“ geändert: name, cron"]);
  expect((await call(d, "update_schedule", { id })).text).toStartWith("Nothing to change. Fields: name, project");
  expect((await call(d, "update_schedule", { id, enabled: false })).text).toContain("pause_schedule or resume_schedule");
  expect((await call(d, "update_schedule", { id: "nix", name: "x" })).text).toBe("No schedule nix. Call list_schedules.");
  expect((await call(d, "update_schedule", { id, effort: "turbo" })).text).toContain("Not saved: unknown effort");
  // E-Mail leeren
  await call(d, "update_schedule", { id, email: "a@b.de" });
  await call(d, "update_schedule", { id, email: "" });
  expect(store.jobs[0].email).toBe("");
});

test("pause_schedule und resume_schedule: Zustand, kein nächster Lauf beim Pausieren, doppelt ist harmlos", async () => {
  const { d, store, calls } = setup();
  const id = (await call(d, "create_schedule", NEW)).json().created;
  const p = (await call(d, "pause_schedule", { id })).json();
  expect(p).toMatchObject({ id, status: "paused", next_run: null });
  expect(store.jobs[0].enabled).toBe(false);
  expect((await call(d, "pause_schedule", { id })).json().note).toBe("Already paused.");
  expect((await call(d, "list_schedules")).json().schedules[0]).toMatchObject({ status: "paused", next_run: null });
  const r = (await call(d, "resume_schedule", { id: "Mails" })).json();
  expect(r.status).toBe("active");
  expect(r.next_run).toMatch(/T07:00:00/);
  expect((await call(d, "resume_schedule", { id })).json().note).toBe("Already active.");
  expect(calls.slice(1).map(c => c[2])).toEqual(["„Mails“ pausiert", "„Mails“ fortgesetzt"]);
});

test("run_schedule_now: läuft im Hintergrund, doppelt abgelehnt, danach letzter Lauf in list_schedules", async () => {
  const s = setup();
  const { d, store, root } = s;
  const id = (await call(d, "create_schedule", { ...NEW, cron: "0 3 1 1 *" })).json().created;
  await call(d, "pause_schedule", { id });
  const r = (await call(d, "run_schedule_now", { id })).json();
  expect(r).toMatchObject({ started: id, name: "Mails", paused: true });
  expect(r.note).toContain("list_schedules with id " + id);
  await Bun.sleep(5);
  expect(s.spawned[0].cwd).toBe(join(root, "shop"));
  expect(s.spawned[0].cmd.at(-1)).toStartWith("Prüfe neue Mails");
  expect((await call(d, "list_schedules")).json().schedules[0].status).toBe("running");
  const again = await call(d, "run_schedule_now", { id });
  expect(again.err).toBe(true);
  expect(again.text).toContain("Mails is already running since");
  s.release();
  for (let i = 0; i < 50 && store.running.has(id); i++) await Bun.sleep(10);
  const l = (await call(d, "list_schedules")).json().schedules[0];
  expect(l.status).toBe("paused");
  expect(l.last_run).toMatchObject({ result: "ok", cost_usd: 0.12, summary: "Fertig: 3 neue Mails" });
  const one = (await call(d, "list_schedules", { id, runs: 3 })).json();
  expect(one.schedule.prompt).toBe("Prüfe neue Mails");
  expect(one.runs).toHaveLength(1);
  expect(one.runs[0]).toMatchObject({ started: "manually", result: "ok", delivered_via: ["push"], text: "Fertig: 3 neue Mails" });
  expect(one.time_zone).toBeTruthy();
  expect((await call(d, "list_schedules", { id, runs: 0 })).json().runs).toBeUndefined();
});

test("delete_schedule: weg, danach unbekannt", async () => {
  const { d, store, calls } = setup();
  const id = (await call(d, "create_schedule", NEW)).json().created;
  const r = (await call(d, "delete_schedule", { id })).json();
  expect(r).toMatchObject({ deleted: id, name: "Mails" });
  expect(r.was.prompt).toBe("Prüfe neue Mails");
  expect(store.jobs).toHaveLength(0);
  expect(calls.at(-1)).toEqual(["job", "shop", "„Mails“ gelöscht"]);
  expect((await call(d, "delete_schedule", { id })).text).toBe(`No schedule ${id}. Call list_schedules.`);
});

test("Mehrdeutiger Name braucht die id", async () => {
  const { d } = setup();
  await call(d, "create_schedule", NEW);
  await call(d, "create_schedule", { ...NEW, project: "blog" });
  expect((await call(d, "pause_schedule", { id: "Mails" })).text).toStartWith("Several schedules are named Mails:");
});

test("scheduleBody, localIso, jobErrorText", () => {
  const o = { partial: true, projects: [{ name: "Shop" }], root: "/r/", engines: ["claude", "agy"], telegram: { ready: true, groups: ["-1"] } };
  expect(scheduleBody({ project: "shop", kind: "Antigravity", email: ["a@b.de", " c@d.de "], cron: " 0   7 * * * " }, o).body).toEqual({ cwd: "/r/Shop", engine: "agy", email: "a@b.de, c@d.de", cron: "0 7 * * *" });
  expect(scheduleBody({ telegram_group: "-2" }, o).warnings[0]).toContain("not among the groups");
  // Telegram in den Funktionen ausgeschaltet: der Auftrag wird angelegt, aber es geht nichts raus
  expect(scheduleBody({ telegram: true }, o).warnings).toEqual([]);
  expect(scheduleBody({ telegram: true }, { ...o, telegram: { on: false, ready: true, groups: ["-1"] } }).warnings).toEqual(["Telegram is switched off in the app (Settings, Features): results are not sent by Telegram until it is switched on."]);
  expect(() => scheduleBody({ name: "" }, o)).toThrow(ScheduleArgError);
  expect(localIso(new Date(2026, 11, 15, 7, 0, 0).getTime())).toMatch(/^2026-12-15T07:00:00[+-]\d\d:\d\d$/);
  expect(jobErrorText("Läuft schon")).toBe("it is already running");
  expect(jobErrorText("Telegram ist in den Funktionen ausgeschaltet, erst dort einschalten")).toBe("Telegram is switched off in the app (Settings, Features); the user has to switch it on there before a schedule can use it");
  expect(jobErrorText("Etwas anderes")).toBe("Etwas anderes");
});

test("main.ts: Aufträge über denselben JobStore wie die App, Schreiben mit Grenze, Anlegen nur mit Agent für Aufträge", async () => {
  const src = await Bun.file(new URL("../server/main.ts", import.meta.url)).text();
  const deps = src.slice(src.indexOf("const mcpDeps: McpDeps"), src.indexOf("// Aufgaben-Backlog"));
  expect(deps).toContain("save(b, id) { mcpWrite(); return jobs.upsert(b, id); }");
  expect(deps).toContain("jobs.run(id, true)");
  expect(deps).toContain("canRun: () => canRunJobs(FEATURES.kinds || [])");
  expect(deps).toContain("root: () => PROJECTS_ROOT");
});
