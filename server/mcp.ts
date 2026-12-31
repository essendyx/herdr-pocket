// MCP-Endpunkt /mcp für entfernte Clients (z. B. ein eigener Connector in Claude im Web oder in der Claude-App, auch per Sprache).
// Streamable HTTP, nur JSON-Antworten, kein SSE. Angemeldet wird über Cloudflare Access mit Managed OAuth: Access ist der
// OAuth-Server, die App prüft nur das Access-JWT einer eigenen Access-App (HERDR_APP_MCP_AUD). Ohne diese Einrichtung gibt es /mcp nicht.
// Nicht für die Agents auf diesem Rechner: die nutzen bin/herdr-mcp.ts und bekommen nie Werkzeuge zum Freigeben.
// Alternativ (nur per Umgebung): ein eigener OAuth-2.1/OIDC-Anmeldeserver wie Keycloak, siehe server/mcpauth.ts. Dann tragen die
// Tokens Scopes: alfred:read für lesende Werkzeuge, alfred:write für alle übrigen; Werkzeuge ohne passenden Scope gibt es nicht.
// Stufen (Einstellungen): aus, lesen (Agents, Projekte, Verlauf, Zusammenfassung, Diff, Token-Verbrauch, offene Fragen, Suche, auf einen Agent warten, Abo-Verbrauch, PR-Status, vorgemerkte Aktionen, Tagesübersicht, geplante Aufträge, Einstellungen und MCP-Server der Agents ohne Geheimnisse), voll (zusätzlich Einstellungen ändern (mcpsettings.ts), MCP-Server der Agents schalten und hinzufügen (mcpagenttools.ts), geplante Aufträge anlegen, ändern, pausieren, löschen und sofort ausführen, Agent starten und beenden, erledigte Agents aufräumen, PR mergen (nur mit grüner CI), Nachricht senden, beides auch erst nach dem Merge eines PRs und mit Push samt Fazit, wenn der Agent fertig ist, auch mit Unterbrechen oder als Notstopp,
// und Fragen beantworten).
// Browser-Werkzeuge gibt es hier nicht: entfernte Clients erreichen den Browser nur über ein eigenes MCP-Gateway.

import { parseTerms, SearchArgError, SEARCH_SCOPES, SEARCH_FILE_MB_DEFAULT, type SearchOpts, type SearchResult, type SearchHit, type SearchScope } from "./mcpsearch.ts";
import type { Summary } from "./mcpsummary.ts";
import type { AgentDiff, DiffFile } from "./mcpdiff.ts";
import type { UsageScope } from "./mcpusage.ts";
import { dayOverview, type DayFacts } from "./mcpday.ts";
import { autonomousSuffix, withSuffix, rebaseMarked } from "./mcpprompts.ts";
import type { Span } from "./spans.ts";
import type { SendMeta } from "./queue.ts";
import { START_QUEUED } from "./model.ts";
import { pickCleanup, type CleanCand } from "./mcpcleanup.ts";
import { prSummary, type RepoStatus } from "./mcpprs.ts";
import { MERGE_METHODS, type MergeMethod, type MergeResult } from "./mcpmerge.ts";
import type { Urgent, UrgentMode } from "./urgent.ts";
import type { RemoteDraft } from "./queuemerge.ts";
import { exactModelId, modelAlias, newestPerAlias, MODEL_ID_UNKNOWN } from "./mcpmodel.ts";
import { parsePrRef, PrRefError, prTag, afterView, AFTER_MAX, type PrRef, type PrState, type AfterItem } from "./mcpafter.ts";
import { scheduleBody, scheduleOut, runOut, findSchedule, jobErrorText, where, ScheduleArgError, CRON_HELP, MUTABLE, localIso, timeZone, type McpJobs, type McpJobView } from "./mcpjobs.ts";
import { JobError } from "./jobs.ts";
import { parseUsd, type BudgetView } from "./waechter.ts";
import { listSettings, getSetting, setSettings, SettingsArgError, SECTIONS, MCP_MAX_AGENTS, MCP_MAX_DEFAULT, type McpSettingsApi } from "./mcpsettings.ts";
import { agentMcpTool, AgentMcpArgError, AGENT_MCP_READ, AGENT_MCP_WRITE, type AgentMcpApi } from "./mcpagenttools.ts";

export type McpMode = "off" | "read" | "full";
export const MCP_MODES: McpMode[] = ["off", "read", "full"];

// origin "mcp": über die Fernsteuerung gestartet (start_agent), siehe server/history.ts
export type McpAgent = { id: string; project: string; kind: string; status: string; title: string; waiting: boolean; session?: string; queued?: number; origin?: string; autonomous?: boolean; budget?: BudgetView | null };
export type McpMessage = { role: "user" | "assistant"; text: string; at?: string };
export type McpDialog = { question: string; options: { n: number; label: string; desc?: string }[]; hash: string; unsupported?: string };
// main: Ordner ist ein Worktree (oder Sammelordner voller Worktrees) dieses Hauptprojekts; archived: im Archiv der App
export type McpProject = { name: string; path: string; agents: number; git?: boolean; archived?: boolean; main?: string; branch?: string };
export type McpStart = { project: string; kind: string; prompt?: string; title?: string; model?: string; effort?: string; mode?: string; branch?: string; costLimit?: number; origin?: "mcp" | "lead"; vars?: Span[] };
// modelId: genaue ID, wie die neue Sitzung sie meldet
// dir: Ordner, in dem der Agent gestartet wurde (Projekt oder Worktree)
export type McpStarted = { id: string; dir?: string; modelId?: string | null; model?: string; effort?: string; mode?: string; worktree?: string; warnings?: string[]; costLimit?: number };
// modelId: in Claude Code für dieses Alias fest eingestellte Version
export type McpModel = { id: string; name: string; efforts: string[]; effort: string | null; own?: boolean; modelId?: string };
// Abo-Verbrauch je Agent-Art wie in der App (server/usage.ts): Prozent und Zeitpunkt des Zurücksetzens in ms
export type McpUsageWindow = { pct: number; resetsAt: number } | null;
export type McpUsage = { kind: string; usage: { at: number; five: McpUsageWindow; week: McpUsageWindow } | null };
// Was start_agent je Agent-Art annimmt: Modelle mit Effort-Stufen, Modi, Vorgaben, ob ein Name geht
export type McpKindOptions = { kind: string; name: string; models: McpModel[]; model: string | null; modes: { id: string; desc: string }[]; mode: string | null; title: boolean };

// Agent-Arten nach außen: Antigravity heißt in der App intern agy
const KIND_IN: Record<string, string> = { claude: "claude", codex: "codex", antigravity: "agy", agy: "agy", opencode: "opencode" };
const KIND_OUT: Record<string, string> = { agy: "antigravity" };
export const pubKind = (k: string) => KIND_OUT[k] || k;
// Obergrenze laufender Agents für Starts per MCP (Einstellungen), Vorgabe 20; steht im Verzeichnis der Einstellungen
export { MCP_MAX_AGENTS, MCP_MAX_DEFAULT };

export type McpDeps = {
  mode(): McpMode;
  agents(): McpAgent[];
  chat(id: string, limit: number): Promise<McpMessage[]>;
  dialog(id: string): Promise<McpDialog | null>;
  // Sichtbarer Bildschirm des Agents: für Wartende, deren Frage die App nicht erkennt (pending_questions zeigt das Ende)
  screen?(id: string): Promise<string>;
  // meta: Herkunft und eingesetzte Werte für den Prompt-Verlauf, ohne Angabe Fernsteuerung
  send(id: string, text: string, meta?: SendMeta): Promise<"sent" | "queued">;
  // send_message mit mode force oder cancel: unterbrechen, dann senden bzw. nur abbrechen (urgent.ts)
  urgent(id: string, o: { mode: UrgentMode; text?: string; dropQueued: boolean }): Promise<Urgent>;
  // Wartende Nachrichten zusammenfassen (queuemerge.ts, RemoteMerge): Entwurf mit Sperre, Übernahme, Abbruch (null)
  mergeQueue?(id: string, o: { action: "draft"; engine?: string; model?: string } | { action: "apply"; mergeId: string; text?: string } | { action: "cancel"; mergeId: string }): Promise<RemoteDraft | { text: string } | null>;
  answer(id: string, option: number, hash: string): Promise<void>;
  log(what: "send" | "force" | "cancel" | "answer" | "start" | "stop" | "project" | "schedule" | "unschedule" | "watch" | "archive" | "job" | "merge" | "queuemerge" | "settings" | "mcpserver", agent: McpAgent, detail: string): void;
  // Alle Ordner im Projektordner: Hauptprojekte (auch archivierte) und ihre Worktrees (mit main), eingerichtete
  // Agent-Arten, Obergrenze laufender Agents
  projects(): McpProject[];
  // Projekt archivieren oder zurückholen: nur ein Vermerk in der App, am Ordner ändert sich nichts
  archive(name: string, on: boolean): Promise<void>;
  kinds(): string[];
  maxAgents(): number;
  options(): McpKindOptions[];
  // Modell (ID, nach einem Wechsel im Menü vorerst das Alias) und Effort eines laufenden Agents, unbekannt = null
  modelOf(id: string): Promise<{ model: string | null; effort: string | null }>;
  // Startet wie "Neuer Agent" in der App und gibt die ID des neuen Agents zurück
  start(o: McpStart): Promise<McpStarted>;
  // Sauber beenden wie "Agent beenden" in der App (/exit, Fenster zu); archive: in der Liste der beendeten Agents behalten
  stop(id: string, o: { archive: boolean; force: boolean }): Promise<{ session: string | null }>;
  // Aufräumen (mcpcleanup.ts): Kandidaten mit Ruhezeit und Herkunft, mehrere Agents archiviert beenden (einmal gezählt)
  cleanupCands(): CleanCand[];
  closeMany(ids: string[]): Promise<{ id: string; ok: boolean; error?: string }[]>;
  // Neues Projekt im Projektordner, leer, mit git init oder als Klon
  createProject(o: { name: string; git: boolean; clone?: string }): Promise<McpProject>;
  // Suche über Projekte, Verläufe und Dateien (mcpsearch.ts), alle Treffer nach Rang
  search(o: SearchOpts): Promise<SearchResult>;
  // Größte durchsuchte Datei in MB (Einstellung), steht in der Beschreibung von search
  searchMaxFileMb?(): number;
  // Nur bei Anmeldung per OIDC (server/mcpauth.ts): Scopes des Tokens und der Wert für WWW-Authenticate bei fehlendem Scope
  grant?: { scopes: string[]; challenge(scopes: string[]): string };
  // Abo-Verbrauch der eingerichteten Agent-Arten
  usage(): McpUsage[];
  // Uhr und Pause für wait_for_agent, nur in Tests ersetzt
  now?(): number;
  sleep?(ms: number, signal?: AbortSignal): Promise<void>;
  // Ergebnis eines Agents in wenigen Zeilen (mcpsummary.ts), Diff seines Arbeitsordners (mcpdiff.ts), Verbrauch (mcpusage.ts)
  summary(id: string): Promise<Summary & { branch?: string | null }>;
  diff(id: string): Promise<AgentDiff>;
  tokenUsage(s: UsageScope): Promise<any>;
  // Tagesübersicht (mcpday.ts): laufende Agents mit Start, Ruhe und Hänger, ehemalige Agents
  dayFacts(): Promise<DayFacts>;
  // Push mit Fazit, wenn der Agent das nächste Mal fertig ist oder auf den Nutzer wartet (mcpwatch.ts)
  watch(id: string): void;
  // Abhängigkeiten von PRs (mcpafter.ts): GitHub-Repository eines Projekts oder Agents (owner/repo), Zustand eines PRs,
  // Start oder Nachricht vormerken, Vormerkungen auflisten und verwerfen. Ausgeführt werden sie von der App (jede Minute).
  ghRepo(o: { project?: string; agent?: string }): Promise<string | null>;
  prState(p: PrRef): Promise<PrState>;
  schedule(it: Omit<AfterItem, "id" | "created">): AfterItem;
  scheduled(): AfterItem[];
  unschedule(id: string): AfterItem | null;
  // Sprache der App für Texte an die Agents (rebase_agent), Vorgabe de
  lang?(): "de" | "en";
  // PR- und Merge-Status über gh (mcpprs.ts): ein Projekt, das Projekt eines Agents (dazu sein Branch) oder alle
  prStatus(o: { project?: string; agent?: string; since: number }): Promise<{ repos: RepoStatus[]; branch?: string | null }>;
  // Offenen PR mergen (mcpmerge.ts): nur mit grüner CI und ohne Konflikte, sonst merged false mit Begründung
  mergePr?(p: PrRef, o: { method?: MergeMethod }): Promise<MergeResult>;
  // Autonom gestartet (start_agent mit autonomous): die App beendet ihn nach end_session oder nach dem Merge seines PRs
  autonomous(id: string): void;
  // Geplante Aufträge der App (mcpjobs.ts, jobs.ts): auflisten, anlegen, ändern, pausieren, löschen, sofort ausführen
  jobs?: McpJobs;
  // Autonomen Modus eines laufenden Agents ein- oder ausschalten (set_autonomous, wie der Schalter in der App): Register
  // ändern und dem Agent den Zusatz bzw. die Rücknahme schicken (in die Warteschlange, wenn er arbeitet oder wartet)
  setAutonomous(id: string, on: boolean): Promise<"sent" | "queued" | "unchanged">;
  // Einstellungen der App (mcpsettings.ts): lesen und schreiben über die Einstellungswege der App, Angaben zum Server
  settings?: McpSettingsApi;
  // MCP-Server der Agents (mcpagenttools.ts): auflisten, schalten, ohne Geheimnisse hinzufügen
  agentMcp?: AgentMcpApi;
};

// Für lange Werkzeuge (wait_for_agent): Abbruch, wenn der Client geht, Fortschritt für Lebenszeichen, Obergrenze der Wartezeit
export type McpCtx = { signal?: AbortSignal; progress?(elapsed: number, total: number, message: string): void; maxWait?: number };

export class McpToolError extends Error {}

const S = (description: string) => ({ type: "string", description });
const AGENT = S("Agent id from list_agents, or a unique project name");
const SCHED_PROPS = {
        name: S("Short name of the schedule, at most 80 characters, e.g. Morning mail check"),
        project: S("Folder the agent runs in: a project name from list_projects (worktrees too) or an absolute folder path on the server"),
        prompt: S("The task the agent carries out at each run, written like a message to the agent, at most 20000 characters. The agent runs unattended without questions; its final answer is the report that is delivered"),
        cron: S("When it runs, as cron with " + CRON_HELP),
        kind: { type: "string", enum: ["claude", "codex", "antigravity", "opencode"], description: "Kind of agent that runs it; only kinds set up on the server. Default for new schedules: the app's default for schedules" },
        model: S("Model id for this kind (agent_options lists them); empty means the app's default for schedules"),
        effort: S("Reasoning effort of the model, e.g. low, medium, high (agent_options lists them per model); empty means the default effort set for the model in the app, else the built-in default"),
        telegram: { type: "boolean", description: "Also send the result as a Telegram message (needs Telegram set up and switched on in the app)" },
        telegram_group: S("Optional Telegram chat id of one of the groups set up in the app; empty means the default group"),
        whatsapp: { type: "boolean", description: "Also send the result as a WhatsApp message to a group or chat the user unlocked for app messages" },
        whatsapp_group: S("Optional id or name of one of the unlocked WhatsApp targets (get_setting whatsapp.groups); empty means the default target"),
        email: S("Optional e-mail addresses for the result, comma separated; empty sends none"),
      };

