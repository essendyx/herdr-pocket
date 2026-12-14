// Anmeldung am MCP-Endpunkt /mcp über einen eigenen OAuth-2.1/OIDC-Anmeldeserver (z. B. Keycloak), nach der
// MCP-Authorization-Spec: die App ist nur Resource Server. Sie veröffentlicht Protected Resource Metadata (RFC 9728),
// antwortet ohne gültiges Token mit 401 und WWW-Authenticate, prüft das Bearer-Token per JWKS des Anmeldeservers
// (Signatur, Aussteller, Ablauf, Audience, optional Client und Nutzer) und gibt die Scopes alfred:read und alfred:write weiter.
// Einrichtung nur per Umgebung (HERDR_APP_MCP_OIDC_*). Ohne sie bleibt alles wie bisher (Cloudflare Access oder kein /mcp).

import { jwtVerify, createRemoteJWKSet, type JWTVerifyGetKey } from "jose";
import { MCP_SCOPES, normMcpUrl, McpConfigError } from "./mcp.ts";

type Env = Record<string, string | undefined>;

export type OidcConfig = {
  issuer: string;       // Aussteller wie im Token (iss), bei Keycloak https://<host>/realms/<realm>
  audience: string[];   // erwartete Audience (aud), eine reicht
  clients: string[];    // erlaubte Clients (azp); leer = jeder Client des Anmeldeservers
  users: string[];      // erlaubte Nutzer (preferred_username oder bestätigte E-Mail), klein; leer = jeder Nutzer
  resource: string;     // öffentliche Adresse des Endpunkts, z. B. https://alfred-mcp.example.com/mcp
};

export class OidcConfigError extends Error {}

const list = (v: string | undefined) => [...new Set(String(v ?? "").split(/[\s,]+/).map(s => s.trim()).filter(Boolean))];
const isLocal = (u: URL) => u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";

