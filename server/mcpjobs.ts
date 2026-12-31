// Geplante Aufträge der App (server/jobs.ts, in der App unter Aufträge) für die Fernsteuerung: list_schedules, create_schedule,
// update_schedule, pause_schedule, resume_schedule, delete_schedule und run_schedule_now. Nicht die Vormerkungen bis zum Merge
// eines PRs (mcpafter.ts, list_scheduled). Geprüft wird wie in der App (JobStore.upsert mit validateJob und dem Modellkatalog,
// siehe jobs.check in main.ts); hier nur Übersetzung der Argumente, Vorprüfungen mit englischen Fehlern und die Ausgabe.
import { parseCron, JobError, type Job, type Run } from "./jobs.ts";

// Ansicht wie GET /api/jobs (JobStore.view)
export type McpJobLast = { at: number; ok: boolean; ms: number; cost: number; text: string; silent: boolean };
export type McpJobView = Job & { when: string; next: number | null; running: number | null; last: McpJobLast | null };
export type McpJobs = {
  list(): McpJobView[];
  runs(id: string): Run[];
  // Neu ohne id, sonst Änderung (nur die übergebenen Felder); wirft JobError wie die App
  save(b: Record<string, unknown>, id?: string): Job;
  remove(id: string): void;
  // Wie "Jetzt ausführen" in der App: startet im Hintergrund, wirft bei unbekanntem oder schon laufendem Auftrag
  run(id: string): void;
  // Aufträge brauchen Claude Code, Codex, Antigravity oder opencode (wie POST /api/jobs)
  canRun(): boolean;
  // Agents, die Aufträge ausführen können (eingerichtet)
  engines(): string[];
  // Echter Projektordner: Projektnamen werden zu Pfaden darin
  root(): string;
  // on: Funktionsschalter Telegram der App (fehlt = an)
  telegram(): { on?: boolean; ready: boolean; groups: string[] };
  // Freigeschaltete WhatsApp-Ziele der App (fehlt = kein WhatsApp)
  whatsapp?(): WaState;
};

export type WaState = { on: boolean; ready: boolean; groups: { id: string; title: string }[] };
export class ScheduleArgError extends Error {}

const ENGINE_IN: Record<string, string> = { claude: "claude", codex: "codex", antigravity: "agy", agy: "agy", opencode: "opencode" };
const ENGINE_OUT: Record<string, string> = { agy: "antigravity" };
export const pubEngine = (e: string) => ENGINE_OUT[e] || e;
export const CRON_HELP = "five fields: minute hour day-of-month month weekday, in the server's local time; e.g. 0 7 * * * (daily 07:00), 30 8 * * 1-5 (weekdays 08:30), 0 18 * * 0 (Sundays 18:00), 15 * * * * (hourly at :15), 0 9 1 * * (monthly on the 1st at 09:00)";
export const MUTABLE = ["name", "project", "prompt", "cron", "kind", "model", "effort", "telegram", "telegram_group", "whatsapp", "whatsapp_group", "email"];

// Ortszeit mit Abstand zu UTC, z. B. 2026-12-15T07:00:00+01:00: der Zeitplan gilt in Ortszeit des Servers
export function localIso(t: number): string {
  const d = new Date(t), off = -d.getTimezoneOffset(), p = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds()) + (off < 0 ? "-" : "+") + p(off / 60) + ":" + p(off % 60);
}
export const timeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } };

const str = (v: unknown) => String(v ?? "").trim();
const has = (args: any, k: string) => args[k] !== undefined && args[k] !== null;
function bool(args: any, k: string): boolean | undefined {
  if (!has(args, k)) return undefined;
  if (typeof args[k] !== "boolean") throw new ScheduleArgError(k + " must be true or false");
  return args[k];
}

