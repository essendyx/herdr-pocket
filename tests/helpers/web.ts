// Gemeinsame Hilfen der Web-Tests (tests/web-*.test.ts): gefälschter Server mit kleiner API, FakeWS, boot() lädt
// die Seite mit allen Skripten aus index.html, dazu Testdaten und kleine Werkzeuge. Jede Testdatei ruft useWebServer().
import { claudeCatalog, withEfforts } from "../../server/models.ts";
import { feedPage } from "../../server/feedcache.ts";
import { expect, beforeAll, afterAll } from "bun:test";
import { Window } from "happy-dom";
import { join } from "path";

// Was Tests umstellen (Antworten der Attrappe, Schalter): Felder eines Objekts, weil ein Import nicht zuweisbar ist
export const fake: Record<string, any> = {};

// Gefälschter Server: liefert web/ und eine kleine API
export const WEB = join(import.meta.dir, "../../web");
export const calls: { m: string; p: string; body: any }[] = [];
export const DIALOG = { hash: "abcdef0123456789", title: "Bash command", question: "Do you want to proceed?", detail: "echo hi", options: ["Yes", "Yes, always", "No"], deny: 3 };
export const STATE = {
  ok: true,
  spaces: [{ id: "w1", label: "Main", number: 1 }],
  shells: [{ id: "w1:p5", ws: "w1", cwd: "/home/alex/src/ideen", title: "" }],
  agents: [
    { id: "w1:p1", ws: "w1", tab: "w1:t1", project: "smarthome", cwd: "/home/alex/src/smarthome", title: "Firmware-Update", status: "blocked", sessionId: "s1", since: Date.now(), lastActive: Date.now(), dialog: DIALOG, ctx: 38, model: "claude-opus-5-5", effort: "high", mode: "default", plan: [], subs: 0, queue: [], hasHistory: true },
    { id: "w1:p2", ws: "w1", tab: "w1:t2", project: "idlegame", cwd: "/home/alex/src/idlegame", title: "Prio 1", status: "working", sessionId: "s2", since: Date.now(), lastActive: Date.now(), dialog: null, ctx: 71, model: "claude-sonnet-5-5", effort: "medium", mode: "auto", plan: [["A", "done"], ["B", "run"]], subs: 1, usage: { in: 2260, out: 818419, cr: 239602848, cw: 2098465, cost: 80.2276, msgs: 982, subMsgs: 30, models: [{ model: "claude-opus-5-5", in: 2250, out: 815461, cr: 239474363, cw: 2060333, cost: 80.22 }, { model: "claude-haiku-5-5", in: 10, out: 2958, cr: 128485, cw: 38132, cost: 0.0075 }] }, queue: [], hasHistory: true },
  ],
};
export const VOICE = { baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3-turbo", language: "de", keyHint: "gsk_…1234", keySource: "dienst" };
export const BSTAT = { container: { state: "running", since: "2026-11-23T03:00:40Z" }, cdp: { ok: true, browser: "Chrome/158.0.1" } };
export const CODEX_MODELS = { model: "gpt-6-luna", effort: null, models: [
  { slug: "gpt-6.2-sol", name: "GPT-6.2-Sol", desc: "Am stärksten", efforts: ["low", "medium", "high", "xhigh", "ultra"], effort: "low" },
  { slug: "gpt-6-luna", name: "GPT-6-Luna", desc: "Schnell und günstig", efforts: ["low", "medium", "high"], effort: "medium" },
] };
export let srv: any;
fake.pvPing = true;
fake.SNIPS = [];
fake.ACT = [];
fake.runsentMock = {};
fake.PRT = { allowed: false };
fake.UPD = { available: true, blocker: null, busy: false, branch: "main", current: "aaaaaaa1111", latest: "bbbbbbb2222", behind: 2, ahead: 0, dirty: false, ci: "ok", ciUrl: "https://github.com/x/y/commit/b", checkedAt: Date.now(), commits: [{ sha: "bbbbbbb2222", at: 0, subject: "Neue Funktion" }, { sha: "ccccccc3333", at: 0, subject: "Fehler behoben" }] };
export const FEAT = { features: { kinds: ["claude"], localModel: "", telegram: true, mail: false, search: true, gh: true, browser: true }, avail: { claude: true, codex: false, opencode: true, rg: true, gh: true, browser: false, mailMcp: false }, answers: { state: "aus", agents: { claude: "aus", opencode: "aus" } }, usage: "fremd", tips: false };   // was der Server als gesendet kennt (geräteübergreifend)
function startServer() {
  srv = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(req) {
      const u = new URL(req.url);
      // Eigener Vorschau-Host im Test: localhost statt 127.0.0.1 (anderer Origin)
      if (u.pathname === "/__herdr/ping") return fake.pvPing ? new Response(null, { status: 204, headers: { "access-control-allow-origin": req.headers.get("origin") || "", "access-control-allow-credentials": "true" } }) : new Response("Access", { status: 401 });
      // Persönlicher Assistent: fake.ASST(Methode, Pfad, Inhalt) antwortet
      if (u.pathname.startsWith("/assistant/api/")) {
        const body = req.method === "GET" ? null : await req.json().catch(() => null), p = decodeURIComponent(u.pathname.slice("/assistant/api".length));
        calls.push({ m: req.method, p: "/assistant/api" + p, body });
        try { return Response.json(fake.ASST(req.method, p, body)); } catch (e: any) { return Response.json({ error: e.message }, { status: 400 }); }
      }
      if (!u.pathname.startsWith("/api/")) {
        const f = Bun.file(join(WEB, u.pathname === "/" ? "index.html" : u.pathname));
        return (await f.exists()) ? new Response(f) : new Response("x", { status: 404 });
      }
      if (fake.authRedirect) return new Response(null, { status: 302, headers: { location: "https://myteam.cloudflareaccess.com/cdn-cgi/access/login/x" } });
      const body = req.method === "GET" ? null : await req.json().catch(() => null);
      calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body });
      const J = (d: any) => Response.json(d);
      // Beliebigen Aufruf scheitern lassen oder verzögern: fake.FAIL["GET /api/x"] = Meldung, fake.DELAY["POST /api/x"] = ms
      const route = req.method + " " + decodeURIComponent(u.pathname);
      if (fake.DELAY?.[route]) await new Promise(r => setTimeout(r, fake.DELAY[route]));
      if (fake.FAIL?.[route]) return Response.json({ error: fake.FAIL[route] }, { status: 500 });
      if (u.pathname.startsWith("/api/setup")) { const r = setupApi(req.method, u.pathname, body); if (r) return J(r); }
      if (u.pathname.startsWith("/api/settings/accounts")) { const r = accountsApi(req.method, u.pathname); if (r) return r; }
      // Zustand der Browser-Ansicht: ohne Vorgabe in Ordnung; nach einem Neustart gilt fake.bhealthAfter
      if (u.pathname === "/api/health/browser" && fake.bhealth) return Response.json(fake.bhealth, { status: fake.bhealth.ok ? 200 : 503 });
      if (u.pathname === "/api/settings/browser/restart" && fake.brestartFail) return Response.json({ error: fake.brestartFail }, { status: 502 });
      if (u.pathname === "/api/settings/browser/restart" && fake.bhealthAfter) { fake.bhealth = fake.bhealthAfter; fake.bhealthAfter = null; return J({ ok: true }); }
      // Eigene Endpunkte für opencode: fake.OCEP als Liste, Änderungen bestätigt
      if (u.pathname.startsWith("/api/opencode-endpoints")) return J(req.method === "GET" ? fake.OCEP || { endpoints: [] } : u.pathname.endsWith("/_models") ? { models: fake.OCEPMODELS || [] } : u.pathname.endsWith("/_defaults") ? { model: "", small: "", ...body } : { ok: true });
      // MCP-Server für die Agents: fake.MCPS als Liste, alles andere bestätigt
      if (u.pathname.startsWith("/api/mcp-servers")) {
        if (u.pathname === "/api/mcp-servers/agents") { calls[calls.length - 1].p += u.search; return J(fake.MCPAGENTS || { kinds: ["claude"], entries: [], projects: [], projectNames: [] }); }
        if (req.method === "GET") return J(fake.MCPS || { servers: [], kinds: ["claude"], importable: [] });
        if (u.pathname.endsWith("/check")) { if (fake.MCPCHECK_DELAY) await new Promise(r => setTimeout(r, fake.MCPCHECK_DELAY)); return J({ health: fake.MCPCHECK || { ok: true, tools: 3, at: 1 } }); }
        if (u.pathname.endsWith("/import")) return J(fake.MCPIMPORT || { imported: body?.names || [], signIn: [] });
        if (u.pathname.endsWith("/takeover") && fake.MCPTAKE) return J(fake.MCPTAKE);
        return J({ ok: true });
      }
      // Prompt-Verlauf: fake.PROMPTS als ganze Liste (neueste zuerst, mit parts), Seiten zu 50
      if (u.pathname === "/api/prompts") {
        calls[calls.length - 1].p += u.search;
        if (fake.PROMPTS_FAIL) return Response.json({ error: fake.PROMPTS_FAIL }, { status: 503 });
        const g = u.searchParams.get("group"), all = (fake.PROMPTS || []).filter((e: any) => g === "all" || (g === "me" ? !e.auto : g === "optimize" ? e.src === "optimize" : true)), from = Number(u.searchParams.get("before")) || 0;
        return J({ items: all.slice(from, from + 50).map(({ parts, ...e }: any) => e), next: all.length > from + 50 ? String(from + 50) : null, since: fake.PROMPTS_SINCE || 0, importing: !!fake.PROMPTS_IMPORT });
      }
      if (u.pathname.startsWith("/api/prompts/")) { const e = (fake.PROMPTS || []).find((x: any) => String(x.id) === u.pathname.split("/").pop()); return e ? J(e) : Response.json({ error: "Diesen Prompt gibt es nicht" }, { status: 404 }); }
      if (u.pathname === "/api/browser/power") { const r = browserApi(req.method, body); if (r) return J(r); }
      if (u.pathname.endsWith("/prompt") && body && (body.afterReset || body.at)) { calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body }); return J({ queued: true, at: body.at || Date.now() + 3600_000 }); }
      if (u.pathname.endsWith("/prompt") && body && body.runline) fake.runsentMock[body.text] = Date.now();
      if (u.pathname.endsWith("/prompt") && fake.promptDelay) await new Promise(r => setTimeout(r, fake.promptDelay));
      if ((u.pathname.endsWith("/file") || u.pathname.endsWith("/image")) && fake.uploadDelay) await new Promise(r => setTimeout(r, fake.uploadDelay));
      // Wartende Nachrichten zusammenfassen: fake.QM[op] als Antwort oder { __status, error }
      if (u.pathname.includes("/queue-merge/")) { const a = (fake.QM || {})[u.pathname.split("/").pop()!]; return a && a.__status ? Response.json({ error: a.error }, { status: a.__status }) : J(a || { ok: true }); }
      if (u.pathname.endsWith("/stop-background")) return J(fake.stopBg || { ok: true, stopped: 2 });
      if (u.pathname.endsWith("/interrupt")) return fake.interrupt && fake.interrupt.error ? Response.json(fake.interrupt, { status: 409 }) : J(fake.interrupt || { ok: true, result: "interrupted" });
      if (u.pathname.endsWith("/rewind")) return fake.rewindErr ? Response.json({ error: fake.rewindErr }, { status: 409 }) : J({ ok: true, cleared: true, text: body?.text });
      if (u.pathname === "/api/update") return J(fake.UPD);
      if (u.pathname === "/api/prtest") return J(fake.PRT);
      if (u.pathname === "/api/prtest/switch" || u.pathname === "/api/prtest/leave") return J({ ok: true, restarting: true });
      if (u.pathname === "/api/prtest/alive") return J({ ok: true });
      if (u.pathname === "/api/update/failed/dismiss") return J({ ...fake.UPD, failed: undefined });
      if (u.pathname === "/api/app-icon") return J(req.method === "POST" ? { letter: body.letter, v: "neu1" } : { letter: fake.ICON.letter, v: fake.ICON.v });
      if (u.pathname === "/api/codex/models") return J(CODEX_MODELS);
      if (u.pathname === "/api/settings/ai" && fake.AI_SET) { if (req.method === "PUT") fake.AI_SET = { ...fake.AI_SET, ...body, effective: body.provider }; return J(fake.AI_SET); }
      if (u.pathname === "/api/models") return J({ ai: null, engines: withEfforts([claudeCatalog(),
        { engine: "codex", name: "Codex", hint: "", model: CODEX_MODELS.model, models: CODEX_MODELS.models.map(m => ({ id: m.slug, name: m.name, desc: m.desc, efforts: m.efforts, effort: m.effort })) },
        { engine: "opencode", name: "opencode", hint: "", model: "litellm/qwen", models: [{ id: "litellm/qwen", name: "Qwen lokal", desc: "litellm", efforts: [], effort: null }, { id: "ollama/llama", name: "Llama", desc: "ollama", efforts: ["default", "high"], effort: "default" }], modes: [{ id: "build", name: "Build" }, { id: "plan", name: "Plan" }, { id: "review", name: "Review" }] }] as any, fake.EFFORTS) });
      if (u.pathname === "/api/projects/close") return J({ closed: 2 });
      if (u.pathname === "/api/projects/mute") { const st = STATE as any; st.mutedProjects = (st.mutedProjects || []).filter((x: string) => x !== body.project).concat(body.muted ? [body.project] : []); return J({ project: body.project, muted: !!body.muted, mutedProjects: st.mutedProjects }); }
      if (u.pathname === "/api/projects/favorite") { const n = "/home/alex/src/" + body.project, st = STATE as any; st.favorites = (st.favorites || []).filter((d: string) => d !== n).concat(body.on ? [n] : []); return J({ ok: true }); }
      if (u.pathname === "/api/settings/every-prompt") {
        fake.EVERY ||= { text: "", on: true, agents: { claude: false }, errors: [], max: 8000 };
        if (req.method === "PUT") {
          if ("text" in body) fake.EVERY.text = String(body.text).trim();
          if (typeof body.on === "boolean") fake.EVERY.on = body.on;
          fake.EVERY.agents = { claude: !!fake.EVERY.text && fake.EVERY.on };
        }
        return J(fake.EVERY);
      }
      if (u.pathname === "/api/handover" || u.pathname.startsWith("/api/handover/")) {
        const v = fake.HANDOVER || { on: true, ready: true, points: [] };
        if (u.pathname.endsWith("/check")) { v.check = { ...v.check, job: { state: req.method === "DELETE" ? "cancelled" : "running", reviewer: body?.reviewer || "claude", name: "Codex", scope: body?.project || "", at: 1, ended: null, total: 2, checked: 0, current: "app", done: 0, open: 0, unclear: 0, errors: [] } }; return J(v); }
        if (req.method === "PUT") v.points = v.points.map((p: any) => u.pathname.endsWith("/" + p.id) ? { ...p, done: body.done ? 1 : null } : p);
        return J(v);
      }
      if (u.pathname === "/api/settings/optimize-prompts") {
        const D = { agent: "Standard Agent", job: "Standard Auftrag" };
        fake.OPT ||= { ...D };
        if (req.method === "PUT") for (const k of ["agent", "job"]) if (k in body) fake.OPT[k] = body[k] || D[k as "agent"];
        const vars = { agent: [{ name: "nachricht", desc: "Deine Nachricht" }, { name: "verlauf", desc: "Chatverlauf" }], job: [{ name: "aufgabe", desc: "Die Aufgabe" }] };
        return J({ prompts: fake.OPT, standard: D, vars, isDefault: { agent: fake.OPT.agent === D.agent, job: fake.OPT.job === D.job } });
      }
      if (/\/queue\/[^/]+\/newchat$/.test(u.pathname)) return fake.newAgentFail ? Response.json({ error: fake.newAgentFail.error }, { status: fake.newAgentFail.status }) : J({ pane: "w1:p9" });
      if (u.pathname === "/api/agents" && req.method === "POST") return body && body.worktree === "dup" ? Response.json({ error: "Den Ordner idlegame-dup gibt es schon" }, { status: 409 }) : J({ pane: "w1:p9", ...(body && body.worktree ? { worktree: "idlegame-" + body.worktree.replace(/\//g, "-") } : {}) });
      if (u.pathname === "/api/preview/ticket") return J({ url: "http://localhost:" + srv.port + "/__herdr/auth?t=tk&to=%2Fpreview%2F" + body.port + "%2F" });
      // Fehler zu einem Chat: Vorschau und Absenden (Antworten der Reihe nach aus fake.CR_SEND)
      if (/^\/api\/agents\/[^/]+\/report\/preview$/.test(u.pathname)) return J({ id: fake.CR_ID || "2026-12-08-aaaaaa", title: body?.title || "Titel", body: "Zusammenfassung des Berichts", inbox: true, files: fake.CR_FILES || [{ path: "chat.md", size: "1.2 KB" }] });
      if (u.pathname === "/api/report/chat" || u.pathname === "/api/report/chat/retry") { const a = (fake.CR_SEND || []).shift(); if (a && a.__status) return Response.json({ error: a.error }, { status: a.__status }); if (a) return J(a); } if (u.pathname === "/api/report/chat" || u.pathname === "/api/report/chat/retry") return J({ id: "2026-12-08-aaaaaa", local: "/state/reports/2026-12-08-aaaaaa", nummer: "2026-12-08-8e8f19" });
      // Meldung und Idee: Vorschau mit Siegel, Absenden über die Inbox (Antworten der Reihe nach aus fake.RP_SEND)
      if (u.pathname === "/api/report/preview") return J({ kind: body?.kind || "bug", title: body?.title || "Titel", text: "Text der Meldung", ...(body?.diag ? { diag: "App: abc" } : {}), ...(body?.kontakt ? { kontakt: body.kontakt } : {}), via: fake.RP_VIA || "inbox", sig: "siegel" });
      if (u.pathname === "/api/report") { const a = (fake.RP_SEND || []).shift(); if (a && a.__status) return Response.json({ error: a.error }, { status: a.__status }); return J(a || { nummer: "2026-12-08-1a2b3c" }); }
      // Fremder PR im PR-Test: ohne Bestätigung lehnt der Server ab und nennt die PR-Nummer
      if (u.pathname === "/api/update/apply" && fake.applyForeign && body?.confirmForeign !== fake.applyForeign) return Response.json({ error: "Fremder PR", foreignPr: fake.applyForeign }, { status: 403 });
      if (u.pathname === "/api/update/apply") return J({ ok: true, restarting: true });
      if (u.pathname === "/api/update/install") return J({ ok: true, restarting: true, tag: body && body.tag });
      if (u.pathname === "/api/update/rollback-backup/restore") return J({ ok: true, restarting: true });
      if (u.pathname === "/api/update/rollback-backup") return J({ ok: true });
      // Versionsliste seitenweise: fake.RELS_PAGES[n - 1] für ?page=n, sonst fake.RELS als einzige Seite
      if (u.pathname === "/api/releases" && fake.RELS_PAGES) { const n = Number(u.searchParams.get("page")) || 1; (fake.relPages ||= []).push(n); const pg = fake.RELS_PAGES[n - 1]; if (!pg || pg.__fail) return Response.json({ error: "GitHub antwortet nicht" }, { status: 502 }); return J({ page: n, ...pg }); }
      if (u.pathname === "/api/releases") return J(fake.RELS ?? { releases: [], version: null });
      if (u.pathname.startsWith("/api/auth/") || u.pathname.startsWith("/api/backup/")) calls.push({ m: req.method, p: u.pathname, body });
      if (u.pathname === "/api/auth/security") return SEC.local ? J(SEC.state) : Response.json({ error: "Eigene Anmeldung ist nicht eingeschaltet" }, { status: 404 });
      if (u.pathname === "/api/auth/totp/start") return J({ secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/herdr?secret=JBSWY3DPEHPK3PXP", svg: fake.totpSvg });
      if (u.pathname === "/api/auth/totp/confirm") { SEC.state = { ...SEC.state, totp: true }; return J(SEC.state); }
      if (req.method === "DELETE" && u.pathname.startsWith("/api/auth/passkey/")) { SEC.state = { ...SEC.state, passkeys: SEC.state.passkeys.filter((p: any) => "/api/auth/passkey/" + p.id !== u.pathname) }; return J(SEC.state); }
      if (u.pathname === "/api/backup/export") return J({ format: "herdr-export", version: 1, created: "2026-12-03T10:00:00.000Z", files: {} });
      if (u.pathname === "/api/backup/check" && fake.bkCheckOverride) return J(fake.bkCheckOverride);
      if (u.pathname === "/api/backup/check") return body.password ? J({ files: ["jobs.json", "telegram.key"], secret: true, hasSecrets: true, created: "2026-12-03T10:00:00.000Z", jobs: 2 }) : J({ files: ["jobs.json"], secret: false, hasSecrets: true, created: "2026-12-03T10:00:00.000Z", jobs: 2 });
      if (u.pathname === "/api/backup/import") return J({ files: ["jobs.json"], done: ["jobs.json", "telegram.key"] });
      if (u.pathname === "/api/settings/features") {
        if (req.method === "PUT") { if (body && Array.isArray(body.kinds)) FEAT.features.kinds = body.kinds; for (const k of ["telegram", "answers"]) if (body && typeof body[k] === "boolean") { if (k === "answers") FEAT.answers = { state: body[k] ? "an" : "aus", agents: { claude: body[k] ? "an" : "aus", opencode: body[k] ? "an" : "aus" } }; else (FEAT.features as any)[k] = body[k]; } }
        return J(FEAT);
      }
      if (u.pathname === "/api/brief") return J(BRIEF);
      if (u.pathname === "/api/brief/summarize") return J({ ...BRIEF, items: BRIEF.items.map(x => ({ ...x, summary: "Login fertig, nichts offen." })), errors: [] });
      if (u.pathname.endsWith("/changes")) return J({ changes: [{ f: "/home/alex/src/idlegame/a.ts", lines: ["@@ -1 +1 @@", "-a", "+b"], add: 1, del: 1 }] });
      if (u.pathname.includes("/fs/")) return fsApi(u, body);
      if (u.pathname.endsWith("/git")) return J(GIT);
      // Zweitmeinung: Stand aus fake.ZM (Vorgabe: Claude und Codex, noch kein Lauf), Start gibt fake.ZM_START zurück
      if (u.pathname.endsWith("/zweitmeinung")) {
        if (req.method === "POST") return J({ job: fake.ZM_START || null });
        if (req.method === "DELETE") return J({ ok: true });
        return J(fake.ZM || { avail: ["claude", "codex"], preferred: "codex", job: null });
      }
      if (u.pathname.endsWith("/git/ci")) {
        lastQuery = u.search;
        const br = u.searchParams.get("scope") === "branch", runs = (fake.CI_RUNS ?? CI_RUNS).filter((r: any) => !br || r.branch === "feat/login");
        if (fake.CI_DELAY && !br) await new Promise(r => setTimeout(r, fake.CI_DELAY));
        return J({ branch: "feat/login", me: "alex", runs });
      }
      if (u.pathname.endsWith("/git/ci/7/rerun")) return J({ ok: true });
      if (u.pathname.endsWith("/git/ci/7")) return J({ run: { ...CI_RUNS[0], ...(fake.CI_RUN || {}) }, jobs: [{ id: 70, name: "Tests", state: "fail", url: "https://github.com/a/b/actions/runs/7/job/70", failedStep: "bun test", dur: 60_000 }, { id: 71, name: "Lint", state: "ok", url: "", failedStep: null, dur: 5_000 }] });
      // Kommentare zum PR (prkommentare.js): fake.PRC ist die Antwort, erledigt nimmt die IDs heraus
      if (u.pathname.endsWith("/git/prcomments")) return J(fake.PRC ?? { pr: null, comments: [], bots: 0, hideBots: false });
      if (u.pathname.endsWith("/git/prcomments/done")) { fake.PRC = { ...fake.PRC, comments: fake.PRC.comments.filter((c: any) => !body.ids.includes(c.id)) }; return J({ ok: true, ...fake.PRC }); }
      if (u.pathname === "/api/prcomments/settings") return J({ hideBots: body.hideBots });
      if (u.pathname.endsWith("/git/ci/7/log")) { lastQuery = u.search; return J({ lines: [{ step: "bun test", text: "error: expected 1, got 2", hit: true }], total: 50 }); }
      if (u.pathname.endsWith("/git/discard")) return body.path === "neu.md" ? Response.json({ error: "Konflikte bitte den Agent lösen lassen" }, { status: 409 }) : J({ ok: true });
      if (u.pathname.endsWith("/git/commit")) return body.message === "fail" ? Response.json({ error: "Nichts zu committen" }, { status: 409 }) : J({ ok: true, subject: body.message });
      if (u.pathname.startsWith("/api/backlog") && fake.backlog) return J(fake.backlog(req.method, u.pathname, body));
      if (u.pathname === "/api/snippets") { if (req.method === "PUT") fake.SNIPS = body.snippets.map((x: any, i: number) => ({ id: x.id || "n" + i, title: x.title || x.text.slice(0, 60), text: x.text })); return J({ snippets: fake.SNIPS }); }
      if (u.pathname === "/api/doctor" && fake.DOCTOR) return J({ checks: fake.DOCTOR() });
      if (u.pathname === "/api/doctor") return J({ checks: [{ id: "herdr", level: "ok", text: "herdr läuft und antwortet" }, { id: "disk", level: "warn", text: "Noch 8 GB frei", hint: "Bald aufräumen, Chrome und Updates brauchen mehrere GB" }, { id: "tool:codex", level: "error", text: "codex ist nicht installiert", hint: "Einrichtungsassistent öffnen <b>" }] });
      if (u.pathname.endsWith("/git/diff")) { lastQuery = u.search; return J({ path: u.searchParams.get("path"), lines: ["@@ -1 +1 @@", "-alt", "+neu"], more: 0, binary: false }); }
      if (u.pathname === "/api/search") { lastQuery = u.search; return J(SEARCH); }
      if (u.pathname.endsWith("/resume")) return J({ pane: "w1:p2" });
      if (u.pathname === "/api/costs") { lastQuery = u.search; const d = Number(u.searchParams.get("days")); return J({ ...COSTS, days: d, byDay: COSTS.byDay.slice(-d) }); }
      // Vorhaben (vorhaben.js): fake.missionReply { status, body } stellt eine Antwort ein, sonst { ok: true }, nach fake.missionDelay ms
      if (u.pathname === "/api/missions" && req.method === "GET") return J(fake.MISSIONS || { limit: 5, limits: [3, 5, 10], missions: [] });
      if (u.pathname.startsWith("/api/missions/")) { if (fake.missionDelay) await new Promise(r => setTimeout(r, fake.missionDelay)); if (fake.missionReply) return Response.json(fake.missionReply.body, { status: fake.missionReply.status }); return J({ ok: true }); }
      if (u.pathname === "/api/state") return J(STATE);
      if (u.pathname === "/api/history" && req.method === "GET") return J(fake.HISTORY || { rev: 0, items: [] });
      if (u.pathname.endsWith("/wake")) return J({ pane: "w1:p2" });
      if (u.pathname.endsWith("/file")) { calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body: null }); return J({ path: "/home/alex/.config/herdr-app/uploads/2026-11-26T10-00-00-000Z/Rechnung_März.pdf" }); }
      if (u.pathname.endsWith("/image")) { calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body: null }); return J({ path: "/home/alex/Bilder/herdr-app-x.png" }); }
      if (u.pathname === "/api/transcribe") return J({ text: "Hallo aus Groq" });
      if (u.pathname === "/api/activity") return J({ entries: fake.ACT });
      // Projekt-Übersicht: Grunddaten, PRs (je Projekt auch Fehler), Aufräumen
      if (u.pathname === "/api/overview") return J(fake.OVERVIEW || { root: "/home/alex/src", projects: [] });
      if (u.pathname === "/api/overview/prs") return J(fake.OV_PRS || { gh: false, projects: {} });
      if (u.pathname === "/api/overview/cleanup") return J({ results: (body?.items || []).map((x: any) => ({ ...x, ok: !String(x.dir).includes("nein"), ...(String(x.dir).includes("nein") ? { error: "1 Datei geändert" } : {}) })) });
      if (u.pathname === "/api/settings/voice" && req.method === "GET") return J(VOICE);
      if (u.pathname === "/api/settings/voice" && req.method === "PUT") return J({ ...VOICE, baseUrl: body.baseUrl, model: body.model, language: body.language, keyHint: body.key ? "sk-n…9999" : VOICE.keyHint, keySource: body.key ? "app" : VOICE.keySource });
      if (u.pathname === "/api/settings/voice/test") return J({ ok: true, ms: 231 });
      if (u.pathname === "/api/settings/tts") return J(req.method === "PUT" ? { ...TTS, ...body, keyHint: body.key ? "sk-n…9999" : TTS.keyHint } : TTS);
      if (u.pathname === "/api/settings/telegram") return J(req.method === "PUT" ? { chat: body.chat ?? "-1", groups: TG_GROUPS, keyHint: "1234…abcd" } : { chat: "-1", groups: TG_GROUPS, keyHint: "1234…abcd" });
      if (u.pathname === "/api/settings/telegram/groups" && req.method === "POST") return J({ chat: "-1", groups: [...TG_GROUPS, { id: body.id, title: "Neue Gruppe" }], keyHint: "1234…abcd" });
      if (u.pathname.startsWith("/api/settings/telegram/groups/")) return J({ chat: "-1", groups: TG_GROUPS.slice(0, 1), keyHint: "1234…abcd" });
      if (u.pathname === "/api/settings/telegram/test") return J({ ok: true });
      if (u.pathname === "/api/settings/caches") return J({ disk: { free: 4_000_000_000, total: 123_000_000_000 }, busy: false, caches: [{ id: "npm", label: "npm", path: "~/.npm/_cacache", bytes: 5_500_000_000 }, { id: "uv", label: "uv", path: "~/.cache/uv", bytes: 2_500_000_000 }] });
      if (u.pathname === "/api/settings/caches/clean") return J({ freed: 8_000_000_000, cleaned: ["npm", "uv"], failed: [], disk: { free: 12_000_000_000, total: 123_000_000_000 }, busy: false, caches: [{ id: "npm", label: "npm", path: "~/.npm/_cacache", bytes: 0 }, { id: "uv", label: "uv", path: "~/.cache/uv", bytes: 0 }] });
      if (u.pathname === "/api/settings/mcp" && fake.MCP) { if (req.method === "PUT") fake.MCP = { ...fake.MCP, ...body, configured: !!(body.aud || fake.MCP.configured), audHint: body.aud ? "…" + body.aud.slice(-6) : fake.MCP.audHint, audFrom: body.aud ? "app" : fake.MCP.audFrom, urlFrom: body.url ? "app" : fake.MCP.urlFrom }; return J(fake.MCP); }
      if (u.pathname === "/api/settings/mcp/check") return J({ reach: true, oauth: true, issuer: true, registration: false, detail: "Die Selbstregistrierung (Dynamic Client Registration) ist an der Access-App aus" });
      if (u.pathname === "/api/settings/storage") return J({ days: body && body.days !== undefined ? body.days : 30, uploads: { count: 3, bytes: 4_500_000 }, images: { count: 12, bytes: 21_000_000 } });
      if (u.pathname.startsWith("/api/settings/worktree-cleanup")) return J(fake.NIGHT = { on: true, time: "03:30", minDays: 7, dry: true, gh: true, running: false, last: null, ...(fake.NIGHT || {}), ...(req.method === "PUT" ? body : {}) });
      if (u.pathname === "/api/optimize") return J({ prompt: "Klarer: " + body.prompt });
      if (u.pathname === "/api/jobs/optimize") return J({ prompt: "Besser: " + body.prompt });
      if (u.pathname === "/api/jobs" && req.method === "GET") return J({ jobs: JOBS, telegram: true, tgGroups: TG_GROUPS, tgDefault: "-1" });
      if (u.pathname === "/api/projects") return J(fake.PROJ || { root: "/home/alex/src", shown: "~/src", projects: fake.noProjects ? [] : ["idlegame", "smarthome"], repos: fake.noProjects ? [] : ["idlegame", "smarthome"] });
      if (u.pathname.startsWith("/api/worktrees/") && req.method === "DELETE") return !body || body.force !== true ? Response.json({ error: "Löschen verwirft Änderungen, bitte bestätigen" }, { status: 400 }) : u.pathname.endsWith("/smarthome-busy") ? Response.json({ error: "Der Worktree ist noch belegt" }, { status: 409 }) : J({ ok: true });
      if (u.pathname.startsWith("/api/share/")) return J(SHARE);
      if (u.pathname.startsWith("/api/talk/") && u.pathname.endsWith("/forward")) return J({ ok: true, queued: false });
      if (u.pathname === "/api/talkall/forward") return J({ ok: true, queued: true });
      if (u.pathname === "/api/talkall") return new Response(JSON.stringify({ t: "delta", v: "Hallo! Smarthome wartet auf dich. " }) + "\n" + JSON.stringify({ t: "done", text: "Hallo! Smarthome wartet auf dich.", tasks: [] }) + "\n" + (fake.talkAll || []).map((x: any) => JSON.stringify(x) + "\n").join(""), { headers: { "content-type": "application/x-ndjson" } });
      if (u.pathname.startsWith("/api/talk/")) return new Response(JSON.stringify({ t: "delta", v: "Hallo! Der Agent baut gerade den Login. " }) + "\n" + JSON.stringify({ t: "done", text: "Hallo! Der Agent baut gerade den Login.", tasks: fake.talkConfirm ? [fake.talkConfirm] : [] }) + "\n" + (fake.talkConfirm ? JSON.stringify({ t: "confirm", v: fake.talkConfirm }) + "\n" : ""), { headers: { "content-type": "application/x-ndjson" } });
      if (u.pathname === "/api/tts") return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "audio/mpeg" } });
      if (u.pathname === "/api/settings/browser") return J(BSTAT);
      if (u.pathname === "/api/settings/browser/restart") return J({ ok: true });
      if (u.pathname === "/api/settings") {
        const cur: any = { notify: { blocked: true, done: true, working: false }, quiet: true, name: "Werkbank", ...(fake.BRIEF === undefined ? {} : { brief: fake.BRIEF }), ...(fake.MD ? { modelDefaults: fake.MD } : {}), ...(fake.ROWS ? { agentRows: fake.ROWS } : {}), ...(fake.PREFS_UNSYNCED ? {} : { clock: "" }), ...(fake.EFFORTS ? { effortDefaults: fake.EFFORTS } : {}) };
        // Wie der echte Server: nur Genanntes ändert sich
        return J(req.method === "PUT" ? { ...cur, ...body, notify: { ...cur.notify, ...body.notify }, name: String(body.name ?? cur.name).trim() || "herdr" } : cur);
      }
      if (u.pathname.endsWith("/dropped")) return J(body && body.send ? { ok: true } : { ok: true, text: "Hallo nochmal" });
      if (u.pathname.endsWith("/config") && fake.cfgReply) return J(fake.cfgReply);
      if (u.pathname.endsWith("/feed") && fake.withWelcome) return J({ feed: [], screen: " ▐▛███▛█   Claude Code v2.1.330\n reflect · roher Text", dialog: null, pending: [] });
      if (u.pathname.endsWith("/feed") && fake.withDrop) return J({ feed: [{ t: "user", v: "Vorher" }], screen: null, dialog: null, pending: [],
        dropped: { id: "d1", title: "Cache ist kalt, Nachricht nicht gesendet", text: "Seit 10h44m keine Antwort mehr.", cost: "1,03 $", msg: fake.withDrop === "nomsg" ? null : "Hallo nochmal" } });
      if (u.pathname.endsWith("/feed") && fake.withBrowserFeed) return J({ feed: [{ t: "user", v: "Such was" }, { t: "tool", k: "mcp__claude-in-chrome__navigate", a: "https://example.org", s: "ok" }, { t: "tool", k: "Bash", a: "ls", s: "ok" }, { t: "tool", k: "mcp__browser__browser_click", a: "Anmelden", s: "run" }], screen: null, dialog: null, tip: null, auth: null, panel: null, spinner: null, pending: [] });
      if (u.pathname.endsWith("/feed") && fake.withCompact) return J({ feed: [{ t: "user", v: "Vorher" }, { t: "compact", trigger: "auto", v: "Summary:\n1. **Ziel:** App bauen" }, { t: "user", v: "Weiter" }], screen: null, dialog: null });
      if (u.pathname.endsWith("/prompt") && fake.blockSend) { calls.push({ m: req.method, p: decodeURIComponent(u.pathname), body: await req.json().catch(() => null) }); return new Response(JSON.stringify({ error: "Im Terminal ist ein Menü offen. Erst bedienen oder mit Esc schließen, dann senden." }), { status: 409, headers: { "content-type": "application/json" } }); }
      if (u.pathname.endsWith("/commands") && fake.manyCmds) return J({ commands: Array.from({ length: 20 }, (_, i) => ({ name: "cmd" + i, desc: "" })) });
      if (u.pathname.endsWith("/commands")) return J({ commands: [{ name: "clear", desc: "Leeren" }, { name: "compact", desc: "Zusammenfassen" }, { name: "commit-commands:commit", desc: "Commit" }, { name: "mcp", desc: "MCP" }] });
      // Langer Verlauf: wie der Server (feedPage) nur das Ende, mit ?before= die Seite davor
      if (u.pathname.endsWith("/feed") && fake.longFeed) { const b = u.searchParams.get("before"); fake.feedBefore.push(b); const p = feedPage(fake.longFeed, b); return J(b === null ? { ...p, screen: null, dialog: null } : p); }
      if (u.pathname.endsWith("/feed") && fake.quickFeed) return J({ feed: fake.quickFeed, screen: null, dialog: null, tip: fake.quickTip, ...fake.quickFeedExtra });
      if (u.pathname.endsWith("/feed") && fake.withBash) return J({ feed: [{ t: "text", v: "Bitte so:\n```\n! ping -c 1 gw\n```" }, { t: "bash", cmd: "ping -c 1 gw", at: Date.parse("2026-12-02T22:47:17Z"), out: "PING gw\n1 received", err: "warn <x>" }, { t: "bash", cmd: "sleep 9", at: Date.parse("2026-12-02T22:50:00Z") }, { t: "text", v: "Ok" }], screen: null, dialog: null });
      if (u.pathname.endsWith("/feed") && fake.withHist) return J({ feed: [{ t: "user", v: "erste" }, { t: "text", v: "Antwort" }, { t: "user", v: "zweite\nmit Zeile" }, { t: "user", v: "dritte" }], screen: null, dialog: null, tip: null, auth: null, panel: null });
      if (u.pathname.endsWith("/feed") && fake.withSpinner) return J({ feed: [{ t: "user", v: "a" }, { t: "tool", k: "Bash", a: "x", s: "ok" }, { t: "tool", k: "Bash", a: "y", s: "ok" }, { t: "user", v: "b" }, { t: "tool", k: "Bash", a: "z", s: "ok" }, { t: "tool", k: "Read", a: "q", s: "ok" }], screen: null, dialog: null, tip: null, auth: null, panel: null, spinner: { secs: 647, tokens: "11.2k", note: "thinking" }, pending: ["Und das <hier> bitte auch", '<event kind="repl-eval" at="2026-12-16T22:15:57Z" status="settled"></event>', '<event kind="repl-eval" status="settled"></event>'] });
      if (u.pathname.endsWith("/feed") && fake.withPanel) return J({ feed: [{ t: "user", v: "Hallo" }], screen: null, dialog: null, tip: null, auth: null, panel: { text: "Manage MCP servers\n❯ 1. higgsfield", footer: "↑↓ to navigate · Enter to confirm · Esc to cancel" } });
      if (u.pathname.endsWith("/feed") && fake.withAuth) return J({ feed: [{ t: "user", v: "Hallo" }], screen: null, dialog: null, tip: null, auth: { server: "higgsfield", url: "https://example.ai/oauth?a=1&redirect_uri=http%3A%2F%2Flocalhost%3A5%2Fcallback", paste: true } });
      if (u.pathname.endsWith("/feed") && fake.withTip) return J({ feed: [{ t: "user", v: "Hallo" }], screen: null, dialog: null, tip: fake.tipNow });
      if (u.pathname.endsWith("/feed")) return J({ feed: [{ t: "user", v: "Hallo" }, { t: "user", v: "Schau Bild: /home/alex/bilder/herdr-app-2026-11-20T08-15-14-439Z.png und /tmp/ab/x.JPG an" }, { t: "text", v: "Antwort" }, { t: "text", v: "Bitte so:\n1. Anmelden:\n   ```\n   ! codex login --device-auth\n   ```\n2. Fertig. Und `inline` bleibt. Link: https://auth.openai.com/codex/device?x=1&y=2. Format `x-safari-https://a.b/c` und **https://fett.example/x** und \"https://q.example/z\".\n```\nzeile eins\nzeile <zwei>\n```" }, { t: "text", v: "Übersicht:\n| Name | Wert |\n|---|:-:|\n| eins | **fett** |\n| zwei <b> | 2 |\nEnde." }], screen: null, dialog: DIALOG, runsent: { ...fake.runsentMock } });
      return J({ ok: true });
    },
  });
}

