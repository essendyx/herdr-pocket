// Einstellungen der App über die Fernsteuerung (server/mcp.ts: list_settings, get_setting, set_settings).
// Ein Verzeichnis aller Einstellungen mit Bereich, Typ, erlaubten Werten, Vorgabe und Beschreibung. Gelesen und geschrieben
// wird über dieselben Wege wie in den Einstellungen der App (GET/PUT /api/settings…, siehe main.ts), damit Prüfung und
// Nebenwirkungen genau gleich sind. Hier wird vorab nur Form und Wertebereich geprüft, für verständliche Fehlermeldungen.
// Geheimnisse (Schlüssel, Passwörter, Tokens) sind nie lesbar und nie setzbar, nur "gesetzt" oder "nicht gesetzt".
// Stufe, Adresse und Anmeldung der Fernsteuerung bleiben nur lesbar: sonst könnte sich ein Client aussperren oder umleiten.
// Ändert ein Client eine Adresse, an die ein gespeicherter Schlüssel geht (KI, Mailserver, Sprache), verfällt der Schlüssel
// (wie in der App, beim Mailserver hier zusätzlich); kommt er aus der Umgebung des Servers, wird die Änderung abgelehnt.
import { SLEEP_HOURS, DEFAULT_SLEEP_HOURS } from "./sleep.ts";
import { HANG_MINUTES, DEFAULT_HANG_MIN, MAX_USD, costCapOf } from "./waechter.ts";
import { WEEK_WARN_OPTS, DEFAULT_WEEK_WARN } from "./weekshare.ts";
import { AUTO_CLOSE_HOURS } from "./mcpcleanup.ts";
import { SEARCH_FILE_MB, SEARCH_FILE_MB_DEFAULT } from "./mcpsearch.ts";
import { KINDS } from "./features.ts";
import { PROVIDERS } from "./ai.ts";
import { VOICE_DEFAULT } from "./voice.ts";
import { TTS_DEFAULT } from "./integ.ts";
import { DEFAULT_TABS, MIN_MINUTES, MAX_MINUTES, MAX_KEEP } from "./browsertabs.ts";
import { MAX_OPT_PROMPT } from "./optprompts.ts";
import { CHANNELS, DEFAULT_DAY_REPORT } from "./dayreport.ts";
import { PCT_DEFAULT, PCT_MAX, PCT_MIN } from "./diskalert.ts";
import { MAX_SKIP } from "./prwatch.ts";
import { CLEAN_DEFAULT, MAX_DAYS } from "./nightclean.ts";
import { ROW_PARTS, ROWS_DEFAULT, rowsOf } from "./agentrows.ts";

// Fristen für alte Anhänge (Tage, 0 = nie löschen), auch von main.ts geprüft
export const STORAGE_DAYS = [0, 7, 14, 30, 90];
export const STORAGE_DAYS_DEFAULT = 30;
// Obergrenzen laufender Agents für Starts per MCP; dieselben Werte wie MCP_MAX_AGENTS in mcp.ts (main.ts prüft dagegen)
export const MCP_MAX_AGENTS = [10, 20, 30];
export const MCP_MAX_DEFAULT = 20;
const MAX_CHANGES = 40, LIST_TEXT = 160, BUILT_IN = "(built in)";

export class SettingsArgError extends Error {}

// Was der Server über sich sagt (nur lesbar, aus der Umgebung)
export type ServerInfo = {
  origin: string; auth: string; listen: string; projects: string; state: string; previewOrigin: string; browserUi: boolean;
  docker: boolean; commit: string; remoteAuth: string; aiKeyFromEnv: boolean; smtpPassFromEnv: boolean;
};
// Zugang zur App: GET und PUT der Einstellungswege (main.ts ruft dafür die eigene API auf), wirft bei Fehlern { status, message }
export type McpSettingsApi = {
  read(path: string): Promise<any>;
  write(path: string, body: unknown): Promise<any>;
  server(): ServerInfo;
};

type Src = "app" | "whatsapp" | "features" | "ai" | "mail" | "voice" | "tts" | "telegram" | "remote" | "storage" | "nightclean" | "browser" | "status" | "opt" | "models" | "dayreport" | "diskalert" | "prwatch" | "server";
// Wege je Quelle; base: was PUT braucht, aus dem aktuellen Stand (manche Wege wollen alle Felder, sonst fiele etwas zurück)
export const SOURCES: Partial<Record<Src, { get: string; put?: string; base?: (v: any) => any }>> = {
  app: { get: "/api/settings", put: "/api/settings", base: v => { const b = JSON.parse(JSON.stringify(v || {})); delete b.modelDefaults; delete b.effortDefaults; delete b.optFavs; return b; } },
  features: { get: "/api/settings/features", put: "/api/settings/features", base: () => ({}) },
  ai: { get: "/api/settings/ai", put: "/api/settings/ai", base: v => ({ provider: v.provider, baseUrl: v.baseUrl, model: v.model }) },
  mail: { get: "/api/settings/mail", put: "/api/settings/mail", base: v => v.smtp ? { ...v.smtp } : { host: "", port: 465, user: "", from: "" } },
  voice: { get: "/api/settings/voice", put: "/api/settings/voice", base: v => ({ baseUrl: v.baseUrl, model: v.model, language: v.language }) },
  tts: { get: "/api/settings/tts", put: "/api/settings/tts", base: v => ({ baseUrl: v.baseUrl, model: v.model, voice: v.voice, instructions: v.instructions }) },
  telegram: { get: "/api/settings/telegram", put: "/api/settings/telegram", base: () => ({}) },
  whatsapp: { get: "/api/settings/whatsapp", put: "/api/settings/whatsapp", base: () => ({}) },
  remote: { get: "/api/settings/mcp", put: "/api/settings/mcp", base: () => ({}) },
  storage: { get: "/api/settings/storage", put: "/api/settings/storage", base: v => ({ days: v.days }) },
  nightclean: { get: "/api/settings/worktree-cleanup", put: "/api/settings/worktree-cleanup", base: () => ({}) },
  browser: { get: "/api/settings/browser/tabs", put: "/api/settings/browser/tabs", base: v => ({ ...v.tabs }) },
  status: { get: "/api/settings/status-prompt", put: "/api/settings/status-prompt", base: () => ({}) },
  opt: { get: "/api/settings/optimize-prompts", put: "/api/settings/optimize-prompts", base: () => ({}) },
  dayreport: { get: "/api/settings/day-report", put: "/api/settings/day-report", base: () => ({}) },
  diskalert: { get: "/api/settings/disk-alert", put: "/api/settings/disk-alert", base: () => ({}) },
  prwatch: { get: "/api/settings/pr-watch", put: "/api/settings/pr-watch", base: () => ({}) },
  models: { get: "/api/models" },
};

export type SettingType = "boolean" | "integer" | "number" | "enum" | "string" | "text" | "list" | "model" | "map" | "secret" | "info";
type Views = Partial<Record<Src, any>> & { server?: ServerInfo };
type Def = {
  key: string; type: SettingType; description: string;
  src: Src;
  default?: unknown;
  values?: readonly (string | number)[] | ((v: Views) => (string | number)[]);
  min?: number; max?: number; maxLength?: number; maxItems?: number;
  readOnly?: string;
  note?: (view: any, all: Views) => string | undefined;
  get(view: any, all: Views): unknown;
  put?(body: any, value: any, view: any): void;
  // weitere Quellen, die für erlaubte Werte gebraucht werden
  needs?: Src[];
};