// Argumente von create_schedule und update_schedule in den Körper von POST/PUT /api/jobs; partial: nur Übergebenes
export function scheduleBody(args: any, o: { partial: boolean; projects: { name: string }[]; root: string; engines: string[]; telegram: { on?: boolean; ready: boolean; groups: string[] }; whatsapp?: WaState }): { body: Record<string, unknown>; warnings: string[] } {
  const b: Record<string, unknown> = {}, warnings: string[] = [];
  const need = (k: string, what: string) => { if (!o.partial && !str(args[k])) throw new ScheduleArgError(k + " is missing: " + what); };
  need("name", "a short name for the schedule");
  need("project", "a project name from list_projects or an absolute folder path");
  need("prompt", "the task the agent carries out at each run");
  need("cron", CRON_HELP);
  if (has(args, "name")) { const n = str(args.name); if (!n) throw new ScheduleArgError("name must not be empty"); if (n.length > 80) throw new ScheduleArgError("name is too long (max 80 characters)"); b.name = n; }
  if (has(args, "project")) {
    const k = str(args.project);
    if (!k) throw new ScheduleArgError("project must not be empty");
    if (k.startsWith("/")) {
      if (k.split("/").includes("..")) throw new ScheduleArgError("project: use a plain absolute path without ..");
      b.cwd = k.length > 1 ? k.replace(/\/+$/, "") : k;
    } else {
      const p = o.projects.find(x => x.name === k) || (() => { const h = o.projects.filter(x => x.name.toLowerCase() === k.toLowerCase()); return h.length === 1 ? h[0] : undefined; })();
      if (!p) throw new ScheduleArgError(`Unknown project ${k}. Use a name from list_projects or an absolute folder path.`);
      b.cwd = o.root.replace(/\/+$/, "") + "/" + p.name;
    }
  }
  if (has(args, "prompt")) {
    const t = str(args.prompt);
    if (!t) throw new ScheduleArgError("prompt must not be empty");
    if (t.length > 20000) throw new ScheduleArgError("prompt is too long (max 20000 characters)");
    b.prompt = t;
  }
  if (has(args, "cron")) {
    const c = str(args.cron).split(/\s+/).join(" ");
    try { parseCron(c); } catch (e) { throw new ScheduleArgError(`Invalid cron "${c}" (${e instanceof JobError ? e.message : "not understood"}). Cron has ${CRON_HELP}`); }
    b.cron = c;
  }
  if (has(args, "kind")) {
    const want = str(args.kind).toLowerCase(), e = ENGINE_IN[want];
    const valid = o.engines.map(pubEngine).join(", ") || "none";
    if (!e) throw new ScheduleArgError(`Unknown kind ${want}. Kinds that can run schedules here: ${valid}`);
    if (!o.engines.includes(e)) throw new ScheduleArgError(`${pubEngine(e)} is not set up for schedules on this server. Kinds: ${valid}`);
    b.engine = e;
  }
  for (const k of ["model", "effort"]) if (has(args, k)) {
    const v = str(args[k]);
    if (v.length > 100) throw new ScheduleArgError(k + " is too long");
    b[k] = v;
  }
  const tg = bool(args, "telegram");
  if (tg !== undefined) b.telegram = tg;
  if (has(args, "telegram_group")) b.tgChat = str(args.telegram_group);
  const wa = bool(args, "whatsapp"), waState = o.whatsapp || { on: false, ready: false, groups: [] };
  if (wa !== undefined) b.whatsapp = wa;
  if (has(args, "whatsapp_group")) {
    // Kennung oder eindeutiger Name eines freigeschalteten Ziels
    const k = str(args.whatsapp_group), hit = waState.groups.filter(g => g.id === k || g.title.toLowerCase() === k.toLowerCase());
    if (k && hit.length !== 1) throw new ScheduleArgError(`whatsapp_group ${k} is not one of the WhatsApp targets unlocked in the app (${waState.groups.map(g => g.title + " = " + g.id).join(", ") || "none"}). Only the user can unlock one there, with a passkey.`);
    b.waChat = k ? hit[0].id : "";
  }
  if (has(args, "email")) b.email = Array.isArray(args.email) ? args.email.map(str).filter(Boolean).join(", ") : str(args.email);
  if (!o.partial) { const en = bool(args, "enabled"); if (en !== undefined) b.enabled = en; }
  if (tg && o.telegram.on === false) warnings.push("Telegram is switched off in the app (Settings, Features): results are not sent by Telegram until it is switched on.");
  else if (tg && !o.telegram.ready) warnings.push("Telegram is not set up in the app (Settings, Telegram): runs will report a delivery error until it is.");
  if (wa && waState.on && !waState.ready) warnings.push("No WhatsApp group or chat is unlocked for app messages yet (Settings, Connections, WhatsApp): runs will report a delivery error until the user unlocks one.");
  if (b.tgChat && o.telegram.ready && !o.telegram.groups.includes(String(b.tgChat))) warnings.push(`Telegram group ${b.tgChat} is not among the groups set up in the app (${o.telegram.groups.join(", ") || "none"}); add it there or messages may not arrive.`);
  return { body: b, warnings };
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + " …" : s);
const result = (ok: boolean, silent?: boolean) => silent ? "nothing_to_report" : ok ? "ok" : "failed";
// Projektname, wenn der Ordner im Projektordner liegt
export function where(cwd: string, root: string): { project?: string; folder: string } {
  const r = root.replace(/\/+$/, "") + "/";
  return cwd.startsWith(r) && cwd.length > r.length ? { project: cwd.slice(r.length), folder: cwd } : { folder: cwd };
}

