// Antigravity CLI (agy) als weiterer Agent: Verlauf, Suche, Modelle mit Effort, Konto, Anmeldung, Dialoge, Hintergrund-KI, Start.
// Die Fixtures stammen von agy 1.5.26 (Verlauf aus einer echten Sitzung, Dialoge aus einer herdr-Pane), anonymisiert.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, symlinkSync, existsSync, renameSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Database } from "bun:sqlite";
import { parseAgy, readAgy, agyMtime, agySessionExists, agyPath, searchAgy, agySummaries, parseAgyModels, agyModels, refreshAgyModels, AGY_FALLBACK, agyAccount, userText, splitAgyModel } from "../server/agy.ts";
import { parseDialog } from "../server/prompt.ts";
import { agyRunArgs, parseAgyRun, complete, runAgyJob, pickProvider, PROVIDERS, JOB_ENGINES, type Spawn } from "../server/ai.ts";
import { engineArgs, agyCatalog, pick } from "../server/models.ts";
import { Actions, AGENT_KINDS } from "../server/actions.ts";
import { Accounts, parseLogin, ACCOUNT_PROVIDERS } from "../server/accounts.ts";
import { setupSteps } from "../server/setup.ts";
import { handoffCommand } from "../server/handoff.ts";
import { listCommands } from "../server/commands.ts";
import { RESUME_KINDS } from "../server/sleep.ts";
import { loadFeatures, RULE_FILES, setAnswers, answersState } from "../server/features.ts";
import { nextTip, catalog } from "../server/agenttips.ts";
import { readAgentLog, agentLogMtime, agentSessionExists } from "../server/agentlogs.ts";

const FIX = join(import.meta.dir, "fixtures", "agy");
const SID = "5be6f96d-1111-2222-3333-444455556666";
const fixture = (f: string) => readFileSync(join(FIX, f), "utf8");

let T: string, A: string;
beforeEach(() => { T = mkdtempSync(join(tmpdir(), "agy-")); A = join(T, ".gemini", "antigravity-cli"); mkdirSync(A, { recursive: true }); });
afterEach(() => rmSync(T, { recursive: true, force: true }));

// ~/.gemini/antigravity-cli wie nach einer Unterhaltung in /home/u/proj
function seed(text = fixture("transcript_full.jsonl"), sid = SID, cwd = "/home/u/proj") {
  const d = join(A, "brain", sid, ".system_generated", "logs");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "transcript_full.jsonl"), text);
  const db = new Database(join(A, "conversation_summaries.db"));
  db.run("create table if not exists conversation_summaries (conversation_id text primary key, title text, preview text, step_count int, last_modified_time text, workspace_uris text, nesting_depth int default 0)");
  db.run("insert or replace into conversation_summaries values (?, ?, ?, 18, '2026-12-08 10:20:00.123456+00:00', ?, 0)", [sid, "Shell und Datei", "Führe den Shell-Befehl", JSON.stringify(["file://" + cwd])]);
  db.close();
  return join(d, "transcript_full.jsonl");
}

// ---------- Verlauf ----------
test("Verlauf: Nachrichten, Befehl, Lesen, Änderung als Diff, Rückfrage, Plan, Modell und Kontext", () => {
  const i = parseAgy(fixture("transcript_full.jsonl"), "/home/u/proj");
  const kinds = i.feed.map((f: any) => f.t + ":" + (f.k ?? ""));
  expect(kinds.slice(0, 5)).toEqual(["user:", "tool:Bash", "tool:Read", "tool:Edit", "diff:"]);
  expect((i.feed[0] as any).v).toMatch(/^Führe den Shell-Befehl/);
  expect((i.feed[1] as any).a).toBe("echo hallo-welt > out.txt");
  expect((i.feed[2] as any).a).toBe("a.txt");
  const d: any = i.feed[4];
  expect(d.f).toBe("a.txt");
  expect(d.add).toBeGreaterThan(0);
  expect(i.changes).toHaveLength(1);
  expect(i.feed.some((f: any) => f.t === "tool" && f.k === "Frage" && /Tee oder Kaffee/.test(f.a))).toBe(true);
  expect(i.feed.every((f: any) => f.t !== "tool" || f.s === "ok")).toBe(true);
  expect(i.plan).toEqual([["Schritt A", "done"], ["Schritt B", "run"]]);
  expect(i.model).toBe("gemini-4-hydrogen-high");
  expect(i.ctxTok).toBeGreaterThan(1000);
  expect(i.ctx).toBe(0);
  expect(i.openTool).toBeNull();
  expect(i.last).toBeGreaterThan(0);
});

