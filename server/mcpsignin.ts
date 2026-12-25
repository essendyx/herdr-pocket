// Braucht ein entfernter MCP-Server eine Anmeldung, die nur der Agent hat (OAuth)? Die App trägt beim Übernehmen ihre Brücke
// ein und kennt nur feste Kopfzeilen. Danach fände der Agent keine Werkzeuge mehr, und Claude Code verliert mit dem alten
// Eintrag auch die Anmeldung. Maßgeblich ist, ob der Server die App mit ihren Kopfzeilen hereinlässt. Antwortet er nicht,
// zählt eine gespeicherte Anmeldung von Claude Code.
import { readFileSync } from "fs";
import { join } from "path";
import type { McpServer } from "./mcpservers.ts";
import { withSession, listTools } from "./mcpclient.ts";

const norm = (u: unknown) => { try { return new URL(String(u)).href.replace(/\/+$/, ""); } catch { return ""; } };

// Anmeldungen von Claude Code (Linux; auf dem Mac liegen sie im Schlüsselbund, dort bleibt nur die Frage an den Server)
export function savedLogin(home: string, url: string): boolean {
  let all: any;
  try { all = JSON.parse(readFileSync(join(home, ".claude", ".credentials.json"), "utf8"))?.mcpOAuth; } catch { return false; }
  const want = norm(url);
  return !!want && !!all && typeof all === "object" && Object.values<any>(all).some(v => v && norm(v.serverUrl) === want && !!(v.accessToken || v.refreshToken));
}

export async function needsSignIn(home: string, s: Pick<McpServer, "type" | "url"> & { command?: string }, headers: Record<string, string>, o: { fetchFn?: typeof fetch; ms?: number } = {}): Promise<boolean> {
  if (s.type !== "remote" || !s.url) return false;
  const ms = o.ms ?? 8_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      withSession({ url: s.url, headers }, call => listTools(call, ms), o.fetchFn),
      new Promise((_, no) => { timer = setTimeout(() => no(new Error("Zeitlimit")), ms); }),
    ]);
    return false;
  } catch (e: any) {
    return /HTTP 40[13]\b/.test(String(e?.message || e)) || (!Object.keys(headers).length && savedLogin(home, s.url));
  } finally { clearTimeout(timer); }
}
