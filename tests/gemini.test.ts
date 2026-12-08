// Gemini CLI als vierter Agent: Verlauf, Sitzungszuordnung, Suche, Modelle, Konto, Freigabe-Dialog, Hintergrund-KI, Start.
// Die Fixtures stammen von Gemini CLI 0.72.1 (Verlauf aus einer echten Sitzung gegen eine nachgebaute API, Dialoge aus tmux).
import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, symlinkSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  parseGemini, geminiMessages, geminiPath, readGemini, geminiMtime, geminiSessionExists, searchGemini, sessionFromArgs, geminiArgs,
  guessGeminiSession, geminiSessionFallback, parseGeminiModels, geminiCanListModels, geminiModels, refreshGeminiModels, GEMINI_FALLBACK, geminiDefaultModel,
  geminiAccount, preselectGoogleLogin, geminiProjects,
} from "../server/gemini.ts";
import { parseDialog, parseGeminiDialog } from "../server/prompt.ts";
import { geminiRunArgs, parseGeminiRun, complete, runGeminiJob, pickProvider, PROVIDERS, JOB_ENGINES, talkStarter, type Spawn } from "../server/ai.ts";
import { catalogs, catalogOf, engineArgs, pick, geminiCatalog } from "../server/models.ts";
import { Actions, AGENT_KINDS } from "../server/actions.ts";
import { Accounts, parseLogin, ACCOUNT_PROVIDERS } from "../server/accounts.ts";
import { setupSteps } from "../server/setup.ts";
import { handoffCommand } from "../server/handoff.ts";
import { listCommands } from "../server/commands.ts";
import { RESUME_KINDS } from "../server/sleep.ts";
import { loadFeatures, saveFeatures, RULE_FILES, answersState } from "../server/features.ts";
import { parseGeminiMcp } from "../server/browserctl.ts";
import { nextTip, catalog } from "../server/agenttips.ts";
import { readAgentLog, agentLogMtime, agentSessionExists } from "../server/agentlogs.ts";

const FIX = join(import.meta.dir, "fixtures", "gemini");
const SID = "11111111-2222-3333-4444-555555555555";
const fixture = (f: string) => readFileSync(join(FIX, f), "utf8");

let T: string, G: string;
beforeEach(() => { T = mkdtempSync(join(tmpdir(), "gem-")); G = join(T, ".gemini"); mkdirSync(G); });
afterEach(() => rmSync(T, { recursive: true, force: true }));

// ~/.gemini wie nach einer Sitzung in /home/u/proj
function seed(text = fixture("session.jsonl"), name = "proj", file = "session-2026-12-08T09-10-11111111.jsonl") {
  writeFileSync(join(G, "projects.json"), JSON.stringify({ projects: { "/home/u/proj": name } }));
  mkdirSync(join(G, "tmp", name, "chats"), { recursive: true });
  writeFileSync(join(G, "tmp", name, ".project_root"), "/home/u/proj");
  const p = join(G, "tmp", name, "chats", file);
  writeFileSync(p, text);
  return p;
}

// ---------- Verlauf ----------
test("Verlauf: Nachrichten, Werkzeuge, Änderung, Plan, Modell und Kontext", () => {
  const i = parseGemini(fixture("session.jsonl"), "/home/u/proj");
  const feed = i.feed.map((f: any) => [f.t, f.v ?? f.k ?? f.f, f.a ?? null, f.s ?? null]);
  expect(feed).toEqual([
    ["user", "bitte RUNCMD", null, null],
    ["tool", "Bash", "echo hallo-welt", "ok"],
    ["text", "Antwort 3 auf:", null, null],
    ["user", "WRITEFILE", null, null],
    ["tool", "Write", "a.txt", "ok"],
    ["diff", "a.txt", null, null],
    ["text", "Antwort 5 auf:", null, null],
    ["user", "TODO", null, null],
    ["text", "Antwort 7 auf:", null, null],
  ]);
  const d: any = i.feed.find((f: any) => f.t === "diff");
  expect(d).toMatchObject({ add: 2, del: 1, lines: ["@@ -1,1 +1,2 @@", "-alt", "+zeile1", "+zeile2"] });
  expect(i.changes).toHaveLength(1);
  expect(i.plan).toEqual([["Erster Schritt", "done"], ["Zweiter Schritt", "run"]]);
  expect(i.model).toBe("gemini-2.5-flash");
  expect(i.ctx).toBe(1234);
  expect(i.openTool).toBeNull();
  expect(i.last).toBe(Date.parse("2026-12-08T09:10:06.030Z"));
});

