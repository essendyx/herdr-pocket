// Konten der Agents und Werkzeuge im Einrichtungsassistenten: Claude (Abo), Codex (ChatGPT), Antigravity (Google), GitHub.
// Die Anmeldung läuft über die CLI selbst, ohne Terminal: Claude zeigt eine Adresse und erwartet den Code von der
// Anmeldeseite, Codex und GitHub zeigen eine Adresse und einen Einmalcode und warten, bis man ihn bestätigt hat.
// Antigravity (agy) meldet sich nur in einem Terminal an (ohne Browser, NO_BROWSER=true): die App gibt ihm per "script"
// ein Pseudo-Terminal, wählt "Google OAuth", reicht Adresse und Code durch und klickt
// danach die erste Einrichtung durch (Farbschema, Nutzungsbedingungen ohne Freigabe der Daten zur Verbesserung).
// Bei der Frage nach dem Ordner-Vertrauen ist alles erledigt; der Prozess wird beendet, ohne einem Ordner zu vertrauen.
// Ist schon ein Konto angemeldet, zeigt agy keine Anmeldeseite: beim Wechseln legt die App die Anmeldedatei beiseite und holt
// sie zurück, wenn die neue Anmeldung abgebrochen wird oder scheitert.
// Die App reicht Adresse und Code an die Oberfläche weiter und gibt nur geprüfte Codes an die CLI.
import { readFileSync, statSync } from "fs";
import { join } from "path";
import { runCmd, spawnGroup, killGroup } from "./proc.ts";
import { agyAccount, agyDir } from "./agy.ts";
import { existsSync, mkdtempSync, renameSync, rmSync } from "fs";
import { tmpdir } from "os";

export const ACCOUNT_PROVIDERS = ["claude", "codex", "agy", "gh"] as const;
export type AccountProvider = typeof ACCOUNT_PROVIDERS[number];
export class AccountError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export interface Account { provider: AccountProvider; installed: boolean; loggedIn: boolean; account: string | null }
export type LoginState = "starting" | "waiting" | "verifying" | "done" | "failed" | "cancelled";
export interface LoginView {
  provider: AccountProvider; state: LoginState; url: string | null; code: string | null; needsCode: boolean;
  error: string | null; account: string | null; startedAt: number;
  swap?: boolean;   // Antigravity: das bisherige Konto liegt beiseite und kommt bei Abbruch zurück
}

const BIN: Record<AccountProvider, string> = { claude: "claude", codex: "codex", agy: "agy", gh: "gh" };
const LOGIN: Record<AccountProvider, string[]> = {
  claude: ["claude", "auth", "login", "--claudeai"],
  codex: ["codex", "login", "--device-auth"],
  // Fester Befehl für script (läuft über sh -c), keine Eingaben des Nutzers darin; breites Terminal, damit die Adresse in einer Zeile steht
  agy: ["script", "-qfec", "stty cols 1000 rows 50 2>/dev/null; exec agy", "/dev/null"],
  gh: ["gh", "auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--skip-ssh-key"],
};
const STATUS: Record<AccountProvider, string[]> = {
  claude: ["claude", "auth", "status", "--json"],
  codex: ["codex", "login", "status"],
  agy: [],      // aus ~/.gemini/antigravity-cli/antigravity-oauth-token
  gh: ["gh", "auth", "status", "--hostname", "github.com"],
};
// Abmelden aus den Einstellungen. GitHub kann mehrere Konten halten: gezielt das aktive. Antigravity hat keinen Befehl
// dafür: die App löscht seine Anmeldedatei (siehe logout).
// gh widerruft den Token sonst auch bei GitHub (Kopien woanders werden ungültig); das nur auf ausdrücklichen Wunsch.
const LOGOUT: Partial<Record<AccountProvider, (who: string | null, revoke: boolean) => string[]>> = {
  claude: () => ["claude", "auth", "logout"],
  codex: () => ["codex", "logout"],
  gh: (who, revoke) => ["gh", "auth", "logout", "--hostname", "github.com", ...(who ? ["--user", who] : []), ...(revoke ? [] : ["--no-revoke"])],
};
export const canLogout = (p: AccountProvider) => p === "agy" || !!LOGOUT[p];
// Nur diese Anmeldeseiten werden weitergereicht, nie eine beliebige Adresse aus der Ausgabe
const URLS: Record<AccountProvider, RegExp> = {
  claude: /https:\/\/(?:claude\.ai|console\.anthropic\.com|platform\.claude\.com)\/[^\s'"<>]+/,
  codex: /https:\/\/auth\.openai\.com\/[^\s'"<>]+/,
  agy: /https:\/\/accounts\.google\.com\/o\/oauth2\/[^\s'"<>]+/,
  gh: /https:\/\/github\.com\/login\/device\b/,
};
const CODES: Partial<Record<AccountProvider, RegExp>> = {
  codex: /\b([A-Z0-9]{4,5}-[A-Z0-9]{4,6})\b/,
  gh: /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})\b/,
};

export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r/g, "");
}