// Jede Testdatei startet den gefälschten Server für sich (beforeAll) und hält ihn danach an
export function useWebServer() {
  beforeAll(startServer);
  afterAll(() => srv.stop(true));
}

export class FakeWS {
  static last: FakeWS | null = null;
  static refuse = false;
  static count = 0;
  readyState = 0; onopen: any; onmessage: any; onclose: any;
  constructor() {
    FakeWS.count++;
    FakeWS.last = this;
    setTimeout(() => { if (FakeWS.refuse) { this.readyState = 3; this.onclose?.(); } else { this.readyState = 1; this.onopen?.(); } }, 5);
  }
  send() {}
  close() { this.readyState = 3; this.onclose?.(); }
  push(d: any) { this.onmessage?.({ data: JSON.stringify(d) }); }
}

export const TTS = { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-tts", voice: "marin", instructions: "warm", talkModel: "sonnet", keyHint: null };
export const TG_GROUPS = [{ id: "-1", title: "Allgemein" }, { id: "-2", title: "Mails" }];
export const JOBS = [{ id: "j1", name: "Morgen-Briefing", cwd: "/home/alex/src/idlegame", prompt: "Mails sichten", cron: "0 7 * * 1-5", model: "sonnet", effort: "medium", telegram: true, email: "", enabled: true, created: 1, when: "werktags 07:00", next: Date.now() + 3600_000, running: null, last: { at: Date.now() - 86400_000, ok: true, ms: 42_000, cost: 0.31, text: "3 neue Mails, nichts Dringendes." } }];
export const SHARE = { at: 1, title: "", text: "Schau dir das an", url: "https://example.org/x", files: [{ path: "/home/alex/bilder/herdr-app-1.png", name: "foto.png", img: true }, { path: "/home/alex/.config/herdr-app/uploads/2026-11-26T10-00-00-000Z/plan.pdf", name: "plan.pdf", img: false }] };
fake.authRedirect = false;
fake.promptDelay = 0;
fake.uploadDelay = 0;
fake.totpSvg = '<svg id="qr"></svg>';
fake.bkCheckOverride = null;
export let lastQuery = "";
// Dateien des Agents (Tab Dateien): Ordner, Dateien mit Prüfsumme, Konflikt beim nächsten Speichern auf Wunsch
export let FSL: Record<string, any[]> = {};
export let FSF: Record<string, any> = {};
export let fsSaves = 0; fake.fsConflict = false;
export function fsReset() {
  FSL = { "": [{ name: "src", type: "dir", size: 0, mtime: Date.now() }, { name: "README.md", type: "file", size: 12, mtime: Date.now() - 60_000 }, { name: "neu.md", type: "file", size: 3, mtime: Date.now() }],
    "src": [{ name: "a.ts", type: "file", size: 20, mtime: Date.now() }, { name: "bild.png", type: "file", size: 2048, mtime: Date.now() }, { name: "plan.pdf", type: "file", size: 4096, mtime: Date.now() }] };
  FSF = { "README.md": { text: "# Hallo\n", hash: "h1", writable: true, eol: "lf" }, "src/a.ts": { text: "const a = 1;\nif (a) {\n  run();\n}\n", hash: "ha", writable: true, eol: "lf" },
    "src/bild.png": { image: true, binary: true, kind: "image", hash: "hb", writable: true },
    "src/plan.pdf": { binary: true, kind: "pdf", hash: "hp", size: 4096, writable: true } };
  fake.fsConflict = false; fsSaves = 0;
}
fsReset();
export function fsApi(u: URL, body: any) {
  const op = u.pathname.split("/fs/")[1], path = u.searchParams.get("path") || "";
  if (op === "list") return FSL[path] ? Response.json({ path, entries: FSL[path], truncated: false }) : Response.json({ error: "Datei oder Ordner gibt es nicht" }, { status: 404 });
  if (op === "search") { lastQuery = u.search; const q = (u.searchParams.get("q") || "").toLowerCase(); return Response.json({ hits: ["src/a.ts", "README.md", "neu.md"].filter(x => x.toLowerCase().includes(q)), truncated: false }); }
  if (op === "read") { const f = FSF[path]; return f ? Response.json({ path, size: (f.text || "").length, mtime: 1, ...f }) : Response.json({ error: "Datei oder Ordner gibt es nicht" }, { status: 404 }); }
  if (op === "save") {
    if (body.create && FSF[body.path]) return Response.json({ error: "Diese Datei gibt es schon", exists: true }, { status: 409 });
    if (fake.fsConflict && !body.force) return Response.json({ error: "Die Datei wurde seit dem Öffnen geändert", conflict: true, hash: "hx" }, { status: 409 });
    const hash = "s" + ++fsSaves;
    FSF[body.path] = { text: body.text, hash, writable: true, eol: "lf" };
    return Response.json({ path: body.path, hash, size: body.text.length, mtime: 2, created: !!body.create });
  }
  if (op === "zip") return Response.json({ url: "/api/agents/w1%3Ap2/fs/zip?t=abc", files: body.paths.length + 1, bytes: 100 });
  return Response.json({ error: "Nicht gefunden" }, { status: 404 });
}
export const COSTS = { days: 7, from: 0, total: 120.5, prevTotal: 100, msgs: 4200,
  byDay: Array.from({ length: 90 }, (_, i) => ({ day: new Date(Date.UTC(2026, 7, 28 + i)).toISOString().slice(0, 10), cost: i === 89 ? 20 : i === 88 ? 40 : 5, top: i === 88 ? [{ project: "idlegame", cost: 30 }, { project: "web", cost: 10 }] : [] })),
  byProject: Array.from({ length: 12 }, (_, i) => ({ project: "p" + i, cwd: "/h/p" + i, cost: 12 - i, msgs: 10 })),
  bySession: [{ sessionId: "s7", project: "web", cwd: "/home/alex/src/web", cost: 50, last: Date.now() - 86400_000, sub: 5, pane: null, sleeping: false }, { sessionId: "s2", project: "idlegame", cwd: "/home/alex/src/idlegame", cost: 30, last: Date.now(), sub: 0, pane: "w1:p2", sleeping: false }],
  byModel: [{ model: "claude-opus-5-5", cost: 110, msgs: 4000 }, { model: "claude-haiku-5-5", cost: 10.5, msgs: 200 }] };
export const BRIEF = { since: Date.now() - 3 * 3600_000, items: [
  { pane: "w1:p2", sessionId: "s2", cwd: "/home/alex/src/idlegame", project: "idlegame", title: "Prio 1", status: "done", sleeping: false, prompts: 2, steps: 30, files: ["/a.ts", "/b.ts"], lastText: "Fertig, **alles** grün.", firstAt: 1, lastAt: Date.now() - 600_000, cost: 1.5, excerpt: "", commits: ["Login gebaut"], summary: null },
  { pane: null, sessionId: "s9", cwd: "/home/alex/src/alt", project: "alt", title: "Altes", status: "sleep", sleeping: true, prompts: 1, steps: 2, files: [], lastText: "Ok.", firstAt: 1, lastAt: Date.now() - 7200_000, cost: 0, excerpt: "", commits: [], summary: null },
] };
export const GIT = { repo: true, root: "/home/alex/src/idlegame", gh: true,
  status: { branch: "feat/login", upstream: "origin/feat/login", ahead: 2, behind: 0, files: [{ path: "src/a.ts", x: ".", y: "M", kind: "geändert", staged: false }, { path: "neu.md", x: "?", y: "?", kind: "unverfolgt", staged: false }] },
  commits: [{ hash: "abcdef123", subject: "Login gebaut", at: Date.now() - 60_000, author: "A", pushed: false }, { hash: "123456789", subject: "Start", at: Date.now() - 86400_000, author: "A", pushed: true }],
  pr: { number: 12, title: "Login", url: "https://github.com/a/b/pull/12", state: "OPEN", draft: false, checks: [{ name: "test", state: "ok" }, { name: "lint", state: "fail" }] } };
export const CI_RUNS = [
  { id: 7, name: "CI", title: "Login", number: 412, state: "fail", conclusion: "failure", event: "pull_request", branch: "feat/login", pr: 12, actor: "alex", fork: false, foreign: false, at: Date.now() - 240_000, dur: 372_000, url: "https://github.com/a/b/actions/runs/7", sha: "a1b2c3d4" },
  { id: 8, name: "Image", title: "Release", number: 208, state: "run", conclusion: "in_progress", event: "push", branch: "main", pr: null, actor: "alex", fork: false, foreign: false, at: Date.now() - 60_000, dur: 63_000, url: "", sha: "b1" },
  { id: 10, name: "Meldungen", title: "Meldungen", number: 166, state: "skip", conclusion: "skipped", event: "workflow_run", branch: "main", pr: null, actor: "alex", fork: false, foreign: false, at: Date.now() - 30_000, dur: 1_000, url: "", sha: "d1" },
  { id: 9, name: "CI", title: "Dark Mode", number: 405, state: "ok", conclusion: "success", event: "pull_request", branch: "patch-1", pr: 60, actor: "mallory", fork: true, foreign: true, at: Date.now() - 86400_000, dur: 350_000, url: "", sha: "c1" },
];
export const SEARCH = { truncated: false, sessions: [
  { sessionId: "s7", cwd: "/home/alex/src/web", project: "web", last: Date.now() - 86400_000, pane: null, sleeping: false, hits: [{ role: "du", at: 1, snippet: "Das Tunnel-Problem <b>" }] },
  { sessionId: "s2", cwd: "/home/alex/src/idlegame", project: "idlegame", last: Date.now(), pane: "w1:p2", sleeping: false, hits: [{ role: "claude", at: 2, snippet: "Tunnel läuft" }] },
] };
fake.withTip = false;
fake.ICON = { letter: "W", v: "vorhanden" };
fake.withAuth = false;
fake.withPanel = false;
fake.withSpinner = false;
fake.withHist = false;
fake.withBash = false;
fake.quickFeed = null;
fake.longFeed = null;
fake.feedBefore = [] as (string | null)[];
fake.quickFeedExtra = {};
fake.quickTip = null;
fake.manyCmds = false;
fake.blockSend = false;
fake.tipNow = null;
fake.withCompact = false;
fake.withBrowserFeed = false;
fake.withDrop = false;
fake.withWelcome = false;
export const TIP = { tag: "Heads up", line: "Die Grenze verschiebt Stufe 2 auf Tag 9.", explanation: "**Kürzere Abwesenheit**\n* Bisher 6 Stunden.\n* Jetzt 2 Stunden.", options: [{ key: "1", label: "Understood" }, { key: "2", label: "Chat in main session" }, { key: "0", label: "Dismiss" }] };
export function ev2(w: any, file: any) {
  const ev = new w.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: { files: [file], items: [{ kind: "file", type: "image/png", getAsFile: () => file }], getData: () => "" } });
  return ev;
}
// Einrichtungsassistent: gefälschte Konten und Anmeldungen; SETUP.next[p] = was der nächste Abruf der Anmeldung liefert
fake.SETUP = null;
export function setupReset(show = true) {
  fake.SETUP = { show, done: !show, steps: ["claude", "codex", "gh"],
    accounts: [{ provider: "claude", installed: true, loggedIn: false, account: null }, { provider: "codex", installed: true, loggedIn: false, account: null }, { provider: "gh", installed: true, loggedIn: true, account: "alexdev" }],
    logins: { claude: null, codex: null, gh: null }, next: {} as any };
}
export function setupApi(m: string, p: string, body: any) {
  if (!fake.SETUP) return null;
  if (p === "/api/setup") return { show: fake.SETUP.show, done: fake.SETUP.done, steps: fake.SETUP.steps, accounts: fake.SETUP.accounts, logins: fake.SETUP.logins, browser: fake.SETUP.browser };
  if (p === "/api/setup/done") { fake.SETUP.done = true; fake.SETUP.show = false; return { ok: true }; }
  const mm = p.match(/^\/api\/setup\/login\/(\w+)(\/code)?$/);
  if (!mm) return null;
  const prov = mm[1];
  const base = { provider: prov, url: null, code: null, needsCode: prov === "claude" || prov === "agy", error: null, account: null, startedAt: Date.now() };
  if (m === "POST" && !mm[2]) fake.SETUP.logins[prov] = { ...base, state: "starting" };
  else if (m === "POST" && mm[2]) fake.SETUP.logins[prov] = { ...fake.SETUP.logins[prov], state: "verifying" };
  else if (m === "DELETE") fake.SETUP.logins[prov] = { ...fake.SETUP.logins[prov], state: "cancelled" };
  else if (m === "GET" && fake.SETUP.next[prov]) { fake.SETUP.logins[prov] = { ...fake.SETUP.logins[prov], ...fake.SETUP.next[prov] }; delete fake.SETUP.next[prov]; }
  return fake.SETUP.logins[prov];
}
// Einstellungen, Konten: Stand aus SETUP (ohne SETUP keine Konten installiert), Abmelden setzt das Konto zurück;
// SETUP.logoutFail = Meldung, mit der das nächste Abmelden scheitert
export function accountsApi(m: string, p: string) {
  const S = fake.SETUP;
  const list = S ? S.accounts : [];
  if (m === "GET" && p === "/api/settings/accounts") return Response.json({ accounts: list, logins: S ? { claude: S.logins.claude, codex: S.logins.codex, agy: S.logins.agy || null, gh: S.logins.gh } : {} });
  const mm = p.match(/^\/api\/settings\/accounts\/(\w+)\/logout$/);
  if (!mm || m !== "POST" || !S) return null;
  if (S.logoutFail) { const error = S.logoutFail; S.logoutFail = null; return Response.json({ error }, { status: 502 }); }
  const i = S.accounts.findIndex((a: any) => a.provider === mm[1]);
  S.accounts[i] = { ...S.accounts[i], loggedIn: false, account: null };
  return Response.json(S.accounts[i]);
}
// Browser für die Agents: SETUP.browser ist die Ansicht des Servers, SETUP.next.browser der nächste Abruf
export function browserApi(m: string, body: any) {
  if (!fake.SETUP || !fake.SETUP.browser) return null;
  if (m === "POST") fake.SETUP.browser = { ...fake.SETUP.browser, job: { on: !!body?.on, phase: body?.on ? "pull" : "stop", percent: null, error: null, startedAt: 1, endedAt: null } };
  else if (fake.SETUP.next.browser) { fake.SETUP.browser = { ...fake.SETUP.browser, ...fake.SETUP.next.browser }; delete fake.SETUP.next.browser; }
  return fake.SETUP.browser;
}
export const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));
// Wartet, bis fn() etwas liefert (statt fester Wartezeit, die unter Last in der CI zu kurz sein kann)
export async function until<T>(fn: () => T, ms = 3000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error("until: Bedingung nach " + ms + " ms nicht erfüllt");
    await tick(10);
  }
}
// Prüfungen wiederholen, bis sie gelten (unter Last kommt ein Render oder eine Anfrage später als nach der festen Wartezeit)
export async function eventually(fn: () => void, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    try { fn(); return; } catch (e) { if (Date.now() > end) throw e; }
    await tick(10);
  }
}
fake.LANG = "de";
// Zusammenfassung über der Liste: ohne Angabe fehlt das Feld (wie bei alten Einstellungen), true schaltet sie an
fake.BRIEF = undefined;
// Hintergrund-KI für einzelne Tests (null: Antwort wie bisher)
fake.AI_SET = null;
fake.noProjects = false;
// Server ohne gespeicherte Anzeige-Einstellungen (clock fehlt): die Seite überträgt die des Geräts
fake.PREFS_UNSYNCED = false;
fake.PROJ = null;
// Skripte mit defer aus index.html nach api.js, in ihrer Reihenfolge (so fehlt kein neuer Teil)
export let appScriptList: string[] | null = null;
export async function appScripts() {
  if (appScriptList) return appScriptList;
  const html = (await Bun.file(join(WEB, "index.html")).text()).replace(/<template[\s\S]*?<\/template>/g, "");
  const all = [...html.matchAll(/<script defer src="\/([^"]+)"><\/script>/g)].map(m => m[1]);
  return (appScriptList = all.slice(all.indexOf("api.js") + 1));
}
export async function boot(pre?: (w: any) => void, path = "/") {
  const w = new Window({ url: `http://127.0.0.1:${srv.port}${path}`, width: 390, height: 844, settings: { disableCSSFileLoading: true, enableIframePageLoading: true, enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true } as any });
  (w as any).WebSocket = FakeWS;
  (w as any).matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  // Skripte selbst auswerten: happy-dom würde sie sonst synchron vom Testserver im selben Prozess laden
  const html = (await Bun.file(join(WEB, "index.html")).text()).replace(/<script[^>]*><\/script>/g, "").replace(/<link[^>]*>/g, "");
  FakeWS.last = null;
  w.document.write(html);
  // Die Tests prüfen die deutschen Texte; Englisch hat einen eigenen Test
  if (!(w as any).__lang) w.localStorage.setItem("herdr-lang", fake.LANG);
  (w as any).eval(await Bun.file(join(WEB, "theme.js")).text());
  // Wie im Browser: die englischen Texte nur bei Englisch
  if (w.localStorage.getItem("herdr-lang") !== "de") (w as any).eval(await Bun.file(join(WEB, "lang-en.js")).text());
  (w as any).eval(await Bun.file(join(WEB, "i18n.js")).text());
  (w as any).eval(await Bun.file(join(WEB, "api.js")).text());
  (w as any).__authLost = 0;
  (w as any).HerdrApi.authLost = () => { (w as any).__authLost++; };
  pre?.(w);
  (w as any).HERDR_SETUP_POLL = 20;
  // Die App (Teile unter app/) und was danach kommt, in der Reihenfolge von index.html
  for (const f of await appScripts()) (w as any).eval(await Bun.file(join(WEB, f)).text());
  for (let i = 0; i < 50 && !FakeWS.last; i++) await new Promise(r => setTimeout(r, 20));
  await new Promise(r => setTimeout(r, 20));
  FakeWS.last!.push({ type: "state", data: STATE });
  await new Promise(r => setTimeout(r, 20));
  return w;
}