test("Verlauf: spätere Fassung einer Nachricht ersetzt die frühere, Kontext und Kopf-Updates werden übersprungen", () => {
  const { head, msgs } = geminiMessages(fixture("session.jsonl"));
  expect(head.sessionId).toBe(SID);
  expect(new Set(msgs.map(m => m.id)).size).toBe(msgs.length);
  // <session_context> ist keine Nachricht des Nutzers
  expect(parseGemini(fixture("session.jsonl")).feed.some((f: any) => /session_context/.test(f.v || ""))).toBe(false);
});

test("Verlauf: offenes Werkzeug (wartet auf Freigabe), Fehler, Browser-Werkzeug, Antwortknöpfe", () => {
  const lines = [
    { sessionId: SID, startTime: "2026-12-08T10:00:00.000Z", kind: "main" },
    { id: "u1", timestamp: "2026-12-08T10:00:01.000Z", type: "user", content: [{ text: "Los" }] },
    { id: "g1", timestamp: "2026-12-08T10:00:02.000Z", type: "gemini", content: "Mache ich.\n\n```antworten\n[{\"label\":\"Ja\",\"text\":\"Ja bitte\"},{\"label\":\"Nein\",\"text\":\"Nein danke\"}]\n```", model: "gemini-3.5-flash",
      toolCalls: [
        { id: "t0", name: "mcp_browser_browser_navigate", args: { url: "https://example.com" }, status: "success", timestamp: "2026-12-08T10:00:02.500Z" },
        { id: "t1", name: "read_file", args: { absolute_path: "/w/x.ts" }, status: "error" },
        { id: "t2", name: "run_shell_command", args: { command: "rm -rf build" }, status: "awaiting_approval" },
      ] },
  ].map(o => JSON.stringify(o)).join("\n");
  const i = parseGemini(lines, "/w");
  expect(i.feed.filter((f: any) => f.t === "tool").map((f: any) => [f.k, f.a, f.s])).toEqual([
    ["mcp__browser__browser_navigate", "https://example.com", "ok"], ["Read", "x.ts", "err"], ["Bash", "rm -rf build", "run"],
  ]);
  expect(i.openTool).toBe("Bash");
  expect(i.browserAt).toBe(Date.parse("2026-12-08T10:00:02.500Z"));
  const t: any = i.feed.find((f: any) => f.t === "text");
  expect(t.v.trim()).toBe("Mache ich.");
  expect(t.opts.map((o: any) => o.label)).toEqual(["Ja", "Nein"]);
});

test("Verlauf: ältere Gemini-Versionen mit einer JSON-Datei (messages)", () => {
  const old = JSON.stringify({ sessionId: SID, startTime: "2026-01-01T00:00:00Z", messages: [
    { id: "a", timestamp: "2026-01-01T00:00:01Z", type: "user", content: "Hallo" },
    { id: "b", timestamp: "2026-01-01T00:00:02Z", type: "gemini", content: "Hi" },
  ] }, null, 2);
  expect(parseGemini(old).feed.map((f: any) => f.v)).toEqual(["Hallo", "Hi"]);
});

test("Datei zur Sitzung: über das Kürzel im Namen, geprüft am Kopf; Lesen, Zeit, gibt es sie", async () => {
  const p = seed();
  // Eine andere Sitzung mit demselben Kürzel zählt nicht
  writeFileSync(join(G, "tmp", "proj", "chats", "session-2026-12-08T09-11-11111111.jsonl"), JSON.stringify({ sessionId: "11111111-9999-3333-4444-555555555555" }) + "\n");
  expect(geminiPath(SID, G)).toBe(p);
  expect(geminiPath("11111111-0000-0000-0000-000000000000", G)).toBeNull();
  expect(geminiPath("../../etc/passwd", G)).toBeNull();
  expect(geminiSessionExists(SID, G)).toBe(true);
  expect(geminiMtime(SID, G)).toBeGreaterThan(0);
  const i = await readGemini(SID, "/home/u/proj", G);
  expect(i?.feed.length).toBe(9);
  // Zwischengespeichert, solange sich die Datei nicht ändert
  expect(await readGemini(SID, "/home/u/proj", G)).toBe(i);
});

test("gemeinsame Schnittstelle (agentlogs) kennt Gemini", async () => {
  const old = process.env.GEMINI_CLI_HOME;
  process.env.GEMINI_CLI_HOME = T;
  try {
    seed();
    expect(agentSessionExists("gemini", SID)).toBe(true);
    expect(agentLogMtime("gemini", SID)).toBeGreaterThan(0);
    expect((await readAgentLog("gemini", SID, "/home/u/proj"))?.plan).toHaveLength(2);
  } finally { if (old === undefined) delete process.env.GEMINI_CLI_HOME; else process.env.GEMINI_CLI_HOME = old; }
});