export const SECTIONS: { id: string; title: string; description: string }[] = [
  { id: "notifications", title: "Notifications", description: "Push notifications to the user's devices, quiet hours and the daily review" },
  { id: "general", title: "General", description: "Name and language of the app, summary above the list" },
  { id: "display", title: "Display", description: "Clock, date format, theme and the lines per agent in the list, the same on all devices" },
  { id: "agents", title: "Agents", description: "Putting idle agents to sleep, hang and budget warnings, cost limit, folder trust" },
  { id: "models", title: "Model defaults", description: "Default AI and model per area of the app, default effort per model" },
  { id: "features", title: "Features", description: "Which parts of the app are on, and settings the app keeps in the agents' own configuration" },
  { id: "ai", title: "Background AI", description: "AI for summaries, status checks, names and improving texts" },
  { id: "mail", title: "E-mail", description: "SMTP server for sending results of schedules" },
  { id: "voice_input", title: "Voice input", description: "Speech to text for voice messages (OpenAI compatible transcription API)" },
  { id: "voice_output", title: "Voice output", description: "Text to speech and the AI for spoken conversations" },
  { id: "telegram", title: "Telegram", description: "Telegram bot for results of schedules" },
  { id: "whatsapp", title: "WhatsApp", description: "WhatsApp groups and chats for messages of the app" },
  { id: "remote_control", title: "Remote control", description: "This MCP access" },
  { id: "storage", title: "Storage", description: "Cleaning up old attachments, and old git worktrees and branches of ended agents" },
  { id: "browser", title: "Agent browser", description: "Closing unused tabs of the agents' browser" },
  { id: "prompts", title: "Prompts", description: "System prompts of the status check and of improving texts" },
  { id: "server", title: "Server", description: "Set in the server environment or by the installer; read only" },
];

// Agent-Arten und KIs nach außen: Antigravity heißt intern agy
const pubK = (k: string) => (k === "agy" ? "antigravity" : k);
const inK = (k: string) => (k === "antigravity" ? "agy" : k);
const yes = (b: unknown, dflt: boolean) => (typeof b === "boolean" ? b : dflt);
const SECRET_RO = "Secret: enter or change it in the app's settings";
const known = (list: readonly number[], x: unknown, dflt: number) => (x != null && list.includes(Number(x)) ? Number(x) : dflt);


