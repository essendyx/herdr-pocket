// herdr App: HTTP-API, WebSocket und statische Dateien.
import { Doppelsperre } from "./doppelt.ts";
import { DialogWatch } from "./dialogwatch.ts";
import { usageView, limitAlerts, sendAt, usageFor, keepHigher, UsageTracker, type TrackerState } from "./usage.ts";
import { cleanSnippets } from "./snippets.ts";
import { diagnose, render as renderCheck } from "./doctor.ts";
import { ensureAgentToken, agentAuthOk, NotifyLimit } from "./agentapi.ts";
import { ensureStreamdeckToken, streamdeckAuthOk, streamdeckAllowed } from "./streamdeck.ts";
import { parseTip, tipInfo, tipStoreFile } from "./tip.ts";
import { createProject, newProject, ProjectError, setFavorite, cleanFavorites } from "./projects.ts";
import { scanProjects, projectView, cleanNames, setName, cleanAssign, setAssign, validName, validSession, TEMP_PROJECT, type ProjEntry } from "./projectscan.ts";
import { AppIcons, IconError, iconLetter, ICON_SIZES, type IconSize } from "./appicon.ts";
import { statSync, statfsSync, mkdirSync, readFileSync, readdirSync, existsSync, realpathSync } from "fs";
import { homedir, networkInterfaces } from "os";
import { join, extname, normalize, basename, dirname } from "path";
import { randomBytes } from "crypto";
import { Poller } from "./poller.ts";
import { Actions, ActionError, codexMode } from "./actions.ts";
import { PromptQueue, metaOf, type CfgWish, type SendMeta } from "./queue.ts";
import { CfgBusy, QueueDelivery } from "./queuedeliver.ts";
import { CfgNotes } from "./cfgnotes.ts";
import { queueMerge, mergeGroup, isCommand, MergeError, RemoteMerge, smallModel, type MergeDeps, type MergeOp } from "./queuemerge.ts";
import { Activity, LABEL, answerLabel, toJsonl } from "./activity.ts";
import { findTranscript, readSession, readSessionFile, transcriptPath, type SessionInfo } from "./transcript.ts";
import { ChatFallbacks, fallbackReason, type FallbackReason } from "./chatfallback.ts";
import { agyPath, searchAgy, refreshAgyModels, agyAccount, agyDir } from "./agy.ts";
import { readAgentLog, codexPath, agentLogMtime, searchCodex, searchOpencode, agentSessionExists, codexSessionFallback, codexSessionFits, opencodeStale, codexUsage, codexHome, codexFreshScreen, codexProcs, opencodeDb } from "./agentlogs.ts";
import { codexModels } from "./codexmodels.ts";
import { ocFooter, ocEffort, refreshOcCache } from "./opencode.ts";
import { catalogs, catalogOf, cleanEfforts, cleanOptFavs, pick, CLAUDE_MODELS, defaultForArea, startPick, withEfforts, withGlobalModel, setClaudeIds, type ModelArea, type ModelDefaults } from "./models.ts";
import { installedClaudeIds, resolveClaudeIds } from "./claudenames.ts";
import { nextTip, answerTip } from "./agenttips.ts";
import { describeDrop, matchSent, pruneDismissed, HeldDrops, heldStatus } from "./dropped.ts";
import { sessionUsage, codexTokens } from "./cost.ts";
import { accessVerifier } from "./auth.ts";
import { allowedHosts, hostOk, originOk, checkCsrf as csrfOk, clientIp, behindTunnel, shareOk, previewSiteOk } from "./security.ts";
import { loadConfig, ConfigError, mcpAudience } from "./config.ts";
import { makeSearcher, searchFileMbOf, SEARCH_FILE_MB } from "./mcpsearch.ts";
import { oidcConfig, OidcConfigError, makeOidcVerifier, discoveryKeys, protectedResourceMetadata, METADATA_PATHS, challenge, unauthorized, checkOidcSetup, type OidcConfig } from "./mcpauth.ts";
import { exactModelId, configuredClaudeIds } from "./mcpmodel.ts";
import { mcpHttp, MCP_MODES, MCP_CALLBACKS, McpConfigError, normMcpUrl, validAud, checkMcpSetup, MCP_MAX_AGENTS, MCP_MAX_DEFAULT, autoBranch, resolveStart, pubKind, McpToolError, type McpDeps, type McpMode, type McpProject } from "./mcp.ts";
import { sendUrgent } from "./urgent.ts";
import { imagePath, imageName } from "./images.ts";
import { MAX_UPLOAD, saveUpload, uploadPath } from "./uploads.ts";
import { cleanOld, usage as storageUsage } from "./cleanup.ts";
import { rootDisk } from "./disk.ts";
import { cleanDiskAlert, cleanDiskState, DiskAlarm } from "./diskalert.ts";
import { diskAlertRoutes } from "./routes/diskalert.ts";
import { cleanCaches, cleaning, diskUsage, listCaches, type Deps as CacheDeps } from "./caches.ts";
import { deliverAll, JobStore, JobError, sendTelegram, whatsappParts, runMessage, optimizePrompt, askText, type Spawn } from "./jobs.ts";
import { buildBundle, ChatReportError, dateiListe, einreichen, nochmalEinreichen, OPTIMIZE_REPORT_SYSTEM, optimizeInputMarked, parseOptimized, Pending, readErrors, readShots, cleanView, saveLocal, severityOf, type AgentMeta, type Bundle, type EinreichenDeps } from "./chatreport.ts";
import { matchRoute } from "./route.ts";
import { json, fail } from "./http.ts";
import { gitRoutes } from "./routes/git.ts";
import { prcRoutes } from "./routes/prcomments.ts";
import { PrComments } from "./prcomments.ts";
import { fileRoutes } from "./routes/files.ts";
import { previewRoutes } from "./routes/preview.ts";
import { setupRoutes } from "./routes/setup.ts";
import { mcpServerRoutes } from "./routes/mcpservers.ts";
import { opencodeEndpointRoutes } from "./routes/opencodeendpoints.ts";
import { syncEndpoints } from "./opencodeendpoints.ts";
import { ensureLauncher, GUARD, SELF } from "./mcplauncher.ts";
import { appUrl, selfMcp } from "./mcpself.ts";
import { Webhooks, cleanState, cleanWebhooks, protectionOf, resolveAgent, type HookChecks, type HookState, type Run as HookRun, type Webhook } from "./webhooks.ts";
import { GuardFiles } from "./webhookfiles.ts";
import { webhookIntake, webhookRoutes } from "./routes/webhooks.ts";
import type { Kind as McpKind } from "./mcpservers.ts";
import { webRoutes } from "./routes/web.ts";
import { agentApiRoutes } from "./routes/agentapi.ts";
import { backlogRoutes } from "./routes/backlog.ts";
import { Backlog } from "./backlog.ts";
import { Handover, connector, recollectTarget, startText, QUIET_MS } from "./uebergabe.ts";
import { handoverRoutes } from "./routes/uebergabe.ts";
import { PointCheck } from "./punktecheck.ts";
import { pushRoutes } from "./routes/push.ts";
import { talkAllRoutes } from "./routes/talkall.ts";
import type { OvAgent } from "./talkall.ts";
import { overviewRoutes } from "./routes/overview.ts";
import { promptRoutes } from "./routes/prompts.ts";
import { openPromptLog, recorded, recordPrompt, usePromptLog, type PromptLog, type PromptMeta } from "./promptlog.ts";
import { PromptImport } from "./promptimport.ts";
import { cleanSpans, mark, Marked, type Span } from "./spans.ts";
import { permRuleRoutes } from "./routes/permrules.ts";
import { alwaysOption } from "./permrules.ts";
import { IntegError, telegramOf, telegramView, saveTelegram, telegramToken, telegramGroups, saveTelegramGroup, removeTelegramGroup, telegramChatTitle, TG_CHAT_RE, ttsOf, ttsView, saveTts, talkModel, talkEngine, TALK_ENGINES, speech } from "./integ.ts";
import { Talk, startClaude, systemPromptMarked, feedSince, routeTasks, newsNoteMarked, untrusted } from "./talk.ts";
import { loadSmtp, saveSmtp, smtpPass, sendMail, MailError } from "./mail.ts";
import { loadAi, saveAi, aiKey, pickProvider, PROVIDERS, type Provider, canRunJobs, JOB_ENGINES, complete as aiComplete, talkStarter, runCodexJob, runOpencodeJob, runAgyJob, AiError, type Ctx as AiCtx, type Ask } from "./ai.ts";
import { transcribe, MAX_AUDIO, TranscribeError } from "./transcribe.ts";
import { voiceProvider, voiceView, saveVoice, VoiceError } from "./voice.ts";
import { browserStatus, restartBrowser, restartChrome, toolPath, BrowserCtlError, type Run } from "./browserctl.ts";
import { agentKey, setListed, isListed, followSessions, type PaneSessions } from "./agentlist.ts";
import { markSeen, isSeen } from "./seen.ts";
import { pickSleepers, addSleeper, dropAwake, RESUME_KINDS, SLEEP_HOURS, DEFAULT_SLEEP_HOURS, type Sleeper } from "./sleep.ts";
import { cleanOrigins, restartOrigins, noteOrigin, originOf, syncOrigins, cleanEnded, cleanLive, recordEnded, forgetEnded, visibleEnded, liveKey, endedKey, type Ended } from "./history.ts";
import { prepareClaude } from "./claudeprep.ts";
import { FreshProjects } from "./foldertrust.ts";
import { claudePaneSession, classicTuiSettings } from "./claudesessions.ts";
import { claudeIdent, codexIdent, trackSince, staleAgents, sessionOwner, type Since, type Stale } from "./accountswitch.ts";
import { parseAuth, parsePanel, parseSpinner, parseBgAgents, parseWelcome, codexWaitPanel, type Welcome, type Dialog } from "./prompt.ts";
import { UnknownScreens, agentVersion, codexVersion } from "./unknownscreen.ts";
import { runSelftest, selftestMessage, screenSaver, type SelftestResult } from "./codexselftest.ts";
import { listCommands, newChatCmd, type Cmd } from "./commands.ts";
import { loadTabsConfig, parseTabsConfig, sweepTabs, TabSweeper, TabsConfigError } from "./browsertabs.ts";
import { loadOptPrompts, saveOptPrompts, optPromptsView, OptPromptError } from "./optprompts.ts";
import { saveEveryPrompt, syncEveryPrompt, everyPromptView, everyPromptOn, everyPromptState, loadEveryPrompt, EveryOff, EveryPromptError } from "./everyprompt.ts";
import { loadStatusPrompt, saveStatusPrompt, agentModelPick, statusUserMarked, StatusError, DEFAULT_STATUS_PROMPT } from "./statuscheck.ts";
import { hasNameMaterial, parseAiName, renameAiMarked, RENAME_AI_SYSTEM } from "./renameai.ts";
import { STATE_DIR, ensureDir, readJson, writeJson, DEFAULT_SETTINGS, type Settings, cleanMount, cleanName, pickPrefs, pagePrefs } from "./store.ts";
import { call, DEFAULT_SOCKET } from "./herdr.ts";
import { browserHealth, subPath, proxyHttp, isUpgrade, protocolsOf, targetUrl, openBridge, type Bridge } from "./browser.ts";
import { PushHub, PushDebounce, PUSH_DELAY, HiddenQuestions, shownStatus, setupVapid, shouldNotify, inQuiet, pushPayload as basePayload, blockedPayload, heldPayload, planPayload, waitingCount, oneLiner } from "./push.ts";
import { addWorktree, dropWorktree, copyIncluded, checkSaved, removeWorktree, forgetWorktree, WorktreeError } from "./worktree.ts";
import { ownerOf, mainOf, usedDirs, markFree, sweep, prune, costsByMain, type WtEntry } from "./wtstore.ts";
import { handoffCommand } from "./handoff.ts";
import { GitError, SAFE, hardened, feedPushes, pushedBranches, pushTargets, gitInfo, type Exec } from "./git.ts";
import { AgentBranches } from "./agentbranches.ts";
import { SummaryCache, type Ask as SumAsk, type SumMsg } from "./mcpsummary.ts";
import { agentDiff } from "./mcpdiff.ts";
import { usageResult, type CodexPart } from "./mcpusage.ts";
import { autoCloseOf, autoPick, AUTO_CLOSE_HOURS, type CleanCand } from "./mcpcleanup.ts";
import { STORAGE_DAYS, type McpSettingsApi } from "./mcpsettings.ts";
import type { AgentMcpApi } from "./mcpagenttools.ts";
import { prStatus, clearPrCache } from "./mcpprs.ts";
import { mergePr } from "./mcpmerge.ts";
import { listRepos } from "./overview.ts";
import { autonomousSuffix, autonomousOnPrompt, autonomousOffPrompt, leadSuffix, leadDecisionMarked, leadReportMarked, leadStoppedText, withSuffix, type ReportItem } from "./mcpprompts.ts";
import { cleanStore, setLead, leadAt, sameDir, undelivered, markDelivered, openMission, awaiting, childOf, claimStart, noteStarted, startFailed, ownChild, resultChild, noteSummary, leadBusy, stoppedByLead, startedNote, noteStatus, stopMission, marksOf, rehome, LeadError, LEAD_LIMITS, prune as pruneLead, propose as proposePlan, decide as decidePlan, finish as finishPlan, setLimit as setLeadLimit, type LeadStore, type TaskInput, type Report } from "./lead.ts";
import { ReportBuffer, freshReports, reportItems, endAll } from "./leadreports.ts";
import { missionsRoutes, publicMission } from "./routes/missions.ts";
import type { LeadApi } from "./routes/agentapi.ts";
import { cleanAuto, isAuto, setAuto, pruneAuto, type AutoAgent } from "./autonomous.ts";
import { cleanAfter, dueAfter, prStateOf, prTag, type AfterItem, type PrRef, type PrState } from "./mcpafter.ts";
import { cleanWatches, addWatch, watchOf, watchFires, afterFire, pruneWatches, fazit, type Watch } from "./mcpwatch.ts";
import { cleanStarts, syncStarts, startOf } from "./mcpday.ts";
import { WaError } from "./whatsapp/errors.ts";
import { DayReporter, DayReportError, addresses, buildDayReport, cleanDayReport, dayPush, dayText, dayTitle, mergeDayReport, NOT_READY, type Channel, type DaySource, type DayState } from "./dayreport.ts";
import { inboxOrigin, instVersion, schluessel } from "./inbox.ts";
import { PreviewGate, previewOrigin, previewHostRoute } from "./previewhost.ts";
import { parseSs, matchPreviews, procCwd, parsePath as previewPath, cookiePort, proxyPreview, previewBlocked, upstreamOf, type Preview } from "./preview.ts";
import { activitySince, commitsSince, briefSince, summarize, summaryKey, cachedSummary, mapLimit, type BriefItem, type BriefSource } from "./brief.ts";
import { searchTranscripts, SearchError } from "./search.ts";
import { runCmd, killAllGroups } from "./proc.ts";
import { coalesce } from "./coalesce.ts";
import { keepOnly } from "./bounded.ts";
import { FeedCache, feedPage } from "./feedcache.ts";
import { isLongRequest, IDLE_TIMEOUT } from "./longreq.ts";
import { CostIndex } from "./costs.ts";
import { readTail } from "./transcript.ts";
import { claudeRewind, nthFromEnd, rewoundFeed, REWIND_KINDS, type Rewound } from "./rewind.ts";
import { clearRename } from "./clearname.ts";
import { WhatsApp } from "./whatsapp.ts";
import { agentWhatsapp, whatsappHealth, whatsappRoutes } from "./routes/whatsapp.ts";
import { SecondOpinions, zweitmeinungRoutes, reviewerName, ZM_KINDS, type ZmRun } from "./zweitmeinung.ts";
import { readFile } from "fs/promises";
import type { Agent, Status } from "./model.ts";
import { lookForQuestion, homeOf } from "./model.ts";
import { checkUpdate, applyUpdate, blocker, UpdateError, type Release, type UpdateInfo } from "./update.ts";
import { redact, prepare, ReportError, kindOf, sealReport, unsealReport, meldungEinreichen, type RedactCtx } from "./bugreport.ts";
import { hostname, userInfo } from "os";
import { LocalAuth, AuthError } from "./localauth.ts";
import { tr, setAppLang } from "./i18n.ts";
import { qrSvg } from "./qr.ts";
import { makeExport, readExport, applyImport, BackupError } from "./backup.ts";
import { githubRepo } from "./update.ts";
import { markStateFormat, STATE_FORMAT, stateFormat } from "./stateformat.ts";
import { dropRollbackBackup, makeRollbackBackup, restoreRollbackBackup, rollbackInfo } from "./rollback.ts";
import { checkReleaseImage, checkReleaseGit, channelFor, installReleaseGit, installReleaseImage, probeLatest, releasePage } from "./release.ts";
import { appState, checkPrUpdate, canTestPrs, listPrs, switchPr, leavePr, guardReady, unitOf, markHealthy, takeRollback, readMarker, worktreeLock, viewState, isHealthy, aliveFromThisBoot, switchGate, HEALTHY_AFTER, PR_CHANGED, FOREIGN_PR, type AppState } from "./prtest.ts";
import { dockerMode, checkImageUpdate, applyImageUpdate, restartAgents, syncBusy } from "./dockerops.ts";
import { ctlRequest, ctlAvailable, ctlFailure } from "./ctlclient.ts";
import { BrowserPower } from "./browserpower.ts";
import { Accounts } from "./accounts.ts";
import { setupSteps, setupDone, shouldShow } from "./setup.ts";
import { Waechter, hangMinOf, HANG_MINUTES, quietNow, startCap, costCapOf, parseCostCap, BudgetError } from "./waechter.ts";
import { WeekShare, weekWarnOf, WEEK_WARN_OPTS } from "./weekshare.ts";
import { budgetRoutes } from "./routes/waechter.ts";
import { nightRoutes } from "./routes/nightclean.ts";
import { fixable, fixBranch, fixPrompt, mustWait, projectFor } from "./prfix.ts";
import { serveAssistantAgents } from "./assistagents.ts";
import { assistantConfig, assistantPath, assistantSocket, proxyAssistant } from "./assistant.ts";
import { prWatchRoutes } from "./routes/prwatch.ts";
import { bugRoutes } from "./routes/bugs.ts";
import { Bugs, BugError, reportsRepo, type BugState } from "./bugs.ts";
import { PrWatcher, cleanPrWatch, mainRuns, openPrs, repairPr, watchPush, watchText, watchTitle, type PrWatchState } from "./prwatch.ts";
import { NightClean, runClean, cfgOf as nightCfgOf, stateOf as nightStateOf, cleanRefs, mergeRefs, seenWork, type AgentRef } from "./nightclean.ts";
import { cleanRows } from "./agentrows.ts";
import { projectColors } from "./projectcolors.ts";
import { loadFeatures, saveFeatures, availability, answersState, setAnswers, usageState, setUsage, tipsState, setTips } from "./features.ts";

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 7683);
const DEV = process.env.HERDR_APP_DEV === "1" && HOST === "127.0.0.1";
const WEB = join(import.meta.dir, "../web");
let CFG!: ReturnType<typeof loadConfig>;
try { CFG = loadConfig(process.env, homedir(), DEV); }
catch (e) { if (e instanceof ConfigError) { console.error("Konfiguration: " + e.message); process.exit(1); } throw e; }
const ORIGIN = CFG.origin;
// Fernsteuerung per MCP: nur mit Cloudflare Access und eigener Access-App (Managed OAuth), siehe server/mcp.ts.
// Adresse und AUD-Tag kommen aus den Einstellungen (mcp.json), sonst aus der Umgebung (Installationsassistent).
let MCP_ENV_AUD = "";
try { MCP_ENV_AUD = CFG.auth.kind === "cloudflare" ? mcpAudience(process.env) : ""; }
catch (e) { if (e instanceof ConfigError) { console.error("Konfiguration: " + e.message); process.exit(1); } throw e; }
if (MCP_ENV_AUD && !validAud(MCP_ENV_AUD)) { console.error("Konfiguration: HERDR_APP_MCP_AUD ist kein AUD-Tag (64 Zeichen 0-9, a-f), wird ignoriert"); MCP_ENV_AUD = ""; }
let MCP_ENV_URL = "";
try { MCP_ENV_URL = normMcpUrl(process.env.HERDR_APP_MCP_URL); } catch { console.error("Konfiguration: HERDR_APP_MCP_URL ist ungültig, wird ignoriert"); }
// Alternativ eigener OIDC-Anmeldeserver (Keycloak), nur per Umgebung (server/mcpauth.ts). Geht vor Cloudflare Access und gilt
// unabhängig von der Anmeldung der App. Fehlerhafte Einrichtung: kein /mcp über OIDC (Meldung im Journal), nie ohne Prüfung.
let MCP_OIDC: OidcConfig | null = null, MCP_OIDC_ERROR = "";
try { MCP_OIDC = oidcConfig(process.env); }
catch (e) { if (!(e instanceof OidcConfigError)) throw e; MCP_OIDC_ERROR = e.message; console.error("Konfiguration: " + e.message + ". Fernsteuerung über OIDC ist aus."); }
const verifyMcpOidc = MCP_OIDC ? makeOidcVerifier(MCP_OIDC, discoveryKeys(MCP_OIDC.issuer)) : null;
if (MCP_OIDC) console.log(`Fernsteuerung (MCP): Anmeldung über ${MCP_OIDC.issuer}, Adresse ${MCP_OIDC.resource}`);
// browser: Stufe der Browser-Werkzeuge (aus, lesen, voll), Vorgabe aus, wirkt höchstens so weit wie mode
type McpFile = { mode?: string; aud?: string; url?: string; maxAgents?: number; autoClose?: { hours: number; scope: "mcp" | "all" }; searchMaxFileMb?: number };
function mcpSetup() {
  const f = readJson<McpFile>("mcp.json", {});
  const aud = typeof f.aud === "string" && validAud(f.aud) ? f.aud : MCP_ENV_AUD;
  const url = typeof f.url === "string" && f.url ? f.url : MCP_ENV_URL;
  return { aud, url, audFrom: f.aud && validAud(f.aud) ? "app" : MCP_ENV_AUD ? "env" : "", urlFrom: f.url ? "app" : MCP_ENV_URL ? "env" : "" };
}
let mcpVerifierCache: { aud: string; v: (r: Request) => Promise<{ email: string } | null> } | null = null;
function verifyMcpFor(): ((r: Request) => Promise<{ email: string } | null>) | null {
  if (CFG.auth.kind !== "cloudflare") return null;
  const aud = mcpSetup().aud;
  if (!aud) return null;
  if (mcpVerifierCache?.aud !== aud) mcpVerifierCache = { aud, v: accessVerifier(CFG.auth.issuer, aud, CFG.auth.emails) };
  return mcpVerifierCache.v;
}
// Server-zu-Server-Clients schicken keinen Origin. Kommt einer mit, nur von diesen Seiten (gegen CSRF aus dem Browser).
const MCP_ORIGINS = new Set((process.env.HERDR_APP_MCP_ORIGINS || "https://claude.ai,https://claude.com").split(/[\s,]+/).filter(Boolean).map(o => o.replace(/\/+$/, "")));
// Host-Header, unter denen die App antwortet (gegen DNS Rebinding), und Origin-Prüfung auch im lokalen Betrieb ohne ORIGIN
const ALLOWED_HOSTS = allowedHosts({ origin: ORIGIN, host: HOST, port: PORT, extra: process.env.HERDR_APP_ALLOWED_HOSTS });
const sameOrigin = (req: Request) => originOk(req, ORIGIN, ALLOWED_HOSTS);
// Vorschau der Dev-Server auf eigenem Host (empfohlen): dann nie im Origin der App
let PREVIEW_ORIGIN = "";
try { PREVIEW_ORIGIN = previewOrigin(process.env.HERDR_APP_PREVIEW_ORIGIN, ORIGIN); }
catch (e) { console.error("Konfiguration: " + (e as Error).message); process.exit(1); }
// Einreichungsdienst (Prüfseite als Frame, Einreichungen vom Server aus); leer = aus
let INBOX_ORIGIN = "";
try { INBOX_ORIGIN = inboxOrigin(process.env.HERDR_APP_INBOX_URL); }
catch (e) { console.error("Konfiguration: " + (e as Error).message); process.exit(1); }
const PREVIEW_HOST = PREVIEW_ORIGIN ? new URL(PREVIEW_ORIGIN).host.toLowerCase() : "";
const PV_GATE = new PreviewGate();
const checkCsrf = (req: Request) => csrfOk(req, ORIGIN, ALLOWED_HOSTS);
const IMG_DIR = CFG.imageDir;
const BROWSER = CFG.browser;
const ASSISTANT = assistantConfig(process.env);
const MAX_IMG = 25 * 1024 * 1024;
// Ordner, in dem die Projekte liegen (ein Unterordner je Projekt). ~ am Anfang wird aufgelöst.
const PROJECTS_ROOT = (process.env.HERDR_APP_PROJECTS || "~/src").replace(/^~(?=$|\/)/, homedir());
// Worktree-Register: Ordner aufgelöst speichern und vergleichen. Führt der Projektordner über einen Symlink, schreibt
// canon Pfade darunter auf den echten Ordner um, damit ein belegter Worktree nie für frei gehalten wird.
const ROOT_RAW = normalize(PROJECTS_ROOT).replace(/\/+$/, "");
let rootReal = "";
function projectsReal(): string {
  if (!rootReal) { try { rootReal = realpathSync(PROJECTS_ROOT); } catch { return ROOT_RAW; } }
  return rootReal;
}
function canon(p: string): string {
  const real = projectsReal();
  return real !== ROOT_RAW && (p === ROOT_RAW || p.startsWith(ROOT_RAW + "/")) ? real + p.slice(ROOT_RAW.length) : p;
}
const UPLOAD_DIR = process.env.HERDR_APP_UPLOAD_DIR || join(STATE_DIR, "uploads");
// Sprachnachrichten: Anbieter aus den Einstellungen der App, sonst Groq mit dem Schlüssel aus dieser Datei (je Anfrage frisch gelesen)
const GROQ_KEY_FILE = process.env.HERDR_APP_GROQ_KEY_FILE;
// Befehle für die Browser-Einstellungen (docker, claude, npm): ohne Shell, mit Pfad zu ~/.local/bin und nvm
const nvmVersions = () => { try { return readdirSync(join(homedir(), ".nvm/versions/node")); } catch { return []; } };
const TOOL_ENV = { ...process.env, PATH: toolPath(homedir(), process.env.PATH || "/usr/bin:/bin", nvmVersions()) };
// Eingerichtete Bausteine (features.json vom Installationsassistenten, sonst erkannt); gilt bis zum Neustart der App
const whichTool = (c: string) => Bun.which(c, { PATH: TOOL_ENV.PATH });
let FEATURES = loadFeatures(STATE_DIR, homedir(), whichTool);
// Prompt bei jeder Nachricht: Einträge bei den Agents passend zum gespeicherten Text (siehe everyprompt.ts)
syncEveryPrompt(homedir(), STATE_DIR, FEATURES.kinds);
const everyOff = new EveryOff(STATE_DIR);
// Welche Agents ihn gerade bekommen; liest mehrere Dateien, darum kurz gemerkt (der Stand geht oft an die App)
let everyKinds: { at: number; v: Record<string, boolean> } = { at: 0, v: {} };
const everyFor = (kind: string) => {
  if (Date.now() - everyKinds.at > 5_000) everyKinds = { at: Date.now(), v: everyPromptOn(STATE_DIR) && loadEveryPrompt(STATE_DIR) ? everyPromptState(homedir(), STATE_DIR) : {} };
  return !!everyKinds.v[kind];
};
// Datenformat vermerken, damit ein Rücksprung auf eine Version, die es nicht lesen kann, abgelehnt wird
try { markStateFormat(STATE_DIR); } catch (e) { console.error("Datenformat:", e); }
const APP_ROOT = join(import.meta.dir, "..");
// Docker-Betrieb: "image" (App aus dem Image, Update über ctl), "dev" (Quellordner eingehängt), null (ohne Docker)
const DOCKER = dockerMode(process.env);
// Im Container läuft Codex über docker/codex-wrapper.sh schon ohne Sandbox (außer POCKET_CODEX_SANDBOX=bwrap); der Schalter zeigt das nur an
const CODEX_CONTAINER = !!DOCKER && process.env.POCKET_CODEX_SANDBOX !== "bwrap";
const POCKET_REPO = process.env.HERDR_POCKET_REPO || "essendyx/herdr-pocket";
if (DOCKER) setInterval(() => { try { syncBusy(STATE_DIR, poller.snapshot.agents); } catch {} }, 3000);

// Letzte Warnungen und Fehler des Servers für Fehlermeldungen (nur im Speicher)
const LOG_RING: string[] = [];
for (const lvl of ["warn", "error"] as const) {
  const orig = console[lvl].bind(console);
  console[lvl] = (...a: any[]) => {
    try { LOG_RING.push(new Date().toISOString().slice(0, 19) + " " + lvl + " " + a.map(x => x instanceof Error ? (x.stack || x.message) : typeof x === "string" ? x : JSON.stringify(x)).join(" ").slice(0, 1500)); } catch {}
    if (LOG_RING.length > 60) LOG_RING.shift();
    orig(...a);
  };
}
const REDACT_BASE = { home: homedir(), user: (() => { try { return userInfo().username; } catch { return ""; } })(), host: hostname() };
const hostOf = (u: string) => { try { return u ? new URL(u).hostname : ""; } catch { return ""; } };
// Was zusätzlich aus einer Meldung fliegt: Hostnamen der App, des Vorschau-Hosts und der Cloudflare-Team-Domain,
// Ordnernamen der Projekte, in denen Agents laufen
function redactCtx(): RedactCtx {
  const names = new Set<string>();
  for (const a of poller.snapshot.agents) for (const d of [a.proj, homeOf(a), a.cwd]) if (d) names.add(basename(d));
  for (const a of poller.snapshot.agents) if (a.project) names.add(a.project);
  return { ...REDACT_BASE, hosts: [hostOf(ORIGIN), hostOf(PREVIEW_ORIGIN), CFG.auth.kind === "cloudflare" ? hostOf(CFG.auth.issuer) : ""], names: [...names] };
}
// Siegel für die Vorschau einer Meldung (nur im Speicher: nach einem Neustart die Vorschau einfach neu laden)
const REPORT_KEY = randomBytes(32);
// Fehler zu einem Chat (chatreport.ts): über den Einreichungsdienst (INBOX_ORIGIN), lokal liegt immer eine Kopie
const chatReports = new Pending();
// Wer einreicht: Version wie im Update-Bereich (Release-Tag), Name der Installation, falls eingestellt. Einen Kontakt
// hängt nur Meldung oder Idee an, wenn der Nutzer ihn dort eingetragen hat (bugreport.ts).
function inboxDeps(): EinreichenDeps {
  return { fetch, inbox: INBOX_ORIGIN, stateDir: STATE_DIR, schluessel: () => schluessel(STATE_DIR),
    inst: () => {
      const commit = DOCKER === "image" ? process.env.HERDR_POCKET_COMMIT || "" : update?.current || "";
      const name = String(settings.name || "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 80);
      return { version: instVersion(update?.version, commit), ...(name ? { name } : {}) };
    } };
}
// Was zum Agent gehört: Metadaten mit Git-Stand, ganzer Verlauf, Rohverlauf der Sitzung
async function chatReportData(a: Agent) {
  const i = await session(a);
  const dir = i?.workDir || homeOf(a) || a.cwd;
  const git = async (args: string[]) => { const r = await exec(["git", "-C", dir, ...args], { timeoutMs: 5000 }); return r.code === 0 ? r.out.trim() : ""; };
  const [branch, commit, dirty] = await Promise.all([git(["rev-parse", "--abbrev-ref", "HEAD"]), git(["rev-parse", "--short", "HEAD"]), git(["status", "--porcelain"])]);
  const meta: AgentMeta = { id: a.id, kind: a.kind, project: a.project, title: plainTitle(a.title), status: a.status, cwd: a.cwd, home: a.home, workDir: i?.workDir,
    sessionId: a.sessionId, model: cfgOf(a.sessionId, i, "model") ?? i?.model ?? null, ...(await liveCfg(a, i)), ctx: i?.ctx ?? 0, branch: branch || undefined, commit: commit || undefined, dirty: !!dirty };
  const feed = i?.feed ?? [];
  let raw: { name: string; text: string } | undefined;
  try {
    const path = a.sessionId ? (a.kind === "claude" ? claudeFile(a) : a.kind === "codex" ? codexPath(a.sessionId) : a.kind === "agy" ? agyPath(a.sessionId) : null) : null;
    // Immer transkript.jsonl, den Namen erwartet die Inbox; welcher Agent, steht in meta.json
    if (path) raw = { name: "transkript.jsonl", text: await readTail(path) };
  } catch {}
  return { meta, feed, truncated: feed.length > 0 && feed[0].t !== "user" && feed[0].t !== "bash", raw };
}
async function diagnostics(ua: string): Promise<string> {
  const v = async (cmd: string[]) => { const w = whichTool(cmd[0]); if (!w) return "fehlt"; const r = await exec([w, ...cmd.slice(1)], { timeoutMs: 8000 }); return (r.out || r.err).trim().split("\n")[0].slice(0, 80) || "?"; };
  const git = async (a: string[]) => (await exec(["git", "-C", APP_ROOT, ...a], { timeoutMs: 5000 })).out.trim();
  const os = (() => { try { return (readFileSync("/etc/os-release", "utf8").match(/^PRETTY_NAME="?([^"\n]*)/m) || [])[1] || ""; } catch { return ""; } })();
  const lines = [
    "App: " + (await git(["rev-parse", "--short", "HEAD"])) + " (" + (await git(["rev-parse", "--abbrev-ref", "HEAD"])) + ")",
    "System: " + [os, process.platform, process.arch].filter(Boolean).join(", ") + ", Bun " + Bun.version,
    "herdr: " + await v(["herdr", "--version"]),
    ...await Promise.all(FEATURES.kinds.map(async k => k + ": " + await v([k, "--version"]))),
    "Funktionen: " + JSON.stringify(FEATURES),
    "Zugang: " + (process.env.CF_ACCESS_TEAM_DOMAIN ? "cloudflare" : process.env.HERDR_APP_AUTH === "none" ? "vpn" : process.env.HERDR_APP_DEV ? "lokal" : "?"),
    "Browser des Nutzers: " + ua.slice(0, 200),
    "",
    "Chat zeigte Terminal statt Verlauf (letzte 5, chat-fallbacks.jsonl):",
    ...(() => { const l = chatFallbacks.list().slice(-5); return l.length ? l.map(x => [x.at.slice(0, 19), x.reason, x.kind, x.version, x.project, x.sessionId].filter(Boolean).join(" ")) : ["(keine)"]; })(),
    "",
    "Letzte Warnungen und Fehler des Servers:",
    ...(LOG_RING.length ? LOG_RING.slice(-30) : ["(keine)"]),
  ];
  return lines.join("\n");
}
// Update: alle 30 Minuten auf GitHub nachsehen; Ergebnis geht an alle Apps
let update: UpdateInfo | null = null, updateErr = "", updateBusy = false, updateFailed = "";
let appSt: AppState | null = null;   // Zustand des App-Ordners aus der letzten Prüfung (nur ohne Docker)
// Gesundmeldung im PR-Test: eine Minute Laufzeit und einmal fertig geladene Oberfläche, was zuletzt eintritt, meldet
const STARTED_AT = Date.now();
const BOOT_ID = crypto.randomUUID();   // Startkennung dieses Prozesses, geht mit /api/update an die Seite
let uiAlive = false;
// Während eines Wechsels oder Zurück (updateBusy) nie gesund melden: der Marker gehört dann schon dem neuen Stand.
function tryHealthy() {
  if (DOCKER || updateBusy || !isHealthy(STARTED_AT, Date.now(), uiAlive) || !readMarker(STATE_DIR)) return;
  void appState(exec, APP_ROOT, STATE_DIR).then(s => { if (s.kind === "prtest" && !updateBusy) markHealthy(STATE_DIR); }).catch(e => console.error("Gesundmeldung:", e));
}
const updateView = () => ({ ...(update || {}), boot: BOOT_ID, state: viewState(DOCKER, appSt), lock: appSt?.lock ?? null, pr: appSt?.marker ? { number: appSt.marker.number, title: appSt.marker.title, state: update?.pr?.number === appSt.marker.number ? update.pr.state : undefined } : null, error: updateErr || undefined, failed: updateFailed || undefined, busy: updateBusy, blocker: update ? blocker(update) : null, available: !!update && update.behind > 0 && DOCKER !== "dev", docker: DOCKER, ctl: !!DOCKER && ctlAvailable(STATE_DIR) });
// Updates kommen nur aus Releases (server/release.ts). Ohne Docker zuerst der Zustand des App-Ordners: nur auf main
// gibt es Updates, auf einem fremden Zweig oder im PR-Test wird nicht geholt.
async function checkNow(): Promise<UpdateInfo> {
  let github = true;
  if (!DOCKER) {
    appSt = await appState(exec, APP_ROOT, STATE_DIR);
    if (appSt.kind === "prtest" && appSt.marker && !appSt.lock) {
      // Im PR-Test: Update heißt neuer Stand des PR; geschlossen oder gemergt ist kein Fehler
      const m = appSt.marker;
      const r = await checkPrUpdate(exec, APP_ROOT, POCKET_REPO, m);
      const dirty = !!(await exec(["git", "-C", APP_ROOT, "status", "--porcelain", "--untracked-files=no"], { timeoutMs: 10_000 })).out.trim();
      return { branch: appSt.branch, current: appSt.head, latest: r.latest, behind: r.behind, ahead: 0, dirty, commits: [], ci: r.ci, ciUrl: "", github: POCKET_REPO, checkedAt: Date.now(),
        channel: "release", release: null, version: null, newer: false, lock: null, pr: { number: m.number, title: m.title, state: r.prState } };
    }
    if (appSt.kind !== "production") {
      const where = appSt.branch && appSt.branch !== "HEAD" ? appSt.branch : appSt.head.slice(0, 7);
      return { branch: appSt.branch, current: appSt.head, latest: appSt.head, behind: 0, ahead: 0, dirty: false, commits: [], ci: "ok", ciUrl: "", github: null, checkedAt: Date.now(),
        channel: "release", release: null, version: null, newer: false, lock: appSt.lock, note: "Der App-Ordner steht auf " + where + ", Updates gibt es nur auf main" };
    }
    const o = await exec(["git", "-C", APP_ROOT, "remote", "get-url", "origin"], { timeoutMs: 10_000 }); github = o.code === 0 && !!githubRepo(o.out.trim());
  }
  const { channel, note } = channelFor(DOCKER, github);
  const u = channel === "release"
    ? (DOCKER === "image" ? await checkReleaseImage(process.env.HERDR_POCKET_COMMIT!, POCKET_REPO) : await checkReleaseGit(exec, APP_ROOT))
    : (DOCKER === "image" ? await checkImageUpdate(process.env.HERDR_POCKET_COMMIT!, POCKET_REPO) : await checkUpdate(exec, APP_ROOT));
  return { ...u, channel, lock: appSt?.lock ?? null, ...(note ? { note } : {}) };
}
// Wechsel auf den Kopf eines PRs (Endpunkt /api/prtest/switch und Update im PR-Test): frische Berechtigung, Wächter,
// Sperre, CI grün, dann switchPr mit dem geprüften Stand. Fremde PRs (Autor ohne Schreibrecht oder Fork) nur mit
// confirmForeign gleich der PR-Nummer; fehlt sie, antwortet die Route mit foreignPr, damit die Oberfläche nachfragt.
// Läuft ein Auftrag, startet die App nicht neu: sonst bricht der Lauf ab und taucht nirgends auf
function jobsBusy(): Response | null { const m = jobs.restartBlock(); return m ? fail(409, m) : null; }
async function prSwitch(number: number, sha: string, confirmForeign?: number): Promise<Response> {
  // Sperre sofort, vor dem ersten await: zwei gleichzeitige Anfragen dürfen nicht beide durchkommen
  if (updateBusy) return fail(409, "Update läuft schon");
  { const busy = jobsBusy(); if (busy) return busy; }
  updateBusy = true;
  try {
    const gate = await switchGate(number, sha, { allowed: () => prAllowed(true), unit: unitOf, guardOk: u => guardReady(homedir(), u), lock: () => worktreeLock(exec, APP_ROOT) });
    if (gate instanceof UpdateError) throw gate;
    const unit = gate.unit;
    broadcast({ type: "update", data: updateView() });
    const pr = (await listPrs(exec, APP_ROOT, POCKET_REPO)).find(x => x.number === number);
    if (!pr) throw new UpdateError(409, "Diesen PR gibt es nicht mehr oder er ist geschlossen");
    if (pr.sha !== sha) throw new UpdateError(409, PR_CHANGED);
    if (pr.tooOld) throw new UpdateError(409, "Dieser PR ist zu alt zum Testen, erst auf main rebasen");
    if (pr.ci !== "ok") throw new UpdateError(409, "Die Tests auf GitHub sind für diesen PR nicht grün");
    const m = await switchPr(exec, { root: APP_ROOT, stateDir: STATE_DIR, repo: POCKET_REPO, bun: process.execPath, unit, number, expectSha: sha, title: pr.title, confirmForeign });
    activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Testversion gestartet", d: "PR #" + m.number + " " + m.title });
    // Antwort noch rausschicken, dann beenden: systemd startet mit dem PR-Stand (Restart=on-failure)
    setTimeout(() => process.exit(75), 800);
    return json({ ok: true, marker: m, restarting: true });
  } catch (e: any) {
    updateBusy = false; broadcast({ type: "update", data: updateView() });
    if (e instanceof UpdateError && e.message === FOREIGN_PR) return json({ error: e.message, foreignPr: number }, 403);
    if (e instanceof UpdateError) return fail(e.status, e.message);
    throw e;
  }
}
// Versionsliste (alle Releases mit Änderungen): Repo wie beim Update, zehn Minuten im Speicher
let relCache: { repo: string; at: number; pages: Map<number, { releases: Release[]; more: boolean }> } | null = null;
async function releaseRepo(): Promise<string> {
  if (DOCKER) return POCKET_REPO;
  const o = await exec(["git", "-C", APP_ROOT, "remote", "get-url", "origin"], { timeoutMs: 10_000 });
  const r = o.code === 0 ? githubRepo(o.out.trim()) : null;
  if (!r) throw new UpdateError(409, "Releases gibt es nur mit GitHub als origin");
  return r;
}
// Sicherung vor dem letzten Rücksprung; canRestore: diese Version kann ihr Datenformat lesen
const rollbackView = () => { const m = rollbackInfo(STATE_DIR); return m ? { ...m, canRestore: m.format <= STATE_FORMAT } : null; };
// Seitenweise (neueste zuerst), je Seite 10 Minuten zwischengespeichert; die Oberfläche lädt ältere beim Scrollen nach
async function releasesView(page = 1) {
  const repo = await releaseRepo();
  if (!relCache || relCache.repo !== repo || Date.now() - relCache.at > 10 * 60_000) relCache = { repo, at: Date.now(), pages: new Map() };
  let pg = relCache.pages.get(page);
  if (!pg) { pg = await releasePage(fetch, repo, page); relCache.pages.set(page, pg); }
  return { releases: pg.releases, more: pg.more, page, version: update?.version ?? null, backup: rollbackView() };
}
async function runUpdateCheck() {
  try { update = await checkNow(); updateErr = ""; } catch (e: any) { updateErr = e.message || "Prüfen ging nicht"; }
  broadcast({ type: "update", data: updateView() });
}
setTimeout(runUpdateCheck, 20_000);
setInterval(runUpdateCheck, 30 * 60_000);
// Jede Minute und beim Öffnen der App: nur latest.json des neuesten Releases ansehen (keine API-Anfrage). Volle Prüfung
// nur, wenn dort ein anderer Release steht als bei der letzten Probe bzw. der letzten vollen Prüfung.
let probeKey = "", probeAt = 0, probing = false;
async function probeUpdate(minGapMs = 0) {
  if (probing || updateBusy || DOCKER === "dev" || Date.now() - probeAt < minGapMs) return;
  probing = true; probeAt = Date.now();
  try {
    const l = await probeLatest(fetch, await releaseRepo());
    if (!l) return;
    const key = l.tag + " " + l.sha, known = update?.release?.tag === l.tag;
    // Jeder neue Stand löst genau eine volle Prüfung aus, auch wenn sie scheitert: kein Dauerfeuer auf die API
    if (key !== probeKey) { probeKey = key; if (!known) await runUpdateCheck(); }
  } catch {} finally { probing = false; }
}
setInterval(() => { void probeUpdate(); }, 60_000);
// PR testen: Berechtigung (Schreibrecht des gh-Kontos auf POCKET_REPO, origin zeigt auf dieses Repo) eine Stunde
// im Speicher; schreibende Endpunkte fragen frisch (fresh = true)
let prPerm: { at: number; ok: boolean } | null = null;
async function prAllowed(fresh = false): Promise<boolean> {
  if (DOCKER || !FEATURES.gh) return false;
  if (!fresh && prPerm && Date.now() - prPerm.at < 60 * 60_000) return prPerm.ok;
  const o = await exec(["git", "-C", APP_ROOT, "remote", "get-url", "origin"], { timeoutMs: 10_000 });
  const ok = o.code === 0 && (githubRepo(o.out.trim()) || "").toLowerCase() === POCKET_REPO.toLowerCase() && await canTestPrs(exec, POCKET_REPO);
  // Nur Zusagen merken: nach einem Fehler (gh kurz nicht erreichbar, gerade angemeldet) beim nächsten Mal neu fragen
  prPerm = ok ? { at: Date.now(), ok } : null;
  return ok;
}
// Einrichtungsassistent: Konten von Claude, Codex, Antigravity und GitHub anmelden (die CLIs laufen wie die Agents unter TOOL_ENV)
const accounts = new Accounts({ env: TOOL_ENV, home: homedir() });
// GitHub-Konto gewechselt oder abgemeldet: die Zusage für PR-Tests neu prüfen
const toolAccountChanged = (p: string) => { if (p === "gh") prPerm = null; };
// Nach der Anmeldung bei Antigravity gleich die Modelle des Kontos holen
accounts.onDone = p => { if (p === "agy") void refreshAgy(true); toolAccountChanged(p); };
async function setupView() {
  const steps = setupSteps(FEATURES);
  const [acc, browser] = await Promise.all([Promise.all(steps.map(p => accounts.status(p))), browserView()]);
  const done = setupDone(STATE_DIR);
  return { show: shouldShow(done, acc), done, steps, accounts: acc, logins: Object.fromEntries(steps.map(p => [p, accounts.view(p)])), browser };
}
// Browser für die Agents aus der App an- und abschalten (nur im Docker-Betrieb: ctl startet den Chrome-Container)
const CDP_BASE = "http://127.0.0.1:" + (process.env.CDP_PORT || "9222");
const cdpReady = async () => { try { return (await fetch(CDP_BASE + "/json/version", { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };
// Ungenutzte Tabs im Chrome schließen (Einstellungen > Browser), jede Minute geprüft
const tabsConfig = () => loadTabsConfig(readJson<unknown>("browsertabs.json", {}));
const tabSweeper = new TabSweeper();
let tabSweeping = false;
setInterval(async () => {
  if (!BROWSER || !FEATURES.browser || tabSweeping) return;
  tabSweeping = true;
  try {
    const closed = await sweepTabs(CDP_BASE, tabSweeper, tabsConfig());
    if (closed.length) console.log("Browser: " + closed.length + " ungenutzte Tabs geschlossen: " + closed.map(t => t.url.slice(0, 80)).join(", "));
  } catch {} finally { tabSweeping = false; }
}, 60_000);
const power = DOCKER ? new BrowserPower({
  stateDir: STATE_DIR,
  // Der Download von Chrome (etwa 1,1 GB) kann bei langsamer Leitung dauern
  ctl: cmd => ctlRequest(STATE_DIR, cmd, undefined, 30 * 60_000),
  ready: cdpReady,
  after: async on => {
    saveFeatures(STATE_DIR, { browser: on });
    FEATURES = loadFeatures(STATE_DIR, homedir(), whichTool);
    // Einrichtung wie beim Start von herdr: trägt den MCP-Server browser bei Claude, Codex, Antigravity und opencode ein bzw. aus
    const r = await run(["pocket-setup"], 5 * 60_000);
    if (r.code !== 0) console.log("pocket-setup: " + r.out.slice(-500));
    // Beim ersten Einschalten trägt pocket-setup den MCP-Server browser ein; die Liste der MCP-Server übernimmt ihn
    void mcpServersApi.syncAll().catch(e => console.error("MCP-Server abgleichen:", e));
    scheduleState();
  },
}) : null;
async function browserView() {
  const x64 = process.arch === "x64";
  const available = !!DOCKER && x64 && !!BROWSER;
  const reason = !DOCKER ? "Nur mit der Docker-Installation" : !x64 ? "Chrome gibt es für Linux nur auf x86_64" : !BROWSER ? "install.sh erneut ausführen, dann lässt sich der Browser hier einschalten" : null;
  const on = available && FEATURES.browser;
  return { docker: !!DOCKER, available, reason, on, running: on ? await cdpReady() : false, job: power?.job() ?? null, ctl: !!DOCKER && ctlAvailable(STATE_DIR) };
}
const featureView = () => ({ docker: DOCKER, codexContainer: CODEX_CONTAINER, browserJob: power?.job() ?? null, browserX64: process.arch === "x64", features: FEATURES, telegramJobs: jobs.telegramJobs(), avail: availability(homedir(), whichTool, !!BROWSER, STATE_DIR, !!ASSISTANT), answers: answersState(homedir(), FEATURES.kinds), usage: usageState(homedir()), tips: tipsState(homedir()) });
const run: Run = async (cmd, timeoutMs = 30_000) => {
  const r = await runCmd(cmd, { env: TOOL_ENV, timeoutMs });
  return { code: r.code, out: r.out + r.err };
};
// Wie run, aber stdout und stderr getrennt, mit Arbeitsordner und zusätzlichen Umgebungsvariablen (git, gh, claude -p)
const exec: Exec = async (cmd, o = {}) => {
  const r = await runCmd(cmd, { cwd: o.cwd, env: { ...TOOL_ENV, ...(o.env || {}) }, timeoutMs: o.timeoutMs ?? 30_000 });
  return { code: r.code, out: r.out, err: r.err };
};
const PROJECTS_DIR = join(homedir(), ".claude/projects");
// Kostenübersicht: alle Verläufe einmal im Hintergrund einlesen (ein paar Sekunden), danach nur Neues
const costIndex = new CostIndex(PROJECTS_DIR);
setTimeout(() => { costIndex.refresh().catch(e => console.error("Kosten:", e)); }, 15_000);

ensureDir();
// Ein Fehler in einem Hintergrund-Callback darf den Server nicht beenden
process.on("unhandledRejection", e => console.error("Unbehandelt:", e));
process.on("uncaughtException", e => console.error("Ausnahme:", e));
// Beim Beenden (Stopp, Neustart nach Update) laufende Kindprozesse mitnehmen: systemd wartet sonst, bis jedes Kind
// von selbst endet (opencode models brauchte nach SIGTERM über eine Minute)
process.on("exit", () => { killAllGroups("SIGKILL"); });
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => process.exit(0));
const poller = new Poller();
// Codex mit Hintergrunddienst meldet seine Sitzung ans falsche Fenster: dann selbst zuordnen (agentlogs.ts)
// Claude wechselt die Sitzung auch ohne neuen Hook-Bericht (/branch, Neustart beim Wechsel der Oberfläche), herdr behält
// dann die alte: die Sitzung des laufenden Prozesses aus ~/.claude/sessions gilt (claudesessions.ts)
const claudeNow = (a: { id: string }) => claudePaneSession(a.id, DEFAULT_SOCKET);
// opencode nach /clear auf dem Startbildschirm: die gemeldete Sitzung ist die alte (agentlogs.ts, opencodeStale)
poller.sessionCheck = a => a.kind === "claude" ? (claudeNow(a) ?? a.sessionId) === a.sessionId : a.kind === "opencode" ? !opencodeStale(a.sessionId!, a.title || "") : a.kind !== "codex" || codexSessionFits(a.sessionId!, [a.cwd, a.home]);
poller.sessionFallback = (a, all) => a.kind === "claude" ? claudeNow(a) : (a.kind === "codex" && (FEATURES.kinds || []).includes("codex") ? codexSessionFallback(a, all) : null);
// Register der Worktrees, die die App für weitere Agents angelegt hat (wtstore.ts). Nur diese räumt sie auf oder blendet sie
// aus; immer an Ort und Stelle ändern, damit ein laufender Aufräum-Durchlauf dieselben Einträge sieht.
const wtLoaded = readJson<WtEntry[]>("worktrees.json", []);
const wts: WtEntry[] = prune(Array.isArray(wtLoaded) ? wtLoaded : [], Date.now());
const saveWts = () => writeJson("worktrees.json", wts);
const dropWt = (dir: string) => { for (let i = wts.length - 1; i >= 0; i--) if (wts[i].dir === dir) wts.splice(i, 1); };
// Ordnung in der Projektliste (projectscan.ts): Worktrees stehen unter ihrem Hauptprojekt, archivierte Projekte sind
// ausgeblendet, Chats aus __TEMP__ lassen sich einem Projekt zuordnen. Archiv und Zuordnung stehen nur hier im
// Zustandsordner, an den Projektordnern ändert die App nichts.
let archived: string[] = cleanNames(readJson("project-archive.json", []));
let chatProjects: Record<string, string> = cleanAssign(readJson("chat-projects.json", {}));
// Ordner im Projektordner samt Worktree-Zuordnung; der Poller fragt jede Sekunde, gelesen wird höchstens alle 20 s
let scanCache = { at: 0, list: [] as ProjEntry[] };
function projScan(fresh = false): ProjEntry[] {
  if (fresh || Date.now() - scanCache.at > 20_000) scanCache = { at: Date.now(), list: scanProjects(PROJECTS_ROOT, p => { try { return realpathSync(p); } catch { return p; } }) };
  return scanCache.list;
}
const isProjectDir = (name: string) => validName(name) && (() => { try { return statSync(join(PROJECTS_ROOT, name)).isDirectory(); } catch { return false; } })();
// Hauptprojekt (voller Pfad) zu einem Arbeitsordner: Worktree der App, anderer Worktree im Projektordner (auch in einem
// Sammelordner wie BB-wt/emoji) oder Chat aus __TEMP__, der einem Projekt zugeordnet ist. Sonst null.
function groupOf(dir: string, session?: string | null): { main: string; branch?: string } | null {
  const c = canon(normalize(dir));
  const e = ownerOf(wts, c);
  if (e) return { main: e.main, branch: e.branch };
  const root = projectsReal();
  if (!c.startsWith(root + "/")) return null;
  const top = c.slice(root.length + 1).split("/")[0];
  if (top === TEMP_PROJECT) {
    const p = session ? chatProjects[session] : undefined;
    return p && isProjectDir(p) ? { main: join(root, p) } : null;
  }
  const w = projScan().find(x => x.name === top && x.main);
  return w ? { main: join(root, w.main!), ...(w.branch ? { branch: w.branch } : {}) } : null;
}
// Agents im Worktree gehören zum Hauptprojekt, zugeordnete Chats aus __TEMP__ zu ihrem Projekt
poller.projectOf = a => groupOf(a.home || a.cwd, a.sessionId);
const actions = new Actions(undefined as any, () => poller.snapshot);
let settings: Settings = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>("settings.json", {}) };
actions.codexFullAccess = () => !CODEX_CONTAINER && !!FEATURES.codexFullAccess;
actions.beforeClaude = () => { prepareClaude(homedir(), PROJECTS_ROOT, !!settings.autoTrust); };
// Projekte, die die App selbst angelegt hat: ihr Ordner braucht keine Vertrauensabfrage (foldertrust.ts)
const freshProjects = new FreshProjects(join(STATE_DIR, "fresh-projects.json"), { home: homedir(), codexHome: process.env.CODEX_HOME || undefined });
actions.claudeArgs = () => { const f = classicTuiSettings(STATE_DIR); return f ? ["--settings", f] : []; };
// Ein Modellkatalog für alle Stellen, an denen ein Modell gewählt wird (models.ts)
// Abo-Verbrauch je Agent-Art (Senden nach dem Zurücksetzen, Warnung bei 80 und 95 Prozent)
const USAGE_SRC = { claude: () => claudeUsage(), codex: () => codexUsageNow() };

// Kontowechsel: Sitzungen, die noch mit dem vorherigen Konto laufen (accountswitch.ts). Ihr Abo-Stand zählt nicht,
// auf Wunsch startet die App sie neu, ruhende sofort, arbeitende sobald sie fertig sind.
let accountSince: Since = readJson<Since>("account-since.json", {});
let staleCache: { at: number; list: Stale[] } = { at: 0, list: [] };
const accountRestarts = new Set<string>();   // Fenster, die neu starten sollen
const accountRunning = new Set<string>();    // gerade dabei
function idents() { return { claude: claudeIdent(homedir()), codex: (FEATURES.kinds || []).includes("codex") ? codexIdent(codexHome()) : null }; }
function claudeFileOf(a: { id: string }): string | null {
  const ag = agentOf(a.id);
  return ag ? claudeFile(ag) : null;
}
function staleNow(force = false): Stale[] {
  const now = Date.now();
  if (!force && now - staleCache.at < 5000) return staleCache.list;
  const id = idents();
  let next = trackSince(accountSince, "claude", id.claude, now);
  next = trackSince(next, "codex", id.codex, now);
  if (next !== accountSince) { accountSince = next; writeJson("account-since.json", accountSince); }
  const cx = id.codex ? codexProcs() : [];
  const list = staleAgents(poller.snapshot.agents, { ...id, since: accountSince, claudeFile: claudeFileOf,
    codexStart: a => cx.filter(p => p.pane === a.id).reduce((m, p) => m && m < p.start ? m : p.start, 0) });
  staleCache = { at: now, list };
  return list;
}
// Claude: usage.json schreibt die Statuszeile jeder laufenden Sitzung; stammt der Stand aus einer Sitzung mit
// vorherigem Konto (tp: ihr Verlauf), gilt der letzte passende
// Alte Stände ruhender Sitzungen drücken die Anzeige nicht nach unten, ein echtes Zurücksetzen des Limits schon (UsageTracker).
// Der gültige Stand liegt in usage-good.json, sonst zeigte die App nach ihrem Neustart, was zufällig zuletzt geschrieben wurde.
const usageSaved = readJson<Partial<TrackerState> & { acct?: string } | null>("usage-good.json", null);
let claudeUsageAcct = usageSaved?.acct || "", claudeUsageMarks = JSON.stringify(usageSaved?.marks || {});
let claudeTracker = new UsageTracker({ good: usageSaved?.good || null, marks: usageSaved?.marks || {} });
function claudeUsage() {
  const raw = readJson<any>("usage.json", null);
  const tp = typeof raw?.tp === "string" && raw.tp.startsWith(PROJECTS_DIR + "/") && raw.tp.endsWith(".jsonl") ? raw.tp : "";
  const me = claudeIdent(homedir());
  // Anderes Konto: der bisherige Stand gehört nicht mehr dazu
  if ((me?.id || "") !== claudeUsageAcct) { claudeUsageAcct = me?.id || ""; claudeTracker = new UsageTracker(); }
  const owner = tp && me ? sessionOwner(tp) : null;
  const other = !!(owner && me && owner !== me.id);
  const good = claudeTracker.take(other ? null : usageView(raw), other ? "" : tp);
  // marks ändert sich genau dann, wenn ein anderer Stand gilt
  const marks = JSON.stringify(claudeTracker.state.marks);
  if (marks !== claudeUsageMarks) { claudeUsageMarks = marks; try { writeJson("usage-good.json", { acct: claudeUsageAcct, ...claudeTracker.state }); } catch {} }
  return good;
}
let codexUsageGood: ReturnType<typeof usageView> = null, codexUsageAcct = "";
function codexUsageNow() {
  if (!(FEATURES.kinds || []).includes("codex")) return null;
  const me = codexIdent(codexHome())?.id || "";
  if (me !== codexUsageAcct) { codexUsageAcct = me; codexUsageGood = null; }
  const skip = new Set(staleNow().filter(a => a.kind === "codex").map(a => agentOf(a.id)?.sessionId).filter(Boolean).map(sid => codexPath(sid!)).filter(Boolean) as string[]);
  return (codexUsageGood = keepHigher(codexUsageGood, codexUsage(codexHome(), Date.now(), skip)));
}
async function restartForAccount(pane: string) {
  const a = agentOf(pane); if (!a) return;
  accountRunning.add(pane);
  const i = await session(a);
  poller.hold(a);
  try {
    await actions.restartForAccount(a.id, { model: cfgOf(a.sessionId, i, "model") || i?.model, effort: cfgOf(a.sessionId, i, "effort") || i?.effort, mode: i?.mode });
    activity.add({ s: "end", pane: a.id, project: a.project, w: "Neu gestartet (neues Konto)", d: a.title });
    sessions.delete(a.id);
  } catch (e: any) {
    poller.release(a.id);
    console.error("Neustart nach Kontowechsel:", a.project, e?.message || e);
    // Sichtbar in der Aktivität, damit z. B. ein nicht wieder eingetragener Text nicht verloren geht
    activity.add({ s: "end", pane: a.id, project: a.project, w: "Neustart nach Kontowechsel", d: String(e?.message || e) });
  } finally { accountRestarts.delete(pane); accountRunning.delete(pane); staleCache.at = 0; scheduleState(); }
}
// Wartende Neustarts: sobald der Agent nicht mehr arbeitet und auf nichts wartet, nacheinander
let accountTicking = false;
async function accountTick() {
  if (accountTicking || !accountRestarts.size) return;
  accountTicking = true;
  try {
    for (const pane of [...accountRestarts]) {
      const a = agentOf(pane);
      if (!a || !staleNow(true).some(x => x.id === pane)) { accountRestarts.delete(pane); continue; }
      if (a.status !== "idle" && a.status !== "done") continue;
      await restartForAccount(pane);
    }
  } finally { accountTicking = false; }
}
setInterval(() => { void accountTick(); }, 3000);
// Echte Namen der Claude-Modelle (claudenames.ts): Version aus der Einstellung, dem installierten Claude Code oder den
// laufenden Sitzungen. Programmdatei beim Start und alle 10 Minuten prüfen (Update von Claude Code), laufende Sitzungen
// mit jedem Zustand. claudeNamesKey geht im Zustand an die App, die bei Änderung die Modellliste neu lädt.
const claudeInstalled = installedClaudeIds(() => whichTool("claude"));
let claudePinned: Record<string, string> = {}, claudeRunning: (string | null)[] = [], claudeNamesKey = "";
function updateClaudeNames(): boolean {
  const ids = resolveClaudeIds(claudePinned, claudeInstalled.get(), claudeRunning);
  const key = Object.entries(ids).sort().map(e => e.join("=")).join(",");
  if (key === claudeNamesKey) return false;
  claudeNamesKey = key; setClaudeIds(ids);
  return true;
}
const refreshClaudeNames = async () => {
  if (!(FEATURES.kinds || []).includes("claude")) return;
  let own: string | null = null;
  try { own = readFileSync(join(homedir(), ".claude", "settings.json"), "utf8"); } catch {}
  claudePinned = configuredClaudeIds(TOOL_ENV, own);
  await claudeInstalled.refresh().catch(e => console.error("Claude-Modelle:", e?.message || e));
  if (updateClaudeNames()) scheduleState();
};
setTimeout(() => void refreshClaudeNames(), 3_000); setInterval(() => void refreshClaudeNames(), 10 * 60_000);
const baseCatalogs = () => catalogs({ kinds: FEATURES.kinds || [], home: homedir(), apiModel: aiSettings.baseUrl ? aiSettings.model : "", stateDir: STATE_DIR });
// Mit dem Standard-Effort je Modell aus den Einstellungen: für Agents, Aufträge und die Oberfläche. Kurze Aufrufe der
// Hintergrund-KI (Verbessern, Gespräch, siehe aiModel) nehmen die Kataloge ohne ihn.
const modelCatalogs = () => withEfforts(baseCatalogs(), settings.effortDefaults);
// Antigravity: Modelle samt Effort-Stufen des angemeldeten Kontos ("agy models"),
// beim Start, nach der Anmeldung, dann alle 6 Stunden; ohne Anmeldung die eingebaute Liste
let agyModelsAt = 0;
const refreshAgy = async (force = false) => {
  if (!(FEATURES.kinds || []).includes("agy") || !whichTool("agy") || !agyAccount().loggedIn || (!force && Date.now() - agyModelsAt < 6 * 3600_000)) return;
  agyModelsAt = Date.now();
  if (await refreshAgyModels(STATE_DIR, cmd => exec(cmd, { cwd: "/tmp", timeoutMs: 60_000 }))) scheduleState();
};
setTimeout(() => void refreshAgy(), 25_000); setInterval(() => void refreshAgy(), 3600_000);
// opencode: Modelle samt Varianten ("opencode models --verbose") und Modi ("opencode agent list"), beim Start und alle 6 Stunden
let ocModelsAt = 0;
const refreshOc = async (force = false) => {
  if (!(FEATURES.kinds || []).includes("opencode") || !whichTool("opencode") || (!force && Date.now() - ocModelsAt < 6 * 3600_000)) return;
  ocModelsAt = Date.now();
  if (await refreshOcCache(STATE_DIR, cmd => exec(cmd, { cwd: "/tmp", timeoutMs: 60_000 }))) scheduleState();
};
setTimeout(() => void refreshOc(), 30_000); setInterval(() => void refreshOc(), 3600_000);
const areaDefault = (area: ModelArea, opts: { engine?: string; engines?: string[] } = {}) => defaultForArea(modelCatalogs(), settings.modelDefaults, area, opts);
const agentPick = (kind: string, model?: string, effort?: string) => startPick(modelCatalogs(), settings.modelDefaults, kind, model, effort);
actions.catalogs = modelCatalogs;

// Aufräumen: angehängte Dateien und Bilder nach einer Frist (Vorgabe 30 Tage, 0 = nie), stündlich geprüft
const cleanupDays = () => { const d = Number(readJson<{ days?: number }>("storage.json", {}).days); return Number.isFinite(d) ? d : 30; };
const cacheDeps = (): CacheDeps => ({ home: homedir(), env: TOOL_ENV, platform: process.platform, which: whichTool });
const runCleanup = () => { try { const n = cleanOld(UPLOAD_DIR, IMG_DIR, cleanupDays()); if (n) console.log("Aufgeräumt: " + n + " alte Anhänge"); } catch (e) { console.error("Aufräumen:", e); } };
setTimeout(runCleanup, 60_000); setInterval(runCleanup, 3600_000);

// Geplante Aufträge: der Agent des Auftrags (Claude, Codex, Antigravity, opencode) im Ordner des Auftrags, Ergebnis per Telegram und Push
const jobSpawn: Spawn = (cmd, cwd, timeoutMs, env) => exec(cmd, { cwd, timeoutMs, env });
// Gruppe des Auftrags, sonst die Standardgruppe
const jobChat = (j: { tgChat?: string }) => j.tgChat || telegramOf(STATE_DIR)?.chat || "";
const jobs = new JobStore(STATE_DIR, jobSpawn, async (j, r) => {
  // Jeder Weg für sich: ein Fehler bei Telegram darf Mail und Push nicht verhindern
  return deliverAll([
  ["telegram", !j.telegram ? null : async () => {
    const token = telegramToken(STATE_DIR), chat = jobChat(j);
    if (!token || !chat) throw new Error("Telegram ist nicht eingerichtet");
    await sendTelegram(token, chat, runMessage(j, r));
  }],
  ["whatsapp", !j.whatsapp ? null : () => sendWhatsapp(j.waChat || "", runMessage(j, r))],
  // E-Mail verschickt die App selbst (SMTP), egal welche KI den Auftrag ausgeführt hat
  ["mail", !(j.email && FEATURES.mail && smtpReady()) ? null : async () => {
      const smtp = loadSmtp(STATE_DIR)!, en = L() === "en";
      const text = (r.ok ? "" : tr("Der Auftrag ist fehlgeschlagen.", L()) + "\n\n") + (r.text || r.error || tr("(keine Ausgabe)", L())) + "\n\n-- \n" + appName() + ", " + (en ? "job “" : "Auftrag „") + j.name + "“, " + new Date(r.at).toLocaleString(en ? "en-US" : "de-DE");
      await sendMail(smtp, smtpPass(STATE_DIR), j.email.split(/[\s,;]+/).filter(Boolean), (r.ok ? "" : tr("Fehlgeschlagen: ", L())) + j.name, text, undefined, appName());
  }],
  ["push", async () => { await pushHub.notifyAll({ title: tr(r.ok ? "Auftrag fertig: " : "Auftrag fehlgeschlagen: ", L()) + j.name, body: (r.text || r.error || "").slice(0, 180), pane: "" }); }],
  ]);
}, () => broadcastJobs(), undefined, (j): Record<string, string> => { const c = jobChat(j); return c ? { HERDR_TELEGRAM_CHAT: c } : {}; });
// Nur vollständig eingerichtet (mit Passwort, wenn ein Benutzer eingetragen ist); sonst schickt der Agent wie früher selbst
const smtpReady = () => { const s = loadSmtp(STATE_DIR); return !!s && (!s.user || !!smtpPass(STATE_DIR)); };
jobs.appMail = () => !!FEATURES.mail && smtpReady();
// Funktionsschalter Telegram aus: Aufträge schicken nichts per Telegram, auch wenn ihr eigener Schalter an ist
jobs.appTelegram = () => FEATURES.telegram !== false;
jobs.appWhatsapp = () => FEATURES.whatsapp;
// Funktionsschalter E-Mail aus: weder die App noch der Agent schickt eine Mail
jobs.mailOn = () => !!FEATURES.mail;
// Steht ein Neustart der App bevor (Update, Versionswechsel, PR-Test, Import), startet kein neuer Lauf mehr
jobs.hold = () => updateBusy;
setInterval(() => jobs.tick(), 30_000);

// Prompt-Verlauf (promptlog.ts): alles, was die App im Auftrag des Nutzers abschickt. Geht die Datei nicht auf, laufen die Prompts trotzdem
let promptLog: PromptLog | null = null;
try { promptLog = openPromptLog(STATE_DIR); } catch (e: any) { console.error("Prompt-Verlauf nicht verfügbar:", e?.message || e); }
const aboutPane = (id: string): Pick<PromptMeta, "pane" | "project" | "title" | "session"> => { const a = agentOf(id); return a ? { pane: a.id, project: a.project, title: plainTitle(a.title), session: a.sessionId } : { pane: id }; };
let promptsTimer: ReturnType<typeof setTimeout> | null = null;
usePromptLog(promptLog, () => { promptsTimer ??= setTimeout(() => { promptsTimer = null; broadcast({ type: "prompts" }); }, 400); },
  // Bekommt dieser Agent den Zusatz bei jeder Nachricht? Bei Befehlen (/compact) läuft der Hook nicht
  (kind, text, pane) => !isCommand(text) && !(pane && everyOff.has(pane)) && everyFor(kind) ? loadEveryPrompt(STATE_DIR) : "");
actions.onSent = (pane, text, opt, at) => {
  const a = agentOf(pane), src = opt.src!;
  const put = (model?: string | null) => recordPrompt({ ...aboutPane(pane), src, auto: opt.auto, at, agent: true, kind: a?.kind || "claude", model: model || "", parts: [{ k: "user", text, vars: opt.vars }] })();
  if (!a) { put(); return; }
  void session(a).then(i => cfgOf(a.sessionId, i, "model") ?? i?.model, () => "").then(put);
};
const promptImport = promptLog && new PromptImport({ log: promptLog, projectOf: cwd => projectOfDir(cwd), claudeDir: PROJECTS_DIR, codexDir: codexHome(), agyDir: agyDir(), opencodeDb: opencodeDb() });
const importPrompts = () => { void promptImport?.run().then(n => { if (n) broadcast({ type: "prompts" }); }); };
setTimeout(importPrompts, 5_000); setInterval(importPrompts, 60_000);
const promptsApi = promptRoutes({ log: () => promptLog, importing: () => !!promptImport?.running });

// Hintergrund-KI (Stufe 3): Anbieter für Optimierer, Zusammenfassung, Gespräch und Aufträge, siehe ai.ts
let aiSettings = loadAi(STATE_DIR);
const aiProvider = () => pickProvider(aiSettings, FEATURES.kinds || ["claude"]);
// KI für einen Aufruf: ausdrücklich gewählt (Verbessern, Gespräch), sonst die Hintergrund-KI. Nur, was eingerichtet ist (Katalog).
const aiEngine = (want?: unknown, area: ModelArea = "optimize"): Provider | string => {
  const e = want ? String(want) : areaDefault(area)?.engine || aiProvider();
  if (!e) return "Kein KI-Anbieter eingerichtet";
  return catalogOf(modelCatalogs(), e) ? e as Provider : "Diese KI ist hier nicht eingerichtet";
};
const aiCtx = (engine?: Provider | null): AiCtx | null => { const provider = engine || aiProvider(); return provider ? { provider, settings: aiSettings, key: aiKey(STATE_DIR), spawn: jobSpawn } : null; };
// Für Claude eigene Aufrufe (claude -p); ask bei allen anderen
const aiAsk = (engine?: Provider | null) => { const c = aiCtx(engine); return c && c.provider !== "claude" ? (a: Ask) => aiComplete(c, a) : undefined; };
// Aufträge: jeder Auftrag hat seinen Agent (engine) mit Modell und Effort aus dem Katalog
const jobEngines = () => (FEATURES.kinds || []).filter(k => JOB_ENGINES.includes(k));
jobs.check = (engine, model, effort) => {
  if (!jobEngines().includes(engine)) return "Dieser Agent ist hier nicht eingerichtet";
  const cat = catalogOf(modelCatalogs(), engine);
  if (!cat) return "Unbekannter Agent";
  // Ohne Modell wird der Effort an dem Modell geprüft, das dann läuft (Vorgabe für Aufträge)
  const r = pick(model ? cat : withGlobalModel(cat, areaDefault("job", { engine: cat.engine })), { model, effort }, true);
  return typeof r === "string" ? r : { model: model ? r.model || "" : "", effort: effort ? r.effort || "" : "" };
};
jobs.defaultEngine = () => { const p = areaDefault("job", { engines: jobEngines() })?.engine || aiProvider(); return p && jobEngines().includes(p) ? p : jobEngines()[0] || "claude"; };
jobs.resolveModel = j => {
  const cat = catalogOf(modelCatalogs(), j.engine || "claude");
  const r = cat && pick(withGlobalModel(cat, areaDefault("job", { engine: cat.engine })), { model: j.model || undefined, effort: j.effort || undefined }, false);
  return r && typeof r !== "string" ? { ...j, model: r.model || "", effort: r.effort || "" } : j;
};
jobs.runner = (j, prompt, timeoutMs) => {
  const env: Record<string, string> = jobChat(j) ? { HERDR_TELEGRAM_CHAT: jobChat(j) } : {};
  const sp: Spawn = (cmd, cwd, t) => jobSpawn(cmd, cwd, t, env);
  // Modell inzwischen nicht mehr in der Liste (z. B. von Codex abgekündigt): Vorgabe statt Fehlschlag
  const cat = catalogOf(modelCatalogs(), j.engine);
  const r = cat ? pick(withGlobalModel(cat, areaDefault("job", { engine: cat.engine })), { model: j.model || undefined, effort: j.effort || undefined }, false) : { model: j.model || undefined, effort: j.effort || undefined };
  const mo = typeof r === "string" ? {} : r;
  if (j.engine === "codex") return runCodexJob(sp, prompt, j.cwd, timeoutMs, mo);
  if (j.engine === "opencode") return runOpencodeJob(sp, prompt, j.cwd, timeoutMs, mo.model, mo.effort);
  if (j.engine === "agy") return runAgyJob(sp, prompt, j.cwd, timeoutMs, mo);
  return Promise.resolve(null);
};
// Ältere Aufträge liefen über die Hintergrund-KI (Claude oder Codex): einmal so festschreiben
jobs.migrate(() => (aiProvider() === "codex" && jobEngines().includes("codex") ? "codex" : "claude"));
// Modell der Hintergrund-KI aus ihrem Katalog: strict für Auswahlen der Oberfläche, sonst Vorgabe statt Unbekanntem
function aiModel(want: unknown, strict: boolean, engine?: string | null, area: ModelArea = "optimize"): { model?: string; effort?: string } | string {
  const p = engine || aiProvider(); if (!p) return "Kein KI-Anbieter eingerichtet";
  const cat = catalogOf(baseCatalogs(), p);
  if (!cat) return {};
  return pick(withGlobalModel(cat, areaDefault(area, { engine: cat.engine })), { model: want ? String(want) : undefined }, strict);
}
// Zusammenfassungen (Liste, Push „fertig“, agent_summary, Tagesrückblick, Übergabe): das gewählte Modell, sonst die KI für kurze
// Aufgaben mit ihrer Vorgabe, bei Claude Haiku
const sumPick = (): { engine: Provider | null; model?: string } => {
  const d = settings.modelDefaults?.summary;
  return d && catalogOf(baseCatalogs(), d.engine)?.models.some(m => m.id === d.model) ? { engine: d.engine as Provider, model: d.model } : { engine: aiProvider() };
};
const sumAsk = () => { const s = sumPick(), ask = s.engine ? aiAsk(s.engine) : undefined; return ask && ((a: Ask) => ask({ ...a, model: s.model ?? a.model })); };
const sumClaude = () => { const s = sumPick(); return (s.engine === "claude" && s.model) || "haiku"; };
const aiView = () => { const p = aiProvider(); return { ...aiSettings, hasKey: !!aiKey(STATE_DIR), effective: p, jobs: canRunJobs(FEATURES.kinds || []) }; };
function broadcastJobs() { const msg = JSON.stringify({ type: "jobs" }); for (const c of clients) { try { c.send(msg); } catch {} } }

// Gespräche je Agent; nach 10 Minuten ohne Nachricht beendet
const talks = new Map<string, Talk>();
// Auftrag aus dem Gespräch an den Agent: arbeitet er gerade, in die Warteschlange, sonst direkt. true = eingereiht
async function talkForward(id: string, task: string): Promise<boolean> {
  const cur = agentOf(id);
  if (cur && holdsBack(cur)) { queue.push(id, task, undefined, homeOf(cur), { src: "talk" }); scheduleState(); return true; }
  await actions.sendPrompt(id, task, { src: "talk" });
  return false;
}
const talkEng = new Map<string, string>();   // welche KI das Gespräch führt (für den Namen in der Oberfläche)
setInterval(() => { for (const [k, t] of talks) if (Date.now() - t.last > 10 * 60_000) { t.close(); talks.delete(k); } }, 60_000);

// Früher stand die KI fürs Gespräch zusätzlich bei der Stimme (tts.json) und ging der Vorgabe vor. Einmal übernehmen, danach gibt
// es nur noch die eine Wahl unter Modelle
{
  const te = talkEngine(STATE_DIR) || (talkModel(STATE_DIR, aiProvider() || "claude") ? aiProvider() || "" : "");
  if (te) {
    const model = talkModel(STATE_DIR, te) || catalogOf(baseCatalogs(), te)?.model;
    if (model) { settings = { ...settings, modelDefaults: { ...settings.modelDefaults, talk: { engine: te as Provider, model } } }; writeJson("settings.json", settings); }
    saveTts(STATE_DIR, { talkEngine: "", talkModel: "", talkModels: Object.fromEntries(TALK_ENGINES.map(e => [e, ""])) });
  }
}

// Geteilte Inhalte (Teilen-Menü des Handys): bis zur Wahl des Agents eine Stunde aufgehoben
const shares = new Map<string, { at: number; title: string; text: string; url: string; files: { path: string; name: string; img: boolean }[] }>();
// Startauftrag, den ein blockierendes Terminal (z. B. Ordner-Vertrauen) aufhält: geht raus, sobald der Agent frei ist
actions.onPending = (pane, text, cwd, meta) => { queue.push(pane, text, undefined, cwd || homeOf(agentOf(pane)), meta); scheduleState(); };
const queue = new PromptQueue(join(STATE_DIR, "queue.json"));
// Neue Nachricht einreihen statt senden: der Agent arbeitet, seine Warteschlange wird gerade zusammengefasst (queuemerge.ts),
// davor steht noch ein Wechsel von Modell oder Effort (queuedeliver.ts) oder sein Kostendeckel ist erreicht und du hast noch
// nicht entschieden (waechter.ts)
const atCap = (id: string) => { const a = agentOf(id); return !!a && !!waechter?.capped(a); };
queue.paused = atCap;
const holdsBack = (a: Agent) => a.status === "working" || queue.locked(a.id) || delivery.waits(a.id) || atCap(a.id);
const prc = new PrComments(join(STATE_DIR, "prcomments.json"), exec);
// Dieselbe Nachricht an denselben Agent kurz hintereinander nur einmal (server/doppelt.ts)
const doppelt = new Doppelsperre();
// Agents, an die gerade eine Nachricht aus der Warteschlange geht (Statuswechsel und Wiederholung teilen sich das).
// Auch dringendes Senden per MCP (urgent.ts) trägt den Agent hier ein, damit nach seinem Esc nichts aus der Warteschlange dazwischenkommt.
const delivering = new Set<string>();
const delivery = new QueueDelivery({
  queue, delivering,
  agent: id => { const a = agentOf(id); if (!a) return undefined; dropStale(a); return { status: a.status, home: homeOf(a) }; },
  send: (id, text, meta) => actions.sendPrompt(id, text, meta), apply: applyCfg,
  changed: () => scheduleState(), log: m => console.error("Warteschlange:", m),
});
const cfgNotes = new CfgNotes(readJson("cfgnotes.json", {}), v => writeJson("cfgnotes.json", v));
// Warteschlange eines Agents anhalten; eine laufende Zustellung erst abwarten (höchstens etwa 10 s)
async function holdQueue(id: string): Promise<() => void> {
  for (let i = 0; delivering.has(id); i++) {
    if (i >= 50) throw new ActionError(409, "Gerade geht eine eingereihte Nachricht an diesen Agent. Gleich noch einmal versuchen.");
    await Bun.sleep(200);
  }
  delivering.add(id);
  let done = false;
  return () => { if (done) return; done = true; delivering.delete(id); scheduleState(); };
}
const activity = new Activity();
let waechter!: Waechter;   // Hänger-Wächter und Budget, unten nach pushHub angelegt
// Sprache für Push-Nachrichten und Mails: die zuletzt in der App gewählte
const L = () => settings.lang || "en";
// Name der App (Einstellungen), auch Absendername von Mails
const appName = () => settings.name || "herdr";
const appIcons = new AppIcons(STATE_DIR);
setAppLang(L());
if (!SLEEP_HOURS.includes(settings.sleepHours)) settings.sleepHours = DEFAULT_SLEEP_HOURS;
// Lieblingsprojekte (Ordnernamen im Projektordner), siehe projects.ts
let favorites: string[] = cleanFavorites(readJson("project-favorites.json", []));
// Stummgeschaltete Agents (Schlüssel siehe agentlist.ts): melden per Push nur noch Freigaben
let mutes: string[] = readJson("mutes.json", []);
// Stummgeschaltete Projekte (Projektname): von ihren Agents kommt gar kein Push, auch keine Freigabe
let projectMutes: string[] = readJson("mute-projects.json", []);
const projectMuted = (a: { project: string }) => projectMutes.includes(a.project);
// Farbe je Projekt im Kasten der Agent-Liste, einmal vergeben und dann fest
const projectColor = projectColors(readJson("project-colors.json", {}), all => writeJson("project-colors.json", all));
// Gesendete "!"-Zeilen aus Codeblöcken: Sitzung|Zeile -> Zeitpunkt, damit jedes Gerät "Gesendet" anzeigt
const RUNSENT_MAX = 500;
let runSent: Record<string, number> = readJson("runsent.json", {});
const runSentKey = (a: Agent, line: string) => (a.sessionId || a.id) + "|" + line;
function markRunSent(a: Agent, line: string) {
  runSent[runSentKey(a, line)] = Date.now();
  const ks = Object.keys(runSent).sort((x, y) => runSent[y] - runSent[x]);
  for (const k of ks.slice(RUNSENT_MAX)) delete runSent[k];
  writeJson("runsent.json", runSent);
}
function runSentOf(a: Agent): Record<string, number> {
  const pre = (a.sessionId || a.id) + "|", out: Record<string, number> = {};
  for (const [k, v] of Object.entries(runSent)) if (k.startsWith(pre)) out[k.slice(pre.length)] = v;
  return out;
}
let seen: Record<string, number> = readJson("seen.json", {});
// Schlafende Agents: beendet, um RAM zu sparen, mit einem Tipp wieder aufzuwecken (siehe sleep.ts)
let sleeping: Sleeper[] = readJson("sleeping.json", []);
// Ausgeblendete oder erledigte verworfene Nachrichten (cache-tax), nach uuid des Verlaufseintrags
let dismissedDrops: Record<string, number> = pruneDismissed(readJson("dropped.json", {}));
// Agents mit angehaltener Nachricht: warten auf deine Entscheidung (stateJson setzt, effStatus und pushHeld nutzen es)
const heldDrops = new HeldDrops();
let pushHeld: (a: Agent, drop: { id: string; title: string }) => void = () => {};
function dropOf(a: Agent, i: SessionInfo | null) {
  const d = i?.dropped;
  if (!d || a.status === "working" || dismissedDrops[d.id]) return null;
  return { id: d.id, ...describeDrop(d.reason), msg: matchSent(actions.lastSent.get(a.id), d.at) };
}
export const hooks = { onStatus: [] as ((a: Agent, from: Status, to: Status, s: Settings) => void)[] };

let verify: ((r: Request) => Promise<{ email: string } | null>) | null = null;
if (CFG.auth.kind === "cloudflare") verify = accessVerifier(CFG.auth.issuer, CFG.auth.aud, CFG.auth.emails);
// Eigene Anmeldung: Sitzungs-Cookie nach Passwort plus TOTP oder Passkey
const LOCAL = CFG.auth.kind === "local" ? new LocalAuth(STATE_DIR, ORIGIN) : null;
if (LOCAL) {
  verify = async r => (LOCAL.check(r) ? { email: "" } : null);
  if (!LOCAL.configured()) console.error("Anmeldung: noch kein Passwort gesetzt. Auf dem Server: bun server/authcli.ts passwort");
}
// Ohne Anmeldung erreichbar: die Login-Seite und was sie braucht
const LOGIN_FILES = new Set(["/login.js", "/theme.js", "/app.css", "/favicon.svg", "/favicon.ico", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest", "/i18n.js", "/lang-en.js"]);
async function loginRoute(req: Request, url: URL, ok: boolean, ip: string): Promise<Response | null> {
  const p = url.pathname;
  if (req.method === "GET" && p === "/login") return ok ? new Response(null, { status: 302, headers: { location: "/" } }) : serveStatic("/login.html", req);
  if (req.method === "GET" && (LOGIN_FILES.has(p) || /^\/fonts\/[a-z0-9-]+\.woff2$/.test(p))) return serveStatic(p, req);
  if (!p.startsWith("/api/auth/") || req.method !== "POST" || ["/api/auth/logout-all"].includes(p) || p.startsWith("/api/auth/passkey/register") || p.startsWith("/api/auth/totp")) return null;
  if (!checkCsrf(req)) return fail(403, "Anfrage abgelehnt");
  const b: any = await req.json().catch(() => ({}));
  const ua = req.headers.get("user-agent") || "";
  const withCookie = (token: string) => new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": LOCAL!.cookie(token) } });
  try {
    if (p === "/api/auth/login") {
      const r = await LOCAL!.login(String(b.password || ""), b.code ? String(b.code) : undefined, b.ticket ? String(b.ticket) : undefined, ua, ip);
      return r.token ? withCookie(r.token) : json({ step: "totp", ticket: r.ticket });
    }
    if (p === "/api/auth/passkey/options") return json({ challenge: LOCAL!.challenge(), rpId: LOCAL!.rpId, passkeys: LOCAL!.status().passkeys.length });
    if (p === "/api/auth/passkey/login") return withCookie(await LOCAL!.passkeyLogin(b, ua, ip));
    if (p === "/api/auth/logout") { LOCAL!.logout(req); return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "set-cookie": LOCAL!.clearCookie() } }); }
  } catch (e) { if (e instanceof AuthError) return e.totp === undefined ? fail(e.status, e.message) : json({ error: e.message, totp: e.totp }, e.status); throw e; }
  return null;
}

// Verlaufsdaten je Agent, zwischengespeichert nach Sitzung und Änderungszeit der Datei (siehe feedcache.ts)
const sessionCache = new FeedCache<SessionInfo | null>();
const sessions = sessionCache.map;
// Verlaufsdatei eines Claude-Agents: Startordner der Pane, aktueller Ordner, sonst Suche über alle Projektordner
// (transcript.ts, findTranscript). Nie nur der aktuelle Ordner: der wandert mit laufenden Befehlen.
function claudeFile(a: { sessionId: string | null; cwd: string; home?: string }): string | null {
  return a.sessionId ? findTranscript(a.sessionId, [a.home, a.cwd]) : null;
}
function mtimeOf(a: Agent): number {
  if (!a.sessionId) return 0;
  if (a.kind === "codex" || a.kind === "agy" || a.kind === "opencode") return agentLogMtime(a.kind, a.sessionId);
  const f = claudeFile(a);
  try { return f ? statSync(f).mtimeMs : 0; } catch { return 0; }
}
async function session(a: Agent): Promise<SessionInfo | null> {
  const other = a.kind === "codex" || a.kind === "agy" || a.kind === "opencode";
  const file = other ? null : claudeFile(a);
  const m = mtimeOf(a), key = (a.kind || "claude") + "|" + (other ? a.cwd : file || "") + "|" + (a.sessionId || "");
  const c = sessionCache.get(a.id, key, m);
  if (c) return c.info;
  let info: SessionInfo | null = null;
  try {
    if (a.sessionId && m) info = other ? await readAgentLog(a.kind, a.sessionId, a.cwd) : file ? await readSessionFile(file) : null;
  } catch (e) { console.error("Verlauf:", e); }
  sessionCache.set(a.id, key, m, info);
  return info;
}
// Chat zeigt den Bildschirm statt des Verlaufs, obwohl der Agent eine Sitzung hat: protokollieren (chatfallback.ts)
const chatFallbacks = new ChatFallbacks(join(STATE_DIR, "chat-fallbacks.jsonl"));
function noteFallback(a: Agent, reason: FallbackReason, screen: string) {
  void (async () => {
    const sid = a.sessionId!, file = a.kind === "claude" ? claudeFile(a) : null;
    const transcript = reason === "parse-failed" && file ? await readTail(file, 4000).catch(() => "") : "";
    const expected = a.kind === "claude" ? [...new Set([a.home, a.cwd].filter((d): d is string => !!d).map(d => transcriptPath(d, sid)))] : [];
    chatFallbacks.record({ reason, pane: a.id, kind: a.kind, version: await agentVersion(a.kind || "claude").catch(() => ""), project: a.project, status: a.status,
      cwd: a.cwd, home: a.home, sessionId: sid, expected, screen, ...(transcript ? { transcript } : {}) });
  })().catch(e => console.error("Chat-Rückfall:", e));
}

// Tipps des Plugins "You should know": Datei nur neu lesen, wenn sie sich geändert hat
const TIP_FILE = tipStoreFile();
let tipMtime = -1, usageMtime = 0;
function tipMtimeNow() { try { return TIP_FILE ? statSync(TIP_FILE).mtimeMs : 0; } catch { return 0; } }

const readVisible = async (id: string): Promise<string> => (await call("pane.read", { pane_id: id, source: "visible" }).catch(() => null))?.read?.text ?? "";

const cmdCache = new Map<string, { at: number; list: Cmd[] }>();
// Startbildschirm neuer Claude-Sitzungen (noch kein Verlauf): Modell und Effort stehen nur dort, 10 s zwischengespeichert
// Modell/Effort aus dem App-Menü: Claude startet mit --model neu, schreibt das aber erst mit der nächsten Antwort in den Verlauf.
// Bis dahin gilt die Wahl aus dem Menü, danach wieder der Verlauf.
const cfgSet = new Map<string, { model: string | null; effort: string | null; at: number }>();
function cfgOf(sid: string | null, i: { cfgAt: number } | null | undefined, k: "model" | "effort"): string | null {
  const c = sid ? cfgSet.get(sid) : undefined;
  return c && c[k] && c.at > (i?.cfgAt ?? 0) ? c[k] : null;
}
const welcomeCache = new Map<string, { at: number; w: Welcome | null }>();
async function welcomeOf(id: string): Promise<Welcome | null> {
  const c = welcomeCache.get(id);
  if (c && Date.now() - c.at < 10_000) return c.w;
  const w = parseWelcome(await readVisible(id));
  welcomeCache.set(id, { at: Date.now(), w });
  return w;
}
// Codex-Modus (Standard oder Plan) steht nur in der Fußzeile: 5 s zwischengespeichert, ohne Fußzeile gilt der letzte Stand
const codexModeCache = new Map<string, { at: number; mode: string | null }>();
async function codexModeOf(id: string): Promise<string | null> {
  const c = codexModeCache.get(id);
  if (c && Date.now() - c.at < 5_000) return c.mode;
  const mode = codexMode(await readVisible(id)) ?? c?.mode ?? null;
  codexModeCache.set(id, { at: Date.now(), mode });
  return mode;
}
// opencode: Modus und Effort (Variante) stehen in der Eingabezeile, ebenso 5 s zwischengespeichert
const ocFootCache = new Map<string, { at: number; f: { mode: string; effort: string } | null }>();
async function ocFootOf(id: string): Promise<{ mode: string; effort: string } | null> {
  const c = ocFootCache.get(id);
  if (c && Date.now() - c.at < 5_000) return c.f;
  const raw = ocFooter(await readVisible(id));
  const f = raw ? { mode: raw.mode, effort: ocEffort(raw.variant) } : c?.f ?? null;
  ocFootCache.set(id, { at: Date.now(), f });
  return f;
}
// Laufende Hintergrund-Agents von Claude (Liste unter der Fußzeile), 5 s zwischengespeichert. Für den Stopp-Knopf:
// Esc erreicht sie nicht, die App bietet dann an, sie mitzustoppen.
const bgCache = new Map<string, { at: number; n: number }>();
async function bgOf(id: string): Promise<number> {
  const c = bgCache.get(id);
  if (c && Date.now() - c.at < 5_000) return c.n;
  const n = parseBgAgents(await readVisible(id));
  bgCache.set(id, { at: Date.now(), n });
  return n;
}
// Modus und Effort eines laufenden Agents: Codex und opencode vom Bildschirm, sonst aus dem Verlauf
async function liveCfg(a: Agent, i: SessionInfo | null, welcome?: { effort?: string | null } | null): Promise<{ mode: string | null; effort: string | null }> {
  const effort = cfgOf(a.sessionId, i, "effort") ?? i?.effort ?? welcome?.effort ?? null;
  if (a.kind === "codex") return { mode: await codexModeOf(a.id), effort };
  if (a.kind === "opencode") { const f = await ocFootOf(a.id); return { mode: f?.mode ?? i?.mode ?? null, effort: f?.effort ?? effort }; }
  return { mode: i?.mode ?? null, effort };
}
// Fenstertitel "Claude Code" sagt nichts, dann lieber den Projektnamen zeigen
const plainTitle = (t: string) => /^[^\p{L}]*claude( code)?[^\p{L}]*$/iu.test(t) ? "" : t;
async function stateJson() {
  const s = poller.snapshot;
  if (s.ok) try { everyOff.sync(s.agents); } catch (e) { console.error("Zusatz je Chat:", e); }
  const agents = await Promise.all(s.agents.map(async (a: Agent) => {
    const i = await session(a);
    const hidden = lookForQuestion(a, !!(i?.openTool || i?.awaitsReply));
    if (hidden) maybeBlocked.add(a.id); else maybeBlocked.delete(a.id);
    const dialog = a.status === "blocked" || hidden ? await actions.dialog(a.id).catch(() => null) : null;
    // Codex mit offener, aber unbekannter Auswahl (Auffangnetz) wartet ebenso auf dich
    if (hidden && (dialog || (a.kind === "codex" && codexWaitPanel(actions.lastScreen(a.id))))) a = { ...a, status: "blocked" };
    // Von einem Plugin angehaltene Nachricht (cache-tax): wartet auf deine Entscheidung, Liste und Mitteilung wie bei einer Freigabe
    const drop = dropOf(a, i);
    if (heldDrops.update(a.id, drop && i?.dropped ? { id: drop.id, at: i.dropped.at } : null)) pushHeld(a, drop!);
    const tip = tipInfo(TIP_FILE, a.sessionId);
    const lastActive = i?.last || mtimeOf(a) || null;
    // Token-Verbrauch der Sitzung samt Subagents; liest nur, was seit dem letzten Mal dazugekommen ist
    const tp = a.kind === "claude" ? claudeFile(a) || "" : "";
    const welcome = !i && a.kind === "claude" ? await welcomeOf(a.id) : null;
    const live = await liveCfg(a, i, welcome);
    const bg = a.kind === "claude" && a.status === "working" ? await bgOf(a.id) : 0;
    const usage = tp ? await sessionUsage(tp, tp.replace(/\.jsonl$/, "") + "/subagents").catch(() => null) : null;
    return { ...a, title: plainTitle(a.title), projectColor: projectColor(a.project), origin: originOf(origins, a), autonomous: isAuto(autoAgents, a.id) || undefined, every: everyFor(a.kind || "claude") ? !everyOff.has(a.id) : undefined, welcome, usage, held: drop ? { title: drop.title } : undefined, muted: isListed(mutes, a), projectMuted: projectMuted(a), seen: isSeen(seen, { ...a, lastActive }), dialog, tip, lastActive, browserAt: i?.browserAt ?? 0, ctx: i?.ctx ?? 0, ctxTok: i?.ctxTok ?? 0, ctxWin: i?.ctxWin ?? 0, model: cfgOf(a.sessionId, i, "model") ?? i?.model ?? welcome?.modelId ?? null, effort: live.effort, mode: live.mode, plan: i?.plan ?? [], subs: i?.subs ?? 0, ...(bg ? { bg } : {}), ...queueView(a.id), prNew: prc.count(a), stallAt: waechter.stallAt(a.id), budget: waechter.view(a), hasHistory: !!i, handoff: handoffCommand(a.kind, homeOf(a) || a.cwd, a.sessionId, actions.codexFullAccess()), ...marksOf(leadStore, { id: a.id, home: homeOf(a) || "" }) };
  }));
  claudeRunning = agents.filter(a => a.kind === "claude").map(a => a.model);
  updateClaudeNames();
  // Schläfer im Worktree wie laufende Agents dem Hauptprojekt zuordnen; blockierte Worktrees zeigt die App mit Grund
  const sleepers = sleeping.map(x => { const e = groupOf(x.cwd, x.sessionId), project = e ? basename(e.main) : x.project; return { ...x, project, projectColor: projectColor(project), origin: originOf(origins, { id: "", sessionId: x.sessionId }), ...(e ? { proj: e.main, ...(e.branch ? { branch: e.branch } : {}) } : {}) }; });
  const worktrees = wts.filter(e => e.blocked && !e.removedAt).map(e => ({ name: e.name, main: e.main, branch: e.branch, blocked: e.blocked! }));
  // Lieblingsprojekte als volle Pfade wie projDir in der App, nur vorhandene Ordner
  const favs = favorites.map(n => join(PROJECTS_ROOT, n)).filter(d => { try { return statSync(d).isDirectory(); } catch { return false; } });
  const archivedDirs = archived.map(n => join(PROJECTS_ROOT, n)).filter(d => { try { return statSync(d).isDirectory(); } catch { return false; } });
  return { ...s, agents, disk: rootDisk(), claudeNames: claudeNamesKey, sleeping: sleepers, ended: { n: shownEnded().length, rev: endedRev }, worktrees, missions: openMissions(), favorites: favs, archived: archivedDirs, mutedProjects: projectMutes, projectsRoot: PROJECTS_ROOT, browser: !!BROWSER && FEATURES.browser, assistant: ASSISTANT && FEATURES.assistant ? { url: ASSISTANT.url } : null, features: FEATURES, ai: { provider: aiProvider(), jobs: canRunJobs(FEATURES.kinds || []) }, previews, previewOrigin: PREVIEW_ORIGIN, inboxOrigin: INBOX_ORIGIN, ...(bugs ? { bugs: bugs.items.length } : {}), voice: !!voiceProvider(STATE_DIR, GROQ_KEY_FILE), usage: claudeUsage(), usageCodex: codexUsageNow(),
    staleAccounts: staleNow().map(a => ({ id: a.id, kind: a.kind, project: a.project, title: plainTitle(a.title) || a.project, status: a.status, pending: accountRestarts.has(a.id) || accountRunning.has(a.id) })) };
}

// Fehlermeldungen (bugs.ts), null ohne Freischaltung; eingerichtet weiter unten
let bugs: Bugs | null = null;

// WebSocket-Verteilung
const clients = new Set<any>();
function broadcast(msg: unknown) {
  const t = JSON.stringify(msg);
  for (const c of clients) { try { c.send(t); } catch {} }
}
// Nie zwei stateJson gleichzeitig: sonst kann ein älterer Stand als letzter an die Apps gehen
const scheduleState = coalesce(async () => { broadcast({ type: "state", data: await stateJson() }); }, 50, e => console.error("Zustand:", e));
poller.addEventListener("snapshot", scheduleState);
// Speicherplatz (Leiste über den Statuszahlen): auch ohne Agent-Ereignisse aktuell halten, gesendet wird nur bei Änderung
let diskKey = JSON.stringify(rootDisk());
setInterval(() => { const k = JSON.stringify(rootDisk()); if (k !== diskKey) { diskKey = k; if (clients.size) scheduleState(); } }, 15_000);
// Wartende Agents: ändert sich die Frage ohne Statuswechsel (Teilfragen), sofort neu verteilen
const dialogWatch = new DialogWatch();
// Agents, bei denen herdr nicht "wartet" meldet, aber ein Werkzeug offen ist (siehe stateJson)
const maybeBlocked = new Set<string>();
// Davon die mit sichtbarer Frage: sie warten auf dich, obwohl herdr es nicht meldet (push.ts). Die Mitteilung setzt pushHidden (unten)
const hiddenQs = new HiddenQuestions(Date.now() + 30_000);
// Leitagent mit Plan, der auf deine Freigabe wartet: zählt wie eine angehaltene Nachricht als wartend
const effStatus = (a: Agent): Status => heldStatus(shownStatus(a, maybeBlocked.has(a.id), hiddenQs), heldDrops.has(a.id) || awaiting(openMission(leadStore, a.id)));
let pushHidden: (a: Agent) => void = () => {};
let dialogBusy = false;
const trusted = new Set<string>();
// Fragt der Agent trotz Eintrag vor dem Start (z. B. weil eine andere Sitzung die Datei gleichzeitig geschrieben hat)
const ownProject = (a: Agent) => { const h = homeOf(a) || ""; return !!h && freshProjects.has(groupOf(h)?.main ?? h, !!settings.autoTrust); };
const unknownScreens = new UnknownScreens(join(STATE_DIR, "unknown-screens"), u => {
  const msg = "Codex " + (u.version || "") + " zeigt in " + u.project + " eine Ansicht, die die App nicht kennt. Im Chat gibt es dafür vorerst nur die Tasten-Karte. Bildschirm gespeichert: " + u.file;
  console.log("Unbekannte Codex-Ansicht:", u.pane, u.file);
  activity.add({ s: "notify", pane: u.pane, project: u.project, w: "Unbekannte Codex-Ansicht", d: msg + "\n\n" + u.text.slice(0, 1500) });
  sysMessage(msg + "\n\n" + u.text.slice(0, 1500));
});
// Selbsttest nach einem Codex-Update: läuft einmal je neuer Version (zwei Minuten nach dem Start, dann alle sechs Stunden geprüft)
let selftestRunning = false;
async function codexSelftest(why: string) {
  if (selftestRunning) return;
  selftestRunning = true;
  try {
    const version = await codexVersion();
    const r = await runSelftest({ call, actions, version, codexHome: codexHome(), dir: join(homedir(), ".cache", "herdr-app", "codex-selbsttest-" + Date.now().toString(36)),
      saveScreen: screenSaver(join(STATE_DIR, "unknown-screens"), version) });
    writeJson("codex-selftest.json", r);
    const msg = selftestMessage(r);
    console.log("Codex-Selbsttest (" + why + "):", msg);
    activity.add({ s: "notify", pane: "", project: "herdr-pocket", w: r.ok ? "Codex-Selbsttest bestanden" : "Codex-Selbsttest mit Problemen", d: msg });
    sysMessage(msg);
    if (!r.ok) void pushHub.notifyAll({ title: tr("Codex-Selbsttest mit Problemen", L()), body: msg.slice(0, 180), pane: "" }).catch(() => {});
  } catch (e) { console.error("Codex-Selbsttest:", e); }
  finally { selftestRunning = false; }
}
async function selftestIfNewCodex() {
  if (!(FEATURES.kinds || []).includes("codex")) return;
  const v = await codexVersion();
  const last = readJson<SelftestResult | null>("codex-selftest.json", null);
  if (v && v !== last?.version) await codexSelftest("neue Version " + v);
}
setTimeout(() => { void selftestIfNewCodex(); setInterval(() => void selftestIfNewCodex(), 6 * 3600_000); }, 120_000);
setInterval(async () => {
  if (dialogBusy) return; dialogBusy = true;
  try {
    const blocked = poller.snapshot.agents.filter(a => a.status === "blocked" || maybeBlocked.has(a.id));
    dialogWatch.keepOnly(blocked.map(a => a.id));
    hiddenQs.keepOnly(blocked.map(a => a.id));
    let changed = false;
    for (const a of blocked) {
      const d = await actions.dialog(a.id).catch(() => null);
      // Ordner-Vertrauen nur auf ausdrücklichen Wunsch (Einstellung) oder im selbst angelegten Projekt bestätigen, sonst als Karte zeigen
      if (d && d.kind === "trust" && !trusted.has(a.id + d.hash) && (settings.autoTrust || ownProject(a))) {
        trusted.add(a.id + d.hash);
        if (await actions.autoTrust(a.id).catch(() => false)) { console.log("Ordner-Vertrauen bestätigt:", a.id, d.detail); changed = true; continue; }
      }
      // Frage, die herdr nicht als "wartet" meldet (Claude Code 2.1.346, Codex nach dem Plan): beim Erscheinen wie eine Freigabe melden
      if (hiddenQs.update(a.id, a.status === "blocked", d?.hash ?? null)) pushHidden(a);
      // Codex wartet auf etwas Unbekanntes (keine Erkennung): Tasten-Karte im Chat, einmal melden
      let key = d ? d.hash : null;
      if (!d && a.kind === "codex") {
        const screen = actions.lastScreen(a.id);
        const panel = parsePanel(screen) ? null : codexWaitPanel(screen, a.status === "blocked");
        if (panel) key = "p:" + Bun.hash(panel.text).toString(36);
        unknownScreens.check(a.id, a.project, await codexVersion(), panel, screen);
      }
      if (dialogWatch.update(a.id, key)) { changed = true; broadcast({ type: "feed", pane: a.id }); }
    }
    unknownScreens.keepOnly(blocked.map(a => a.id));
    if (changed) scheduleState();
  } finally { dialogBusy = false; }
}, 1000);

// Verläufe beobachten: geänderte Datei heißt neuer Feed
let codexUsageKey = "", staleKey = "";
const lastMtime = new Map<string, number>();
const lastSid = new Map<string, string>();
setInterval(() => {
  const um = (() => { try { return statSync(join(STATE_DIR, "usage.json")).mtimeMs; } catch { return 0; } })();
  if (um !== usageMtime) { usageMtime = um; scheduleState(); usageAlerts(); }
  // Codex-Abo: steht in der neuesten Verlaufsdatei, bei Änderung neu senden
  if ((FEATURES.kinds || []).includes("codex")) { const cu = JSON.stringify(codexUsageNow()); if (cu !== codexUsageKey) { codexUsageKey = cu; scheduleState(); usageAlerts(); } }
  // Sitzungen mit vorherigem Konto: Hinweis in der App aktualisieren
  const sk = staleNow().map(a => a.id).join(",");
  if (sk !== staleKey) { staleKey = sk; scheduleState(); }
  const tm = tipMtimeNow();
  if (tm !== tipMtime) { const first = tipMtime < 0; tipMtime = tm; if (!first) { scheduleState(); for (const a of poller.snapshot.agents) broadcast({ type: "feed", pane: a.id }); } }
  for (const a of poller.snapshot.agents) {
    // Neustart oder /clear: herdr meldet kurz keine Sitzung. Kommt sie wieder, ohne dass der Verlauf sich ändert
    // (claude --resume schreibt erst mit der nächsten Nachricht), müssen Chat und Kopfzeile trotzdem neu laden.
    const sid = a.sessionId || "";
    if (lastSid.has(a.id) && lastSid.get(a.id) !== sid) { broadcast({ type: "feed", pane: a.id }); scheduleState(); }
    lastSid.set(a.id, sid);
    const m = mtimeOf(a);
    if (m && lastMtime.get(a.id) !== m) {
      const first = !lastMtime.has(a.id);
      lastMtime.set(a.id, m);
      if (!first) { broadcast({ type: "feed", pane: a.id }); scheduleState(); }
    }
  }
}, 1000);

poller.addEventListener("status", (e: any) => {
  const { agent, from, to } = e.detail as { agent: Agent; from: Status; to: Status };
  try {
    const entry = activity.add({ s: to, pane: agent.id, project: agent.project, w: LABEL[to], d: agent.title });
    broadcast({ type: "activity", entry });
  } catch (err) { console.error("Aktivität:", err); }
  try {
    // Läuft schon eine Zustellung (Wiederholung alle 20 s), nicht eine zweite Nachricht hinterher tippen (delivering)
    deliverQueued(agent.id, to);
  } catch (err) { console.error("Warteschlange:", err); }
  for (const h of hooks.onStatus) { try { h(agent, from, to, settings); } catch (err) { console.error(err); } }
});

// Nachrichten für einen Agent, dessen Pane inzwischen ein anderer Agent (anderer Ordner) hat: nicht zustellen, melden
function dropStale(a: { id: string; project: string; cwd: string; home?: string }) {
  for (const e of queue.stale(a.id, homeOf(a))) {
    const entry = activity.add({ s: "end", pane: a.id, project: a.project, w: "Nachricht nicht zugestellt, der Agent dafür läuft nicht mehr", d: e.cfg ? [e.cfg.model, e.cfg.effort].filter(Boolean).join(", ") : e.text.slice(0, 4000) });
    broadcast({ type: "activity", entry });
  }
}

// Nächste fällige Nachricht aus der Warteschlange zustellen, wenn der Agent fertig ist und nichts anderes gerade zustellt.
// status: frisch bekannter Status, wenn der Snapshot noch hinterherhinkt (nach einem Abbruch per Esc)
function deliverQueued(id: string, status?: Status) { void delivery.next(id, status).catch(e => console.error("Warteschlange:", e)); }
// Modell oder Effort eines Agents umstellen, sofort oder aus der Warteschlange. Kehrt erst zurück, wenn der Agent mit den
// neuen Werten bereit ist; erst dann kommt der Hinweis in den Chat (cfgnotes.ts)
async function applyCfg(id: string, cfg: CfgWish) {
  // Offene Frage: das Beenden würde sie wegwerfen
  const dialog = await actions.dialog(id).catch(() => null);
  const a = agentOf(id);
  if (!a || dialog || a.status === "working" || a.status === "blocked") throw new CfgBusy("Der Agent ist gerade beschäftigt");
  if (!a.sessionId || !(await session(a))) throw new ActionError(409, "Modell und Effort gehen erst, wenn die Sitzung eine Nachricht hat");
  // Claude: früher hier gewähltes mitgeben, sonst nähme der Neustart dafür wieder die Vorgabe
  const old = a.kind === "claude" ? cfgSet.get(a.sessionId) : undefined;
  const model = cfg.model || old?.model || undefined, effort = cfg.effort || old?.effort || undefined;
  await actions.setConfig(id, { model, effort });
  if (await actions.waitReady(id) === "timeout") throw new ActionError(504, "Der Agent ist nach der Umstellung nicht wieder bereit");
  // Nach einem Neustart fehlen Agent oder Sitzung kurz im Snapshot: erst abwarten, sonst hinge der nächste Eintrag der
  // Warteschlange bis zur Wiederholung oder ein weiterer Wechsel hielte die Sitzung für unbekannt (höchstens 10 s)
  for (let i = 0; i < 50; i++) {
    const x = agentOf(id);
    if (x?.sessionId && (x.status === "idle" || x.status === "done")) break;
    await Bun.sleep(200);
  }
  cfgSet.set(a.sessionId, { model: model || null, effort: effort || null, at: Date.now() });
  cfgNotes.add(a.sessionId, cfg);
  ocFootCache.delete(id); sessions.delete(id);
  broadcast({ type: "feed", pane: id });
}
// Zusammenfassen wartender Nachrichten (queuemerge.ts): Zahl der zusammenfassbaren und ob die Warteschlange dafür gerade steht
function queueView(id: string) {
  const now = delivery.applying(id), l = queue.list(id), n = mergeGroup(l.filter(e => !queue.moving(e.id))).length;
  return { queue: [...(now ? [{ id: now.id, text: "", cfg: now.cfg, applying: true }] : []), ...l.map(({ src, vars, auto, ...e }) => queue.moving(e.id) ? { ...e, moving: true } : e)], ...(n ? { qmerge: n } : {}), ...(queue.locked(id) ? { qlock: true } : {}) };
}
const mergeDeps: MergeDeps = {
  queue, delivering: id => delivering.has(id), freed: id => deliverQueued(id), changed: () => scheduleState(), sleep: ms => Bun.sleep(ms),
  dropStale: id => { const a = agentOf(id); if (a) dropStale(a); },
  async ask(system, user, b, x) {
    const e = aiEngine(b.engine); if (!PROVIDERS.includes(e as Provider)) throw new MergeError(400, e);
    const mo = aiModel(b.model, true, e); if (typeof mo === "string") throw new MergeError(400, mo);
    return askText(jobSpawn, system, new Marked(user, x.vars), mo.model || "haiku", "/tmp", aiAsk(e as Provider), { ...aboutPane(x.id), src: "merge", ask: x.ask });
  },
};
const remoteMerge = new RemoteMerge(mergeDeps);
// Sperre abgelaufen (Fenster ohne Verbindung oder zu lange offen): Wartendes geht wieder raus
setInterval(() => { for (const id of queue.expire()) { scheduleState(); deliverQueued(id); } }, 5000);
// Zustellung beim Statuswechsel gescheitert und der Agent bleibt fertig: alle 20 s erneut versuchen
setInterval(() => { for (const id of queue.due(poller.snapshot.agents)) deliverQueued(id); }, 20_000);

// Fester Name nach /clear (siehe clearname.ts): nach der ersten Antwort einmal "/rename" ohne Namen, dann benennt
// Claude die Sitzung neu. Erledigte Sitzungen merken, damit nicht jeder Statuswechsel den Verlauf liest.
const clearNamed = new Set<string>();
hooks.onStatus.push((a, _from, to) => {
  if (a.kind !== "claude" || !a.sessionId || (to !== "done" && to !== "idle")) return;
  const sid = a.sessionId;
  // Eben zugestellte Nachricht aus der Warteschlange: der Agent arbeitet gleich weiter, beim nächsten Fertig nachsehen
  if (clearNamed.has(sid) || delivering.has(a.id) || queue.locked(a.id)) return;
  void readFile(claudeFile(a) || transcriptPath(a.cwd, sid), "utf8").then(async t => {
    const r = clearRename(t);
    if (r === "later") return;
    if (r === "now") await actions.sendPrompt(a.id, "/rename", { src: null });
    clearNamed.add(sid);
  }).catch(() => {}); // Verlauf fehlt oder ein Dialog ist offen: beim nächsten Fertig erneut
});

// Rückgängig nach dem Beenden
const undo = new Map<string, { info: any; exp: number }>();
// Zwischenspeicher je Pane: Einträge geschlossener Panes und abgelaufene Rückgängig-Token aufräumen
poller.addEventListener("snapshot", () => {
  keepOnly(new Set(poller.snapshot.agents.map(a => a.id)), sessions, welcomeCache, lastMtime, lastSid, talkEng);
  for (const [k, u] of undo) if (u.exp < Date.now()) undo.delete(k);
});

// Schlafen legen: Claude beenden, Fenster schließen, Sitzung merken. Aufwecken startet "claude --resume" in einem neuen Tab.
const viewed = new Map<string, number>(); // Chat zuletzt in der App geöffnet (Feed abgerufen)
// Zurückgespult (rewind.ts): bis zur nächsten Nachricht die zurückgenommenen Einträge ausblenden; je Pane nur ein Lauf
const rewound = new Map<string, Rewound>();
const rewinding = new Set<string>();
const waking = new Set<string>();
function saveSleeping(next: Sleeper[]) {
  if (next.length === sleeping.length && next.every((x, i) => x === sleeping[i])) return;
  sleeping = next; writeJson("sleeping.json", sleeping); scheduleState();
}
async function putToSleep(a: Agent, auto: boolean) {
  if (!RESUME_KINDS.has(a.kind || "claude") || !a.sessionId) throw new ActionError(400, "Schlafen legen geht nur bei Agents mit bekannter Sitzung");
  const i = await session(a);
  const info = await actions.endAgent(a.id, false);
  saveSleeping(addSleeper(sleeping, { sessionId: a.sessionId, kind: a.kind || "claude", cwd: info.cwd, project: a.project, title: plainTitle(a.title) || a.project, ws: info.ws, wsLabel: poller.snapshot.spaces.find(s => s.id === info.ws)?.label,
    model: i?.model ?? null, effort: i?.effort ?? null, mode: i?.mode ?? null, sleptAt: Date.now(), lastActive: i?.last || mtimeOf(a) || null, auto }));
  activity.add({ s: "sleep", pane: a.id, project: a.project, w: LABEL.sleep, d: a.title });
  console.log((auto ? "Automatisch schlafen gelegt: " : "Schlafen gelegt: ") + a.project + " (" + a.sessionId + ")");
}
// Laufen Sitzungen wieder (aufgeweckt oder im Terminal fortgesetzt), raus aus der Liste
poller.addEventListener("snapshot", () => saveSleeping(dropAwake(sleeping, poller.snapshot.agents.map(a => a.sessionId))));
// Herkunft (MCP) und ehemalige Agents (server/history.ts). Die zuletzt laufenden Agents liegen auch in einer Datei:
// so landen auch Agents in der Liste, die während eines Neustarts der App oder der VM verschwunden sind.
let origins = restartOrigins(cleanOrigins(readJson("origins.json", {})));
// Autonome Agents (Schalter "Autonom" in der App, start_agent mit autonomous, set_autonomous), in mcp-autonomous.json.
// Sie beenden sich mit end_session (herdr-mcp) nach ihrem letzten Schritt; tun sie es nicht, beendet die App sie, sobald
// ihr PR gemergt ist und sie 15 Minuten ruhig sind (autoTick).
let autoAgents: AutoAgent[] = cleanAuto(readJson("mcp-autonomous.json", []));
const saveAuto = (next: AutoAgent[]) => { if (next !== autoAgents) { autoAgents = next; writeJson("mcp-autonomous.json", autoAgents); } };
// Leitagents, ihre Vorhaben und Teilaufgaben (lead.ts, Schalter "Leitung" im Startdialog), in missions.json
let leadStore: LeadStore = cleanStore(readJson("missions.json", {}));
const saveLead = (next: LeadStore) => { if (next !== leadStore) { leadStore = next; writeJson("missions.json", leadStore); scheduleState(); } };
let ended: Ended[] = cleanEnded(readJson("history.json", []));
// Stand der Liste für die App; je Start der App neu, damit kein alter Stand im Gerät als aktuell gilt
let endedRev = Date.now();
let liveAgents = cleanLive(readJson("history-live.json", []));
// Über stop_agent beendet: archivieren (in der Liste, als archiviert) oder nicht in die Liste; gilt, sobald das Fenster weg ist
const endMarks = new Map<string, { archive: boolean; at: number }>();
let liveJson = JSON.stringify(liveAgents), liveKeySaved = liveKey(liveAgents), liveWritten = 0;
function saveOrigins(next: typeof origins) { if (next !== origins) { origins = next; writeJson("origins.json", origins); } }
function saveEnded(next: Ended[]) { if (next !== ended) { ended = next; endedRev++; writeJson("history.json", ended); scheduleState(); } }
// Startzeiten der Agents für die Tagesübersicht (mcpday.ts): erstes Auftauchen je Fenster und Sitzung, in agent-starts.json.
// Ohne Datei sind die beim ersten Stand schon laufenden Agents nicht neu (Startzeit unbekannt).
let starts = cleanStarts(readJson("agent-starts.json", {}));
let startsFirst = !existsSync(join(STATE_DIR, "agent-starts.json"));
poller.addEventListener("snapshot", () => {
  if (!poller.snapshot.ok) return;
  const next = syncStarts(starts, poller.snapshot.agents, Date.now(), startsFirst);
  startsFirst = false;
  if (next !== starts) { starts = next; writeJson("agent-starts.json", starts); }
});
const shownEnded = () => visibleEnded(ended, poller.snapshot.agents.map(a => a.sessionId), sleeping.map(x => x.sessionId));
poller.addEventListener("snapshot", () => {
  const s = poller.snapshot;
  if (!s.ok) return;
  const now = Date.now();
  saveOrigins(syncOrigins(origins, s.agents, now));
  const ids = new Set(s.agents.map(a => a.id));
  // Letzte Nachricht der Verschwundenen aus ihrem Verlauf, der bleibt nach dem Ende liegen
  const prev = liveAgents.map(a => ids.has(a.id) ? a : { ...a, lastActive: mtimeOf({ ...a, ws: "", tab: "", status: "idle" }) || a.lastActive || null, ...(endMarks.get(a.id)?.archive ? { archived: true } : {}) });
  let next = recordEnded(ended, prev, s.agents, now);
  for (const a of prev) {
    const mk = ids.has(a.id) ? null : endMarks.get(a.id);
    if (mk && !mk.archive) next = forgetEnded(next, endedKey(a));
  }
  for (const [id, mk] of endMarks) if (!ids.has(id) || now - mk.at > 600_000) endMarks.delete(id);
  saveEnded(next);
  liveAgents = s.agents.map(a => ({ id: a.id, kind: a.kind || "claude", project: a.project, title: plainTitle(a.title), cwd: a.cwd, ...(a.home ? { home: a.home } : {}),
    sessionId: a.sessionId, since: a.since, ...(originOf(origins, a) ? { origin: originOf(origins, a) } : {}) }));
  // Neue oder verschwundene Agents sofort sichern, nur geänderte Titel höchstens jede Minute
  const j = JSON.stringify(liveAgents), k = liveKey(liveAgents);
  if (j !== liveJson && (k !== liveKeySaved || now - liveWritten > 60_000)) { writeJson("history-live.json", liveAgents); liveJson = j; liveKeySaved = k; liveWritten = now; }
});
// Neue Sitzung in derselben Pane (/clear): Stummschalten wandert mit (siehe agentlist.ts)
let paneSessions: PaneSessions = readJson("pane-sessions.json", {});
poller.addEventListener("snapshot", () => {
  const rm = followSessions(mutes, paneSessions, poller.snapshot.agents);
  if (rm.list !== mutes) { mutes = rm.list; writeJson("mutes.json", mutes); }
  if (JSON.stringify(rm.seen) !== JSON.stringify(paneSessions)) { paneSessions = rm.seen; writeJson("pane-sessions.json", paneSessions); }
});
let sweeping = false;
async function sweepIdle() {
  if (sweeping || !settings.sleepHours || !poller.snapshot.ok) return;
  sweeping = true;
  try {
    const now = Date.now();
    const cands = await Promise.all(poller.snapshot.agents.map(async a => ({ ...a, queue: queue.list(a.id).length,
      // In der App gerade angesehen zählt wie eine Nachricht
      lastActive: Math.max((await session(a))?.last || mtimeOf(a) || 0, viewed.get(a.id) || 0) || null })));
    // Leitagents mit offenem Vorhaben und laufende Teilagents schlafen nicht: sonst fehlen Berichte und Zustellung
    for (const a of pickSleepers(cands.filter(a => !leadBusy(leadStore, { id: a.id, home: homeOf(a) || "" })), settings.sleepHours, now)) {
      const cur = agentOf(a.id);
      if (!cur || cur.status !== a.status) continue;
      await putToSleep(cur, true).catch(e => console.error("Schlafen legen:", a.project, e?.message || e));
    }
  } finally { sweeping = false; }
}
setInterval(sweepIdle, 5 * 60_000);
setTimeout(sweepIdle, 60_000);

// App-Worktrees aufräumen: belegt ist ein Worktree durch Agents, Shells, Schläfer und offene Rückgängig-Token darin.
// Ist er UNDO_MS lang frei und alles gesichert (checkSaved), wird er entfernt, sonst bleibt er mit Grund stehen.
// tree: der Befehl liest oder ändert den Arbeitsordner (worktree remove liest den Status): dann mit hardened(), das auch die
// Filter des Repositories neutralisiert; reine Abfragen von Refs reicht SAFE.
const wtGit = async (dir: string, ...a: string[]) => exec(["git", "-C", dir, ...SAFE, ...a], { timeoutMs: 30_000, env: { GIT_TERMINAL_PROMPT: "0" } });
const wtGitTree = async (dir: string, ...a: string[]) => exec(["git", "-C", dir, ...(await hardened(exec, dir)), ...a], { timeoutMs: 30_000, env: { GIT_TERMINAL_PROMPT: "0" } });
// Von Hand gelöschter Ordner: nur diesen einen Worktree bei git austragen (sonst bleibt sein Branch belegt).
// Kein git worktree prune, das träfe auch fremde verwaiste Worktrees des Repos.
async function wtForget(e: WtEntry) {
  const err = await forgetWorktree(exec, e.main, e.dir);
  if (err) console.error("Worktree aufräumen: " + e.dir + ":", err);
}
// Belegte Ordner (aufgelöst): Agents, Shells, Schläfer und offene Rückgängig-Token
function busyPaths(): string[] {
  const s = poller.snapshot, now = Date.now();
  return [
    ...s.agents.flatMap(a => [a.home || a.cwd, a.cwd]),
    ...s.shells.map(x => x.cwd),
    ...sleeping.map(x => x.cwd),
    ...[...undo.values()].filter(u => u.exp >= now).map(u => String(u.info?.cwd || "")),
  ].filter(Boolean).map(canon);
}
function wtUsed(): Set<string> { return usedDirs(busyPaths(), wts); }
let tidying = false;
async function tidyWorktrees() {
  // Ohne aktuellen Stand von herdr sähe jeder Worktree frei aus
  if (tidying || !poller.snapshot.ok) return;
  tidying = true;
  try {
    const now = Date.now();
    let changed = false;
    // Von Hand gelöscht: als entfernt merken, git vergisst den verwaisten Worktree (sonst bleibt der Branch belegt)
    for (const e of wts) {
      if (e.removedAt || existsSync(e.dir)) continue;
      e.removedAt = now; e.blocked = null; changed = true;
      if (existsSync(e.main)) await wtForget(e);
    }
    changed = markFree(wts, wtUsed(), now) || changed;
    const retaken = new Set<WtEntry>();
    changed = await sweep(wts, now, {
      check: async e => {
        try {
          const r = await checkSaved(exec, e.dir, e.branch);
          if (r.reason === "Prüfung fehlgeschlagen") console.error("Worktree aufräumen:", e.name, "Prüfung fehlgeschlagen");
          return r;
        } catch (err: any) { console.error("Worktree aufräumen:", e.name, err?.message || err); throw err; }
      },
      remove: async (e, n) => {
        // Während der Prüfung wieder belegt: stehen lassen; sweep merkt sich das über die Ausnahme nicht als entfernt
        if (wtUsed().has(e.dir)) { retaken.add(e); throw new Error("wieder belegt"); }
        try { await removeWorktree(exec, e.main, e, n); }
        catch (err: any) { console.error("Worktree aufräumen:", e.name, err?.message || err); throw err; }
        console.log("Worktree aufgeräumt: " + e.name);
      },
    }) || changed;
    // Wieder belegt ist kein Fehler: nicht als blockiert melden, die Frist beginnt neu (freeSince null, sonst wäre der
    // Eintrag mit checkedAt nach freeSince nie wieder fällig)
    for (const e of retaken) { e.blocked = null; e.freeSince = null; }
    if (retaken.size) markFree(wts, wtUsed(), Date.now());
    const kept = prune(wts, now);
    if (kept.length !== wts.length) { wts.splice(0, wts.length, ...kept); changed = true; }
    if (changed) { saveWts(); scheduleState(); }
  } finally { tidying = false; }
}
const tidySoon = () => { tidyWorktrees().catch(e => console.error("Worktree aufräumen:", e?.message || e)); };
poller.addEventListener("snapshot", tidySoon);
setInterval(tidySoon, 60_000);

// Sitzung in einem schon aufgeräumten Worktree fortsetzen: Worktree auf demselben Branch neu anlegen. Claude findet eine
// Sitzung nur im Ordner, in dem sie lief, im Hauptordner fortzusetzen ginge also ohnehin nicht.
const reviving = new Map<string, Promise<string>>();
async function ensureWorktree(raw: string): Promise<string> {
  const cwd = canon(raw);
  const e = wts.find(x => cwd === x.dir || cwd.startsWith(x.dir + "/"));
  if (!e || existsSync(e.dir)) return raw;
  const old = e.dir;
  let p = reviving.get(old);
  if (!p) {
    p = (async () => {
      const has = async (ref: string) => (await wtGit(e.main, "show-ref", "--verify", "--quiet", ref)).code === 0;
      if (!(await has("refs/heads/" + e.branch)) && !(await has("refs/remotes/origin/" + e.branch))) throw new ActionError(410, "Der Worktree und sein Branch sind schon aufgeräumt");
      await wtForget(e); // von Hand gelöschter Ordner: git hält ihn sonst noch für belegt
      const wt = await addWorktree(exec, e.main, projectsReal(), e.branch);
      await copyIncluded(exec, e.main, wt.dir).catch(() => []);
      Object.assign(e, { name: wt.name, dir: wt.dir, removedAt: null, freeSince: null, blocked: null, checkedAt: 0 });
      saveWts(); scheduleState();
      return wt.dir;
    })().finally(() => reviving.delete(old));
    reviving.set(old, p);
  }
  return (await p) + cwd.slice(old.length);
}

// Dev-Server der Agents für die Vorschau: alle 5 s nachsehen, wer im Projektordner eines Agents einen Port öffnet
let previews: Preview[] = [];
const PREVIEW_SKIP = new Set([PORT, 9222, 9223, Number(process.env.CDP_PORT) || 9222, ...(BROWSER ? [Number(new URL(BROWSER).port) || 80] : [])]);
async function scanPreviews() {
  const r = await exec(["ss", "-ltnpH"], { timeoutMs: 5000 });
  if (r.code !== 0) return previews;
  // Agents direkt im Home- oder Wurzelordner würden sonst jeden lokalen Dienst freigeben
  const roots = [...new Set(poller.snapshot.agents.map(a => a.cwd).filter(c => c && c !== "/" && c !== homedir()))];
  const next = matchPreviews(parseSs(r.out), procCwd, roots, PREVIEW_SKIP);
  if (JSON.stringify(next) !== JSON.stringify(previews)) { previews = next; scheduleState(); }
  return previews;
}
setInterval(() => { scanPreviews().catch(e => console.error("Vorschau:", e)); }, 5000);
// Vorschau nur auf Ports, die gerade als Dev-Server eines Agents erkannt sind; unbekannt: einmal frisch nachsehen
async function previewOf(port: number): Promise<Preview | null> {
  return previews.find(p => p.port === port) ?? (await scanPreviews().catch(() => previews)).find(p => p.port === port) ?? null;
}
const isAppPath = async (p: string) => p === "/" || p === "/ws" || p === "/share" || p.startsWith("/api/") || subPath(p) !== null || (await Bun.file(join(WEB, normalize(p).replace(/^(\.\.[/\\])+/, ""))).exists());

// Zusammenfassung über alle Agents seit dem letzten "Gelesen" (laufende und schlafende)
let briefSeen: number | null = readJson<{ seenAt?: number }>("brief.json", {}).seenAt ?? null;
async function briefItems(): Promise<{ since: number; items: BriefItem[] }> {
  const since = briefSince(briefSeen);
  const srcs: BriefSource[] = [
    ...poller.snapshot.agents.filter(a => a.kind === "claude" && a.sessionId).map(a => ({ pane: a.id, sessionId: a.sessionId!, cwd: a.cwd, project: a.project, title: plainTitle(a.title) || a.project, status: a.status, sleeping: false, path: claudeFile(a) || transcriptPath(a.cwd, a.sessionId!) })),
    ...sleeping.filter(x => (x.kind || "claude") === "claude").map(x => ({ pane: null, sessionId: x.sessionId, cwd: x.cwd, project: x.project, title: x.title, status: "sleep", sleeping: true, path: findTranscript(x.sessionId, [x.cwd]) || transcriptPath(x.cwd, x.sessionId) })),
  ];
  const items = await mapLimit(srcs, 4, async s => {
    try { if (statSync(s.path).mtimeMs < since) return null; } catch { return null; }
    const act = activitySince(await readTail(s.path), since);
    if (!act.lastAt) return null;
    const { path, ...rest } = s;
    return { ...rest, ...act, commits: await commitsSince(exec, s.cwd, since), summary: cachedSummary(summaryKey(s.sessionId, since, act.lastAt)) } as BriefItem;
  });
  return { since, items: items.filter((x): x is BriefItem => !!x).sort((a, b) => b.lastAt - a.lastAt) };
}

const agentOf = (pane: string) => poller.snapshot.agents.find(a => a.id === pane);

// Routen nach Bereichen (server/routes/)
// Git und CI im Ordner, in dem der Agent gerade arbeitet (laut Verlauf, z. B. sein Worktree), aber nur innerhalb seines
// Startordners und nur, wenn es ihn noch gibt; sonst der Startordner
const agentWorkDir = async (a: Agent): Promise<string | undefined> => {
  const w = (await session(a))?.workDir, h = homeOf(a);
  if (!w || !h || w === h || !existsSync(w)) return undefined;
  // Echte Pfade vergleichen: ".." oder Symlinks führen nicht aus dem Startordner heraus
  const rw = realpathSync(w), rh = realpathSync(h);
  return rw.startsWith(rh.replace(/\/$/, "") + "/") ? rw : undefined;
};
// Gepushte Branches je Agent: aus dem Verlauf (Werkzeuge und "!"-Befehle), über /clear hinweg gemerkt (agentbranches.ts)
const agentBranches = new AgentBranches();
const gitApi = gitRoutes({ agentOf, exec, activity, features: () => FEATURES, workDir: agentWorkDir, pushed: async a => {
  const s = await session(a);
  const targets = pushTargets([...(s?.pushes ?? []), ...feedPushes(s?.feed ?? [])]);
  // Je Pane und Projekt: eine später neu vergebene Pane-ID erbt keine fremden Branches
  return agentBranches.merge(a.id + "\0" + (a.project || ""), await pushedBranches(exec, targets, homedir()));
} });
// Zweitmeinung (zweitmeinung.ts): ein anderer Agent prüft headless und nur lesend die Änderungen, im selben Ordner wie Git
// PWD: opencode nimmt es als Projektordner, geerbt wäre es der Ordner der App, und jede Datei des Projekts gälte als fremd
const zmRun: ZmRun = (cmd, o) => runCmd(cmd, { cwd: o.cwd, env: { ...TOOL_ENV, PWD: o.cwd, ...(o.env || {}) }, timeoutMs: o.timeoutMs, signal: o.signal });
const zmModel = (kind: string): { model?: string; effort?: string } => { const cat = catalogOf(modelCatalogs(), kind); const r = cat ? pick(withGlobalModel(cat, areaDefault("job", { engine: cat.engine })), {}, false) : {}; return typeof r === "string" ? {} : r; };
const zmAvail = () => (FEATURES.kinds || []).filter(k => ZM_KINDS.includes(k) && !!whichTool(k));
const zm = new SecondOpinions({ exec, stateDir: STATE_DIR, lang: L, gh: () => !!FEATURES.gh, run: zmRun, modelOf: zmModel,
  // Fertig und der Chat ist auf keinem Gerät offen: Push (nicht für stumme Agents, nicht in der Ruhezeit)
  onDone: j => {
    const a = agentOf(j.pane); if (!a || zm.watched(j.pane) || isListed(mutes, a) || projectMuted(a)) return;
    if (inQuiet(settings, new Date())) return;
    const body = j.state === "error" ? tr("Fehlgeschlagen", L()) + ": " + tr(j.error || "", L()) : tr(j.items.length === 1 ? "{n} Hinweis von {agent}" : "{n} Hinweise von {agent}", L()).replace("{n}", String(j.items.length)).replace("{agent}", reviewerName(j.reviewer));
    pushHub.notifyAll({ title: tr("Zweitmeinung fertig", L()) + ": " + a.project, body: body.slice(0, 180), pane: a.id }).catch(e => console.error("Push:", e));
  } });
// WhatsApp (server/whatsapp.ts): eigener Prozess, solange eingeschaltet. Push und Nachrichten an die App nennen nie Inhalte oder Namen.
const waPush = (text: string) => { void pushHub.notifyAll({ title: "WhatsApp", body: tr(text, L()), pane: "", tag: "whatsapp", view: "whatsapp" }).catch(e => console.error("Push:", e)); };
const waChanged = coalesce(async () => broadcast({ type: "whatsapp" }), 300, () => {});
const wa = new WhatsApp({ stateDir: STATE_DIR, origin: ORIGIN, onEvent: e => {
  waChanged();
  if (e.ev === "draft") waPush("Ein Entwurf wartet auf deine Freigabe");
  if (e.ev === "direct") waPush("Eine Nachricht ging per Direktversand raus");
  if (e.ev === "passkey") waPush("Ein Passkey für Freigaben wurde eingerichtet");
  if (e.ev === "state" && (e.reason === "loggedOut" || e.reason === "replaced" || e.reason === "forbidden")) waPush("Verbindung getrennt, bitte in den Einstellungen nachsehen");
} });
// Meldung der App an ein freigeschaltetes Ziel (leer = Standardziel), Text als Markdown
async function sendWhatsapp(chat: string, md: string) {
  if (!FEATURES.whatsapp) throw new Error("WhatsApp ist nicht eingerichtet");
  await wa.call("app", "notify", { chat, parts: whatsappParts(md) });
}
// Allgemeine Meldung der App: an die Standardgruppe von Telegram und, wenn dort eingeschaltet, an das Standardziel von WhatsApp.
// Direkt nach dem Start verbindet sich WhatsApp erst noch: dann ein paar Minuten lang noch einmal versuchen
function sysMessage(md: string) {
  const token = telegramToken(STATE_DIR), chat = telegramOf(STATE_DIR)?.chat;
  if (token && chat) void sendTelegram(token, chat, md).catch(e => console.error("Telegram:", e));
  const viaWa = (left: number) => {
    if (!FEATURES.whatsapp) return;
    if (wa.health().state !== "open") { if (left > 0) setTimeout(() => viaWa(left - 1), 60_000); return; }
    if (wa.targets.sys && wa.targets.def) void sendWhatsapp("", md).catch(e => console.error("WhatsApp:", e?.message || e));
  };
  viaWa(5);
}
const waDeps = { wa, on: () => FEATURES.whatsapp, block: () => waBlock(), setOn: (on: boolean) => { saveFeatures(STATE_DIR, { whatsapp: on }); FEATURES = loadFeatures(STATE_DIR, homedir(), whichTool); wa.set(on); waChanged(); scheduleState();
  // Ohne den eigenen MCP-Server sähe kein Agent die Werkzeuge
  if (on) void mcpServersApi.ensureSelf().catch(e => console.error("MCP-Server herdr:", e)).then(waChanged); } };
const waApi = whatsappRoutes(waDeps);
if (FEATURES.whatsapp) wa.set(true);
process.on("exit", () => wa.set(false));
const zmApi = zweitmeinungRoutes({ zm, agentOf, homeOf, dirOf: async a => (await agentWorkDir(a).catch(() => undefined)) || homeOf(a)!,
  avail: zmAvail });
// Kommentare zum offenen PR (server/prcomments.ts): beim Öffnen des Chats und im Hintergrund für alle Agents
const prDir = async (a: Agent) => (await agentWorkDir(a).catch(() => undefined)) || homeOf(a) || a.cwd;
const prcApi = prcRoutes({ agentOf, prc, features: () => FEATURES, dirOf: prDir, changed: () => scheduleState() });
let prcBusy = false;
async function prcTick() {
  if (!FEATURES.gh || prcBusy) return;
  prcBusy = true;
  let changed = false;
  try {
    for (const a of poller.snapshot.agents.slice(0, 40)) {
      const before = prc.count(a);
      await prc.load(await prDir(a), { agent: { id: a.id, home: homeOf(a) || a.cwd } }).catch(() => null);
      if (prc.count(a) !== before) changed = true;
    }
  } finally { prcBusy = false; }
  if (changed) scheduleState();
}
setTimeout(() => { void prcTick(); setInterval(() => void prcTick(), 60_000); }, 45_000);
const filesApi = fileRoutes({ agentOf, exec, activity, projectsRoot: () => PROJECTS_ROOT });
// Projekt-Übersicht (overview.ts): Agents je Projekt und Worktree, Aufräumen nur, wenn herdr einen aktuellen Stand hat
const overviewApi = overviewRoutes({ exec, root: () => PROJECTS_ROOT, roots: () => [ROOT_RAW, projectsReal()], canon, gh: () => !!FEATURES.gh,
  agents: () => poller.snapshot.agents.map(a => ({ id: a.id, path: canon(a.home || a.cwd) })),
  app: dir => wts.some(e => !e.removedAt && e.dir === dir),
  busy: () => poller.snapshot.ok ? busyPaths() : null,
  removed: dir => { const e = wts.find(x => x.dir === dir && !x.removedAt); if (e) { e.removedAt = Date.now(); e.blocked = null; saveWts(); } scheduleState(); } });
const previewApi = previewRoutes({ previewOrigin: PREVIEW_ORIGIN, origin: ORIGIN, gate: PV_GATE });
// Gespräch über alle Agents: Stand jedes Agents (wartende mit ihrer offenen Frage) und die Zusammenfassung seit "Gelesen"
async function talkAllAgents(): Promise<OvAgent[]> {
  const live = await Promise.all(poller.snapshot.agents.map(async (a): Promise<OvAgent> => {
    const i = await session(a);
    const hidden = a.status !== "blocked" && lookForQuestion(a, !!(i?.openTool || i?.awaitsReply));
    const dialog = a.status === "blocked" || hidden ? await actions.dialog(a.id).catch(() => null) : null;
    const status = dialog ? "blocked" : a.status;
    return { id: a.id, kind: a.kind, project: a.project, title: plainTitle(a.title) || a.project, status, since: a.since, lastActive: i?.last || mtimeOf(a) || 0, queued: queue.list(a.id).length,
      dialog: dialog ? { hash: dialog.hash, kind: dialog.kind, title: dialog.title, question: dialog.question, options: dialog.options, freeText: dialog.freeText, multi: dialog.multi } : null, feed: i?.feed || [] };
  }));
  return [...live, ...sleeping.map(x => ({ id: "sleep:" + x.sessionId, kind: x.kind || "claude", project: x.project, title: x.title, status: "sleep", since: x.sleptAt, lastActive: x.lastActive || 0, queued: 0, dialog: null, feed: [] }))];
}
// Arbeitet der Agent oder wartet er auf eine Antwort, in die Warteschlange (nie in einen offenen Dialog tippen)
async function forwardAll(id: string, task: string): Promise<boolean> {
  const cur = agentOf(id); if (!cur) throw new Error("Agent nicht gefunden");
  if (holdsBack(cur) || cur.status === "blocked" || maybeBlocked.has(id)) { queue.push(id, task, undefined, homeOf(cur), { src: "talk" }); scheduleState(); return true; }
  await actions.sendPrompt(id, task, { src: "talk" });
  return false;
}
// Antwort des Assistenten auf eine offene Frage, wie aus der Oberfläche: mit Hash-Prüfung und Eintrag in der Aktivität
async function talkAnswer(id: string, option: number | undefined, text: string | undefined, run: () => Promise<Dialog | void>) {
  const who = agentOf(id), d = await run();
  if (who) activity.add({ s: "answer", pane: who.id, project: who.project, w: LABEL.answer, d: answerLabel(option as any, text, d ? alwaysOption(d) : null) });
  setTimeout(scheduleState, 500); setTimeout(scheduleState, 1500);
}
if (ASSISTANT?.socket) try {
  serveAssistantAgents(ASSISTANT.socket, { on: () => FEATURES.assistant, agents: talkAllAgents, brief: briefItems, forward: forwardAll, dialog: id => actions.dialog(id),
    answer: (id, hash, option) => talkAnswer(id, option, undefined, () => actions.answer(id, hash, option)),
    answerText: (id, hash, text) => talkAnswer(id, undefined, text, () => actions.answerText(id, hash, text)) });
} catch (e: any) { console.error("Socket für den Assistenten:", e?.message || e); }
const talkAllApi = talkAllRoutes({
  agents: talkAllAgents,
  brief: briefItems,
  start: system => {
    const te = aiEngine(undefined, "talk"), tEng = PROVIDERS.includes(te as Provider) ? te as Provider : aiProvider()!;
    const mo = aiModel(undefined, false, tEng, "talk");
    return { talk: new Talk(talkStarter(aiCtx(tEng)!, startClaude("/tmp", TOOL_ENV), { src: "talk" }), typeof mo === "string" ? "" : mo.model || "", system, 0), engine: tEng };
  },
  forward: forwardAll,
});
// Freigabe-Regeln: Projekte der laufenden Agents und Projekte im Projektordner, die schon eigene Regeln haben
function ruleProjects(): string[] {
  const out = new Set<string>();
  for (const a of poller.snapshot.agents) for (const d of [a.proj, homeOf(a), a.cwd]) if (d) out.add(d);
  try {
    for (const e of readdirSync(PROJECTS_ROOT, { withFileTypes: true })) {
      const d = join(PROJECTS_ROOT, e.name);
      if (e.isDirectory() && !e.name.startsWith(".") && (existsSync(join(d, ".claude", "settings.local.json")) || existsSync(join(d, "opencode.json")))) out.add(d);
    }
  } catch {}
  return [...out];
}
const permRuleApi = permRuleRoutes({ kinds: () => FEATURES.kinds || [], projects: ruleProjects });
const setupApi = setupRoutes({ stateDir: STATE_DIR, setupView, browserView, power, accounts, accountChanged: toolAccountChanged });
// MCP-Server der Agents (Einstellungen, Abschnitt MCP-Server): die App trägt sie bei allen eingeschalteten Agent-Arten ein.
// Die Einträge zeigen auf einen festen Starter der Brücke, den die App beim Start auf die laufende Installation setzt.
let MCP_LAUNCHER = "";
const mcpLauncher = () => MCP_LAUNCHER || (MCP_LAUNCHER = ensureLauncher({ home: homedir(), appRoot: APP_ROOT, bun: process.execPath, docker: !!DOCKER }));
// Alle Ordner im Projektordner (auch Worktrees), für die MCP-Server je Projekt
function mcpServerProjects(): { name: string; dir: string }[] {
  const l = listProjects(), root = projectsReal();
  return [...new Set([...l.projects, ...l.archived, ...l.worktrees.map(w => w.name)])].map(name => ({ name, dir: join(root, name) }));
}
const mcpServersApi = mcpServerRoutes({ stateDir: STATE_DIR, home: homedir(), run, launcher: mcpLauncher, toolEnv: () => TOOL_ENV as Record<string, string>, kinds: () => FEATURES.kinds as McpKind[], selfUrls: () => [ORIGIN, mcpSetup().url].filter(Boolean), appPort: PORT,
  projects: mcpServerProjects, codexHome: process.env.CODEX_HOME || undefined,
  whatsapp: () => FEATURES.whatsapp,
  self: selfMcp({ home: homedir(), codexHome: process.env.CODEX_HOME || undefined, stateDir: STATE_DIR, run, url: appUrl(HOST, PORT), kinds: () => FEATURES.kinds as McpKind[],
    command: () => (DOCKER ? { command: "bun", args: [join(APP_ROOT, "bin", "herdr-mcp.ts")] } : { command: ensureLauncher({ home: homedir(), appRoot: APP_ROOT, bun: process.execPath, docker: false }, SELF), args: [] }) }),
  runIn: async (cmd, cwd, timeoutMs) => { const r = await exec(cmd, { cwd, timeoutMs }); return { code: r.code, out: r.out + r.err }; },
  localHosts: () => [hostname(), ...Object.values(networkInterfaces()).flat().map(a => a ? a.address : "").filter(Boolean)] });
setTimeout(() => { try { mcpLauncher(); } catch (e) { console.error("MCP-Brücke, Starter:", e); } void mcpServersApi.syncAll().catch(e => console.error("MCP-Server abgleichen:", e)); }, 10_000);
// Fehlt der Eintrag des eigenen MCP-Servers später (von Hand gelöscht, Datei ersetzt), kommt er von selbst zurück
setInterval(() => void mcpServersApi.ensureSelf().catch(e => console.error("MCP-Server herdr:", e)), 10 * 60_000);
// Eigene OpenAI-kompatible Endpunkte für opencode; danach die Modellliste neu lesen (Varianten)
const ocEndpointsApi = opencodeEndpointRoutes({ stateDir: STATE_DIR, home: homedir(), changed: () => { scheduleState(); void refreshOc(true).catch(e => console.error("opencode-Modelle:", e?.message || e)); } });
function syncOcEndpoints() {
  if (!(FEATURES.kinds || []).includes("opencode")) return;
  try { syncEndpoints({ stateDir: STATE_DIR, home: homedir() }); } catch (e: any) { console.error("opencode-Endpunkte abgleichen:", e?.message || e); }
}
syncOcEndpoints();
async function route(req: Request, url: URL): Promise<Response> {
  const p = url.pathname;
  const m = (re: RegExp) => matchRoute(p, re);
  const body = async () => { try { return await req.json(); } catch { return {}; } };
  let r: RegExpMatchArray | null;

  if (req.method === "GET" && p === "/api/state") return json(await stateJson());
  if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/feed$/))) {
    const a0 = agentOf(r[1]); if (!a0) return fail(404, "Agent nicht gefunden");
    viewed.set(a0.id, Date.now());
    let a: Agent = a0;
    let i = await session(a);
    // Ältere Seite beim Hochscrollen: nur die Einträge, ohne Bildschirm und Dialog
    const before = url.searchParams.get("before");
    if (before !== null) return json(feedPage(i ? rewoundFeed(i.feed, rewound.get(a.id), a.sessionId, i.last) ?? i.feed : [], before));
    // Kein Verlauf trotz Sitzung: sofort ohne Zwischenspeicher neu einlesen, bevor der Chat auf den Bildschirm zurückfällt
    if (!i && a.sessionId) { sessions.delete(a.id); i = await session(a); }
    let screen: string | null = null;
    if (!i) screen = (await call("pane.read", { pane_id: a.id, source: "recent", lines: 80 }).catch(() => null))?.read?.text ?? null;
    if (screen && a.kind === "codex" && codexFreshScreen(screen)) screen = null;
    const hidden = lookForQuestion(a, !!(i?.openTool || i?.awaitsReply));
    if (hidden) maybeBlocked.add(a.id); else maybeBlocked.delete(a.id);
    const dialog = a.status === "blocked" || hidden ? await actions.dialog(a.id).catch(() => null) : null;
    if (hidden && dialog) a = { ...a, status: "blocked" };
    // Tipp-Optionen stehen nur auf dem Bildschirm (ändern sich z. B. nach "Learn more")
    const tipInfoNow = tipInfo(TIP_FILE, a.sessionId);
    const visible = await readVisible(a.id);
    const tipScreen = tipInfoNow ? parseTip(visible) : null;
    // Rückfall auf den Bildschirm, obwohl ein Verlauf da sein müsste: protokollieren, die Seite fragt dann kurz darauf nach
    const fallback = fallbackReason({ sessionId: a.sessionId, hasInfo: !!i, fileFound: mtimeOf(a) > 0, screen, welcome: a.kind === "claude" && !!parseWelcome(visible) });
    if (fallback) noteFallback(a, fallback, screen!);
    // MCP-Anmeldung im Terminal: als Karte mit sauberem Link und Feld für die Adresse aus dem Browser
    const auth = a.status === "working" || a.status === "blocked" ? parseAuth(visible) : null;
    // Maßgeblich ist das Terminal: steht dort kein Tipp mehr (z. B. nach "Dismiss"), gibt es keine Karte, auch wenn die Plugin-Datei noch hinterherhinkt
    // Codex, Antigravity und opencode haben kein Tipp-Plugin: eigene Tipps aus dem Katalog, nur wenn der Agent gerade nicht arbeitet
    // Sonstiges offenes Menü im Terminal (z. B. /mcp): im Chat zeigen, sonst sieht man es nur im Terminal
    // Codex: Auffangnetz für Auswahlen, die keine Erkennung kennt (z. B. nach einem Codex-Update), nie ohne Knöpfe
    let panel = !auth && !tipScreen && !dialog ? parsePanel(visible, a.kind === "claude") ?? (a.kind === "codex" ? codexWaitPanel(visible, a.status === "blocked") : null) : null;
    // Wartet der Agent dabei auf dich, kennt die App die Ansicht nicht: die Karte bietet an, das zu melden
    // Melden geht immer: die Karte erscheint nur, wenn die App die Ansicht nicht besser darstellen kann
    if (panel) panel = { ...panel, ...(!panel.letter && (a.status === "blocked" || hidden) ? { unknown: true } : {}), ver: await agentVersion(a.kind || "claude").catch(() => "") };
    const ownTip = (a.kind === "codex" || a.kind === "agy" || a.kind === "opencode") && FEATURES.agentTips && i && a.status !== "working" && a.status !== "blocked" ? nextTip(APP_ROOT, STATE_DIR, a.kind) : null;
    const rw = i ? rewoundFeed(i.feed, rewound.get(a.id), a.sessionId, i.last) : null;
    if (!rw) rewound.delete(a.id);
    // Nur das Ende des Verlaufs; ältere Seiten holt der Chat beim Hochscrollen mit ?before= (more: es gibt noch welche)
    const page = feedPage(rw ?? i?.feed ?? [], null);
    return json({ ...page, cfgnotes: cfgNotes.list(a.sessionId), screen, fallback, dialog, runsent: runSentOf(a), tip: ownTip || (tipInfoNow && tipScreen ? { ...tipInfoNow, options: tipScreen.options } : null), auth,
      panel,
      // Statuszeile beim Arbeiten (Dauer, Tokens), damit man sieht, dass wirklich noch etwas passiert
      spinner: a.status === "working" ? parseSpinner(visible) : null,
      // Runde zu Ende, aber Hintergrund-Agents laufen noch: Claude wartet trotzdem auf dich (Antwortknöpfe zeigen, sofort senden)
      turnDone: a.status === "working" && !!i?.turnDone,
      // Eingereiht, aber von Claude noch nicht aufgenommen; nach Ende der Runde ist die Liste ohnehin leer
      pending: a.status === "working" || a.status === "blocked" ? i?.pending ?? [] : [],
      // Von einem Plugin-Hook verworfene Nachricht (cache-tax bei kaltem Cache): im Chat bestätigen oder verwerfen
      dropped: dropOf(a, i) });
  }
  // Slash-Befehle für die Autovervollständigung, je Projektordner eine Minute zwischengespeichert
  if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/commands$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const key = (a.kind || "claude") + ":" + a.cwd;
    const c = cmdCache.get(key);
    if (c && Date.now() - c.at < 60_000) return json({ commands: c.list });
    const list = listCommands(homedir(), a.cwd, a.kind || "claude");
    cmdCache.set(key, { at: Date.now(), list });
    return json({ commands: list });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/auth$/))) {
    await actions.authPaste(r[1], String((await body()).text || ""));
    setTimeout(() => broadcast({ type: "feed", pane: r![1] }), 1500);
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/tip$/))) {
    const b = await body();
    if (b.own) { try { answerTip(STATE_DIR, String(b.id || ""), String(b.key || "")); } catch (e: any) { return fail(400, e.message); } return json({ ok: true }); }
    await actions.tipKey(r[1], String(b.key ?? ""));
    setTimeout(() => broadcast({ type: "feed", pane: r![1] }), 600);
    return json({ ok: true });
  }
  if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/changes$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    return json({ changes: (await session(a))?.changes ?? [] });
  }
  if (req.method === "GET" && (r = m(/^\/api\/panes\/([^/]+)\/screen$/))) {
    const source = url.searchParams.get("source") === "recent" ? "recent" : "visible";
    const res = await call("pane.read", { pane_id: r[1], source, lines: source === "recent" ? 200 : undefined }).catch(() => null);
    if (!res) return fail(404, "Fenster nicht gefunden");
    return json({ text: res.read.text });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/prompt$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    const raw = String(b.text || ""), text = raw.trim(); if (!text) return fail(400, "Leere Nachricht");
    const meta: SendMeta = { src: "chat", vars: cleanSpans(b.vars, text, raw.trimStart().length - raw.length) };
    // Doppelt abgeschickt (Doppelklick, Knopf nach dem Neuzeichnen wieder frei): nur einmal zustellen.
    // "Nochmal senden" einer Befehlszeile ist gewollt und hat eine eigene Bestätigung.
    if (!b.runline && !doppelt.erstmals(a.id, text)) return json({ ok: true, doppelt: true });
    // Später zustellen (fester Zeitpunkt oder nach dem Zurücksetzen des Limits): immer über die Warteschlange
    let at: number | undefined;
    try { at = sendAt(b, usageFor(a.kind, USAGE_SRC)); } catch (e: any) { doppelt.vergessen(a.id, text); return fail(400, e.message); }
    if (at) { queue.push(a.id, text, at, homeOf(a), meta); scheduleState(); return json({ queued: true, at }); }
    if (((a.status === "working" || delivery.waits(a.id)) && !b.now) || queue.locked(a.id) || delivery.applying(a.id) || atCap(a.id)) {
      queue.push(a.id, text, undefined, homeOf(a), meta); scheduleState();
      if (b.runline) { markRunSent(a, text); broadcast({ type: "feed", pane: a.id }); }
      return json({ queued: true });
    }
    // Zustellung gescheitert: ein neuer Versuch muss durch die Doppelsperre kommen
    try { await actions.sendPrompt(a.id, text, meta); } catch (e) { doppelt.vergessen(a.id, text); throw e; }
    if (b.runline) { markRunSent(a, text); broadcast({ type: "feed", pane: a.id }); }
    return json({ ok: true });
  }
  // Neue Anfrage: Verlauf leeren und im selben Fenster neu anfangen, mit dem Befehl der jeweiligen Agent-Art.
  // Nur wenn der Agent nichts tut: mitten in der Arbeit oder vor einer Freigabe ginge der Befehl als Nachricht unter.
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/newchat$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const cmd = newChatCmd(a.kind); if (!cmd) return fail(400, "Bei diesem Agent kennt die App keinen Befehl für eine neue Unterhaltung");
    if (a.status === "working" || a.status === "blocked") return fail(409, "Der Agent ist gerade beschäftigt. Erst warten, dann neu anfangen.");
    await actions.sendPrompt(a.id, cmd, { src: null });
    broadcast({ type: "feed", pane: a.id }); scheduleState();
    return json({ ok: true, cmd });
  }
  // Ab hier neu: bis vor eine eigene Nachricht zurückspulen (back: 1 = letzte eigene Nachricht), code: auch den Code
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/rewind$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    if (!REWIND_KINDS.has(a.kind)) return fail(400, "Zurückspulen geht hier nur bei Claude Code");
    if (a.status === "working" || a.status === "blocked") return fail(409, "Der Agent ist gerade beschäftigt. Erst warten, dann zurückspulen.");
    const b = await body();
    const text = String(b.text ?? ""), back = Number(b.back);
    const i = await session(a);
    const users = (i?.feed ?? []).map((x, k) => ({ x, k })).filter(u => u.x.t === "user");
    const idx = users.length - back;
    if (!i || !Number.isInteger(back) || back < 1 || idx < 0 || (users[idx].x as any).v !== text) return fail(409, "Der Verlauf hat sich geändert, bitte neu laden");
    if (rewinding.has(a.id)) return fail(409, "Zurückspulen läuft schon");
    const blocked = await actions.blocker(a.id).catch(() => null);
    if (blocked) return fail(409, blocked);
    rewinding.add(a.id);
    try {
      const res = await claudeRewind({
        open: n => n ? actions.sendPrompt(a.id, "/rewind", { src: null, force: true }) : actions.sendKeys(a.id, ["esc", "esc"]),
        read: async ansi => (await call("pane.read", { pane_id: a.id, source: "visible", ...(ansi ? { format: "ansi" } : {}) }))?.read?.text ?? "",
        keys: async k => { await actions.sendKeys(a.id, k); },
        sleep: ms => Bun.sleep(ms),
      }, { text, nth: nthFromEnd(users.map(u => String((u.x as any).v)), idx) }, !!b.code);
      broadcast({ type: "feed", pane: a.id }); scheduleState();
      if (!res.ok) return fail(409, res.reason);
      if (a.sessionId) rewound.set(a.id, { sid: a.sessionId, last: i.last, cut: users[idx].k, text });
      return json({ ok: true, cleared: res.cleared, text: res.cleared ? text : null });
    } finally { rewinding.delete(a.id); }
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/dropped$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    const d = dropOf(a, await session(a));
    if (!d || d.id !== String(b.id || "")) return fail(409, "Hinweis ist nicht mehr aktuell");
    if (b.send) {
      if (!d.msg) return fail(409, "Den Text kennt die App nicht, bitte neu schreiben und senden");
      await actions.sendPrompt(a.id, d.msg, { src: "chat" });
    }
    dismissedDrops = pruneDismissed({ ...dismissedDrops, [d.id]: Date.now() });
    writeJson("dropped.json", dismissedDrops);
    broadcast({ type: "feed", pane: a.id });
    scheduleState();
    return json({ ok: true, text: b.send ? undefined : d.msg });
  }
  // Wartende Nachrichten zusammenfassen: Sperre, Entwurf, Übernahme (queuemerge.ts)
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/queue-merge\/(lock|renew|draft|commit|release)$/))) {
    if (r[2] !== "release" && !agentOf(r[1])) return fail(404, "Agent nicht gefunden");
    try { return json(await queueMerge(mergeDeps, r[1], r[2] as MergeOp, await body())); }
    catch (e: any) { if (e instanceof MergeError || e instanceof JobError) return fail(e.status, e.message); throw e; }
  }
  if ((r = m(/^\/api\/agents\/([^/]+)\/queue\//)) && queue.locked(r[1])) return fail(409, "Die Warteschlange wird gerade zusammengefasst");
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/queue\/([\w-]+)\/send$/))) {
    if (atCap(r[1])) return fail(409, "Kostendeckel erreicht: erst weitermachen oder das Limit erhöhen");
    if (delivery.applying(r[1])) return fail(409, "Modell und Effort werden gerade umgestellt");
    // Gescheiterter Wechsel von Modell oder Effort: noch einmal versuchen
    if (queue.retryCfg(r[1], r[2])) { scheduleState(); deliverQueued(r[1]); return json({ ok: true }); }
    const e = queue.take(r[1], r[2]); if (!e) return fail(404, "Eintrag ist schon weg");
    scheduleState();
    try { await actions.sendPrompt(r[1], e.text, metaOf(e)); } catch (err) { queue.restore(r[1], e); scheduleState(); throw err; }
    return json({ ok: true });
  }
  // In einen neuen Chat: Einstellungen wie bei POST /api/agents
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/queue\/([\w-]+)\/newchat$/))) return json(await startFromQueue(r[1], r[2], await body()));
  if (req.method === "DELETE" && (r = m(/^\/api\/agents\/([^/]+)\/queue\/([\w-]+)$/))) {
    const e = queue.take(r[1], r[2]); if (!e) return fail(404, "Eintrag ist schon weg");
    // Nachrichten, die hinter einem verworfenen Wechsel warteten, gehen gleich weiter
    if (e.cfg) deliverQueued(r[1]);
    scheduleState(); return json({ ok: true });
  }
  // Stopp-Knopf: laufenden Schritt unterbrechen (actions.interrupt, dieselbe Logik wie send_message mit force/cancel per MCP).
  // Die Warteschlange ruht so lange, sonst tippte sie ihre nächste Nachricht, während die App Claudes Eingabefeld leert;
  // danach geht sie weiter wie bisher.
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/interrupt$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const release = await holdQueue(a.id);
    let res: Awaited<ReturnType<typeof actions.interrupt>>;
    try { res = await actions.interrupt(a.id); } finally { release(); }
    if (res.result === "interrupted") deliverQueued(a.id, "done");
    broadcast({ type: "feed", pane: a.id }); scheduleState();
    return json({ ok: true, ...res });
  }
  // Stopp mit Hintergrund-Agents (Claude): Esc erreicht nur den Hauptagent, die im Hintergrund beendet actions.stopBackground
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/stop-background$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const res = await actions.stopBackground(a.id);
    bgCache.delete(a.id);
    broadcast({ type: "feed", pane: a.id }); scheduleState();
    return json({ ok: true, ...res });
  }
  if (req.method === "POST" && (r = m(/^\/api\/panes\/([^/]+)\/keys$/))) { await actions.sendKeys(r[1], (await body()).keys || []); return json({ ok: true }); }
  if (req.method === "POST" && (r = m(/^\/api\/panes\/([^/]+)\/line$/))) { await actions.sendShellLine(r[1], String((await body()).text || "")); return json({ ok: true }); }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/answer$/))) {
    const b = await body();
    const who = agentOf(r[1]);
    const log = (d?: Dialog) => { if (who) activity.add({ s: "answer", pane: who.id, project: who.project, w: LABEL.answer, d: answerLabel(b.option, typeof b.text === "string" ? b.text : undefined, d ? alwaysOption(d) : null) }); };
    if (typeof b.text === "string") { await actions.answerText(r[1], String(b.hash || ""), b.text, { src: "answer", vars: /\n/.test(b.text) ? [] : cleanSpans(b.vars, b.text.trim(), b.text.trimStart().length - b.text.length) }); log(); setTimeout(scheduleState, 500); setTimeout(scheduleState, 1500); return json({ ok: true }); }
    log(await actions.answer(r[1], String(b.hash || ""), b.option === "esc" || b.option === "submit" ? b.option : Number(b.option)));
    setTimeout(scheduleState, 500); setTimeout(scheduleState, 1500);
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/config$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    if ((b.model || b.effort) && !(await session(a))) return fail(409, "Modell und Effort gehen erst, wenn die Sitzung eine Nachricht hat");
    // Modell und Effort gehen auch während der Arbeit: dann warten sie in der Warteschlange auf das Ende des Zuges
    if (b.model || b.effort) {
      const cfg: CfgWish = { ...(b.model ? { model: String(b.model) } : {}), ...(b.effort ? { effort: String(b.effort) } : {}) };
      actions.checkConfig(a.id, cfg);
      const queued = await delivery.change(a.id, cfg, a.status === "working" || a.status === "blocked" || maybeBlocked.has(a.id));
      if (queued && !b.mode) return json({ ok: true, queued: true });
    }
    if (b.mode) { await actions.setConfig(a.id, { mode: b.mode }); codexModeCache.delete(a.id); }
    ocFootCache.delete(a.id);
    sessions.delete(a.id); scheduleState(); return json({ ok: true });
  }
  // Autonomer Modus an oder aus (Schalter im Kopf des Agents): { on: true | false }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/autonomous$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    if (typeof b.on !== "boolean") return fail(400, "on fehlt");
    return json({ ok: true, delivered: await setAutonomous(a, b.on, "app") });
  }
  // Zusatz bei jeder Nachricht nur in diesem Chat an oder aus (Knopf am Eingabefeld): { on: true | false }
  if (req.method === "PUT" && (r = m(/^\/api\/agents\/([^/]+)\/every$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    if (typeof b.on !== "boolean") return fail(400, "on fehlt");
    everyOff.set(a.id, a.sessionId, !b.on); scheduleState();
    return json({ ok: true, on: b.on });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/rename$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    await actions.rename(a.id, (await body()).name);
    setTimeout(scheduleState, 800); setTimeout(scheduleState, 2000);
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/end$/))) {
    const a = agentOf(r[1]);
    const info = await actions.endAgent(r[1], !!(await body()).keepShell);
    if (a) activity.add({ s: "end", pane: a.id, project: a.project, w: LABEL.end, d: a.title });
    const token = crypto.randomUUID();
    undo.set(token, { info, exp: Date.now() + 120000 });
    return json({ undo: token });
  }
  // Nach einem Kontowechsel: alle Sitzungen mit vorherigem Konto neu starten (kind: nur Claude bzw. nur Codex).
  // Ruhende sofort, arbeitende oder wartende sobald sie frei sind.
  if (req.method === "POST" && url.pathname === "/api/accounts/restart-stale") {
    const k = (await body()).kind;
    const list = staleNow(true).filter(a => !k || a.kind === k);
    for (const a of list) accountRestarts.add(a.id);
    void accountTick();
    scheduleState();
    return json({ now: list.filter(a => a.status === "idle" || a.status === "done").length, later: list.filter(a => a.status !== "idle" && a.status !== "done").length });
  }
  // Hart neu starten: dieselbe Sitzung fortsetzen (fresh: neue Sitzung), Modell, Effort und Modus wie vorher
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/restart$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const fresh = !!(await body()).fresh;
    const i = await session(a);
    poller.hold(a);
    try { await actions.restartAgent(a.id, { model: cfgOf(a.sessionId, i, "model") || i?.model, effort: cfgOf(a.sessionId, i, "effort") || i?.effort, mode: i?.mode }, fresh); }
    catch (e) { poller.release(a.id); throw e; }
    activity.add({ s: "end", pane: a.id, project: a.project, w: fresh ? "Neu gestartet (neue Sitzung)" : "Neu gestartet", d: a.title });
    sessions.delete(a.id); scheduleState();
    return json({ pane: a.id });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/sleep$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    if (a.status === "working" || a.status === "blocked") return fail(409, "Der Agent arbeitet gerade oder wartet auf dich");
    await putToSleep(a, false);
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/sleeping\/([\w-]+)\/wake$/))) {
    const sid = r[1];
    const running = poller.snapshot.agents.find(a => a.sessionId === sid);
    if (running) return json({ pane: running.id });
    const sl = sleeping.find(x => x.sessionId === sid); if (!sl) return fail(404, "Schlafender Agent nicht gefunden");
    if (waking.has(sid)) return fail(409, "Wird schon aufgeweckt");
    waking.add(sid);
    try {
      const pane = await actions.resume({ cwd: await ensureWorktree(sl.cwd), sessionId: sid, kind: sl.kind, pane: null, ws: sl.ws, wsLabel: sl.wsLabel }, sl);
      // Aufwecken zählt als Aktivität, sonst legt der nächste Durchlauf ihn gleich wieder schlafen
      viewed.set(pane, Date.now());
      saveSleeping(sleeping.filter(x => x.sessionId !== sid));
      return json({ pane });
    } finally { waking.delete(sid); }
  }
  // Ehemalige Agents (server/history.ts): ohne die, die wieder laufen oder schlafen; Worktrees zählen zum Hauptprojekt
  if (req.method === "GET" && p === "/api/history") {
    return json({ rev: endedRev, items: shownEnded().map(x => { const e = groupOf(x.home || x.cwd, x.sessionId), project = e ? basename(e.main) : x.project; return { ...x, project, projectColor: projectColor(project), ...(e ? { proj: e.main, ...(e.branch ? { branch: e.branch } : {}) } : {}) }; }) });
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/history\/([^/]+)$/))) {
    let key = ""; try { key = decodeURIComponent(r[1]); } catch { return fail(400, "Eintrag ungültig"); }
    saveEnded(forgetEnded(ended, key));
    return json({ ok: true });
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/sleeping\/([\w-]+)$/))) {
    saveSleeping(sleeping.filter(x => x.sessionId !== r![1]));
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/undo\/([\w-]+)$/))) {
    const u = undo.get(r[1]); undo.delete(r[1]);
    if (!u || u.exp < Date.now()) return fail(410, "Rückgängig ist nicht mehr möglich");
    return json({ pane: await actions.resume({ ...u.info, cwd: await ensureWorktree(u.info.cwd) }) });
  }
  // Agent in der Shell starten; /claude bleibt für ältere Oberflächen
  if (req.method === "POST" && (r = m(/^\/api\/shells\/([^/]+)\/(claude|agent)$/))) {
    const b = await body();
    const kind = r[2] === "claude" ? "claude" : String(b.agent || "");
    if (!(FEATURES.kinds || []).includes(kind)) return fail(400, "Dieser Agent ist nicht eingerichtet");
    await actions.agentHere(r[1], kind, { mode: b.mode, ...agentPick(kind, b.model ? String(b.model) : undefined, b.effort ? String(b.effort) : undefined) });
    waechter.started(r[1], "", kind, startCap(undefined, kind, settings));
    return json({ ok: true });
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/panes\/([^/]+)$/))) { await actions.closePane(r[1]); return json({ ok: true }); }
  if (req.method === "DELETE" && (r = m(/^\/api\/spaces\/([^/]+)$/))) { await actions.closeSpace(r[1]); return json({ ok: true }); }
  // Projekt beenden: alle Fenster in diesem Ordner schließen (die App zeigt Projekte statt Spaces)
  if (req.method === "POST" && p === "/api/projects/close") {
    const b = await body();
    const dir = typeof b.dir === "string" ? b.dir.replace(/\/+$/, "") : "";
    if (!dir.startsWith("/") || dir.length < 2) return fail(400, "Ordner ungültig");
    // Nur Projekte im Projektordner: sonst ließe sich mit einem beliebigen Pfad (z. B. dem Heimatordner oder "/") jedes
    // Fenster schließen. Echte Pfade vergleichen, damit ein Symlink nicht am Vergleich vorbeiführt.
    const cdir = canon(dir), rootA = ROOT_RAW.replace(/\/+$/, ""), rootB = projectsReal().replace(/\/+$/, "");
    const under = (p: string, r: string) => !!r && (p === r || p.startsWith(r + "/"));
    if (!under(cdir, rootA) && !under(cdir, rootB)) return fail(400, "Ordner liegt nicht im Projektordner");
    // Die Worktrees des Projekts gehören dazu (die App zeigt sie unter dem Hauptprojekt)
    let closed = await actions.closeProject(dir);
    for (const d of wts.filter(e => e.main === canon(dir) && !e.removedAt).map(e => e.dir)) closed += await actions.closeProject(d);
    // Ebenso die anderen Worktrees des Projekts im Projektordner (projectscan.ts)
    if (dirname(cdir) === projectsReal()) for (const w of projScan().filter(x => x.main === basename(cdir))) closed += await actions.closeProject(join(dirname(dir), w.name));
    return json({ closed });
  }
  // Blockierten App-Worktree trotzdem entfernen: verwirft Änderungen im Ordner, der Branch bleibt
  if (req.method === "DELETE" && (r = m(/^\/api\/worktrees\/([^/]+)$/))) {
    if ((await body()).force !== true) return fail(400, "Löschen verwirft Änderungen, bitte bestätigen");
    const e = wts.find(x => x.name === r![1] && !x.removedAt);
    if (!e) return fail(404, "Worktree nicht gefunden");
    // Ohne aktuellen Stand von herdr ist "belegt" nicht zu prüfen
    if (!poller.snapshot.ok) return fail(503, "herdr nicht erreichbar");
    if (wtUsed().has(e.dir)) return fail(409, "Der Worktree ist noch belegt");
    if (existsSync(e.dir)) {
      const rm = await wtGitTree(e.main, "worktree", "remove", "--force", e.dir);
      if (rm.code !== 0) return fail(500, "Worktree ließ sich nicht entfernen: " + rm.err.trim().split("\n").slice(-2).join(" ").slice(0, 300));
    } else await wtForget(e);
    e.removedAt = Date.now(); e.blocked = null;
    saveWts(); scheduleState();
    return json({ ok: true });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/image$/))) {
    const form = await req.formData().catch(() => null);
    const f = form?.get("image");
    if (!(f instanceof Blob) || !/^image\/(png|jpeg|gif|webp|heic|heif)$/.test(f.type)) return fail(400, "Nur Bilder");
    if (f.size > MAX_IMG) return fail(413, "Bild ist größer als 25 MB");
    mkdirSync(IMG_DIR, { recursive: true });
    const ext = f.type.split("/")[1].replace("jpeg", "jpg");
    const path = join(IMG_DIR, imageName(ext));
    await Bun.write(path, f);
    return json({ path });
  }
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/file$/))) {
    const form = await req.formData().catch(() => null);
    const f = form?.get("file");
    if (!(f instanceof Blob)) return fail(400, "Keine Datei");
    if (f.size > MAX_UPLOAD) return fail(413, "Datei ist größer als 100 MB");
    return json({ path: await saveUpload(UPLOAD_DIR, f as Blob & { name?: string }) });
  }
  if (req.method === "GET" && p === "/api/file") {
    const f = uploadPath(UPLOAD_DIR, url.searchParams.get("path") || "");
    if (!f) return fail(404, "Datei nicht gefunden");
    const name = f.split("/").pop()!;
    return new Response(Bun.file(f), { headers: { "content-type": "application/octet-stream", "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name), "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
  }
  // ---------- Gespräch ----------
  // Diese Funktionen brauchen einen KI-Anbieter (Aufträge: einen Agent mit Werkzeugen); ohne klar ablehnen statt mit einem Prozessfehler
  if (req.method === "POST" && (/^\/api\/talk(all)?\//.test(p) || p === "/api/talkall" || /^\/api\/agents\/[^/]+\/status$/.test(p) || ["/api/optimize", "/api/jobs/optimize", "/api/brief/summarize"].includes(p)) && !aiProvider())
    return fail(409, "Keine KI eingerichtet: unter Einstellungen, Funktionen Claude, Codex, Antigravity oder OpenCode einschalten");
  if (req.method === "POST" && (p === "/api/jobs" || /^\/api\/jobs\/[^/]+\/run$/.test(p)) && !canRunJobs(FEATURES.kinds || []))
    return fail(409, "Aufträge brauchen Claude Code, Codex, Antigravity oder opencode");
  if (req.method === "POST" && (r = m(/^\/api\/talk\/([^/]+)$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    let text = String(b.text || "").trim();
    if (b.event === "agent_done") text = "[Der Agent ist gerade fertig geworden. Sag mir kurz und gesprochen, was dabei herausgekommen ist.]";
    else if (b.event === "start") text = "[Das Gespräch beginnt. Begrüße mich in einem kurzen Satz und sag in ein bis zwei Sätzen, woran der Agent gerade ist.]";
    if (!text) return fail(400, "Leere Nachricht");
    const note = { ask: text, auto: b.event === "agent_done" || b.event === "start" };
    let full: string | Marked = text;
    const info = await session(a);
    let t = talks.get(a.id);
    if (!t || t.closed || b.reset) {
      t?.close();
      // KI fürs Gespräch: eingestellt (falls noch eingerichtet), sonst die Hintergrund-KI
      const te = aiEngine(undefined, "talk"), tEng = PROVIDERS.includes(te as Provider) ? te as Provider : aiProvider()!;
      t = new Talk(talkStarter(aiCtx(tEng)!, startClaude("/tmp", TOOL_ENV), { ...aboutPane(a.id), src: "talk" }), (() => { const mo = aiModel(undefined, false, tEng, "talk"); return typeof mo === "string" ? "" : mo.model || ""; })(), systemPromptMarked({ project: a.project, cwd: a.cwd, title: a.title, status: a.status }, info), info?.feed.length || 0);
      t.tainted = untrusted(info?.feed || []);
      talks.set(a.id, t); talkEng.set(a.id, tEng);
    } else {
      const news = feedSince(info?.feed || [], t.seen);
      if (news) { full = mark(newsNoteMarked(a.status, news), "\n\n", text); t.tainted ||= untrusted((info?.feed || []).slice(t.seen)); }
    }
    t.seen = info?.feed.length || 0;
    const talk = t, enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(ctl) {
        const send = (o: unknown) => { try { ctl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch {} };
        // Lebenszeichen (Leerzeile, die App überspringt sie), damit die Verbindung beim Nachdenken nicht als still gilt
        const alive = setInterval(() => { try { ctl.enqueue(enc.encode("\n")); } catch {} }, 5000);
        try {
          await talk.say(full, async e => {
            if (e.t === "done") {
              const route = routeTasks(b.event, e.tasks, talk.tainted);
              for (const task of route.send) {
                try { await talkForward(a.id, task); send({ t: "handoff", v: task }); }
                catch (err: any) { send({ t: "error", v: "Auftrag nicht übergeben: " + (err?.message || err) }); }
              }
              // Verlauf des Agents war im Kontext: nur vorschlagen, der Nutzer bestätigt in der Oberfläche
              for (const task of route.confirm) send({ t: "confirm", v: task });
            }
            send(e);
          }, () => req.signal.aborted, note);
        } catch (err: any) { send({ t: "error", v: String(err?.message || err) }); }
        clearInterval(alive);
        try { ctl.close(); } catch {}
      },
    });
    return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-herdr-talk-engine": talkEng.get(a.id) || "" } });
  }
  // Vom Nutzer bestätigter Auftrag aus dem Gespräch ("An Agent senden")
  if (req.method === "POST" && (r = m(/^\/api\/talk\/([^/]+)\/forward$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const task = String((await body()).text || "").trim();
    if (!task) return fail(400, "Leere Nachricht");
    if (task.length > 20_000) return fail(400, "Der Auftrag ist zu lang");
    try { return json({ ok: true, queued: await talkForward(a.id, task) }); }
    catch (err: any) { return fail(500, "Auftrag nicht übergeben: " + (err?.message || err)); }
  }
  { const res = await talkAllApi(req, url); if (res) return res; }
  if (req.method === "DELETE" && (r = m(/^\/api\/talk\/([^/]+)$/))) {
    talks.get(r[1])?.close(); talks.delete(r[1]); return json({ ok: true });
  }
  if (req.method === "POST" && p === "/api/tts") {
    const t = ttsOf(STATE_DIR); if (!t) return fail(503, "Keine Stimme eingerichtet");
    const text = String((await body()).text || "").trim().slice(0, 4000); if (!text) return fail(400, "Kein Text");
    try { const res = await speech(t, text); return new Response(res.body, { headers: { "content-type": res.headers.get("content-type") || "audio/mpeg", "cache-control": "no-store" } }); }
    catch (e) { if (e instanceof IntegError) return fail(502, e.message); throw e; }
  }
  if (req.method === "GET" && p === "/api/settings/tts") return json(ttsView(STATE_DIR));
  if (req.method === "PUT" && p === "/api/settings/tts") {
    try {
      const b = await body();
      // Gesprächsmodelle gegen den Katalog der jeweiligen KI prüfen
      for (const [e, v] of Object.entries(b.talkModels && typeof b.talkModels === "object" ? b.talkModels : {})) {
        if (!v) continue;   // Leeren geht immer, auch für eine KI, die nicht mehr eingerichtet ist
        const cat = catalogOf(modelCatalogs(), e);
        if (!cat) return fail(400, "Diese KI ist hier nicht eingerichtet");
        if (v) { const r = pick(cat, { model: String(v) }, true); if (typeof r === "string") return fail(400, r); }
      }
      if (b.talkEngine && !catalogOf(modelCatalogs(), String(b.talkEngine))) return fail(400, "Diese KI ist hier nicht eingerichtet");
      saveTts(STATE_DIR, b);
    } catch (e) { if (e instanceof IntegError) return fail(400, e.message); throw e; }
    for (const t of talks.values()) t.close(); talks.clear(); talkAllApi.close();
    return json(ttsView(STATE_DIR));
  }
  // ---------- Telegram ----------
  if (req.method === "GET" && p === "/api/settings/telegram") return json(telegramView(STATE_DIR));
  if (req.method === "PUT" && p === "/api/settings/telegram") {
    try { saveTelegram(STATE_DIR, await body()); } catch (e) { if (e instanceof IntegError) return fail(400, e.message); throw e; }
    return json(telegramView(STATE_DIR));
  }
  // Gruppe aufnehmen: Name kommt vom Bot (getChat), das prüft zugleich, ob der Bot dort Mitglied ist
  if (req.method === "POST" && p === "/api/settings/telegram/groups") {
    const id = String((await body()).id || "").trim();
    const token = telegramToken(STATE_DIR); if (!token) return fail(400, "Erst den Bot-Token speichern");
    if (!TG_CHAT_RE.test(id)) return fail(400, "Chat-ID ist eine Zahl (bei Gruppen mit Minus) oder @kanalname");
    try { saveTelegramGroup(STATE_DIR, { id, title: await telegramChatTitle(token, id) }); } catch (e) { if (e instanceof IntegError) return fail(400, e.message); throw e; }
    return json(telegramView(STATE_DIR));
  }
  if (req.method === "DELETE" && (r = m(/^\/api\/settings\/telegram\/groups\/([^/]+)$/))) {
    const id = decodeURIComponent(r[1]);
    const used = jobs.jobs.filter(j => j.tgChat === id).map(j => j.name);
    if (used.length) return fail(409, "Wird noch von Aufträgen genutzt: " + used.join(", "));
    const by = chUser("telegram", s => s.tgChat === id);
    if (by) return fail(409, CH_GROUP[by]);
    // Standardgruppe: die nächste rückt nicht still nach, die App fragt, welche es sein soll
    const next = String((await body())?.next || ""), rest = telegramGroups(STATE_DIR).filter(g => g.id !== id);
    if (next && !rest.some(g => g.id === next)) return fail(400, "Diese Gruppe gibt es nicht mehr");
    if (!next && rest.length && telegramView(STATE_DIR).chat === id) return fail(409, "Das ist die Standardgruppe, erst eine andere als Standard wählen");
    // Gemerkt, aber Telegram dort aus: die Wahl ist nicht zu sehen und darf nicht im Weg stehen
    if (prWatchSettings.tgChat === id) { prWatchSettings = { ...prWatchSettings, tgChat: "" }; writeJson("pr-watch.json", prWatchSettings); }
    if (daySettings.tgChat === id) { daySettings = { ...daySettings, tgChat: "" }; writeJson("day-report.json", daySettings); }
    if (diskAlert.tgChat === id) { diskAlert = { ...diskAlert, tgChat: "" }; writeJson("disk-alert.json", diskAlert); }
    removeTelegramGroup(STATE_DIR, id, next);
    return json(telegramView(STATE_DIR));
  }
  if (req.method === "POST" && p === "/api/settings/telegram/test") {
    const token = telegramToken(STATE_DIR), chat = String((await body()).chat || "") || telegramOf(STATE_DIR)?.chat;
    if (!token || !chat) return fail(400, "Erst Bot-Token und eine Gruppe speichern");
    try { await sendTelegram(token, chat, "herdr: Testnachricht, Telegram funktioniert."); return json({ ok: true }); }
    catch (e: any) { return fail(502, e?.message || String(e)); }
  }
  // ---------- WhatsApp als Kanal für App-Meldungen: Ziele (Freischalten nur per Passkey, /api/whatsapp/ask) ----------
  if (req.method === "GET" && p === "/api/settings/whatsapp") return json(waSettings());
  if (p === "/api/settings/whatsapp" || p.startsWith("/api/settings/whatsapp/")) try {
    if (req.method === "PUT" && p === "/api/settings/whatsapp") {
      const b = await body();
      if (b.chat) await wa.call("app", "target-default", { chat: b.chat });
      if (typeof b.sys === "boolean") await wa.call("app", "sys", { on: b.sys });
      return json(waSettings());
    }
    if (req.method === "DELETE" && (r = m(/^\/api\/settings\/whatsapp\/groups\/([^/]+)$/))) {
      const id = decodeURIComponent(r[1]), used = jobs.jobs.filter(j => j.waChat === id).map(j => j.name);
      if (used.length) return fail(409, "Wird noch von Aufträgen genutzt: " + used.join(", "));
      const by = chUser("whatsapp", s => s.waChat === id);
      if (by) return fail(409, CH_GROUP[by]);
      const next = String((await body())?.next || ""), rest = wa.targets.list.filter(g => g.id !== id);
      if (next && !rest.some(g => g.id === next)) return fail(400, "Diese Gruppe gibt es nicht mehr");
      if (!next && rest.length && wa.targets.def === id) return fail(409, "Das ist die Standardgruppe, erst eine andere als Standard wählen");
      await wa.call("app", "target-remove", { chat: id, next });
      // Gemerkt, aber WhatsApp dort aus: wie bei Telegram zurück auf den Standard
      if (prWatchSettings.waChat === id) { prWatchSettings = { ...prWatchSettings, waChat: "" }; writeJson("pr-watch.json", prWatchSettings); }
      if (daySettings.waChat === id) { daySettings = { ...daySettings, waChat: "" }; writeJson("day-report.json", daySettings); }
      if (diskAlert.waChat === id) { diskAlert = { ...diskAlert, waChat: "" }; writeJson("disk-alert.json", diskAlert); }
      return json(waSettings());
    }
    if (req.method === "POST" && p === "/api/settings/whatsapp/test") {
      await sendWhatsapp(String((await body()).chat || ""), appName() + ": " + tr("Testnachricht, WhatsApp funktioniert.", L()));
      return json({ ok: true });
    }
    return fail(404, "Nicht gefunden");
  } catch (e) { if (e instanceof WaError) return fail(e.status, e.message); throw e; }
  // ---------- Aufträge ----------
  if (req.method === "GET" && p === "/api/jobs") return json({ jobs: jobs.view(), telegram: !!telegramToken(STATE_DIR) && telegramGroups(STATE_DIR).length > 0, tgGroups: telegramGroups(STATE_DIR), tgDefault: telegramOf(STATE_DIR)?.chat || "", wa: waView() });
  if (req.method === "POST" && p === "/api/jobs") {
    try { return json(jobs.upsert(await body())); } catch (e) { if (e instanceof JobError) return fail(e.status, e.message); throw e; }
  }
  // Statusabfrage: Lagebericht zu einem Agent, ohne ihn zu unterbrechen (Verlauf und Bildschirm von außen gelesen).
  // Ohne Wahl das Modell, mit dem der Agent gerade läuft; sonst KI und Modell aus dem Fenster.
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/status$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    const i = await session(a);
    let engine: string, model: string | undefined;
    if (b.engine) {
      const e = aiEngine(b.engine); if (!PROVIDERS.includes(e as Provider)) return fail(400, e);
      const mo = aiModel(b.model, true, e); if (typeof mo === "string") return fail(400, mo);
      engine = e; model = mo.model;
    } else {
      const own = agentModelPick(a.kind, cfgOf(a.sessionId, i, "model") ?? i?.model ?? null, modelCatalogs());
      const e = own && PROVIDERS.includes(own.engine as Provider) ? own.engine : aiEngine(undefined);
      if (!PROVIDERS.includes(e as Provider)) return fail(400, e);
      engine = e; model = own && own.engine === e ? own.model : (() => { const mo = aiModel(undefined, false, e); return typeof mo === "string" ? undefined : mo.model; })();
    }
    const screen = await readVisible(a.id);
    const user = statusUserMarked({ project: a.project, cwd: a.cwd, title: plainTitle(a.title), status: a.status, kind: a.kind, workingSince: a.status === "working" ? a.since || null : null, lastActive: i?.last || null, openTool: i?.openTool || null, now: Date.now() }, i?.feed || [], screen, settings.lang === "en" ? "en" : "de");
    try {
      const text = await aiComplete(aiCtx(engine as Provider)!, { system: loadStatusPrompt(STATE_DIR), user: user.text, vars: { user: user.vars }, log: { ...aboutPane(a.id), src: "status" }, model, claudeModel: model, timeoutMs: 240_000 });
      return json({ text, engine, model: model || "", at: Date.now() });
    } catch (e: any) { return fail(e?.status || 502, e?.message || String(e)); }
  }
  // Name mit KI neu setzen: die KI liest den Verlauf und vergibt einen kurzen Namen, der dann wie beim Umbenennen von Hand
  // über /rename an den Agent geht. Gefragt wird das Modell, mit dem der Agent läuft, sonst die Hintergrund-KI.
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/rename-ai$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    if (!["claude", "codex", "agy", "opencode"].includes(a.kind)) return fail(400, "Umbenennen geht bei diesem Agent nicht");
    // Vor dem Aufruf der KI prüfen, nicht erst danach: /rename geht nur, wenn der Agent nicht arbeitet
    if (a.status === "working" || a.status === "blocked") return fail(409, "Geht nur, wenn der Agent nicht arbeitet");
    const i = await session(a), feed = i?.feed || [];
    if (!hasNameMaterial(feed)) return fail(409, "Noch kein Verlauf, aus dem sich ein Name ergibt");
    const own = agentModelPick(a.kind, cfgOf(a.sessionId, i, "model") ?? i?.model ?? null, modelCatalogs());
    const engine = own && PROVIDERS.includes(own.engine as Provider) ? own.engine : aiEngine(undefined);
    if (!PROVIDERS.includes(engine as Provider)) return fail(409, engine);
    const model = own && own.engine === engine ? own.model : (() => { const mo = aiModel(undefined, false, engine); return typeof mo === "string" ? undefined : mo.model; })();
    let name = "";
    const user = renameAiMarked({ project: a.project, title: plainTitle(a.title) }, feed);
    try { name = parseAiName(await aiComplete(aiCtx(engine as Provider)!, { system: RENAME_AI_SYSTEM, user: user.text, vars: { user: user.vars }, log: { ...aboutPane(a.id), src: "name" }, model, claudeModel: model, timeoutMs: 120_000 })); }
    catch (e: any) { return fail(e?.status || 502, e?.message || String(e)); }
    if (!name) return fail(502, "Die KI hat keinen Namen geliefert");
    // Der Agent kann inzwischen wieder arbeiten: rename prüft das selbst und meldet es (ActionError)
    await actions.rename(a.id, name);
    setTimeout(scheduleState, 800); setTimeout(scheduleState, 2000);
    return json({ ok: true, name, engine, model: model || "" });
  }
  if (req.method === "GET" && p === "/api/settings/status-prompt") { const prompt = loadStatusPrompt(STATE_DIR); return json({ prompt, standard: DEFAULT_STATUS_PROMPT, isDefault: prompt === DEFAULT_STATUS_PROMPT }); }
  if (req.method === "PUT" && p === "/api/settings/status-prompt") {
    try { const prompt = saveStatusPrompt(STATE_DIR, (await body()).prompt); return json({ prompt, standard: DEFAULT_STATUS_PROMPT, isDefault: prompt === DEFAULT_STATUS_PROMPT }); }
    catch (e) { if (e instanceof StatusError) return fail(e.status, e.message); throw e; }
  }
  // Prompt bei jeder Nachricht an alle eingeschalteten Agents (Hooks bzw. opencode-Plugin), siehe everyprompt.ts
  if (req.method === "GET" && p === "/api/settings/every-prompt") return json(everyPromptView(homedir(), STATE_DIR, FEATURES.kinds));
  if (req.method === "PUT" && p === "/api/settings/every-prompt") {
    try { const r = saveEveryPrompt(homedir(), STATE_DIR, FEATURES.kinds, await body()); everyKinds.at = 0; scheduleState(); return json(everyPromptView(homedir(), STATE_DIR, FEATURES.kinds, r.errors)); }
    catch (e) { if (e instanceof EveryPromptError) return fail(e.status, e.message); throw e; }
  }
  // Prompts für „Verbessern“ (Nachricht an einen Agent, Aufgabe eines Auftrags), siehe optprompts.ts
  if (req.method === "GET" && p === "/api/settings/optimize-prompts") return json(optPromptsView(STATE_DIR));
  if (req.method === "PUT" && p === "/api/settings/optimize-prompts") {
    try { saveOptPrompts(STATE_DIR, await body()); return json(optPromptsView(STATE_DIR)); }
    catch (e) { if (e instanceof OptPromptError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/optimize") {
    try { const b = await body(); const e = aiEngine(b.engine); if (!PROVIDERS.includes(e as Provider)) return fail(400, e);
      const mo = aiModel(b.model, true, e); if (typeof mo === "string") return fail(400, mo);
      // Mit Agent: dessen ganzer Chatverlauf als Kontext, damit der Optimierer weiß, worum es gerade geht
      const a = b.agent ? agentOf(String(b.agent)) : null;
      const feed = a ? (await session(a).catch(() => null))?.feed ?? [] : [];
      return json({ prompt: await optimizePrompt(jobSpawn, { prompt: b.prompt, cwd: a?.cwd || b.cwd, feed }, mo.model || "opus", "agent", aiAsk(e as Provider), loadOptPrompts(STATE_DIR).agent, a ? aboutPane(a.id) : {}) }); }
    catch (e: any) { if (e instanceof JobError) return fail(e.status, e.message); return fail(502, e?.message || String(e)); }
  }
  if (req.method === "POST" && p === "/api/jobs/optimize") {
    try { const b = await body(); const e = aiEngine(b.optEngine); if (!PROVIDERS.includes(e as Provider)) return fail(400, e);
      const mo = aiModel(b.optModel, true, e); if (typeof mo === "string") return fail(400, mo);
      return json({ prompt: await optimizePrompt(jobSpawn, { ...b, telegram: !!b.telegram && jobs.appTelegram(), whatsapp: !!b.whatsapp && jobs.appWhatsapp() }, mo.model || "opus", "job", aiAsk(e as Provider), loadOptPrompts(STATE_DIR).job, { title: String(b.name || "") }) }); }
    catch (e: any) { if (e instanceof JobError) return fail(e.status, e.message); return fail(502, e?.message || String(e)); }
  }
  if ((r = m(/^\/api\/jobs\/([\w-]+)(\/run|\/runs)?$/))) {
    try {
      if (req.method === "PUT" && !r[2]) return json(jobs.upsert(await body(), r[1]));
      if (req.method === "DELETE" && !r[2]) { jobs.remove(r[1]); return json({ ok: true }); }
      if (req.method === "GET" && r[2] === "/runs") { if (!jobs.get(r[1])) return fail(404, "Auftrag nicht gefunden"); return json({ runs: jobs.runs(r[1]) }); }
      if (req.method === "POST" && r[2] === "/run") {
        if (!jobs.get(r[1])) return fail(404, "Auftrag nicht gefunden");
        if (jobs.running.has(r[1])) return fail(409, "Läuft schon");
        jobs.run(r[1], true).catch(e => console.error("Auftrag:", e));
        return json({ ok: true });
      }
    } catch (e) { if (e instanceof JobError) return fail(e.status, e.message); throw e; }
  }
  // ---------- Speicher ----------
  // ---------- Update aus GitHub ----------
  if (req.method === "GET" && p === "/api/update") return json(updateView());
  // ---------- Fehler melden, Idee vorschlagen ----------
  // Vorschau: geschwärzter Text plus Siegel. Absenden: genau dieser Text, nur mit gültigem Siegel, über die Inbox.
  // Antwort beim Absenden { nummer } oder { gesendet: false, fehler, captcha?, aus? }
  if (req.method === "POST" && (p === "/api/report/preview" || p === "/api/report")) {
    const b = await body();
    try {
      if (p === "/api/report/preview") {
        const diag = b.diag ? await diagnostics(String(req.headers.get("user-agent") || "")) : undefined;
        const prep = prepare({ title: String(b.title || ""), text: String(b.text || ""), diag, kind: kindOf(b.kind), kontakt: String(b.kontakt || "") }, redactCtx(), !!INBOX_ORIGIN);
        return json({ ...prep, sig: sealReport(REPORT_KEY, prep) });
      }
      const prep = unsealReport(REPORT_KEY, b, !!INBOX_ORIGIN);
      return json(await meldungEinreichen(inboxDeps(), prep, String(b.turnstile || "")));
    } catch (e: any) { if (e instanceof ReportError) return fail(e.status, e.message); return fail(500, e?.message || String(e)); }
  }
  // ---------- Fehler zu einem Chat melden ----------
  if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/report\/(optimize|preview)$/))) {
    const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    try {
      const d = await chatReportData(a);
      if (r[2] === "optimize") {
        const text = String(b.text || "");
        if (text.trim().length < 3) return fail(400, "Erst beschreiben, was passiert ist");
        if (text.length > 20_000) return fail(400, "Die Beschreibung ist zu lang");
        const e = aiEngine(b.engine); if (!PROVIDERS.includes(e as Provider)) return fail(400, e);
        const mo = aiModel(b.model, true, e); if (typeof mo === "string") return fail(400, mo);
        const out = await askText(jobSpawn, OPTIMIZE_REPORT_SYSTEM, optimizeInputMarked(String(b.title || ""), text, d.meta, d.feed), mo.model || "opus", homeOf(a) || a.cwd, aiAsk(e as Provider), { ...aboutPane(a.id), src: "report", ask: text });
        return json(parseOptimized(out, String(b.title || "")));
      }
      const bundle = buildBundle({ title: String(b.title || ""), text: String(b.text || ""), severity: severityOf(b.severity), agent: d.meta, feed: d.feed, truncated: d.truncated, raw: d.raw,
        diag: await diagnostics(String(req.headers.get("user-agent") || "")), client: typeof b.client === "object" && b.client ? b.client : {}, errors: readErrors(b.errors),
        shots: readShots(b.shots), view: cleanView(b.view) });
      chatReports.put(bundle);
      return json({ id: bundle.id, title: bundle.title, body: bundle.summary, inbox: !!INBOX_ORIGIN, files: dateiListe(bundle) });
    } catch (e: any) {
      if (e instanceof ChatReportError || e instanceof JobError) return fail(e.status, e.message);
      return fail(502, e?.message || String(e));
    }
  }
  // Absenden: Rumpf { id, turnstile }. Erst lokal speichern, dann an die Inbox. Antwort { id, local, nummer } oder
  // { id, local, gesendet: false, fehler, captcha?, aus? }; das Paket bleibt dann lokal für "Erneut senden".
  if (req.method === "POST" && p === "/api/report/chat") {
    const b = await body();
    const bundle: Bundle | null = chatReports.take(String(b.id || ""));
    if (!bundle) return fail(409, "Die Vorschau ist abgelaufen, bitte neu laden");
    const local = saveLocal(STATE_DIR, bundle);
    return json(await einreichen(inboxDeps(), bundle, local, String(b.turnstile || "")));
  }
  // Erneut senden: Rumpf { id, turnstile }, liest das Paket aus <state>/reports/<id>/
  if (req.method === "POST" && p === "/api/report/chat/retry") {
    const b = await body();
    const r = await nochmalEinreichen(inboxDeps(), String(b.id || ""), String(b.turnstile || ""));
    return r ? json(r) : fail(404, "Bericht nicht gefunden");
  }
  if (req.method === "POST" && p === "/api/update/check") { await runUpdateCheck(); return json(updateView()); }
  // App wieder im Vordergrund: kurz nachsehen (höchstens alle 30 s), das Ergebnis kommt über den WebSocket
  if (req.method === "POST" && p === "/api/update/probe") { void probeUpdate(30_000); return json({ ok: true }); }
  if (req.method === "POST" && p === "/api/update/apply") {
    if (updateBusy) return fail(409, "Update läuft schon");
    if (DOCKER === "dev") return fail(409, "Entwicklungsmodus, Update über git im Quellordner");
    if (!DOCKER) {
      // Im PR-Test heißt Update: auf den neuen Stand desselben PRs, mit denselben Prüfungen wie beim Wechsel
      const st = await appState(exec, APP_ROOT, STATE_DIR);
      if (st.kind === "prtest" && st.marker) {
        try {
          const u = await checkNow();
          const why = blocker(u);
          if (why) return fail(409, why);
          // Neuer Stand eines fremden PRs: neue Bestätigung mit der PR-Nummer, wie beim ersten Wechsel
          const b = await body();
          return await prSwitch(st.marker.number, u.latest, Number(b?.confirmForeign) || undefined);
        } catch (e: any) { if (e instanceof UpdateError) return fail(e.status, e.message); throw e; }
      }
      // Nach dem await oben erneut prüfen: ein Wechsel kann inzwischen begonnen haben
      if (updateBusy) return fail(409, "Update läuft schon");
    }
    { const busy = jobsBusy(); if (busy) return busy; }
    updateBusy = true; broadcast({ type: "update", data: updateView() });
    if (DOCKER === "image") {
      try {
        const r = await applyImageUpdate(STATE_DIR, await checkNow());
        activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Aktualisiert", d: r.from.slice(0, 7) + " auf " + r.to.slice(0, 7) });
        // Scheitert der Neustart in ctl (Rücksprung auf das alte Image), läuft dieser Prozess weiter: dann wieder freigeben
        setTimeout(() => { updateBusy = false; broadcast({ type: "update", data: updateView() }); }, 3 * 60_000);
        return json({ ok: true, ...r, restarting: true });   // ctl startet die App mit dem neuen Image neu
      } catch (e: any) {
        updateBusy = false; broadcast({ type: "update", data: updateView() });
        if (e instanceof UpdateError) return fail(e.status, e.message);
        throw e;
      }
    }
    try {
      const u = await checkNow();
      const r = await applyUpdate(exec, APP_ROOT, process.execPath, u);
      activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Aktualisiert", d: r.from.slice(0, 7) + " auf " + r.to.slice(0, 7) });
      // Antwort noch rausschicken, dann beenden: systemd startet mit dem neuen Stand (Restart=on-failure)
      setTimeout(() => process.exit(75), 800);
      return json({ ok: true, ...r, restarting: true });
    } catch (e: any) {
      updateBusy = false; broadcast({ type: "update", data: updateView() });
      if (e instanceof UpdateError) return fail(e.status, e.message);
      throw e;
    }
  }
  // Versionen: alle Releases mit ihren Änderungen, und eine davon installieren (auch zurück auf eine ältere)
  if (req.method === "GET" && p === "/api/releases") {
    const page = Math.max(1, Math.min(1000, Math.floor(Number(url.searchParams.get("page"))) || 1));
    try { return json(await releasesView(page)); }
    catch (e: any) { if (e instanceof UpdateError) return fail(e.status, e.message); return fail(502, e?.message || String(e)); }
  }
  if (req.method === "POST" && p === "/api/update/install") {
    const tag = String((await body()).tag || "");
    if (updateBusy) return fail(409, "Update läuft schon");
    if (DOCKER === "dev") return fail(409, "Entwicklungsmodus, Update über git im Quellordner");
    if (!DOCKER) {
      // Nur auf Production: im PR-Test oder auf einem fremden Zweig gibt es keinen Versionswechsel
      const st = await appState(exec, APP_ROOT, STATE_DIR);
      if (st.lock) return fail(409, st.lock);
      if (st.kind !== "production") return fail(409, "Versionen wechseln geht nur auf Production");
      if (updateBusy) return fail(409, "Update läuft schon");
    }
    { const busy = jobsBusy(); if (busy) return busy; }
    updateBusy = true; broadcast({ type: "update", data: updateView() });
    // Vor einem Rücksprung den Zustandsordner sichern (ersetzt eine ältere Sicherung)
    const backupFirst = (older: boolean) => {
      if (!older) return;
      try { makeRollbackBackup(STATE_DIR, { at: Date.now(), from: update?.version || (DOCKER === "image" ? process.env.HERDR_POCKET_COMMIT! : update?.current || "").slice(0, 7), to: tag, format: stateFormat(STATE_DIR) }); }
      catch (e: any) { throw new UpdateError(500, "Sicherung ging nicht, Version bleibt: " + (e?.message || e)); }
    };
    try {
      const r = DOCKER === "image"
        ? await installReleaseImage(STATE_DIR, process.env.HERDR_POCKET_COMMIT!, POCKET_REPO, tag, stateFormat(STATE_DIR), fetch, undefined, backupFirst)
        : await installReleaseGit(exec, APP_ROOT, process.execPath, await releaseRepo(), tag, stateFormat(STATE_DIR), fetch, undefined, backupFirst);
      activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Version gewechselt", d: r.tag + " (" + r.to.slice(0, 7) + ")" });
      // Docker: ctl startet die App mit dem Image neu; scheitert das, läuft dieser Prozess weiter und gibt wieder frei.
      // Ohne Docker: Antwort noch rausschicken, dann beenden, systemd startet mit dem neuen Stand (Restart=on-failure)
      if (DOCKER === "image") setTimeout(() => { updateBusy = false; broadcast({ type: "update", data: updateView() }); }, 3 * 60_000);
      else setTimeout(() => process.exit(75), 800);
      return json({ ok: true, ...r, restarting: true });
    } catch (e: any) {
      updateBusy = false; broadcast({ type: "update", data: updateView() });
      if (e instanceof UpdateError) return fail(e.status, e.message);
      throw e;
    }
  }
  // Sicherung vor dem letzten Rücksprung: zurückspielen (dann Neustart) oder löschen
  if (req.method === "POST" && p === "/api/update/rollback-backup/restore") {
    if (updateBusy) return fail(409, "Update läuft schon");
    if (!rollbackInfo(STATE_DIR)) return fail(404, "Keine Sicherung vorhanden");
    if (rollbackInfo(STATE_DIR)!.format > STATE_FORMAT) return fail(409, "Diese Sicherung ist in einem neueren Format, erst die Version installieren, von der sie stammt");
    { const busy = jobsBusy(); if (busy) return busy; }
    updateBusy = true; broadcast({ type: "update", data: updateView() });
    // Antwort raus, dann in einem Zug zurückspielen und beenden: kein anderer Schreiber kommt dazwischen.
    // Neustart: systemd (Restart=on-failure) bzw. Docker (restart: unless-stopped)
    setTimeout(() => {
      try { const m = restoreRollbackBackup(STATE_DIR, STATE_FORMAT); console.log("Sicherung vom " + new Date(m.at).toISOString() + " zurückgespielt"); }
      catch (e) { console.error("Sicherung zurückspielen:", e); updateFailed = "Sicherung zurückspielen ging nicht"; updateBusy = false; broadcast({ type: "update", data: updateView() }); return; }
      process.exit(75);
    }, 800);
    return json({ ok: true, restarting: true });
  }
  if (req.method === "DELETE" && p === "/api/update/rollback-backup") { dropRollbackBackup(STATE_DIR); return json({ ok: true }); }
  // Hinweis auf ein gescheitertes Update oder einen Rückfall aus dem PR-Test bleibt, bis er weggetippt wird
  if (req.method === "POST" && p === "/api/update/failed/dismiss") { updateFailed = ""; broadcast({ type: "update", data: updateView() }); return json(updateView()); }
  // ---------- PR testen (nur ohne Docker, nur mit Schreibrecht auf das Repo der App) ----------
  if (p === "/api/prtest" || p.startsWith("/api/prtest/")) {
    if (DOCKER) return fail(409, "PR testen gibt es nur ohne Docker");
    if (req.method === "GET" && p === "/api/prtest") {
      if (!(await prAllowed())) return json({ allowed: false });
      const unit = unitOf();
      const state = await appState(exec, APP_ROOT, STATE_DIR);
      try {
        return json({ allowed: true, guard: !!unit && guardReady(homedir(), unit), lock: state.lock, state, prs: await listPrs(exec, APP_ROOT, POCKET_REPO) });
      } catch (e: any) { if (e instanceof UpdateError) return fail(e.status, e.message); throw e; }
    }
    if (req.method === "POST" && p === "/api/prtest/switch") {
      if (updateBusy) return fail(409, "Update läuft schon");
      const b = await body();
      return prSwitch(Number(b?.number), String(b?.sha || ""), Number(b?.confirmForeign) || undefined);
    }
    // Die Oberfläche hat im PR-Test einmal fertig geladen: zusammen mit einer Minute Laufzeit heißt das gesund.
    // Keine PR-Berechtigung nötig (Anmeldung wie überall in der App), wirkt nur mit Marker im Zustand PR-Test.
    if (req.method === "POST" && p === "/api/prtest/alive") {
      const b = await req.json().catch(() => ({})) as { boot?: unknown };
      if (!aliveFromThisBoot(b.boot, BOOT_ID) || !readMarker(STATE_DIR)) return json({ ok: false });
      const st = await appState(exec, APP_ROOT, STATE_DIR);
      if (st.kind !== "prtest") return json({ ok: false });
      uiAlive = true;
      tryHealthy();
      return json({ ok: true });
    }
    if (req.method === "POST" && p === "/api/prtest/leave") {
      // Sperre sofort, vor dem ersten await; bei einem Fehler unten wieder frei
      if (updateBusy) return fail(409, "Update läuft schon");
      { const busy = jobsBusy(); if (busy) return busy; }
      updateBusy = true;
      try {
        const b = await body();
        // Zurück geht auch, wenn gh inzwischen abgemeldet ist, solange ein PR-Test läuft: es führt nur auf den
        // gesicherten Production-Stand, nie auf fremden Code
        if (!readMarker(STATE_DIR) && !(await prAllowed(true))) throw new UpdateError(403, "Keine Berechtigung, PRs zu testen");
        broadcast({ type: "update", data: updateView() });
        const finish = await leavePr(exec, { root: APP_ROOT, stateDir: STATE_DIR, bun: process.execPath, restore: b?.restore === true });
        activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Zurück zu Production", d: b?.restore === true ? "Daten von vor dem Test zurückgespielt" : "" });
        // Daten erst unmittelbar vor dem Beenden zurückspielen, synchron, ohne await dazwischen
        setTimeout(() => { try { finish(); } catch (e) { console.error("Zurückspielen:", e); } process.exit(75); }, 800);
        return json({ ok: true, restarting: true });
      } catch (e: any) {
        updateBusy = false; broadcast({ type: "update", data: updateView() });
        if (e instanceof UpdateError) return fail(e.status, e.message);
        throw e;
      }
    }
  }
  { const res = await setupApi(req, url); if (res) return res; }
  { const res = await mcpServersApi(req, url); if (res) return res; }
  { const res = await ocEndpointsApi(req, url); if (res) return res; }
  { const res = await waApi(req, url); if (res) return res; }
  { const res = await permRuleApi(req, url); if (res) return res; }
  // Funktionen an- und abschalten (wie install.sh): features.json, dazu Antwortknöpfe und Abo-Anzeige in Claudes Einstellungen
  if (req.method === "GET" && p === "/api/settings/features") return json(featureView());
  // E-Mail per SMTP: Server, Absender, Benutzer; das Passwort wird nie zurückgegeben
  if (req.method === "GET" && p === "/api/settings/mail") return json({ smtp: loadSmtp(STATE_DIR), hasPass: !!smtpPass(STATE_DIR) });
  if (req.method === "PUT" && p === "/api/settings/mail") {
    try { const s = saveSmtp(STATE_DIR, await body()); return json({ smtp: s, hasPass: !!smtpPass(STATE_DIR) }); }
    catch (e) { if (e instanceof MailError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/settings/mail/test") {
    const s = loadSmtp(STATE_DIR); if (!s) return fail(409, "Kein Mailserver eingerichtet");
    const to = String((await body()).to || s.from).trim();
    try { await sendMail(s, smtpPass(STATE_DIR), [to], appName() + ": " + tr("Testmail", L()), tr("Wenn du das liest, kann herdr Ergebnisse von Aufträgen per E-Mail schicken.", L()).replace("herdr", appName()), undefined, appName()); return json({ ok: true, to }); }
    catch (e: any) { return fail(e instanceof MailError ? e.status : 424, String(e?.message || e).slice(0, 300)); }
  }
  // Tagesrückblick (dayreport.ts): Einstellungen, letzter Rückblick, sofort erstellen
  if (req.method === "GET" && p === "/api/settings/day-report") return json(dayView());
  if (req.method === "PUT" && p === "/api/settings/day-report") {
    try {
      const next = mergeDayReport(daySettings, await body());
      const missing = next.channels.find(c => !daySettings.channels.includes(c) && !dayReady(c));
      if (missing) return fail(409, NOT_READY[missing]);
      const rearm = next.on && (!daySettings.on || next.time !== daySettings.time);
      daySettings = next; writeJson("day-report.json", daySettings);
      if (rearm) dayReporter.rearm();
      return json(dayView());
    } catch (e) { if (e instanceof DayReportError) return fail(e.status, e.message); throw e; }
  }
  // Läuft im Hintergrund weiter (eine KI-Anfrage je Agent), die App fragt den Stand ab
  if (req.method === "POST" && p === "/api/settings/day-report/run") {
    if (dayReporter.running) return fail(409, "Der Tagesrückblick wird gerade erstellt");
    void dayReporter.run().catch(e => console.error("Tagesrückblick:", e));
    return json(dayView());
  }
  // Zustand sichern und umziehen: Export als JSON (Geheimnisse nur verschlüsselt), Import mit Vorschau, danach Neustart
  if (req.method === "POST" && p.startsWith("/api/backup/")) {
    const b: any = await body();
    try {
      if (p === "/api/backup/export") return json(await makeExport(STATE_DIR, b.secrets ? String(b.password || "") : undefined));
      const r: any = await readExport(b.file, b.password ? String(b.password) : undefined, !!b.skipSecrets);
      const summary = { files: Object.keys(r.files), secret: r.secret, hasSecrets: r.hasSecrets, created: r.created, jobs: r.files["jobs.json"] ? ((j: unknown) => Array.isArray(j) ? j.length : 0)(JSON.parse(r.files["jobs.json"])) : 0 };
      if (p === "/api/backup/check") return json(summary);
      if (p === "/api/backup/import") {
        { const busy = jobsBusy(); if (busy) return busy; }
        const done = applyImport(STATE_DIR, r.files);
        console.log("Import: " + done.join(", ") + ", Neustart");
        setTimeout(() => process.exit(75), 800);
        return json({ ...summary, done });
      }
    } catch (e) { if (e instanceof BackupError) return fail(e.status, e.message); throw e; }
    return fail(404, "Nicht gefunden");
  }
  // Eigene Anmeldung verwalten (nur angemeldet): Passwort, Authenticator-App, Passkeys, alle Geräte abmelden
  if (p.startsWith("/api/auth/")) {
    // Ohne eigene Anmeldung (Cloudflare Access, VPN): die Einstellungen fragen trotzdem nach, kein Fehler im Browser
    if (!LOCAL && req.method === "GET" && p === "/api/auth/security") return json(null);
    if (!LOCAL) return fail(404, "Eigene Anmeldung ist nicht eingeschaltet");
    try {
      if (req.method === "GET" && p === "/api/auth/security") return json(LOCAL.status());
      // Änderungen am Konto nur mit dem aktuellen Passwort (ohne Passwort: frische Anmeldung), danach Mitteilung an alle Geräte
      if (req.method === "PUT" && p === "/api/auth/password") { const b = await body(); await LOCAL.setPassword(String(b.password || ""), String(b.old || ""), req); accountChanged("Passwort geändert"); return json({ ok: true }); }
      if (req.method === "POST" && p === "/api/auth/totp/start") { const t = LOCAL.totpStart(); return json({ ...t, svg: qrSvg(t.uri) }); }
      if (req.method === "POST" && p === "/api/auth/totp/confirm") { const b = await body(); const had = LOCAL.status().totp; await LOCAL.totpConfirm(String(b.code || ""), req, b.password); accountChanged(had ? "Authenticator-App ersetzt" : "Authenticator-App eingerichtet"); return json(LOCAL.status()); }
      if (req.method === "POST" && p === "/api/auth/totp/remove") { await LOCAL.totpRemove(String((await body()).password || "")); accountChanged("Authenticator-App entfernt"); return json(LOCAL.status()); }
      // Früh prüfen, damit der Browser keinen Passkey anlegt, den der Server dann ablehnt; maßgeblich ist register
      if (req.method === "POST" && p === "/api/auth/passkey/register-options") { await LOCAL.reauth(req, (await body()).password); return json(LOCAL.registerOptions()); }
      if (req.method === "POST" && p === "/api/auth/passkey/register") { const pk = await LOCAL.register(await body(), req); accountChanged("Passkey hinzugefügt", pk.name); return json(LOCAL.status()); }
      if (req.method === "DELETE" && (r = p.match(/^\/api\/auth\/passkey\/([\w-]{16,1400})$/))) {
        const name = LOCAL.status().passkeys.find(x => x.id === r![1])?.name;
        await LOCAL.removePasskey(r[1], req, (await body()).password);
        if (name !== undefined) accountChanged("Passkey entfernt", name);
        return json(LOCAL.status());
      }
      if (req.method === "POST" && p === "/api/auth/logout-all") { LOCAL.logout(req, true); for (const c of clients) { try { c.close(4001, "abgemeldet"); } catch {} } return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json; charset=utf-8", "set-cookie": LOCAL.clearCookie() } }); }
    } catch (e) { if (e instanceof AuthError) return fail(e.status, e.message); throw e; }
    return fail(404, "Nicht gefunden");
  }
  // Hintergrund-KI: Anbieter, Adresse und Modell der eigenen API; der Schlüssel wird nie zurückgegeben
  if (req.method === "GET" && p === "/api/settings/ai") return json(aiView());
  if (req.method === "PUT" && p === "/api/settings/ai") {
    try { aiSettings = saveAi(STATE_DIR, await body()); talks.forEach(t => t.close()); talks.clear(); talkAllApi.close(); scheduleState(); return json(aiView()); }
    catch (e) { if (e instanceof AiError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/settings/ai/test") {
    // engine: "openai" prüft die eigene API, auch wenn sie gerade nicht in Gebrauch ist
    const c = (await body()).engine === "openai" && aiSettings.baseUrl ? aiCtx("openai") : aiCtx(); if (!c) return fail(409, "Kein KI-Anbieter eingerichtet");
    try { const t = await aiComplete(c, { system: "Antworte mit genau einem Wort.", user: "Sag: bereit", log: { src: "test" }, claudeModel: "haiku", timeoutMs: 120_000 }); return json({ ok: true, provider: c.provider, text: t.slice(0, 200) }); }
    catch (e: any) { return fail(502, String(e?.message || e).slice(0, 300)); }
  }
  if (req.method === "PUT" && p === "/api/settings/features") {
    const b = await body();
    // Erst die Aufträge, dann die Funktion: sonst bliebe Telegram an Aufträgen an, die nichts mehr schicken
    if (b.telegram === false && jobs.appTelegram() && jobs.telegramJobs().length) return fail(409, "Telegram ist noch in Aufträgen an, erst dort ausschalten");
    // Ebenso PR-Wächter und Tagesrückblick: ihre Meldungen kämen sonst still nicht mehr an
    const by = b.telegram === false && jobs.appTelegram() ? chUser("telegram", s => s.on) : null;
    if (by) return fail(409, by === "prwatch" ? "Der PR-Wächter schickt noch per Telegram, erst dort ausschalten" : by === "disk" ? "Die Speicherplatz-Warnung geht noch per Telegram, erst dort ausschalten" : "Der Tagesrückblick schickt noch per Telegram, erst dort ausschalten");
    const waWhy = b.whatsapp === false && FEATURES.whatsapp ? waBlock() : null;
    if (waWhy) return fail(409, waWhy);
    try {
      const was = answersState(homedir(), FEATURES.kinds).state !== "aus";
      saveFeatures(STATE_DIR, b);
      // Regel folgt den Agents: neu eingeschaltete bekommen sie, abgeschaltete verlieren sie
      if (typeof b.answers === "boolean" || Array.isArray(b.kinds))
        setAnswers(homedir(), loadFeatures(STATE_DIR, homedir(), whichTool).kinds, typeof b.answers === "boolean" ? b.answers : was, join(APP_ROOT, "install", "claude-md", "antworten.md"));
      if (typeof b.tips === "boolean") setTips(homedir(), b.tips);
      if (typeof b.usage === "boolean") setUsage(homedir(), b.usage, "sh " + join(APP_ROOT, "bin", "usage-statusline.sh"));
    } catch (e: any) { return fail(400, e.message || "Ging nicht"); }
    FEATURES = loadFeatures(STATE_DIR, homedir(), whichTool);
    if (typeof b.whatsapp === "boolean") wa.set(FEATURES.whatsapp);
    // Prompt bei jeder Nachricht folgt den Agents wie die Antwortknöpfe
    if (Array.isArray(b.kinds)) { syncEveryPrompt(homedir(), STATE_DIR, FEATURES.kinds); everyKinds.at = 0; }
    if (Array.isArray(b.kinds)) void mcpServersApi.syncAll().catch(e => console.error("MCP-Server abgleichen:", e));
    if (Array.isArray(b.kinds)) syncOcEndpoints();
    if (Array.isArray(b.kinds) && b.kinds.includes("agy")) void refreshAgy(true);
    if (Array.isArray(b.kinds) && b.kinds.includes("opencode")) void refreshOc(true);
    scheduleState();
    return json(featureView());
  }
  if (req.method === "GET" && p === "/api/settings/mcp") return json(mcpView());
  if (req.method === "PUT" && p === "/api/settings/mcp") {
    const b = await body();
    if (MCP_OIDC && (b.url !== undefined || b.aud !== undefined)) return fail(409, "Die Anmeldung über OIDC wird in der Umgebung des Servers eingerichtet");
    if (!MCP_OIDC && CFG.auth.kind !== "cloudflare") return fail(409, "Fernsteuerung geht nur mit Cloudflare Access oder einem eigenen OIDC-Anmeldeserver");
    const cur = readJson<McpFile>("mcp.json", {});
    const next: McpFile = { ...cur };
    if (b.mode !== undefined) {
      if (!MCP_MODES.includes(b.mode as McpMode)) return fail(400, "Unbekannte Stufe");
      next.mode = b.mode;
    }
    if (b.maxAgents !== undefined) {
      if (!MCP_MAX_AGENTS.includes(Number(b.maxAgents))) return fail(400, "Unbekannte Obergrenze");
      next.maxAgents = Number(b.maxAgents);
    }
    if (b.searchMaxFileMb !== undefined) {
      if (!SEARCH_FILE_MB.includes(Number(b.searchMaxFileMb))) return fail(400, "Unbekannte Dateigröße für die Suche");
      next.searchMaxFileMb = Number(b.searchMaxFileMb);
    }
    if (b.autoClose !== undefined) {
      const h = Number(b.autoClose?.hours), sc = b.autoClose?.scope;
      if (!AUTO_CLOSE_HOURS.includes(h) || (sc !== "mcp" && sc !== "all")) return fail(400, "Unbekannte Einstellung zum Aufräumen");
      next.autoClose = { hours: h, scope: sc };
    }
    if (b.url !== undefined) {
      try { next.url = normMcpUrl(b.url); } catch (e: any) { return fail(400, e instanceof McpConfigError ? e.message : "Adresse ungültig, z. B. https://herdr-mcp.example.com"); }
      if (next.url && new URL(next.url).host === new URL(ORIGIN).host) return fail(400, "Die Fernsteuerung braucht eine eigene Adresse, nicht die der App");
    }
    if (b.aud !== undefined) {
      const aud = String(b.aud || "").trim().toLowerCase();
      if (aud && !validAud(aud)) return fail(400, "Der AUD-Tag hat 64 Zeichen (0-9, a-f)");
      if (aud && CFG.auth.kind === "cloudflare" && aud === CFG.auth.aud) return fail(400, "Das ist der AUD-Tag der App. Die Fernsteuerung braucht eine eigene Access-App");
      next.aud = aud;
    }
    if (!next.url) delete next.url;
    if (!next.aud) delete next.aud;
    writeJson("mcp.json", next);
    return json(mcpView());
  }
  if (req.method === "POST" && p === "/api/settings/mcp/check") {
    if (MCP_OIDC) return json(await checkOidcSetup(MCP_OIDC.resource, MCP_OIDC.issuer));
    if (CFG.auth.kind !== "cloudflare") return fail(409, "Fernsteuerung geht nur mit Cloudflare Access");
    const { url } = mcpSetup();
    if (!url) return fail(400, "Erst die Adresse eintragen");
    return json(await checkMcpSetup(url, CFG.auth.issuer));
  }
  if (req.method === "GET" && p === "/api/settings/storage") return json({ days: cleanupDays(), ...storageUsage(UPLOAD_DIR, IMG_DIR) });
  if (req.method === "PUT" && p === "/api/settings/storage") {
    const d = Number((await body()).days);
    if (!STORAGE_DAYS.includes(d)) return fail(400, "Ungültige Frist");
    writeJson("storage.json", { days: d }); runCleanup();
    return json({ days: d, ...storageUsage(UPLOAD_DIR, IMG_DIR) });
  }
  // Nächtliches Aufräumen von Worktrees und Branches (routes/nightclean.ts), Probelauf unter /run
  if ((req.method === "GET" && p === "/api/settings/worktree-cleanup") || (req.method === "PUT" && p === "/api/settings/worktree-cleanup") || p === "/api/settings/worktree-cleanup/run") {
    const res = await nightApi(req, url); if (res) return res;
  }
  // Speicherplatz-Warnung (routes/diskalert.ts), Testnachricht unter /test
  if ((req.method === "GET" && p === "/api/settings/disk-alert") || (req.method === "PUT" && p === "/api/settings/disk-alert") || p === "/api/settings/disk-alert/test") {
    const res = await diskAlertApi(req, url); if (res) return res;
  }
  // PR-Wächter (routes/prwatch.ts), sofort prüfen unter /run
  if ((req.method === "GET" && p === "/api/settings/pr-watch") || (req.method === "PUT" && p === "/api/settings/pr-watch") || p === "/api/settings/pr-watch/run") {
    const res = await prWatchApi(req, url); if (res) return res;
  }
  if (req.method === "GET" && p === "/api/settings/caches") return json({ disk: diskUsage(cacheDeps()), busy: cleaning(), caches: await listCaches(cacheDeps()) });
  if (req.method === "POST" && p === "/api/settings/caches/clean") {
    if (cleaning()) return fail(409, "Aufräumen läuft schon");
    const r = await cleanCaches(cacheDeps());
    console.log("Caches geleert: " + (r.cleaned.join(", ") || "keine") + ", frei geworden " + Math.round(r.freed / 1e6) + " MB" + (r.failed.length ? ", Fehler: " + r.failed.map(f => f.id + " (" + f.error + ")").join(", ") : ""));
    return json({ ...r, disk: diskUsage(cacheDeps()), busy: false, caches: await listCaches(cacheDeps()) });
  }
  // ---------- Teilen ----------
  if (req.method === "GET" && (r = m(/^\/api\/share\/([\w-]+)$/))) {
    const sh = shares.get(r[1]); if (!sh) return fail(404, "Geteilter Inhalt ist abgelaufen");
    return json(sh);
  }
  if (req.method === "POST" && p === "/api/transcribe") {
    const prov = voiceProvider(STATE_DIR, GROQ_KEY_FILE);
    if (!prov) return fail(503, "Kein Schlüssel für die Spracheingabe hinterlegt (Einstellungen)");
    const form = await req.formData().catch(() => null);
    const f = form?.get("audio");
    if (!(f instanceof Blob) || !f.size) return fail(400, "Keine Aufnahme");
    if (f.size > MAX_AUDIO) return fail(413, "Aufnahme ist größer als 25 MB");
    try { return json({ text: await transcribe(f, prov) }); }
    catch (e) { if (e instanceof TranscribeError) return fail(e.status, e.message); throw e; }
  }
  // Einstellungen: Spracheingabe (Anbieter, Modell, Sprache, Schlüssel)
  if (req.method === "GET" && p === "/api/settings/voice") return json(voiceView(STATE_DIR, GROQ_KEY_FILE));
  if (req.method === "PUT" && p === "/api/settings/voice") {
    try { saveVoice(STATE_DIR, await body()); } catch (e) { if (e instanceof VoiceError) return fail(400, e.message); throw e; }
    scheduleState();
    return json(voiceView(STATE_DIR, GROQ_KEY_FILE));
  }
  // Probe: eine Sekunde Stille umwandeln lassen, prüft Adresse, Modell und Schlüssel
  if (req.method === "POST" && p === "/api/settings/voice/test") {
    const prov = voiceProvider(STATE_DIR, GROQ_KEY_FILE);
    if (!prov) return fail(400, "Kein Schlüssel hinterlegt");
    const n = 16000, w = Buffer.alloc(44 + n * 2);
    w.write("RIFF", 0); w.writeUInt32LE(36 + n * 2, 4); w.write("WAVEfmt ", 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22);
    w.writeUInt32LE(16000, 24); w.writeUInt32LE(32000, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write("data", 36); w.writeUInt32LE(n * 2, 40);
    const t0 = Date.now();
    try { await transcribe(new Blob([w], { type: "audio/wav" }), prov); return json({ ok: true, ms: Date.now() - t0 }); }
    catch (e) { if (e instanceof TranscribeError) return fail(e.status, e.message); throw e; }
  }
  // Einstellungen: Browser-Integration (Chrome-Container, DevTools); den MCP-Server browser verwaltet die Liste der MCP-Server
  if (req.method === "GET" && p === "/api/settings/browser") return json({ ...(await browserStatus(run, fetch, { docker: !!DOCKER, cdpUrl: CDP_BASE })), canRestart: !DOCKER || ctlAvailable(STATE_DIR), tabs: tabsConfig() });
  // Nur die Tabs, ohne Abfrage des Browsers (für die Fernsteuerung, mcpsettings.ts)
  if (req.method === "GET" && p === "/api/settings/browser/tabs") return json({ tabs: tabsConfig() });
  if (req.method === "PUT" && p === "/api/settings/browser/tabs") {
    try { const tabs = parseTabsConfig(await body(), tabsConfig()); writeJson("browsertabs.json", tabs); return json({ tabs }); }
    catch (e) { if (e instanceof TabsConfigError) return fail(400, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/settings/browser/restart") {
    try { await restartBrowser(run, DOCKER ? cmd => ctlRequest(STATE_DIR, cmd, undefined, 90_000) : undefined); return json({ ok: true }); }
    catch (e) { if (e instanceof BrowserCtlError) return fail(502, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/settings/browser/restart-chrome") {
    try { await restartChrome(run, DOCKER ? cmd => ctlRequest(STATE_DIR, cmd, undefined, 90_000) : undefined); return json({ ok: true }); }
    catch (e) { if (e instanceof BrowserCtlError) return fail(502, e.message); throw e; }
  }
  if (req.method === "GET" && p === "/api/image") {
    const f = imagePath(IMG_DIR, url.searchParams.get("path") || "");
    if (!f) return fail(404, "Bild nicht gefunden");
    const ext = extname(f).slice(1).toLowerCase().replace("jpg", "jpeg");
    return new Response(Bun.file(f), { headers: { "content-type": "image/" + ext, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
  }
  // Modelle und Effort-Stufen von Codex (aus dem Cache, den Codex selbst pflegt) für den Dialog "Neuer Agent"
  if (req.method === "GET" && p === "/api/codex/models") return json(codexModels());
  // Selbsttest nach Codex-Updates: letztes Ergebnis lesen oder von Hand starten
  if (req.method === "GET" && p === "/api/codex/selftest") return json({ running: selftestRunning, last: readJson<SelftestResult | null>("codex-selftest.json", null) });
  if (req.method === "POST" && p === "/api/codex/selftest") {
    if (!(FEATURES.kinds || []).includes("codex")) return fail(409, "Codex ist nicht eingerichtet");
    if (selftestRunning) return fail(409, "Selbsttest läuft schon");
    void codexSelftest("von Hand");
    return json({ running: true });
  }
  if (req.method === "GET" && p === "/api/models") return json({ engines: modelCatalogs(), ai: aiProvider() });
  if (req.method === "GET" && p === "/api/projects") return json(listProjects());
  // Projekt als Favorit markieren oder entfernen, gilt für alle Geräte
  if (req.method === "PUT" && p === "/api/projects/favorite") {
    const b = await body();
    try { favorites = setFavorite(favorites, b.project, !!b.on); }
    catch (e) { if (e instanceof ProjectError) return fail(e.status, e.message); throw e; }
    writeJson("project-favorites.json", favorites); scheduleState();
    return json({ favorites });
  }
  // Projekt archivieren oder zurückholen: nur ein Vermerk in der App, der Ordner bleibt, wie er ist
  if (req.method === "PUT" && p === "/api/projects/archive") {
    const b = await body();
    const name = typeof b.project === "string" ? b.project.trim() : "";
    if (!validName(name)) return fail(400, "Projekt ungültig");
    if (b.on && !isProjectDir(name)) return fail(404, "Projektordner fehlt");
    setArchived(name, !!b.on);
    return json({ archived });
  }
  // Chat aus __TEMP__ einem Projekt zuordnen (project leer: Zuordnung aufheben). Der Agent arbeitet weiter in __TEMP__,
  // die App führt ihn nur unter dem Projekt.
  if (req.method === "PUT" && p === "/api/chats/project") {
    const b = await body();
    if (!validSession(b.session)) return fail(400, "Chat ungültig");
    const proj = typeof b.project === "string" && b.project.trim() ? b.project.trim() : null;
    if (proj) {
      if (proj === TEMP_PROJECT || !isProjectDir(proj)) return fail(404, "Projektordner fehlt");
      const temp = projectsReal() + "/" + TEMP_PROJECT;
      const inTemp = (d: string) => { const c = canon(normalize(d)); return c === temp || c.startsWith(temp + "/"); };
      const known = poller.snapshot.agents.some(a => a.sessionId === b.session && inTemp(a.home || a.cwd)) || sleeping.some(x => x.sessionId === b.session && inTemp(x.cwd));
      if (!known) return fail(404, "Dieser Chat liegt nicht in __TEMP__");
    }
    chatProjects = setAssign(chatProjects, b.session, proj);
    writeJson("chat-projects.json", chatProjects);
    void poller.tick().finally(scheduleState);
    return json({ ok: true, project: proj });
  }
  // Im Container: herdr samt Agent-Werkzeugen neu starten (über ctl, nur wenn kein Agent arbeitet)
  if (req.method === "POST" && p === "/api/agents/restart-all") {
    if (!DOCKER) return fail(404, "Nur im Docker-Betrieb");
    if (!ctlAvailable(STATE_DIR)) return fail(503, "Steuerdienst läuft nicht");
    try { const r = await restartAgents(STATE_DIR, poller.snapshot.agents); return r.ok ? json({ ok: true }) : fail(502, r.msg); }
    catch (e) { if (e instanceof UpdateError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "POST" && p === "/api/agents") return json(await startNewAgent(await body()));
  { const res = await gitApi(req, url); if (res) return res; }
  { const res = await zmApi(req, url); if (res) return res; }
  { const res = await overviewApi(req, url); if (res) return res; }
  { const res = await promptsApi(req, url); if (res) return res; }
  { const res = await prcApi(req, url); if (res) return res; }
  { const res = await filesApi(req, url); if (res) return res; }
  { const res = await previewApi(req, url); if (res) return res; }
  // Zusammenfassung über alle Agents
  if (req.method === "GET" && p === "/api/brief") return json(await briefItems());
  if (req.method === "POST" && p === "/api/brief/seen") { briefSeen = Date.now(); writeJson("brief.json", { seenAt: briefSeen }); return json({ ok: true }); }
  if (req.method === "POST" && p === "/api/brief/summarize") {
    const b = await briefItems();
    const errors: string[] = [];
    await mapLimit(b.items.filter(x => !x.summary), 3, async it => {
      try { it.summary = await summarize(exec, it, b.since, sumAsk(), sumClaude()); } catch (e: any) { errors.push(it.project + ": " + (e?.message || e)); }
    });
    return json({ ...b, errors });
  }
  // Volltextsuche über alle Verläufe; laufende und schlafende Sitzungen bekommen ihre Pane bzw. eine Markierung
  if (req.method === "GET" && p === "/api/search") {
    try {
      const q = url.searchParams.get("q") || "";
      const r2 = await searchTranscripts(PROJECTS_DIR, q);
      // Codex, Antigravity und opencode dazu, wenn eingeschaltet; alle zusammen nach letzter Aktivität
      const kinds = FEATURES.kinds || ["claude"];
      const more = [
        ...(kinds.includes("codex") ? await searchCodex(q.trim()).catch(() => []) : []),
        ...(kinds.includes("agy") ? await searchAgy(q.trim()).catch(() => []) : []),
        ...(kinds.includes("opencode") ? searchOpencode(q.trim()) : []),
      ];
      r2.sessions = [...r2.sessions.map(s => ({ ...s, kind: "claude" })), ...more].sort((a, b) => b.last - a.last).slice(0, 40);
      return json({ ...r2, sessions: r2.sessions.map(s => ({ ...s, pane: poller.snapshot.agents.find(a => a.sessionId === s.sessionId)?.id ?? null, sleeping: sleeping.some(x => x.sessionId === s.sessionId) })) });
    } catch (e) { if (e instanceof SearchError) return fail(e.status, e.message); throw e; }
  }
  // Beendete Sitzung aus der Suche fortsetzen (claude --resume im Projektordner, eigener Space mit Projektnamen)
  if (req.method === "POST" && (r = m(/^\/api\/sessions\/([\w-]+)\/resume$/))) {
    const sid = r[1];
    const running = poller.snapshot.agents.find(a => a.sessionId === sid);
    if (running) return json({ pane: running.id });
    if (sleeping.some(x => x.sessionId === sid)) return fail(409, "Der Agent schläft, bitte aufwecken");
    const b = await body();
    const cwd = String(b.cwd || ""), kind = ["codex", "agy", "opencode"].includes(b.kind) ? b.kind : "claude";
    if (!cwd.startsWith("/") || normalize(cwd) !== cwd) return fail(400, "Ordner ungültig");
    // Ein schon aufgeräumter App-Worktree darf fehlen, er wird unten neu angelegt
    const appWt = !!mainOf(wts, canon(cwd));
    try { if (!(appWt || statSync(cwd).isDirectory()) || !(kind === "claude" ? statSync(transcriptPath(cwd, sid)).isFile() : agentSessionExists(kind, sid))) throw 0; } catch { return fail(404, "Sitzung oder Ordner nicht gefunden"); }
    if (waking.has(sid)) return fail(409, "Wird schon fortgesetzt");
    waking.add(sid);
    try {
      const i = kind === "claude" ? await readSession(cwd, sid) : null;
      const dir = await ensureWorktree(cwd);
      try { if (!statSync(dir).isDirectory()) throw 0; } catch { return fail(404, "Sitzung oder Ordner nicht gefunden"); }
      const name = dir.split("/").filter(Boolean).pop() || "Agent";
      const pane = await actions.resume({ cwd: dir, sessionId: sid, kind, pane: null, ws: "", wsLabel: poller.snapshot.spaces.find(s => s.label === name)?.label ?? name }, { model: i?.model, effort: i?.effort, mode: i?.mode });
      viewed.set(pane, Date.now());
      return json({ pane });
    } finally { waking.delete(sid); }
  }
  // Kosten zu API-Listenpreisen über die Zeit, je Tag, Projekt, Sitzung und Modell
  if (req.method === "GET" && p === "/api/costs") {
    const days = [7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
    await costIndex.refresh();
    // App-Worktrees zählen zum Hauptprojekt (wtstore.ts)
    const r2 = costsByMain(costIndex.report(days), wts, canon);
    return json({ ...r2, bySession: r2.bySession.map(s => ({ ...s, pane: poller.snapshot.agents.find(a => a.sessionId === s.sessionId)?.id ?? null, sleeping: sleeping.some(x => x.sessionId === s.sessionId) })) });
  }
  if (req.method === "GET" && p === "/api/doctor") {
    const kinds = FEATURES.kinds || ["claude"];
    let disk: { free: number; total: number } | null = null;
    try { const st = statfsSync(homedir()); disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize }; } catch {}
    const tools: Record<string, boolean> = {};
    for (const t of ["claude", "codex", "agy", "opencode", "git", "gh", "rg"]) tools[t] = !!whichTool(t);
    return json({ checks: diagnose({
      herdr: poller.snapshot.ok, kinds, tools, diskFreeBytes: disk?.free ?? null, diskTotalBytes: disk?.total ?? null,
      origin: ORIGIN, auth: CFG.auth.kind, pushSubs: pushHub.count(),
      browser: { configured: !!BROWSER, on: !!FEATURES.browser, running: !!BROWSER && !!FEATURES.browser ? await cdpReady() : false },
      usageStatusline: usageState(homedir()) === "an", update: update ? { behind: update.behind } : null, commit: process.env.HERDR_POCKET_COMMIT || "",
    }).map(c => renderCheck(c, x => tr(x, L()), L())) });
  }
  if (req.method === "GET" && p === "/api/snippets") return json({ snippets: cleanSnippets(readJson("snippets.json", [])) });
  if (req.method === "PUT" && p === "/api/snippets") {
    const snippets = cleanSnippets((await body()).snippets);
    writeJson("snippets.json", snippets); return json({ snippets });
  }
  if (req.method === "GET" && p === "/api/activity") return json({ entries: activity.recent(200) });
  if (req.method === "GET" && p === "/api/activity/export") return new Response(toJsonl(activity.recent(500)), { headers: { "content-type": "application/x-ndjson; charset=utf-8", "content-disposition": "attachment; filename=herdr-aktivitaet.jsonl", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  if (req.method === "GET" && p === "/api/settings") return json(settings);
  // App-Icons: welcher Buchstabe gilt und ob passende Icons gespeichert sind; die Seite zeichnet sie sonst und schickt sie
  if (req.method === "GET" && p === "/api/app-icon") { const letter = iconLetter(appName()); return json({ letter, v: appIcons.version(letter) }); }
  if (req.method === "POST" && p === "/api/app-icon") {
    const b: any = await body();
    const letter = iconLetter(appName());
    if (b.letter !== letter) return fail(409, "Der Name der App hat sich geändert");
    const png = {} as Record<IconSize, Uint8Array>;
    for (const s of ICON_SIZES) png[s] = typeof b["png" + s] === "string" && b["png" + s].length < 500_000 ? new Uint8Array(Buffer.from(b["png" + s], "base64")) : new Uint8Array(0);
    try { return json({ letter, v: appIcons.save(letter, png) }); } catch (e) { if (e instanceof IconError) return fail(e.status, e.message); throw e; }
  }
  if (req.method === "PUT" && (r = m(/^\/api\/agents\/([^/]+)\/mute$/))) {
    const a = poller.snapshot.agents.find(x => x.id === r![1]);
    if (!a) return fail(404, "Agent nicht gefunden");
    const b = await body();
    mutes = setListed(mutes, agentKey(a), !!b.muted);
    writeJson("mutes.json", mutes); scheduleState();
    return json({ muted: !!b.muted });
  }
  // Projekt stummschalten: kein Push mehr von seinen Agents (auch keine Freigaben), Ton in der App ebenso
  if (req.method === "PUT" && p === "/api/projects/mute") {
    const b = await body();
    const name = typeof b.project === "string" ? b.project.trim() : "";
    if (!name || name.length > 200) return fail(400, "Projekt fehlt");
    projectMutes = setListed(projectMutes, name, !!b.muted);
    writeJson("mute-projects.json", projectMutes); scheduleState();
    return json({ project: name, muted: !!b.muted, mutedProjects: projectMutes });
  }
  // Fertige Agents als gesehen markieren (Chat geöffnet oder "Als gesehen markieren"), gilt für alle Geräte
  if (req.method === "POST" && p === "/api/seen") {
    const b = await body();
    const ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
    let n = 0;
    for (const a of poller.snapshot.agents) {
      if (!ids.includes(a.id) || a.status !== "done") continue;
      seen = markSeen(seen, { ...a, lastActive: (await session(a))?.last || mtimeOf(a) || null }); n++;
    }
    if (n) { writeJson("seen.json", seen); scheduleState(); }
    return json({ marked: n });
  }
  // Nur Genanntes ändert sich: die App schickt bloß die Änderung, sonst überschriebe ein älterer offener Tab Neueres
  if (req.method === "PUT" && p === "/api/settings") {
    const b = await body();
    const flag = (v: unknown, old: boolean) => (typeof v === "boolean" ? v : old), n = b.notify, was = settings.notify;
    const sleepHours = SLEEP_HOURS.includes(Number(b.sleepHours)) ? Number(b.sleepHours) : settings.sleepHours;
    const lang = b.lang === "de" || b.lang === "en" ? b.lang : settings.lang || "en";
    let modelDefaults = settings.modelDefaults;
    if (b.modelDefaults !== undefined) {
      if (!b.modelDefaults || typeof b.modelDefaults !== "object" || Array.isArray(b.modelDefaults)) return fail(400, "Modellvorgaben sind ungültig");
      // Geprüft wird nur, was sich ändert: eine früher gültige Vorgabe, deren Modell inzwischen fehlt
      // (Codex entfernt, API-Modell gewechselt), darf das Speichern anderer Einstellungen nicht blockieren.
      // Sie bleibt stehen und wird beim Auflösen übersprungen (defaultForArea).
      // Nur Genanntes ändert sich, null nimmt eine Vorgabe weg
      const prev: any = settings.modelDefaults || {}, next: any = { ...prev };
      const allowed: Record<string, string[] | null> = { global: null, optimize: null, talk: null, summary: null, agent: FEATURES.kinds || [], job: jobEngines() };
      for (const [area, value] of Object.entries(b.modelDefaults)) {
        if (!(area in allowed)) return fail(400, "Unbekannter Modellbereich");
        if (value === null) { delete next[area]; continue; }
        const v = value as any, old = prev[area];
        if (old && v?.engine === old.engine && v?.model === old.model) continue;
        const cat = typeof v?.engine === "string" ? catalogOf(modelCatalogs(), v.engine) : null;
        if (!cat || typeof v.model !== "string" || !cat.models.some(m => m.id === v.model)) return fail(400, "Unbekanntes Modell");
        if (allowed[area] && !allowed[area]!.includes(cat.engine)) return fail(400, "Diese KI kann das hier nicht");
        next[area] = { engine: cat.engine, model: v.model };
      }
      modelDefaults = next;
      // Laufende Gespräche behielten sonst das alte Modell
      if (JSON.stringify([prev.talk, prev.global]) !== JSON.stringify([next.talk, next.global])) { for (const t of talks.values()) t.close(); talks.clear(); talkAllApi.close(); }
    }
    let effortDefaults = settings.effortDefaults;
    if (b.effortDefaults !== undefined) { const r = cleanEfforts(b.effortDefaults, effortDefaults, baseCatalogs()); if (typeof r === "string") return fail(400, r); effortDefaults = r; }
    let optFavs = settings.optFavs;
    if (b.optFavs !== undefined) { const r = cleanOptFavs(b.optFavs); if (typeof r === "string") return fail(400, r); optFavs = r; }
    let costCap = costCapOf(settings);
    if (b.costCap !== undefined) { try { costCap = parseCostCap(b.costCap); } catch (e) { if (e instanceof BudgetError) return fail(400, e.message); throw e; } }
    const agentRows = cleanRows(b.agentRows, settings.agentRows);
    const hour = (v: unknown, old: number | undefined) => (v != null && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 23 ? Number(v) : old);
    settings = { notify: { blocked: flag(n?.blocked, !!was.blocked), done: flag(n?.done, !!was.done), working: flag(n?.working, !!was.working), detail: flag(n?.detail, was.detail === true), ask: flag(n?.ask, was.ask !== false), buttons: flag(n?.buttons, was.buttons !== false) },
      quiet: flag(b.quiet, !!settings.quiet), quietFrom: hour(b.quietFrom, settings.quietFrom), quietTo: hour(b.quietTo, settings.quietTo), quietAll: typeof b.quietAll === "boolean" ? b.quietAll : settings.quietAll === true, sleepHours, lang, name: cleanName(b.name, settings.name || "herdr"), autoTrust: typeof b.autoTrust === "boolean" ? b.autoTrust : !!settings.autoTrust, modelDefaults, ...(effortDefaults ? { effortDefaults } : {}),
      hangMin: b.hangMin != null && HANG_MINUTES.includes(Number(b.hangMin)) ? Number(b.hangMin) : hangMinOf(settings),
      weekWarn: b.weekWarn != null && WEEK_WARN_OPTS.includes(Number(b.weekWarn)) ? Number(b.weekWarn) : weekWarnOf(settings), brief: typeof b.brief === "boolean" ? b.brief : settings.brief === true, handover: typeof b.handover === "boolean" ? b.handover : settings.handover !== false, mount: cleanMount(b.mount, settings.mount), ...(costCap ? { costCap } : {}), ...(optFavs ? { optFavs } : {}), ...(agentRows ? { agentRows } : {}), ...pickPrefs(b, settings) };
    setAppLang(lang);
    writeJson("settings.json", settings);
    return json(settings);
  }
  for (const h of extraRoutes) { const res = await h(req, url); if (res) return res; }
  return fail(404, "Nicht gefunden");
}

// Stream Deck: freigegebenen Weg auf die normale API abbilden, nachdem der Token geprüft ist.
async function streamdeckRoute(req: Request, url: URL): Promise<Response> {
  const path = "/api/" + url.pathname.slice("/api/streamdeck/".length);
  if (!streamdeckAllowed(req.method, path)) return fail(404, "Nicht gefunden");
  const inner = new URL(req.url);
  inner.pathname = path;
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  const innerReq = new Request(inner.toString(), { method: req.method, headers, body, ...(body ? { duplex: "half" } : {}) } as RequestInit);
  try {
    return await route(innerReq, inner);
  } catch (e: any) {
    if (e instanceof ActionError || e instanceof GitError || e instanceof WorktreeError) return fail(e.status, e.message);
    console.error(e);
    return fail(500, "Interner Fehler");
  }
}
export const extraRoutes: ((req: Request, url: URL) => Promise<Response | null>)[] = [];
let hookIntake: ((req: Request, url: URL) => Promise<Response | null>) | null = null;

const serveStatic = webRoutes({ webDir: WEB, previewOrigin: PREVIEW_ORIGIN, inboxOrigin: INBOX_ORIGIN, appName, appIcons, prefs: () => pagePrefs(settings) });

export const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  idleTimeout: IDLE_TIMEOUT,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (isLongRequest(url.pathname)) srv.timeout(req, 0);
    if (url.pathname === "/api/health") return json({ ok: true, herdr: poller.snapshot.ok, commit: process.env.HERDR_POCKET_COMMIT || undefined });
    if (url.pathname === "/api/health/browser") {
      if (!BROWSER) return fail(404, "Browser nicht eingerichtet");
      const h = await browserHealth(BROWSER);
      return json(h, h.ok ? 200 : 503);
    }
    if (url.pathname === "/api/health/whatsapp") return whatsappHealth(waDeps);
    // Fernsteuerung per MCP mit eigenem OIDC-Anmeldeserver: Metadaten offen, /mcp nur mit gültigem Bearer-Token (server/mcpauth.ts)
    if (MCP_OIDC && verifyMcpOidc && (url.pathname === "/mcp" || METADATA_PATHS.includes(url.pathname))) {
      const oidc = MCP_OIDC;
      if (url.pathname !== "/mcp") {
        if (req.method !== "GET" && req.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET" } });
        return Response.json(protectedResourceMetadata(oidc, appName()), { headers: { "cache-control": "max-age=300", "access-control-allow-origin": "*" } });
      }
      const origin = req.headers.get("origin");
      if (origin && !MCP_ORIGINS.has(origin)) return fail(403, "Anfrage abgelehnt");
      const g = await verifyMcpOidc(req);
      if (!g.ok) return unauthorized(oidc, g.error, g.detail);
      if (req.method === "POST" && !/^application\/json\b/i.test(req.headers.get("content-type") || "")) return fail(415, "JSON erwartet");
      // Lange Werkzeuge (wait_for_agent) antworten als SSE mit Lebenszeichen: ohne Leerlauf-Grenze des Servers
      srv.timeout(req, 0);
      return mcpHttp({ ...mcpDeps, grant: { scopes: g.scopes, challenge: scope => challenge(oidc, { error: "insufficient_scope", scope }) } }, req, appName());
    }
    // Fernsteuerung per MCP von außen (server/mcp.ts): eigene Access-App, deshalb vor Host- und CSRF-Prüfung der App
    if (url.pathname === "/mcp") {
      const verifyMcp = verifyMcpFor();
      if (!verifyMcp) return fail(404, "Nicht gefunden");
      const origin = req.headers.get("origin");
      if (origin && !MCP_ORIGINS.has(origin)) return fail(403, "Anfrage abgelehnt");
      if (req.method === "POST" && !/^application\/json\b/i.test(req.headers.get("content-type") || "")) return fail(415, "JSON erwartet");
      if (!(await verifyMcp(req))) return fail(401, "Nicht angemeldet");
      // wait_for_agent hält die Anfrage bis zu 5 Minuten offen (mit Lebenszeichen), also ohne Leerlauf-Grenze
      srv.timeout(req, 0);
      return mcpHttp(mcpDeps, req, appName());
    }
    // Eingang der Webhooks (webhooks.ts): nur das Token des Webhooks zählt, deshalb vor Host-Prüfung und Anmeldung
    if (url.pathname.startsWith("/api/hook/")) return (await hookIntake?.(req, url)) ?? fail(503, "Startet noch");
    // Schnittstelle für die Agents (MCP-Server herdr): eigener Token statt Browser-Anmeldung, nur von diesem Rechner
    if (url.pathname.startsWith("/api/agent/")) {
      if (!hostOk(req, ALLOWED_HOSTS) || !agentAuthOk(req, AGENT_TOKEN, srv.requestIP(req)?.address, [HOST])) return fail(401, "Nicht angemeldet");
      if (url.pathname.startsWith("/api/agent/whatsapp/")) { srv.timeout(req, 0); return agentWhatsapp(waDeps, req, url.pathname.slice("/api/agent/whatsapp/".length)); }
      return agentRoute(req, url);
    }
    // Schnittstelle für das Stream Deck: eigener Token, nur vom selben Rechner, nur die freigegebenen Wege
    if (url.pathname.startsWith("/api/streamdeck/")) {
      if (!hostOk(req, ALLOWED_HOSTS) || !streamdeckAuthOk(req, STREAMDECK_TOKEN, srv.requestIP(req)?.address, [HOST])) return fail(401, "Nicht angemeldet");
      return streamdeckRoute(req, url);
    }
    // Eigener Vorschau-Host: nur Dev-Server, nie Seiten oder API der App
    if (PREVIEW_HOST && (req.headers.get("host") || "").toLowerCase() === PREVIEW_HOST) {
      srv.timeout(req, 0);
      return (await previewHostRoute(req, url, {
        gate: PV_GATE, origin: PREVIEW_ORIGIN, appOrigin: ORIGIN, secure: PREVIEW_ORIGIN.startsWith("https:"),
        find: previewOf,
        proxy: (r, t, path, via) => proxyPreview(r, t, path, via, PREVIEW_ORIGIN.startsWith("https:")),
        upgrade: (r, t, path) => {
          const protocols = protocolsOf(r);
          const ok = srv.upgrade(r, { data: { browser: upstreamOf(t).replace(/^http/, "ws") + path, origin: upstreamOf(t), protocols }, headers: protocols.length ? { "Sec-WebSocket-Protocol": protocols[0] } : undefined });
          return ok ? undefined : fail(400, "WebSocket erwartet");
        },
      })) as any;
    }
    // Fremder Host-Header: DNS Rebinding oder falsch eingerichteter Proxy (HERDR_APP_ALLOWED_HOSTS ergänzt die Liste)
    if (!hostOk(req, ALLOWED_HOSTS)) return fail(421, "Unbekannter Host. Zusätzliche Adressen in HERDR_APP_ALLOWED_HOSTS eintragen");
    if (LOCAL) {
      // Adresse für die Bremse: kommt die Verbindung von diesem Rechner (Tunnel), zählt die von Cloudflare gemeldete
      const sock = srv.requestIP(req)?.address;
      const ip = clientIp(req, sock, behindTunnel(sock, process.env.HERDR_APP_TRUST_CF_IP));
      const r = await loginRoute(req, url, LOCAL.check(req), ip); if (r) return r;
    }
    if (verify && !(await verify(req))) {
      // Eigene Anmeldung: Seitenaufrufe zur Login-Seite umleiten, API und WebSocket bekommen 401
      if (LOCAL && req.method === "GET" && !isUpgrade(req) && !url.pathname.startsWith("/api/")) return new Response(null, { status: 302, headers: { location: "/login" } });
      return fail(401, "Nicht angemeldet");
    }
    // Browser-Ansicht: eigene Oberfläche, deshalb ohne X-Herdr-App, aber nur vom eigenen Origin (Schreiben und WebSocket)
    if (subPath(url.pathname) !== null) {
      if (!BROWSER) return fail(404, "Nicht gefunden");
      const write = req.method !== "GET" && req.method !== "HEAD";
      if ((write || isUpgrade(req)) && !sameOrigin(req)) return fail(403, "Anfrage abgelehnt");
      if (isUpgrade(req)) {
        const protocols = protocolsOf(req);
        const ok = srv.upgrade(req, { data: { browser: targetUrl(BROWSER, url, true), origin: BROWSER, protocols }, headers: protocols.length ? { "Sec-WebSocket-Protocol": protocols[0] } : undefined });
        return ok ? undefined as any : fail(400, "WebSocket erwartet");
      }
      return proxyHttp(req, url, BROWSER);
    }
    // Persönlicher Assistent: Verwaltung und Gespräch, mit denselben Prüfungen wie die eigene API
    const asst = assistantPath(url.pathname);
    if (asst) {
      if (!ASSISTANT || !FEATURES.assistant) return fail(404, "Der Assistent ist nicht eingeschaltet");
      if (asst !== "ws") {
        if (!checkCsrf(req)) return fail(403, "Anfrage abgelehnt");
        srv.timeout(req, 70);
        return proxyAssistant(ASSISTANT, req, asst, url.search);
      }
      if (!sameOrigin(req)) return fail(403, "Anfrage abgelehnt");
      const s = assistantSocket(ASSISTANT);
      return srv.upgrade(req, { data: { browser: s.target, origin: "", Ws: s.Ws } }) ? undefined as any : fail(400, "WebSocket erwartet");
    }
    // Vorschau eines Dev-Servers: /preview/<port>/..., absolute Pfade des Dev-Servers über das Cookie
    // Mit eigenem Vorschau-Host gibt es unter der App keine Vorschau
    const pv = PREVIEW_ORIGIN ? null : previewPath(url.pathname);
    const cport = pv || PREVIEW_ORIGIN ? null : cookiePort(req);
    // WebSockets der Dev-Server (Vite-HMR verbindet sich auf "/"): alles außer /ws und /browser
    const toDev = !!cport && (isUpgrade(req) ? url.pathname !== "/ws" && subPath(url.pathname) === null : !(await isAppPath(url.pathname)));
    if (pv || toDev) {
      if (toDev) srv.timeout(req, 0);
      // Fremde Seiten dürfen nicht in die Vorschau springen: sie liefe im Origin der App (gilt auch für HMR-WebSockets)
      if (!previewSiteOk(req, ORIGIN, ALLOWED_HOSTS)) return previewBlocked();
      const target = await previewOf(pv ? pv.port : cport!);
      if (!target) return pv ? fail(404, "Kein Dev-Server auf diesem Port") : fail(404, "Nicht gefunden");
      if (pv && pv.rest === null) return new Response(null, { status: 308, headers: { location: url.pathname + "/" + url.search } });
      const write = req.method !== "GET" && req.method !== "HEAD";
      if ((write || isUpgrade(req)) && !sameOrigin(req)) return fail(403, "Anfrage abgelehnt");
      const path = (pv ? pv.rest! : url.pathname) + url.search;
      if (isUpgrade(req)) {
        const protocols = protocolsOf(req);
        const ok = srv.upgrade(req, { data: { browser: upstreamOf(target).replace(/^http/, "ws") + path, origin: upstreamOf(target), protocols }, headers: protocols.length ? { "Sec-WebSocket-Protocol": protocols[0] } : undefined });
        return ok ? undefined as any : fail(400, "WebSocket erwartet");
      }
      return proxyPreview(req, target, path, !!pv, ORIGIN.startsWith("https:"));
    }
    // Teilen-Ziel der installierten App: das Handy schickt ein Formular ohne X-Herdr-App. Nur ablegen, gesendet wird erst nach Wahl des Agents.
    if (req.method === "POST" && url.pathname === "/share") {
      if (!shareOk(req, ORIGIN)) return fail(403, "Anfrage abgelehnt");
      const form = await req.formData().catch(() => null);
      if (!form) return new Response(null, { status: 303, headers: { location: "/" } });
      const files: { path: string; name: string; img: boolean }[] = [];
      // Höchstens 20 Dateien je Teilen, zusammen höchstens 4 Uploads
      let total = 0;
      for (const f of form.getAll("files").slice(0, 20)) {
        if (!(f instanceof Blob) || !f.size || f.size > MAX_UPLOAD || (total += f.size) > 4 * MAX_UPLOAD) continue;
        const name = (f as any).name || "datei";
        if (/^image\/(png|jpeg|gif|webp|heic|heif)$/.test(f.type) && f.size <= MAX_IMG) {
          mkdirSync(IMG_DIR, { recursive: true });
          const path = join(IMG_DIR, imageName(f.type.split("/")[1].replace("jpeg", "jpg")));
          await Bun.write(path, f); files.push({ path, name, img: true });
        } else files.push({ path: await saveUpload(UPLOAD_DIR, f as any), name, img: false });
      }
      const id = crypto.randomUUID().slice(0, 12);
      for (const [k, v] of shares) if (Date.now() - v.at > 3600_000) shares.delete(k);
      shares.set(id, { at: Date.now(), title: String(form.get("title") || ""), text: String(form.get("text") || ""), url: String(form.get("url") || ""), files });
      return new Response(null, { status: 303, headers: { location: "/?share=" + id } });
    }
    if (!checkCsrf(req)) return fail(403, "Anfrage abgelehnt");
    if (url.pathname === "/ws" && !sameOrigin(req)) return fail(403, "Anfrage abgelehnt");
    if (url.pathname === "/ws") return srv.upgrade(req) ? undefined as any : fail(400, "WebSocket erwartet");
    if (!url.pathname.startsWith("/api/")) return serveStatic(url.pathname, req);
    try {
      return await route(req, url);
    } catch (e: any) {
      if (e instanceof ActionError || e instanceof GitError || e instanceof WorktreeError) return fail(e.status, e.message);
      console.error(e);
      return fail(500, "Interner Fehler");
    }
  },
  websocket: {
    async open(ws: any) {
      if (ws.data?.browser) { ws.data.bridge = openBridge(ws.data.browser, ws.data.origin ?? ORIGIN, ws.data.protocols || [], ws, ws.data.Ws); return; }
      clients.add(ws);
      try { ws.send(JSON.stringify({ type: "state", data: await stateJson() })); } catch (e) { console.error("WebSocket:", e); }
    },
    close(ws: any, code: number, reason: string) { if (ws.data?.bridge) (ws.data.bridge as Bridge).close(code, reason); else clients.delete(ws); },
    message(ws: any, m) { if (ws.data?.bridge) (ws.data.bridge as Bridge).send(m as any); },
  },
});

// Abo fast aufgebraucht (80 und 95 Prozent): einmal je Fenster eine Push-Nachricht, gemerkt in usage-alerts.json
// Je Abo (Claude, Codex) eigene Liste der gemeldeten Schwellen
function usageAlerts() {
  if (!settings.notify.blocked) return;
  for (const kind of ["claude", "codex"] as const) {
    const file = kind === "claude" ? "usage-alerts.json" : "usage-alerts-codex.json";
    const r = limitAlerts(usageFor(kind, USAGE_SRC), readJson<string[]>(file, []));
    writeJson(file, r.sent);
    for (const al of r.alerts) {
      const at = new Date(al.resetsAt).toLocaleTimeString(L() === "en" ? "en-GB" : "de-DE", { hour: "2-digit", minute: "2-digit", weekday: al.win === "week" ? "short" : undefined });
      pushHub.notifyAll({ title: `${tr(kind === "claude" ? "Claude-Abo fast aufgebraucht" : "Codex-Abo fast aufgebraucht", L())}: ${al.pct} %`, body: `${tr(al.win === "five" ? "5-Stunden-Fenster" : "Wochenlimit", L())}, ${tr("wird zurückgesetzt um", L())} ${at}`, pane: "" }).catch(e => console.error("Push:", e));
    }
  }
}

// Agents schicken dem Nutzer selbst eine Mitteilung oder fragen, was die anderen Agents tun
const AGENT_TOKEN = ensureAgentToken(STATE_DIR);
const STREAMDECK_TOKEN = ensureStreamdeckToken(STATE_DIR);
const agentNotifyLimit = new NotifyLimit(10, 60_000);
// Fernsteuerung per MCP: Stufe aus mcp.json (ohne Angabe: nur lesen), schreibende Werkzeuge höchstens 30 in 10 Minuten
function mcpMaxAgents(): number {
  const n = Number(readJson<McpFile>("mcp.json", {}).maxAgents);
  return MCP_MAX_AGENTS.includes(n) ? n : MCP_MAX_DEFAULT;
}
function mcpMode(): McpMode {
  const m = readJson<McpFile>("mcp.json", {}).mode;
  return MCP_MODES.includes(m as McpMode) ? m as McpMode : "read";
}
const mcpSearchFileMb = () => searchFileMbOf(readJson<McpFile>("mcp.json", {}).searchMaxFileMb);
function mcpView() {
  const s = mcpSetup();
  const team = CFG.auth.kind === "cloudflare" ? CFG.auth.issuer : "";
  // Eigener OIDC-Anmeldeserver: alles aus der Umgebung, in der App nur Stufe, Obergrenze und Prüfung
  if (MCP_OIDC) return {
    available: true, configured: true, auth: "oidc", mode: mcpMode(), maxAgents: mcpMaxAgents(), autoClose: autoCloseOf(readJson<McpFile>("mcp.json", {}).autoClose), searchMaxFileMb: mcpSearchFileMb(), url: MCP_OIDC.resource, urlFrom: "env",
    oidc: { issuer: MCP_OIDC.issuer, audience: MCP_OIDC.audience, clients: MCP_OIDC.clients, users: MCP_OIDC.users.length },
  };
  return {
    oidcError: MCP_OIDC_ERROR || undefined,
    available: CFG.auth.kind === "cloudflare", configured: !!(team && s.aud), mode: mcpMode(), maxAgents: mcpMaxAgents(), autoClose: autoCloseOf(readJson<McpFile>("mcp.json", {}).autoClose), searchMaxFileMb: mcpSearchFileMb(), url: s.url, urlFrom: s.urlFrom,
    audHint: s.aud ? "…" + s.aud.slice(-6) : "", audFrom: s.audFrom, team, callbacks: MCP_CALLBACKS,
    target: HOST + ":" + PORT, suggest: ORIGIN.startsWith("https://") ? "https://mcp-" + new URL(ORIGIN).host + "/mcp" : "",
  };
}
const mcpWriteLimit = new NotifyLimit(30, 600_000);
const mcpWrite = () => { if (!mcpWriteLimit.take()) throw new ActionError(429, "Too many write actions, try again in a few minutes"); };
const MCP_CLAUDE_MODES = [
  { id: "default", desc: "asks before changes and commands" }, { id: "acceptEdits", desc: "edits files without asking, asks for commands" },
  { id: "plan", desc: "only plans, changes nothing" }, { id: "auto", desc: "app default: decides itself which actions are safe" },
];
// git für neue Projekte (git init, git clone): ohne Rückfragen nach Passwörtern, höchstens 2 Minuten
const gitRun = async (argv: string[], cwd: string) => {
  const p = Bun.spawn(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes" } });
  const t = setTimeout(() => p.kill(), 120_000);
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(t);
  return { code, out: out + err };
};
// Wartet auf dich wie in der App: herdr meldet "wartet" oder eine Frage steht wirklich auf dem Bildschirm (nicht schon der bloße Verdacht maybeBlocked)
const mcpWaiting = (a: Agent) => effStatus(a) === "blocked";
// Suche für MCP: nur im Projektordner, Verläufe nur mit Arbeitsordner darin (projectOfDir, Worktrees zählen zum Hauptprojekt)
const mcpSearch = makeSearcher({
  get root() { return projectsReal(); },
  projects: () => mcpDeps.projects().map(p => ({ name: p.name, path: p.path, abs: join(PROJECTS_ROOT, p.name), agents: p.agents })),
  projectOf: cwd => { try { return projectOfDir(cwd); } catch { return ""; } },
  running: () => poller.snapshot.agents.map(a => ({ id: a.id, session: a.sessionId || undefined })),
  claudeDir: PROJECTS_DIR, codexDir: codexHome(), agyDir: agyDir(), opencodeDb: opencodeDb(),
  maxFileMb: mcpSearchFileMb,
});
// agent_summary: Modell für Zusammenfassungen (sumPick) über den Anbieter oder "claude -p"; ohne KI nur ein Auszug (mcpsummary.ts)
const mcpSummaries = new SummaryCache();
const mcpSummaryAsk = (id: string): SumAsk | null => summaryAsk({ ...aboutPane(id), src: "brief" });
const summaryAsk = (log: PromptMeta): SumAsk | null => {
  const ask = sumAsk(), model = sumClaude();
  if (ask) return (system, user, vars) => ask({ system, user, vars: { user: vars }, log, timeoutMs: 45_000 });
  if (!sumPick().engine) return null;
  return (_system, user, vars) => recorded({ ...log, kind: "claude", model, parts: [{ k: "user", text: user, vars }] }, async () => {
    const r = await exec(["claude", "-p", "--model", model, "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--", user], { cwd: "/tmp", timeoutMs: 45_000 });
    if (r.code !== 0) throw new Error("claude -p: " + (r.err || r.out).trim().slice(0, 200));
    return r.out;
  });
};
// Vorspann im Aktivitätsprotokoll je Schreibaktion per MCP
const MCP_LOG: Record<string, string> = { job: "Auftrag ", watch: "Push mit Fazit, wenn fertig: ", schedule: "Vorgemerkt: ", unschedule: "Vormerkung verworfen: ", stop: "Agent beendet, ", send: "Nachricht: ", force: "Unterbrochen, dann Nachricht: ", cancel: "Abgebrochen: ", start: "Agent gestartet: ", project: "Projekt angelegt: ", archive: "Archiv: ", merge: "PR gemergt: ", queuemerge: "Wartende Nachrichten zusammengefasst: ", settings: "Einstellungen geändert: ", mcpserver: "MCP-Server der Agents: " };
const mcpAgent = (id: string) => { const a = agentOf(id); if (!a) throw new ActionError(404, "Agent not found"); return a; };
// Wie "Agent beenden" in der App: /exit, Fenster zu. Mit force zuerst unterbrechen (Esc), sonst nähme Claude /exit
// erst nach dem laufenden Schritt an. Ob der Agent in der Liste der beendeten bleibt, sagt endMarks dem Poller.
async function endAgentAs(a: Agent, o: { archive: boolean; force: boolean }) {
  endMarks.set(a.id, { archive: o.archive, at: Date.now() });
  try {
    if (o.force && await actions.liveStatus(a.id) === "working") await actions.interrupt(a.id);
    await actions.endAgent(a.id, false);
  } catch (e) { if (agentOf(a.id)) endMarks.delete(a.id); throw e; }
}
// Kandidaten fürs Aufräumen (mcpcleanup.ts): ruhig seit dem letzten Statuswechsel oder der letzten Nachricht
const cleanupCands = (): CleanCand[] => poller.snapshot.agents.map(a => ({
  id: a.id, project: a.project, kind: a.kind || "claude", title: plainTitle(a.title), status: mcpWaiting(a) ? "blocked" : a.status, waiting: mcpWaiting(a),
  queued: queue.list(a.id).length, idleSince: Math.max(a.since, mtimeOf(a) || 0), origin: originOf(origins, a),
}));
// Automatisch aufräumen (Einstellungen, Fernsteuerung): alle 5 Minuten fertige Agents nach der eingestellten Ruhezeit
// archiviert beenden, unabhängig von der Stufe der Fernsteuerung. Jeder steht in der Aktivität.
let autoCloseBusy = false;
async function autoCloseTick() {
  const ac = autoCloseOf(readJson<McpFile>("mcp.json", {}).autoClose);
  if (!ac.hours || autoCloseBusy || !poller.snapshot.ok) return;
  autoCloseBusy = true;
  try {
    // Leitagents mit offenem Vorhaben und laufende Teilagents nicht (wie beim Schlafenlegen), sonst verwaist das Vorhaben
    for (const c of autoPick(cleanupCands().filter(c => !leadBusy(leadStore, { id: c.id, home: homeOf(agentOf(c.id)) || "" })), ac, Date.now())) {
      const a = agentOf(c.id);
      if (!a || mcpWaiting(a) || await actions.liveStatus(a.id) === "working") continue;
      try {
        await endAgentAs(a, { archive: true, force: false });
        broadcast({ type: "activity", entry: activity.add({ s: "end", pane: a.id, project: a.project, w: LABEL.autoClose, d: plainTitle(a.title) || a.project }) });
      } catch (e: any) { console.error("Aufräumen:", a.project, e?.message || e); }
    }
  } finally { autoCloseBusy = false; scheduleState(); }
}
setInterval(() => { void autoCloseTick().catch(e => console.error("Aufräumen:", e)); }, 5 * 60_000);
// Autonome Agents (autoAgents, oben bei origins): verschwundene Fenster austragen
poller.addEventListener("snapshot", () => {
  if (poller.snapshot.ok) saveAuto(pruneAuto(autoAgents, new Set(poller.snapshot.agents.map(a => a.id)), Date.now()));
});
// Leitagents und Teilagents (leadStore): verschwundene Fenster nachziehen, siehe pruneLeads. Zusätzlich alle 30 s, denn ohne
// geänderten Stand kommt kein Ereignis, und Teilaufgaben eines gestorbenen Teilagents blieben sonst "running" (Schonfrist 60 s)
poller.addEventListener("snapshot", () => pruneLeads());
setInterval(() => pruneLeads(), 30_000).unref?.();
// Autonomen Modus bei einem laufenden Agent ein- oder ausschalten (App und set_autonomous): Register ändern und dem Agent
// sagen, wie er ab jetzt arbeitet. Wartet er auf eine Antwort oder arbeitet er, kommt die Nachricht in die Warteschlange.
async function setAutonomous(a: Agent, on: boolean, via: "app" | "mcp"): Promise<"sent" | "queued" | "unchanged"> {
  if (isAuto(autoAgents, a.id) === on) return "unchanged";
  if (on) {
    const g = await gitInfo(exec, await prDir(a), false).catch(() => null);
    if (!g?.repo) throw new ActionError(409, "Autonom geht nur in einem Git-Repository");
  }
  const lang = L() === "en" ? "en" : "de";
  const text = on ? autonomousOnPrompt(lang) : autonomousOffPrompt(lang);
  const before = autoAgents;
  saveAuto(setAuto(autoAgents, a, on, Date.now()));
  let r: "sent" | "queued" = "sent";
  if (holdsBack(a) || mcpWaiting(a)) { queue.push(a.id, text, undefined, homeOf(a), { src: "autonom" }); r = "queued"; }
  else {
    // Nachricht ging nicht raus: Register wie vorher, sonst stimmen Anzeige und Agent nicht überein
    try { await actions.sendPrompt(a.id, text, { src: "autonom" }); }
    catch (e) { saveAuto(setAuto(autoAgents, a, isAuto(before, a.id), Date.now())); throw e; }
  }
  if (!on) endAfterTurn.delete(a.id);
  broadcast({ type: "activity", entry: activity.add({ s: via === "mcp" ? "mcp" : "autonom", pane: a.id, project: a.project, w: via === "mcp" ? LABEL.mcp : LABEL.autonom, d: tr(on ? "Autonom eingeschaltet" : "Autonom ausgeschaltet", L()) }) });
  scheduleState();
  return r;
}
// end_session: nach dem laufenden Schritt beenden (archiviert) und das Fazit aufs Handy
const endAfterTurn = new Map<string, { summary: string; at: number }>();
async function finishSelf(pane: string, summary: string) {
  endAfterTurn.delete(pane);
  const a = agentOf(pane);
  if (!a) return;
  try { await endAgentAs(a, { archive: true, force: false }); }
  catch (e: any) { console.error("end_session:", a.project, e?.message || e); return; }
  saveAuto(autoAgents.filter(x => x.pane !== pane));
  broadcast({ type: "activity", entry: activity.add({ s: "end", pane: a.id, project: a.project, w: LABEL.selfEnd, d: summary }) });
  void pushHub.notifyAll({ title: a.project + " " + tr("ist fertig", L()), body: summary.slice(0, 300), pane: "" }).catch(e => console.error("Push:", e));
  scheduleState();
}
function requestEnd(pane: string, summary: string) {
  endAfterTurn.set(pane, { summary, at: Date.now() });
  const a = agentOf(pane);
  // Teilagent eines offenen Vorhabens: das Fazit bleibt an seiner Teilaufgabe, für den Bericht "beendet" und agent_result
  if (a) saveLead(noteSummary(leadStore, { id: a.id, home: homeOf(a) || "" }, summary));
  // Schon ruhig (der Aufruf kam im letzten Schritt und der ist vorbei): gleich, sonst beim nächsten "fertig"
  if (a && a.status !== "working" && !mcpWaiting(a)) setTimeout(() => { const e = endAfterTurn.get(pane); if (e) void finishSelf(pane, e.summary); }, 5000);
}
hooks.onStatus.push((a, _from, to) => {
  const e = endAfterTurn.get(a.id);
  if (e && (to === "done" || to === "idle")) setTimeout(() => { const cur = agentOf(a.id), x = endAfterTurn.get(a.id); if (cur && x && cur.status !== "working") void finishSelf(a.id, x.summary); }, 3000);
});
// Alle 5 Minuten: übrig gebliebene end_session-Wünsche (älter als 2 Stunden verfallen) und autonome Agents mit gemergtem PR
let autoBusy = false;
async function autoTick() {
  if (autoBusy || !poller.snapshot.ok) return;
  autoBusy = true;
  try {
    const now = Date.now();
    for (const [pane, e] of [...endAfterTurn]) {
      const a = agentOf(pane);
      if (!a || now - e.at > 2 * 3_600_000) endAfterTurn.delete(pane);
      else if (a.status !== "working" && !mcpWaiting(a)) await finishSelf(pane, e.summary);
    }
    for (const x of autoAgents) {
      const a = agentOf(x.pane);
      if (!a || endAfterTurn.has(a.id) || a.status === "working" || mcpWaiting(a) || queue.list(a.id).length) continue;
      if (now - Math.max(a.since, mtimeOf(a) || 0) < 15 * 60_000) continue;
      const g = await gitInfo(exec, await prDir(a), !!FEATURES.gh).catch(() => null);
      if (!g?.repo || g.pr?.state !== "MERGED") continue;
      const s = await mcpDeps.summary(a.id).catch(() => null);
      await finishSelf(a.id, (s && s.lines.slice(0, 4).join("\n")) || tr("PR gemergt", L()) + ": " + g.pr.url);
    }
  } finally { autoBusy = false; }
}
setInterval(() => { void autoTick().catch(e => console.error("Autonom:", e)); }, 5 * 60_000);
// Vorgemerkte Starts und Nachrichten bis zum Merge eines PRs (mcpafter.ts), in mcp-after.json
let mcpAfter: AfterItem[] = cleanAfter(readJson("mcp-after.json", []));
const saveAfter = (next: AfterItem[]) => { mcpAfter = next; writeJson("mcp-after.json", mcpAfter); };
async function ghPrState(p: PrRef): Promise<PrState> {
  if (!FEATURES.gh) return "unknown";
  const r = await exec(["gh", "pr", "view", String(p.number), "-R", p.repo, "--json", "state,mergedAt"], { timeoutMs: 20_000, env: { GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" } }).catch(() => null);
  return r && r.code === 0 ? prStateOf(r.out) : "unknown";
}
async function ghRepoOf(dir: string): Promise<string | null> {
  if (!FEATURES.gh) return null;
  const r = await exec(["gh", "repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { cwd: dir, timeoutMs: 15_000, env: { GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" } }).catch(() => null);
  const v = r && r.code === 0 ? r.out.trim() : "";
  return /^[\w.-]+\/[\w.-]+$/.test(v) ? v : null;
}
// Meldung zu einer Vormerkung: Aktivität und Push
function afterNote(it: AfterItem, pane: string, text: string) {
  const project = it.start?.project || it.message?.project || "";
  broadcast({ type: "activity", entry: activity.add({ s: "mcp", pane, project, w: LABEL.mcp, d: text }) });
  void pushHub.notifyAll({ title: project || appName(), body: text.slice(0, 200), pane }).catch(e => console.error("Push:", e));
}
async function runAfter(it: AfterItem) {
  const tag = prTag(it.pr);
  if (it.start) {
    const n = poller.snapshot.agents.length, max = mcpMaxAgents();
    if (n >= max) throw new Error(tr("schon {n} Agents laufen, höchstens {max}", L()).replace("{n}", String(n)).replace("{max}", String(max)));
    // Autonom vorgemerkt: die Arbeitsweise kommt erst jetzt dazu, in der Sprache, die die App beim Start hat
    const { autonomous, notify, ...st } = it.start;
    const long = autonomous && st.prompt ? withSuffix(st.prompt, "zusatz autonom", autonomousSuffix(mcpDeps.lang?.() || "de")) : null;
    const r = await mcpDeps.start(long ? { ...st, prompt: long.text, vars: long.vars } : st);
    if (autonomous) mcpDeps.autonomous(r.id);
    if (notify) mcpDeps.watch(r.id);
    afterNote(it, r.id, tr("{pr} gemergt: Agent gestartet", L()).replace("{pr}", tag) + (r.warnings?.length ? " (" + r.warnings.join(", ") + ")" : ""));
    return;
  }
  const m = it.message!;
  const a = agentOf(m.agent);
  if (!a || (m.session && a.sessionId && a.sessionId !== m.session)) { afterNote(it, "", tr("{pr} gemergt, aber der Agent läuft nicht mehr: Nachricht verworfen", L()).replace("{pr}", tag)); return; }
  // Wartet der Agent gerade auf eine Antwort, nicht in die Frage tippen: in die Warteschlange, die folgt nach der Antwort
  if (mcpWaiting(a)) { queue.push(a.id, m.text, undefined, homeOf(a), { src: "mcp" }); scheduleState(); }
  else await mcpDeps.send(a.id, m.text);
  if (m.notify) mcpDeps.watch(a.id);
  afterNote(it, a.id, tr("{pr} gemergt: Nachricht gesendet", L()).replace("{pr}", tag));
}
// Jede Minute: Zustand jedes vorgemerkten PRs einmal abfragen, Fälliges zuerst austragen (scheitert es, kein zweiter Versuch)
let afterBusy = false;
async function afterTick() {
  if (afterBusy || !mcpAfter.length || !poller.snapshot.ok) return;
  afterBusy = true;
  try {
    const states = new Map<string, PrState>();
    for (const it of mcpAfter) { const t = prTag(it.pr); if (!states.has(t)) states.set(t, await ghPrState(it.pr)); }
    const due = dueAfter(mcpAfter, p => states.get(prTag(p)) || "unknown", Date.now());
    if (!due.run.length && !due.dropped.length) return;
    const gone = new Set([...due.run, ...due.dropped.map(x => x.item)].map(x => x.id));
    saveAfter(mcpAfter.filter(x => !gone.has(x.id)));
    for (const it of due.run) await runAfter(it).catch(e => afterNote(it, "", tr("{pr} gemergt, Ausführen fehlgeschlagen: ", L()).replace("{pr}", prTag(it.pr)) + String(e?.message || e).slice(0, 150)));
    for (const { item, why } of due.dropped) afterNote(item, "", (why === "closed" ? tr("{pr} wurde ohne Merge geschlossen: Vormerkung verworfen", L()) : tr("{pr} nach 7 Tagen noch nicht gemergt: Vormerkung verworfen", L())).replace("{pr}", prTag(item.pr)));
  } finally { afterBusy = false; }
}
setInterval(() => { void afterTick().catch(e => console.error("after_pr:", e)); }, 60_000);
// Push mit Fazit für einzelne Agents (mcpwatch.ts, watch_agent und notify), in mcp-watch.json
let mcpWatches: Watch[] = cleanWatches(readJson("mcp-watch.json", []));
const saveWatches = (next: Watch[]) => { if (next !== mcpWatches) { mcpWatches = next; writeJson("mcp-watch.json", mcpWatches); } };
poller.addEventListener("snapshot", () => { if (poller.snapshot.ok) saveWatches(pruneWatches(mcpWatches, new Set(poller.snapshot.agents.map(a => a.id)), Date.now())); });
// Einstellungen per MCP (mcpsettings.ts): dieselben Wege wie die Einstellungsseite der App, also gleiche Prüfung und Nebenwirkungen.
// Nur feste Wege aus mcpsettings.ts, aufgerufen nach der Anmeldung am MCP-Endpunkt.
async function settingsApi(method: "GET" | "PUT", path: string, body?: unknown): Promise<any> {
  if (!path.startsWith("/api/settings") && path !== "/api/models") throw new ActionError(400, "Not a settings path");
  const u = new URL("http://127.0.0.1" + path);
  const res = await route(new Request(u.toString(), { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), u);
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ActionError(res.status, String(j?.error || "Request failed").slice(0, 300));
  return j;
}
const mcpSettings: McpSettingsApi = {
  read: path => settingsApi("GET", path),
  async write(path, body) {
    mcpWrite();
    const r = await settingsApi("PUT", path, body);
    scheduleState();
    return r;
  },
  server: () => ({
    origin: ORIGIN, auth: CFG.auth.kind, listen: HOST + ":" + PORT, projects: PROJECTS_ROOT, state: STATE_DIR, previewOrigin: PREVIEW_ORIGIN,
    browserUi: !!BROWSER, docker: !!DOCKER, commit: process.env.HERDR_POCKET_COMMIT || "", remoteAuth: MCP_OIDC ? "oidc" : "cloudflare",
    aiKeyFromEnv: !!process.env.HERDR_APP_AI_KEY, smtpPassFromEnv: !!process.env.HERDR_APP_SMTP_PASS,
  }),
};
// MCP-Server der Agents per Fernsteuerung (mcpagenttools.ts): dieselben Wege wie die Einstellungen der App, Meldungen auf Englisch
async function agentMcpApi(method: "GET" | "POST", path: string, body?: unknown): Promise<any> {
  const u = new URL("http://127.0.0.1/api/mcp-servers" + path);
  const res = await mcpServersApi(new Request(u.toString(), { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), u);
  const j: any = await res?.json().catch(() => ({}));
  if (!res?.ok) throw new ActionError(res?.status || 500, tr(String(j?.error || "Request failed"), "en").slice(0, 300));
  return j;
}
const mcpAgentServers: AgentMcpApi = {
  list: o => agentMcpApi("GET", "/agents?" + new URLSearchParams({ ...(o.project ? { project: o.project } : {}), ...(o.check ? { check: "1" } : {}) })),
  switch(b) { if (!b.dryRun) mcpWrite(); return agentMcpApi("POST", "/agents/switch", b); },
  add(b) { if (!b.dryRun) mcpWrite(); return agentMcpApi("POST", "", b); },
};
const mcpDeps: McpDeps = {
  mode: mcpMode,
  settings: mcpSettings,
  agentMcp: mcpAgentServers,
  watch(id) {
    const a = mcpAgent(id);
    mcpWrite();
    saveWatches(addWatch(mcpWatches, { pane: a.id, project: a.project, at: Date.now() }));
  },
  lang: () => L() === "en" ? "en" : "de",
  autonomous(id) {
    const a = mcpAgent(id);
    saveAuto(setAuto(autoAgents, a, true, Date.now()));
  },
  async setAutonomous(id, on) {
    const a = agentOf(id); if (!a) throw new ActionError(404, "Agent not found");
    mcpWrite();
    return setAutonomous(a, on, "mcp");
  },
  async dayFacts() {
    return {
      running: poller.snapshot.agents.map(a => ({
        id: a.id, project: a.project, kind: a.kind || "claude", title: plainTitle(a.title), status: mcpWaiting(a) ? "blocked" : a.status, waiting: mcpWaiting(a),
        started: startOf(starts, a), lastActive: Math.max(a.since, mtimeOf(a) || 0), stalledSince: waechter.stallAt(a.id), origin: originOf(origins, a),
      })),
      ended: ended.map(e => ({ project: e.project, kind: e.kind, title: e.title, started: startOf(starts, { sessionId: e.sessionId }), endedAt: e.endedAt, origin: e.origin, session: e.sessionId })),
    };
  },
  agents: () => poller.snapshot.agents.map(a => ({ id: a.id, project: a.project, kind: a.kind || "claude", status: mcpWaiting(a) ? "blocked" : a.status, title: plainTitle(a.title), waiting: mcpWaiting(a), session: a.sessionId || undefined, queued: queue.list(a.id).length, origin: originOf(origins, a), autonomous: isAuto(autoAgents, a.id) || undefined, budget: waechter.view(a) })),
  async chat(id, limit) {
    const a = agentOf(id); if (!a) return [];
    const i = await session(a);
    const out: { role: "user" | "assistant"; text: string; at?: string }[] = [];
    for (const x of i?.feed || []) {
      if (x.t === "user") out.push({ role: "user", text: String(x.v || ""), at: x.at ? new Date(x.at).toISOString() : undefined });
      else if (x.t === "text") out.push({ role: "assistant", text: String(x.v || ""), at: x.at ? new Date(x.at).toISOString() : undefined });
    }
    return out.slice(-limit);
  },
  async dialog(id) {
    const d = await actions.dialog(id).catch(() => null);
    if (!d) return null;
    const question = [d.title, d.question, d.detail].filter(Boolean).join("\n");
    const unsupported = d.multi ? "Multiple choice question, please answer it in the app" : d.kind === "question" && d.input ? "This question needs typed input, please answer it in the app" : undefined;
    return { question, options: d.options.map((label, n) => ({ n: n + 1, label, desc: d.descs?.[n] || undefined })), hash: d.hash, unsupported };
  },
  screen: readVisible,
  async send(id, text, meta = { src: "mcp" }) {
    const a = agentOf(id); if (!a) throw new ActionError(404, "Agent not found");
    mcpWrite();
    if (!doppelt.erstmals(a.id, text)) return "sent";
    if (holdsBack(a)) { queue.push(a.id, text, undefined, homeOf(a), meta); scheduleState(); return "queued"; }
    await actions.sendPrompt(a.id, text, meta);
    return "sent";
  },
  async mergeQueue(id, o) {
    mcpAgent(id);
    if (o.action !== "cancel") mcpWrite();
    try {
      if (o.action === "cancel") { await remoteMerge.cancel(id, o.mergeId); return null; }
      if (o.action === "apply") return { text: await remoteMerge.apply(id, o.mergeId, o.text) };
      const model = o.model || smallModel(catalogOf(modelCatalogs(), aiEngine(o.engine))?.models || []);
      return await remoteMerge.draft(id, { engine: o.engine, model });
    } catch (e: any) { if (e instanceof MergeError || e instanceof JobError) throw new ActionError(e.status, tr(e.message, "en")); throw e; }
  },
  async urgent(id, o) {
    mcpAgent(id);
    mcpWrite();
    const r = await sendUrgent({
      interrupt: pane => actions.interrupt(pane),
      send: (pane, text) => actions.sendPrompt(pane, text, { src: "mcp" }),
      settle: async pane => { for (let i = 0; i < 10 && await actions.liveStatus(pane) !== "working"; i++) await Bun.sleep(300); },
      queue, hold: holdQueue,
      firstTime: (pane, text) => doppelt.erstmals(pane, text),
      forget: (pane, text) => doppelt.vergessen(pane, text),
      // Der Statuswechsel nach dem Esc fiel in die angehaltene Zeit: die nächste Nachricht jetzt zustellen
      deliverNext: pane => deliverQueued(pane, "done"),
    }, id, o);
    broadcast({ type: "feed", pane: id }); scheduleState();
    return r;
  },
  async answer(id, option, hash) {
    mcpWrite();
    await actions.answer(id, hash, option);
    setTimeout(scheduleState, 500); setTimeout(scheduleState, 1500);
  },
  log(what, a, detail) {
    broadcast({ type: "activity", entry: activity.add({ s: "mcp", pane: a.id, project: a.project, w: LABEL.mcp, d: (MCP_LOG[what] ?? "Antwort: ") + detail }) });
  },
  // Alle Ordner im Projektordner: Hauptprojekte (auch archivierte) und ihre Worktrees; mcp.ts blendet aus und gruppiert.
  // Agents zählen in ihrem eigenen Ordner, die in Worktrees der App und zugeordnete Chats aus __TEMP__ beim Hauptprojekt.
  projects() {
    const l = listProjects(), root = projectsReal();
    const count = new Map<string, number>();
    for (const a of poller.snapshot.agents) {
      const c = canon(normalize(a.home || a.cwd)), e = ownerOf(wts, c);
      if (!c.startsWith(root + "/")) continue;
      let n = e ? basename(e.main) : c.slice(root.length + 1).split("/")[0];
      if (n === TEMP_PROJECT && a.proj) n = basename(a.proj);
      count.set(n, (count.get(n) || 0) + 1);
    }
    const one = (name: string, more: Partial<McpProject> = {}): McpProject => ({ name, path: l.shown + "/" + name, agents: count.get(name) || 0, git: l.repos.includes(name), ...more });
    return [
      ...l.projects.map(n => one(n)), ...l.archived.map(n => one(n, { archived: true })),
      ...l.worktrees.map(w => one(w.name, { main: w.main, ...(w.branch ? { branch: w.branch } : {}), ...(w.archived ? { archived: true } : {}) })),
    ];
  },
  async archive(name, on) {
    mcpWrite();
    if (on && !isProjectDir(name)) throw new ActionError(404, "Projektordner fehlt");
    setArchived(name, on);
  },
  kinds: () => FEATURES.kinds || ["claude"],
  usage: () => (FEATURES.kinds || ["claude"]).map(kind => ({ kind, usage: usageFor(kind, USAGE_SRC) })),
  maxAgents: mcpMaxAgents,
  search: o => mcpSearch(o),
  searchMaxFileMb: mcpSearchFileMb,
  async summary(id) {
    const a = mcpAgent(id);
    const i = await session(a);
    const msgs: SumMsg[] = [];
    for (const x of i?.feed || []) {
      if (x.t === "user" || x.t === "text") msgs.push({ role: x.t === "user" ? "user" : "assistant", text: String(x.v || ""), at: x.at ? new Date(x.at).toISOString() : undefined });
    }
    const g = await gitInfo(exec, await prDir(a), !!FEATURES.gh).catch(() => null);
    const branch = g?.repo ? g.status.branch : null, pr = g?.repo && g.pr ? { number: g.pr.number, url: g.pr.url, state: g.pr.state } : null;
    const s = await mcpSummaries.get({ session: a.sessionId || a.id, project: a.project, title: plainTitle(a.title), kind: a.kind || "claude", status: mcpWaiting(a) ? "blocked" : a.status, msgs, branch, pr, lang: L() === "en" ? "en" : "de" }, mcpSummaryAsk(a.id));
    return { ...s, branch };
  },
  // Im Ordner, in dem der Agent arbeitet (sein Worktree), wie Git in der App
  async diff(id) {
    const a = mcpAgent(id);
    try { return await agentDiff(exec, await prDir(a), !!FEATURES.gh); }
    catch (e) { if (e instanceof GitError) throw new ActionError(e.status, e.message); throw e; }
  },
  async tokenUsage(sc) {
    await costIndex.refresh();
    const running = poller.snapshot.agents.map(a => ({ id: a.id, project: a.project, kind: a.kind || "claude", session: a.sessionId || undefined }));
    // Worktrees zählen zum Hauptprojekt; je Arbeitsordner nur einmal nachsehen
    const seen = new Map<string, string>();
    const group = (cwd: string, project: string) => {
      if (!cwd) return project;
      let p = seen.get(cwd);
      if (p === undefined) { try { p = projectOfDir(cwd); } catch { p = ""; } seen.set(cwd, p); }
      return p || project;
    };
    const claude = sc.agent && (sc.agent.kind !== "claude" || !sc.agent.session)
      ? costIndex.usage({ sessions: [] })
      : costIndex.usage({ since: sc.since, until: sc.until, sessions: sc.agent ? [sc.agent.session!] : undefined, project: sc.project, group });
    const codexAgents = running.filter(a => a.kind === "codex" && a.session && (sc.agent ? a.id === sc.agent.id : !sc.project || group(homeOf(agentOf(a.id)) || "", a.project).toLowerCase() === sc.project.toLowerCase()));
    const codex: CodexPart[] = [];
    for (const a of codexAgents) {
      const path = codexPath(a.session!);
      const t = path ? await codexTokens(path, sc.since, sc.until) : null;
      if (t) codex.push({ agent: a, tokens: t });
    }
    return usageResult(sc, claude, codex, running);
  },
  // PR-Status über gh: der Ordner, in dem der Agent arbeitet (sein Branch), ein Projekt oder alle Hauptrepositories
  async prStatus(o) {
    if (!FEATURES.gh) throw new ActionError(409, "The GitHub CLI (gh) is not set up on the server");
    if (o.agent) {
      const a = mcpAgent(o.agent), dir = await prDir(a);
      const h = await exec(["git", "-C", dir, ...SAFE, "rev-parse", "--abbrev-ref", "HEAD"], { timeoutMs: 5000 });
      const branch = h.code === 0 && h.out.trim() && h.out.trim() !== "HEAD" ? h.out.trim() : null;
      return { repos: await prStatus(exec, [{ project: a.project, dir }], { since: o.since, details: true }), branch };
    }
    if (o.project) return { repos: await prStatus(exec, [{ project: o.project, dir: join(PROJECTS_ROOT, o.project) }], { since: o.since, details: true }) };
    return { repos: await prStatus(exec, listRepos(PROJECTS_ROOT).map(n => ({ project: n, dir: join(PROJECTS_ROOT, n) })), { since: o.since, details: false }) };
  },
  ghRepo: async o => {
    if (o.agent) { const a = agentOf(o.agent); return a ? ghRepoOf(await prDir(a)) : null; }
    return o.project && isProjectDir(o.project) ? ghRepoOf(join(PROJECTS_ROOT, o.project)) : null;
  },
  prState: ghPrState,
  async mergePr(p, o) {
    if (!FEATURES.gh) throw new ActionError(409, "The GitHub CLI (gh) is not set up on the server");
    mcpWrite();
    const r = await mergePr(exec, p, o);
    if (r.merged) clearPrCache(p.repo);
    return r;
  },
  schedule(it) {
    mcpWrite();
    const x: AfterItem = { ...it, id: "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), created: Date.now() };
    saveAfter([...mcpAfter, x]);
    return x;
  },
  scheduled: () => mcpAfter,
  // Geplante Aufträge wie unter Aufträge in der App: dieselbe Prüfung (JobStore.upsert mit Modellkatalog) und dieselben
  // Bedingungen (canRunJobs für Anlegen und Ausführen, siehe POST /api/jobs); Schreiben zählt zur Grenze der Fernsteuerung
  jobs: {
    list: () => jobs.view(),
    runs: id => jobs.runs(id),
    save(b, id) { mcpWrite(); return jobs.upsert(b, id); },
    remove(id) { if (!jobs.get(id)) throw new JobError(404, "Auftrag nicht gefunden"); mcpWrite(); jobs.remove(id); },
    run(id) {
      if (!jobs.get(id)) throw new JobError(404, "Auftrag nicht gefunden");
      if (jobs.running.has(id)) throw new JobError(409, "Läuft schon");
      mcpWrite();
      jobs.run(id, true).catch(e => console.error("Auftrag:", e));
    },
    canRun: () => canRunJobs(FEATURES.kinds || []),
    engines: jobEngines,
    root: () => PROJECTS_ROOT,
    telegram: () => { const g = telegramGroups(STATE_DIR); return { on: jobs.appTelegram(), ready: !!telegramToken(STATE_DIR) && g.length > 0, groups: g.map(x => x.id) }; },
    whatsapp: () => ({ on: FEATURES.whatsapp, ready: wa.targets.list.length > 0, groups: wa.targets.list }),
  },
  unschedule(id) {
    const it = mcpAfter.find(x => x.id === id);
    if (it) { mcpWrite(); saveAfter(mcpAfter.filter(x => x.id !== id)); }
    return it || null;
  },
  // Modell und Effort wie in der App: Wahl aus dem Menü, Verlauf, vor der ersten Nachricht der Startbildschirm
  async modelOf(id) {
    const a = mcpAgent(id), i = await session(a);
    const welcome = !i && a.kind === "claude" ? await welcomeOf(a.id) : null;
    return { model: cfgOf(a.sessionId, i, "model") ?? i?.model ?? welcome?.modelId ?? null, effort: (await liveCfg(a, i, welcome)).effort };
  },
  // Wie "Neuer Agent" in der App: Projektordner, Vorgaben für Modell und Effort, bei Claude der Modus der App (auto)
  options: () => modelCatalogs().filter(c => (FEATURES.kinds || ["claude"]).includes(c.engine)).map(c => {
    const d = agentPick(c.engine);
    let own: string | null = null;
    if (c.engine === "claude") try { own = readFileSync(join(homedir(), ".claude", "settings.json"), "utf8"); } catch {}
    const pinned: Record<string, string> = c.engine === "claude" ? configuredClaudeIds(TOOL_ENV, own) : {};
    return {
      kind: c.engine, name: c.name, models: c.models.map(m => ({ id: m.id, name: m.name, efforts: m.efforts, effort: m.effort, own: m.own, modelId: pinned[m.id] })),
      model: d.model ?? c.model, title: c.engine === "claude" || c.engine === "codex",
      modes: c.engine === "claude" ? MCP_CLAUDE_MODES : c.engine === "opencode" ? (c.modes || []).map(m => ({ id: m.id, desc: m.name })) : [],
      mode: c.engine === "claude" ? "auto" : null,
    };
  }),
  async stop(id, o) {
    const a = mcpAgent(id);
    mcpWrite();
    await endAgentAs(a, o);
    await poller.tick().catch(() => {});
    scheduleState();
    return { session: a.sessionId };
  },
  cleanupCands,
  // Aufräumen: eine Schreibaktion für alle; wer seit der Auswahl wieder arbeitet oder fragt, bleibt
  async closeMany(ids) {
    mcpWrite();
    const out: { id: string; ok: boolean; error?: string }[] = [];
    for (const id of ids) {
      const a = agentOf(id);
      if (!a) { out.push({ id, ok: false, error: "Agent not found" }); continue; }
      if (mcpWaiting(a) || await actions.liveStatus(a.id) === "working") { out.push({ id, ok: false, error: "started working again" }); continue; }
      try { await endAgentAs(a, { archive: true, force: false }); out.push({ id, ok: true }); }
      catch (e: any) { out.push({ id, ok: false, error: String(e?.message || e).slice(0, 150) }); }
    }
    await poller.tick().catch(() => {});
    scheduleState();
    return out;
  },
  // Wie "Neuer Agent" in der App (startNewAgent): Projektordner oder eigener Worktree, Vorgaben für Modell und Effort,
  // bei Claude der Modus der App (auto). Erst zurück, wenn der Agent bereit ist: dann geht send_message sofort.
  async start(o) {
    if (!isProjectDir(o.project)) throw new ActionError(404, "Project folder not found");
    mcpWrite();
    const mode = o.mode || (o.kind === "claude" ? "auto" : undefined);
    let r: Awaited<ReturnType<typeof startNewAgent>>;
    try { r = await startNewAgent({ agent: o.kind, project: o.project, mode, model: o.model, effort: o.effort, prompt: o.prompt, name: o.title, worktree: o.branch, costLimit: o.costLimit }, true, { src: o.origin === "lead" ? "lead" : "mcp", auto: o.origin === "lead", vars: o.vars }); }
    catch (e: any) {
      if (/too many/i.test(String(e?.message || ""))) throw new ActionError(409, "herdr cannot open another tab right now (too many panes). Close an agent in the app first.");
      if (e instanceof WorktreeError || e instanceof GitError) throw new ActionError(e.status, "Worktree anlegen: " + e.message);
      throw e;
    }
    // Herkunft merken, bevor herdr das Fenster meldet: die App zeigt den Agent gleich mit Marke MCP
    saveOrigins(noteOrigin(origins, r.pane, o.origin || "mcp", Date.now()));
    // Erst zurück, wenn der Agent in der Liste steht
    for (let i = 0; i < 20 && !poller.snapshot.agents.some(a => a.id === r.pane); i++) { await poller.tick(); if (!poller.snapshot.agents.some(a => a.id === r.pane)) await Bun.sleep(500); }
    scheduleState();
    return { id: r.pane, dir: r.dir, model: r.model, modelId: await startedModelId(r.pane, o.kind), effort: r.effort, mode, worktree: r.worktree, warnings: r.warnings, costLimit: r.costLimit };
  },
  async createProject(o) {
    mcpWrite();
    let name: string;
    try { name = await newProject(PROJECTS_ROOT, o.name, { git: o.git, clone: o.clone }, gitRun); }
    catch (e) { if (e instanceof ProjectError) throw new ActionError(e.status, e.message); throw e; }
    freshProjects.add(join(PROJECTS_ROOT, name), !!o.clone);
    const l = listProjects();
    return { name, path: l.shown + "/" + name, agents: 0, git: existsSync(join(PROJECTS_ROOT, name, ".git")) };
  },
};
// Genaue Modell-ID eines gerade gestarteten Agents: aus dem Verlauf (mit erster Nachricht schreibt Claude sie sofort),
// bei Claude sonst vom Startbildschirm. Höchstens ein paar Sekunden, dann ohne.
async function startedModelId(pane: string, kind: string): Promise<string | null> {
  for (let n = 0; n < 4; n++) {
    const a = agentOf(pane);
    const i = a ? await session(a).catch(() => null) : null;
    const id = exactModelId(kind, i?.model ?? (kind === "claude" ? parseWelcome(await readVisible(pane))?.modelId : null));
    if (id || kind !== "claude") return id;
    await Bun.sleep(700);
    await poller.tick().catch(() => {});
  }
  return null;
}
// Neuer Agent wie im Dialog "Neuer Agent" (auch für die Fernsteuerung per MCP): Projekt, optional neues Projekt oder
// eigener Worktree, Modell und Effort gegen den Katalog des Agents. waitReady: erst zurück, wenn der Agent bereit ist.
// meta: Herkunft des Auftrags und eingesetzte Werte darin (Prompt-Verlauf)
async function startNewAgent(b: any, waitReady = false, meta: SendMeta = { src: "start", vars: cleanSpans(b.vars, String(b.prompt || "")) }, mustSend = false, onPane?: (pane: string) => void): Promise<{ pane: string; dir: string; worktree?: string; model?: string; effort?: string; warnings?: string[]; autonomous?: boolean; costLimit?: number }> {
  if (!b.shell && !(FEATURES.kinds || []).includes(b.agent ? String(b.agent) : "claude")) throw new ActionError(400, "Dieser Agent ist nicht eingerichtet");
  // Kostendeckel vor allem anderen prüfen, damit bei einer falschen Angabe kein Worktree liegen bleibt
  let cap: number | null = null;
  if (!b.shell) try { cap = startCap(b.costLimit, b.agent ? String(b.agent) : "claude", settings); } catch (e) { if (e instanceof BudgetError) throw new ActionError(400, e.message); throw e; }
  let name = String(b.project || "");
  if (b.newProject) {
    try { name = createProject(PROJECTS_ROOT, String(b.newProject)); }
    catch (e) { if (e instanceof ProjectError) throw new ActionError(e.status, e.message); throw e; }
    freshProjects.add(join(PROJECTS_ROOT, name));
    if (b.newSpace === true) b.newSpace = name;
  }
  if (!/^[^/\\]+$/.test(name) || name.startsWith(".")) throw new ActionError(400, "Projekt ungültig");
  let cwd = join(PROJECTS_ROOT, name);
  try { if (!statSync(cwd).isDirectory()) throw 0; } catch { throw new ActionError(404, "Projektordner fehlt"); }
  // Autonom (Schalter im Startdialog): wie start_agent mit autonomous. Braucht Auftrag und Git, eigener Branch auto/<name>
  // ohne gewählten Worktree, Zusatz zum ersten Auftrag, danach im Register für das Beenden nach dem Merge.
  const auto = b.autonomous === true && !b.shell;
  // Leitung (Schalter im Startdialog): braucht einen Auftrag, nicht zusammen mit Autonom, Zusatz mit dem Ablauf zum ersten Auftrag
  const lead = b.lead === true && !b.shell;
  if (lead && !String(b.prompt || "").trim()) throw new ActionError(400, "Leitung braucht eine erste Nachricht");
  if (lead && auto) throw new ActionError(400, "Leitung und Autonom gehen nicht zusammen");
  if (auto) {
    if (!String(b.prompt || "").trim()) throw new ActionError(400, "Autonom braucht eine erste Nachricht");
    if (!existsSync(join(cwd, ".git"))) throw new ActionError(400, "Autonom geht nur in einem Git-Repository");
    if (!(typeof b.worktree === "string" && b.worktree.trim())) b.worktree = autoBranch(String(b.name || b.prompt), Date.now());
  }
  if (auto || lead) {
    const raw = String(b.prompt), text = raw.trim(), lang = L() === "en" ? "en" : "de";
    const long = withSuffix(new Marked(text, cleanSpans(meta.vars, text, raw.trimStart().length - raw.length)), auto ? "zusatz autonom" : "zusatz leitung", auto ? autonomousSuffix(lang) : leadSuffix(lang, leadStore.limit));
    b.prompt = long.text; meta = { ...meta, vars: long.vars };
  }
  // Offene Punkte früherer Agents im Projekt (uebergabe.ts) an den ersten Auftrag hängen, nie an Befehle wie /compact
  // (nicht bei Webhooks: der Agent soll nur den Ausfall ansehen)
  if (!b.shell && meta.src !== "webhook" && String(b.prompt || "").trim() && !isCommand(String(b.prompt))) {
    const more = startText(await handover.fresh(projectOfDir(cwd) || name), L() === "en" ? "en" : "de"), text = String(b.prompt);
    if (more) { const long = withSuffix(new Marked(text, cleanSpans(meta.vars, text)), "zusatz übergabe", more); b.prompt = long.text; meta = { ...meta, vars: long.vars }; }
  }
  // Eigener Worktree: neuer Ordner <projekt>-<branch> neben dem Projekt, der Agent startet dort
  let worktree: string | undefined, wt: Awaited<ReturnType<typeof addWorktree>> | undefined;
  const repoDir = cwd;
  if (typeof b.worktree === "string" && b.worktree.trim()) {
    wt = await addWorktree(exec, cwd, projectsReal(), b.worktree); cwd = wt.dir; worktree = wt.name;
    await copyIncluded(exec, repoDir, wt.dir).catch(() => []);
    // Ins Register: die App räumt ihn auf, sobald alles gesichert ist. Ein alter Eintrag zum selben Ordner ist überholt.
    dropWt(wt.dir);
    wts.push({ name: wt.name, dir: wt.dir, branch: wt.branch, main: canon(repoDir), created: wt.created, at: Date.now(), freeSince: null, blocked: null, checkedAt: 0, removedAt: null });
    saveWts();
  }
  const agent = b.agent ? String(b.agent) : "claude";
  // Modell und Effort gelten für den gewählten Agent und werden gegen seinen Katalog geprüft (Actions.startAgent).
  // Ältere Oberflächen schicken immer Claudes Modell mit und Codex in eigenen Feldern: das hier abfangen.
  let model = b.model ? String(b.model) : undefined, effort = b.effort ? String(b.effort) : undefined;
  if (agent !== "claude") {
    if (b.codexModel || b.codexEffort) { model = b.codexModel ? String(b.codexModel) : undefined; effort = b.codexEffort ? String(b.codexEffort) : undefined; }
    else if (model && CLAUDE_MODELS.some(x => x.id === model) && !catalogOf(modelCatalogs(), agent)?.models.some(x => x.id === model)) { model = undefined; effort = undefined; }
  }
  ({ model, effort } = agentPick(agent, model, effort));
  const warnings: string[] = [];
  if (!b.shell) freshProjects.allow(agent, repoDir, [cwd], !!settings.autoTrust);
  let pane;
  try { pane = await actions.startAgent({ ws: b.ws || undefined, newSpace: b.newSpace || undefined, cwd, mode: b.mode, model, effort, prompt: b.prompt, shell: !!b.shell, agent, name: typeof b.name === "string" ? b.name : undefined, waitReady, mustSend, onWarn: waitReady ? (w: string) => warnings.push(w) : undefined, meta, onPane }); }
  catch (e) {
    if (wt) { await dropWorktree(exec, repoDir, wt).catch(() => {}); dropWt(wt.dir); saveWts(); }
    throw e;
  }
  if (!b.shell) waechter.started(pane, cwd, agent, cap);
  if (auto) saveAuto(setAuto(autoAgents, { id: pane, project: name }, true, Date.now()));
  // Als Leitagent eintragen, mit dem Startordner; den festen Ordner des Fensters übernimmt rehome, sobald herdr ihn meldet
  if (lead) {
    // Ein offenes Vorhaben eines früheren Leitagents mit derselben Fenster-ID gehört nicht zu diesem: verwaist
    try { saveLead(setLead(setLead(leadStore, { id: pane, project: name, cwd }, false, Date.now()), { id: pane, project: name, cwd }, true, Date.now())); }
    catch (e: any) { warnings.push("Leitung: " + String(e?.message || e)); console.error("Leitagent eintragen:", e?.message || e); }
  }
  return { pane, dir: cwd, worktree, model, effort, warnings: warnings.length ? warnings : undefined, autonomous: auto || undefined, costLimit: cap ?? undefined };
}
// Wartende Nachricht an einen neuen Chat übergeben (Aktion an der Warteschlange): derselbe Weg wie
// "Neuer Agent", der Text aus dem Dialog ist der erste Auftrag. Der Eintrag bleibt in der Warteschlange, bis der neue Agent
// ihn hat. Fragt dieser erst nach dem Ordner-Vertrauen, liegt der Auftrag in dessen Warteschlange (onPending), auch das zählt.
async function startFromQueue(from: string, id: string, b: any) {
  const text = String(b.prompt || "").trim();
  if (b.shell) throw new ActionError(400, "Eine Shell kann keine Nachricht übernehmen");
  if (!text) throw new ActionError(400, "Leere Nachricht");
  if (queue.moving(id)) throw new ActionError(409, "Die Nachricht wird schon an einen neuen Chat übergeben");
  const e = queue.moveStart(from, id);
  if (!e) throw new ActionError(404, "Die Nachricht ist schon zugestellt oder verworfen. Es wurde nichts gestartet.");
  scheduleState();
  try {
    // Unverändert übernommen: die eingesetzten Werte (z. B. Anhänge) bleiben im Prompt-Verlauf markiert
    const r = await startNewAgent(b, false, { src: "start", vars: text === e.text.trim() ? e.vars : undefined }, true);
    queue.moveEnd(from, id);
    return r;
  } catch (err: any) { queue.moveEnd(from, id, String(err?.message || err).slice(0, 500)); throw err; }
  finally { scheduleState(); }
}
// Projekte zum Anlegen eines Agents (Dialog "Neuer Agent" und Fernsteuerung per MCP). projects: Hauptprojekte ohne die
// archivierten, archived: die archivierten, worktrees: Ordner, die zu einem Hauptprojekt gehören (Git-Worktree,
// Sammelordner voller Worktrees, <projekt>-wt). repos: Ordner mit Git (.git als Ordner oder Datei), nur dort geht ein
// eigener Worktree. Worktrees der App fehlen ganz, die räumt sie selbst auf.
function listProjects() {
  const root = PROJECTS_ROOT;
  try { mkdirSync(root, { recursive: true }); } catch {}
  const v = projectView(projScan(true), archived, n => !!ownerOf(wts, canon(join(root, n))));
  return { root, shown: root.startsWith(homedir() + "/") ? "~" + root.slice(homedir().length) : root, ...v };
}
function setArchived(name: string, on: boolean) {
  archived = setName(archived, name, on);
  writeJson("project-archive.json", archived); scheduleState();
}
// Aufgaben-Backlog (backlog.json): jede Änderung geht an alle offenen Apps, Agents legen höchstens 10 Einträge je Minute ab
const backlog = new Backlog(STATE_DIR, () => broadcast({ type: "backlog" }));
const backlogLimit = new NotifyLimit(10, 60_000);
// Übergabe zwischen Agents (uebergabe.ts): offene Punkte fertiger Agents nach Recollect, zum Start des nächsten mitgeben.
// Fertig heißt: seit QUIET_MS ruhig, beendet, schlafen gelegt oder neue Sitzung im selben Fenster (/clear).
const handover = new Handover({ on: () => settings.handover !== false, ready: () => !!recollectTarget(), connect: connector(recollectTarget), changed: () => broadcast({ type: "handover" }) });
// Offene Punkte prüfen lassen (punktecheck.ts): derselbe headless Aufruf, nur lesend, und dieselben Modelle wie bei der Zweitmeinung
const pointCheck = new PointCheck({ handover, exec, run: zmRun, modelOf: zmModel, avail: zmAvail, preferred: aiProvider, lang: L, gh: () => !!FEATURES.gh,
  dirOf: project => join(projectsReal(), project), changed: () => broadcast({ type: "handover" }) });
async function handoverFrom(a: Agent) {
  if (!handover.active() || !a.sessionId) return;
  const project = projectOfDir(homeOf(a) || a.cwd);
  if (!project) return;
  const msgs: SumMsg[] = [];
  for (const x of (await session(a))?.feed || []) if (x.t === "user" || x.t === "text") msgs.push({ role: x.t === "user" ? "user" : "assistant", text: String(x.v || ""), at: x.at ? new Date(x.at).toISOString() : undefined });
  await handover.finished({ project, session: a.sessionId, kind: a.kind || "claude", msgs, lang: L() === "en" ? "en" : "de" }, mcpSummaryAsk(a.id));
}
const handoverSoon = (a: Agent) => { void handoverFrom(a).catch(e => console.error("Übergabe:", a.project, e?.message || e)); };
const handoverTimers = new Map<string, ReturnType<typeof setTimeout>>();
hooks.onStatus.push((a, _from, to) => {
  clearTimeout(handoverTimers.get(a.id)); handoverTimers.delete(a.id);
  if (to !== "done" && to !== "idle") return;
  handoverTimers.set(a.id, setTimeout(() => {
    handoverTimers.delete(a.id);
    const cur = agentOf(a.id);
    if (cur && (cur.status === "done" || cur.status === "idle") && !mcpWaiting(cur)) handoverSoon(cur);
  }, QUIET_MS));
});
let handoverLive = new Map<string, Agent>();
poller.addEventListener("snapshot", () => {
  if (!poller.snapshot.ok) return;
  const now = new Map(poller.snapshot.agents.map(a => [a.id, a]));
  for (const [id, a] of handoverLive) if (a.sessionId && now.get(id)?.sessionId !== a.sessionId) { clearTimeout(handoverTimers.get(id)); handoverTimers.delete(id); handoverSoon(a); }
  handoverLive = now;
});
setInterval(() => { void handover.sync(); }, 5 * 60_000);
// Projektordner zu einem Arbeitsordner (Agent in einem Worktree: dessen Hauptprojekt), leer außerhalb des Projektordners
function projectOfDir(cwd: string): string {
  const root = projectsReal(), c = canon(normalize(cwd)), e = groupOf(c), dir = e ? e.main : c;
  return dir.startsWith(root + "/") ? dir.slice(root.length + 1).split("/")[0] : "";
}
let agentRoute: (req: Request, url: URL) => Promise<Response>;

// Web Push
const vapidKey = setupVapid(/^https:/.test(ORIGIN) ? ORIGIN : "mailto:herdr-app@localhost");
const pushHub = new PushHub();
// Anmeldung geändert (Passwort, Authenticator-App, Passkeys): alle Geräte erfahren es, auch das eines Angreifers merkt der Besitzer so
function accountChanged(what: string, detail = "") {
  activity.add({ s: "update", pane: "", project: "herdr-pocket", w: what, d: detail });
  void pushHub.notifyAll({ title: tr("Anmeldung geändert", L()), body: tr(what, L()) + (detail ? ": " + detail : ""), pane: "" }).catch(e => console.error("Push:", e));
}
// Gescheitertes Update mit Rücksprung (ctl hat diese App mit dem vorigen Image neu gestartet): einmal melden
{
  const seen = readJson<string[]>("ctl-seen.json", []);
  const f = DOCKER === "image" ? ctlFailure(STATE_DIR, seen) : null;
  if (f) {
    updateFailed = f.msg;
    writeJson("ctl-seen.json", [f.id, ...seen].slice(0, 20));
    activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Update fehlgeschlagen", d: f.msg });
    void pushHub.notifyAll({ title: tr("Update fehlgeschlagen", L()), body: tr(f.msg, L()), pane: "" }).catch(() => {});
  }
}
// PR-Test: der Wächter hat auf Production zurückgesetzt (pr-rollback.json), einmal melden; läuft ein PR-Test,
// meldet sich dieser Stand nach einer Minute ohne Absturz gesund (Spec Abschnitte 6 und 7)
if (!DOCKER) {
  const rb = takeRollback(STATE_DIR);
  if (rb) {
    const msg = "PR #" + rb.number + " ließ sich nicht starten, zurück auf Production. Grund: " + rb.reason + (rb.codeReset || rb.reason.includes("Code nicht zurückgesetzt") ? "" : " Code nicht zurückgesetzt, bitte von Hand.");
    updateFailed = msg;
    activity.add({ s: "update", pane: "", project: "herdr-pocket", w: "Rückfall auf Production", d: msg + (rb.log ? "\n\n" + rb.log.slice(-3000) : "") });
    void pushHub.notifyAll({ title: tr("Rückfall auf Production", L()), body: tr(msg, L()).slice(0, 180), pane: "" }).catch(() => {});
    sysMessage(tr(msg, L()));
  }
  // Zustand des App-Ordners sofort prüfen, nicht erst mit der Update-Prüfung nach 20 s: sonst fehlt der Seite direkt
  // nach einem Wechsel das Banner samt Zurück
  void appState(exec, APP_ROOT, STATE_DIR).then(s => { if (!appSt) appSt = s; broadcast({ type: "update", data: updateView() }); }).catch(e => console.error("Zustand des App-Ordners:", e));
  if (readMarker(STATE_DIR)) setTimeout(tryHealthy, HEALTHY_AFTER);
}
// KI für den Einzeiler in der Mitteilung: eingerichteter Anbieter, sonst Haiku über "claude -p" mit dem Abo
const pushAsk = async (prompt: string, vars: Span[], id: string): Promise<string> => {
  const ask = sumAsk(), model = sumClaude(), log: PromptMeta = { ...aboutPane(id), src: "push", auto: true };
  if (ask) return ask({ system: "Du schreibst sehr kurze Mitteilungstexte.", user: prompt, vars: { user: vars }, log, timeoutMs: 25_000 });
  if (!sumPick().engine) return "";
  const done = recordPrompt({ ...log, kind: "claude", model, parts: [{ k: "user", text: prompt, vars }] });
  const r = await exec(["claude", "-p", "--model", model, "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--", prompt], { cwd: "/tmp", timeoutMs: 25_000 }).catch(e => { done(e); throw e; });
  done(r.code === 0 ? undefined : (r.err || r.out).trim().slice(0, 300) || "Beendet mit Code " + r.code);
  return r.code === 0 ? r.out : "";
};
// Entprellt (push.ts): erst wenn der Zustand ein paar Sekunden steht, und dieselbe Freigabe nicht zweimal kurz hintereinander
const pushDebounce = new PushDebounce();
const liveStatus = (id: string) => poller.snapshot.agents.find(x => x.id === id);
// Status wie ihn die App zeigt: offene Frage ohne "wartet" von herdr zählt als wartend (effStatus)
const shownAgents = () => poller.snapshot.agents.map(x => ({ ...x, status: effStatus(x) }));
// Wache per Fernsteuerung (mcpwatch.ts): ersetzt die normale Mitteilung dieses Wechsels, kommt auch, wenn "fertig" sonst
// aus ist, und bringt ein Fazit statt eines Einzeilers. Ruhezeit nur mit "auch Freigaben stumm" (quietAll), wie bei Freigaben.
function scheduleWatchPush(a: Agent, to: Status) {
  pushDebounce.cancel(a.id);
  pushDebounce.schedule(a.id, to, async () => {
    const cur = liveStatus(a.id), w = watchOf(mcpWatches, a.id);
    if (!cur || !w || effStatus(cur) !== to || !watchFires(w, to)) return null;
    if (inQuiet(settings, new Date()) && settings.quietAll === true) return null;
    const waiting = waitingCount(shownAgents(), a.id, to);
    if (to === "blocked") {
      const d = await actions.dialog(a.id).catch(() => null);
      const key = d?.hash || "";
      if (pushDebounce.recent(a.id, to, key)) return null;
      await pushHub.notifyAll({ ...blockedPayload({ id: cur.id, project: cur.project, title: plainTitle(cur.title) }, d, L(), true, settings.notify.buttons !== false), waiting });
      saveWatches(afterFire(mcpWatches, w));
      return key;
    }
    const s = await mcpDeps.summary(a.id).catch(() => null);
    // Während des Fazits weitergearbeitet: nichts senden, die Wache bleibt für das nächste Ende
    const now = liveStatus(a.id);
    if (!now || effStatus(now) !== to) return null;
    const base = basePayload(cur, to, L());
    await pushHub.notifyAll({ ...base, body: (s && fazit(s.lines)) || base.body, waiting });
    saveWatches(afterFire(mcpWatches, w));
    return "";
  });
}
function schedulePush(a: Agent, to: Status) {
  // Beendet sich gleich selbst (end_session): statt "fertig" kommt die Mitteilung mit seinem Fazit
  if (to === "done" && endAfterTurn.has(a.id)) { pushDebounce.cancel(a.id); return; }
  // Am Kostendeckel angehalten: dazu kommt schon die Frage, ob er weitermachen soll
  if (to === "done" && atCap(a.id)) { pushDebounce.cancel(a.id); return; }
  if (watchFires(watchOf(mcpWatches, a.id), to)) { scheduleWatchPush(a, to); return; }
  pushDebounce.cancel(a.id);
  if (!shouldNotify(to, settings, new Date(), isListed(mutes, a), projectMuted(a))) return;
  pushDebounce.schedule(a.id, to, async () => {
    // Inzwischen wieder anders (auch: "fertig", aber mit offener Frage), stummgeschaltet oder Ruhezeit begonnen: nichts senden
    const cur = liveStatus(a.id);
    if (!cur || effStatus(cur) !== to || !shouldNotify(to, settings, new Date(), isListed(mutes, cur), projectMuted(cur))) return null;
    const waiting = waitingCount(shownAgents(), a.id, to);
    if (to === "blocked") {
      // Frage samt Antwort-Knöpfen; ohne erkennbaren Dialog (z. B. unbekannte Codex-Ansicht) nur Projekt und Agent
      const d = await actions.dialog(a.id).catch(() => null);
      const key = d?.hash || "";
      if (pushDebounce.recent(a.id, to, key)) return null;
      await pushHub.notifyAll({ ...blockedPayload({ id: cur.id, project: cur.project, title: plainTitle(cur.title) }, d, L(), settings.notify.ask !== false, settings.notify.buttons !== false), waiting });
      return key;
    }
    if (pushDebounce.recent(a.id, to, "")) return null;
    if (to === "done" && settings.notify.detail === true) {
      // Fertig: KI-Einzeiler (was gemacht wurde, offene Frage); ohne KI oder bei Fehler der Anfang der letzten Antwort
      const i = await session(cur);
      const rev = [...(i?.feed || [])].reverse();
      const reply = (rev.find(f => f.t === "text") as { v: string } | undefined)?.v || "";
      const ask = (rev.find(f => f.t === "user") as { v: string } | undefined)?.v || "";
      const summary = await oneLiner((p, vars) => pushAsk(p, vars, cur.id), cur.project, ask, reply, L());
      await pushHub.notifyAll({ ...basePayload(cur, to, L(), true, reply, summary), waiting });
      return "";
    }
    await pushHub.notifyAll({ ...basePayload(cur, to, L()), waiting });
    return "";
  });
}
hooks.onStatus.push((a, _from, to) => { leadReport(a, to); schedulePush(a, to); });
// Frage erschienen, herdr meldet aber nicht "wartet": ersetzt die geplante "fertig"-Mitteilung
pushHidden = a => schedulePush(a, "blocked");
// Nachricht von einem Plugin angehalten (cache-tax): eigener Zeitgeber statt pushDebounce, sonst verdrängt ein "fertig" im
// selben Moment die Mitteilung. Das "fertig" selbst unterbleibt, weil effStatus den Agent dann als wartend zeigt.
pushHeld = (a, drop) => {
  broadcast({ type: "activity", entry: activity.add({ s: "blocked", pane: a.id, project: a.project, w: "Nachricht angehalten", d: drop.title }) });
  setTimeout(() => {
    const cur = liveStatus(a.id);
    if (!cur || cur.status === "working" || !heldDrops.is(a.id, drop.id) || !shouldNotify("blocked", settings, new Date(), isListed(mutes, cur), projectMuted(cur))) return;
    pushDebounce.cancel(a.id);
    const waiting = waitingCount(shownAgents(), a.id, "blocked");
    void pushHub.notifyAll({ ...heldPayload({ id: cur.id, project: cur.project, title: plainTitle(cur.title) }, drop.title, L()), waiting }).catch(e => console.error("Push:", e));
  }, PUSH_DELAY.blocked ?? 2_500);
};
poller.addEventListener("snapshot", () => heldDrops.keepOnly(new Set(poller.snapshot.agents.map(x => x.id))));
poller.addEventListener("snapshot", () => pushDebounce.forget(new Set(poller.snapshot.agents.map(x => x.id))));
// Leitagent (lead.ts): Werkzeuge des MCP-Servers herdr (LeadApi), Berichte über Teilagents, Entscheidung und Stopp durch dich.
// Starten geht denselben Weg wie start_agent der Fernsteuerung (resolveStart, mcpDeps.start), Texte an Agents aus mcpprompts.ts.
const leadLimit = new NotifyLimit(30, 600_000);
const leadLang = () => L() === "en" ? "en" : "de";
const leadLog = (pane: string, project: string, d: string) => broadcast({ type: "activity", entry: activity.add({ s: "lead", pane, project, w: LABEL.lead, d }) });
// Zustand eines Fensters wie in der App; der Agent muss noch derselbe sein (Ordner wie beim Start), sonst gilt er als weg
const leadAgent = (pane: string | undefined, cwd: string | undefined) => { const a = pane ? agentOf(pane) : undefined; return a && cwd && sameDir(homeOf(a) || "", cwd) ? a : undefined; };
// Aufrufer gilt nur als Leitagent, wenn er im eingetragenen Ordner läuft (neu vergebene Fenster-IDs erben die Rolle nicht)
const leadCheck = (c: { id: string; cwd: string; home?: string }) => { if (!leadAt(leadStore, c.id, homeOf(c) || "")) throw new LeadError(403, "Only a lead agent can do this. The user starts one with the switch Leitung in the new agent dialog."); };
const leadPaneStatus = (pane: string, cwd: string | undefined) => { const a = leadAgent(pane, cwd); return a ? effStatus(a) : undefined; };
// Mitteilungen zu Vorhaben wie die übrigen: Ruhezeit und Stummschaltung von Leitagent und Projekt (to: blocked beim Plan wie eine
// Freigabe, sonst done wie "fertig"); a fehlt, wenn der Leitagent nicht mehr läuft
const leadMayPush = (a: Agent | undefined, project: string, to: Status) => shouldNotify(to, settings, new Date(), !!a && isListed(mutes, a), projectMuted({ project }));
function openMissions() { return leadStore.missions.filter(m => m.state === "open").map(m => publicMission(m, leadPaneStatus)); }
// Nachricht an den Leitagent: arbeitet oder wartet er, in die Warteschlange mit seinem Ordner (eine neu vergebene Fenster-ID
// bekommt sie so nicht), sonst sofort. Läuft er nicht mehr, entfällt sie.
// auto: von selbst (Bericht), sonst nach einer Entscheidung des Nutzers
async function toLead(lead: string, leadCwd: string, msg: string | Marked, auto = false) {
  const a = leadAgent(lead, leadCwd);
  if (!a) return;
  const text = String(msg), meta: SendMeta = { src: "lead", auto, vars: msg instanceof Marked ? msg.vars : undefined };
  if (holdsBack(a) || mcpWaiting(a)) { queue.push(lead, text, undefined, leadCwd, meta); scheduleState(); return; }
  try { await actions.sendPrompt(lead, text, meta); } catch { queue.push(lead, text, undefined, leadCwd, meta); scheduleState(); }
}
// Berichte je Leitagent 30 s sammeln (leadreports.ts), dann mit Fazit, PR und offener Frage in einer Nachricht zustellen
const leadReports = new ReportBuffer((lead, leadCwd, rs) => { void sendLeadReports(lead, leadCwd, rs).catch(e => console.error("Leitagent, Bericht:", e)); });
async function sendLeadReports(lead: string, leadCwd: string, rs: Report[]) {
  if (!leadAgent(lead, leadCwd)) return;
  const f = freshReports(leadStore, lead, rs);
  if (!f.reports.length) return;
  // "fertig" mit offener Frage (effStatus) wartet in Wahrheit auf dich
  const items: ReportItem[] = await reportItems(f.reports, {
    child: r => { const a = leadAgent(r.task.pane, r.task.cwd); return a ? { id: a.id, waiting: mcpWaiting(a) } : undefined; },
    summary: id => mcpDeps.summary(id), question: async id => (await mcpDeps.dialog(id))?.question,
  });
  await toLead(lead, leadCwd, leadReportMarked(leadLang(), items, f.open), true);
  // Zugestellt (oder in der Warteschlange, die bleibt über einen Neustart): nie ein zweites Mal
  saveLead(markDelivered(leadStore, f.reports));
}
// Statuswechsel eines Teilagents: im Vorhaben vermerken, bei fertig oder wartet einen Bericht in den Puffer
function leadReport(a: Agent, to: Status) {
  try {
    const c = childOf(leadStore, a.id);
    // Ordner noch unbekannt (Fenster noch nicht im Stand) oder ein anderer Agent im Fenster: kein Bericht
    if (!c || !c.task.cwd || !sameDir(c.task.cwd, homeOf(a) || "")) return;
    const r = noteStatus(leadStore, a.id, to);
    saveLead(r.store);
    if (r.report) leadReports.add(r.report);
  } catch (e) { console.error("Leitagent:", e); }
}
// Bei jedem gültigen Stand: Ordner frischer Leitagents übernehmen, verschwundene Fenster nachziehen. Verwaiste Vorhaben melden,
// beendete Teilagents berichten. Einmal nach dem Start der App: was während der Pause fertig wurde, kam ohne Statuswechsel.
let leadCaughtUp = false;
function pruneLeads() {
  if (!poller.snapshot.ok) return;
  const now = Date.now(), wins = poller.snapshot.agents.map(a => ({ id: a.id, cwd: homeOf(a) || "" }));
  const r = pruneLead(rehome(leadStore, wins, now, (x, y) => sameDir(canon(x), canon(y))), wins, now);
  saveLead(r.store);
  for (const m of r.orphaned) {
    leadReports.drop(m.lead);
    leadLog(m.lead, m.project, "Leitagent läuft nicht mehr, Vorhaben abgebrochen: " + m.goal.slice(0, 300));
    if (leadMayPush(undefined, m.project, "done")) void pushHub.notifyAll({ title: m.project, body: tr("Leitagent läuft nicht mehr, Vorhaben abgebrochen", L()) + ": " + m.goal.slice(0, 120), pane: "" }).catch(e => console.error("Push:", e));
  }
  for (const x of r.reports) leadReports.add(x);
  if (!leadCaughtUp) {
    leadCaughtUp = true;
    // Vor dem Neustart vermerkt, aber nicht zugestellt
    for (const x of undelivered(leadStore)) leadReports.add(x);
    for (const a of poller.snapshot.agents) if (a.status === "done" || a.status === "blocked") leadReport(a, a.status);
  }
}
// Teilaufgabe n eines Vorschlags prüfen wie start_agent; ohne Art die des Leitagents
function leadTask(rd: Parameters<typeof resolveStart>[0], own: string, t: any, n: number): TaskInput {
  if (!t || typeof t !== "object") throw new LeadError(400, "Task " + n + ": must be an object with project and task");
  if (!String(t.task ?? "").trim()) throw new LeadError(400, "Task " + n + ": task is missing");
  try {
    const r = resolveStart(rd, { ...t, kind: t.kind || own, prompt: t.task });
    return { project: r.project.name, kind: r.kind, task: r.prompt, ...r.opts, ...(r.auto ? { autonomous: true } : {}) };
  } catch (e) { if (e instanceof McpToolError) throw new LeadError(400, "Task " + n + ": " + e.message); throw e; }
}
const leadApi: LeadApi = {
  projects: c => { leadCheck(c); return mcpDeps.projects().filter(p => !p.main && !p.archived).map(p => ({ name: p.name, path: p.path, git: !!p.git, agents: p.agents })); },
  status(c) {
    const lead = leadAt(leadStore, c.id, homeOf(c) || "");
    const m = lead ? openMission(leadStore, c.id) ?? leadStore.missions.filter(x => x.lead === c.id && sameDir(x.leadCwd, homeOf(c) || "")).at(-1) : undefined;
    return { lead, limit: leadStore.limit, mission: m ? { id: m.id, goal: m.goal, state: m.state,
      tasks: publicMission(m, leadPaneStatus).tasks.map(t => ({ id: t.id, project: t.project, kind: pubKind(t.kind), state: t.state, ...(t.agent ? { agent: t.agent } : {}), ...(t.status ? { status: t.status } : {}) })) } : null };
  },
  async propose(c, goal, tasks) {
    leadCheck(c);
    // Projekte, Arten und Optionen einmal lesen, nicht je Teilaufgabe
    const ps = mcpDeps.projects(), kinds = mcpDeps.kinds(), options = mcpDeps.options();
    const own = pubKind(agentOf(c.id)?.kind || "claude");
    const input = tasks.map((t, i) => leadTask({ projects: () => ps, kinds: () => kinds, options: () => options }, own, t, i + 1));
    const r = proposePlan(leadStore, c.id, goal, input, Date.now());
    saveLead(r.store);
    leadLog(c.id, r.mission.project, "Plan vorgeschlagen (" + r.added.length + " Teilaufgaben): " + r.mission.goal.slice(0, 300));
    // Push wie bei einer wartenden Freigabe (planPayload, mit Zahl am App-Symbol), Tipp öffnet den Chat des Leitagents
    const a = agentOf(c.id);
    if (leadMayPush(a, r.mission.project, "blocked"))
      void pushHub.notifyAll({ ...planPayload({ id: c.id, project: r.mission.project, title: plainTitle(a?.title || "") }, r.mission.goal, r.added.length, L()), waiting: waitingCount(shownAgents(), c.id, "blocked") }).catch(e => console.error("Push:", e));
    return { mission: r.mission.id, tasks: r.added.map(t => ({ id: t.id, project: t.project, kind: pubKind(t.kind) })) };
  },
  async start(c, taskId, context) {
    leadCheck(c);
    const cl = claimStart(leadStore, c.id, taskId);
    saveLead(cl.store);
    const { mission, task: t } = cl;
    let r: Awaited<ReturnType<typeof mcpDeps.start>>;
    try {
      const n = poller.snapshot.agents.length, max = mcpMaxAgents();
      if (n >= max) throw new LeadError(409, "Limit reached: " + n + " agents are running, at most " + max + " may run (app setting under Remote control). Wait for a report or ask the user to close an agent.");
      const base = mark({ n: "aufgabe", x: t.task }, ...(context ? ["\n\n", { n: "kontext", x: context }] : []));
      const prompt = t.autonomous ? withSuffix(base, "zusatz autonom", autonomousSuffix(leadLang())) : base;
      r = await mcpDeps.start({ project: t.project, kind: t.kind, prompt: prompt.text, vars: prompt.vars, title: t.title, model: t.model, effort: t.effort, mode: t.mode, branch: t.branch, origin: "lead" });
    } catch (e: any) {
      // Nicht gestartet: die Teilaufgabe bleibt freigegeben und startbar
      saveLead(startFailed(leadStore, mission.id, t.id));
      leadLog(c.id, mission.project, "Teilaufgabe " + t.id + " nicht gestartet: " + String(e?.message || e).slice(0, 300));
      if (e instanceof LeadError || e instanceof ActionError) throw e;
      console.error("Leitagent, Start:", e);
      throw new LeadError(500, "Starting the sub-task failed: " + String(e?.message || e).slice(0, 200));
    }
    // Während des Starts hast du das Vorhaben gestoppt: den neuen Teilagent gleich wieder beenden
    if (leadStore.missions.find(m => m.id === mission.id)?.state !== "open") {
      const a = agentOf(r.id);
      if (a) await endAgentAs(a, { archive: true, force: true }).catch(e => console.error("Leitagent, Stopp:", e?.message || e));
      throw new LeadError(409, "The mission was stopped by the user while " + t.id + " was starting; the sub-agent was ended.");
    }
    // Ordner aus dem Start selbst (Projekt oder Worktree); fehlt er, trägt rehome ihn aus dem Stand nach, sonst endet die Teilaufgabe nach 60 s
    saveLead(noteStarted(leadStore, mission.id, t.id, r.id, r.dir || homeOf(agentOf(r.id)) || "", Date.now()));
    if (t.autonomous) { try { mcpDeps.autonomous(r.id); } catch { saveAuto(setAuto(autoAgents, { id: r.id, project: t.project }, true, Date.now())); } }
    leadLog(c.id, mission.project, startedNote(t.id, pubKind(t.kind), t.project, context));
    return { agent: r.id, task: t.id, project: t.project, ...(r.worktree ? { worktree: r.worktree } : {}), ...(r.warnings?.length ? { warnings: r.warnings } : {}) };
  },
  async message(c, agent, text) {
    leadCheck(c);
    const { mission, task: t } = ownChild(leadStore, c.id, agent);
    const a = leadAgent(t.pane, t.cwd);
    if (!a) throw new LeadError(404, "Sub-agent " + agent + " is not running anymore.");
    if (!text) throw new LeadError(400, "text is missing");
    // Wartet er auf dich, nicht in seine Frage tippen: in die Warteschlange, die folgt nach deiner Antwort
    let res: "sent" | "queued";
    const meta: SendMeta = { src: "lead", auto: true };
    if (mcpWaiting(a)) { queue.push(a.id, text, undefined, homeOf(a), meta); scheduleState(); res = "queued"; }
    else res = await mcpDeps.send(a.id, text, meta);
    leadLog(c.id, mission.project, "Nachricht an " + t.id + (res === "queued" ? " (Warteschlange): " : ": ") + text.slice(0, 300));
    return res;
  },
  async result(c, agent) {
    leadCheck(c);
    // Auch beendete Teilaufgaben (über ihre ID): dann gilt das Fazit aus end_session
    const { task: t } = resultChild(leadStore, c.id, agent);
    const a = t.state === "ended" ? undefined : leadAgent(t.pane, t.cwd);
    if (!a) return { task: t.id, status: "ended", lines: t.summary ? t.summary.split("\n") : [] };
    const s = await mcpDeps.summary(a.id).catch(() => null);
    const status = effStatus(a);
    const q = status === "blocked" ? (await mcpDeps.dialog(a.id).catch(() => null))?.question : undefined;
    return { task: t.id, status, lines: s?.lines ?? [], ...(s?.pr_url ? { pr: s.pr_url } : {}), ...(q ? { question: q } : {}) };
  },
  async stop(c, agent) {
    leadCheck(c);
    const { mission, task: t } = ownChild(leadStore, c.id, agent);
    const a = leadAgent(t.pane, t.cwd);
    if (!a) throw new LeadError(404, "Sub-agent " + agent + " is not running anymore.");
    // Erst nach dem Beenden vermerken: sofort "beendet", ohne Bericht (stoppedByLead). Scheitert es, bleibt alles, wie es war;
    // stürzt die App mitten im Stopp ab, meldet pruneLeads das verschwundene Fenster wie sonst als "beendet".
    await mcpDeps.stop(a.id, { archive: true, force: true });
    saveLead(stoppedByLead(leadStore, mission.id, t.id, t));
    leadLog(c.id, mission.project, "Teilagent " + t.id + " beendet (" + t.project + ")");
  },
  async finish(c, summary) {
    leadCheck(c);
    const r = finishPlan(leadStore, c.id, summary);
    saveLead(r.store);
    leadReports.drop(c.id);
    leadLog(c.id, r.mission.project, "Vorhaben abgeschlossen: " + (r.mission.summary || "").slice(0, 600));
    if (leadMayPush(agentOf(c.id), r.mission.project, "done")) void pushHub.notifyAll({ title: r.mission.project + ": " + tr("Vorhaben abgeschlossen", L()), body: (r.mission.summary || "").slice(0, 300), pane: c.id }).catch(e => console.error("Push:", e));
  },
};
// Oberfläche (routes/missions.ts): Plan entscheiden, alles stoppen, Limit je Vorhaben
const missionsDeps = {
  list: () => ({ limit: leadStore.limit, limits: LEAD_LIMITS, missions: openMissions() }),
  async decide(id: string, approve: string[], note: string, shown?: string[]) {
    const r = decidePlan(leadStore, id, approve, shown);
    saveLead(r.store);
    leadLog(r.mission.lead, r.mission.project, "Plan entschieden: " + (r.approved.length ? "freigegeben " + r.approved.map(t => t.id).join(", ") : "nichts freigegeben") +
      (r.dropped.length ? ", abgelehnt " + r.dropped.map(t => t.id).join(", ") : "") + (note ? "\n\n" + note : ""));
    await toLead(r.mission.lead, r.mission.leadCwd, leadDecisionMarked(leadLang(), r.approved, r.dropped, note));
  },
  // Alle Teilagents archiviert beenden (wie stop_agent mit archive und force); scheitert einer, kommen die anderen trotzdem dran.
  // Nur offene Vorhaben (stopMission), sonst trügen die Teilaufgaben womöglich längst neu vergebene Fenster-IDs
  async stop(id: string) {
    const r = stopMission(leadStore, id);
    saveLead(r.store);
    leadReports.drop(r.mission.lead);
    const kids = r.mission.tasks.map(t => t.pane && r.panes.includes(t.pane) ? leadAgent(t.pane, t.cwd) : undefined).filter((a): a is Agent => !!a);
    for (const f of await endAll(kids, a => endAgentAs(a, { archive: true, force: true }))) console.error("Leitagent, Stopp:", f.item.project, f.error);
    await poller.tick().catch(() => {});
    leadLog(r.mission.lead, r.mission.project, "Vorhaben gestoppt: " + r.panes.length + " Teilagents beendet");
    await toLead(r.mission.lead, r.mission.leadCwd, leadStoppedText(leadLang()));
    scheduleState();
  },
  setLimit: (n: number) => { saveLead(setLeadLimit(leadStore, n)); leadLog("", "", "Teilagents je Vorhaben: " + n); },
};
// Agent-Schnittstelle und Push erst hier: sie brauchen pushHub
agentRoute = agentApiRoutes({ poller, settings: () => settings, pushHub, activity, limit: agentNotifyLimit, backlog, backlogLimit, projectOf: projectOfDir, end: requestEnd, lead: leadApi, leadLimit, handover });
extraRoutes.push(backlogRoutes({ backlog }));
extraRoutes.push(handoverRoutes({ handover, check: pointCheck }));
extraRoutes.push(missionsRoutes(missionsDeps));
extraRoutes.push(pushRoutes({ vapidKey, pushHub, settings: () => settings, lang: L }));

// Hänger-Wächter und Budget je Agent (waechter.ts): alle 15 s ein Blick auf die arbeitenden Agents
const claudeCost = async (a: Agent): Promise<number | null> => {
  const tp = a.kind === "claude" ? claudeFile(a) : null;
  if (!tp) return null;
  return (await sessionUsage(tp, tp.replace(/\.jsonl$/, "") + "/subagents")).cost;
};
waechter = new Waechter({
  agents: () => poller.snapshot.agents, screen: readVisible, logMtime: mtimeOf, cost: claudeCost,
  dialogOpen: async a => maybeBlocked.has(a.id) || !!(await actions.dialog(a.id).catch(() => null)),
  keys: (id, k) => actions.sendKeys(id, k), prompt: (id, t) => actions.sendPrompt(id, t, { src: "waechter", auto: true }),
  notify: p => pushHub.notifyAll(p).catch(e => console.error("Push:", e)),
  settings: () => settings, muted: a => isListed(mutes, a) || projectMuted(a), lang: L,
  mayAsk: a => shouldNotify("blocked", settings, new Date(), false, projectMuted(a)),
  changed: pane => { scheduleState(); if (pane) broadcast({ type: "feed", pane }); },
  log: (a, w) => broadcast({ type: "activity", entry: activity.add({ s: "end", pane: a.id, project: a.project, w, d: a.title }) }),
});
setInterval(() => { void waechter.tick().catch(e => console.error("Wächter:", e)); }, 15_000);
// Budget-Warnung je Agent (weekshare.ts): geschätzter Anteil einer Sitzung am Wochenlimit, Push ab der Schwelle der Einstellungen
const weekShare = new WeekShare({
  agents: () => poller.snapshot.agents, usage: kind => usageFor(kind, USAGE_SRC),
  acct: kind => kind === "codex" ? codexUsageAcct : claudeUsageAcct, cost: claudeCost,
  threshold: () => weekWarnOf(settings), quiet: a => quietNow(settings, new Date(), isListed(mutes, a) || projectMuted(a)),
  notify: p => pushHub.notifyAll(p).catch(e => console.error("Push:", e)), lang: L,
  log: (a, w) => broadcast({ type: "activity", entry: activity.add({ s: "end", pane: a.id, project: a.project, w, d: a.title }) }),
});
setInterval(() => { void weekShare.tick().catch(e => console.error("Wochenanteil:", e)); }, 30_000);
extraRoutes.push(budgetRoutes({ agentOf, waechter, cost: claudeCost }));

// Tagesrückblick (dayreport.ts): laufende und beendete Agents des Tages, je Agent ein kurzer Aufruf der Hintergrund-KI.
// Der Schalter "E-Mail für Aufträge" gilt hier nicht, der eigene Kanal reicht; Telegram aus heißt auch hier aus.
let daySettings = cleanDayReport(readJson("day-report.json", {}));
const dayReady = (c: Channel) => c === "push" || (c === "telegram" ? jobs.appTelegram() && !!telegramToken(STATE_DIR) && !!telegramOf(STATE_DIR)?.chat : c === "whatsapp" ? FEATURES.whatsapp && !!wa.targets.def : smtpReady());
// Gruppen zur Auswahl in den Einstellungen; on: Schalter Telegram unter Funktionen
const tgView = () => ({ on: jobs.appTelegram(), groups: telegramGroups(STATE_DIR), def: telegramOf(STATE_DIR)?.chat || "" });
// Dasselbe für WhatsApp; groups sind die freigeschalteten Ziele, auch einzelne Chats
const waView = () => ({ on: FEATURES.whatsapp, groups: FEATURES.whatsapp ? wa.targets.list : [], def: wa.targets.def });
const waSettings = () => { const { groups, def, on } = waView(); return { on, groups, chat: def, sys: wa.targets.sys }; };
const daySender = () => loadSmtp(STATE_DIR)?.from || "";
// Verlauf ohne den Zwischenspeicher der laufenden Agents: beendete haben kein Fenster mehr
async function dayChat(a: Agent): Promise<SumMsg[]> {
  const file = !a.kind || a.kind === "claude" ? claudeFile(a) : null;
  const i = !a.sessionId ? null : a.kind && a.kind !== "claude" ? await readAgentLog(a.kind, a.sessionId, a.cwd) : file ? await readSessionFile(file) : null;
  return (i?.feed || []).filter((x: any) => x.t === "user" || x.t === "text")
    .map((x: any) => ({ role: x.t === "user" ? "user" as const : "assistant" as const, text: String(x.v || ""), ...(x.at ? { at: new Date(x.at).toISOString() } : {}) }));
}
function daySources(): DaySource[] {
  const project = (dir: string, name: string) => { try { return projectOfDir(dir) || name; } catch { return name; } };
  const source = (a: Agent, status: string, last: number): DaySource => ({ session: a.sessionId, project: project(homeOf(a) || a.cwd, a.project), kind: a.kind || "claude", title: plainTitle(a.title), status, last, msgs: () => dayChat(a) });
  return [
    ...poller.snapshot.agents.map(a => source(a, mcpWaiting(a) ? "blocked" : a.status, mtimeOf(a) || a.since)),
    ...ended.map(e => source({ ...e, id: "", ws: "", tab: "", status: "idle" } as unknown as Agent, "ended", e.lastActive ?? e.endedAt)),
  ];
}
const dayReporter = new DayReporter({
  settings: () => daySettings, state: readJson<DayState>("day-report-last.json", { handled: 0 }), save: s => writeJson("day-report-last.json", s),
  hold: () => updateBusy || !poller.snapshot.ok,
  async build(from, to, now) {
    await costIndex.refresh();
    const u = costIndex.usage({ since: from, until: to - 1 });
    return buildDayReport({
      sources: daySources(), from, to, now, lang: L(),
      costs: { total: u.total.cost, bySession: new Map(u.bySession.map(s => [s.session, s.cost])),
        tokens: async sid => { const path = codexPath(sid), t = path ? await codexTokens(path, from, to - 1) : null; return t ? t.in + t.out + t.cr : null; } },
      ask: summaryAsk({ src: "brief" }) ? (s, system, user, vars) => summaryAsk({ src: "brief", auto: true, project: s.project, title: s.title, session: s.session })!(system, user, vars) : null,
    });
  },
  send: {
    async push(r) {
      if (!pushHub.count()) throw new Error("Kein Gerät für Push angemeldet");
      await pushHub.notifyAll({ ...dayPush(r, L()), pane: "", tag: "dayreport", view: "dayreport" });
    },
    async telegram(r) {
      const token = telegramToken(STATE_DIR), chat = daySettings.tgChat || telegramOf(STATE_DIR)?.chat;
      if (!dayReady("telegram") || !token || !chat) throw new Error("Telegram ist nicht eingerichtet");
      await sendTelegram(token, chat, dayText(r, L(), true));
    },
    whatsapp: r => sendWhatsapp(daySettings.waChat, dayText(r, L(), true)),
    async email(r) {
      const smtp = loadSmtp(STATE_DIR);
      if (!smtp || !dayReady("email")) throw new Error("Kein Mailserver eingerichtet");
      await sendMail(smtp, smtpPass(STATE_DIR), addresses(daySettings.email || smtp.from), appName() + ": " + dayTitle(r, L()), dayText(r, L(), false), undefined, appName());
    },
  },
});
function dayView() {
  const { report, sent, error } = dayReporter.state;
  return {
    ...daySettings, ready: { push: pushHub.count() > 0, telegram: dayReady("telegram"), whatsapp: dayReady("whatsapp"), email: dayReady("email") }, sender: daySender(), tg: tgView(), wa: waView(), running: dayReporter.running,
    last: report || error ? { at: report?.at ?? null, day: report?.day ?? null, agents: report?.agents.length ?? 0, text: report?.agents.length ? dayText(report, L(), true) : "", sent: sent || [], error: error || "" } : null,
  };
}
setInterval(() => { void dayReporter.tick().catch(e => console.error("Tagesrückblick:", e)); }, 30_000);

// Speicherplatz-Warnung (diskalert.ts), Kanäle wie beim Tagesrückblick
let diskAlert = cleanDiskAlert(readJson("disk-alert.json", {}));
const diskAlarm = new DiskAlarm({
  settings: () => diskAlert, state: cleanDiskState(readJson("disk-alert-state.json", {})), save: s => writeJson("disk-alert-state.json", s), disk: rootDisk, now: () => Date.now(), lang: L,
  log: m => { broadcast({ type: "activity", entry: activity.add({ s: "notify", pane: "", project: "", w: m.title, d: m.body }) }); },
  send: {
    async push(m) {
      if (!pushHub.count()) throw new Error("Kein Gerät für Push angemeldet");
      await pushHub.notifyAll({ ...m, pane: "", tag: "disk" });
    },
    async telegram(m) {
      const token = telegramToken(STATE_DIR), chat = diskAlert.tgChat || telegramOf(STATE_DIR)?.chat;
      if (!dayReady("telegram") || !token || !chat) throw new Error("Telegram ist nicht eingerichtet");
      await sendTelegram(token, chat, m.title + "\n" + m.body);
    },
    whatsapp: m => sendWhatsapp(diskAlert.waChat, m.title + "\n" + m.body),
    async email(m) {
      const smtp = loadSmtp(STATE_DIR);
      if (!smtp || !dayReady("email")) throw new Error("Kein Mailserver eingerichtet");
      await sendMail(smtp, smtpPass(STATE_DIR), addresses(diskAlert.email || smtp.from), appName() + ": " + m.title, m.body, undefined, appName());
    },
  },
});
const diskAlertApi = diskAlertRoutes({
  alarm: diskAlarm, settings: () => diskAlert, save: s => { writeJson("disk-alert.json", s); diskAlert = s; }, disk: rootDisk,
  ready: dayReady, devices: () => pushHub.count(), sender: daySender, tg: tgView, wa: waView,
});
setInterval(() => { void diskAlarm.tick().catch(e => console.error("Speicherplatz-Warnung:", e?.message || e)); }, 15_000);

// PR-Wächter (prwatch.ts): hängende eigene Pull Requests und rote Hauptbranches in allen Repos des GitHub-Kontos.
// Kanäle wie beim Tagesrückblick.
let prWatchSettings = cleanPrWatch(readJson("pr-watch.json", {}));
// Wer davon diesen Kanal hat und die Bedingung erfüllt
type ChSettings = { on: boolean; channels: Channel[]; tgChat: string; waChat: string };
type ChUser = "prwatch" | "dayreport" | "disk";
function chUser(ch: Channel, ok: (s: ChSettings) => boolean): ChUser | null {
  const uses = (s: ChSettings) => s.channels.includes(ch) && ok(s);
  return uses(prWatchSettings) ? "prwatch" : uses(daySettings) ? "dayreport" : uses(diskAlert) ? "disk" : null;
}
const CH_GROUP: Record<ChUser, string> = { prwatch: "Der PR-Wächter schickt noch in diese Gruppe, erst dort umstellen", dayreport: "Der Tagesrückblick schickt noch in diese Gruppe, erst dort umstellen", disk: "Die Speicherplatz-Warnung geht noch in diese Gruppe, erst dort umstellen" };
// WhatsApp geht wie Telegram erst aus, wenn nichts mehr darüber schickt
function waBlock(): string | null {
  if (jobs.whatsappJobs().length) return "WhatsApp ist noch in Aufträgen an, erst dort ausschalten";
  const by = chUser("whatsapp", s => s.on);
  return by && { prwatch: "Der PR-Wächter schickt noch per WhatsApp, erst dort ausschalten", dayreport: "Der Tagesrückblick schickt noch per WhatsApp, erst dort ausschalten", disk: "Die Speicherplatz-Warnung geht noch per WhatsApp, erst dort ausschalten" }[by];
}
const prWatcher = new PrWatcher({
  settings: () => prWatchSettings, state: readJson<PrWatchState>("pr-watch-state.json", { seen: {} }), save: s => writeJson("pr-watch-state.json", s),
  load: () => openPrs(exec), mains: skip => mainRuns(exec, skip), repair: (p, r) => repairPr(exec, p, r),
  async agent(p, r) {
    if (!fixable(p)) return "none";
    const project = await projectFor(exec, PROJECTS_ROOT, listRepos(PROJECTS_ROOT), p.repo);
    if (!project) return "none";
    if (!poller.snapshot.ok) return "wait";
    await noteWork();
    if (mustWait(p, project, poller.snapshot.agents, agentWork, mcpMaxAgents())) return "wait";
    const kinds = FEATURES.kinds || [], kind = areaDefault("agent", { engines: kinds })?.engine || kinds[0];
    if (!kind) return "none";
    return async () => {
      const started = await startNewAgent({ agent: kind, project, mode: kind === "claude" ? "auto" : undefined, prompt: fixPrompt(p, r, L()), name: p.main ? (L() === "en" ? "Fix CI on " + p.base : "CI auf " + p.base + " reparieren") : L() === "en" ? "Fix PR #" + p.number : "PR #" + p.number + " reparieren", worktree: fixBranch(p) }, false, { src: "waechter", auto: true });
      scheduleState();
      return { pane: started.pane, dir: started.dir };
    };
  },
  changed: () => broadcast({ type: "prwatch" }),
  ready: () => !!FEATURES.gh && !updateBusy, quiet: () => inQuiet(settings, new Date()),
  send: {
    async push(l) {
      if (!pushHub.count()) throw new Error("Kein Gerät für Push angemeldet");
      await pushHub.notifyAll({ ...watchPush(l, L()), pane: "", tag: "prwatch", view: "prwatch" });
    },
    async telegram(l) {
      const token = telegramToken(STATE_DIR), chat = prWatchSettings.tgChat || telegramOf(STATE_DIR)?.chat;
      if (!dayReady("telegram") || !token || !chat) throw new Error("Telegram ist nicht eingerichtet");
      await sendTelegram(token, chat, watchText(l, L(), true));
    },
    whatsapp: l => sendWhatsapp(prWatchSettings.waChat, watchText(l, L(), true)),
    async email(l) {
      const smtp = loadSmtp(STATE_DIR);
      if (!smtp || !dayReady("email")) throw new Error("Kein Mailserver eingerichtet");
      await sendMail(smtp, smtpPass(STATE_DIR), addresses(prWatchSettings.email || smtp.from), appName() + ": " + watchTitle(l, L()), watchText(l, L(), false), undefined, appName());
    },
  },
});
const prWatchApi = prWatchRoutes({
  watcher: prWatcher, settings: () => prWatchSettings, save: s => { prWatchSettings = s; writeJson("pr-watch.json", s); },
  gh: () => !!FEATURES.gh, ready: dayReady, devices: () => pushHub.count(), sender: daySender, lang: L, quiet: () => inQuiet(settings, new Date()), tg: tgView, wa: waView,
});
setInterval(() => { void prWatcher.tick().catch(e => console.error("PR-Wächter:", e?.message || e)); }, 30_000);

// Offene Fehlermeldungen dieser App (bugs.ts): nur beim Betreiber, der HERDR_POCKET_REPORTS_REPO setzt
const REPORTS_REPO = reportsRepo(process.env.HERDR_POCKET_REPORTS_REPO);
if (REPORTS_REPO) {
  const b = bugs = new Bugs({
    exec, reports: REPORTS_REPO, code: POCKET_REPO, state: readJson<BugState>("bugs.json", {}), save: s => writeJson("bugs.json", s), lang: L,
    changed: () => { broadcast({ type: "bugs" }); scheduleState(); },
    live: w => poller.snapshot.agents.some(a => a.id === w.pane && (a.home || a.cwd) === w.dir),
    async start(o) {
      const kinds = FEATURES.kinds || [], kind = areaDefault("agent", { engines: kinds })?.engine || kinds[0];
      if (!kind) throw new BugError(409, "Kein Agent eingerichtet");
      const project = await projectFor(exec, PROJECTS_ROOT, listRepos(PROJECTS_ROOT), POCKET_REPO);
      if (!project) throw new BugError(409, "Kein Projektordner zu diesem Repository gefunden");
      // Ohne Modus: der Agent fragt wie üblich nach, denn die Meldung kann von Fremden kommen
      const r = await startNewAgent({ agent: kind, project, prompt: o.prompt, name: o.name, worktree: o.branch }, false, { src: "report" });
      return { pane: r.pane, dir: r.dir };
    },
  });
  extraRoutes.push(bugRoutes(b));
  const load = () => { void b.refresh(); };
  setTimeout(load, 5000); setInterval(load, 5 * 60_000);
}

// Eingehende Webhooks (webhooks.ts): ein Ausfall startet einen Agent, sein Ergebnis kommt als Push mit Fazit (mcpwatch.ts).
// Der Wächter über seine Werkzeuge hängt an jedem Start, auch beim Fortsetzen (webhookfiles.ts).
let webhookList = cleanWebhooks(readJson("webhooks.json", []));
const hookGuards = new GuardFiles(join(STATE_DIR, "webhook-guard"), () => ensureLauncher({ home: homedir(), appRoot: APP_ROOT, bun: process.execPath, docker: !!DOCKER }, GUARD),
  () => { const f = classicTuiSettings(STATE_DIR); return f ? JSON.parse(readFileSync(f, "utf8")) : {}; },
  join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode"));
const hookAgent = (r: HookRun) => poller.snapshot.agents.find(a => a.id === r.pane && canon(homeOf(a) || "") === r.dir);
const hookWatch = (pane: string, project: string) => saveWatches(addWatch(mcpWatches, { pane, project, at: Date.now() }));
const hookProtection = (engine: string) => protectionOf(engine, !!CODEX_CONTAINER);
const webhooks = new Webhooks({
  hooks: () => webhookList, state: cleanState(readJson<Partial<HookState>>("webhook-state.json", {})), save: s => writeJson("webhook-state.json", s),
  async start(h, run, prompt, title) {
    const s = await startNewAgent({ agent: h.engine, project: h.project, model: h.model || undefined, effort: h.effort || undefined, mode: h.mode || undefined, costLimit: h.costLimit ?? undefined, prompt: prompt.text, name: title },
      false, { src: "webhook", auto: true, vars: prompt.vars }, true, pane => webhooks.opened(pane, run));
    hookWatch(s.pane, h.project); scheduleState();
    return { pane: s.pane, dir: canon(s.dir) };
  },
  async send(run, msg) {
    const a = hookAgent(run);
    if (!a) return false;
    const meta: SendMeta = { src: "webhook", auto: true, vars: msg.vars }, later = () => { queue.push(a.id, msg.text, undefined, homeOf(a), meta); };
    hookWatch(a.id, a.project);
    if (holdsBack(a) || mcpWaiting(a)) later(); else try { await actions.sendPrompt(a.id, msg.text, meta); } catch { later(); }
    scheduleState();
    return true;
  },
  // Gleich nach dem Start meldet herdr noch "bereit", bis der Auftrag läuft: so lange zählt er als beschäftigt
  live(run) { const a = hookAgent(run); return !a ? (Date.now() - run.at < 30_000 ? "busy" : "gone") : ["working", "blocked"].includes(effStatus(a)) || Date.now() - run.at < 30_000 ? "busy" : "idle"; },
  guard: r => hookGuards.write(r), restarts: r => hookGuards.restarts(r), resolve: h => resolveAgent(h, hookChecks),
  ready: () => poller.snapshot.ok && !updateBusy, full: () => poller.snapshot.agents.length >= mcpMaxAgents(),
  notify(title, body) {
    if (inQuiet(settings, new Date()) && settings.quietAll === true) return;
    void pushHub.notifyAll({ title, body, pane: "", tag: "webhook" }).catch(e => console.error("Push:", e));
  },
  lang: L, changed: () => broadcast({ type: "webhooks" }),
});
hookGuards.clean(new Set(webhooks.state.runs.map(r => r.id)));
actions.newPane = pane => webhooks.opened(pane);
actions.guardArgs = (pane, kind, args) => { const r = webhooks.forStart(pane, args); return r ? hookGuards.args(r, kind, args) : args; };
poller.addEventListener("snapshot", () => { if (poller.snapshot.ok && webhooks.state.runs.length) webhooks.seen(poller.snapshot.agents.map(a => ({ id: a.id, sessionId: a.sessionId, cwd: canon(homeOf(a) || a.cwd) }))); });
const hookChecks: HookChecks = {
  projects: () => listProjects().projects, engines: jobEngines, protection: hookProtection,
  // Wie im Dialog "Neuer Agent" (firstKind)
  standard: () => defaultForArea(modelCatalogs(), settings.modelDefaults, "agent", { engines: jobEngines() })?.engine || jobEngines()[0] || "",
  // Leer heißt Standardmodell (Einstellungen, Modelle je Zweck), sonst muss es der Katalog des Agents kennen
  model(engine, model, effort) {
    const cat = catalogOf(modelCatalogs(), engine), known = (id?: string | null) => cat?.models.find(x => x.id === id);
    if (model && cat?.models.length && !known(model)) return "Unbekanntes Modell";
    // Ohne eigenes Modell zählen die Stufen des Standardmodells, mit dem der Agent dann startet
    const m = known(model || agentPick(engine).model || cat?.model);
    if (effort && m && !m.efforts.includes(effort)) return "Unbekannter Effort";
    return /^[\w.:/@-]{0,120}$/.test(model) && /^[\w-]{0,30}$/.test(effort) ? { model, effort } : "Unbekanntes Modell";
  },
  modes: engine => engine === "claude" ? ["auto", "default", "acceptEdits", "plan"] : [],   // opencode läuft im Profil des Webhooks
};
const saveHooks = (l: Webhook[]) => { webhookList = l; writeJson("webhooks.json", l); broadcast({ type: "webhooks" }); };
hookIntake = webhookIntake({ hooks: webhooks, list: () => webhookList });
extraRoutes.push(webhookRoutes({ hooks: webhooks, list: () => webhookList, save: saveHooks, checks: hookChecks, lang: L, origin: () => ORIGIN, live: r => webhooks.live(r), devices: () => pushHub.count() }));
setInterval(() => { void webhooks.tick().catch(e => console.error("Webhooks:", e?.message || e)); }, 5_000);

// Nächtliches Aufräumen (nightclean.ts): alte Worktrees und Branches beendeter Agents, deren PR gemergt oder geschlossen ist.
// Wer woran gearbeitet hat, merkt sich die App alle 5 Minuten in agent-work.json (Arbeitsordner und gepushte Branches).
let agentWork: AgentRef[] = cleanRefs(readJson("agent-work.json", []));
async function noteWork() {
  if (!poller.snapshot.ok) return;
  const items = await Promise.all(poller.snapshot.agents.map(async a => {
    const s = await session(a).catch(() => null);
    const pushed = await pushedBranches(exec, pushTargets([...(s?.pushes ?? []), ...feedPushes(s?.feed ?? [])]), homedir()).catch(() => []);
    return { key: a.sessionId || a.id, dirs: [s?.workDir || "", a.cwd, a.home || ""].filter(Boolean).map(canon), branches: pushed.map(x => x.branch) };
  }));
  const seen = await seenWork(exec, items, Date.now());
  if (seen.length) { agentWork = mergeRefs(agentWork, seen, Date.now()); writeJson("agent-work.json", agentWork); }
}
const noteWorkSoon = () => { void noteWork().catch(e => console.error("Agent-Branches merken:", e?.message || e)); };
setTimeout(noteWorkSoon, 30_000); setInterval(noteWorkSoon, 5 * 60_000);
// Arbeitsordner aller Prozesse: schützt auch Agents und Dev-Server, die außerhalb von herdr in einem Worktree laufen
function procCwds(): string[] {
  try { return readdirSync("/proc").filter(n => /^\d+$/.test(n)).map(n => procCwd(Number(n)) || "").filter(Boolean); } catch { return []; }
}
const nightCfg = () => nightCfgOf(readJson("nightclean.json", {}));
const nightState = () => nightStateOf(readJson("nightclean-state.json", {}));
const nightClean = new NightClean({
  cfg: nightCfg, state: nightState, save: s => writeJson("nightclean-state.json", s), now: () => Date.now(), lang: L,
  ready: () => poller.snapshot.ok && !!FEATURES.gh && !updateBusy, quiet: () => inQuiet(settings, new Date()),
  run: async ({ dry, minDays }) => {
    await noteWork();
    const r = await runClean({
      exec, root: () => PROJECTS_ROOT, roots: () => [ROOT_RAW, projectsReal()], canon,
      busy: async () => {
        const work = await Promise.all(poller.snapshot.agents.map(async a => (await session(a).catch(() => null))?.workDir || ""));
        return poller.snapshot.ok ? [...busyPaths(), ...[...work, ...procCwds()].filter(Boolean).map(canon)] : null;
      },
      live: () => new Set([...poller.snapshot.agents.flatMap(a => [a.id, a.sessionId || ""]), ...sleeping.map(x => x.sessionId)].filter(Boolean)),
      refs: () => [...agentWork, ...wts.map(e => ({ main: e.main, branch: e.branch, dir: e.dir, at: Math.max(e.at, e.freeSince || 0), by: [] }))],
      ended: () => ended.map(e => ({ dir: canon(e.home || e.cwd), at: e.endedAt })),
      removed: dir => { const e = wts.find(x => x.dir === dir && !x.removedAt); if (e) { e.removedAt = Date.now(); e.blocked = null; saveWts(); } },
    }, { dry, minDays, now: Date.now() });
    for (const x of r.gone) if (!dry) console.log("Nächtliches Aufräumen: " + x.repo + " " + x.branch + " (PR #" + x.pr + ")" + (x.dir ? ", " + x.dir : ""));
    for (const e of r.errors) console.error("Nächtliches Aufräumen: " + (e.repo ? e.repo + ": " : "") + e.error);
    return r;
  },
  notify: async p => {
    broadcast({ type: "activity", entry: activity.add({ s: "end", pane: "", project: "", w: LABEL.nightClean, d: p.body }) });
    await pushHub.notifyAll({ ...p, pane: "", tag: "nightclean" }).catch(e => console.error("Push:", e));
  },
  changed: () => scheduleState(),
});
setInterval(() => { void nightClean.tick().catch(e => console.error("Nächtliches Aufräumen:", e?.message || e)); }, 30_000);
const nightApi = nightRoutes({ night: nightClean, cfg: nightCfg, saveCfg: c => writeJson("nightclean.json", c), state: nightState, gh: () => !!FEATURES.gh, ok: () => poller.snapshot.ok });

poller.start(1000);
console.log(`herdr App lauscht auf http://${HOST}:${PORT}${DEV ? " (DEV, ohne Access-Prüfung)" : ""}`);