export const key = (w: any, el: any, k: string, o: any = {}) => { const ev = new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }); el.dispatchEvent(ev); return ev; };

// Browser-Tab (Selkies unter /browser/)
export const withBrowser = (on: boolean, browserAt = Date.now()) => ({ ...STATE, browser: on, agents: STATE.agents.map(a => a.id === "w1:p2" ? { ...a, browserAt } : a) });

export const SEC: { local: boolean; state: any } = { local: false, state: { configured: true, totp: false, passkeys: [] } };
export async function openSettings() {
  const w = await boot();
  (w.document.querySelector('[data-tab="settings"]') as any).click();
  await new Promise(r => setTimeout(r, 150));
  return w;
}

// Touch-Ereignis mit Fingern an Bildschirmpunkten (happy-dom kennt TouchEvent nicht vollständig)
export function touch(w: any, el: any, type: string, pts: [number, number][]) {
  const ev = new w.Event(type, { bubbles: true, cancelable: true });
  const list = pts.map(([x, y], i) => ({ identifier: i, clientX: x, clientY: y }));
  Object.defineProperty(ev, "touches", { value: type === "touchend" ? [] : list });
  Object.defineProperty(ev, "changedTouches", { value: list });
  el.dispatchEvent(ev);
  return ev;
}
export async function openBrowserTouch() {
  const w = await boot(w => { w.matchMedia = (q: string) => ({ matches: q.includes("coarse"), media: q, addEventListener() {}, removeEventListener() {} }); });
  const d = w.document;
  FakeWS.last!.push({ type: "state", data: withBrowser(true) });
  await new Promise(r => setTimeout(r, 20));
  (d.querySelector('.tabbar [data-tab="browser"]') as any).click();
  await new Promise(r => setTimeout(r, 50));
  // happy-dom lädt den Rahmen asynchron: warten, bis sein Dokument da ist
  for (let i = 0; i < 100 && !(d.querySelector("#browserFrame iframe") as any)?.contentDocument; i++) await new Promise(r => setTimeout(r, 20));
  return w;
}