function defs(): Def[] {
  const app = (key: string, def: Omit<Def, "key" | "src">): Def => ({ key, src: "app", ...def });
  const notify = (k: string, field: string, dflt: boolean, description: string): Def => app(k, {
    type: "boolean", default: dflt, description,
    get: v => yes(v.notify?.[field], dflt),
    put: (b, x) => { b.notify = { ...(b.notify || {}), [field]: x }; },
  });
  const model = (area: string, description: string): Def => ({
    key: "models." + area, src: "app", type: "model", default: null, needs: ["models"],
    description: description + '. Value: {"engine": "claude", "model": "opus"} with an engine and a model id from allowed, or null for the built-in default',
    get: v => { const m = v.modelDefaults?.[area]; return m ? { engine: pubK(m.engine), model: m.model } : null; },
    put: (b, x, v) => { b.modelDefaults = { ...(v.modelDefaults || {}), ...(b.modelDefaults || {}), [area]: x ? { engine: inK(x.engine), model: x.model } : null }; },
  });
  const feat = (key: string, field: string, description: string): Def => ({
    key, src: "features", type: "boolean", description,
    get: v => !!v.features?.[field],
    put: (b, x) => { b[field] = x; },
  });
  const secret = (key: string, src: Src, description: string, isSet: (v: any, all: Views) => boolean | string): Def => ({
    key, src, type: "secret", description, readOnly: SECRET_RO,
    get: (v, all) => { const s = isSet(v, all); return s === true ? "set" : s ? "set (" + s + ")" : "not set"; },
  });
  const info = (key: string, description: string, get: (s: ServerInfo) => unknown): Def => ({
    key, src: "server", type: "info", description, readOnly: "Set in the server environment or by the installer", get: (_v, all) => (all.server ? get(all.server) : null),
  });
  return [
    // ---------- Benachrichtigungen ----------
    notify("notifications.waiting", "blocked", true, "Push when an agent waits for the user (question or approval)"),
    notify("notifications.waiting_details", "ask", true, 'Approvals show who asks and what; off: only "approval needed"'),
    notify("notifications.answer_buttons", "buttons", true, "Answer buttons in approval notifications (only when command and question fit; never on iPhone)"),
    notify("notifications.done", "done", true, "Push when an agent has finished"),
    notify("notifications.done_summary", "detail", false, 'One line AI summary in the "finished" push: what was done or which question is open'),
    notify("notifications.working", "working", false, "Push when an agent starts working (usually too much)"),
    app("notifications.quiet_hours", { type: "boolean", default: true, description: "Quiet hours: no status pushes between quiet_from and quiet_to", get: v => !!v.quiet, put: (b, x) => { b.quiet = x; } }),
    app("notifications.quiet_from", { type: "integer", min: 0, max: 23, default: 22, description: "Start of the quiet hours, full hour 0 to 23", get: v => v.quietFrom ?? 22, put: (b, x) => { b.quietFrom = x; } }),
    app("notifications.quiet_to", { type: "integer", min: 0, max: 23, default: 7, description: "End of the quiet hours, full hour 0 to 23", get: v => v.quietTo ?? 7, put: (b, x) => { b.quietTo = x; } }),
    app("notifications.quiet_all", { type: "boolean", default: false, description: "During quiet hours also no approval pushes. The daily review, schedule results, app warnings and messages an agent sends itself still arrive", get: v => v.quietAll === true, put: (b, x) => { b.quietAll = x; } }),
    { key: "notifications.day_report", src: "dayreport", type: "boolean", default: false, description: "Daily review: at day_report_time a summary of what every agent did that day (project, task, result, open points, cost)",
      get: v => v.on === true, put: (b, x) => { b.on = x; } },
    { key: "notifications.day_report_time", src: "dayreport", type: "string", maxLength: 5, default: DEFAULT_DAY_REPORT.time, description: "Time of the daily review as HH:MM (server time); 00:00 to 04:59 covers the whole previous day",
      get: v => v.time || DEFAULT_DAY_REPORT.time, put: (b, x) => { b.time = x; } },
    { key: "notifications.day_report_channels", src: "dayreport", type: "list", maxItems: CHANNELS.length, default: DEFAULT_DAY_REPORT.channels, values: CHANNELS, description: "Where the daily review goes, one or more; telegram, whatsapp and email must be set up in the app",
      get: v => v.channels || DEFAULT_DAY_REPORT.channels, put: (b, x) => { b.channels = x; } },
    { key: "notifications.day_report_email", src: "dayreport", type: "string", maxLength: 600, default: "", description: "E-mail recipients of the daily review, separated by commas; empty sends it to the sender address of the mail server",
      get: v => v.email || "", put: (b, x) => { b.email = x; } },
    { key: "notifications.day_report_telegram_group", src: "dayreport", type: "string", maxLength: 41, default: "", description: "Telegram chat id of the group the daily review goes to, one of the groups set up in the app; empty means the default group",
      get: v => v.tgChat || "", put: (b, x) => { b.tgChat = x; } },
    { key: "notifications.day_report_whatsapp_group", src: "dayreport", type: "string", maxLength: 42, default: "", description: "Id of the WhatsApp group or chat the daily review goes to, one of whatsapp.groups; empty means the default target",
      get: v => v.waChat || "", put: (b, x) => { b.waChat = x; } },
    { key: "notifications.disk_alert", src: "diskalert", type: "boolean", default: true, description: "Disk space warning: one message when the server's root partition gets fuller than disk_alert_percent, also during quiet hours",
      get: v => v.on !== false, put: (b, x) => { b.on = x; } },
    { key: "notifications.disk_alert_percent", src: "diskalert", type: "integer", min: PCT_MIN, max: PCT_MAX, default: PCT_DEFAULT, description: "Used disk space in percent above which the disk space warning is sent",
      get: v => v.pct ?? PCT_DEFAULT, put: (b, x) => { b.pct = x; } },
    { key: "notifications.disk_alert_channels", src: "diskalert", type: "list", maxItems: CHANNELS.length, default: DEFAULT_DAY_REPORT.channels, values: CHANNELS, description: "Where the disk space warning goes, one or more; telegram, whatsapp and email must be set up in the app",
      get: v => v.channels || DEFAULT_DAY_REPORT.channels, put: (b, x) => { b.channels = x; } },
    { key: "notifications.disk_alert_email", src: "diskalert", type: "string", maxLength: 600, default: "", description: "E-mail recipients of the disk space warning, separated by commas; empty sends it to the sender address of the mail server",
      get: v => v.email || "", put: (b, x) => { b.email = x; } },
    { key: "notifications.disk_alert_telegram_group", src: "diskalert", type: "string", maxLength: 41, default: "", description: "Telegram chat id of the group the disk space warning goes to, one of the groups set up in the app; empty means the default group",
      get: v => v.tgChat || "", put: (b, x) => { b.tgChat = x; } },
    { key: "notifications.disk_alert_whatsapp_group", src: "diskalert", type: "string", maxLength: 42, default: "", description: "Id of the WhatsApp group or chat the disk space warning goes to, one of whatsapp.groups; empty means the default target",
      get: v => v.waChat || "", put: (b, x) => { b.waChat = x; } },
    // ---------- Allgemein und Anzeige ----------
    app("general.name", { type: "string", maxLength: 30, default: "herdr", description: "Name of the app (top left, tab title, push), the same on all devices; empty means herdr", get: v => v.name || "herdr", put: (b, x) => { b.name = x; } }),
    app("general.language", { type: "enum", values: ["de", "en"], default: "en", description: "Language of the app on all devices, of push notifications, mails and texts the app sends to agents", get: v => v.lang || "en", put: (b, x) => { b.lang = x; } }),
    app("general.projects_mount", { type: "string", maxLength: 200, default: "", description: "Where the projects folder is mounted on the user's computer, e.g. H: or /Volumes/src; file paths below it become clickable in the chat. Empty means not mounted", get: v => v.mount || "", put: (b, x) => { b.mount = x; } }),
    app("general.summary_above_list", { type: "boolean", default: false, description: 'Show what happened since the last "read" above the agent list, on all devices', get: v => v.brief === true, put: (b, x) => { b.brief = x; } }),
    app("display.clock", { type: "enum", values: ["", "12", "24"], default: "", description: "Clock: 12 or 24 hours, empty follows the language", get: v => v.clock ?? "", put: (b, x) => { b.clock = x; } }),
    app("display.date_format", { type: "enum", values: ["", "dmy.", "dmy/", "mdy/", "ymd-"], default: "", description: "Date format: dmy. 31.12.2026, dmy/ 31/12/2026, mdy/ 12/31/2026, ymd- 2026-12-31, empty follows the language", get: v => v.datefmt ?? "", put: (b, x) => { b.datefmt = x; } }),
    app("display.theme", { type: "enum", values: ["auto", "light", "dark"], default: "auto", description: "Light or dark theme, auto follows the device", get: v => v.theme || "auto", put: (b, x) => { b.theme = x; } }),
    app("display.agent_three_lines_2", { type: "list", values: ROW_PARTS, maxItems: ROW_PARTS.length, default: ROWS_DEFAULT.three[0], description: "What line 2 of an agent in the agent list shows; an item moves here from line 3. What an agent does not have is left out, cost only exists for Claude",
      get: v => rowsOf(v.agentRows).three[0], put: (b, x) => { const r = rowsOf(b.agentRows); b.agentRows = { ...r, three: [x, r.three[1].filter((p: string) => !x.includes(p))] }; } }),
    app("display.agent_three_lines_3", { type: "list", values: ROW_PARTS, maxItems: ROW_PARTS.length, default: ROWS_DEFAULT.three[1], description: "What line 3 of an agent in the agent list shows; an item moves here from line 2",
      get: v => rowsOf(v.agentRows).three[1], put: (b, x) => { const r = rowsOf(b.agentRows); b.agentRows = { ...r, three: [r.three[0].filter((p: string) => !x.includes(p)), x] }; } }),
    // ---------- Agents ----------
    app("agents.sleep_hours", { type: "integer", values: SLEEP_HOURS, default: DEFAULT_SLEEP_HOURS, description: "Put idle agents to sleep after this many hours (ends the process, the app can wake it again); 0 = never", get: v => known(SLEEP_HOURS, v.sleepHours, DEFAULT_SLEEP_HOURS), put: (b, x) => { b.sleepHours = x; } }),
    app("agents.hang_minutes", { type: "integer", values: HANG_MINUTES, default: DEFAULT_HANG_MIN, description: "Warn when a working agent shows no progress for this many minutes; 0 = off", get: v => known(HANG_MINUTES, v.hangMin, DEFAULT_HANG_MIN), put: (b, x) => { b.hangMin = x; } }),
    app("agents.week_warn_percent", { type: "integer", values: WEEK_WARN_OPTS, default: DEFAULT_WEEK_WARN, description: "Push when a single running session has used this share (percent) of the weekly subscription limit; 0 = off", get: v => known(WEEK_WARN_OPTS, v.weekWarn, DEFAULT_WEEK_WARN), put: (b, x) => { b.weekWarn = x; } }),
    app("agents.cost_limit_usd", { type: "number", min: 0, max: MAX_USD, default: 0, description: "Default cost limit of newly started Claude agents in US dollars at API list prices; when reached, the app stops the agent and asks the user by push whether to continue. 0 = no limit. start_agent can override it per agent (cost_limit_usd)", get: v => costCapOf(v), put: (b, x) => { b.costCap = x; } }),
    app("agents.auto_trust", { type: "boolean", default: false, description: 'Answer Claude Code\'s "Trust this folder?" automatically. Security relevant: off is safer, the question protects against hooks and MCP servers from foreign repositories', get: v => !!v.autoTrust, put: (b, x) => { b.autoTrust = x; } }),
    app("agents.handover", { type: "boolean", default: true, description: "Handover between agents: store the open points of finished agents in Recollect and give them to the next agent in the same project. Needs the MCP server recollect", get: v => v.handover !== false, put: (b, x) => { b.handover = x; } }),
    // ---------- Modellvorgaben ----------
    model("global", "Default AI and model for everything without an own default"),
    model("agent", "Default for new agents (only the agent kinds set up)"),
    model("job", "Default for schedules (only engines that can run schedules)"),
    model("optimize", "Default for improving texts"),
    model("talk", "Default for spoken conversations"),
    model("summary", "Default for short summaries (list, done notifications, agent_summary, daily review, handover); null uses the smallest usual model of the background AI, with Claude Haiku. models.global does not apply here"),
    { key: "models.effort", src: "app", type: "map", default: {}, needs: ["models"],
      description: 'Default effort per model for new agents and schedules when none is given, keys engine|model, e.g. {"claude|opus": "medium"}; agent_options lists the effort levels per model. Only the models given are changed, an empty string resets one to the built-in default',
      values: v => [...new Set([...engines(v).flatMap(c => (c.models || []).filter(m => m.efforts?.length).map(m => pubK(c.engine) + "|" + m.id)), ...Object.keys(effortMap(v.app))])],
      get: v => effortMap(v),
      put: (b, x, v) => {
        const all: Record<string, Record<string, string>> = JSON.parse(JSON.stringify(v.effortDefaults || {}));
        for (const [k, e] of Object.entries<string>(x)) { const i = k.indexOf("|"); (all[inK(k.slice(0, i))] ||= {})[k.slice(i + 1)] = e; }
        b.effortDefaults = all;
      } },
    app("models.optimize_favorites", { type: "list", maxItems: 40, maxLength: 200, default: [], description: "Favourite models in the menu for improving texts, each as engine|model, e.g. claude|sonnet",
      get: v => (v.optFavs || []).map((s: string) => { const i = s.indexOf("|"); return i > 0 ? pubK(s.slice(0, i)) + s.slice(i) : s; }),
      put: (b, x) => { b.optFavs = x.map((s: string) => { const i = s.indexOf("|"); return i > 0 ? inK(s.slice(0, i)) + s.slice(i) : s; }); } }),
    // ---------- Funktionen ----------
    { key: "features.agent_kinds", src: "features", type: "list", description: "Agent kinds that can be started; at least one. Only kinds installed on the server",
      values: v => KINDS.filter(k => v.features?.avail?.[k] || v.features?.features?.kinds?.includes(k)).map(pubK),
      get: v => (v.features?.kinds || []).map(pubK), put: (b, x) => { b.kinds = x.map(inK); } },
    feat("features.telegram", "telegram", "Telegram for schedules (settings and schedule form)"),
    feat("features.mail", "mail", "Sending results of schedules by e-mail"),
    feat("features.search", "search", "Search across all chats (needs ripgrep)"),
    feat("features.github", "gh", "Pull requests and CI in the changes tab (needs the GitHub CLI)"),
    feat("features.browser", "browser", "Browser tab (only when the agent browser is set up)"),
    feat("features.agent_tips", "agentTips", "Own tips for Codex, Antigravity and opencode"),
    feat("features.codex_full_access", "codexFullAccess", "Start Codex with --sandbox danger-full-access. Security relevant: Codex may then change anything on the server"),
    { key: "features.answer_buttons", src: "features", type: "boolean", description: "Rule in the agents' global instructions to end answers with answer buttons the app shows",
      get: v => v.answers?.state === "an", note: v => (v.answers?.state === "teil" ? "Only on for some agent kinds" : undefined), put: (b, x) => { b.answers = x; } },
    { key: "features.usage_statusline", src: "features", type: "boolean", description: "Claude Code status line that reports the subscription usage to the app",
      get: v => v.usage === "an", note: v => (v.usage === "fremd" ? "Claude Code has another status line; switching on replaces it" : undefined), put: (b, x) => { b.usage = x; } },
    { key: "features.claude_tips_plugin", src: "features", type: "boolean", description: "Claude Code plugin with tips while working",
      get: v => !!v.tips, put: (b, x) => { b.tips = x; } },
    { key: "features.pr_watch", src: "prwatch", type: "boolean", default: false, description: "Pull request watcher: checks the user's open pull requests in their own GitHub repositories every 10 minutes and reports each one that is stuck once (conflict, CI failed or never started, auto-merge off). Needs the GitHub connection",
      get: v => v.on === true, put: (b, x) => { b.on = x; } },
    { key: "features.pr_watch_main", src: "prwatch", type: "boolean", default: true, description: "The pull request watcher also checks the CI on the default branch of the user's repositories (runs of the last 7 days, without deleted or disabled workflows)",
      get: v => v.main !== false, put: (b, x) => { b.main = x; } },
    { key: "features.pr_watch_repair", src: "prwatch", type: "boolean", default: true, description: "The pull request watcher repairs what needs no code change before it reports: restart failed CI jobs, update a branch that is behind, set stuck auto-merge again. Once per commit and reason",
      get: v => v.repair !== false, put: (b, x) => { b.repair = x; } },
    { key: "features.pr_watch_agent", src: "prwatch", type: "boolean", default: false, description: "The pull request watcher starts an agent for merge conflicts and for CI that is still red after the restart: one per commit, at most 3 per pull request or default branch workflow; for a default branch it opens its own pull request. Uses the quota of the subscription",
      get: v => v.agent === true, put: (b, x) => { b.agent = x; } },
    { key: "features.pr_watch_channels", src: "prwatch", type: "list", maxItems: CHANNELS.length, default: DEFAULT_DAY_REPORT.channels, values: CHANNELS, description: "Where the pull request watcher reports, one or more; telegram, whatsapp and email must be set up in the app",
      get: v => v.channels || DEFAULT_DAY_REPORT.channels, put: (b, x) => { b.channels = x; } },
    { key: "features.pr_watch_email", src: "prwatch", type: "string", maxLength: 600, default: "", description: "E-mail recipients of the pull request watcher, separated by commas; empty sends it to the sender address of the mail server",
      get: v => v.email || "", put: (b, x) => { b.email = x; } },
    { key: "features.pr_watch_telegram_group", src: "prwatch", type: "string", maxLength: 41, default: "", description: "Telegram chat id of the group the report of the pull request watcher goes to, one of the groups set up in the app; empty means the default group",
      get: v => v.tgChat || "", put: (b, x) => { b.tgChat = x; } },
    { key: "features.pr_watch_whatsapp_group", src: "prwatch", type: "string", maxLength: 42, default: "", description: "Id of the WhatsApp group or chat the report of the pull request watcher goes to, one of whatsapp.groups; empty means the default target",
      get: v => v.waChat || "", put: (b, x) => { b.waChat = x; } },
    { key: "features.pr_watch_skip", src: "prwatch", type: "list", maxItems: MAX_SKIP, maxLength: 201, description: "Repositories the pull request watcher leaves out, each as owner/name",
      get: v => v.skip || [], put: (b, x) => { b.skip = x; } },
    // ---------- Hintergrund-KI ----------
    { key: "ai.provider", src: "ai", type: "enum", values: ["auto", ...PROVIDERS.map(pubK)], default: "auto", description: "AI for background tasks: auto picks Claude, Codex, Antigravity, own API, opencode in that order; openai = own OpenAI compatible API (needs base_url and model)",
      get: v => pubK(v.provider || "auto"), put: (b, x) => { b.provider = inK(x); } },
    { key: "ai.base_url", src: "ai", type: "string", maxLength: 500, default: "", description: "Address of the own OpenAI compatible API, e.g. https://api.openai.com/v1. Changing it removes the stored API key",
      get: v => v.baseUrl || "", put: (b, x) => { b.baseUrl = x; } },
    { key: "ai.model", src: "ai", type: "string", maxLength: 200, default: "", description: "Model of the own API",
      get: v => v.model || "", put: (b, x) => { b.model = x; } },
    secret("ai.api_key", "ai", "API key of the own API", (v, all) => (all.server?.aiKeyFromEnv ? "from the server environment" : !!v.hasKey)),
    // ---------- Mail ----------
    { key: "mail.host", src: "mail", type: "string", maxLength: 253, default: "", description: "SMTP server; empty switches sending mail off and deletes the stored password. Changing it removes the stored password",
      get: v => v.smtp?.host || "", put: (b, x) => { b.host = x; } },
    { key: "mail.port", src: "mail", type: "integer", min: 1, max: 65535, default: 465, description: "SMTP port, usually 465 (TLS) or 587 (STARTTLS)",
      get: v => v.smtp?.port ?? 465, put: (b, x) => { b.port = x; } },
    { key: "mail.security", src: "mail", type: "enum", values: ["tls", "starttls", "none"], default: "tls", description: "Encryption of the SMTP connection",
      get: v => v.smtp?.security || "tls", put: (b, x) => { b.security = x; } },
    { key: "mail.user", src: "mail", type: "string", maxLength: 320, default: "", description: "SMTP user name",
      get: v => v.smtp?.user || "", put: (b, x) => { b.user = x; } },
    { key: "mail.from", src: "mail", type: "string", maxLength: 320, default: "", description: "Sender address",
      get: v => v.smtp?.from || "", put: (b, x) => { b.from = x; } },
    secret("mail.password", "mail", "SMTP password", (v, all) => (all.server?.smtpPassFromEnv ? "from the server environment" : !!v.hasPass)),
    // ---------- Spracheingabe ----------
    { key: "voice_input.base_url", src: "voice", type: "string", maxLength: 500, default: VOICE_DEFAULT.baseUrl, description: "Address of the transcription API. Changing it removes the stored key",
      get: v => v.baseUrl, put: (b, x) => { b.baseUrl = x; } },
    { key: "voice_input.model", src: "voice", type: "string", maxLength: 100, default: VOICE_DEFAULT.model, description: "Transcription model",
      get: v => v.model, put: (b, x) => { b.model = x; } },
    { key: "voice_input.language", src: "voice", type: "string", maxLength: 3, default: VOICE_DEFAULT.language, description: "Language code such as de or en; empty detects it",
      get: v => v.language ?? "", put: (b, x) => { b.language = x; } },
    secret("voice_input.api_key", "voice", "Key of the transcription API", v => (v.keySource === "dienst" ? "from the server environment" : !!v.keyHint)),
    // ---------- Sprachausgabe ----------
    { key: "voice_output.base_url", src: "tts", type: "string", maxLength: 500, default: TTS_DEFAULT.baseUrl, description: "Address of the speech API (OpenAI compatible /audio/speech). Changing it removes the stored key",
      get: v => v.baseUrl, put: (b, x) => { b.baseUrl = x; } },
    { key: "voice_output.model", src: "tts", type: "string", maxLength: 100, default: TTS_DEFAULT.model, description: "Speech model",
      get: v => v.model, put: (b, x) => { b.model = x; } },
    { key: "voice_output.voice", src: "tts", type: "string", maxLength: 60, default: TTS_DEFAULT.voice, description: "Voice name of the speech API",
      get: v => v.voice, put: (b, x) => { b.voice = x; } },
    { key: "voice_output.instructions", src: "tts", type: "text", maxLength: 1000, default: TTS_DEFAULT.instructions, description: "How the voice speaks",
      get: v => v.instructions, put: (b, x) => { b.instructions = x; } },
    secret("voice_output.api_key", "tts", "Key of the speech API", v => !!v.keyHint),
    // ---------- Telegram ----------
    { key: "telegram.default_group", src: "telegram", type: "enum", default: "", description: "Default chat for Telegram messages, one of the groups set up in the app (telegram.groups); new groups are added in the app",
      values: v => (v.telegram?.groups || []).map((g: any) => g.id), get: v => v.chat || "", put: (b, x) => { b.chat = x; } },
    { key: "telegram.groups", src: "telegram", type: "info", readOnly: "Groups are added and removed in the app (the bot checks them)", description: "Telegram groups set up in the app",
      get: v => (v.groups || []).map((g: any) => ({ id: g.id, title: g.title || undefined })) },
    secret("telegram.bot_token", "telegram", "Token of the Telegram bot", v => !!v.keyHint),
    // ---------- WhatsApp ----------
    { key: "whatsapp.default_group", src: "whatsapp", type: "enum", default: "", description: "Default group or chat for WhatsApp messages of the app, one of whatsapp.groups",
      values: v => (v.whatsapp?.groups || []).map((g: any) => g.id), get: v => v.chat || "", put: (b, x) => { b.chat = x; } },
    { key: "whatsapp.groups", src: "whatsapp", type: "info", readOnly: "Groups and chats are unlocked in the app with a passkey", description: "WhatsApp groups and chats unlocked for messages of the app",
      get: v => (v.groups || []).map((g: any) => ({ id: g.id, title: g.title || undefined })) },
    { key: "whatsapp.system_messages", src: "whatsapp", type: "boolean", default: false, description: "Send general messages of the app (Codex self-test, unknown Codex screens, fallback to production) to the default target too",
      get: v => v.sys === true, put: (b, x) => { b.sys = x; } },
    // ---------- Fernsteuerung ----------
    { key: "remote_control.mode", src: "remote", type: "enum", values: ["off", "read", "full"], readOnly: "Changed only in the app, so a client cannot lock itself out or raise its own access", description: "Access level of this MCP access: off, read (reading tools) or full (also controlling)",
      get: v => v.mode },
    { key: "remote_control.url", src: "remote", type: "info", readOnly: "Changed only in the app or the server environment", description: "Public address of this MCP endpoint", get: v => v.url || "" },
    { key: "remote_control.sign_in", src: "remote", type: "info", readOnly: "Changed only in the app or the server environment", description: "How MCP clients sign in: cloudflare (Access app with managed OAuth) or oidc (own sign-in server)",
      get: v => (v.auth === "oidc" ? "oidc" : v.configured ? "cloudflare" : "not configured") },
    { key: "remote_control.max_agents", src: "remote", type: "integer", values: MCP_MAX_AGENTS, default: MCP_MAX_DEFAULT, description: "start_agent refuses to start when this many agents are running",
      get: v => v.maxAgents, put: (b, x) => { b.maxAgents = x; } },
    { key: "remote_control.auto_close_hours", src: "remote", type: "integer", values: AUTO_CLOSE_HOURS, default: 0, description: "End finished agents automatically after this many hours without activity (archived, can be resumed); 0 = never",
      get: v => v.autoClose?.hours ?? 0, put: (b, x, v) => { b.autoClose = { scope: "mcp", ...(v.autoClose || {}), ...(b.autoClose || {}), hours: x }; } },
    { key: "remote_control.auto_close_scope", src: "remote", type: "enum", values: ["mcp", "all"], default: "mcp", description: "Which finished agents auto_close_hours ends: mcp (only those started over MCP) or all",
      get: v => v.autoClose?.scope || "mcp", put: (b, x, v) => { b.autoClose = { hours: 0, ...(v.autoClose || {}), ...(b.autoClose || {}), scope: x }; } },
    { key: "remote_control.search_max_file_mb", src: "remote", type: "integer", values: SEARCH_FILE_MB, default: SEARCH_FILE_MB_DEFAULT, description: "Largest file in MB whose content the search tool looks through; larger files are skipped. Higher values find more but searches take longer",
      get: v => v.searchMaxFileMb ?? SEARCH_FILE_MB_DEFAULT, put: (b, x) => { b.searchMaxFileMb = x; } },
    // ---------- Speicher und Browser ----------
    { key: "storage.cleanup_days", src: "storage", type: "integer", values: STORAGE_DAYS, default: STORAGE_DAYS_DEFAULT, description: "Delete attachments (images, files sent to agents) after this many days; 0 = keep",
      get: v => v.days, put: (b, x) => { b.days = x; } },
    { key: "storage.worktree_cleanup", src: "nightclean", type: "boolean", default: CLEAN_DEFAULT.on, description: "Once a night clean up git worktrees and local branches of ended agents whose pull request is merged or closed; never anything unsaved or unpushed, never the default branch",
      get: v => v.on, put: (b, x) => { b.on = x; } },
    { key: "storage.worktree_cleanup_time", src: "nightclean", type: "string", maxLength: 5, default: CLEAN_DEFAULT.time, description: "Time of the nightly cleanup, HH:MM in the server's local time",
      get: v => v.time, put: (b, x) => { b.time = x; } },
    { key: "storage.worktree_cleanup_min_days", src: "nightclean", type: "integer", min: 1, max: MAX_DAYS, default: CLEAN_DEFAULT.minDays, description: "Clean up only what has seen no activity (commit, pull request closed, agent) for this many days",
      get: v => v.minDays, put: (b, x) => { b.minDays = x; } },
    { key: "storage.worktree_cleanup_dry_run", src: "nightclean", type: "boolean", default: CLEAN_DEFAULT.dry, description: "Dry run: the nightly cleanup only reports what it would delete. Off: it really deletes",
      get: v => v.dry, put: (b, x) => { b.dry = x; } },
    { key: "browser.close_idle_tabs", src: "browser", type: "boolean", default: DEFAULT_TABS.on, description: "Close tabs of the agents' browser that were not used for idle_tab_minutes",
      get: v => !!v.tabs?.on, put: (b, x) => { b.on = x; } },
    { key: "browser.idle_tab_minutes", src: "browser", type: "integer", min: MIN_MINUTES, max: MAX_MINUTES, default: DEFAULT_TABS.minutes, description: "Minutes after which an unused tab is closed",
      get: v => v.tabs?.minutes, put: (b, x) => { b.minutes = x; } },
    { key: "browser.keep_tabs", src: "browser", type: "list", maxItems: MAX_KEEP, maxLength: 300, default: [], description: "Addresses whose tabs are never closed, e.g. mail.google.com",
      get: v => v.tabs?.keep || [], put: (b, x) => { b.keep = x; } },
    // ---------- Prompts ----------
    { key: "prompts.status_check", src: "status", type: "text", maxLength: 8000, default: BUILT_IN, description: "System prompt of the status check of an agent; null restores the built-in prompt",
      get: v => v.prompt, note: v => (v.isDefault ? "Built-in prompt" : undefined), put: (b, x) => { b.prompt = x; } },
    { key: "prompts.optimize_message", src: "opt", type: "text", maxLength: MAX_OPT_PROMPT, default: BUILT_IN, description: "System prompt for improving a message to an agent; null restores the built-in prompt",
      get: v => v.prompts?.agent, note: v => (v.isDefault?.agent ? "Built-in prompt" : undefined), put: (b, x) => { b.agent = x; } },
    { key: "prompts.optimize_schedule", src: "opt", type: "text", maxLength: MAX_OPT_PROMPT, default: BUILT_IN, description: "System prompt for improving the task of a schedule; null restores the built-in prompt",
      get: v => v.prompts?.job, note: v => (v.isDefault?.job ? "Built-in prompt" : undefined), put: (b, x) => { b.job = x; } },
    // ---------- Server ----------
    info("server.origin", "Public address of the app (HERDR_APP_ORIGIN)", s => s.origin),
    info("server.sign_in", "Sign-in of the app: cloudflare (Access), local (own password) or none", s => s.auth),
    info("server.listen", "Address and port the app listens on (HOST, PORT)", s => s.listen),
    info("server.projects_folder", "Folder with the projects (HERDR_APP_PROJECTS)", s => s.projects),
    info("server.state_folder", "Folder with the app's state (HERDR_APP_STATE)", s => s.state),
    info("server.preview_origin", "Own address for the dev server preview (HERDR_APP_PREVIEW_ORIGIN), empty if none", s => s.previewOrigin),
    info("server.browser_ui", "Whether the agent browser's web UI is set up (HERDR_APP_BROWSER_UPSTREAM)", s => s.browserUi),
    info("server.docker", "Whether the app runs in Docker", s => s.docker),
    info("server.commit", "Git commit of the running version", s => s.commit),
    info("server.remote_sign_in", "Sign-in of this MCP access: cloudflare or oidc", s => s.remoteAuth),
  ];
}