export function scheduleOut(v: McpJobView, o: { root: string; now: number; full?: boolean }) {
  return {
    id: v.id, name: v.name, ...where(v.cwd, o.root),
    status: v.running ? "running" : v.enabled ? "active" : "paused",
    cron: v.cron, when: v.when !== v.cron ? v.when : undefined,
    next_run: v.next ? localIso(v.next) : null, next_run_in_minutes: v.next ? Math.max(0, Math.round((v.next - o.now) / 60_000)) : undefined,
    running_since: v.running ? localIso(v.running) : undefined,
    kind: pubEngine(v.engine || "claude"), model: v.model || "default", effort: v.effort || "default",
    telegram: v.telegram, telegram_group: v.telegram && v.tgChat ? v.tgChat : undefined, whatsapp: !!v.whatsapp, whatsapp_group: v.whatsapp && v.waChat ? v.waChat : undefined, email: v.email || undefined,
    prompt: o.full ? v.prompt : clip(v.prompt, 300),
    last_run: v.last ? { at: localIso(v.last.at), result: result(v.last.ok, v.last.silent), duration_seconds: Math.round(v.last.ms / 1000), cost_usd: v.last.cost ? Math.round(v.last.cost * 100) / 100 : undefined, summary: v.last.text || undefined } : null,
  };
}

export function runOut(r: Run) {
  return {
    at: localIso(r.at), started: r.manual ? "manually" : "by schedule", result: result(r.ok, r.silent), duration_seconds: Math.round(r.ms / 1000),
    cost_usd: r.cost ? Math.round(r.cost * 100) / 100 : undefined, delivered_via: r.delivered?.length ? r.delivered : undefined,
    text: r.text ? clip(r.text, 1500) : undefined, error: r.error ? clip(r.error, 500) : undefined,
  };
}

// Fehlertexte der App (JobError, deutsch) für das aufrufende Modell; Unbekanntes bleibt, wie es ist
const JOB_ERR: Record<string, string> = {
  "Name fehlt": "name is missing", "Aufgabe fehlt": "prompt is missing", "Aufgabe ist zu lang": "prompt is too long",
  "Ordner gibt es nicht": "the folder does not exist on the server", "Ordner gibt es nicht mehr": "the folder no longer exists on the server",
  "Auftrag nicht gefunden": "schedule not found", "Läuft schon": "it is already running", "Unbekannter Agent": "unknown kind of agent",
  "Unbekanntes Modell": "unknown model (agent_options lists the models)", "Unbekannter Effort": "unknown effort (agent_options lists them per model)",
  "Dieser Agent ist hier nicht eingerichtet": "this kind of agent is not set up on the server", "Telegram-Gruppe ist ungültig": "telegram_group is invalid: a chat id like -5119708328 or @channelname",
  "WhatsApp-Gruppe ist ungültig": "whatsapp_group is invalid",
  "WhatsApp ist in den Einstellungen ausgeschaltet": "WhatsApp is switched off in the app (Settings, Connections); the user has to switch it on there before a schedule can use it",
  "Telegram ist in den Funktionen ausgeschaltet, erst dort einschalten": "Telegram is switched off in the app (Settings, Features); the user has to switch it on there before a schedule can use it",
};
export const jobErrorText = (m: string) => JOB_ERR[m] || (/^E-Mail-Adresse „(.*)“ ist ungültig$/.exec(m) ? "invalid e-mail address " + /„(.*)“/.exec(m)![1] : m);

// Auftrag per id oder eindeutigem Namen (bei Sprache wird eher der Name genannt)
export function findSchedule(list: McpJobView[], key: unknown): McpJobView {
  const k = str(key);
  if (!k) throw new ScheduleArgError("id is missing");
  const byId = list.find(j => j.id === k);
  if (byId) return byId;
  const hits = list.filter(j => j.name.toLowerCase() === k.toLowerCase());
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw new ScheduleArgError(`Several schedules are named ${k}: ${hits.map(j => j.id).join(", ")}. Use the id.`);
  throw new ScheduleArgError(`No schedule ${k}. Call list_schedules.`);
}
