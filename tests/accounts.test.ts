import { test, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync, existsSync, symlinkSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Accounts, AccountError, parseLogin, stripAnsi } from "../server/accounts.ts";

// Gefälschte CLIs, die die echten Ausgaben nachstellen (aufgenommen mit Claude Code 2.1.336, Codex 0.168.0, gh 2.106.0).
// Angemeldet ist, wer eine Markerdatei im Heimatordner hat; "approve" im Heimatordner bestätigt die Anmeldung im Browser.
let T: string, H: string, BIN: string, acc: Accounts;
const ESC = "\x1b";
function fake(name: string, body: string) {
  writeFileSync(join(BIN, name), "#!/bin/sh\n" + body);
  chmodSync(join(BIN, name), 0o755);
}
const wait = async (f: () => boolean, ms = 4000) => { for (let i = 0; i < ms / 20 && !f(); i++) await Bun.sleep(20); return f(); };

beforeEach(() => {
  T = mkdtempSync(join(tmpdir(), "acc-")); H = join(T, "home"); BIN = join(T, "bin");
  mkdirSync(H); mkdirSync(BIN);
  // Nur die gefälschten CLIs und die Grundwerkzeuge im PATH, damit echte claude, codex oder gh nicht mitspielen
  for (const t of ["touch", "mkdir", "sleep", "rm", "cat"]) symlinkSync(Bun.which(t)!, join(BIN, t));
  fake("claude", `
if [ "$1 $2" = "auth status" ]; then
  if [ -f "$HOME/.in-claude" ]; then e=$(cat "$HOME/.in-claude"); [ -n "$e" ] || e=alex@example.com; echo '{"loggedIn":true,"authMethod":"claude.ai","email":"'$e'","subscriptionType":"max"}'; exit 0; fi
  echo '{"loggedIn":false,"authMethod":"none"}'; exit 1
fi
if [ "$1 $2" = "auth login" ]; then
  echo "Opening browser to sign in…"; echo "If the browser didn't open, visit:"
  echo "https://claude.ai/oauth/authorize?code=true&state=abc"
  printf "Paste code here if prompted > "
  read c
  if [ "$c" = "good-code#state" ]; then touch "$HOME/.in-claude"; echo "Login successful."; exit 0; fi
  if [ "$c" = "bob-code#state" ]; then echo bob@example.com > "$HOME/.in-claude"; echo "Login successful."; exit 0; fi
  echo "OAuth error: Invalid code" >&2; exit 1
fi
if [ "$1 $2" = "auth logout" ]; then rm -f "$HOME/.in-claude"; echo "Successfully logged out from your Anthropic account."; exit 0; fi
exit 2`);
  fake("codex", `
while [ "$1" = "-c" ]; do shift 2; done
if [ "$1 $2" = "login status" ]; then
  if [ -f "$HOME/.codex/auth.json" ]; then echo "Logged in using ChatGPT"; exit 0; fi
  echo "Not logged in"; exit 1
fi
if [ "$1 $2" = "login --device-auth" ]; then
  printf '\\nWelcome to Codex [v${ESC}[90m0.168.0${ESC}[0m]\\n\\n1. Open this link in your browser and sign in to your account\\n   ${ESC}[94mhttps://auth.openai.com/codex/device${ESC}[0m\\n\\n2. Enter this one-time code ${ESC}[90m(expires in 15 minutes)${ESC}[0m\\n   ${ESC}[94mHPIL-UOYJZ${ESC}[0m\\n'
  while [ ! -f "$HOME/approve" ]; do sleep 0.05; done
  mkdir -p "$HOME/.codex"
  # id_token mit {"email":"alex@example.com"} als Nutzlast
  echo '{"tokens":{"id_token":"eyJhbGciOiJub25lIn0.eyJlbWFpbCI6ImFsZXhAZXhhbXBsZS5jb20ifQ.x"}}' > "$HOME/.codex/auth.json"
  echo "Successfully logged in"; exit 0
fi
if [ "$1" = "logout" ]; then rm -f "$HOME/.codex/auth.json"; echo "Successfully logged out"; exit 0; fi
exit 2`);
  fake("gh", `
if [ "$1 $2" = "auth status" ]; then
  if [ -f "$HOME/.in-gh" ]; then u=$(cat "$HOME/.in-gh"); [ -n "$u" ] || u=alexdev; printf 'github.com\\n  \\342\\234\\223 Logged in to github.com account %s (keyring)\\n' "$u"; exit 0; fi
  echo "You are not logged into any GitHub hosts. To log in, run: gh auth login" >&2; exit 1
fi
if [ "$1 $2" = "auth login" ]; then
  echo "! Failed to copy one-time code to clipboard" >&2
  echo "! First copy your one-time code: A60B-F1F6" >&2
  echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2
  while [ ! -f "$HOME/approve" ]; do sleep 0.05; done
  if [ -f "$HOME/.in-gh" ]; then cat "$HOME/.in-gh" > "$HOME/.gh-other"; fi
  if [ -f "$HOME/gh-next" ]; then cat "$HOME/gh-next" > "$HOME/.in-gh"; else touch "$HOME/.in-gh"; fi
  echo "✓ Authentication complete." >&2; exit 0
fi
if [ "$1 $2" = "auth logout" ]; then
  echo "$*" >> "$HOME/gh-logouts"
  if [ -f "$HOME/.gh-other" ]; then o=$(cat "$HOME/.gh-other"); [ -n "$o" ] || o=alexdev; if [ "$6" = "$o" ]; then rm -f "$HOME/.gh-other"; exit 0; fi; fi
  if [ -f "$HOME/.in-gh" ]; then a=$(cat "$HOME/.in-gh"); [ -n "$a" ] || a=alexdev; if [ -z "$6" ] || [ "$6" = "$a" ]; then rm -f "$HOME/.in-gh"; echo "✓ Logged out of github.com account $a" >&2; exit 0; fi; fi
  echo "not logged in to any hosts" >&2; exit 1
fi
exit 2`);
  acc = new Accounts({ env: { PATH: BIN, HOME: H }, home: H });
});
afterEach(() => { acc.cancelAll(); rmSync(T, { recursive: true, force: true }); });