const searchText = (maxFileMb: number) =>
  "Search the user's server directly, without starting an agent: project names and paths, the chat histories of all coding agents (also ended ones) and the contents of files in the projects folder. "
  + "Returns ranked results (best and most recent first) with snippets, matches marked as **match**. All words must occur in the same chat message or in the same file; put a phrase in double quotes. "
  + "Matching ignores case and is literal, no regular expressions. Narrow it with scope, project, agent, kind, since, until and file_type; page with offset (next_offset in the result). "
  + "Chat results name the agent id when that agent is still running (then read_chat shows more). File paths are relative to the projects folder. "
  + `Read only. Never searched: node_modules, .git, hidden files, binary files, files over ${maxFileMb} MB (app setting remote_control.search_max_file_mb), lock files and files that look like keys or secrets.`;
const READ_TOOLS = [
  {
    name: "list_agents",
    description: "List the coding agents (Claude Code, Codex, Antigravity, opencode) running on the user's server: id, project, kind, status (working, blocked = waits for the user, done, idle), whether a question or approval is pending, queued = number of messages waiting in the app's queue until the agent is free (missing if none), started_via mcp for agents started with start_agent, and its model: model (the name start_agent accepts, e.g. opus), model_id (exact id or version, e.g. claude-opus-5-5, from the running session) and effort; cost_limit (limit_usd, used_usd at API list prices) if the agent has one, with reached true when the app stopped it there: it then waits until the user continues or raises the limit in the app, messages stay queued. Values that cannot be determined are null, for model_id with model_id_note.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "read_chat",
    description: "Read the latest messages between the user and one agent (newest last). Use it to tell the user what an agent did or answered.",
    inputSchema: { type: "object", properties: { agent: AGENT, limit: { type: "integer", description: "Number of messages, 1 to 30, default 8" } }, required: ["agent"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_projects",
    description: "List the projects on the user's server where a new agent can be started with start_agent, also those without a running agent: name, path and number of running agents in that folder. "
      + "Git worktrees of a project (and folders full of them) are listed under it in worktrees, with their branch; start_agent accepts their names too. "
      + "Projects the user archived are hidden unless include_archived is true; archived_hidden tells how many. Archived projects stay searchable with search.",
    inputSchema: { type: "object", properties: { include_archived: { type: "boolean", description: "Also list archived projects (marked archived: true), default false" } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "agent_summary",
    description: "Summarize the result of one agent in 3 to 5 short plain lines, good to read aloud: what the task was, what was done, what is open or what it waits for, and the pull request link if there is one. "
      + "Cheaper and shorter than read_chat; use read_chat for details. Made by a small model from the task and the latest replies and kept until the chat changes; without AI set up in the app it is an excerpt of the messages.",
    inputSchema: { type: "object", properties: { agent: AGENT }, required: ["agent"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "agent_diff",
    description: "Show what an agent changed in the git repository it works in (its worktree or project folder): branch, upstream and ahead/behind, git status of uncommitted files with added and removed lines, "
      + "the commits of its branch compared to the main branch with changed files, the open pull request with its checks, and a shortened patch (uncommitted changes, else the branch). "
      + "Read only, local state without fetching. Contents of files that look like keys or secrets are never shown.",
    inputSchema: { type: "object", properties: { agent: AGENT }, required: ["agent"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "usage",
    description: "Token usage and cost of the agents' work, as far as the session logs tell: for one agent (its current session, subagents included), one project (worktrees count to their project) or everything, in a period. "
      + "Claude: input, output and cache tokens and the cost at API list prices, per model, project and session. Codex: tokens only, from running agents. Antigravity and opencode are not counted. "
      + "Default period: the whole session for an agent, else the last 7 days. For subscription limits (percent of the 5 hour and weekly window) use get_usage.",
    inputSchema: {
      type: "object",
      properties: {
        agent: S("Only this agent: id from list_agents or a unique project name"),
        project: S("Only this project (name from list_projects)"),
        since: S("From then on: a date (2026-12-01), a time (2026-12-01T14:00), or 24h, 7d, 2w, today, yesterday"),
        until: S("Up to then, same formats; a date alone means the end of that day"),
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "agent_options",
    description: "List what start_agent accepts for each kind of agent set up on the server: models (id, name, effort levels, default effort, model_id = exact model id or version behind it), the default model and its default_model_id, permission modes with their meaning, the default mode and whether a title can be set. model_id_source tells where a Claude model_id comes from: config (pinned in Claude Code's settings) or running_session (newest version of that model among the running sessions). Unknown ids are null with model_id_note. default_effort_source app_setting: the user has set this default effort for the model in the app (setting models.effort); start_agent and schedules use it when no effort is given.",
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["claude", "codex", "antigravity", "opencode"], description: "Only this kind (optional)" } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search",
    description: searchText(SEARCH_FILE_MB_DEFAULT),   // tools/list setzt den eingestellten Wert ein
    inputSchema: {
      type: "object",
      properties: {
        query: S("Words to find, e.g. deploy cloudflare or \"remote control\". At least one word with 2 or more characters"),
        scope: { type: "string", enum: SEARCH_SCOPES, description: "What to search, default all. With agent or kind, all means chats; with file_type it means files" },
        project: S("Only this project (name from list_projects, archived ones too)"),
        agent: S("Only the chat of this running agent: id from list_agents or a unique project name"),
        kind: { type: "string", enum: ["claude", "codex", "antigravity", "opencode"], description: "Only chats of this kind of agent" },
        since: S("Only chat messages or file changes from then on: a date (2026-12-01), a time (2026-12-01T14:00), or 24h, 7d, 2w, today, yesterday"),
        until: S("Only up to then, same formats; a date alone means the end of that day"),
        file_type: S("Only files with these extensions, comma separated, e.g. ts or md,txt"),
        limit: { type: "integer", description: "Results per page, 1 to 50, default 10" },
        offset: { type: "integer", description: "Skip this many results, from next_offset of the previous page, default 0" },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "wait_for_agent",
    description: "Wait until an agent has finished its turn or needs the user (a question or tool approval), then return its latest messages and the pending question, if any. Use it after send_message or start_agent with a first message instead of calling read_chat repeatedly. Returns after timeout_seconds at the latest with the current state; if the agent is still working then, tell the user and call it again if they want to keep waiting.",
    inputSchema: { type: "object", properties: { agent: AGENT, timeout_seconds: { type: "integer", description: "Maximum wait in seconds, 10 to 300, default 180" }, limit: { type: "integer", description: "Number of messages to return, 1 to 30, default 5" } }, required: ["agent"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_usage",
    description: "Show how much of the subscription limits the agents have used, per kind of agent: percent used of the 5-hour window and of the weekly limit, and when each resets. Antigravity and opencode do not report limits.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "pr_status",
    description: "Pull requests and what is live, read from GitHub: open pull requests with CI state (failed checks by name), merge conflicts, whether auto-merge is on, labels and the next step; "
      + "pull requests merged since a time with the release that contains them (released_in, null = merged but not released yet); and the latest run of each workflow on the main branch "
      + "(for example CI, image, release, deployment) to tell whether the merged state went live. For one project, for the project of one agent (its pull request is marked), "
      + "or for all projects with a GitHub remote (then only repositories with open or recently merged pull requests are listed). Read only, cached for a minute.",
    inputSchema: {
      type: "object",
      properties: {
        project: S("Only this project (name from list_projects)"),
        agent: S("The project of this agent: id from list_agents or a unique project name; marks the pull request of its branch"),
        since: S("Merged pull requests from then on: a date (2026-12-01), a time, or 24h, 7d, today, yesterday. Default 24h"),
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_scheduled",
    description: "List agent starts and messages that wait for a pull request to be merged (start_agent or send_message with after_pr): id, the pull request, how long it waits and what will be done. Timed schedules (jobs at set times) are listed by list_schedules.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "daily_overview",
    description: "Overview of one day, good to read aloud: which agents were started (also those ended since), which finished (reported done or ended), which are stuck (wait for the user, or seem to hang: working but nothing changes), "
      + "which are working right now, and what the day cost (Claude at API list prices, Codex tokens; as in usage). Default today; stuck and working only exist for today. "
      + "Start times are known from when the app saw an agent first. For details use agent_summary, pending_questions or pr_status.",
    inputSchema: { type: "object", properties: { date: S("today (default), yesterday, or a date like 2026-12-14") } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_schedules",
    description: "List the timed schedules of the app (Jobs: an agent runs a task unattended at set times, cron in the server's local time): id, name, project or folder, status (active, paused, running), cron and when in words, "
      + "next run, kind, model and effort, delivery (Telegram, WhatsApp, e-mail), the task (shortened) and the last run with its result (ok, failed, nothing_to_report), duration, cost and the start of its report. "
      + "With id: that one schedule with the full task and its latest runs (runs, default 5, at most 20) including their reports and errors. Not the actions waiting for a pull request (list_scheduled).",
    inputSchema: { type: "object", properties: { id: S("Optional: only this schedule (id or unique name), with its full task and latest runs"), runs: { type: "integer", description: "With id: number of latest runs, 0 to 20, default 5" } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "pending_questions",
    description: "List the open questions and tool approvals agents are waiting for, with the options and the hash needed by answer_question.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_settings",
    description: "List the app's settings, grouped by section: key, description, type, current value, allowed values or range, default, and whether it can be changed here. "
      + "Secrets (API keys, passwords, bot token) are never shown, only whether they are set. Long texts are shortened; get_setting shows them in full. Change settings with set_settings.",
    inputSchema: { type: "object", properties: { section: { type: "string", enum: SECTIONS.map(s => s.id), description: "Only this section, default all" } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_setting",
    description: "Read one setting of the app by its key from list_settings (e.g. notifications.done), or a whole section by its name (e.g. ai), with description, current value in full, allowed values and default. Secrets show only whether they are set.",
    inputSchema: { type: "object", properties: { key: S("Setting key from list_settings, or a section name") }, required: ["key"] },
    annotations: { readOnlyHint: true },
  },
  ...AGENT_MCP_READ,
];

const WRITE_TOOLS = [
  {
    name: "send_message",
    description: "Send a message or task to an agent, as if the user typed it. "
      + "mode queue (default): if the agent is busy, the message waits until it has finished its current turn; use it for normal follow-up tasks. "
      + "mode force: interrupt the agent's current step right away (like pressing Esc) and send the message as its next input. Only for urgent corrections: the agent is doing something wrong or harmful, or an earlier instruction was wrong and must not be carried out. Messages already queued stay and follow after it. "
      + "mode cancel: emergency stop. Interrupt the current step; text is optional and is sent after the stop. Queued messages are dropped (returned in the result) unless drop_queued is false, so the agent stays idle. "
      + "Interrupting stops the step midway, its work may be incomplete. force and cancel fail with an error instead of queuing when the agent waits for an answer (use pending_questions) or cannot be interrupted. "
      + "Before calling, tell the user which agent gets which text, and for force or cancel that the agent will be interrupted (and queued messages dropped), then wait for a clear yes. "
      + "A request of the user to stop or interrupt this very agent counts as that yes; never interrupt an agent on your own judgement. "
      + "With after_pr the message waits until that pull request is merged (list_scheduled shows it).",
    inputSchema: {
      type: "object",
      properties: {
        agent: AGENT,
        text: S("The message, as the user wants it sent. Required for queue and force, optional for cancel"),
        mode: { type: "string", enum: ["queue", "force", "cancel"], description: "queue (default): wait until the agent is free. force: interrupt, then send. cancel: interrupt, optionally send text" },
        drop_queued: { type: "boolean", description: "force and cancel only: drop the agent's queued, not yet delivered messages. Default false for force, true for cancel" },
        notify: { type: "boolean", description: "queue and force: send the user a push notification with a short summary when the agent has finished or waits for the user (default false)" },
        after_pr: S("queue only, optional: hold the message until this pull request is merged, then send it (for example: continue once the dependency is in main). A pull request URL, owner/repo#12, or #12 for the agent's repository. Dropped if the pull request is closed without merge, the agent has ended or it waits longer than 7 days"),
      },
      required: ["agent"],
    },
    annotations: { destructiveHint: true },
  },
  {
    name: "merge_queued_messages",
    description: "Merge the messages waiting in an agent's queue (list_agents shows queued) into one, like \"Merge messages\" in the app. Works in two steps. "
      + "action draft (default): holds the queue, so nothing more is delivered to this agent (a reply in progress runs to its end), and lets a small model write one message from all waiting ones; where they contradict each other the later one wins. Returns the originals, the draft and a merge_id. Nothing is replaced yet. "
      + "Read the draft to the user (and missing_refs, if any) and ask whether to use it. "
      + "action apply with merge_id: only after a clear yes; replaces the originals with the draft, or with text if the user wants changes. "
      + "action cancel with merge_id: the user says no; the queue continues unchanged at once. Always finish with apply or cancel; otherwise the hold ends by itself after 5 minutes and the originals are delivered. "
      + "Messages that arrive meanwhile stay in the queue behind the merged one; call draft again to include them. Commands such as /compact and messages with a different send time stay separate.",
    inputSchema: {
      type: "object",
      properties: {
        agent: AGENT,
        action: { type: "string", enum: ["draft", "apply", "cancel"], description: "draft (default): hold the queue and write a draft. apply: replace the originals. cancel: leave everything as it was" },
        merge_id: S("apply and cancel: from the result of draft"),
        text: S("apply only, optional: the message as the user wants it, instead of the draft"),
        model: S("draft only, optional: model id that writes the draft (agent_options lists them). Default: a small model such as haiku"),
        kind: { type: "string", enum: ["claude", "codex", "antigravity", "opencode"], description: "draft only, optional: the AI the model belongs to. Default: the app's background AI" },
      },
      required: ["agent"],
    },
    annotations: { destructiveHint: true },
  },
  {
    name: "answer_question",
    description: "Answer a pending question or tool approval of an agent with one of its options. Call pending_questions first. Before answering, read the question and the chosen option to the user and wait for a clear yes; never answer on your own judgement. Fails if the question changed meanwhile.",
    inputSchema: { type: "object", properties: { agent: AGENT, option: { type: "integer", description: "Option number from pending_questions" }, hash: S("Hash of the question from pending_questions") }, required: ["agent", "option", "hash"] },
    annotations: { destructiveHint: true },
  },
  {
    name: "start_agent",
    description: "Start a new coding agent in a project, like \"New agent\" in the app, optionally with a first message. All settings are optional; without them the app's defaults apply (agent_options lists models, effort levels and modes per kind). Returns the id of the new agent once it is ready, usable right away with read_chat and send_message, with model, effort and model_id (the exact model id; null with model_id_note if the new session has not reported it yet, then list_agents later); with after_pr it returns the id of the scheduled start instead (list_scheduled, cancel_scheduled). With autonomous true the agent carries the task through to a merged pull request and ends itself; the user gets a push notification with its summary at the end. Before calling, tell the user the project, the kind of agent, model and mode if set, the first message (or that there is none) and whether it runs autonomously, and wait for a clear yes.",
    inputSchema: {
      type: "object",
      properties: {
        project: S("Project name from list_projects (create_project makes a new one)"),
        kind: { type: "string", enum: ["claude", "codex", "antigravity", "opencode"], description: "Kind of agent, default claude. Only kinds set up on the server work." },
        prompt: S("Optional first message to the agent"),
        title: S("Optional name of the agent, shown in the app (claude and codex only)"),
        model: S("Optional model id or name from agent_options for this kind, e.g. opus or sonnet for claude"),
        effort: S("Optional reasoning effort (thinking level) of the model, e.g. low, medium, high; allowed values per model in agent_options. Leave it out unless the user asks for one: then the default effort set for the model in the app applies"),
        mode: S("Optional permission mode, per kind in agent_options. claude: default (asks before changes), acceptEdits (edits files without asking), plan (plans only, changes nothing), auto (app default, decides itself). opencode: its agents such as build or plan. codex and antigravity have none at start."),
        branch: S("Optional: start in a new git worktree on this new branch, next to the project (the project must be a git repository)"),
        autonomous: { type: "boolean", description: "Autonomous mode (default false): the agent works without asking, opens a pull request with auto-merge, waits for the CI, fixes failures and conflicts itself until it is merged and live, then ends itself. Needs prompt and a git project; without branch it gets its own new worktree branch auto/<name>. Claude runs in mode auto." },
        cost_limit_usd: { type: "number", minimum: 0, maximum: 10000, description: "Optional cost limit in US dollars at API list prices (claude only). When the agent reaches it, the app stops it and asks the user by push whether it may continue. Default: the app setting agents.cost_limit_usd; 0 starts without a limit" },
        after_pr: S("Optional: start the agent only once this pull request is merged (checked every minute; the start is dropped if the pull request is closed without merge or waits longer than 7 days). A pull request URL, owner/repo#12, or #12 for the project's repository"),
        notify: { type: "boolean", description: "Send the user a push notification with a short summary when the agent has finished this or waits for the user (default false)" },
      },
      required: ["project"],
    },
    annotations: { destructiveHint: false },
  },
  {
    name: "stop_agent",
    description: "End an agent cleanly, like \"End agent\" in the app: it gets /exit (an open menu is closed first) and its window closes. Its session stays on disk. "
      + "archive true keeps it in the app's list of ended agents, marked as archived, so the user finds it there later and can resume it; without archive it is ended and not kept in that list. "
      + "Refuses while the agent is working or waits for an answer, unless force is true: then its current step is interrupted first and may be left incomplete. "
      + "Before calling, tell the user which agent will be ended and whether it is archived (and interrupted, with force), then wait for a clear yes.",
    inputSchema: {
      type: "object",
      properties: {
        agent: AGENT,
        archive: { type: "boolean", description: "Keep the ended agent in the app's list of ended agents, marked archived (default false)" },
        force: { type: "boolean", description: "Also end it while it is working or waiting for an answer (default false)" },
      },
      required: ["agent"],
    },
    annotations: { destructiveHint: true },
  },
  {
    name: "close_finished_agents",
    description: "Clean up: end all finished agents at once and archive them, like stop_agent with archive true for each; they stay in the app's list of ended agents, where the user can resume them, and their work on disk is untouched. "
      + "Finished means: reported done (with include_idle also idle without a task), quiet for min_idle_minutes, no queued messages. Agents that work, wait for the user or have queued messages are never touched. "
      + "First call it with dry_run true and read the list to the user, then after a clear yes call it again without dry_run. The app can also do this on its own after a set idle time (settings, Remote control).",
    inputSchema: {
      type: "object",
      properties: {
        dry_run: { type: "boolean", description: "Only list what would be ended and why the others stay (default false)" },
        project: S("Only agents of this project (as in list_agents)"),
        include_idle: { type: "boolean", description: "Also end idle agents that have no task (default false)" },
        only_started_via_mcp: { type: "boolean", description: "Only agents started with start_agent (default false)" },
        min_idle_minutes: { type: "integer", description: "Quiet for at least this long, 0 to 10080, default 5" },
      },
    },
    annotations: { destructiveHint: true },
  },
  {
    name: "rebase_agent",
    description: "Tell an agent to bring its branch up to date with the main branch and to resolve conflicts itself: it fetches, rebases onto origin/<main branch>, resolves conflicts, "
      + "runs and repairs the tests, pushes with --force-with-lease if the branch was pushed before, and reports which files had conflicts. Sent like send_message in mode queue "
      + "(waits while the agent works). Only for an agent on its own branch in a git repository, not on the main branch itself; pr_status shows which pull requests have conflicts. "
      + "Before calling, tell the user which agent gets the instruction and wait for a clear yes.",
    inputSchema: {
      type: "object",
      properties: {
        agent: AGENT,
        base: S("Branch to rebase onto, without origin/ (default: the repository's main branch, e.g. main)"),
        note: S("Optional extra instruction appended to the message"),
      },
      required: ["agent"],
    },
    annotations: { destructiveHint: true },
  },
  {
    name: "merge_pr",
    description: "Merge an open pull request on GitHub, only if its CI is green (every check passed, none running or failed), it has no merge conflicts and GitHub reports it ready to merge; "
      + "otherwise nothing is merged and the result says why (merged false with reason, failed_checks). Branch rules are never bypassed. "
      + "The merge method follows the repository: the method of its auto-merge if set, else squash, else what the repository allows. "
      + "Returns merged, the merge commit, the method and a release hint (whether a release workflow publishes a new version and which bump its labels ask for). "
      + "Before calling, tell the user which pull request (repository, number, title) will be merged and wait for a clear yes.",
    inputSchema: {
      type: "object",
      properties: {
        pr: S("The pull request: URL (https://github.com/owner/repo/pull/12), owner/repo#12, or #12 together with project or agent"),
        project: S("For #12: the project whose GitHub repository is meant (name from list_projects)"),
        agent: S("For #12: the repository of this agent (id from list_agents or a unique project name)"),
        method: { type: "string", enum: MERGE_METHODS, description: "Optional: squash, merge or rebase; default as described above" },
      },
      required: ["pr"],
    },
    annotations: { destructiveHint: true },
  },
  {
    name: "cancel_scheduled",
    description: "Drop a scheduled agent start or message (from list_scheduled) before its pull request is merged. Before calling, tell the user what will be dropped and wait for a clear yes.",
    inputSchema: { type: "object", properties: { id: S("Id from list_scheduled") }, required: ["id"] },
    annotations: { destructiveHint: true },
  },
  {
    name: "watch_agent",
    description: "Send the user a push notification with a short summary (what was done, what is open, pull request link) the next time an agent has finished its turn or waits for the user (question or approval), "
      + "also if notifications for finished agents are off in the app. One notification, then the watch ends; it ends too when the agent is closed, at the latest after a day. "
      + "Use it when the user wants to be told when an agent is done, instead of waiting. start_agent and send_message do the same with notify true.",
    inputSchema: { type: "object", properties: { agent: AGENT }, required: ["agent"] },
    annotations: { destructiveHint: false },
  },
  {
    name: "set_autonomous",
    description: "Switch autonomous mode of a running agent on or off, like the switch \"Autonomous\" in the app. "
      + "on true: the agent is told to carry its current task through without asking: pull request with auto-merge, wait for the CI, fix failures and conflicts itself until it is merged and live, then end itself; the app also ends it once its pull request is merged. Only in a git repository. "
      + "on false: the agent is told to work normally again, ask the user and not end itself; the app no longer ends it. "
      + "The instruction is sent like send_message in mode queue (waits while the agent works or waits for an answer). list_agents shows autonomous: true. "
      + "Before calling, tell the user which agent and whether autonomous mode goes on or off, then wait for a clear yes.",
    inputSchema: {
      type: "object",
      properties: { agent: AGENT, on: { type: "boolean", description: "true switches autonomous mode on, false off" } },
      required: ["agent", "on"],
    },
    annotations: { destructiveHint: false },
  },
  {
    name: "create_project",
    description: "Create a new project folder in the user's projects directory, so it appears in list_projects and start_agent can use it. Empty, with git init, or cloned from a git URL. Before calling, tell the user the name and what will be done and wait for a clear yes.",
    inputSchema: {
      type: "object",
      properties: {
        name: S("Folder name: letters, digits, dot, dash and underscore, starting with a letter or digit, at most 64 characters"),
        git_init: { type: "boolean", description: "Run git init in the new folder (default false)" },
        clone_url: S("Optional git URL to clone into the new folder (https://, ssh:// or git@host:path)"),
      },
      required: ["name"],
    },
    annotations: { destructiveHint: false },
  },
  {
    name: "archive_project",
    description: "Archive a project: it is then hidden from list_projects and from the project menus in the app, but stays searchable and can still be used with start_agent. "
      + "Only a mark in the app's own settings; nothing in the project folder is moved, renamed or deleted. Undo with unarchive_project.",
    inputSchema: { type: "object", properties: { project: S("Project name from list_projects") }, required: ["project"] },
    annotations: { destructiveHint: false, idempotentHint: true },
  },
  {
    name: "unarchive_project",
    description: "Take a project out of the archive, so list_projects and the app show it again. Archived project names: list_projects with include_archived.",
    inputSchema: { type: "object", properties: { project: S("Name of the archived project") }, required: ["project"] },
    annotations: { destructiveHint: false, idempotentHint: true },
  },
  {
    name: "create_schedule",
    description: "Create a timed schedule, like a new job under Jobs in the app: at the times given by cron an agent runs the task unattended (no questions, all permissions) in the given folder, "
      + "and its final answer is delivered as a push notification, plus Telegram, WhatsApp and e-mail if set. Validated exactly like in the app (folder must exist, valid cron, model and effort from the catalog of that kind). "
      + "Returns the new schedule with its id and next run. Before calling, tell the user the name, folder, kind, when it runs (in words and the next run) and the task, and wait for a clear yes.",
    inputSchema: { type: "object", properties: { ...SCHED_PROPS, enabled: { type: "boolean", description: "Active right away (default true); false creates it paused" } }, required: ["name", "project", "prompt", "cron"] },
    annotations: { destructiveHint: false },
  },
  {
    name: "update_schedule",
    description: "Change a timed schedule (from list_schedules): only the fields given change, the rest stays. Changing kind without model and effort resets them to the defaults of the new kind. "
      + "Validated like in the app. Use pause_schedule and resume_schedule to switch it off and on. Before calling, tell the user what changes and wait for a clear yes.",
    inputSchema: { type: "object", properties: { id: S("Id (or unique name) from list_schedules"), ...SCHED_PROPS }, required: ["id"] },
    annotations: { destructiveHint: true },
  },
  {
    name: "pause_schedule",
    description: "Pause a timed schedule: it keeps its settings and history but does not run until resume_schedule. A run in progress is not stopped. Before calling, tell the user which schedule and wait for a clear yes.",
    inputSchema: { type: "object", properties: { id: S("Id (or unique name) from list_schedules") }, required: ["id"] },
    annotations: { destructiveHint: false, idempotentHint: true },
  },
  {
    name: "resume_schedule",
    description: "Resume a paused timed schedule; returns its next run. Missed times while it was paused are not made up. Before calling, tell the user which schedule and wait for a clear yes.",
    inputSchema: { type: "object", properties: { id: S("Id (or unique name) from list_schedules") }, required: ["id"] },
    annotations: { destructiveHint: false, idempotentHint: true },
  },
  {
    name: "delete_schedule",
    description: "Delete a timed schedule for good, like Delete in the app; it cannot be undone (pause_schedule keeps it instead). A run in progress finishes. Before calling, tell the user which schedule will be deleted and wait for a clear yes.",
    inputSchema: { type: "object", properties: { id: S("Id (or unique name) from list_schedules") }, required: ["id"] },
    annotations: { destructiveHint: true },
  },
  {
    name: "run_schedule_now",
    description: "Run a timed schedule once right now, like Run now in the app, also when it is paused; its regular times stay. The agent works in the background (up to 30 minutes) and the result is delivered like a scheduled run; "
      + "list_schedules with the id shows it as last_run when done. Refused while it is already running. Before calling, tell the user which schedule will run and wait for a clear yes.",
    inputSchema: { type: "object", properties: { id: S("Id (or unique name) from list_schedules") }, required: ["id"] },
    annotations: { destructiveHint: false },
  },
  {
    name: "set_settings",
    description: "Change one or more settings of the app, checked and saved exactly like in the app's settings. Keys, types and allowed values come from list_settings; null resets a setting to its default. "
      + "With dry_run true nothing is saved and the result shows what would change. Before saving, tell the user every change (setting, old and new value) and the notes of a dry run, and wait for a clear yes; settings marked security relevant deserve an extra word of caution. "
      + "Not possible here: secrets (enter them in the app) and the access level, address and sign-in of this remote control. Changing the address of the background AI, voice services or mail server removes their stored key or password, which then has to be entered again in the app. "
      + "Several settings of one section are saved together; if one section fails, the others still apply (see failed in the result).",
    inputSchema: {
      type: "object",
      properties: {
        settings: { type: "object", description: "New values as key: value, e.g. {\"notifications.done\": false, \"agents.sleep_hours\": 24}; null resets to the default", additionalProperties: true },
        dry_run: { type: "boolean", description: "Only check and show the changes, save nothing (default false)" },
      },
      required: ["settings"],
    },
    annotations: { destructiveHint: true, idempotentHint: true },
  },
  ...AGENT_MCP_WRITE,
];

export function toolsFor(mode: McpMode) {
  return mode === "full" ? [...READ_TOOLS, ...WRITE_TOOLS] : mode === "read" ? READ_TOOLS : [];
}

// Scopes bei Anmeldung per OIDC: lesende Werkzeuge (READ_TOOLS) brauchen alfred:read, alle anderen alfred:write.
// Ein neues Werkzeug ist damit schreibend, bis es in READ_TOOLS steht.
export const SCOPE_READ = "alfred:read", SCOPE_WRITE = "alfred:write";
export const MCP_SCOPES = [SCOPE_READ, SCOPE_WRITE];
export const toolScope = (name: string) => READ_TOOLS.some(t => t.name === name) ? SCOPE_READ : SCOPE_WRITE;
// Werkzeuge, die Stufe und (falls vorhanden) Token erlauben
export const toolsAllowed = (d: Pick<McpDeps, "mode" | "grant">) => toolsFor(d.mode()).filter(t => !d.grant || d.grant.scopes.includes(toolScope(t.name)));
// Erster Werkzeugaufruf, den die Stufe erlaubt, das Token aber nicht: Werkzeug und fehlender Scope
export function missingScope(d: Pick<McpDeps, "mode" | "grant">, msgs: any[]): { tool: string; scope: string } | null {
  if (!d.grant) return null;
  const offered = toolsFor(d.mode());
  for (const m of msgs) {
    if (m?.method !== "tools/call") continue;
    const tool = String(m?.params?.name || "");
    const scope = toolScope(tool);
    if (offered.some(t => t.name === tool) && !d.grant.scopes.includes(scope)) return { tool, scope };
  }
  return null;
}

// Agent per ID oder eindeutigem Projektnamen (bei Sprache wird eher der Projektname genannt)
// Kostenlimit für list_agents: Grenze, Verbrauch und ob der Agent daran angehalten ist (dann entscheidet der Nutzer)
const costLimitOf = (b?: BudgetView | null) => b && b.usd != null ? { limit_usd: b.usd, used_usd: b.usedUsd, reached: b.hit ? true : undefined } : undefined;
export function findAgent(list: McpAgent[], key: unknown): McpAgent {
  const k = String(key ?? "").trim();
  if (!k) throw new McpToolError("agent is missing");
  const byId = list.find(a => a.id === k);
  if (byId) return byId;
  const low = k.toLowerCase();
  const hits = list.filter(a => a.project.toLowerCase() === low);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw new McpToolError(`Several agents work on ${k}: ${hits.map(a => a.id + " (" + (a.title || a.kind) + ")").join(", ")}. Use the id.`);
  throw new McpToolError(`No agent ${k}. Call list_agents.`);
}

const MAX_TEXT = 1500;
const SAFE_VALUE = /^[A-Za-z0-9][\w.:\/@-]{0,99}$/;
const BRANCH = /^[A-Za-z0-9._\/-]{1,100}$/;
const low = (x: unknown) => String(x ?? "").trim().toLowerCase();
const listOf = (xs: string[]) => xs.length ? xs.join(", ") : "none";

// Modell per ID oder Name, Groß/klein egal; "opus" trifft auch "Opus 5.5"
function matchModel(models: McpModel[], want: string): McpModel | undefined {
  const w = low(want);
  return models.find(m => m.id.toLowerCase() === w) || models.find(m => m.name.toLowerCase() === w) ||
    (() => { const h = models.filter(m => m.name.toLowerCase().split(/\s+/)[0] === w); return h.length === 1 ? h[0] : undefined; })();
}

// Startoptionen gegen die Möglichkeiten der Agent-Art prüfen; Fehler nennen die erlaubten Werte
export function checkStart(ko: McpKindOptions | undefined, kind: string, args: any, project: McpProject): Omit<McpStart, "project" | "kind" | "prompt" | "origin"> {
  const k = pubKind(kind), out: Omit<McpStart, "project" | "kind" | "prompt" | "origin"> = {};
  const models = ko?.models || [];
  let m: McpModel | undefined;
  if (String(args.model ?? "").trim()) {
    const want = String(args.model).trim();
    if (models.length) {
      m = matchModel(models, want);
      if (!m) throw new McpToolError(`Unknown model ${want} for ${k}. Models: ${listOf(models.map(x => x.id + (x.name && x.name !== x.id ? " (" + x.name + ")" : "")))}`);
      out.model = m.id;
    } else if (SAFE_VALUE.test(want)) out.model = want;
    else throw new McpToolError(`Invalid model ${want}`);
  }
  if (String(args.effort ?? "").trim()) {
    const want = low(args.effort);
    const base = m || models.find(x => x.id === ko?.model) || models[0];
    if (base) {
      if (!base.efforts.length) throw new McpToolError(`Model ${base.id} of ${k} has no effort levels`);
      const e = base.efforts.find(x => x.toLowerCase() === want);
      if (!e) throw new McpToolError(`Effort ${want} is not available for ${base.id}. Efforts: ${listOf(base.efforts)}`);
      out.effort = e;
    } else if (SAFE_VALUE.test(want)) out.effort = want;
    else throw new McpToolError(`Invalid effort ${want}`);
  }
  if (String(args.mode ?? "").trim()) {
    const want = low(args.mode), modes = ko?.modes || [];
    if (!modes.length) throw new McpToolError(`${k} has no permission modes at start`);
    const md = modes.find(x => x.id.toLowerCase() === want);
    if (!md) throw new McpToolError(`Unknown mode ${want} for ${k}. Modes: ${listOf(modes.map(x => x.id))}`);
    out.mode = md.id;
  }
  const title = String(args.title ?? "").trim();
  if (title) {
    if (!ko?.title) throw new McpToolError(`title works only for claude and codex, not for ${k}`);
    if (title.length > 80) throw new McpToolError("title is too long (max 80 characters)");
    out.title = title;
  }
  const branch = String(args.branch ?? "").trim();
  if (branch) {
    if (!BRANCH.test(branch) || branch.startsWith("-") || branch.includes("..")) throw new McpToolError("Invalid branch name: letters, digits, dot, slash, dash and underscore, at most 100 characters");
    if (!project.git) throw new McpToolError(`Project ${project.name} is not a git repository; a branch needs one (create_project with git_init or clone_url makes one)`);
    out.branch = branch;
  }
  // Kostendeckel: 0 = ausdrücklich keiner, auch wenn in den Einstellungen einer steht
  if (args.cost_limit_usd !== undefined && args.cost_limit_usd !== null) {
    const n = args.cost_limit_usd;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) throw new McpToolError("cost_limit_usd must be a number of US dollars, 0 for no limit");
    if (n > 0 && kind !== "claude") throw new McpToolError(`cost_limit_usd works only for claude, there are no costs for ${k}`);
    try { out.costLimit = n === 0 ? 0 : parseUsd(n); } catch { throw new McpToolError("cost_limit_usd must be 0 (no limit) or between 0.01 and 10000"); }
  }
  return out;
}
// Gemeinsame Prüfung vor jedem Start (start_agent und der Leitagent): Projekt, Art, Auftrag, autonomous, Optionen.
// Wirft McpToolError mit den erlaubten Werten; startet nichts und kennt weder after_pr noch die Obergrenze.
export type ResolvedStart = { project: McpProject; kind: string; prompt: string; auto: boolean; opts: Omit<McpStart, "project" | "kind" | "prompt" | "origin"> };
export function resolveStart(d: Pick<McpDeps, "projects" | "kinds" | "options" | "now">, args: any): ResolvedStart {
  const ps = d.projects();
  const vis = ps.filter(p => !p.main && !p.archived);
  const names = () => vis.length ? vis.map(p => p.name).slice(0, 60).join(", ") + (vis.length > 60 ? ", …" : "") : "none";
  const key = String(args.project ?? "").trim();
  if (!key) throw new McpToolError(`project is missing. Projects: ${names()}`);
  const p = ps.find(x => x.name === key) || (() => { const h = ps.filter(x => x.name.toLowerCase() === key.toLowerCase()); return h.length === 1 ? h[0] : undefined; })();
  if (!p) throw new McpToolError(`Unknown project ${key}. Projects: ${names()}`);
  const set = d.kinds(), valid = set.map(pubKind).join(", ");
  const want = String(args.kind ?? "").trim().toLowerCase() || "claude";
  const kind = KIND_IN[want];
  if (!kind) throw new McpToolError(`Unknown kind ${want}. Kinds set up on this server: ${valid}`);
  if (!set.includes(kind)) throw new McpToolError(`${pubKind(kind)} is not set up on this server. Kinds set up: ${valid}`);
  const prompt = String(args.prompt ?? "").trim();
  if (prompt.length > 8000) throw new McpToolError("prompt is too long (max 8000 characters)");
  if (args.notify !== undefined && typeof args.notify !== "boolean") throw new McpToolError("notify must be true or false");
  if (args.autonomous !== undefined && args.autonomous !== null && typeof args.autonomous !== "boolean") throw new McpToolError("autonomous must be true or false");
  const auto = args.autonomous === true;
  if (auto) {
    if (!prompt) throw new McpToolError("autonomous needs prompt: the task the agent should carry through to a merged pull request");
    if (!p.git) throw new McpToolError(`Project ${p.name} is not a git repository; autonomous mode works with pull requests`);
    if (kind === "claude" && String(args.mode ?? "").trim() && low(args.mode) !== "auto") throw new McpToolError("autonomous runs Claude in mode auto; leave mode out");
    if (!String(args.branch ?? "").trim()) args = { ...args, branch: autoBranch(String(args.title || prompt), (d.now || Date.now)()) };
  }
  const opts = checkStart(d.options().find(o => o.kind === kind), kind, args, p);
  return { project: p, kind, prompt, auto, opts };
}
// Branch für einen autonomen Start ohne eigenen: auto/<erste Wörter>-<Zeit>, nur Kleinbuchstaben, Ziffern und Bindestrich
export function autoBranch(text: string, now: number): string {
  const ascii = text.toLowerCase().replace(/[äöüß]/g, c => ({ ä: "ae", ö: "oe", ü: "ue", ß: "ss" } as Record<string, string>)[c]).normalize("NFKD").replace(/[^a-z0-9\s-]/g, " ");
  const words = ascii.split(/[\s-]+/).filter(w => w.length > 1).slice(0, 4).join("-").slice(0, 32).replace(/-+$/, "");
  return "auto/" + (words ? words + "-" : "") + now.toString(36).slice(-5);
}
// Zeitangabe der Suche: Datum, Zeitpunkt oder relativ (24h, 7d, 2w, today, yesterday); ein Datum allein bei until bis Tagesende
export function parseWhen(v: unknown, end: boolean, now: number, field = end ? "until" : "since"): number | undefined {
  const s = low(v);
  if (!s) return undefined;
  const day = (offset: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d.getTime(); };
  if (s === "today" || s === "yesterday") { const a = day(s === "today" ? 0 : -1); return end ? a + 864e5 - 1 : a; }
  const rel = /^(\d{1,4})\s*(h|d|w)$/.exec(s);
  if (rel) return now - Number(rel[1]) * { h: 36e5, d: 864e5, w: 7 * 864e5 }[rel[2] as "h" | "d" | "w"];
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const a = Date.parse(s + "T00:00:00"); if (Number.isFinite(a)) return end ? a + 864e5 - 1 : a; }
  else if (/^\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}/.test(s)) { const a = Date.parse(String(v).trim().replace(" ", "T")); if (Number.isFinite(a)) return a; }
  throw new McpToolError(`Invalid ${field}: use a date like 2026-12-01, a time like 2026-12-01T14:00, or 24h, 7d, 2w, today, yesterday`);
}

export type SearchPage = { opts: SearchOpts; limit: number; offset: number };
// Argumente von search prüfen und in Suchoptionen übersetzen; Fehler nennen, was geht
export function searchArgs(args: any, agents: McpAgent[], projects: McpProject[], now: number): SearchPage {
  let terms: string[];
  try { terms = parseTerms(args.query); } catch (e) { throw new McpToolError(e instanceof SearchArgError ? e.message : "Invalid query"); }
  let scope = (low(args.scope) || "all") as SearchScope;
  if (!SEARCH_SCOPES.includes(scope)) throw new McpToolError(`Unknown scope ${scope}. Scopes: ${SEARCH_SCOPES.join(", ")}`);
  const opts: SearchOpts = { terms, scope };
  const key = String(args.project ?? "").trim();
  if (key) {
    const p = projects.find(x => x.name.toLowerCase() === key.toLowerCase());
    if (!p) throw new McpToolError(`Unknown project ${key}. Call list_projects.`);
    opts.project = p.name;
  }
  const chatOnly: string[] = [];
  if (String(args.agent ?? "").trim()) {
    const a = findAgent(agents, args.agent);
    if (!a.session) throw new McpToolError(`${a.project} (${a.id}) has no chat yet`);
    opts.session = a.session; opts.kinds = [a.kind]; chatOnly.push("agent");
  }
  const kind = low(args.kind);
  if (kind) {
    const k = KIND_IN[kind];
    if (!k) throw new McpToolError(`Unknown kind ${kind}. Kinds: claude, codex, antigravity, opencode`);
    if (opts.kinds && !opts.kinds.includes(k)) throw new McpToolError(`The agent is not of kind ${kind}`);
    opts.kinds = [k]; chatOnly.push("kind");
  }
  const ft: string = Array.isArray(args.file_type) ? args.file_type.map(String).join(",") : String(args.file_type ?? "");
  const exts: string[] = [...new Set(ft.split(/[\s,;]+/).map((x: string) => x.trim().replace(/^\*?\./, "").toLowerCase()).filter(Boolean))];
  if (exts.some(e => !/^[a-z0-9_+-]{1,15}$/.test(e))) throw new McpToolError("Invalid file_type: extensions like ts, md or tsx, comma separated");
  if (exts.length > 10) throw new McpToolError("file_type: at most 10 extensions");
  if (exts.length) opts.exts = exts;
  if (chatOnly.length && exts.length) throw new McpToolError(`${chatOnly.join(" and ")} filter chats, file_type filters files; use one of them`);
  if (scope === "all") scope = chatOnly.length ? "chats" : exts.length ? "files" : "all";
  else if (chatOnly.length && scope !== "chats") throw new McpToolError(`${chatOnly.join(" and ")} only work with scope chats`);
  else if (exts.length && scope !== "files") throw new McpToolError("file_type only works with scope files");
  opts.scope = scope;
  const since = parseWhen(args.since, false, now), until = parseWhen(args.until, true, now);
  if (since !== undefined) opts.since = since;
  if (until !== undefined) opts.until = until;
  if (since !== undefined && until !== undefined && since > until) throw new McpToolError("since is after until");
  const limit = Math.min(50, Math.max(1, Math.floor(Number(args.limit) || 10)));
  const offset = Math.min(1000, Math.max(0, Math.floor(Number(args.offset) || 0)));
  return { opts, limit, offset };
}

// PR-Angabe von after_pr; "#12" braucht das Repository des Projekts bzw. Agents. Prüft gleich bei GitHub: geschlossen oder
// unlesbar ist ein Fehler, schon gemergt heißt sofort ausführen (null)
async function afterPr(d: McpDeps, v: unknown, where: { project?: string; agent?: string }): Promise<PrRef | null> {
  const bare = /^#?\d+$/.test(String(v ?? "").trim());
  let pr: PrRef;
  try { pr = parsePrRef(v, bare ? await d.ghRepo(where) : null); } catch (e) { throw new McpToolError(e instanceof PrRefError ? e.message : "Invalid after_pr"); }
  const st = await d.prState(pr);
  if (st === "closed") throw new McpToolError(`Pull request ${prTag(pr)} is closed without merge; nothing was scheduled.`);
  if (st === "unknown") throw new McpToolError(`Could not read pull request ${prTag(pr)} on GitHub (does it exist, is gh logged in?). Nothing was scheduled.`);
  if (st === "merged") return null;
  if (d.scheduled().length >= AFTER_MAX) throw new McpToolError(`At most ${AFTER_MAX} scheduled actions; cancel one first (list_scheduled).`);
  return pr;
}

const iso = (t?: number) => t ? new Date(t).toISOString() : undefined;
function hitOut(h: SearchHit) {
  if (h.type === "project") return { type: "project", project: h.name, path: h.path, running_agents: h.agents };
  if (h.type === "chat") return {
    type: "chat", project: h.project, kind: pubKind(h.kind), agent: h.agent, state: h.agent ? "running" : "ended", session: h.session,
    last_match_at: iso(h.last), matching_messages: h.count, matches: h.matches.map(m => ({ role: m.role, at: iso(m.at), text: m.snippet })),
  };
  return { type: "file", project: h.project, file: h.path, modified: iso(h.mtime), size: h.size, matching_lines: h.count, matches: h.matches };
}

const clip = (s: string, n = MAX_TEXT) => (s.length > n ? s.slice(0, n) + " …" : s);
// Ende eines Bildschirms für pending_questions: die letzten Zeilen mit Text, lange zeichenketten wie Schlüssel oder Codes ausgeblendet
export function screenTail(screen: string, lines = 15, max = 1200): string {
  const rows = screen.split("\n").map(l => l.replace(/\s+$/, "")).filter(l => l.trim() && !/^[\s─━-]+$/.test(l));
  const out = rows.slice(-lines).join("\n").replace(/[A-Za-z0-9_+/=-]{32,}/g, "[…]");
  return out.length > max ? "… " + out.slice(-max) : out;
}

// Antwort von agent_diff: Zahlen knapp, Dateien höchstens 60 je Liste
const KIND_EN: Record<string, string> = { neu: "added", "geändert": "modified", "gelöscht": "deleted", umbenannt: "renamed", konflikt: "conflict", unverfolgt: "untracked" };
function filesOut(fs: DiffFile[]) {
  return fs.slice(0, 60).map(f => ({ path: f.path, status: f.status ? KIND_EN[f.status] || f.status : undefined, added: f.added, removed: f.removed, binary: f.binary || undefined, content_hidden: f.hidden || undefined }));
}
export function diffOut(a: McpAgent, r: AgentDiff): string {
  if (!r.repo) return `${a.project} (${a.id}) does not work in a git repository.`;
  const sum = (fs: DiffFile[]) => ({ files: fs.length, added: fs.reduce((s, f) => s + (f.added || 0), 0), removed: fs.reduce((s, f) => s + (f.removed || 0), 0) });
  return JSON.stringify({
    agent: a.id, project: a.project, folder: r.root, branch: r.branch ?? "(detached)", upstream: r.upstream ?? undefined,
    ahead: r.upstream ? r.ahead : undefined, behind: r.upstream ? r.behind : undefined,
    pull_request: r.pr ? { number: r.pr.number, title: r.pr.title, url: r.pr.url, state: r.pr.state, draft: r.pr.draft || undefined,
      checks: r.pr.checks.length ? { ok: r.pr.checks.filter(c => c.state === "ok").length, failed: r.pr.checks.filter(c => c.state === "fail").map(c => c.name), running: r.pr.checks.filter(c => c.state === "run").length } : undefined } : undefined,
    uncommitted: r.changes.length ? { ...sum(r.changes), list: filesOut(r.changes), more: r.changes.length > 60 ? r.changes.length - 60 : undefined } : "clean",
    branch_vs_base: r.base ? { base: r.base, commits: r.commits, ...sum(r.branchFiles), list: filesOut(r.branchFiles), more: r.branchFiles.length > 60 ? r.branchFiles.length - 60 : undefined } : undefined,
    patch_of: r.patchOf ?? undefined, patch: r.patch || undefined,
    patch_truncated: r.truncated || undefined, patch_omitted_files: r.omitted.length ? r.omitted.slice(0, 30) : undefined,
  });
}

// wait_for_agent: Abfrage alle 2 s; ohne SSE höchstens 90 s, weil Cloudflare eine Antwort nach 100 s ohne Daten abbricht
export const WAIT_DEFAULT = 180, WAIT_MAX = 300, WAIT_MAX_JSON = 90;
const WAIT_MIN = 10, POLL_MS = 2000;
// Nach send_message ist der Agent oft noch kurz nicht "working": so lange gilt er als beschäftigt
const SEND_GRACE_MS = 30_000;
const lastSend = new Map<string, number>();
function noteSend(id: string, at: number) {
  for (const [k, t] of lastSend) if (at - t > SEND_GRACE_MS) lastSend.delete(k);
  lastSend.set(id, at);
}
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>(res => {
  if (signal?.aborted) return res();
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal?.removeEventListener("abort", done); res(); }
  signal?.addEventListener("abort", done);
});

// send_message mit force oder cancel: Ergebnis als JSON mit eindeutigem result und Hinweis für das aufrufende Modell
async function urgentReply(d: McpDeps, a: McpAgent, mode: UrgentMode, text: string, dropQueued: boolean): Promise<string> {
  if (a.waiting) throw new McpToolError(`${a.project} waits for the user (a question or tool approval) and is not working, so there is nothing to interrupt. Read it with pending_questions and answer or reject it first (answer_question after a clear yes, or in the app), then send the message.`);
  const r = await d.urgent(a.id, { mode, text: text || undefined, dropQueued });
  if (text && r.result !== "duplicate") noteSend(a.id, (d.now || Date.now)());
  if (r.result !== "duplicate") d.log(mode, a, text ? clip(text, 300) : "(ohne Nachricht)");
  const n = r.dropped.length;
  const notes: string[] = [{
    sent: `${a.project} was not working, so nothing was interrupted; the message was sent as its next input.`,
    interrupted_and_sent: `The current step of ${a.project} was interrupted and the message was sent as its next input. The interrupted step may be incomplete.`,
    cancelled: `The current step of ${a.project} was interrupted. The interrupted step may be incomplete.`,
    nothing_to_cancel: `${a.project} was not working; nothing was interrupted.`,
    duplicate: `The same message was sent to ${a.project} a moment ago; it was not sent again.`,
  }[r.result]];
  if (r.cleared) notes.push("The agent had put the interrupted message back into its input field; it was removed there so it does not mix with the next input.");
  if (n) notes.push(`${n} queued message${n === 1 ? " was" : "s were"} dropped and will not be sent; tell the user (texts in dropped_messages).`);
  if (r.queued) notes.push(mode === "cancel" && !text && r.interrupted
    ? `${r.queued} queued message${r.queued === 1 ? "" : "s"} kept; the next one is delivered now, so the agent continues with it.`
    : `${r.queued} queued message${r.queued === 1 ? "" : "s"} kept; they follow when the agent is free.`);
  else if (r.result === "cancelled") notes.push("The agent is idle now.");
  return JSON.stringify({
    agent: a.id, project: a.project, kind: pubKind(a.kind), mode, result: r.result, interrupted: r.interrupted,
    dropped_queued: n, dropped_messages: n ? r.dropped.map(x => ({ text: clip(x.text, 500), ...(x.at ? { scheduled_for: new Date(x.at).toISOString() } : {}) })) : undefined,
    queued_remaining: r.queued, cleared_input: r.cleared ? clip(r.cleared, 500) : undefined,
    note: notes.join(" "),
  });
}

async function waitForAgent(d: McpDeps, a: McpAgent, args: any, ctx: McpCtx): Promise<string> {
  const now = d.now || Date.now, sleep = d.sleep || pause;
  const cap = ctx.maxWait ?? WAIT_MAX;
  const timeout = Math.min(cap, Math.max(WAIT_MIN, Math.floor(Number(args.timeout_seconds) || WAIT_DEFAULT)));
  const limit = Math.min(30, Math.max(1, Math.floor(Number(args.limit) || 5)));
  const t0 = now(), end = t0 + timeout * 1000;
  let cur: McpAgent | undefined = a, result: "finished" | "question" | "timeout" | "ended" = "timeout";
  // Erst nach gesehener Arbeit zählt ein ruhiger Stand nur, wenn er zwei Abfragen hält (kein Flackern zwischen zwei Schritten)
  let seenBusy = false, quiet = 0;
  for (;;) {
    cur = d.agents().find(x => x.id === a.id);
    if (!cur) { result = "ended"; break; }
    if (cur.waiting) { result = "question"; break; }
    const working = cur.status === "working";
    const busy = working || (cur.queued || 0) > 0 || (!seenBusy && now() - (lastSend.get(a.id) ?? -Infinity) < SEND_GRACE_MS);
    if (working) seenBusy = true;
    if (busy) quiet = 0;
    else if (!seenBusy || ++quiet >= 2) { result = "finished"; break; }
    if (ctx.signal?.aborted || now() >= end) break;
    ctx.progress?.(Math.round((now() - t0) / 1000), timeout, `${a.project}: ${cur.status}`);
    await sleep(Math.min(POLL_MS, end - now()), ctx.signal);
  }
  const msgs = result === "ended" ? [] : await d.chat(a.id, limit);
  const q = result === "question" ? await d.dialog(a.id) : null;
  const note = {
    finished: "The agent has finished its turn. Tell the user what it answered.",
    question: q ? "The agent waits for the user. Read the question and the options to the user; answer with answer_question only after a clear yes." : "The agent waits for the user, but the question could not be read. The user can answer it in the app.",
    timeout: `The agent is still working after ${Math.round((now() - t0) / 1000)} s. Tell the user; call wait_for_agent again to keep waiting.`,
    ended: "The agent is no longer running.",
  }[result];
  return JSON.stringify({
    agent: a.id, project: a.project, kind: pubKind(a.kind), result, status: cur ? cur.status : "ended",
    waited_seconds: Math.round((now() - t0) / 1000),
    messages: msgs.map((m, i) => ({ role: m.role, text: clip(m.text, i === msgs.length - 1 ? 4000 : MAX_TEXT), at: m.at })),
    question: q ? { question: clip(q.question), options: q.options, hash: q.hash, note: q.unsupported } : undefined,
    note,
  });
}

// Einstellungen der App (mcpsettings.ts): Fehler der Prüfung (SettingsArgError) gehen als Meldung an das Modell zurück
async function settingsTool(d: McpDeps, name: string, args: any): Promise<string> {
  const api = d.settings;
  if (!api) throw new McpToolError("Settings are not available on this server");
  try {
    if (name === "list_settings") return await listSettings(api, args.section);
    if (name === "get_setting") return await getSetting(api, args.key);
    if (args.dry_run !== undefined && args.dry_run !== null && typeof args.dry_run !== "boolean") throw new McpToolError("dry_run must be true or false");
    const dry = args.dry_run === true;
    const r = await setSettings(api, args.settings, dry, detail => d.log("settings", { id: "", project: "", kind: "", status: "", title: "", waiting: false }, clip(detail, 600)));
    const note = dry ? (r.applied.length ? "Nothing saved yet. Tell the user these changes and save with the same settings and dry_run false after a clear yes." : "Nothing would change.")
      : r.failed.length ? "Some settings were not saved, see failed. Tell the user." : r.applied.length ? "Saved." : "Nothing changed.";
    return JSON.stringify({ dry_run: dry || undefined, [dry ? "would_change" : "changed"]: r.applied, unchanged: r.unchanged.length ? r.unchanged : undefined,
      failed: r.failed.length ? r.failed : undefined, notes: r.notes.length ? r.notes : undefined, note });
  } catch (e: any) {
    if (e instanceof SettingsArgError) throw new McpToolError(e.message);
    throw e;
  }
}

// Geplante Aufträge der App (mcpjobs.ts): gleiche Prüfung wie in der App; ihre Fehler (JobError) gehen übersetzt zurück
async function scheduleTool(d: McpDeps, name: string, args: any): Promise<string> {
  const j = d.jobs;
  if (!j) throw new McpToolError("Schedules are not available on this server");
  const now = (d.now || Date.now)(), root = j.root();
  const out = (v: McpJobView, full = false) => scheduleOut(v, { root, now, full });
  const fresh = (id: string) => j.list().find(x => x.id === id);
  // Für das Protokoll der App: Projekt (oder Ordner) des Auftrags
  const who = (s: { cwd: string; name: string }): McpAgent => ({ id: "", project: where(s.cwd, root).project || s.cwd.split("/").pop() || s.name, kind: "", status: "", title: "", waiting: false });
  const noRun = "Schedules need Claude Code, Codex, Antigravity or opencode on the server";
  const opts = (partial: boolean) => ({ partial, projects: d.projects(), root, engines: j.engines(), telegram: j.telegram(), whatsapp: j.whatsapp?.() });
  const has = (k: string) => args[k] !== undefined && args[k] !== null;
  try {
    switch (name) {
      case "list_schedules": {
        const all = j.list();
        if (has("id")) {
          const v = findSchedule(all, args.id);
          const n = Math.min(20, Math.max(0, Math.floor(has("runs") ? Number(args.runs) || 0 : 5)));
          return JSON.stringify({ time_zone: timeZone(), now: localIso(now), schedule: out(v, true), runs: n ? j.runs(v.id).slice(0, n).map(runOut) : undefined });
        }
        if (!all.length) return "No timed schedules yet. " + (j.canRun() ? "create_schedule makes one." : noRun + ".");
        return JSON.stringify({ time_zone: timeZone(), now: localIso(now), schedules: all.map(v => out(v)), note: j.canRun() ? undefined : noRun + "; they do not run now." });
      }
      case "create_schedule": {
        if (!j.canRun()) throw new McpToolError(noRun);
        const { body, warnings } = scheduleBody(args, opts(false));
        const s = j.save(body);
        d.log("job", who(s), "„" + s.name + "“ angelegt (" + s.cron + ")");
        const v = fresh(s.id);
        return JSON.stringify({ created: s.id, schedule: v ? out(v, true) : undefined, warnings: warnings.length ? warnings : undefined,
          note: s.enabled ? "Active: it runs at next_run. run_schedule_now runs it once right away." : "Created paused: resume_schedule activates it." });
      }
      case "update_schedule": {
        const v0 = findSchedule(j.list(), args.id);
        if (has("enabled")) throw new McpToolError("Use pause_schedule or resume_schedule to switch a schedule off or on");
        const changed = MUTABLE.filter(has);
        if (!changed.length) throw new McpToolError("Nothing to change. Fields: " + MUTABLE.join(", "));
        const { body, warnings } = scheduleBody(args, opts(true));
        const s = j.save(body, v0.id);
        d.log("job", who(s), "„" + s.name + "“ geändert: " + changed.join(", "));
        const v = fresh(s.id);
        return JSON.stringify({ updated: s.id, changed, schedule: v ? out(v, true) : undefined, warnings: warnings.length ? warnings : undefined });
      }
      case "pause_schedule":
      case "resume_schedule": {
        const on = name === "resume_schedule";
        const v0 = findSchedule(j.list(), args.id);
        if (!!v0.enabled === on) return JSON.stringify({ id: v0.id, name: v0.name, note: on ? "Already active." : "Already paused.", schedule: out(v0) });
        const s = j.save({ enabled: on }, v0.id);
        d.log("job", who(s), "„" + s.name + "“ " + (on ? "fortgesetzt" : "pausiert"));
        const v = fresh(s.id);
        return JSON.stringify({ id: s.id, name: s.name, status: on ? "active" : "paused", next_run: v?.next ? localIso(v.next) : null,
          note: on ? "Runs again from next_run on; times missed while paused are not made up." : "Does not run until resume_schedule." + (v0.running ? " The run in progress continues." : "") });
      }
      case "delete_schedule": {
        const v0 = findSchedule(j.list(), args.id);
        j.remove(v0.id);
        d.log("job", who(v0), "„" + v0.name + "“ gelöscht");
        return JSON.stringify({ deleted: v0.id, name: v0.name, was: out(v0, true), note: "Deleted for good, with its run history in the app." + (v0.running ? " The run in progress still finishes and delivers its result." : "") });
      }
      case "run_schedule_now": {
        if (!j.canRun()) throw new McpToolError(noRun);
        const v0 = findSchedule(j.list(), args.id);
        if (v0.running) throw new McpToolError(`${v0.name} is already running since ${localIso(v0.running)}. list_schedules with its id shows the result when done.`);
        j.run(v0.id);
        d.log("job", who(v0), "„" + v0.name + "“ jetzt ausgeführt");
        return JSON.stringify({ started: v0.id, name: v0.name, kind: out(v0).kind, paused: !v0.enabled || undefined,
          note: "Runs in the background now (up to 30 minutes). The result is delivered like a scheduled run (push" + (v0.telegram && j.telegram().on !== false ? ", Telegram" : "") + (v0.whatsapp && j.whatsapp?.().on ? ", WhatsApp" : "") + (v0.email ? ", e-mail" : "") + "); list_schedules with id " + v0.id + " shows it as last_run when done." });
      }
    }
  } catch (e) {
    if (e instanceof ScheduleArgError) throw new McpToolError(e.message);
    if (e instanceof JobError) throw new McpToolError((name === "run_schedule_now" ? "Not started: " : name === "list_schedules" ? "" : "Not saved: ") + jobErrorText(e.message));
    throw e;
  }
  throw new McpToolError("Unknown tool " + name);
}

// Modell eines laufenden Agents für die Ausgabe; ein unlesbarer Verlauf lässt die Liste stehen
async function agentModel(d: McpDeps, a: McpAgent) {
  const m = await d.modelOf(a.id).catch(() => null);
  const id = exactModelId(a.kind, m?.model);
  return { model: modelAlias(a.kind, m?.model), model_id: id, model_id_note: id ? undefined : MODEL_ID_UNKNOWN, effort: m?.effort ?? null };
}

// agent_options: genaue ID je Modell. Bei Claude aus der Konfiguration, sonst aus laufenden Sitzungen.
function modelIdFields(kind: string, m: McpModel, seen: Record<string, string>) {
  if (kind !== "claude") return { model_id: m.id };
  if (m.modelId) return { model_id: m.modelId, model_id_source: "config" };
  if (seen[m.id]) return { model_id: seen[m.id], model_id_source: "running_session" };
  return { model_id: null, model_id_note: "Exact version not known: not pinned in Claude Code's settings and no running session uses this model" };
}

async function callTool(d: McpDeps, name: string, args: any, ctx: McpCtx = {}): Promise<string> {
  const mode = d.mode();
  if (!toolsFor(mode).some(t => t.name === name)) throw new McpToolError(mode === "off" ? "MCP access is switched off in the app settings" : `Tool ${name} is not available (app setting: ${mode})`);
  if (d.grant && !d.grant.scopes.includes(toolScope(name))) throw new McpToolError(`Tool ${name} needs the scope ${toolScope(name)}, the token does not have it`);
  const list = d.agents();
  switch (name) {
    case "list_agents":
      if (!list.length) return "No agents are running.";
      return JSON.stringify(await Promise.all(list.map(async a => ({ id: a.id, project: a.project, kind: pubKind(a.kind), status: a.status, title: a.title || undefined, waiting_for_user: a.waiting || undefined, queued: a.queued || undefined, started_via: a.origin || undefined, autonomous: a.autonomous || undefined, cost_limit: costLimitOf(a.budget), ...await agentModel(d, a) }))));
    case "read_chat": {
      const a = findAgent(list, args.agent);
      const limit = Math.min(30, Math.max(1, Math.floor(Number(args.limit) || 8)));
      const msgs = await d.chat(a.id, limit);
      if (!msgs.length) return `No messages yet for ${a.project}.`;
      return JSON.stringify({ agent: a.id, project: a.project, status: a.status, messages: msgs.map(m => ({ role: m.role, text: clip(m.text), at: m.at })) });
    }
    case "list_projects": {
      const ps = d.projects();
      if (!ps.length) return "No projects yet. New projects are created in the app.";
      const all = args.include_archived === true || args.include_archived === "true";
      const mains = ps.filter(p => !p.main);
      const shown = mains.filter(p => all || !p.archived);
      const out = shown.map(p => {
        const wt = ps.filter(w => w.main === p.name && (all || !w.archived));
        return {
          name: p.name, path: p.path, running_agents: p.agents, archived: p.archived || undefined,
          worktrees: wt.length ? wt.map(w => ({ name: w.name, path: w.path, branch: w.branch, running_agents: w.agents, archived: w.archived && !p.archived ? true : undefined })) : undefined,
        };
      });
      const hidden = mains.length - shown.length;
      return JSON.stringify({ projects: out, archived_hidden: hidden || undefined });
    }
    case "agent_options": {
      const want = low(args.kind);
      const all = d.options();
      const sel = want ? all.filter(o => o.kind === (KIND_IN[want] || want)) : all;
      if (want && !sel.length) throw new McpToolError(`Unknown or not set up kind ${want}. Kinds set up: ${listOf(all.map(o => pubKind(o.kind)))}`);
      const claude = sel.some(o => o.kind === "claude") ? list.filter(a => a.kind === "claude") : [];
      const seen = newestPerAlias(await Promise.all(claude.map(a => d.modelOf(a.id).then(m => m.model, () => null))));
      return JSON.stringify(sel.map(o => ({
        kind: pubKind(o.kind), name: o.name, default_model: o.model ?? undefined,
        default_model_id: o.models.filter(m => m.id === o.model).map(m => modelIdFields(o.kind, m, seen).model_id)[0] ?? null,
        models: o.models.slice(0, 80).map(m => ({ id: m.id, name: m.name, ...modelIdFields(o.kind, m, seen), efforts: m.efforts.length ? m.efforts : undefined, default_effort: m.effort ?? undefined, default_effort_source: m.own ? "app_setting" : undefined })),
        modes: o.modes.length ? o.modes : undefined, default_mode: o.mode ?? undefined, title: o.title,
        branch: "any kind: needs a git project",
      })));
    }
    case "search": {
      const { opts, limit, offset } = searchArgs(args, list, d.projects(), Date.now());
      const r = await d.search(opts);
      const total = r.hits.length;
      const head = { query: opts.terms, scope: opts.scope, total };
      if (!total) return JSON.stringify({ ...head, results: [], notes: r.notes.length ? r.notes : undefined, hint: "Nothing found. Try fewer or other words, another scope, or fewer filters." });
      if (offset >= total) return JSON.stringify({ ...head, offset, results: [], hint: `Only ${total} results; use a smaller offset.` });
      return JSON.stringify({
        ...head, offset, results: r.hits.slice(offset, offset + limit).map(hitOut),
        next_offset: offset + limit < total ? offset + limit : undefined, notes: r.notes.length ? r.notes : undefined,
      });
    }
    case "wait_for_agent":
      return waitForAgent(d, findAgent(list, args.agent), args, ctx);
    case "get_usage": {
      const now = (d.now || Date.now)();
      const iso = (t: number) => t ? new Date(t).toISOString() : undefined;
      const w = (x: McpUsageWindow) => x ? { used_percent: x.pct, resets_at: iso(x.resetsAt), resets_in_minutes: x.resetsAt ? Math.max(0, Math.round((x.resetsAt - now) / 60_000)) : undefined } : undefined;
      const all = d.usage();
      if (!all.length) return "No agent kinds are set up.";
      return JSON.stringify(all.map(({ kind, usage: u }) => {
        const k = pubKind(kind);
        if (kind !== "claude" && kind !== "codex") return { kind: k, note: `${k} does not report subscription limits` };
        if (!u || (!u.five && !u.week)) return { kind: k, note: `No usage known yet for ${k}: it is reported once an agent of this kind has worked` + (kind === "claude" ? " and the app setting for the usage display (status line) is on" : "") };
        return { kind: k, five_hour: w(u.five), weekly: w(u.week), updated_at: iso(u.at) };
      }));
    }
    case "agent_summary": {
      const a = findAgent(list, args.agent);
      const s = await d.summary(a.id);
      if (!s.lines.length) return `No messages yet for ${a.project}.`;
      return JSON.stringify({ agent: a.id, project: a.project, status: a.status, summary: s.lines.join("\n"), pr_url: s.pr_url, branch: s.branch || undefined, source: s.source === "ai" ? "ai" : "excerpt" });
    }
    case "agent_diff": {
      const a = findAgent(list, args.agent);
      return diffOut(a, await d.diff(a.id));
    }
    case "usage": {
      const agentKey = String(args.agent ?? "").trim(), projKey = String(args.project ?? "").trim();
      if (agentKey && projKey) throw new McpToolError("Use either agent or project, not both");
      const now = Date.now();
      const scope: UsageScope = {};
      if (agentKey) { const a = findAgent(list, agentKey); scope.agent = { id: a.id, project: a.project, kind: a.kind, session: a.session }; }
      if (projKey) {
        const p = d.projects().find(x => x.name.toLowerCase() === projKey.toLowerCase());
        if (!p) throw new McpToolError(`Unknown project ${projKey}. Call list_projects.`);
        scope.project = p.name;
      }
      scope.since = parseWhen(args.since, false, now) ?? (scope.agent ? undefined : now - 7 * 864e5);
      scope.until = parseWhen(args.until, true, now);
      if (scope.since !== undefined && scope.until !== undefined && scope.since > scope.until) throw new McpToolError("since is after until");
      return JSON.stringify(await d.tokenUsage(scope));
    }
    case "pr_status": {
      const agentKey = String(args.agent ?? "").trim(), projKey = String(args.project ?? "").trim();
      if (agentKey && projKey) throw new McpToolError("Use either agent or project, not both");
      const now = (d.now || Date.now)();
      const since = parseWhen(args.since, false, now) ?? now - 864e5;
      let scope: { project?: string; agent?: string } = {};
      let a: McpAgent | undefined;
      if (agentKey) { a = findAgent(list, agentKey); scope = { agent: a.id }; }
      if (projKey) {
        const p = d.projects().find(x => x.name.toLowerCase() === projKey.toLowerCase());
        if (!p) throw new McpToolError(`Unknown project ${projKey}. Call list_projects.`);
        if (!p.git) throw new McpToolError(`${p.name} is not a git repository`);
        scope = { project: p.name };
      }
      const r = await d.prStatus({ ...scope, since });
      const all = !scope.project && !scope.agent;
      const repos = all ? r.repos.filter(x => x.open.length || x.merged.length) : r.repos;
      const errors = r.repos.filter(x => x.error);
      const head = { scope: scope.project || (a ? a.project + " (" + a.id + ")" : "all projects"), merged_since: new Date(since).toISOString() };
      if (!r.repos.length) return JSON.stringify({ ...head, note: all ? "No project with a GitHub remote found." : "This project has no GitHub remote (origin on github.com)." });
      const mine = a && r.branch ? repos.flatMap(x => x.open.filter(p => p.branch === r.branch).map(p => ({ repo: x.repo, ...p }))) : [];
      const mergedMine = a && r.branch ? repos.flatMap(x => x.merged.filter(p => p.branch === r.branch).map(p => ({ repo: x.repo, ...p }))) : [];
      return JSON.stringify({
        ...head, summary: prSummary(r.repos),
        agent_branch: a ? r.branch ?? null : undefined,
        agent_pull_request: a ? (mine[0] || mergedMine[0] || null) : undefined,
        repos: repos.map(x => ({ ...x, open: x.open.length ? x.open : undefined, merged: x.merged.length ? x.merged : undefined })),
        errors: all && errors.length ? errors.map(x => ({ project: x.project, repo: x.repo, error: x.error })) : undefined,
        note: all ? `${r.repos.length} repositories checked, ${r.repos.length - repos.length} without open or recently merged pull requests are left out.` : undefined,
      });
    }
    case "merge_pr": {
      if (!d.mergePr) throw new McpToolError("Merging is not available on this server");
      const raw = String(args.pr ?? "").trim();
      if (!raw) throw new McpToolError("pr is missing: a pull request URL, owner/repo#12, or #12 with project or agent");
      const agentKey = String(args.agent ?? "").trim(), projKey = String(args.project ?? "").trim();
      if (agentKey && projKey) throw new McpToolError("Use either agent or project, not both");
      const where: { project?: string; agent?: string } = {};
      if (agentKey) where.agent = findAgent(list, agentKey).id;
      if (projKey) {
        const p = d.projects().find(x => x.name.toLowerCase() === projKey.toLowerCase());
        if (!p) throw new McpToolError(`Unknown project ${projKey}. Call list_projects.`);
        where.project = p.name;
      }
      const bare = /^#?\d+$/.test(raw);
      if (bare && !where.project && !where.agent) throw new McpToolError("pr: #" + raw.replace("#", "") + " needs project or agent to know the repository; or give owner/repo#number or the URL");
      let pr: PrRef;
      try { pr = parsePrRef(raw, bare ? await d.ghRepo(where) : null, "pr"); } catch (e) { throw new McpToolError(e instanceof PrRefError ? e.message : "Invalid pr"); }
      const m = low(args.method);
      if (m && !MERGE_METHODS.includes(m as MergeMethod)) throw new McpToolError("method: squash, merge or rebase");
      let r: MergeResult;
      try { r = await d.mergePr(pr, { method: (m || undefined) as MergeMethod | undefined }); }
      catch (e: any) { throw new McpToolError(`Could not merge ${prTag(pr)}: ` + (e?.message ? String(e.message) : "internal error")); }
      if (r.merged && !r.already_merged) d.log("merge", { id: "", project: where.project || "", kind: "", status: "", title: "", waiting: false }, prTag(pr) + (r.title ? " " + r.title : "") + (r.method ? " (" + r.method + ")" : ""));
      const note = r.already_merged ? "Already merged before; nothing was done."
        : r.merged ? "Merged." + (r.release ? " " + r.release.hint : "")
        : "Not merged: " + r.reason;
      return JSON.stringify({ ...r, note });
    }
    case "list_scheduled": {
      const all = d.scheduled();
      if (!all.length) return "Nothing is scheduled.";
      const now = (d.now || Date.now)();
      return JSON.stringify(all.map(it => afterView(it, now)));
    }
    case "cancel_scheduled": {
      const id = String(args.id ?? "").trim();
      if (!id) throw new McpToolError("id is missing");
      const it = d.unschedule(id);
      if (!it) throw new McpToolError(`Nothing scheduled with id ${id}. Call list_scheduled.`);
      d.log("unschedule", { id: it.message?.agent || "", project: it.start?.project || it.message?.project || "", kind: it.start?.kind || "", status: "", title: "", waiting: false }, prTag(it.pr) + (it.start ? ": Start" : ": Nachricht"));
      return JSON.stringify({ cancelled: id, was: afterView(it, (d.now || Date.now)()) });
    }
    case "daily_overview": {
      const now = (d.now || Date.now)();
      const want = low(args.date) || "today";
      if (want !== "today" && want !== "yesterday" && !/^\d{4}-\d{2}-\d{2}$/.test(want)) throw new McpToolError("Invalid date: use today, yesterday or a date like 2026-12-14");
      const from = parseWhen(want, false, now, "date")!, to = parseWhen(want, true, now, "date")! + 1;
      if (from > now) throw new McpToolError("That day has not begun yet");
      const [facts, cost] = await Promise.all([d.dayFacts(), d.tokenUsage({ since: from, until: Math.min(to - 1, now) })]);
      const o = dayOverview(facts, from, to, now);
      const out = (x: any[]) => x.map(e => ({ ...e, kind: pubKind(e.kind) }));
      const day = new Date(from);
      return JSON.stringify({
        date: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`,
        counts: o.counts, started: out(o.started), finished: out(o.finished),
        stuck: now < to ? out(o.stuck) : undefined, working: now < to ? out(o.working) : undefined,
        cost: { total_usd: cost?.total?.cost_usd ?? 0, total_tokens: cost?.total?.tokens ?? 0, by_project: cost?.claude?.by_project?.slice(0, 8), codex_tokens: cost?.codex?.total_tokens },
        notes: ["cost is what the Claude work would cost at API list prices; a subscription does not bill it. Agents started before the app noted their start have no started_at."],
      });
    }
    case "list_settings":
    case "get_setting":
    case "set_settings":
      return settingsTool(d, name, args);
    case "list_agent_mcp_servers":
    case "set_agent_mcp_server":
    case "add_agent_mcp_server":
      if (!d.agentMcp) throw new McpToolError("The agents' MCP servers are not available on this server");
      try { return await agentMcpTool(d.agentMcp, name, args, (project, kind, detail) => d.log("mcpserver", { id: "", project, kind, status: "", title: "", waiting: false }, clip(detail, 600))); }
      catch (e: any) { if (e instanceof AgentMcpArgError) throw new McpToolError(e.message); throw e; }
    case "list_schedules":
    case "create_schedule":
    case "update_schedule":
    case "pause_schedule":
    case "resume_schedule":
    case "delete_schedule":
    case "run_schedule_now":
      return scheduleTool(d, name, args);
    case "pending_questions": {
      const waiting = await Promise.all(list.filter(a => a.waiting).map(async a => ({ a, q: await d.dialog(a.id) })));
      if (!waiting.length) return "No agent is waiting for an answer.";
      // Wartet laut herdr, aber die App erkennt die Abfrage nicht (unbekannter Startdialog, Anmeldung, Update): trotzdem nennen,
      // mit dem Ende des Bildschirms, damit klar ist, worauf er wartet. Beantworten geht dann nur in der App.
      return JSON.stringify(await Promise.all(waiting.map(async ({ a, q }) => q
        ? { agent: a.id, project: a.project, kind: pubKind(a.kind), question: clip(q.question), options: q.options, hash: q.hash, note: q.unsupported }
        : { agent: a.id, project: a.project, kind: pubKind(a.kind), question: null, screen: screenTail(await d.screen?.(a.id).catch(() => "") ?? "") || undefined,
            note: "The agent waits for input in its terminal, but the app does not recognize the prompt, so answer_question cannot answer it. Tell the user what the screen shows; they answer it in the app." })));
    }
    case "send_message": {
      const a = findAgent(list, args.agent);
      const text = String(args.text ?? "").trim();
      const mode = args.mode === undefined || args.mode === null || args.mode === "" ? "queue" : String(args.mode);
      if (mode !== "queue" && mode !== "force" && mode !== "cancel") throw new McpToolError(`Unknown mode ${mode}. Use queue, force or cancel.`);
      if (!text && mode !== "cancel") throw new McpToolError("text is missing");
      if (text.length > 8000) throw new McpToolError("text is too long (max 8000 characters)");
      if (args.drop_queued !== undefined && typeof args.drop_queued !== "boolean") throw new McpToolError("drop_queued must be true or false");
      const after = String(args.after_pr ?? "").trim();
      if (after && mode !== "queue") throw new McpToolError("after_pr works only with mode queue");
      if (args.notify !== undefined && typeof args.notify !== "boolean") throw new McpToolError("notify must be true or false");
      if (args.notify && mode === "cancel") throw new McpToolError("notify works with mode queue or force");
      if (mode !== "queue") { const out = await urgentReply(d, a, mode, text, args.drop_queued ?? mode === "cancel"); if (args.notify) d.watch(a.id); return out; }
      if (args.drop_queued) throw new McpToolError("drop_queued needs mode force or cancel");
      if (after) {
        const pr = await afterPr(d, after, { agent: a.id });
        if (pr) {
          const it = d.schedule({ pr, message: { agent: a.id, session: a.session, project: a.project, text, notify: args.notify || undefined } });
          d.log("schedule", a, "Nachricht nach " + prTag(pr) + ": " + clip(text, 300));
          return JSON.stringify({ scheduled: it.id, waits_for: prTag(pr), action: "send_message", agent: a.id, project: a.project,
            note: "The pull request is still open. The message is sent once it is merged (checked every minute), as long as the agent still runs. list_scheduled shows it, cancel_scheduled drops it." });
        }
      }
      const r = await d.send(a.id, text);
      noteSend(a.id, (d.now || Date.now)());
      if (args.notify) d.watch(a.id);
      d.log("send", a, clip(text, 300));
      const pre = after ? "The pull request was already merged. " : "";
      return pre + (r === "queued" ? `${a.project} is busy, the message is queued and will be sent when it is free.` : `Sent to ${a.project}.`);
    }
    case "merge_queued_messages": {
      const a = findAgent(list, args.agent);
      if (!d.mergeQueue) throw new McpToolError("Merging queued messages is not available on this server");
      const action = String(args.action ?? "") || "draft", mergeId = String(args.merge_id ?? "").trim();
      if (action !== "draft" && action !== "apply" && action !== "cancel") throw new McpToolError(`Unknown action ${action}. Use draft, apply or cancel.`);
      if (action === "draft") {
        if (mergeId || args.text !== undefined) throw new McpToolError("merge_id and text belong to action apply");
        const kind = low(args.kind);
        if (kind && !KIND_IN[kind]) throw new McpToolError(`Unknown kind ${kind}. Kinds: claude, codex, antigravity, opencode`);
        const r = await d.mergeQueue(a.id, { action, engine: KIND_IN[kind], model: String(args.model ?? "").trim() || undefined }) as RemoteDraft;
        return JSON.stringify({
          agent: a.id, project: a.project, merge_id: r.mergeId, draft: r.text,
          messages: r.messages.map(m => ({ text: clip(m.text), ...(m.at ? { scheduled_for: new Date(m.at).toISOString() } : {}) })),
          missing_refs: r.missing.length ? r.missing : undefined, kept_separate: r.separate || undefined, held_until: new Date((d.now || Date.now)() + r.holdMs).toISOString(),
          note: "Nothing is replaced yet; the queue of this agent is on hold until held_until. Read the draft to the user and ask, then call apply (with text for changes) or cancel."
            + (r.missing.length ? " missing_refs lists links or paths of the originals that the draft lacks; tell the user." : ""),
        });
      }
      if (!mergeId) throw new McpToolError("merge_id is missing. Call action draft first.");
      if (action === "cancel") {
        await d.mergeQueue(a.id, { action, mergeId });
        return JSON.stringify({ agent: a.id, project: a.project, result: "cancelled", note: "The queue is unchanged and continues." });
      }
      const text = args.text === undefined || args.text === null ? undefined : String(args.text).trim();
      if (text === "") throw new McpToolError("text is empty. Leave it out to use the draft.");
      if (text && text.length > 20000) throw new McpToolError("text is too long (max 20000 characters)");
      const r = await d.mergeQueue(a.id, { action, mergeId, text }) as { text: string };
      noteSend(a.id, (d.now || Date.now)());
      d.log("queuemerge", a, clip(r.text, 300));
      return JSON.stringify({ agent: a.id, project: a.project, result: "merged", message: r.text, note: "The originals are replaced. The message goes out as soon as the agent is free." });
    }
    case "answer_question": {
      const a = findAgent(list, args.agent);
      const q = a.waiting ? await d.dialog(a.id) : null;
      if (!q) throw new McpToolError(`${a.project} is not waiting for an answer.`);
      if (q.unsupported) throw new McpToolError(q.unsupported);
      const hash = String(args.hash ?? "");
      if (hash !== q.hash) throw new McpToolError("The question changed meanwhile. Call pending_questions again and confirm with the user.");
      const n = Math.floor(Number(args.option));
      const opt = q.options.find(o => o.n === n);
      if (!opt) throw new McpToolError(`Option ${args.option} does not exist. Options: ${q.options.map(o => o.n + " " + o.label).join(", ")}`);
      await d.answer(a.id, n, hash);
      d.log("answer", a, opt.label);
      return `Answered ${a.project}: ${opt.label}.`;
    }
    case "start_agent": {
      const { project: p, kind, prompt, auto, opts } = resolveStart(d, args);
      let already = "";
      if (String(args.after_pr ?? "").trim()) {
        const pr = await afterPr(d, args.after_pr, { project: p.name });
        if (pr) {
          const it = d.schedule({ pr, start: { project: p.name, kind, prompt: prompt || undefined, ...opts, autonomous: auto || undefined, notify: args.notify || undefined } });
          d.log("schedule", { id: "", project: p.name, kind, status: "", title: opts.title || "", waiting: false }, pubKind(kind) + " starten nach " + prTag(pr) + (prompt ? ": " + clip(prompt, 300) : ""));
          return JSON.stringify({ scheduled: it.id, waits_for: prTag(pr), action: "start_agent", project: p.name, kind: pubKind(kind),
            note: "The pull request is still open. The agent starts once it is merged (checked every minute) and the user gets a push notification. list_scheduled shows it, cancel_scheduled drops it." });
        }
        already = "The pull request was already merged, so the agent was started right away.";
      }
      const max = d.maxAgents();
      if (list.length >= max) throw new McpToolError(`Limit reached: ${list.length} agents are running, at most ${max} may run when starting from here (app setting under Remote control). Ask the user to close an agent first.`);
      let r: McpStarted;
      const long = auto ? withSuffix(prompt, "zusatz autonom", autonomousSuffix(d.lang?.() === "en" ? "en" : "de")) : null, first = long ? long.text : prompt;
      try { r = await d.start({ project: p.name, kind, prompt: first || undefined, ...opts, ...(long ? { vars: long.vars } : {}) }); }
      catch (e: any) { throw new McpToolError("start_agent failed. " + (e?.status && e?.message ? String(e.message) : "Internal error")); }
      if (prompt) noteSend(r.id, (d.now || Date.now)());
      if (auto) d.autonomous(r.id);
      if (args.notify) d.watch(r.id);
      d.log("start", { id: r.id, project: p.name, kind, status: "working", title: opts.title || "", waiting: false }, pubKind(kind) + (r.model ? " " + r.model : "") + (prompt ? ": " + clip(prompt, 300) : ""));
      // Name oder erste Nachricht gescheitert: der Agent läuft trotzdem, also ID mit Hinweis statt Fehler
      const warn = r.warnings || [];
      const failedFirst = warn.some(w => w.startsWith("Erste Nachricht"));
      // Startdialog (z. B. Ordner-Vertrauen) blockt: Auftrag liegt in der Warteschlange, geht erst nach der Antwort raus
      const queuedFirst = warn.some(w => w.startsWith(START_QUEUED));
      const failedName = warn.some(w => w.startsWith("Namen setzen"));
      // Genaue ID: was die neue Sitzung meldet, sonst die in Claude Code eingestellte Version bzw. bei den anderen Arten das Modell selbst
      const pinned = d.options().find(o => o.kind === kind)?.models.find(m => m.id === r.model)?.modelId;
      const modelId = exactModelId(kind, r.modelId) ?? pinned ?? exactModelId(kind, r.model);
      return JSON.stringify({
        agent: r.id, project: p.name, kind: pubKind(kind), model: r.model ?? null, model_id: modelId,
        model_id_note: modelId ? undefined : MODEL_ID_UNKNOWN + "; see list_agents after its first reply",
        effort: r.effort ?? null, mode: r.mode, worktree: r.worktree, cost_limit_usd: r.costLimit,
        title: opts.title ? (failedName ? "not set" : opts.title) : undefined, first_message: prompt ? (failedFirst ? "failed" : queuedFirst ? "queued" : "sent") : "none", notify: args.notify ? true : undefined,
        autonomous: auto || undefined, branch: auto ? opts.branch : undefined,
        warnings: warn.length ? warn : undefined,
        note: (already ? already + " " : "") + (queuedFirst ? "The agent did not get the first message yet: its terminal shows a start dialog (for example whether to trust the folder). The message is queued and goes out once the dialog is answered. Check pending_questions and tell the user; answer it only after a clear yes, or the user answers it in the app."
          : warn.length ? "The agent is running. Tell the user what failed; send the first message again with send_message if needed."
          : auto ? "The agent works autonomously up to a merged pull request and then ends itself; the user gets a push notification with its summary. pr_status and agent_summary show progress meanwhile."
          : "The agent is ready. Use this id with read_chat and send_message."),
      });
    }
    case "stop_agent": {
      const a = findAgent(list, args.agent);
      for (const k of ["archive", "force"]) if (args[k] !== undefined && args[k] !== null && typeof args[k] !== "boolean") throw new McpToolError(`${k} must be true or false`);
      const archive = args.archive === true, force = args.force === true;
      if (!force && (a.waiting || a.status === "working")) throw new McpToolError(`${a.project} is ${a.waiting ? "waiting for an answer" : "working"}. Wait (wait_for_agent) or, if the user wants it, end it anyway with force true.`);
      let r: { session: string | null };
      try { r = await d.stop(a.id, { archive, force }); }
      catch (e: any) { throw new McpToolError("stop_agent failed. " + (e?.status && e?.message ? String(e.message) : "Internal error")); }
      d.log("stop", a, (archive ? "archiviert" : "ohne Archiv") + (force ? ", erzwungen" : "") + (a.title ? ": " + clip(a.title, 200) : ""));
      return JSON.stringify({
        agent: a.id, project: a.project, stopped: true, archived: archive, session: r.session || undefined,
        note: archive ? "Ended and kept in the app's list of ended agents (archived); the user can resume it there." : "Ended. The session stays on disk but is not listed among the app's ended agents.",
      });
    }
    case "close_finished_agents": {
      for (const k of ["dry_run", "include_idle", "only_started_via_mcp"]) if (args[k] !== undefined && args[k] !== null && typeof args[k] !== "boolean") throw new McpToolError(`${k} must be true or false`);
      const mi = args.min_idle_minutes === undefined || args.min_idle_minutes === null ? 5 : Math.floor(Number(args.min_idle_minutes));
      if (!Number.isFinite(mi) || mi < 0 || mi > 10080) throw new McpToolError("min_idle_minutes: 0 to 10080");
      const project = String(args.project ?? "").trim() || undefined;
      const pick = pickCleanup(d.cleanupCands(), { now: (d.now || Date.now)(), minIdleMs: mi * 60_000, includeIdle: args.include_idle === true, onlyMcp: args.only_started_via_mcp === true, project });
      const one = (a: CleanCand) => ({ agent: a.id, project: a.project, kind: pubKind(a.kind), title: a.title && a.title !== a.project ? a.title : undefined, status: a.status });
      const kept = pick.keep.map(k => ({ ...one(k.a), reason: k.why }));
      if (project && !pick.close.length && !pick.keep.length) throw new McpToolError(`No agent works on ${project}. Call list_agents.`);
      if (args.dry_run === true || !pick.close.length) return JSON.stringify({
        dry_run: args.dry_run === true || undefined, would_end: pick.close.map(one), kept,
        note: pick.close.length ? `${pick.close.length} agent${pick.close.length === 1 ? "" : "s"} would be ended and archived. Read the list to the user and call again without dry_run after a clear yes.` : "Nothing to clean up.",
      });
      const res = await d.closeMany(pick.close.map(a => a.id));
      const ok = res.filter(r => r.ok).map(r => r.id);
      for (const a of pick.close.filter(x => ok.includes(x.id))) d.log("stop", a, "archiviert (aufgeräumt)" + (a.title ? ": " + clip(a.title, 200) : ""));
      return JSON.stringify({
        ended: pick.close.filter(a => ok.includes(a.id)).map(one),
        failed: res.filter(r => !r.ok).map(r => ({ agent: r.id, project: pick.close.find(a => a.id === r.id)?.project, error: r.error })),
        kept,
        note: `${ok.length} agent${ok.length === 1 ? "" : "s"} ended and archived; the user can resume them from the app's list of ended agents.`,
      });
    }
    case "rebase_agent": {
      const a = findAgent(list, args.agent);
      if (a.waiting) throw new McpToolError(`${a.project} waits for the user (a question or tool approval). Answer it first (pending_questions), then send the rebase.`);
      const note = String(args.note ?? "").trim();
      if (note.length > 2000) throw new McpToolError("note is too long (max 2000 characters)");
      const want = String(args.base ?? "").trim().replace(/^origin\//, "");
      if (want && (!BRANCH.test(want) || want.startsWith("-") || want.includes(".."))) throw new McpToolError("Invalid base branch name");
      const g = await d.diff(a.id);
      if (!g.repo) throw new McpToolError(`${a.project} (${a.id}) does not work in a git repository.`);
      if (!g.branch) throw new McpToolError(`${a.project} is not on a branch (detached HEAD); ask it directly what to do.`);
      const base = want || (g.base ? g.base.replace(/^origin\//, "") : "");
      if (!base) throw new McpToolError(`No main branch found for ${a.project} (no origin/HEAD, origin/main or origin/master). Give base.`);
      if (g.branch === base) throw new McpToolError(`${a.project} works on ${base} itself; there is nothing to rebase. Start it on its own branch instead.`);
      const text = rebaseMarked(base, d.lang?.() === "en" ? "en" : "de", note);
      const r = await d.send(a.id, text.text, { src: "mcp", vars: text.vars });
      noteSend(a.id, (d.now || Date.now)());
      d.log("send", a, "Rebase auf " + base);
      return JSON.stringify({
        agent: a.id, project: a.project, branch: g.branch, onto: "origin/" + base, delivered: r === "queued" ? "queued" : "sent",
        uncommitted_files: g.changes.length || undefined,
        note: (r === "queued" ? "The agent is busy; the instruction is queued and goes out when it is free. " : "Sent. ")
          + "Use wait_for_agent to hear back, pr_status to see the pull request afterwards.",
      });
    }
    case "set_autonomous": {
      const a = findAgent(list, args.agent);
      if (typeof args.on !== "boolean") throw new McpToolError("on must be true or false");
      const on = args.on;
      if (on && !a.autonomous) {
        const g = await d.diff(a.id);
        if (!g.repo) throw new McpToolError(`${a.project} (${a.id}) does not work in a git repository; autonomous mode works with pull requests.`);
      }
      let r: "sent" | "queued" | "unchanged";
      try { r = await d.setAutonomous(a.id, on); }
      catch (e: any) { throw new McpToolError("set_autonomous failed. " + (e?.status && e?.message ? String(e.message) : "Internal error")); }
      if (r !== "unchanged") { noteSend(a.id, (d.now || Date.now)()); d.log("send", a, on ? "Autonom an" : "Autonom aus"); }
      return JSON.stringify({
        agent: a.id, project: a.project, autonomous: on, delivered: r,
        note: r === "unchanged" ? `Autonomous mode was already ${on ? "on" : "off"}; nothing was sent.`
          : (r === "queued" ? "The agent is busy or waits for an answer; the instruction is queued and goes out when it is free. " : "Sent. ")
            + (on ? "It now works up to a merged pull request and then ends itself; pr_status and agent_summary show progress." : "It works normally again and asks when needed."),
      });
    }
    case "watch_agent": {
      const a = findAgent(list, args.agent);
      d.watch(a.id);
      d.log("watch", a, a.title ? clip(a.title, 200) : a.project);
      const now = a.waiting ? `${a.project} already waits for the user (pending_questions shows the question); the notification comes the next time it finishes or asks again.`
        : a.status === "working" || (a.queued || 0) > 0 ? `${a.project} is working; the user gets a push notification with a short summary when it has finished or needs them.`
        : `${a.project} is not working right now (${a.status}); the notification comes the next time it finishes a turn or needs the user.`;
      return JSON.stringify({ agent: a.id, project: a.project, watching: true, note: now });
    }
    case "create_project": {
      const name = String(args.name ?? "").trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) throw new McpToolError("Invalid name: letters, digits, dot, dash and underscore, starting with a letter or digit, at most 64 characters, no paths");
      const clash = d.projects().find(x => x.name.toLowerCase() === name.toLowerCase());
      if (clash) throw new McpToolError(`Project ${clash.name} already exists. Use it with start_agent or choose another name.`);
      const clone = String(args.clone_url ?? "").trim();
      const git = args.git_init === true || args.git_init === "true";
      if (clone && git) throw new McpToolError("Use either git_init or clone_url, not both (a clone is already a git repository)");
      let r: McpProject;
      try { r = await d.createProject({ name, git, clone: clone || undefined }); }
      catch (e: any) { throw new McpToolError("create_project failed. " + (e?.status && e?.message ? String(e.message) : "Internal error")); }
      d.log("project", { id: "", project: r.name, kind: "", status: "", title: "", waiting: false }, r.name + (clone ? " (Klon von " + clip(clone, 200) + ")" : git ? " (git init)" : ""));
      return JSON.stringify({ project: r.name, path: r.path, git: !!r.git, note: "Use this name with start_agent." });
    }
    case "archive_project":
    case "unarchive_project": {
      const on = name === "archive_project";
      const ps = d.projects();
      const key = String(args.project ?? "").trim();
      if (!key) throw new McpToolError("project is missing");
      const p = ps.find(x => x.name === key) || (() => { const h = ps.filter(x => x.name.toLowerCase() === key.toLowerCase()); return h.length === 1 ? h[0] : undefined; })();
      if (!p) throw new McpToolError(`Unknown project ${key}. Call list_projects${on ? "" : " with include_archived"}.`);
      const viaMain = !on && p.main && p.archived && ps.find(x => x.name === p.main)?.archived;
      if (viaMain) throw new McpToolError(`${p.name} is a worktree of the archived project ${p.main}. Unarchive ${p.main} instead.`);
      if (!!p.archived === on) return JSON.stringify({ project: p.name, archived: on, note: on ? "Already archived." : "Was not archived." });
      try { await d.archive(p.name, on); }
      catch (e: any) { throw new McpToolError(name + " failed. " + (e?.status && e?.message ? String(e.message) : "Internal error")); }
      d.log("archive", { id: "", project: p.name, kind: "", status: "", title: "", waiting: false }, p.name + (on ? " archiviert" : " aus dem Archiv geholt"));
      return JSON.stringify({ project: p.name, archived: on, note: on ? "Hidden from list_projects and the app's project menus; the folder is unchanged. Undo with unarchive_project." : "Shown again in list_projects and the app." });
    }
  }
  throw new McpToolError("Unknown tool " + name);
}

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

// Eine JSON-RPC-Nachricht; null bei Benachrichtigungen
export async function handleMcp(d: McpDeps, msg: any, appName = "herdr", ctx: McpCtx = {}): Promise<any | null> {
  const { id, method, params } = msg || {};
  if (id === undefined || id === null) return null;
  const ok = (result: any) => ({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize": {
      const v = PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[1];
      return ok({
        protocolVersion: v,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "herdr-pocket", title: appName, version: "1" },
        instructions: `Remote control for ${appName}, the user's coding agents. Read freely; search finds projects, chats (also ended ones) and file contents without starting an agent; agent_summary tells briefly what an agent did, agent_diff what it changed. list_schedules shows the timed schedules (jobs), list_settings the app's settings, list_agent_mcp_servers the MCP servers the agents can use. Before start_agent, create_project, send_message, merge_queued_messages with apply, answer_question, merge_pr, set_settings, set_agent_mcp_server, add_agent_mcp_server or changing, deleting or running a schedule, always say what you will do and wait for the user's clear yes.`      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: toolsAllowed(d).map(t => t.name === "search" ? { ...t, description: searchText(d.searchMaxFileMb?.() ?? SEARCH_FILE_MB_DEFAULT) } : t) });
    case "tools/call":
      try {
        return ok({ content: [{ type: "text", text: await callTool(d, String(params?.name || ""), params?.arguments || {}, ctx) }] });
      } catch (e: any) {
        // Fehler der Werkzeuge gehen als Ergebnis zurück, damit das Modell sie dem Nutzer erklären kann
        const text = e instanceof McpToolError ? e.message : e?.status && e?.message ? String(e.message) : "Internal error";
        if (!(e instanceof McpToolError) && !e?.status) console.error("mcp", e);
        return ok({ content: [{ type: "text", text }], isError: true });
      }
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found: " + method } };
  }
}

// wait_for_agent als SSE-Antwort: alle 10 s ein Lebenszeichen (Fortschritt, wenn der Client ein progressToken schickt, sonst
// ein SSE-Kommentar), damit Cloudflare und der Client die lange Anfrage nicht als tot abbrechen. Geht der Client, endet das Warten.
const KEEPALIVE_S = 10;
function sseWait(d: McpDeps, msg: any, req: Request, appName?: string): Response {
  const ac = new AbortController();
  req.signal?.addEventListener("abort", () => ac.abort());
  const token = msg.params?._meta?.progressToken;
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    async start(c) {
      const put = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { ac.abort(); } };
      put(": waiting\n\n");
      let last = 0;
      const progress = (elapsed: number, total: number, message: string) => {
        if (elapsed - last < KEEPALIVE_S) return;
        last = elapsed;
        if (token === undefined || token === null) put(": waiting\n\n");
        else put("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: elapsed, total, message } }) + "\n\n");
      };
      const r = await handleMcp(d, msg, appName, { signal: ac.signal, progress });
      if (!ac.signal.aborted) { put("event: message\ndata: " + JSON.stringify(r) + "\n\n"); try { c.close(); } catch {} }
    },
    cancel() { ac.abort(); },
  }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" } });
}

// HTTP-Teil: POST mit einer Nachricht oder einem Stapel; GET (SSE) gibt es nicht. Nur wait_for_agent antwortet als SSE, wenn der
// Client das annimmt; sonst ist alles JSON und wait_for_agent wartet höchstens WAIT_MAX_JSON Sekunden.
export async function mcpHttp(d: McpDeps, req: Request, appName?: string): Promise<Response> {
  if (req.method === "DELETE") return new Response(null, { status: 204 });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST, DELETE" } });
  const raw = await req.text();
  if (raw.length > 64_000) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, { status: 413 });
  let body: any;
  try { body = JSON.parse(raw); } catch { return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 }); }
  const batch = Array.isArray(body);
  const isWait = (m: any) => m?.method === "tools/call" && m?.params?.name === "wait_for_agent";
  if (!batch && isWait(body) && body.id !== undefined && body.id !== null && /text\/event-stream/i.test(req.headers.get("accept") || "")) return sseWait(d, body, req, appName);
  const msgs = (batch ? body : [body]).slice(0, 20);
  // Token ohne den Scope eines aufgerufenen Werkzeugs: 403 mit insufficient_scope (MCP-Spec, Step-up), nichts wird ausgeführt
  const need = missingScope(d, msgs);
  if (need && d.grant) {
    const scopes = [...new Set([...d.grant.scopes, need.scope])];
    return Response.json({ jsonrpc: "2.0", id: batch ? null : body?.id ?? null, error: { code: -32003, message: `Tool ${need.tool} needs the scope ${need.scope}` } },
      { status: 403, headers: { "www-authenticate": d.grant.challenge(scopes), "cache-control": "no-store" } });
  }
  const out: any[] = [];
  for (const m of msgs) { const r = await handleMcp(d, m, appName, isWait(m) ? { signal: req.signal, maxWait: WAIT_MAX_JSON } : {}); if (r) out.push(r); }
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(batch ? out : out[0], { headers: { "cache-control": "no-store" } });
}

// ---------- Einrichtung (Einstellungen > Funktionen > Fernsteuerung) ----------

// Rückruf-Adressen von Claude für die dynamische Client-Registrierung der Access-App
export const MCP_CALLBACKS = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];
export class McpConfigError extends Error {}
export const validAud = (s: string) => /^[0-9a-f]{64}$/.test(s);

// Öffentliche Adresse des Endpunkts: nur https, ohne Pfad wird /mcp ergänzt, sonst muss der Pfad /mcp sein
export function normMcpUrl(v: unknown): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  let u: URL;
  try { u = new URL(/^[a-z]+:\/\//i.test(s) ? s : "https://" + s); } catch { throw new McpConfigError("Adresse ungültig, z. B. https://herdr-mcp.example.com"); }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) throw new McpConfigError("Adresse ungültig, z. B. https://herdr-mcp.example.com");
  const path = u.pathname.replace(/\/+$/, "");
  if (path && path !== "/mcp") throw new McpConfigError("Der Pfad muss /mcp sein");
  return u.origin + "/mcp";
}

export type McpCheck = { reach: boolean; oauth: boolean; issuer: boolean; registration: boolean; detail: string };

// Prüft von außen, ob Tunnel, Access-App und Managed OAuth stehen: ohne Token 401 mit Verweis auf die Metadaten,
// die Metadaten nennen das Access-Team als Anmeldeserver, und der Anmeldeserver erlaubt die Selbstregistrierung.
export async function checkMcpSetup(url: string, issuer: string, f: typeof fetch = fetch): Promise<McpCheck> {
  const r: McpCheck = { reach: false, oauth: false, issuer: false, registration: false, detail: "" };
  const get = (u: string, init?: RequestInit) => f(u, { redirect: "manual", signal: AbortSignal.timeout(10_000), ...init, headers: { "user-agent": "herdr-pocket", ...(init?.headers || {}) } });
  let res: Response;
  try {
    res = await get(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  } catch (e: any) { r.detail = "Nicht erreichbar: " + String(e?.message || e).slice(0, 120); return r; }
  r.reach = true;
  const www = res.headers.get("www-authenticate") || "";
  const meta = /resource_metadata="([^"]+)"/.exec(www)?.[1] || "";
  if (res.status === 302 || res.status === 303) { r.detail = "Access leitet zur Anmeldeseite um: Managed OAuth ist an der Access-App aus"; return r; }
  if (res.status !== 401 || !meta) { r.detail = `Antwort ${res.status} ohne OAuth-Hinweis: steht eine Access-App mit Managed OAuth vor der Adresse?`; return r; }
  r.oauth = true;
  try {
    const m: any = await (await get(meta)).json();
    const team = issuer.replace(/\/+$/, "");
    r.issuer = Array.isArray(m?.authorization_servers) && m.authorization_servers.some((s: string) => String(s).replace(/\/+$/, "") === team);
    if (!r.issuer) { r.detail = "Die Metadaten nennen einen anderen Anmeldeserver als das Access-Team der App"; return r; }
    const as: any = await (await get(new URL(url).origin + "/.well-known/oauth-authorization-server")).json();
    r.registration = typeof as?.registration_endpoint === "string" && !!as.registration_endpoint;
    if (!r.registration) r.detail = "Die Selbstregistrierung (Dynamic Client Registration) ist an der Access-App aus";
  } catch (e: any) { r.detail = "Metadaten nicht lesbar: " + String(e?.message || e).slice(0, 120); }
  return r;
}
