// Persönlicher Assistent: eigener Dienst mit Spracherkennung, Stimme und Verwaltung. Die App reicht nach ihrer Anmeldung nur
// zwei Wege durch, /assistant/api/ (Verwaltung) und /assistant/ws (Gespräch), und weist sich beim Dienst mit einem Geheimnis aus.
// Das Geheimnis bleibt im Server, die Seite sieht es nie.
import { readFileSync } from "fs";

export type Assistant = { url: string; secret: string; ca?: string; socket?: string };
type Env = Record<string, string | undefined>;

// Adresse z. B. https://192.168.1.10:7698, ohne Adresse gibt es den Assistenten nicht
export function assistantConfig(env: Env, read = (p: string) => readFileSync(p, "utf8")): Assistant | null {
  const url = (env.HERDR_APP_ASSISTANT_URL || "").trim().replace(/\/+$/, "");
  if (!url) return null;
  if (!/^https?:\/\/[^/?#\s@]+$/.test(url)) throw new Error("HERDR_APP_ASSISTANT_URL ungültig, z. B. https://192.168.1.10:7698");
  const file = env.HERDR_APP_ASSISTANT_SECRET_FILE;
  if (!file) throw new Error("HERDR_APP_ASSISTANT_SECRET_FILE fehlt");
  let secret = "", ca: string | undefined;
  try { secret = read(file).trim(); } catch { throw new Error("HERDR_APP_ASSISTANT_SECRET_FILE lässt sich nicht lesen"); }
  if (secret.length < 32) throw new Error("Das Geheimnis in HERDR_APP_ASSISTANT_SECRET_FILE ist zu kurz");
  // Selbst erstelltes Zertifikat des Dienstes: genau diesem vertrauen, nicht die Prüfung abschalten
  if (env.HERDR_APP_ASSISTANT_CA_FILE) try { ca = read(env.HERDR_APP_ASSISTANT_CA_FILE); } catch { throw new Error("HERDR_APP_ASSISTANT_CA_FILE lässt sich nicht lesen"); }
  // Hierüber sieht der Dienst die Agents (assistagents.ts), ohne Angabe nicht
  const socket = env.HERDR_APP_ASSISTANT_AGENTS_SOCKET;
  return { url, secret, ca, ...(socket && { socket }) };
}

// "ws", ein Pfad der Verwaltung oder null. Alles andere unter /assistant/ sind Dateien der App
export function assistantPath(pathname: string): string | null {
  if (pathname === "/assistant/ws") return "ws";
  return pathname.startsWith("/assistant/api/") ? "/api/verwaltung/" + pathname.slice("/assistant/api/".length) : null;
}

const MAX_BODY = 300_000;
const no = (status: number, error: string) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

export async function proxyAssistant(a: Assistant, req: Request, path: string, search: string): Promise<Response> {
  const write = req.method !== "GET" && req.method !== "HEAD";
  const body = write ? await req.arrayBuffer() : undefined;
  if (body && body.byteLength > MAX_BODY) return no(413, "Zu groß");
  let res: Response;
  try {
    // Nur das Nötige: Cookies, Anmeldung und Herkunft der App bleiben hier
    res = await fetch(a.url + path + search, { method: req.method, body, redirect: "manual", signal: AbortSignal.timeout(60_000),
      headers: { "x-assistant-app": a.secret, ...(write && { "content-type": "application/json" }) }, ...(a.ca && { tls: { ca: a.ca } }) } as RequestInit);
  } catch { return no(502, "Der Assistent antwortet nicht"); }
  // Lehnt der Dienst das Geheimnis ab, ist das kein Problem mit der Anmeldung an der App
  if (res.status === 401) return no(502, "Der Assistent nimmt das Geheimnis der App nicht an");
  if (res.status >= 300 && res.status < 400) return no(502, "Der Assistent antwortet nicht");
  return new Response(res.body, { status: res.status, headers: { "content-type": res.headers.get("content-type") || "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

// Für openBridge (browser.ts): WebSocket, der dem Zertifikat des Dienstes vertraut. Am Gespräch weist sich das Gerät selbst aus.
export const assistantSocket = (a: Assistant) => ({
  target: a.url.replace(/^http/, "ws") + "/ws",
  Ws: function (target: string, o: any) { return new WebSocket(target, { ...o, ...(a.ca && { tls: { ca: a.ca } }) } as any); },
});
