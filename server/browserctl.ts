// Browser-Integration aus den Einstellungen: Zustand von Chrome-Container und DevTools-Port ansehen, den Container neu starten.
// Befehle laufen ohne Shell (Argumentliste), Eingaben werden vorher streng geprüft.

export type Run = (cmd: string[], timeoutMs?: number) => Promise<{ code: number; out: string }>;
export class BrowserCtlError extends Error {}

export const CONTAINER = "browser";
// Zustand von Chrome-Container und DevTools-Port. Den MCP-Server "browser" verwaltet die Liste der MCP-Server (routes/mcpservers.ts).
// opts.docker: App läuft selbst im Container ohne Docker-Zugriff, der Zustand des Browsers kommt dann nur vom DevTools-Port
export async function browserStatus(run: Run, fetchFn: typeof fetch = fetch, opts: { docker?: boolean; cdpUrl?: string } = {}) {
  const no = { code: 1, out: "" };
  const ins = opts.docker ? no : await run(["docker", "inspect", "-f", "{{.State.Status}} {{.State.StartedAt}}", CONTAINER], 10_000).catch(() => no);
  const [state, since] = ins.code === 0 ? ins.out.trim().split(/\s+/) : [];
  const cdpUrl = (opts.cdpUrl || "http://127.0.0.1:9222").replace(/\/+$/, "");
  let cdp = { ok: false, browser: null as string | null };
  try {
    const r = await fetchFn(cdpUrl + "/json/version", { signal: AbortSignal.timeout(3000) });
    if (r.ok) cdp = { ok: true, browser: String((await r.json()).Browser || "") || null };
  } catch {}
  const cstate = opts.docker ? (cdp.ok ? "running" : "fehlt") : state || "fehlt";
  return { container: { state: cstate, since: since || null }, cdp };
}

// ctl: im Docker-Betrieb der Auftrag an den Steuerdienst (die App hat dort keinen Docker-Zugriff)
export async function restartBrowser(run: Run, ctl?: (cmd: "restart-browser") => Promise<{ ok: boolean; msg: string }>) {
  if (ctl) { const c = await ctl("restart-browser"); if (!c.ok) throw new BrowserCtlError(c.msg); return; }
  const r = await run(["docker", "restart", CONTAINER], 90_000);
  if (r.code !== 0) throw new BrowserCtlError("Neustart ging nicht: " + r.out.trim().slice(-200));
}

// Nur Chrome neu starten, der Container läuft weiter. Läuft als root im Container (Image linuxserver/chrome); dort startet
// labwc Chrome einmalig, nichts holt es zurück, wenn es endet. Darum hier beides:
// - Beenden mit SIGTERM (Chrome sichert Tabs und Cookies), vorher 3 s warten, weil es die Tab-Liste verzögert schreibt.
//   Hängt Chrome nach 15 s noch, hart beenden.
// - Starten wie der Wächter des Images: mit dessen Umgebung, wrapped-chrome und CHROME_CLI. Mit RESTART_APP=true
//   startet der Wächter selbst. Das Profil muss dastehen, sonst zeigt Chrome bei mehreren Profilen nur die Profilauswahl.
// Rückgabe: 3 = fremdes Image, 4 = DevTools antwortet danach nicht. Wortgleich in docker/ctl.sh (Test in browserctl.test.ts).
export const CHROME_RESTART = String.raw`command -v with-contenv >/dev/null && command -v wrapped-chrome >/dev/null || exit 3
haupt() { for p in $(pgrep -x chrome); do a=$(tr '\0' ' ' < /proc/$p/cmdline) || continue; case "$a" in ""|*" --type="*) ;; *) echo $p ;; esac; done 2>/dev/null; }
profil=$(python3 -I -c 'import json; a = json.load(open("/config/.config/google-chrome/Local State"))["profile"]["last_active_profiles"]; print("Default" if "Default" in a or not a else a[0])' 2>/dev/null)
[ -n "$profil" ] || profil=Default
p=$(haupt)
if [ -n "$p" ]; then
  sleep 3; kill -TERM $p; i=0
  while [ -n "$(haupt)" ] && [ $i -lt 30 ]; do sleep 0.5; i=$((i + 1)); done
  if [ -n "$(haupt)" ]; then pkill -KILL -x chrome; sleep 1; fi
fi
with-contenv sh -c '[ "$RESTART_APP" = true ] && exit; cd "$HOME"; export WAYLAND_DISPLAY=wayland-0 DISPLAY=:0; exec s6-setuidgid abc setsid wrapped-chrome $CHROME_CLI --profile-directory="$1" --restore-last-session' sh "$profil" >/dev/null 2>&1 </dev/null &
i=0
until curl -fsS -m 2 http://127.0.0.1:9222/json/version >/dev/null 2>&1; do [ $i -lt 40 ] || exit 4; sleep 0.5; i=$((i + 1)); done`;

const CHROME_ERR: Record<number, string> = {
  3: "Dieses Browser-Image kann Chrome nicht einzeln neu starten, bitte den Container neu starten",
  4: "Chrome kam nach dem Neustart nicht zurück, bitte den Container neu starten",
};
export async function restartChrome(run: Run, ctl?: (cmd: "restart-chrome") => Promise<{ ok: boolean; msg: string }>) {
  if (ctl) {
    const c = await ctl("restart-chrome");
    // Ein Steuerdienst von vor dem Update kennt den Befehl nicht
    if (!c.ok) throw new BrowserCtlError(c.msg === "Ungültiger Auftrag" ? "Der Steuerdienst ist noch auf altem Stand und kann nur den Container neu starten" : c.msg);
    return;
  }
  const r = await run(["docker", "exec", CONTAINER, "sh", "-c", CHROME_RESTART], 90_000);
  if (r.code === 0) return;
  if (/is not running|No such container/i.test(r.out)) throw new BrowserCtlError("Der Container läuft nicht, bitte den Container neu starten");
  throw new BrowserCtlError(CHROME_ERR[r.code] || "Neustart ging nicht: " + r.out.trim().slice(-200));
}

// Der Dienst läuft mit dem Pfad von systemd: claude liegt in ~/.local/bin, npm/npx in der neuesten nvm-Version
export function toolPath(home: string, base: string, nvmVersions: string[]): string {
  const num = (v: string) => v.replace(/^v/, "").split(".").map(Number);
  const newest = [...nvmVersions].sort((a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; })[0];
  return [home + "/.local/bin", ...(newest ? [home + "/.nvm/versions/node/" + newest + "/bin"] : []), base].join(":");
}