export const SLEEPER = { sessionId: "s9", cwd: "/home/alex/src/alt", project: "alt", title: "Alte Sitzung", ws: "w1", model: "claude-opus-5-5", effort: "high", mode: "auto", sleptAt: Date.now() - 3600_000, lastActive: Date.now() - 20 * 3600_000, auto: true };

// ---------- Reinreden im Gespräch ----------
export const FRAME = 2048 / 48000 * 1000;
// Folge von Lautstärken je Block: [rms, Wiedergabe läuft]
export function feedVad(v: any, seq: [number, boolean][]) {
  const out: string[] = [];
  seq.forEach(([r, p], i) => { const e = v.push(r, p); if (e) out.push(i + ":" + e); });
  return out;
}
export const blocks = (ms: number, f: (i: number) => [number, boolean]) => Array.from({ length: Math.round(ms / FRAME) }, (_, i) => f(i));
// Stimme mit Silbenpausen: jeder vierte Block deutlich leiser
export const voice = (lvl: number, playing: boolean, echo = 0) => (i: number): [number, boolean] => [Math.hypot(i % 4 === 3 ? lvl * 0.3 : lvl, echo), playing];

// ---------- Dialoge ----------
export const keyDown = (w: any, el: any, k: string, shift = false) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true }));

export async function rvComment(w: any, row: any, text: string) {
  row.click();
  await tick(30);
  const ta = w.document.getElementById("rvText") as any;
  expect(ta).not.toBeNull();
  ta.value = text;
  (w.document.querySelector("[data-rv-save]") as any).click();
  await tick(30);
}