const sectionOf = (key: string) => key.split(".")[0];
let cache: Def[] | null = null;
const all = () => (cache ??= defs());
export const settingKeys = () => all().map(d => d.key);
export const writableKeys = () => all().filter(d => d.put && !d.readOnly).map(d => d.key);

// Ähnliche Schlüssel für Fehlermeldungen
function suggest(key: string): string {
  const k = key.toLowerCase(), last = k.split(".").pop() || k;
  const hits = all().filter(d => sectionOf(d.key) === sectionOf(k) || d.key.split(".").pop()!.includes(last) || last.includes(d.key.split(".").pop()!)).slice(0, 8).map(d => d.key);
  return hits.length ? " Did you mean: " + hits.join(", ") + "?" : " Call list_settings for all keys.";
}
function findDef(key: unknown): Def {
  const k = String(key ?? "").trim();
  if (!k) throw new SettingsArgError("key is missing");
  const d = all().find(x => x.key === k) || all().find(x => x.key.toLowerCase() === k.toLowerCase());
  if (!d) throw new SettingsArgError("Unknown setting " + k + "." + suggest(k));
  return d;
}

async function loadViews(api: McpSettingsApi, srcs: Set<Src>): Promise<Views> {
  const need = new Set(srcs);
  for (const d of all()) if (need.has(d.src)) for (const n of d.needs || []) need.add(n);
  const v: Views = { server: api.server() };
  await Promise.all([...need].map(async s => {
    const src = SOURCES[s]; if (!src) return;
    try { v[s] = await api.read(src.get); } catch { v[s] = null; }
  }));
  return v;
}

