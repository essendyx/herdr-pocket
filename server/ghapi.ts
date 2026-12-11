// Anfragen an die GitHub-API (Updates, Releases, CI-Stand). Ohne Anmeldung erlaubt GitHub 60 Anfragen pro Stunde je
// öffentlicher IP, geteilt mit allen Geräten im selben Netz; sind sie verbraucht, antwortet GitHub mit 403 und Updates
// gehen nicht. Mit einem Token gelten 5000 je Konto. Quelle: GH_TOKEN bzw. GITHUB_TOKEN, sonst "gh auth token", wenn die
// GitHub CLI angemeldet ist. Der Token geht nur an api.github.com und wird nie protokolliert.
import { spawnSync } from "child_process";

const TTL_MS = 10 * 60_000;
let cache: { at: number; v: string } | null = null;

export function ghToken(env: Record<string, string | undefined> = process.env, now = Date.now()): string {
  const e = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (e) return e.trim();
  // In Tests nie die echte Anmeldung des Rechners holen
  if (env.NODE_ENV === "test" && !env.HERDR_GH_TOKEN_IN_TESTS) return "";
  if (cache && now - cache.at < TTL_MS) return cache.v;
  let v = "";
  try {
    const r = spawnSync("gh", ["auth", "token", "--hostname", "github.com"], { encoding: "utf8", timeout: 5000, env: { ...env, GH_PROMPT_DISABLED: "1" } });
    const out = r.status === 0 ? String(r.stdout || "").trim() : "";
    if (/^[\w-]{20,}$/.test(out)) v = out;
  } catch {}
  cache = { at: now, v };
  return v;
}
export const forgetGhToken = () => { cache = null; };

// GET an die GitHub-API, mit Token wenn vorhanden. Wird er abgelehnt (401, z. B. abgemeldet), einmal ohne.
export async function ghApi(f: typeof fetch, url: string, token: string = ghToken()): Promise<Response> {
  if (!url.startsWith("https://api.github.com/")) throw new Error("nur api.github.com");
  const base: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "herdr-pocket" };
  if (!token) return f(url, { headers: base });
  const r = await f(url, { headers: { ...base, authorization: "Bearer " + token } });
  if (r.status !== 401) return r;
  forgetGhToken();
  return f(url, { headers: base });
}

// Klarere Meldung für die Oberfläche: aufgebrauchte Grenze statt nur "403"
export function ghStatusText(r: Response): string {
  const left = r.headers.get("x-ratelimit-remaining");
  if ((r.status === 403 || r.status === 429) && left === "0") {
    const reset = Number(r.headers.get("x-ratelimit-reset")) * 1000;
    const at = reset ? new Date(reset).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "";
    return "GitHub-Anfragen für diese Stunde aufgebraucht" + (at ? " (wieder ab " + at + ")" : "") + ". Mit angemeldeter GitHub CLI gilt eine höhere Grenze.";
  }
  return "GitHub antwortet mit " + r.status;
}