test("Verlauf: deine Nachricht ohne Metadaten; offenes Werkzeug wartet auf Freigabe, Ablehnung ist ein Fehler", () => {
  expect(userText("<USER_REQUEST>\nHallo\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>")).toBe("Hallo");
  expect(userText("Nur Text <USER_SETTINGS_CHANGE>a</USER_SETTINGS_CHANGE>")).toBe("Nur Text");
  const at = "2026-12-08T10:33:03Z";
  const u = JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: at, content: "<USER_REQUEST>touch</USER_REQUEST>" });
  const call = JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: at, model: "gemini-4-hydrogen-high", input_tokens: 100, tool_calls: [{ name: "run_command", args: { CommandLine: "touch neu.txt" } }] });
  const open = parseAgy([u, call].join("\n"));
  expect(open.openTool).toBe("Bash");
  expect((open.feed[1] as any).s).toBe("run");
  const denied = JSON.stringify({ step_index: 2, source: "MODEL", type: "GENERIC", status: "ERROR", created_at: at, error: "user denied permission to run command" });
  const done = parseAgy([u, call, denied].join("\n"));
  expect(done.openTool).toBeNull();
  expect((done.feed[1] as any).s).toBe("err");
  const failed = JSON.stringify({ step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: at, content: "Command exited with code 2.\n\nCommand output:\nnein" });
  expect((parseAgy([u, call, failed].join("\n")).feed[1] as any).s).toBe("err");
  // kaputte Zeilen werden übersprungen
  expect(parseAgy("kein json\n" + u).feed).toHaveLength(1);
});

test("Datei zur Unterhaltung, Lesen, Zeit, gibt es sie; gemeinsame Schnittstelle (agentlogs)", async () => {
  const p = seed();
  expect(agyPath(SID, A)).toBe(p);
  expect(agyPath("../x", A)).toBeNull();
  expect(agySessionExists(SID, A)).toBe(true);
  expect(agySessionExists("11111111-1111-1111-1111-111111111111", A)).toBe(false);
  expect(agyMtime(SID, A)).toBeGreaterThan(0);
  const i = await readAgy(SID, "/home/u/proj", A);
  expect(i?.feed.length).toBeGreaterThan(5);
  expect(typeof agentLogMtime("agy", SID)).toBe("number");
  expect(typeof agentSessionExists("agy", SID)).toBe("boolean");
  expect(await readAgentLog("agy", "11111111-1111-1111-1111-111111111111", "/x")).toBeNull();
});

test("Suche: Treffer mit Ordner aus der Übersicht der Unterhaltungen", async () => {
  seed();
  expect(agySummaries(A).get(SID)).toMatchObject({ cwd: "/home/u/proj", title: "Shell und Datei" });
  const r = await searchAgy("Kaffee", A);
  expect(r).toHaveLength(1);
  expect(r[0]).toMatchObject({ sessionId: SID, kind: "agy", cwd: "/home/u/proj", project: "proj" });
  expect(r[0].hits[0].snippet).toContain("Kaffee");
  expect(await searchAgy("gibtesnirgends", A)).toEqual([]);
});