const allowedOf = (d: Def, v: Views) => (typeof d.values === "function" ? d.values(v) : d.values);
const viewOf = (d: Def, v: Views) => (d.src === "server" ? {} : v[d.src]);
const engines = (v: Views) => (v.models?.engines || []) as { engine: string; models?: { id: string; efforts?: string[] }[] }[];
// Standard-Effort je Modell als flache Liste "ki|modell": Stufe
const effortMap = (app: any): Record<string, string> => Object.fromEntries(Object.entries<Record<string, string>>(app?.effortDefaults || {}).flatMap(([e, ms]) => Object.entries(ms).map(([m, x]) => [pubK(e) + "|" + m, x])));

function describe(d: Def, v: Views, full: boolean) {
  const view = viewOf(d, v);
  const out: Record<string, unknown> = { key: d.key, type: d.type, description: d.description };
  if (view === null || view === undefined) { out.value = null; out.unavailable = "Could not be read on this server"; }
  else {
    let value = d.get(view, v);
    if (!full && d.type === "text" && typeof value === "string" && value.length > LIST_TEXT) { value = value.slice(0, LIST_TEXT) + " …"; out.value_shortened = true; }
    out.value = value;
  }
  const allowed = allowedOf(d, v);
  if (d.type === "model") out.allowed = engines(v).filter(c => (d.key !== "models.agent" && d.key !== "models.job") || KINDS.includes(c.engine as any)).map(c => ({ engine: pubK(c.engine), models: (c.models || []).slice(0, 40).map(m => m.id) }));
  else if (allowed) out.allowed = allowed;
  if (d.min !== undefined) out.min = d.min;
  if (d.max !== undefined) out.max = d.max;
  if (d.maxLength !== undefined) out.max_length = d.maxLength;
  if (d.maxItems !== undefined) out.max_items = d.maxItems;
  if (d.default !== undefined) out.default = d.default;
  if (d.readOnly || !d.put) { out.writable = false; out.read_only = d.readOnly || "Read only"; }
  const note = view ? d.note?.(view, v) : undefined;
  if (note) out.note = note;
  return out;
}