test("Codes und Adressen aus den echten Ausgaben", () => {
  expect(parseLogin("codex", stripAnsi(`1. Open this link\n   ${ESC}[94mhttps://auth.openai.com/codex/device${ESC}[0m\n2. Enter this one-time code ${ESC}[90m(expires in 15 minutes)${ESC}[0m\n   ${ESC}[94mHPIL-UOYJZ${ESC}[0m`)))
    .toEqual({ url: "https://auth.openai.com/codex/device", code: "HPIL-UOYJZ" });
  expect(parseLogin("gh", "! First copy your one-time code: A60B-F1F6\nOpen this URL to continue in your web browser: https://github.com/login/device"))
    .toEqual({ url: "https://github.com/login/device", code: "A60B-F1F6" });
  expect(parseLogin("claude", "If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&x=1\nPaste code here if prompted > "))
    .toEqual({ url: "https://claude.ai/oauth/authorize?code=true&x=1", code: null });
  // Nur bekannte Anmeldeseiten, nichts anderes aus der Ausgabe
  expect(parseLogin("gh", "see https://evil.example/login/device code: A60B-F1F6").url).toBeNull();
});

test("Stand: nicht angemeldet, nicht installiert", async () => {
  expect(await acc.status("claude")).toEqual({ provider: "claude", installed: true, loggedIn: false, account: null });
  expect(await acc.status("codex")).toEqual({ provider: "codex", installed: true, loggedIn: false, account: null });
  expect(await acc.status("gh")).toEqual({ provider: "gh", installed: true, loggedIn: false, account: null });
  rmSync(join(BIN, "gh"));
  expect(await acc.status("gh")).toEqual({ provider: "gh", installed: false, loggedIn: false, account: null });
  await expect(acc.start("gh")).rejects.toBeInstanceOf(AccountError);
});

test("Stand: angemeldet, mit Konto", async () => {
  writeFileSync(join(H, ".in-claude"), ""); writeFileSync(join(H, ".in-gh"), "");
  mkdirSync(join(H, ".codex")); writeFileSync(join(H, ".codex/auth.json"), '{"tokens":{"id_token":"eyJhbGciOiJub25lIn0.eyJlbWFpbCI6ImFsZXhAZXhhbXBsZS5jb20ifQ.x"}}');
  expect(await acc.status("claude")).toMatchObject({ loggedIn: true, account: "alex@example.com" });
  expect(await acc.status("codex")).toMatchObject({ loggedIn: true, account: "alex@example.com" });
  expect(await acc.status("gh")).toMatchObject({ loggedIn: true, account: "alexdev" });
});

test("Codex: Code anzeigen, nach Bestätigung angemeldet", async () => {
  await acc.start("codex");
  expect(await wait(() => acc.view("codex")?.state === "waiting")).toBe(true);
  expect(acc.view("codex")).toMatchObject({ url: "https://auth.openai.com/codex/device", code: "HPIL-UOYJZ", needsCode: false });
  writeFileSync(join(H, "approve"), "");
  expect(await wait(() => acc.view("codex")?.state === "done")).toBe(true);
  expect(acc.view("codex")!.account).toBe("alex@example.com");
});

