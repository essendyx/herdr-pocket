// Schnittstelle für das Stream Deck: dieselben Daten und Aktionen wie die App, aber mit eigenem Token.
// Nur vom Rechner selbst (loopback oder eigene Adresse) und mit dem Token aus streamdeck-token (0600).
// Ein eigener Token statt agent-token: Agents dürfen andere Agents nicht fernsteuern.
import { readFileSync, writeFileSync, chmodSync, renameSync } from "fs";
import { join } from "path";
import { randomBytes, timingSafeEqual } from "crypto";

export const STREAMDECK_TOKEN_FILE = "streamdeck-token";

export function ensureStreamdeckToken(dir: string): string {
  const p = join(dir, STREAMDECK_TOKEN_FILE);
  try { const t = readFileSync(p, "utf8").trim(); if (/^[\w-]{40,}$/.test(t)) return t; } catch {}
  const t = randomBytes(32).toString("base64url");
  writeFileSync(p + ".tmp", t + "\n", { mode: 0o600 });
  chmodSync(p + ".tmp", 0o600);
  renameSync(p + ".tmp", p);
  return t;
}

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

// ownIps: Adresse, auf der die App lauscht (HOST); Verbindungen von dort kommen vom selben Rechner.
// Cloudflare-Kopfzeilen schließen aus: sonst könnte ein Request aus dem Internet den Token umgehen.
export function streamdeckAuthOk(req: Request, token: string, socketIp: string | undefined, ownIps: string[] = []): boolean {
  const ip = (socketIp || "").replace(/^::ffff:(?=\d)/, "");
  if (!ip || !(LOOPBACK.test(ip) || ownIps.includes(ip))) return false;
  if (req.headers.has("cf-connecting-ip") || req.headers.has("cf-access-jwt-assertion")) return false;
  const got = Buffer.from(req.headers.get("x-herdr-streamdeck-token") || "");
  const want = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

// Was das Deck darf: lesen (Zustand, Projekte, Briefing, Kosten) und einen Agent bedienen.
// Bewusst keine Einstellungen, Backups, Updates oder Dateizugriffe.
const GET_ROUTES = [
  /^\/api\/state$/,
  /^\/api\/projects$/,
  /^\/api\/brief$/,
  /^\/api\/costs$/,
  /^\/api\/snippets$/
];
const POST_ROUTES = [
  /^\/api\/agents$/,
  /^\/api\/agents\/[^/]+\/(?:prompt|answer|end|restart|rename|tip|interrupt)$/,
  /^\/api\/agents\/[^/]+\/queue\/[\w-]+\/send$/,
  /^\/api\/panes\/[^/]+\/keys$/,
  /^\/api\/brief\/seen$/,
  /^\/api\/seen$/
];

export function streamdeckAllowed(method: string, path: string): boolean {
  if (method === "GET") return GET_ROUTES.some((re) => re.test(path));
  if (method === "POST") return POST_ROUTES.some((re) => re.test(path));
  return false;
}