// list_settings und get_setting
export async function listSettings(api: McpSettingsApi, section?: unknown): Promise<string> {
  const sec = String(section ?? "").trim().toLowerCase();
  if (sec && !SECTIONS.some(s => s.id === sec)) throw new SettingsArgError("Unknown section " + sec + ". Sections: " + SECTIONS.map(s => s.id).join(", "));
  const ds = all().filter(d => !sec || sectionOf(d.key) === sec);
  const v = await loadViews(api, new Set(ds.map(d => d.src)));
  const sections = SECTIONS.filter(s => !sec || s.id === sec).map(s => ({ ...s, settings: ds.filter(d => sectionOf(d.key) === s.id).map(d => describe(d, v, false)) }));
  return JSON.stringify({
    sections,
    notes: ["Change settings with set_settings (key: value). Secrets are never shown and can only be entered in the app. Long texts are shortened here; get_setting shows them in full."],
  });
}
export async function getSetting(api: McpSettingsApi, key: unknown): Promise<string> {
  const k = String(key ?? "").trim();
  const sec = SECTIONS.find(s => s.id === k.toLowerCase());
  if (sec) {
    const ds = all().filter(d => sectionOf(d.key) === sec.id);
    const v = await loadViews(api, new Set(ds.map(d => d.src)));
    return JSON.stringify({ ...sec, settings: ds.map(d => describe(d, v, true)) });
  }
  const d = findDef(k);
  return JSON.stringify(describe(d, await loadViews(api, new Set([d.src])), true));
}