// Service Worker mit gefälschtem self laden: Mitteilungen, Fenster und fetch werden mitgeschrieben
export function loadSw(src: string, lang: string, fetchImpl: (url: string, init: any) => Promise<any>) {
  const h: Record<string, any> = {}, shown: any[] = [], opened: string[] = [], fetched: any[] = [];
  const self: any = { addEventListener: (t: string, f: any) => { h[t] = f; }, navigator: { language: lang }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => [], openWindow: async (u: string) => { opened.push(u); } },
    registration: { showNotification: async (title: string, opts: any) => { shown.push({ title, ...opts }); } } };
  const f = (url: string, init: any) => { fetched.push({ url, ...init, body: init && init.body ? JSON.parse(init.body) : undefined }); return fetchImpl(url, init); };
  new Function("self", "fetch", "Response", "URL", src)(self, f, Response, URL);
  const wait = async (ev: any) => { let p: any; await h[ev.type]({ ...ev.e, waitUntil: (x: any) => { p = x; } }); await p; };
  return { h, self, shown, opened, fetched,
    push: (d: any) => wait({ type: "push", e: { data: { json: () => d } } }),
    click: (data: any, action = "") => { let closed = false; return wait({ type: "notificationclick", e: { action, notification: { data, close: () => { closed = true; } } } }).then(() => closed); } };
}