// ---------- Modelle ----------
test("Modelle: \"agy models\" zu Modellen mit Effort-Stufen, stärkste zuerst, Vorgabe high", () => {
  const out = "gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)\ngemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\n"
    + "gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-low\tGemini 4 Neon (Low)\n-boese\tX\nohne tab\n";
  const m = parseAgyModels(out);
  expect(m.map(x => x.id)).toEqual(["gemini-4-neon", "gemini-4-hydrogen"]);
  expect(m[1]).toMatchObject({ name: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"], effort: "high" });
  expect(m[0].efforts).toEqual(["low", "high"]);
  expect(splitAgyModel("gemini-4-neon-xhigh")).toEqual({ model: "gemini-4-neon", effort: "xhigh" });
  expect(splitAgyModel("anderes")).toEqual({ model: "anderes", effort: null });
});

test("Modellliste im Zustandsordner: holen, merken, sonst die eingebaute Liste; Katalog und Startargumente", async () => {
  expect(agyModels(T)).toEqual(AGY_FALLBACK);
  expect(await refreshAgyModels(T, async () => ({ code: 1, out: "Error: Please sign in to view available models." }))).toBe(false);
  expect(await refreshAgyModels(T, async cmd => { expect(cmd).toEqual(["agy", "models"]); return { code: 0, out: "gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-neon-max\tGemini 4 Neon (Max)\n" }; })).toBe(true);
  expect(agyModels(T).map(m => m.id)).toEqual(["gemini-4-neon"]);
  const cat = agyCatalog(T);
  expect(cat).toMatchObject({ engine: "agy", name: "Antigravity", model: "gemini-4-neon" });
  expect(pick(cat, { effort: "max" }, true)).toEqual({ model: "gemini-4-neon", effort: "max" });
  expect(pick(cat, { effort: "low" }, true)).toBe("Unbekannter Effort für dieses Modell");
  expect(engineArgs("agy", { model: "gemini-4-neon", effort: "high" })).toEqual(["--model", "gemini-4-neon", "--effort", "high"]);
  expect(engineArgs("agy", { model: "-x" })).toEqual([]);
});

// ---------- Konto und Anmeldung ----------
test("Konto: angemeldet, wenn die Anmeldedatei ein Token hat; Adresse aus id_token_email", () => {
  expect(agyAccount(A)).toEqual({ loggedIn: false, account: null });
  writeFileSync(join(A, "antigravity-oauth-token"), JSON.stringify({ token: { access_token: "a" }, auth_method: "oauth", id_token_email: "alex@example.com" }));
  expect(agyAccount(A)).toEqual({ loggedIn: true, account: "alex@example.com" });
  writeFileSync(join(A, "antigravity-oauth-token"), "kaputt");
  expect(agyAccount(A).loggedIn).toBe(false);
});

test("Anmeldeseite: nur accounts.google.com wird weitergereicht", () => {
  const url = "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=z&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=y";
  expect(parseLogin("agy", "Open this URL:\n" + url + "\nIf you aren't redirected …")).toEqual({ url, code: null });
  expect(parseLogin("agy", "https://accounts.google.evil.com/o/oauth2/x").url).toBeNull();
  expect(ACCOUNT_PROVIDERS).toContain("agy");
});

// Gefälschtes "script" mit agy darin: Auswahl der Anmeldung, Adresse, Code (Enter ist \r), Token schreiben, danach die erste
// Einrichtung (Farbschema, Nutzungsbedingungen mit vorab gesetztem Haken) und die Vertrauensfrage. Eingaben landen in keys.log.
function fakeBins(T: string, H: string, ok = "4/good-code") {
  const BIN = join(T, "bin"); mkdirSync(BIN);
  for (const t of ["sleep", "mkdir", "cat", "printf"]) { const w = Bun.which(t); if (w) symlinkSync(w, join(BIN, t)); }
  writeFileSync(join(BIN, "agy"), "#!/bin/sh\nexit 0\n"); chmodSync(join(BIN, "agy"), 0o755);
  writeFileSync(join(BIN, "script"), `#!/bin/bash
[ "$*" = "-qfec stty cols 1000 rows 50 2>/dev/null; exec agy /dev/null" ] || { echo "falscher Aufruf: $*" >&2; exit 9; }
L="$HOME/keys.log"
key() { IFS= read -r -d $'\\r' k; printf '%s|' "$k" >> "$L"; }
printf 'Select login method:\\n> 1. Google OAuth\\n  2. Use a Google Cloud project\\n'
key
printf 'Open this URL:\\nhttps://accounts.google.com/o/oauth2/auth?client_id=x&state=abc\\nIf you aren\\x27t redirected, paste the authorization code below:\\n'
IFS= read -r -d $'\\r' c
if [ "$c" != "${ok}" ]; then echo "Error: invalid_grant"; while true; do sleep 1; done; fi
mkdir -p "$HOME/.gemini/antigravity-cli"
echo '{"token":{"access_token":"a"},"auth_method":"oauth","id_token_email":"alex@example.com"}' > "$HOME/.gemini/antigravity-cli/antigravity-oauth-token"
printf 'Choose your color scheme\\n> Dark\\n'
key
printf 'Terms of Service & Data Use\\n[x] Yes, I agree to help improve Antigravity CLI\\n  [Done]\\n'
key
printf 'Terms of Service & Data Use\\n[ ] Yes, I agree to help improve Antigravity CLI\\n  [Done]\\n'
key
printf 'Accessing workspace:\\n/tmp/x\\nDo you trust the contents of this project?\\n> Yes, I trust this folder\\n'
while true; do sleep 1; done
`);
  chmodSync(join(BIN, "script"), 0o755);
  return new Accounts({ env: { PATH: BIN, HOME: H }, home: H });
}
const wait = async (f: () => boolean, ms = 8000) => { for (let i = 0; i < ms / 20 && !f(); i++) await Bun.sleep(20); return f(); };

test("Anmeldung: Google OAuth gewählt, Adresse, Code, Einrichtung ohne Datenfreigabe, fertig vor der Vertrauensfrage", async () => {
  const H = join(T, "h"); mkdirSync(H);
  const acc = fakeBins(T, H);
  let done = "";
  acc.onDone = p => { done = p; };
  try {
    expect(await acc.status("agy")).toEqual({ provider: "agy", installed: true, loggedIn: false, account: null });
    const v = await acc.start("agy");
    expect(v.needsCode).toBe(true);
    expect(await wait(() => acc.view("agy")?.state === "waiting")).toBe(true);
    expect(acc.view("agy")!.url).toBe("https://accounts.google.com/o/oauth2/auth?client_id=x&state=abc");
    await acc.submitCode("agy", "4/good-code");
    expect(await wait(() => acc.view("agy")?.state === "done")).toBe(true);
    expect(acc.view("agy")!.account).toBe("alex@example.com");
    expect(done).toBe("agy");
    // Enter für Google OAuth, Enter fürs Farbschema, Enter nimmt den Haken weg, dann runter, runter, rechts auf [Done]
    expect(readFileSync(join(H, "keys.log"), "utf8")).toBe("|||\x1b[B\x1b[B\x1b[C|");
    expect(await acc.status("agy")).toEqual({ provider: "agy", installed: true, loggedIn: true, account: "alex@example.com" });
  } finally { acc.cancelAll(); }
});

test("Anmeldung: falscher Code scheitert mit Hinweis", async () => {
  const H = join(T, "h"); mkdirSync(H);
  const acc = fakeBins(T, H);
  try {
    await acc.start("agy");
    expect(await wait(() => acc.view("agy")?.state === "waiting")).toBe(true);
    await acc.submitCode("agy", "4/falsch");
    expect(await wait(() => acc.view("agy")?.state === "failed")).toBe(true);
    expect(acc.view("agy")!.error).toBe("Der Code wurde nicht angenommen, bitte die Anmeldung neu starten");
  } finally { acc.cancelAll(); }
});

test("Konto wechseln: alte Anmeldung liegt beiseite, kommt bei Abbruch, falschem Code und Neustart zurück, sonst gilt die neue", async () => {
  const H = join(T, "h"), d = join(H, ".gemini/antigravity-cli"), f = join(d, "antigravity-oauth-token");
  mkdirSync(d, { recursive: true });
  const old = JSON.stringify({ token: { access_token: "alt" }, id_token_email: "alt@example.com" });
  writeFileSync(f, old);
  const acc = fakeBins(T, H), waiting = () => wait(() => acc.view("agy")?.state === "waiting");
  try {
    expect((await acc.start("agy")).swap).toBe(true);
    expect(await waiting()).toBe(true);
    expect(existsSync(f)).toBe(false);
    acc.cancel("agy");
    expect(readFileSync(f, "utf8")).toBe(old);
    // Ein laufender Agent schreibt seine alte Anmeldung neu, bevor der Code da ist: das ist keine neue Anmeldung
    await acc.start("agy"); await waiting();
    writeFileSync(f, old);
    await Bun.sleep(700);
    expect(acc.view("agy")!.state).toBe("waiting");
    await acc.submitCode("agy", "4/falsch");
    expect(await wait(() => acc.view("agy")?.state === "failed")).toBe(true);
    expect(await acc.status("agy")).toMatchObject({ loggedIn: true, account: "alt@example.com" });
    await acc.start("agy"); await waiting();
    await acc.submitCode("agy", "4/good-code");
    expect(await wait(() => acc.view("agy")?.state === "done")).toBe(true);
    expect(await acc.status("agy")).toMatchObject({ account: "alex@example.com" });
    expect(existsSync(f + ".herdr-alt")).toBe(false);
    // Server mitten im Wechsel beendet
    renameSync(f, f + ".herdr-alt");
    new Accounts({ env: {}, home: H });
    expect(existsSync(f)).toBe(true);
  } finally { acc.cancelAll(); }
}, 20_000);

test("Einrichtungsassistent bietet Antigravity an, wenn es als Agent gewählt ist", () => {
  expect(setupSteps({ kinds: ["agy"] } as any)).toContain("agy");
  expect(setupSteps({ kinds: ["claude"] } as any)).not.toContain("agy");
});

// ---------- Dialoge ----------
test("Freigabe für einen Befehl: Titel, Frage, Befehl, vier Optionen", () => {
  const d = parseDialog(fixture("perm.txt"))!;
  expect(d).toMatchObject({ kind: "permission", title: "Command", question: "Run this command?", detail: "echo test2 > t2.txt && cat t2.txt", cursor: 1, freeText: null });
  expect(d.options).toHaveLength(4);
  expect(d.options[0]).toBe("Yes, run command");
  expect(d.options[3]).toBe("No, cancel");
});

test("Rückfrage: Frage, Optionen, eigene Antwort; Vertrauensfrage mit Pfeiltasten", () => {
  const q = parseDialog(fixture("question.txt"))!;
  expect(q).toMatchObject({ kind: "question", question: "Welche Farbe magst du (Rot, Grün oder Blau)?", options: ["Rot", "Grün", "Blau", "Eigene Antwort"], freeText: 4, cursor: 1 });
  const t = parseDialog(fixture("trust.txt"))!;
  expect(t).toMatchObject({ kind: "trust", detail: "/tmp", options: ["Yes, I trust this folder", "No, exit"], cursor: 1, nav: "list" });
});

test("Kein Dialog: normales Eingabefeld", () => {
  expect(parseDialog("──────\n> \n──────\n? for shortcuts\n")).toBeNull();
});

// ---------- Hintergrund-KI und Aufträge ----------
test("Hintergrund-KI: agy --print mit JSON, Modell und Effort, nur Planen; Aufträge ohne Rückfragen; Fehler aus der Antwort", async () => {
  expect(agyRunArgs("-x Frage", { model: "gemini-4-neon", effort: "low" })).toEqual(["agy", "--output-format", "json", "--model", "gemini-4-neon", "--effort", "low", "--mode", "plan", "--print=-x Frage"]);
  expect(agyRunArgs("x", { write: true })).toEqual(["agy", "--output-format", "json", "--dangerously-skip-permissions", "--print=x"]);
  expect(parseAgyRun('{"conversation_id":"c","status":"SUCCESS","response":"OK\\n","usage":{}}')).toEqual({ text: "OK", error: "" });
  expect(parseAgyRun('{"status":"ERROR","error":"model x is not recognized"}')).toEqual({ text: "", error: "model x is not recognized" });

  const calls: { cmd: string[]; cwd: string }[] = [];
  const spawn: Spawn = async (cmd, cwd) => { calls.push({ cmd, cwd }); return { code: 0, out: JSON.stringify({ status: "SUCCESS", response: "bereit" }), err: "" }; };
  const ctx = { provider: "agy" as const, settings: { provider: "agy" as const, baseUrl: "", model: "" }, key: "", spawn };
  expect(await complete(ctx, { system: "S", user: "U", model: "gemini-4-hydrogen", effort: "low" })).toBe("bereit");
  expect(calls[0].cmd.at(-1)).toBe("--print=S\n\nU");
  const bad: Spawn = async () => ({ code: 1, out: '{"status":"ERROR","error":"Quota exceeded"}', err: "" });
  await expect(complete({ ...ctx, spawn: bad }, { system: "S", user: "U" })).rejects.toThrow("Quota exceeded");
  const j = await runAgyJob(spawn, "Auftrag", "/w/proj", 1000, { model: "gemini-4-hydrogen", effort: "high" });
  expect(j).toEqual({ code: 0, text: "bereit", cost: 0, ok: true, err: "" });
  expect(calls[1]).toEqual({ cmd: ["agy", "--output-format", "json", "--model", "gemini-4-hydrogen", "--effort", "high", "--dangerously-skip-permissions", "--print=Auftrag"], cwd: "/w/proj" });
  expect(PROVIDERS).toContain("agy");
  expect(JOB_ENGINES).toContain("agy");
  expect(pickProvider({ provider: "auto", baseUrl: "", model: "" }, ["opencode", "agy"])).toBe("agy");
});

// ---------- Agent starten, fortsetzen, übergeben ----------
test("Neuer Antigravity-Agent über herdr: kind agy, Modell und Effort, Fortsetzen mit --conversation", async () => {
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
  a.catalogs = () => [agyCatalog(T)];
  expect(AGENT_KINDS.has("agy")).toBe(true);
  await a.startAgent({ cwd: "/home/u/proj", agent: "agy", model: "gemini-4-hydrogen", effort: "xhigh" });
  const st = calls.find(c => c.m === "agent.start")!.p;
  expect(st.kind).toBe("agy");
  expect(st.args).toEqual(["--model", "gemini-4-hydrogen", "--effort", "xhigh"]);
  await expect(a.startAgent({ cwd: "/home/u/proj", agent: "agy", model: "gibtsnicht" })).rejects.toThrow("Unbekanntes Modell für Antigravity");
  agents = [{ id: "w9:p1", kind: "agy", cwd: "/home/u/proj", sessionId: SID, status: "idle" }];
  calls.length = 0;
  await a.setConfig("w9:p1", { effort: "low" });
  expect(calls.find(c => c.m === "agent.start")!.p.args).toEqual(["--conversation", SID, "--model", "gemini-4-hydrogen", "--effort", "low"]);
  await expect(a.setConfig("w9:p1", { mode: "plan" })).rejects.toThrow("Einen Modus gibt es bei Antigravity nicht");
  expect(Actions.resumeArgs("agy", SID)).toEqual(["--conversation", SID]);
});

test("Übergabe an den Rechner, Schlafen, Befehle, Tipps", () => {
  expect(handoffCommand("agy", "/home/u/proj", SID)).toBe("cd '/home/u/proj' && agy --conversation " + SID);
  expect(RESUME_KINDS.has("agy")).toBe(true);
  const cmds = listCommands(T, "", "agy").map(c => c.name);
  expect(cmds).toEqual(expect.arrayContaining(["compact", "effort", "model", "rename", "resume", "usage"]));
  const root = join(import.meta.dir, "..");
  expect(catalog(root, "agy").length).toBeGreaterThanOrEqual(5);
  expect(nextTip(root, T, "agy")?.tag).toBe("Antigravity-Tipp");
});

// ---------- Bausteine und Einstellungen ----------
test("Bausteine: Antigravity erkennen; Regeldatei ~/.gemini/GEMINI.md, Antwortknöpfe nur einmal", () => {
  const which = (c: string) => (["claude", "agy"].includes(c) ? "/bin/" + c : null);
  expect(loadFeatures(T, T, which).kinds).toEqual(["claude", "agy"]);
  expect(RULE_FILES.agy("/home/u")).toBe("/home/u/.gemini/GEMINI.md");
  const rule = join(T, "rule.md"); writeFileSync(rule, "Antwortknöpfe\n");
  const H = join(T, "home"); mkdirSync(H);
  // Antigravity an: die Datei bekommt die Regel genau einmal
  setAnswers(H, ["agy"], true, rule);
  const f = join(H, ".gemini", "GEMINI.md");
  expect(readFileSync(f, "utf8").match(/herdr-pocket:antworten:start/g)).toHaveLength(1);
  expect(answersState(H, ["agy"]).state).toBe("an");
  setAnswers(H, ["agy"], false, rule);
  expect(existsSync(f) ? readFileSync(f, "utf8") : "").not.toContain("antworten:start");
});