test("Suche: Treffer in deinen Nachrichten und den Antworten, mit Ordner aus projects.json", async () => {
  seed();
  const r = await searchGemini("WRITEFILE", G);
  expect(r).toHaveLength(1);
  expect(r[0]).toMatchObject({ sessionId: SID, kind: "gemini", cwd: "/home/u/proj", project: "proj" });
  expect(r[0].hits[0].role).toBe("du");
  expect(await searchGemini("gibtsnicht-xyz", G)).toEqual([]);
});

// ---------- Sitzung eines Fensters ----------
test("Kennung aus der Befehlszeile: --session-id, --resume, -r, mit =", () => {
  expect(sessionFromArgs(["--skip-trust", "--session-id", SID, "-m", "auto"])).toBe(SID);
  expect(sessionFromArgs(["--resume", SID])).toBe(SID);
  expect(sessionFromArgs(["-r", SID.toUpperCase()])).toBe(SID);
  expect(sessionFromArgs(["--resume=" + SID])).toBe(SID);
  expect(sessionFromArgs(["--resume", "latest"])).toBeNull();
  expect(sessionFromArgs(["-p", SID])).toBeNull();
});

test("Gemini-Prozesse erkennen: node mit Skript, Neustart von Gemini selbst, sonst nicht", () => {
  expect(geminiArgs(["node", "/usr/local/bin/gemini", "--skip-trust", "--session-id", SID])).toEqual(["--skip-trust", "--session-id", SID]);
  expect(geminiArgs(["/usr/bin/node", "--max-old-space-size=8192", "/usr/local/lib/node_modules/@google/gemini-cli/bundle/gemini.js", "-r", SID])).toEqual(["-r", SID]);
  expect(geminiArgs(["bash", "-c", "gemini"])).toBeNull();
  expect(geminiArgs(["vim", "gemini.js"])).toBeNull();
  expect(geminiArgs(["node", "/srv/app.js"])).toBeNull();
});

test("Ersatzsuche: Kennung aus dem Prozess, sonst die neueste Sitzung im Ordner seit dem Start, belegte übersprungen", () => {
  const start = Date.parse("2026-12-08T09:00:00Z");
  seed();
  const other = "22222222-2222-3333-4444-555555555555";
  writeFileSync(join(G, "tmp", "proj", "chats", "session-2026-12-08T09-20-22222222.jsonl"), JSON.stringify({ sessionId: other, startTime: "2026-12-08T09:20:00.000Z" }) + "\n");
  // vor dem Prozessstart begonnen: zählt nicht
  writeFileSync(join(G, "tmp", "proj", "chats", "session-2026-12-07T09-20-33333333.jsonl"), JSON.stringify({ sessionId: "33333333-2222-3333-4444-555555555555", startTime: "2026-12-07T09:20:00.000Z" }) + "\n");
  expect(guessGeminiSession(start, "/home/u/proj", new Set(), G)).toBe(other);
  expect(guessGeminiSession(start, "/home/u/proj", new Set([other]), G)).toBe(SID);
  expect(guessGeminiSession(start, "/home/u/anders", new Set(), G)).toBeNull();
  expect(geminiProjects(G)).toEqual({ "/home/u/proj": "proj" });

  const procs = (args: string[]) => () => [{ pid: 1, pane: "w1:p1", start, args }];
  const a = { id: "w1:p1", kind: "gemini", cwd: "/home/u/proj" };
  expect(geminiSessionFallback(a, [], start + 1, procs(["--skip-trust", "--session-id", SID]), G)).toBe(SID);
  // im Abstand von 5 s gemerkt
  expect(geminiSessionFallback(a, [], start + 2, procs([]), G)).toBe(SID);
  expect(geminiSessionFallback({ ...a, id: "w1:p2" }, [{ id: "w1:p1", sessionId: other }], start + 3, () => [{ pid: 2, pane: "w1:p2", start, args: [] }], G)).toBe(SID);
  // Andere Art oder kein Prozess im Fenster
  expect(geminiSessionFallback({ ...a, kind: "codex", id: "w1:p3" }, [], start, procs([]), G)).toBeNull();
  expect(geminiSessionFallback({ ...a, id: "w1:p4" }, [], start, () => [], G)).toBeNull();
});