// App-Worktrees: smarthome hat einen Agent im Hauptordner (w1:p1) und einen im eigenen Worktree. idlegame-x ist ein
// eigener Ordner und darf idlegame nicht belegen (nur volle Pfade vergleichen, kein Präfix).
export const WT_AGENT = { ...STATE.agents[0], id: "w1:p3", tab: "w1:t3", project: "smarthome", cwd: "/home/alex/src/smarthome-agent-1", proj: "/home/alex/src/smarthome", branch: "agent/1", title: "Login bauen", status: "idle", sessionId: "s3", dialog: null };
export const X_AGENT = { ...STATE.agents[0], id: "w1:p4", tab: "w1:t4", project: "idlegame-x", cwd: "/home/alex/src/idlegame-x", title: "Versuch", status: "idle", sessionId: "s4", dialog: null };
export async function withWt(fn: () => Promise<void>, extra: any = {}) {
  const st = STATE as any, was = { agents: st.agents, worktrees: st.worktrees, sleeping: st.sleeping };
  st.agents = [STATE.agents[0], WT_AGENT, X_AGENT];
  Object.assign(st, extra);
  try { await fn(); } finally { Object.assign(st, was); }
}
export const change = (w: any, el: any, v: string) => { el.value = v; el.dispatchEvent(new w.Event("change", { bubbles: true })); };
export async function openProject(w: any, dir: string) {
  const d = w.document;
  (d.querySelector('#listSeg [data-tab="projects"]') as any).click();
  await tick(30);
  (d.querySelector('[data-project="' + dir + '"]') as any).click();
  await tick(30);
}

