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

// Der Dienst läuft mit dem Pfad von systemd: claude liegt in ~/.local/bin, npm/npx in der neuesten nvm-Version
export function toolPath(home: string, base: string, nvmVersions: string[]): string {
  const num = (v: string) => v.replace(/^v/, "").split(".").map(Number);
  const newest = [...nvmVersions].sort((a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; })[0];
  return [home + "/.local/bin", ...(newest ? [home + "/.nvm/versions/node/" + newest + "/bin"] : []), base].join(":");
}