// Liest die Einrichtung aus der Umgebung; null, wenn keine HERDR_APP_MCP_OIDC_*-Variable gesetzt ist
export function oidcConfig(env: Env): OidcConfig | null {
  const raw = (env.HERDR_APP_MCP_OIDC_ISSUER || "").trim();
  const audience = list(env.HERDR_APP_MCP_OIDC_AUDIENCE);
  const clients = list(env.HERDR_APP_MCP_OIDC_CLIENT_ID);
  const users = list(env.HERDR_APP_MCP_OIDC_USERS).map(s => s.toLowerCase());
  if (!raw && !audience.length && !clients.length && !users.length) return null;
  if (!raw) throw new OidcConfigError("HERDR_APP_MCP_OIDC_ISSUER fehlt, z. B. https://keycloak.example.com/realms/alfred");
  let u: URL;
  try { u = new URL(raw); } catch { throw new OidcConfigError("HERDR_APP_MCP_OIDC_ISSUER ist keine Adresse, z. B. https://keycloak.example.com/realms/alfred"); }
  // OAuth 2.1 verlangt https; http nur für einen Anmeldeserver auf diesem Rechner (Tests)
  if (!(u.protocol === "https:" || (u.protocol === "http:" && isLocal(u))) || u.username || u.password || u.search || u.hash)
    throw new OidcConfigError("HERDR_APP_MCP_OIDC_ISSUER muss eine https-Adresse ohne Anmeldedaten, Query und Anker sein");
  const issuer = raw.replace(/\/+$/, "");
  if (!audience.length) throw new OidcConfigError("HERDR_APP_MCP_OIDC_AUDIENCE fehlt: die Audience, die der Anmeldeserver in die Tokens schreibt (empfohlen: die Adresse des Endpunkts)");
  // Adresse des Endpunkts: HERDR_APP_MCP_URL, sonst die Audience, wenn sie eine https-Adresse ist
  let resource = "";
  try { resource = normMcpUrl(env.HERDR_APP_MCP_URL); } catch (e) { throw new OidcConfigError("HERDR_APP_MCP_URL: " + (e instanceof McpConfigError ? e.message : "ungültig")); }
  if (!resource) { try { resource = normMcpUrl(audience.find(a => /^https:\/\//i.test(a)) || ""); } catch {} }
  if (!resource) throw new OidcConfigError("HERDR_APP_MCP_URL fehlt: die öffentliche Adresse des Endpunkts, z. B. https://alfred-mcp.example.com/mcp");
  return { issuer, audience, clients, users, resource };
}

// Adresse der Metadaten zur Ressource (RFC 9728, Abschnitt 3.1): Pfad der Ressource hinter /.well-known/oauth-protected-resource
export function metadataUrl(resource: string): string {
  const u = new URL(resource);
  return u.origin + "/.well-known/oauth-protected-resource" + u.pathname.replace(/\/+$/, "");
}
export const METADATA_PATHS = ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"];

export function protectedResourceMetadata(c: OidcConfig, appName = "herdr") {
  return {
    resource: c.resource,
    authorization_servers: [c.issuer],
    scopes_supported: MCP_SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: appName + " (MCP)",
  };
}

// WWW-Authenticate nach RFC 6750 und MCP-Spec: Verweis auf die Metadaten und die nötigen Scopes
export function challenge(c: OidcConfig, o: { error?: "invalid_token" | "insufficient_scope" | "invalid_request"; scope?: string[]; description?: string } = {}): string {
  const q = (s: string) => s.replace(/[\\"\r\n]/g, " ");
  const parts = [`resource_metadata="${metadataUrl(c.resource)}"`, `scope="${(o.scope?.length ? o.scope : MCP_SCOPES).join(" ")}"`];
  if (o.error) parts.unshift(`error="${o.error}"`);
  if (o.description) parts.push(`error_description="${q(o.description)}"`);
  return "Bearer " + parts.join(", ");
}

export function unauthorized(c: OidcConfig, error?: "invalid_token" | "invalid_request", description?: string): Response {
  return Response.json({ error: error || "unauthorized", error_description: description || "Bearer token required" },
    { status: 401, headers: { "www-authenticate": challenge(c, error ? { error, description } : {}), "cache-control": "no-store" } });
}

export type OidcGrant = { ok: true; sub: string; user: string; client: string; scopes: string[] };
export type OidcDenied = { ok: false; error?: "invalid_token" | "invalid_request"; detail: string };

// Nur asymmetrische Verfahren: ein HS256-Token mit erratenem Schlüssel oder "none" kommt nie durch
const ALGS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"];
const BEARER = /^Bearer[ \t]+([A-Za-z0-9\-._~+/]+=*)[ \t]*$/i;

export function scopesOf(p: Record<string, unknown>): string[] {
  const s = typeof p.scope === "string" ? p.scope.split(/\s+/) : Array.isArray(p.scp) ? p.scp.map(String) : typeof p.scp === "string" ? p.scp.split(/\s+/) : [];
  return [...new Set(s.filter(Boolean))];
}

export function makeOidcVerifier(c: OidcConfig, keys: JWTVerifyGetKey) {
  return async (req: Request): Promise<OidcGrant | OidcDenied> => {
    const h = req.headers.get("authorization");
    if (!h) return { ok: false, detail: "Bearer token required" };
    const m = BEARER.exec(h);
    if (!m) return { ok: false, error: "invalid_request", detail: "Malformed Authorization header" };
    let p: Record<string, unknown>;
    try {
      ({ payload: p } = await jwtVerify(m[1], keys, { issuer: c.issuer, audience: c.audience, algorithms: ALGS, clockTolerance: 30, requiredClaims: ["exp"] }));
    } catch (e: any) {
      const code = String(e?.code || "");
      return { ok: false, error: "invalid_token", detail: code === "ERR_JWT_EXPIRED" ? "Token expired" : code === "ERR_JWT_CLAIM_VALIDATION_FAILED" ? `Token not valid here (${String(e?.claim || "claim")})` : "Token invalid" };
    }
    // Keycloak schreibt typ in jedes Token: Bearer (Zugriff), ID, Refresh. Nur Zugriffstokens zählen.
    if (p.typ !== undefined && String(p.typ).toLowerCase() !== "bearer") return { ok: false, error: "invalid_token", detail: "Not an access token" };
    const client = String(p.azp ?? p.client_id ?? "");
    if (c.clients.length && !c.clients.includes(client)) return { ok: false, error: "invalid_token", detail: "Client not allowed" };
    const name = typeof p.preferred_username === "string" ? p.preferred_username.toLowerCase() : "";
    const mail = p.email_verified === true && typeof p.email === "string" ? p.email.toLowerCase() : "";
    if (c.users.length && !c.users.some(u => u === name || (mail && u === mail))) return { ok: false, error: "invalid_token", detail: "User not allowed" };
    return { ok: true, sub: String(p.sub ?? ""), user: name || mail || String(p.sub ?? ""), client, scopes: scopesOf(p).filter(s => MCP_SCOPES.includes(s)) };
  };
}

// JWKS über die OIDC-Discovery des Ausstellers (jwks_uri), erst bei der ersten Anfrage; nach einem Fehler höchstens alle 30 s neu
export function discoveryKeys(issuer: string, f: typeof fetch = fetch): JWTVerifyGetKey {
  let keys: JWTVerifyGetKey | null = null, pending: Promise<JWTVerifyGetKey> | null = null, failedAt = -Infinity;
  const load = async (): Promise<JWTVerifyGetKey> => {
    const r = await f(issuer + "/.well-known/openid-configuration", { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000), redirect: "error" });
    if (!r.ok) throw new Error("OIDC discovery: HTTP " + r.status);
    const m: any = await r.json();
    if (String(m?.issuer ?? "").replace(/\/+$/, "") !== issuer) throw new Error("OIDC discovery: issuer does not match");
    const j = new URL(String(m?.jwks_uri ?? ""));
    if (!(j.protocol === "https:" || (j.protocol === "http:" && isLocal(j)))) throw new Error("OIDC discovery: jwks_uri must be https");
    return createRemoteJWKSet(j, { timeoutDuration: 10_000, cooldownDuration: 30_000, cacheMaxAge: 600_000 });
  };
  return (async (header: any, token: any) => {
    if (!keys) {
      if (Date.now() - failedAt < 30_000) throw new Error("OIDC discovery failed recently");
      const p = pending ||= load().finally(() => { pending = null; });
      try { keys = await p; } catch (e) { failedAt = Date.now(); console.error("mcp: " + String((e as Error)?.message || e)); throw e; }
    }
    return keys(header, token);
  }) as JWTVerifyGetKey;
}

// ---------- Prüfung von außen (Einstellungen > Fernsteuerung > Prüfen) ----------

export type OidcCheck = { reach: boolean; oauth: boolean; issuer: boolean; discovery: boolean; scopes: boolean; detail: string };

// Ruft die öffentliche Adresse ohne Token auf (erwartet 401 mit resource_metadata), liest die Metadaten (Anmeldeserver = Aussteller)
// und die OIDC-Discovery des Ausstellers (gleicher issuer, jwks_uri; die Scopes alfred:read und alfred:write sind bekannt)
export async function checkOidcSetup(url: string, issuer: string, f: typeof fetch = fetch): Promise<OidcCheck> {
  const r: OidcCheck = { reach: false, oauth: false, issuer: false, discovery: false, scopes: false, detail: "" };
  const get = (u: string, init?: RequestInit) => f(u, { redirect: "manual", signal: AbortSignal.timeout(10_000), ...init, headers: { "user-agent": "herdr-pocket", ...(init?.headers || {}) } });
  let res: Response;
  try {
    res = await get(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
  } catch (e: any) { r.detail = "Nicht erreichbar: " + String(e?.message || e).slice(0, 120); return r; }
  r.reach = true;
  const meta = /resource_metadata="([^"]+)"/.exec(res.headers.get("www-authenticate") || "")?.[1] || "";
  if (res.status === 302 || res.status === 303) { r.detail = "Die Adresse leitet zu einer Anmeldeseite um: steht noch eine Cloudflare-Access-App davor?"; return r; }
  if (res.status !== 401 || !meta) { r.detail = `Antwort ${res.status} ohne OAuth-Hinweis: zeigt die Adresse auf diese App?`; return r; }
  r.oauth = true;
  const iss = issuer.replace(/\/+$/, "");
  try {
    const m: any = await (await get(meta)).json();
    r.issuer = Array.isArray(m?.authorization_servers) && m.authorization_servers.some((s: string) => String(s).replace(/\/+$/, "") === iss);
    if (!r.issuer) { r.detail = "Die Metadaten nennen einen anderen Anmeldeserver als HERDR_APP_MCP_OIDC_ISSUER"; return r; }
  } catch (e: any) { r.detail = "Metadaten nicht lesbar: " + String(e?.message || e).slice(0, 120); return r; }
  try {
    const d: any = await (await get(iss + "/.well-known/openid-configuration")).json();
    r.discovery = String(d?.issuer ?? "").replace(/\/+$/, "") === iss && typeof d?.jwks_uri === "string";
    if (!r.discovery) { r.detail = "Die OIDC-Discovery nennt einen anderen issuer (Hostname des Anmeldeservers prüfen) oder keine jwks_uri"; return r; }
    const sup: string[] = Array.isArray(d?.scopes_supported) ? d.scopes_supported.map(String) : [];
    r.scopes = MCP_SCOPES.every(s => sup.includes(s));
    if (!r.scopes) r.detail = "Der Anmeldeserver kennt die Scopes alfred:read und alfred:write nicht (Client Scopes anlegen)";
  } catch (e: any) { r.detail = "OIDC-Discovery nicht lesbar: " + String(e?.message || e).slice(0, 120); }
  return r;
}