export function parseLogin(p: AccountProvider, text: string): { url: string | null; code: string | null } {
  const url = text.match(URLS[p])?.[0] ?? null;
  const re = CODES[p];
  return { url, code: re ? text.match(re)?.[1] ?? null : null };
}

// E-Mail aus dem id_token von Codex (JWT, nur die Nutzlast lesen, nicht prüfen: dient nur der Anzeige)
function codexEmail(home: string, env: Record<string, string | undefined>): string | null {
  try {
    const a = JSON.parse(readFileSync(join(env.CODEX_HOME || join(home, ".codex"), "auth.json"), "utf8"));
    const tok = a?.tokens?.id_token;
    if (typeof tok !== "string") return null;
    const pl = JSON.parse(Buffer.from(tok.split(".")[1] || "", "base64url").toString("utf8"));
    const e = pl?.email || pl?.["https://api.openai.com/profile"]?.email;
    return typeof e === "string" ? e : null;
  } catch { return null; }
}

function lastLine(out: string): string {
  // Eingabeaufforderung und Hinweise der CLIs entfernen; stdout und stderr können in derselben Zeile landen
  const clean = stripAnsi(out).replace(/Paste code here if prompted\s*>\s*/gi, "\n");
  const lines = clean.split("\n").map(l => l.trim()).filter(l => l && !/^(Opening browser|If the browser|Open this URL|! First copy|! Failed to copy|No clipboard)/i.test(l) && !/^https?:\/\//.test(l));
  return (lines[lines.length - 1] || "").slice(0, 240);
}

interface Session { view: LoginView; proc: import("bun").Subprocess<"pipe", "pipe", "pipe"> | null; out: string; timer: ReturnType<typeof setTimeout> | null }

export class Accounts {
  private env: Record<string, string>;
  private home: string;
  private timeoutMs: number;
  private sessions = new Map<AccountProvider, Session>();
  // Nach jeder gelungenen Anmeldung (z. B. Modellliste neu holen)
  onDone: ((p: AccountProvider) => void) | null = null;
  constructor(o: { env: Record<string, string | undefined>; home: string; timeoutMs?: number }) {
    // Kein Browser öffnen, keine Farben, keine Rückfragen der CLIs
    this.env = { ...Object.fromEntries(Object.entries(o.env).filter(([, v]) => v !== undefined)) as Record<string, string>, BROWSER: "true", NO_COLOR: "1", GH_PROMPT_DISABLED: "1" };
    this.home = o.home;
    this.timeoutMs = o.timeoutMs ?? 15 * 60_000;
    // Server mitten im Wechsel beendet: ohne neue Anmeldung gilt wieder die alte
    if (existsSync(this.agyFile)) this.agyDrop(); else this.agyRestore();
  }

  private get agyFile(): string { return join(agyDir(this.home), "antigravity-oauth-token"); }
  private get agyOld(): string { return this.agyFile + ".herdr-alt"; }
  private agyRestore(): void { try { if (existsSync(this.agyOld)) renameSync(this.agyOld, this.agyFile); } catch (e) { console.error("Antigravity, alte Anmeldung zurückholen:", e); } }
  private agyDrop(): void { try { rmSync(this.agyOld, { force: true }); } catch {} }

  installed(p: AccountProvider): boolean { return !!Bun.which(BIN[p], { PATH: this.env.PATH }); }

  private async run(cmd: string[], ms = 15_000): Promise<{ code: number; out: string }> {
    const r = await runCmd(cmd, { env: this.env, cwd: this.home, timeoutMs: ms });
    return { code: r.code, out: r.out + r.err };
  }

  async status(p: AccountProvider): Promise<Account> {
    const none: Account = { provider: p, installed: false, loggedIn: false, account: null };
    if (!this.installed(p)) return none;
    if (p === "agy") { const g = agyAccount(agyDir(this.home)); return { ...none, installed: true, loggedIn: g.loggedIn, account: g.account }; }
    const r = await this.run(STATUS[p]);
    const out = stripAnsi(r.out);
    if (p === "claude") {
      let j: any = null;
      try { j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)); } catch {}
      const ok = !!j?.loggedIn;
      const who = j?.email || j?.account?.email || j?.organization?.name || j?.orgName || null;
      return { ...none, installed: true, loggedIn: ok, account: ok ? (typeof who === "string" ? who : null) : null };
    }
    if (p === "codex") {
      const ok = r.code === 0 && /logged in/i.test(out) && !/not logged in/i.test(out);
      return { ...none, installed: true, loggedIn: ok, account: ok ? codexEmail(this.home, this.env) : null };
    }
    const ok = r.code === 0;
    const who = out.match(/Logged in to \S+ (?:account|as) ([A-Za-z0-9-]+)/)?.[1] ?? null;
    return { ...none, installed: true, loggedIn: ok, account: ok ? who : null };
  }

  private agyAt(): number { try { return statSync(agyDir(this.home) + "/antigravity-oauth-token").mtimeMs; } catch { return 0; } }

  view(p: AccountProvider): LoginView | null { return this.sessions.get(p)?.view ?? null; }

  async start(p: AccountProvider): Promise<LoginView> {
    if (!this.installed(p)) throw new AccountError(404, BIN[p] + " ist nicht installiert");
    this.cancel(p, false);
    const swap = p === "agy" && (await this.status(p)).loggedIn;
    if (swap) { try { renameSync(this.agyFile, this.agyOld); } catch { throw new AccountError(503, "Die bisherige Anmeldung lässt sich nicht beiseitelegen"); } }
    const before = p === "agy" ? this.agyAt() : 0;
    // Beim Wechseln kann ein laufender Agent seine alte Anmeldung neu schreiben: vor dem Code zählt keine Datei als Anmeldung
    const fresh = () => this.agyAt() > before && (!swap || s.view.state === "verifying");
    const pty = p === "agy";
    // agy in einem leeren Ordner: die Vertrauensfrage am Ende gilt dann keinem echten Ordner
    let tmp = "";
    if (p === "agy") { try { tmp = mkdtempSync(join(tmpdir(), "agy-login-")); } catch {} }
    const s: Session = { view: { provider: p, state: "starting", url: null, code: null, needsCode: p === "claude" || pty, error: null, account: null, startedAt: Date.now(), ...(swap ? { swap } : {}) }, proc: null, out: "", timer: null };
    this.sessions.set(p, s);
    let proc: ReturnType<typeof spawnGroup>;
    const env = pty ? { ...this.env, NO_BROWSER: "true", TERM: "xterm-256color" } : this.env;
    try { proc = spawnGroup(LOGIN[p], { env, cwd: tmp || this.home, stdin: "pipe" }); }
    catch { this.sessions.delete(p); if (swap) this.agyRestore(); throw new AccountError(503, BIN[p] + " lässt sich nicht starten"); }
    s.proc = proc;
    // GitHub legt bei einer Anmeldung mit einem anderen Konto ein zweites an und macht es aktiv; das alte wird danach von
    // diesem Server entfernt, sein Token bleibt bei GitHub gültig
    const ghBefore = p === "gh" ? this.status("gh").then(a => a.loggedIn ? a.account : null, () => null) : Promise.resolve(null);
    if (tmp) void proc.exited.then(() => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });
    // agy: Bildschirme nach der Anmeldung selbst beantworten, jeden höchstens einmal (Zähler je Bildschirm)
    const seen = new Set<string>();
    const key = (k: string, keys: string) => { if (seen.has(k)) return; seen.add(k); const w = proc.stdin as any; w.write(keys); w.flush?.(); };
    // Maßgeblich ist der zuletzt gezeigte Bildschirm (die Ausgabe davor bleibt im Puffer stehen)
    const MARKS: [string, RegExp][] = [["method", /Select login method/gi], ["theme", /Choose your color scheme/gi], ["terms", /Terms of Service/gi],
      ["ready", /Do you trust the contents of this project|\? for shortcuts/g]];
    const agyStep = (raw: string) => {
      const t = raw.slice(-6000);
      let cur = "", at = -1;
      for (const [k, re] of MARKS) for (const m of t.matchAll(re)) if (m.index! > at) { at = m.index!; cur = k; }
      if (cur === "method") return key("method", "\r");
      if (!fresh()) return;
      if (cur === "theme") return key("theme", "\r");
      // Nutzungsbedingungen: Haken bei "help improve" (Interaktionsdaten) entfernen, dann [Done]
      if (cur === "terms") {
        if (!seen.has("optout") && /\[x\]\s*Yes, I agree to help improve/i.test(t.slice(at))) return key("optout", "\r");
        if (!seen.has("terms") && !seen.has("terms-wait")) { seen.add("terms-wait"); setTimeout(() => key("terms", "\x1b[B\x1b[B\x1b[C\r"), 400); }
        return;
      }
      // Vertrauensfrage oder Eingabefeld: Einrichtung fertig
      if (cur === "ready") finish();
    };
    const finish = () => {
      const g = agyAccount(agyDir(this.home));
      if (this.sessions.get(p) !== s || !g.loggedIn || s.view.state === "done") return;
      s.view.state = "done"; s.view.account = g.account; s.view.error = null;
      this.agyDrop();
      try { this.onDone?.(p); } catch {}
      if (s.timer) clearTimeout(s.timer);
      killGroup(proc);
    };
    const feed = async (stream: ReadableStream<Uint8Array>) => {
      const dec = new TextDecoder();
      for await (const chunk of stream as any) {
        if (this.sessions.get(p) !== s) return;
        s.out = (s.out + dec.decode(chunk, { stream: true })).slice(-20_000);
        const { url, code } = parseLogin(p, stripAnsi(s.out));
        if (url) s.view.url = url;
        if (code) s.view.code = code;
        if (s.view.state === "starting" && s.view.url && (s.view.needsCode || s.view.code)) s.view.state = "waiting";
        if (p === "agy") {
          agyStep(stripAnsi(s.out));
          if (s.view.state === "verifying" && /invalid_grant|failed to (exchange|authenticate)|authentication failed/i.test(stripAnsi(s.out).slice(-2000))) {
            s.view.state = "failed"; s.view.error = "Der Code wurde nicht angenommen, bitte die Anmeldung neu starten";
            killGroup(proc); if (swap) this.agyRestore();
          }
        }
      }
    };
    // agy: spätestens 30 s nach gespeicherter Anmeldung fertig, auch wenn die Einrichtung anders aussieht als erwartet
    if (p === "agy") {
      let since = 0;
      const watch = setInterval(() => {
        if (this.sessions.get(p) !== s || !["starting", "waiting", "verifying"].includes(s.view.state)) { clearInterval(watch); return; }
        if (!fresh()) return;
        agyStep(stripAnsi(s.out));
        if (!since) since = Date.now();
        else if (Date.now() - since > 30_000) { clearInterval(watch); finish(); }
      }, 500);
    }
    void feed(proc.stdout as ReadableStream<Uint8Array>); void feed(proc.stderr as ReadableStream<Uint8Array>);
    s.timer = setTimeout(() => {
      if (this.sessions.get(p) !== s || !["starting", "waiting", "verifying"].includes(s.view.state)) return;
      s.view.state = "failed"; s.view.error = "Anmeldung abgelaufen, bitte neu starten";
      killGroup(proc); if (swap) this.agyRestore();
    }, this.timeoutMs);
    void proc.exited.then(async code => {
      if (s.timer) clearTimeout(s.timer);
      if (this.sessions.get(p) !== s || s.view.state === "cancelled" || s.view.state === "failed" || s.view.state === "done") return;
      await Bun.sleep(30);   // letzte Ausgabe einsammeln
      if (code === 0) {
        const st = await this.status(p);
        if (st.loggedIn && (p !== "agy" || fresh())) {
          if (p === "agy") this.agyDrop();
          const prev = await ghBefore;
          if (prev && st.account && prev !== st.account) await this.run(LOGOUT.gh!(prev, false), 30_000).catch(() => null);
          s.view.state = "done"; s.view.account = st.account; try { this.onDone?.(p); } catch {} return;
        }
      }
      s.view.state = "failed"; if (swap) this.agyRestore();
      s.view.error = lastLine(s.out) || "Anmeldung ist nicht gelungen";
    });
    return s.view;
  }

  async submitCode(p: AccountProvider, raw: string): Promise<LoginView> {
    const s = this.sessions.get(p);
    if (!s || s.view.state !== "waiting") throw new AccountError(409, "Keine Anmeldung, die auf einen Code wartet");
    if (!s.view.needsCode) throw new AccountError(400, "Diese Anmeldung braucht keinen Code");
    const code = String(raw ?? "").trim();
    // Ein Code aus der Anmeldeseite: eine Zeile, druckbare Zeichen ohne Leerzeichen
    if (!code || code.length > 512 || !/^[\x21-\x7e]+$/.test(code)) throw new AccountError(400, "Der Code sieht nicht richtig aus");
    s.view.state = "verifying";
    const stdin = s.proc!.stdin as any;
    // Antigravity liest im Pseudo-Terminal (Enter ist dort \r); die Eingabe bleibt offen, sonst endet script vorzeitig
    if (p === "agy") { stdin.write(code + "\r"); stdin.flush?.(); }
    else { stdin.write(code + "\n"); stdin.flush?.(); stdin.end?.(); }
    return s.view;
  }

  cancel(p: AccountProvider, mark = true): void {
    const s = this.sessions.get(p);
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    const open = ["starting", "waiting", "verifying"].includes(s.view.state);
    if (mark && open) s.view.state = "cancelled";
    if (!mark) this.sessions.delete(p);
    if (s.proc) killGroup(s.proc);
    if (p === "agy" && open) this.agyRestore();
  }

  // Abmelden; eine laufende Anmeldung desselben Kontos endet dabei. revoke: GitHub-Token auch bei GitHub ungültig machen.
  // Liefert den Stand danach.
  async logout(p: AccountProvider, o: { revoke?: boolean } = {}): Promise<Account> {
    const cmd = LOGOUT[p];
    if (!cmd && p !== "agy") throw new AccountError(400, "Dieses Konto lässt sich hier nicht abmelden");
    if (!this.installed(p)) throw new AccountError(404, BIN[p] + " ist nicht installiert");
    this.cancel(p, false);
    const before = await this.status(p);
    if (!before.loggedIn) return before;
    let out = "";
    if (cmd) out = (await this.run(cmd(before.account, !!o.revoke), 30_000)).out;
    else { try { rmSync(join(agyDir(this.home), "antigravity-oauth-token"), { force: true }); } catch (e) { out = String((e as Error).message || e); } }
    const after = await this.status(p);
    if (after.loggedIn && after.account === before.account) throw new AccountError(502, lastLine(out) || "Abmelden ist nicht gelungen");
    return after;
  }

  cancelAll(): void { for (const p of ACCOUNT_PROVIDERS) this.cancel(p, false); }
}