test("GitHub: Code aus stderr, nach Bestätigung angemeldet", async () => {
  await acc.start("gh");
  expect(await wait(() => acc.view("gh")?.state === "waiting")).toBe(true);
  expect(acc.view("gh")).toMatchObject({ url: "https://github.com/login/device", code: "A60B-F1F6" });
  writeFileSync(join(H, "approve"), "");
  expect(await wait(() => acc.view("gh")?.state === "done")).toBe(true);
  expect(acc.view("gh")!.account).toBe("alexdev");
});

test("Claude: Code einfügen; falscher Code scheitert mit Meldung, neuer Versuch klappt", async () => {
  await acc.start("claude");
  expect(await wait(() => acc.view("claude")?.state === "waiting")).toBe(true);
  expect(acc.view("claude")).toMatchObject({ url: "https://claude.ai/oauth/authorize?code=true&state=abc", needsCode: true, code: null });
  await acc.submitCode("claude", "falsch");
  expect(await wait(() => acc.view("claude")?.state === "failed")).toBe(true);
  expect(acc.view("claude")!.error).toContain("Invalid code");
  await acc.start("claude");
  expect(await wait(() => acc.view("claude")?.state === "waiting")).toBe(true);
  await acc.submitCode("claude", "  good-code#state \n");
  expect(await wait(() => acc.view("claude")?.state === "done")).toBe(true);
  expect(acc.view("claude")!.account).toBe("alex@example.com");
});

test("Code mit Zeilenumbruch oder Steuerzeichen wird abgelehnt, nichts geht an die CLI", async () => {
  await acc.start("claude");
  await wait(() => acc.view("claude")?.state === "waiting");
  await expect(acc.submitCode("claude", "good-code#state\nrm -rf /")).rejects.toBeInstanceOf(AccountError);
  await expect(acc.submitCode("claude", "a\x1bb")).rejects.toBeInstanceOf(AccountError);
  await expect(acc.submitCode("claude", "")).rejects.toBeInstanceOf(AccountError);
  expect(acc.view("claude")!.state).toBe("waiting");
  // Codex braucht keinen Code
  await acc.start("codex");
  await wait(() => acc.view("codex")?.state === "waiting");
  await expect(acc.submitCode("codex", "x")).rejects.toBeInstanceOf(AccountError);
});

test("Abbrechen beendet den Vorgang, ein neuer Start ersetzt den alten", async () => {
  await acc.start("codex");
  await wait(() => acc.view("codex")?.state === "waiting");
  const first = acc.view("codex")!.startedAt;
  await Bun.sleep(5);
  await acc.start("codex");
  await wait(() => acc.view("codex")?.state === "waiting");
  expect(acc.view("codex")!.startedAt).toBeGreaterThan(first);
  acc.cancel("codex");
  expect(acc.view("codex")!.state).toBe("cancelled");
  writeFileSync(join(H, "approve"), "");
  await Bun.sleep(300);
  expect(acc.view("codex")!.state).toBe("cancelled");
  expect(existsSync(join(H, ".codex/auth.json"))).toBe(false);
});

test("Abmelden: Claude, Codex und GitHub sind danach abgemeldet", async () => {
  writeFileSync(join(H, ".in-claude"), ""); writeFileSync(join(H, ".in-gh"), "");
  mkdirSync(join(H, ".codex")); writeFileSync(join(H, ".codex/auth.json"), '{"tokens":{}}');
  expect(await acc.logout("claude")).toEqual({ provider: "claude", installed: true, loggedIn: false, account: null });
  expect(await acc.logout("codex")).toMatchObject({ provider: "codex", loggedIn: false });
  expect(await acc.logout("gh")).toMatchObject({ provider: "gh", loggedIn: false });
  // GitHub: gezielt das angemeldete Konto, nicht irgendeins, und ohne Widerruf bei GitHub
  expect(readFileSync(join(H, "gh-logouts"), "utf8").trim()).toBe("auth logout --hostname github.com --user alexdev --no-revoke");
  // Schon abgemeldet: nichts zu tun, kein Fehler
  expect(await acc.logout("gh")).toMatchObject({ loggedIn: false });
  expect(readFileSync(join(H, "gh-logouts"), "utf8").trim().split("\n").length).toBe(1);
});

test("GitHub abmelden mit Widerruf: Token wird auch bei GitHub ungültig (kein --no-revoke)", async () => {
  writeFileSync(join(H, ".in-gh"), "");
  expect(await acc.logout("gh", { revoke: true })).toMatchObject({ loggedIn: false });
  expect(readFileSync(join(H, "gh-logouts"), "utf8").trim()).toBe("auth logout --hostname github.com --user alexdev");
});