// PR testen: Bereich, Banner, Bestätigungen (Spec Abschnitt 10)
export const PRS = [
  { number: 26, title: "KI-Standardmodelle", author: "essendyx", sha: "a".repeat(40), fork: false, ci: "ok", foreign: false, tooOld: false, updatedAt: "2026-12-04T10:00:00Z" },
  { number: 27, title: "Rotes Experiment", author: "essendyx", sha: "b".repeat(40), fork: false, ci: "fail", foreign: false, tooOld: false, updatedAt: "2026-12-04T10:00:00Z" },
  { number: 28, title: "Fremder Beitrag", author: "fremd", sha: "c".repeat(40), fork: true, ci: "ok", foreign: true, tooOld: false, updatedAt: "2026-12-04T10:00:00Z" },
  { number: 29, title: "Alter Zweig", author: "essendyx", sha: "d".repeat(40), fork: false, ci: "ok", foreign: false, tooOld: true, updatedAt: "2026-12-04T10:00:00Z" },
];
export async function withPr(upd: any, prt: any, fn: (w: any) => Promise<void>, lang = "de") {
  const wu = fake.UPD, wp = fake.PRT, wl = fake.LANG;
  fake.UPD = { ...fake.UPD, ...upd }; fake.PRT = prt; fake.LANG = lang;
  try { const w = await openSettings(); await tick(80); try { await fn(w); } finally { await w.happyDOM.abort(); w.close(); } }
  finally { fake.UPD = wu; fake.PRT = wp; fake.LANG = wl; }
}
export const PRODUCTION = { state: "production", lock: null, pr: null, channel: "release" };

// Tab Dateien
// Menü „Weitere Bereiche“ im Kopf der Liste öffnen und einen Eintrag wählen (ohne label nur öffnen)
export function openMore(d: any, label?: string) {
  d.querySelector("#p-list [data-more]").click();
  const items = [...d.querySelectorAll("#ctxHost [data-cm]")] as any[];
  if (label) items.find(b => b.querySelector(".cml").textContent === label).click();
  return items.map(b => b.textContent);
}
export async function openFiles() {
  fsReset();
  const w = await boot();
  const d = w.document;
  (d.querySelector('[data-agent="w1:p2"]') as any).click();
  await tick(60);
  (d.querySelector('[data-view="files"]') as any).click();
  await tick(80);
  return { w, d };
}
export const rowNames = (d: any) => [...d.querySelectorAll(".flist .frow .fn b")].map((b: any) => b.textContent);