// Wert prüfen und in die Form bringen, die PUT erwartet; null = Vorgabe
function coerce(d: Def, raw: unknown, v: Views): unknown {
  const bad = (msg: string): never => { throw new SettingsArgError(d.key + ": " + msg); };
  if (raw === null) {
    if (d.type === "model") return null;
    if (d.default === BUILT_IN) return "";
    if (d.default === undefined) bad("has no default, give a value");
    return d.default;
  }
  const allowed = allowedOf(d, v)?.map(String);
  switch (d.type) {
    case "boolean":
      if (typeof raw !== "boolean") bad("must be true or false");
      return raw;
    case "integer": {
      const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof n !== "number" || !Number.isInteger(n)) bad("must be a whole number");
      const i = n as number;
      if (allowed && !allowed.includes(String(i))) bad("allowed values: " + allowed.join(", "));
      if (d.min !== undefined && i < d.min) bad("at least " + d.min);
      if (d.max !== undefined && i > d.max) bad("at most " + d.max);
      return i;
    }
    case "number": {
      const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof n !== "number" || !Number.isFinite(n)) bad("must be a number");
      const x = Math.round((n as number) * 100) / 100;
      if ((d.min !== undefined && x < d.min) || (n as number) < 0) bad("at least " + (d.min ?? 0));
      if (x === 0 && n !== 0) bad("0 or at least 0.01");
      if (d.max !== undefined && x > d.max) bad("at most " + d.max);
      return x;
    }
    case "enum": {
      const s = typeof raw === "number" ? String(raw) : raw;
      if (typeof s !== "string") bad("must be a string");
      const t = (s as string).trim();
      const hit = allowed?.find(a => a === t) ?? allowed?.find(a => a.toLowerCase() === t.toLowerCase());
      if (hit === undefined) bad(allowed?.length ? "allowed values: " + allowed.map(a => (a === "" ? '"" (empty)' : a)).join(", ") : "nothing can be chosen yet");
      return hit;
    }
    case "string":
    case "text": {
      if (typeof raw !== "string") bad("must be a string");
      const s = d.type === "string" ? (raw as string).trim() : (raw as string);
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s) || (d.type === "string" && /[\r\n]/.test(s))) bad("contains control characters or line breaks");
      if (d.maxLength !== undefined && s.length > d.maxLength) bad("at most " + d.maxLength + " characters");
      return s;
    }
    case "list": {
      if (!Array.isArray(raw) || raw.some(x => typeof x !== "string")) bad("must be a list of strings");
      const l = [...new Set((raw as string[]).map(x => x.trim()).filter(Boolean))];
      if (d.maxItems !== undefined && l.length > d.maxItems) bad("at most " + d.maxItems + " entries");
      if (d.maxLength !== undefined && l.some(x => x.length > d.maxLength!)) bad("entries have at most " + d.maxLength + " characters");
      if (allowed) { const no = l.filter(x => !allowed.includes(x)); if (no.length) bad("unknown " + no.join(", ") + "; allowed: " + allowed.join(", ")); }
      return l;
    }
    case "model": {
      const o = raw as any;
      if (!o || typeof o !== "object" || Array.isArray(o) || typeof o.engine !== "string" || typeof o.model !== "string") bad('must be {"engine": …, "model": …} or null');
      const engine = o.engine.trim().toLowerCase(), model = o.model.trim();
      const cat = engines(v).find(c => pubK(c.engine) === engine);
      if (!cat) return bad("unknown engine " + engine + "; set up here: " + engines(v).map(c => pubK(c.engine)).join(", "));
      if (!(cat.models || []).some(m => m.id === model)) bad("unknown model " + model + " for " + engine + "; get_setting lists the models");
      return { engine, model };
    }
    case "map": {
      const o = raw as any;
      if (!o || typeof o !== "object" || Array.isArray(o)) bad("must be an object such as " + (d.key === "models.effort" ? '{"claude|opus": "medium"}' : '{"claude": "sonnet"}'));
      const out: Record<string, string> = {};
      for (const [e, m] of Object.entries(o)) {
        if (!allowed?.includes(e)) bad("unknown " + (d.key === "models.effort" ? "model " : "AI ") + e + "; allowed: " + (allowed || []).join(", "));
        if (m !== null && typeof m !== "string") bad("values must be strings");
        out[e] = String(m ?? "").trim();
      }
      return out;
    }
  }
  return bad("cannot be changed");
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const shown = (x: unknown) => (typeof x === "string" && x.length > 120 ? x.slice(0, 120) + " …" : x);
const noSlash = (u: unknown) => String(u || "").trim().replace(/\/+$/, "");