// ---------- Modelle ----------
test("Modelle: Liste von Gemini lesen, ungültige Namen verwerfen, Anzeige aus der eingebauten Liste", () => {
  const out = 'Loaded cached credentials.\n' + JSON.stringify([
    { modelId: "auto", id: "auto", name: "Auto", displayName: "Auto", description: "Let Gemini CLI decide" },
    { id: "gemini-2.5-pro", displayName: "gemini-2.5-pro", description: "" },
    { id: "gemini-3-pro-preview", displayName: "gemini-3-pro-preview" },
    { id: "-rm", displayName: "böse" }, { id: "gemini-2.5-pro" },
  ]);
  expect(parseGeminiModels(out)).toEqual([
    { id: "auto", name: "Auto", desc: "Gemini CLI wählt je Aufgabe das passende Modell" },
    { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", desc: "Bewährt, auch ohne Vorschauzugang" },
    { id: "gemini-3-pro-preview", name: "Gemini 3 Pro", desc: "" },
  ]);
  // Liste mit Vorschauzugang, wie Gemini CLI 0.72.1 sie liefert
  const top = JSON.stringify(["auto", "gemini-3.1-pro-preview-customtools", "gemini-3-flash-preview", "gemini-2.5-pro", "gemini-3.8-flash", "gemini-3.5-flash-lite"].map(id => ({ id, displayName: id, description: "" })));
  expect(parseGeminiModels(top).map(m => m.name)).toEqual(["Auto", "Gemini 3.1 Pro", "Gemini 3 Flash", "Gemini 2.5 Pro", "Gemini 3.8 Flash", "Gemini 3.5 Flash-Lite"]);
  expect(parseGeminiModels(top).every(m => m.desc)).toBe(true);
  // Eingebaute Liste: die stärksten Modelle vorn
  expect(GEMINI_FALLBACK.slice(0, 3).map(m => m.id)).toEqual(["auto", "gemini-3.1-pro-preview", "gemini-3.8-flash"]);
  expect(parseGeminiModels("kein json")).toEqual([]);
});

test("Modellliste nur mit Konto holen: angemeldet, API-Schlüssel oder Vertex, sonst die eingebaute Liste", () => {
  expect(geminiCanListModels(G, {})).toBe(false);
  expect(geminiCanListModels(G, { GEMINI_API_KEY: "k" })).toBe(true);
  writeFileSync(join(G, "settings.json"), JSON.stringify({ security: { auth: { selectedType: "oauth-personal" } } }));
  expect(geminiCanListModels(G, {})).toBe(false);
  writeFileSync(join(G, "oauth_creds.json"), JSON.stringify({ refresh_token: "r" }));
  expect(geminiCanListModels(G, {})).toBe(true);
  rmSync(join(G, "oauth_creds.json"));
  writeFileSync(join(G, "settings.json"), JSON.stringify({ security: { auth: { selectedType: "vertex-ai" } } }));
  expect(geminiCanListModels(G, {})).toBe(true);
});

test("Modellliste im Zustandsordner: holen, merken, sonst die eingebaute Liste; Katalog mit Vorgabe aus settings.json", async () => {
  expect(geminiModels(T)).toEqual(GEMINI_FALLBACK);
  expect(await refreshGeminiModels(T, async () => ({ code: 1, out: "" }))).toBe(false);
  expect(await refreshGeminiModels(T, async cmd => { expect(cmd).toEqual(["gemini", "models", "list", "-o", "json"]); return { code: 0, out: JSON.stringify([{ id: "auto" }, { id: "gemini-3-pro" }]) }; })).toBe(true);
  expect(geminiModels(T).map(m => m.id)).toEqual(["auto", "gemini-3-pro"]);
  expect(JSON.parse(readFileSync(join(T, "gemini-models.json"), "utf8")).models).toHaveLength(2);

  let c = geminiCatalog(T, G);
  expect(c).toMatchObject({ engine: "gemini", name: "Gemini", model: "auto", hint: "" });
  expect(c.models.every(m => m.efforts.length === 0)).toBe(true);
  writeFileSync(join(G, "settings.json"), JSON.stringify({ model: { name: "gemini-2.5-flash" } }));
  expect(geminiDefaultModel(G)).toBe("gemini-2.5-flash");
  c = geminiCatalog(T, G);
  expect(c.model).toBe("gemini-2.5-flash");
  expect(c.models.map(m => m.id)).toContain("gemini-2.5-flash");
  // Im Gesamtkatalog nur, wenn Gemini eingerichtet ist
  expect(catalogOf(catalogs({ kinds: ["claude"], home: T, stateDir: T }), "gemini")).toBeNull();
  expect(catalogOf(catalogs({ kinds: ["claude", "gemini"], home: T, stateDir: T, geminiDir: G }), "gemini")?.engine).toBe("gemini");
  // Auswahl prüfen und Startargumente
  expect(pick(c, { model: "gemini-3-pro" }, true)).toEqual({ model: "gemini-3-pro", effort: undefined });
  expect(pick(c, { model: "gibtsnicht" }, true)).toBe("Unbekanntes Modell für Gemini");
  expect(engineArgs("gemini", { model: "gemini-3-pro", effort: "high" })).toEqual(["-m", "gemini-3-pro"]);
  expect(engineArgs("gemini", { model: "-x" })).toEqual([]);
});

// ---------- Konto ----------
test("Konto: angemeldet mit Google (Adresse aus google_accounts.json), sonst nicht", () => {
  expect(geminiAccount(G)).toEqual({ loggedIn: false, account: null, method: null });
  writeFileSync(join(G, "oauth_creds.json"), JSON.stringify({ refresh_token: "r", access_token: "a" }));
  expect(geminiAccount(G)).toEqual({ loggedIn: true, account: null, method: "google" });
  writeFileSync(join(G, "google_accounts.json"), JSON.stringify({ active: "alex@example.com", old: [] }));
  expect(geminiAccount(G).account).toBe("alex@example.com");
});

test("Anmeldung mit Google vorwählen: nur ohne gewählte Art, kaputtes JSON bleibt unangetastet", () => {
  preselectGoogleLogin(G);
  expect(JSON.parse(readFileSync(join(G, "settings.json"), "utf8"))).toEqual({ security: { auth: { selectedType: "oauth-personal" } } });
  writeFileSync(join(G, "settings.json"), JSON.stringify({ ui: { theme: "x" }, security: { auth: { selectedType: "gemini-api-key" } } }));
  preselectGoogleLogin(G);
  expect(JSON.parse(readFileSync(join(G, "settings.json"), "utf8")).security.auth.selectedType).toBe("gemini-api-key");
  writeFileSync(join(G, "settings.json"), "{ // Kommentar\n}");
  expect(() => preselectGoogleLogin(G)).toThrow("kein gültiges JSON");
  expect(readFileSync(join(G, "settings.json"), "utf8")).toBe("{ // Kommentar\n}");
});

test("Anmeldeseite: nur accounts.google.com wird weitergereicht", () => {
  const url = "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fcodeassist.google.com%2Fauthcode&access_type=offline&code_challenge=x&state=y&response_type=code&client_id=z.apps.googleusercontent.com";
  expect(parseLogin("gemini", "Please visit the following URL to authorize the application:\n\n" + url + "\n\nEnter the authorization code: ")).toEqual({ url, code: null });
  expect(parseLogin("gemini", "visit https://accounts.google.evil.com/o/oauth2/x").url).toBeNull();
  expect(ACCOUNT_PROVIDERS).toContain("gemini");
});

// Gefälschtes "script" (Pseudo-Terminal) mit Gemini darin: Adresse, Code lesen (Enter ist \r), Zugangsdaten schreiben,
// danach läuft es weiter wie die echte Oberfläche
function fakeBins(T: string, H: string, ok = "4/good-code") {
  const BIN = join(T, "bin"); mkdirSync(BIN);
  for (const t of ["sleep", "mkdir", "cat"]) symlinkSync(Bun.which(t)!, join(BIN, t));
  writeFileSync(join(BIN, "gemini"), "#!/bin/sh\nexit 0\n"); chmodSync(join(BIN, "gemini"), 0o755);
  writeFileSync(join(BIN, "script"), `#!/bin/bash
[ "$*" = "-qfec gemini --skip-trust /dev/null" ] || { echo "falscher Aufruf: $*" >&2; exit 9; }
[ "$NO_BROWSER" = true ] || { echo "NO_BROWSER fehlt" >&2; exit 8; }
printf '\\x1b[?1049hPlease visit the following URL to authorize the application:\\n\\nhttps://accounts.google.com/o/oauth2/v2/auth?state=abc&client_id=x\\n\\nEnter the authorization code: '
IFS= read -r -d $'\\r' c
if [ "$c" = "${ok}" ]; then
  mkdir -p "$HOME/.gemini"; echo '{"refresh_token":"r"}' > "$HOME/.gemini/oauth_creds.json"
  sleep 0.2; echo '{"active":"alex@example.com","old":[]}' > "$HOME/.gemini/google_accounts.json"
  while true; do sleep 1; done
fi
echo "Failed to authenticate with authorization code: invalid_grant" >&2
printf 'Please visit the following URL to authorize the application:\\n\\nhttps://accounts.google.com/o/oauth2/v2/auth?state=neu\\n\\nEnter the authorization code: '
read -r c2
`);
  chmodSync(join(BIN, "script"), 0o755);
  return new Accounts({ env: { PATH: BIN, HOME: H }, home: H });
}
const wait = async (f: () => boolean, ms = 6000) => { for (let i = 0; i < ms / 20 && !f(); i++) await Bun.sleep(20); return f(); };

test("Anmeldung: Adresse, Code im Pseudo-Terminal, fertig sobald die Zugangsdaten da sind, Prozess beendet", async () => {
  const H = join(T, "h"); mkdirSync(H);
  const acc = fakeBins(T, H);
  let done = "";
  acc.onDone = p => { done = p; };
  try {
    expect(await acc.status("gemini")).toEqual({ provider: "gemini", installed: true, loggedIn: false, account: null });
    const v = await acc.start("gemini");
    expect(v.needsCode).toBe(true);
    // Google-Anmeldung vorgewählt, damit Gemini nicht erst nach der Art fragt
    expect(JSON.parse(readFileSync(join(H, ".gemini", "settings.json"), "utf8")).security.auth.selectedType).toBe("oauth-personal");
    expect(await wait(() => acc.view("gemini")?.state === "waiting")).toBe(true);
    expect(acc.view("gemini")!.url).toBe("https://accounts.google.com/o/oauth2/v2/auth?state=abc&client_id=x");
    await acc.submitCode("gemini", "4/good-code");
    expect(await wait(() => acc.view("gemini")?.state === "done")).toBe(true);
    expect(acc.view("gemini")!.account).toBe("alex@example.com");
    expect(done).toBe("gemini");
    expect(await acc.status("gemini")).toEqual({ provider: "gemini", installed: true, loggedIn: true, account: "alex@example.com" });
  } finally { acc.cancelAll(); }
});

test("Anmeldung: falscher Code scheitert mit Hinweis, neue Anmeldung geht", async () => {
  const H = join(T, "h"); mkdirSync(H);
  const acc = fakeBins(T, H);
  try {
    await acc.start("gemini");
    expect(await wait(() => acc.view("gemini")?.state === "waiting")).toBe(true);
    await expect(acc.submitCode("gemini", "zwei worte")).rejects.toThrow("Code sieht nicht richtig aus");
    await acc.submitCode("gemini", "4/falsch");
    expect(await wait(() => acc.view("gemini")?.state === "failed")).toBe(true);
    expect(acc.view("gemini")!.error).toBe("Der Code wurde nicht angenommen, bitte die Anmeldung neu starten");
    await acc.start("gemini");
    expect(await wait(() => acc.view("gemini")?.state === "waiting")).toBe(true);
  } finally { acc.cancelAll(); }
});

test("Einrichtungsassistent bietet Gemini an, wenn es als Agent gewählt ist", () => {
  expect(setupSteps({ kinds: ["claude", "gemini"], gh: true })).toEqual(["claude", "gemini", "gh"]);
  expect(setupSteps({ kinds: ["codex"] })).toEqual(["codex"]);
});

// ---------- Freigabe-Dialog ----------
test("Freigabe für einen Befehl: Werkzeug, Frage, Befehl, Optionen, markierte Option", () => {
  const d = parseDialog(fixture("shell-dialog.txt"))!;
  expect(d).toMatchObject({ kind: "permission", title: "Shell", question: "Allow execution of [Shell]?", detail: "touch neu.txt && rm -f neu.txt",
    options: ["Allow once", "Allow for this session", "No, suggest changes"], cursor: 1, freeText: null });
  expect(d.nav).toBeUndefined();   // Ziffern wählen bei Gemini sofort
  // Gleicher Dialog, gleicher Hash; anderer Befehl, anderer Hash
  expect(parseDialog(fixture("shell-dialog.txt"))!.hash).toBe(d.hash);
  expect(parseDialog(fixture("shell-dialog.txt").replace(/touch neu.txt/g, "touch alt.txt"))!.hash).not.toBe(d.hash);
});

test("Freigabe für eine Dateiänderung: vier Optionen, Beschreibung im Detail; zweite Option markiert", () => {
  const d = parseDialog(fixture("edit-dialog.txt"))!;
  expect(d).toMatchObject({ title: "WriteFile", question: "Apply this change?", detail: "Writing to a.txt\nNo changes detected.",
    options: ["Allow once", "Allow for this session", "Modify with external editor", "No, suggest changes"], cursor: 1 });
  const moved = fixture("edit-dialog.txt").replace("│ ● 1. Allow once ", "│   1. Allow once ").replace("│   2. Allow for this session", "│ ● 2. Allow for this session");
  expect(parseGeminiDialog(moved.split("\n"))!.cursor).toBe(2);
});

test("Kein Gemini-Dialog: erledigtes Werkzeug im Rahmen, Liste ohne Frage", () => {
  expect(parseGeminiDialog(["╭────╮", "│ ✓  Shell echo hi │", "│ hi │", "╰────╯"])).toBeNull();
  expect(parseGeminiDialog(["╭────╮", "│ Schritte │", "│ 1. Bauen │", "│ 2. Testen │", "╰────╯"])).toBeNull();
});

// ---------- Hintergrund-KI und Aufträge ----------
test("Hintergrund-KI: gemini -p mit JSON-Ausgabe, Modell, ohne Rückfragen-Werkzeuge; Fehler aus der Antwort", async () => {
  expect(geminiRunArgs("-x Frage", { model: "gemini-2.5-pro" })).toEqual(["gemini", "--skip-trust", "--output-format", "json", "-m", "gemini-2.5-pro", "--prompt=-x Frage"]);
  expect(geminiRunArgs("x", { write: true })).toEqual(["gemini", "--skip-trust", "--output-format", "json", "--approval-mode", "yolo", "--prompt=x"]);
  expect(parseGeminiRun('Loaded cached credentials.\n{"session_id":"s","response":" Hallo \\n","stats":{}}')).toEqual({ text: "Hallo", error: "" });
  expect(parseGeminiRun('{"session_id":"s","error":{"type":"FatalAuthenticationError","message":"Bitte anmelden"}}')).toEqual({ text: "", error: "Bitte anmelden" });

  const calls: { cmd: string[]; cwd: string }[] = [];
  const spawn: Spawn = async (cmd, cwd) => { calls.push({ cmd, cwd }); return { code: 0, out: JSON.stringify({ response: "bereit" }), err: "" }; };
  const ctx = { provider: "gemini" as const, settings: { provider: "gemini" as const, baseUrl: "", model: "" }, key: "", spawn };
  expect(await complete(ctx, { system: "S", user: "U", model: "auto" })).toBe("bereit");
  expect(calls[0]).toEqual({ cmd: ["gemini", "--skip-trust", "--output-format", "json", "-m", "auto", "--prompt=S\n\nU"], cwd: "/tmp" });
  const bad: Spawn = async () => ({ code: 1, out: '{"error":{"message":"Quota exceeded"}}', err: "" });
  await expect(complete({ ...ctx, spawn: bad }, { system: "S", user: "U" })).rejects.toThrow("Quota exceeded");

  const j = await runGeminiJob(spawn, "Auftrag", "/w/proj", 1000, "gemini-2.5-pro");
  expect(j).toEqual({ code: 0, text: "bereit", cost: 0, ok: true, err: "" });
  expect(calls[1]).toEqual({ cmd: ["gemini", "--skip-trust", "--output-format", "json", "-m", "gemini-2.5-pro", "--approval-mode", "yolo", "--prompt=Auftrag"], cwd: "/w/proj" });
});

test("Hintergrund-KI: Gemini als Anbieter wählbar, automatisch nach Claude und Codex; Aufträge und Gespräch", async () => {
  const s = { provider: "auto" as const, baseUrl: "", model: "" };
  expect(PROVIDERS).toContain("gemini");
  expect(JOB_ENGINES).toContain("gemini");
  expect(pickProvider(s, ["gemini", "opencode"])).toBe("gemini");
  expect(pickProvider(s, ["codex", "gemini"])).toBe("codex");
  expect(pickProvider({ ...s, baseUrl: "http://x/v1", model: "m" }, ["gemini", "opencode"])).toBe("gemini");
  expect(pickProvider({ ...s, provider: "gemini" }, ["claude"])).toBeNull();
  // Gespräch: ganzer Verlauf als ein Aufruf
  const spawn: Spawn = async cmd => ({ code: 0, out: JSON.stringify({ response: "Antwort: " + cmd[cmd.length - 1].split("\n").pop() }), err: "" });
  const start = talkStarter({ provider: "gemini", settings: s, key: "", spawn }, () => { throw new Error("nicht Claude"); });
  const p = start("auto", "System");
  p.write(JSON.stringify({ type: "user", message: { role: "user", content: "Hallo" } }));
  const it = p.lines[Symbol.asyncIterator]();
  const lines: any[] = [];
  for (let i = 0; i < 2; i++) lines.push(JSON.parse((await it.next()).value));
  expect(lines[1]).toEqual({ type: "result", result: "Antwort: DU:" });
  p.kill();
});

// ---------- Agent starten, fortsetzen, übergeben ----------
test("Start: --skip-trust und eine eigene Sitzungskennung; fortgesetzte Sitzungen behalten ihre", () => {
  expect(AGENT_KINDS.has("gemini")).toBe(true);
  expect(Actions.geminiArgs(["-m", "auto"], () => SID)).toEqual(["--skip-trust", "-m", "auto", "--session-id", SID]);
  expect(Actions.geminiArgs(["--resume", SID, "-m", "auto"], () => "x")).toEqual(["--skip-trust", "--resume", SID, "-m", "auto"]);
  expect(Actions.geminiArgs(["--skip-trust", "--session-id", SID])).toEqual(["--skip-trust", "--session-id", SID]);
  expect(Actions.resumeArgs("gemini", SID)).toEqual(["--resume", SID]);
});

test("Neuer Gemini-Agent über herdr: kind gemini, Modell aus dem Katalog, Kennung, Fortsetzen mit neuem Modell", async () => {
  const calls: { m: string; p: any }[] = [];
  let agents: any[] = [];
  const call = async (m: string, p: any) => {
    calls.push({ m, p });
    if (m === "workspace.create") return { workspace: { workspace_id: "w9" }, tab: { tab_id: "t9" } };
    if (m === "pane.list") return { panes: [{ pane_id: "w9:p1", tab_id: "t9" }] };
    if (m === "pane.get") return { pane: {} };
    return {};
  };
  const a = new Actions(call, () => ({ ok: true, agents, shells: [], spaces: [] }), 0, () => 0);
  a.catalogs = () => [geminiCatalog(T, G)];
  const pane = await a.startAgent({ cwd: "/home/u/proj", agent: "gemini", model: "gemini-2.5-pro" });
  expect(pane).toBe("w9:p1");
  const st = calls.find(c => c.m === "agent.start")!.p;
  expect(st.kind).toBe("gemini");
  expect(st.args.slice(0, 4)).toEqual(["--skip-trust", "-m", "gemini-2.5-pro", "--session-id"]);
  expect(st.args[4]).toMatch(/^[0-9a-f-]{36}$/);
  await expect(a.startAgent({ cwd: "/home/u/proj", agent: "gemini", model: "gibtsnicht" })).rejects.toThrow("Unbekanntes Modell für Gemini");
  // Modell wechseln: beenden und dieselbe Sitzung mit dem neuen Modell fortsetzen
  agents = [{ id: "w9:p1", kind: "gemini", cwd: "/home/u/proj", sessionId: SID, status: "idle" }];
  calls.length = 0;
  await a.setConfig("w9:p1", { model: "auto" });
  expect(calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--skip-trust", "--resume", SID, "-m", "auto"]);
  await expect(a.setConfig("w9:p1", { mode: "plan" })).rejects.toThrow("Einen Modus gibt es bei Gemini nicht");
});

test("Übergabe an den Rechner, Schlafen, Befehle, Tipps", () => {
  expect(handoffCommand("gemini", "/home/u/proj", SID)).toBe("cd '/home/u/proj' && gemini --resume " + SID);
  expect(RESUME_KINDS.has("gemini")).toBe(true);
  const cmds = listCommands(T, "", "gemini").map(c => c.name);
  expect(cmds).toEqual(expect.arrayContaining(["compress", "init", "memory", "model", "quit", "resume", "stats"]));
  expect(cmds).not.toContain("rename");
  const root = join(import.meta.dir, "..");
  expect(catalog(root, "gemini").length).toBeGreaterThanOrEqual(5);
  expect(nextTip(root, T, "gemini")?.tag).toBe("Gemini-Tipp");
});

// ---------- Bausteine und Einstellungen ----------
test("Bausteine: Gemini als Agent erkennen, schalten, Regeldatei ~/.gemini/GEMINI.md", () => {
  const which = (c: string) => (["claude", "gemini"].includes(c) ? "/bin/" + c : null);
  expect(loadFeatures(T, T, which).kinds).toEqual(["claude", "gemini"]);
  saveFeatures(T, { kinds: ["gemini", "unbekannt"] });
  expect(loadFeatures(T, T, which).kinds).toEqual(["gemini"]);
  expect(RULE_FILES.gemini("/home/u")).toBe("/home/u/.gemini/GEMINI.md");
  expect(answersState(T, ["gemini"])).toEqual({ state: "aus", agents: { gemini: "aus" } });
});

test("Browser-MCP in Gemini: aus ~/.gemini/settings.json", () => {
  const j = { mcpServers: { browser: { command: "npx", args: ["-y", "@playwright/mcp@0.0.84", "--cdp-endpoint", "http://127.0.0.1:9222", "--output-dir", "/h/.cache/playwright-mcp"] } } };
  expect(parseGeminiMcp(JSON.stringify(j))).toEqual({ connected: false, status: "eingetragen", version: "0.0.84", cdp: "http://127.0.0.1:9222", outputDir: "/h/.cache/playwright-mcp" });
  expect(parseGeminiMcp(JSON.stringify({ ...j, mcp: { excluded: ["browser"] } }))!.status).toBe("aus");
  expect(parseGeminiMcp("{}")).toBeNull();
  expect(parseGeminiMcp("kaputt")).toBeNull();
});