test("Abmelden: laufende Anmeldung wird abgebrochen; nicht Installiertes lehnt es ab", async () => {
  writeFileSync(join(H, ".in-claude"), "");
  await acc.start("claude");
  await wait(() => acc.view("claude")?.state === "waiting");
  await acc.logout("claude");
  expect(acc.view("claude")).toBeNull();
  await expect(acc.logout("agy")).rejects.toBeInstanceOf(AccountError);   // agy fehlt im PATH
  rmSync(join(BIN, "codex"));
  await expect(acc.logout("codex")).rejects.toBeInstanceOf(AccountError);
});

test("Abmelden bei Antigravity: Anmeldedatei wird gelöscht, andere Dateien bleiben", async () => {
  fake("agy", "exit 0");
  const d = join(H, ".gemini", "antigravity-cli");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "antigravity-oauth-token"), JSON.stringify({ token: { access_token: "a" }, auth_method: "oauth", id_token_email: "alex@example.com" }));
  writeFileSync(join(d, "settings.json"), "{}");
  expect(await acc.status("agy")).toEqual({ provider: "agy", installed: true, loggedIn: true, account: "alex@example.com" });
  expect(await acc.logout("agy")).toEqual({ provider: "agy", installed: true, loggedIn: false, account: null });
  expect(existsSync(join(d, "antigravity-oauth-token"))).toBe(false);
  expect(existsSync(join(d, "settings.json"))).toBe(true);
  // schon abgemeldet: nichts zu tun
  expect(await acc.logout("agy")).toMatchObject({ loggedIn: false });
});

test("Abmelden scheitert: Fehlermeldung, Konto bleibt", async () => {
  writeFileSync(join(H, ".in-claude"), "");
  fake("claude", `
if [ "$1 $2" = "auth status" ]; then echo '{"loggedIn":true,"email":"alex@example.com"}'; exit 0; fi
if [ "$1 $2" = "auth logout" ]; then echo "network error" >&2; exit 1; fi
exit 2`);
  const e = await acc.logout("claude").catch(x => x);
  expect(e).toBeInstanceOf(AccountError);
  expect(e.message).toContain("network error");
});

test("Konto wechseln, Claude: das alte bleibt angemeldet, bis das neue bestätigt ist", async () => {
  writeFileSync(join(H, ".in-claude"), "");
  await acc.start("claude");
  await wait(() => acc.view("claude")?.state === "waiting");
  expect(await acc.status("claude")).toMatchObject({ loggedIn: true, account: "alex@example.com" });
  acc.cancel("claude");
  expect(await acc.status("claude")).toMatchObject({ loggedIn: true, account: "alex@example.com" });
  await acc.start("claude");
  await wait(() => acc.view("claude")?.state === "waiting");
  await acc.submitCode("claude", "bob-code#state");
  expect(await wait(() => acc.view("claude")?.state === "done")).toBe(true);
  expect(acc.view("claude")!.account).toBe("bob@example.com");
});

test("Konto wechseln, GitHub: neues Konto aktiv, das alte wird danach nur hier entfernt", async () => {
  writeFileSync(join(H, ".in-gh"), "");
  writeFileSync(join(H, "gh-next"), "bobdev");
  await acc.start("gh");
  await wait(() => acc.view("gh")?.state === "waiting");
  writeFileSync(join(H, "approve"), "");
  expect(await wait(() => acc.view("gh")?.state === "done")).toBe(true);
  expect(acc.view("gh")!.account).toBe("bobdev");
  expect(readFileSync(join(H, "gh-logouts"), "utf8").trim()).toBe("auth logout --hostname github.com --user alexdev --no-revoke");
  expect(existsSync(join(H, ".gh-other"))).toBe(false);
  expect(await acc.status("gh")).toMatchObject({ loggedIn: true, account: "bobdev" });
});

test("GitHub: dasselbe Konto erneut angemeldet, nichts wird abgemeldet", async () => {
  writeFileSync(join(H, ".in-gh"), "");
  await acc.start("gh");
  await wait(() => acc.view("gh")?.state === "waiting");
  writeFileSync(join(H, "approve"), "");
  expect(await wait(() => acc.view("gh")?.state === "done")).toBe(true);
  expect(existsSync(join(H, "gh-logouts"))).toBe(false);
});

test("Zeitablauf: wartender Vorgang endet mit Meldung", async () => {
  const short = new Accounts({ env: { PATH: BIN, HOME: H }, home: H, timeoutMs: 300 });
  await short.start("gh");
  expect(await wait(() => short.view("gh")?.state === "failed")).toBe(true);
  expect(short.view("gh")!.error).toContain("abgelaufen");
});