// Schutz der gespeicherten Schlüssel: eine neue Adresse bekäme sonst den alten Schlüssel
function guard(src: Src, body: any, view: any, changed: Def[], v: Views, notes: string[]) {
  const has = (k: string) => changed.some(d => d.key === k);
  const srv = v.server!;
  if (src === "ai" && has("ai.base_url") && noSlash(body.baseUrl) !== noSlash(view.baseUrl)) {
    if (srv.aiKeyFromEnv) throw new SettingsArgError("ai.base_url: the API key comes from the server environment (HERDR_APP_AI_KEY) and would go to the new address. Change the address in the app, or remove the key from the environment first.");
    if (view.hasKey) notes.push("ai.base_url changes: the stored API key is removed, enter the key for the new address in the app.");
  }
  if (src === "mail") {
    const cur = view.smtp?.host || "";
    if (has("mail.host") && body.host !== cur) {
      if (!body.host) { if (cur) notes.push("mail.host empty: sending mail is switched off and the stored password is deleted."); }
      else if (cur) {
        if (srv.smtpPassFromEnv) throw new SettingsArgError("mail.host: the SMTP password comes from the server environment (HERDR_APP_SMTP_PASS) and would go to the new server. Change the server in the app instead.");
        if (view.hasPass) { body.pass = ""; notes.push("mail.host changes: the stored password is removed, enter the password for the new server in the app."); }
      }
    }
    if (!body.host && changed.some(d => d.key !== "mail.host")) throw new SettingsArgError("Mail is not set up: give mail.host and mail.from in the same call.");
  }
  if (src === "voice" && has("voice_input.base_url") && noSlash(body.baseUrl) !== noSlash(view.baseUrl) && view.keyHint)
    notes.push(view.keySource === "dienst" ? "voice_input.base_url changes: the key from the server environment only works with Groq, enter a key for the new address in the app." : "voice_input.base_url changes: the stored key is removed, enter the key for the new address in the app.");
  if (src === "tts" && has("voice_output.base_url") && noSlash(body.baseUrl) !== noSlash(view.baseUrl) && view.keyHint)
    notes.push("voice_output.base_url changes: the stored key is removed, enter the key for the new address in the app.");
}

export type SettingChange = { key: string; from: unknown; to: unknown };
export type SetResult = { applied: SettingChange[]; unchanged: string[]; failed: { keys: string[]; error: string }[]; notes: string[]; dryRun: boolean };

// Gesprächsmodelle und Standard-Effort (map): nur die genannten Schlüssel vergleichen und zeigen
const partOf = (d: Def, value: unknown, keys: unknown) => (d.type === "map" ? Object.fromEntries(Object.keys(keys as object).map(e => [e, (value as any)?.[e] ?? ""])) : value);

// set_settings: alles prüfen, dann je Quelle ein PUT (wie Speichern in der App)
export async function setSettings(api: McpSettingsApi, changes: unknown, dryRun: boolean, log?: (detail: string) => void): Promise<SetResult> {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw new SettingsArgError('settings must be an object of key: value, e.g. {"notifications.done": false}');
  const entries = Object.entries(changes as Record<string, unknown>);
  if (!entries.length) throw new SettingsArgError("settings is empty");
  if (entries.length > MAX_CHANGES) throw new SettingsArgError("At most " + MAX_CHANGES + " settings per call");
  const items = entries.map(([k, raw]) => ({ d: findDef(k), raw }));
  for (const { d } of items) if (d.readOnly || !d.put) throw new SettingsArgError(d.key + " cannot be changed here: " + (d.readOnly || "read only"));
  const v = await loadViews(api, new Set(items.map(x => x.d.src)));
  const res: SetResult = { applied: [], unchanged: [], failed: [], notes: [], dryRun };
  const plans: { src: Src; body: any; changed: { d: Def; from: unknown; to: unknown }[] }[] = [];
  for (const src of [...new Set(items.map(x => x.d.src))]) {
    const view = v[src];
    if (!view) throw new SettingsArgError("Settings of section " + sectionOf(items.find(x => x.d.src === src)!.d.key) + " cannot be read on this server");
    const body = SOURCES[src]!.base!(view);
    const changed: { d: Def; from: unknown; to: unknown }[] = [];
    for (const { d, raw } of items.filter(x => x.d.src === src)) {
      const to = coerce(d, raw, v), from = partOf(d, d.get(view, v), to);
      const builtInAgain = d.default === BUILT_IN && to === "" && !!d.note?.(view, v);
      if (same(from, to) || builtInAgain) { res.unchanged.push(d.key); continue; }
      d.put!(body, to, view);
      changed.push({ d, from, to });
    }
    if (!changed.length) continue;
    guard(src, body, view, changed.map(c => c.d), v, res.notes);
    plans.push({ src, body, changed });
  }
  if (dryRun) {
    for (const p of plans) for (const c of p.changed) res.applied.push({ key: c.d.key, from: shown(c.from), to: shown(c.to === "" && c.d.default === BUILT_IN ? BUILT_IN : c.to) });
    return res;
  }
  for (const p of plans) {
    try {
      await api.write(SOURCES[p.src]!.put!, p.body);
    } catch (e: any) {
      res.failed.push({ keys: p.changed.map(c => c.d.key), error: String(e?.message || e || "failed").slice(0, 300) });
      continue;
    }
    // Neu lesen: was die App tatsächlich gespeichert hat (sie kann Werte bereinigen, etwa den Namen)
    let after: any = null;
    try { after = await api.read(SOURCES[p.src]!.get); } catch {}
    const list = p.changed.map(c => ({ key: c.d.key, from: shown(c.from), to: shown(after ? partOf(c.d, c.d.get(after, { ...v, [p.src]: after }), c.to) : c.to) }));
    res.applied.push(...list);
    log?.(list.map(x => x.key + ": " + JSON.stringify(x.from) + " → " + JSON.stringify(x.to)).join(", "));
  }
  return res;
}
