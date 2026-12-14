// Fernsteuerung per MCP mit eigenem OIDC-Anmeldeserver (server/mcpauth.ts): Einrichtung aus der Umgebung, Metadaten,
// WWW-Authenticate, Token-Prüfung per JWKS (Signatur, Aussteller, Audience, Ablauf, Client, Nutzer), Scopes je Werkzeug
import { test, expect, afterAll } from "bun:test";
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from "jose";
import { oidcConfig, OidcConfigError, metadataUrl, protectedResourceMetadata, challenge, unauthorized, makeOidcVerifier, discoveryKeys, scopesOf, checkOidcSetup, type OidcConfig } from "../server/mcpauth.ts";
import { handleMcp, mcpHttp, toolsFor, toolScope, toolsAllowed, missingScope, SCOPE_READ, SCOPE_WRITE, type McpDeps } from "../server/mcp.ts";

const ISS = "https://kc.example.com/realms/alfred";
const RES = "https://alfred-mcp.example.com/mcp";
const ENV = { HERDR_APP_MCP_OIDC_ISSUER: ISS + "/", HERDR_APP_MCP_OIDC_AUDIENCE: RES, HERDR_APP_MCP_OIDC_CLIENT_ID: "claude-alfred", HERDR_APP_MCP_URL: "https://alfred-mcp.example.com" };

test("Einrichtung: ohne Variablen keine, sonst vollständig oder Fehler", () => {
  expect(oidcConfig({})).toBeNull();
  expect(oidcConfig({ HERDR_APP_MCP_URL: RES })).toBeNull();
  expect(oidcConfig(ENV)).toEqual({ issuer: ISS, audience: [RES], clients: ["claude-alfred"], users: [], resource: RES });
  // Adresse aus der Audience, mehrere Clients und Nutzer
  expect(oidcConfig({ HERDR_APP_MCP_OIDC_ISSUER: ISS, HERDR_APP_MCP_OIDC_AUDIENCE: RES, HERDR_APP_MCP_OIDC_CLIENT_ID: "a, b", HERDR_APP_MCP_OIDC_USERS: "Dennis,me@x.de" }))
    .toEqual({ issuer: ISS, audience: [RES], clients: ["a", "b"], users: ["dennis", "me@x.de"], resource: RES });
  const bad = (env: Record<string, string>, msg: RegExp) => expect(() => oidcConfig(env)).toThrow(msg);
  bad({ HERDR_APP_MCP_OIDC_AUDIENCE: RES }, /ISSUER fehlt/);
  bad({ HERDR_APP_MCP_OIDC_ISSUER: "kc.example.com", HERDR_APP_MCP_OIDC_AUDIENCE: RES }, /keine Adresse/);
  bad({ HERDR_APP_MCP_OIDC_ISSUER: "http://kc.example.com/realms/a", HERDR_APP_MCP_OIDC_AUDIENCE: RES }, /https/);
  bad({ HERDR_APP_MCP_OIDC_ISSUER: ISS + "?x=1", HERDR_APP_MCP_OIDC_AUDIENCE: RES }, /https/);
  bad({ HERDR_APP_MCP_OIDC_ISSUER: ISS }, /AUDIENCE fehlt/);
  bad({ HERDR_APP_MCP_OIDC_ISSUER: ISS, HERDR_APP_MCP_OIDC_AUDIENCE: "alfred-mcp" }, /HERDR_APP_MCP_URL fehlt/);
  bad({ HERDR_APP_MCP_OIDC_ISSUER: ISS, HERDR_APP_MCP_OIDC_AUDIENCE: "alfred-mcp", HERDR_APP_MCP_URL: "http://x.example.com/mcp" }, /HERDR_APP_MCP_URL/);
  expect(() => oidcConfig({ HERDR_APP_MCP_OIDC_ISSUER: ISS })).toThrow(OidcConfigError);
  // http nur für einen Anmeldeserver auf diesem Rechner
  expect(oidcConfig({ HERDR_APP_MCP_OIDC_ISSUER: "http://127.0.0.1:8080/realms/t", HERDR_APP_MCP_OIDC_AUDIENCE: "x", HERDR_APP_MCP_URL: RES })!.issuer).toBe("http://127.0.0.1:8080/realms/t");
});

const C: OidcConfig = { issuer: ISS, audience: [RES], clients: ["claude-alfred"], users: [], resource: RES };

test("Protected Resource Metadata und WWW-Authenticate", async () => {
  expect(metadataUrl(RES)).toBe("https://alfred-mcp.example.com/.well-known/oauth-protected-resource/mcp");
  expect(protectedResourceMetadata(C, "Alfred")).toEqual({
    resource: RES, authorization_servers: [ISS], scopes_supported: ["alfred:read", "alfred:write"], bearer_methods_supported: ["header"], resource_name: "Alfred (MCP)",
  });
  expect(challenge(C)).toBe('Bearer resource_metadata="https://alfred-mcp.example.com/.well-known/oauth-protected-resource/mcp", scope="alfred:read alfred:write"');
  expect(challenge(C, { error: "insufficient_scope", scope: ["alfred:read", "alfred:write"], description: 'x"y' }))
    .toBe('Bearer error="insufficient_scope", resource_metadata="https://alfred-mcp.example.com/.well-known/oauth-protected-resource/mcp", scope="alfred:read alfred:write", error_description="x y"');
  const r = unauthorized(C, "invalid_token", "Token expired");
  expect(r.status).toBe(401);
  expect(r.headers.get("www-authenticate")).toContain('error="invalid_token"');
  expect(r.headers.get("www-authenticate")).toContain("resource_metadata=");
  expect((await r.json()).error).toBe("invalid_token");
  expect(unauthorized(C).headers.get("www-authenticate")).not.toContain("error=");
});

test("Scopes aus scope oder scp", () => {
  expect(scopesOf({ scope: "openid alfred:read  profile" })).toEqual(["openid", "alfred:read", "profile"]);
  expect(scopesOf({ scp: ["alfred:write"] })).toEqual(["alfred:write"]);
  expect(scopesOf({})).toEqual([]);
});

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const KEYS = createLocalJWKSet({ keys: [jwk] });
const now = () => Math.floor(Date.now() / 1000);
async function token(claims: Record<string, unknown> = {}, o: { exp?: number; key?: any; alg?: string; iss?: string; aud?: string | string[] } = {}) {
  const base = { typ: "Bearer", azp: "claude-alfred", sub: "u-1", preferred_username: "dennis", scope: "openid alfred:read alfred:write", ...claims };
  return new SignJWT(base).setProtectedHeader({ alg: o.alg || "RS256", kid: "k1" }).setIssuer(o.iss ?? ISS).setAudience(o.aud ?? [RES, "account"])
    .setIssuedAt().setExpirationTime(o.exp ?? now() + 300).sign(o.key || privateKey);
}
const req = (auth?: string) => new Request(RES, { method: "POST", headers: auth ? { authorization: auth } : {} });

test("Token-Prüfung: gültig mit Scopes, sonst abgelehnt mit Grund", async () => {
  const v = makeOidcVerifier(C, KEYS);
  const ok = await v(req("Bearer " + await token()));
  expect(ok).toEqual({ ok: true, sub: "u-1", user: "dennis", client: "claude-alfred", scopes: ["alfred:read", "alfred:write"] });
  expect(await v(req("bearer " + await token({ scope: "openid alfred:read" })))).toMatchObject({ ok: true, scopes: ["alfred:read"] });
  expect(await v(req())).toEqual({ ok: false, detail: "Bearer token required" });
  expect(await v(req("Basic Zm9vOmJhcg=="))).toMatchObject({ ok: false, error: "invalid_request" });
  expect(await v(req("Bearer a b"))).toMatchObject({ ok: false, error: "invalid_request" });
  const no = async (t: string, detail?: string) => { const r = await v(req("Bearer " + t)); expect(r.ok).toBe(false); expect((r as any).error).toBe("invalid_token"); if (detail) expect((r as any).detail).toBe(detail); };
  await no(await token({}, { aud: "account" }), "Token not valid here (aud)");
  await no(await token({}, { iss: "https://evil.example.com/realms/alfred" }), "Token not valid here (iss)");
  await no(await token({}, { exp: now() - 120 }), "Token expired");
  // fremder Schlüssel, HS256 mit beliebigem Geheimnis, kaputte Signatur
  const other = await generateKeyPair("RS256");
  await no(await token({}, { key: other.privateKey }));
  await no(await token({}, { alg: "HS256", key: new TextEncoder().encode("x".repeat(32)) }));
  const t = await token();
  await no(t.slice(0, -4) + (t.endsWith("AAAA") ? "BBBB" : "AAAA"));
  // ID- und Refresh-Tokens von Keycloak, fremder Client
  await no(await token({ typ: "ID" }), "Not an access token");
  await no(await token({ typ: "Refresh" }), "Not an access token");
  await no(await token({ azp: "other-client" }), "Client not allowed");
  await no(await token({ azp: undefined }), "Client not allowed");
  // ohne Clientliste jeder Client
  expect((await makeOidcVerifier({ ...C, clients: [] }, KEYS)(req("Bearer " + await token({ azp: "other" })))).ok).toBe(true);
  // ohne exp nie
  const noExp = await new SignJWT({ typ: "Bearer", azp: "claude-alfred", scope: "alfred:read" }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISS).setAudience(RES).sign(privateKey);
  await no(noExp);
});

test("Token-Prüfung: Nutzerliste nach Benutzername oder bestätigter E-Mail", async () => {
  const v = makeOidcVerifier({ ...C, users: ["dennis", "me@example.com"] }, KEYS);
  expect((await v(req("Bearer " + await token()))).ok).toBe(true);
  expect((await v(req("Bearer " + await token({ preferred_username: "mallory", email: "me@example.com", email_verified: true })))).ok).toBe(true);
  expect(await v(req("Bearer " + await token({ preferred_username: "mallory", email: "me@example.com", email_verified: false })))).toMatchObject({ ok: false, detail: "User not allowed" });
  expect(await v(req("Bearer " + await token({ preferred_username: "mallory" })))).toMatchObject({ ok: false, detail: "User not allowed" });
});

// Kleiner Anmeldeserver auf diesem Rechner: OIDC-Discovery und JWKS
let issuerOverride = "";
let discoveryHits = 0;
const kc = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch(r) {
    const u = new URL(r.url), iss = `http://127.0.0.1:${kc.port}/realms/t`;
    if (u.pathname === "/realms/t/.well-known/openid-configuration") { discoveryHits++; return Response.json({ issuer: issuerOverride || iss, jwks_uri: iss + "/protocol/openid-connect/certs", scopes_supported: ["openid", "alfred:read", "alfred:write"] }); }
    if (u.pathname === "/realms/t/protocol/openid-connect/certs") return Response.json({ keys: [jwk] });
    return new Response("nope", { status: 404 });
  },
});
afterAll(() => kc.stop(true));

test("JWKS über die OIDC-Discovery, falscher issuer wird abgelehnt", async () => {
  const iss = `http://127.0.0.1:${kc.port}/realms/t`;
  const c: OidcConfig = { ...C, issuer: iss };
  const v = makeOidcVerifier(c, discoveryKeys(iss));
  const t = await token({}, { iss });
  expect((await v(req("Bearer " + t))).ok).toBe(true);
  expect((await v(req("Bearer " + t))).ok).toBe(true);
  expect(discoveryHits).toBe(1);
  issuerOverride = "https://evil.example.com/realms/t";
  const orig = console.error; console.error = () => {};
  try {
    const v2 = makeOidcVerifier(c, discoveryKeys(iss));
    expect(await v2(req("Bearer " + t))).toMatchObject({ ok: false, error: "invalid_token" });
    // gleich danach keine neue Discovery (Sperre 30 s)
    const hits = discoveryHits;
    expect((await v2(req("Bearer " + t))).ok).toBe(false);
    expect(discoveryHits).toBe(hits);
  } finally { console.error = orig; issuerOverride = ""; }
});

// ---------- Scopes je Werkzeug (server/mcp.ts) ----------

function deps(mode: "off" | "read" | "full", scopes?: string[]) {
  const calls: any[] = [];
  const d: McpDeps = {
    mode: () => mode,
    agents: () => [{ id: "w1:p1", project: "shop", kind: "claude", status: "idle", title: "", waiting: false }],
    chat: async () => [{ role: "assistant", text: "fertig" }],
    dialog: async () => null,
    send: async (id, text) => { calls.push(["send", id, text]); return "sent"; },
    answer: async () => {},
    log: () => {},
    projects: () => [{ name: "shop", path: "~/src/shop", agents: 1 }],
    kinds: () => ["claude"], maxAgents: () => 20, options: () => [], modelOf: async () => ({ model: null, effort: null }),
    start: async o => { calls.push(["start", o]); return { id: "w2:p1" }; },
    createProject: async o => { calls.push(["project", o]); return { name: o.name, path: "~/src/" + o.name, agents: 0 }; },
    search: async () => ({ hits: [], notes: [] }),
    grant: scopes ? { scopes, challenge: s => challenge(C, { error: "insufficient_scope", scope: s }) } : undefined,
  };
  return { d, calls };
}

test("Scope je Werkzeug: lesende alfred:read, alle anderen alfred:write", () => {
  for (const t of toolsFor("read")) expect(toolScope(t.name)).toBe(SCOPE_READ);
  const write = toolsFor("full").filter(t => !toolsFor("read").includes(t));
  expect(write.length).toBeGreaterThan(0);
  for (const t of write) expect(toolScope(t.name)).toBe(SCOPE_WRITE);
  for (const n of ["list_agents", "list_projects", "search", "read_chat", "pending_questions", "agent_options"]) expect(toolScope(n)).toBe(SCOPE_READ);
  for (const n of ["start_agent", "send_message", "answer_question", "create_project"]) expect(toolScope(n)).toBe(SCOPE_WRITE);
  // unbekannte und künftige Werkzeuge (z. B. archive) sind schreibend, bis sie als lesend eingetragen sind
  expect(toolScope("archive")).toBe(SCOPE_WRITE);
  expect(toolScope("")).toBe(SCOPE_WRITE);
});

test("tools/list zeigt nur, was Stufe und Token erlauben", async () => {
  const names = async (mode: "off" | "read" | "full", scopes?: string[]) =>
    ((await handleMcp(deps(mode, scopes).d, { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools as any[]).map(t => t.name);
  expect(await names("full")).toEqual(toolsFor("full").map(t => t.name));
  expect(await names("full", [SCOPE_READ, SCOPE_WRITE])).toEqual(toolsFor("full").map(t => t.name));
  expect(await names("full", [SCOPE_READ])).toEqual(toolsFor("read").map(t => t.name));
  expect(await names("full", [SCOPE_WRITE])).toEqual(toolsFor("full").filter(t => toolScope(t.name) === SCOPE_WRITE).map(t => t.name));
  expect(await names("full", [])).toEqual([]);
  expect(await names("read", [SCOPE_WRITE])).toEqual([]);
  expect(toolsAllowed(deps("read", [SCOPE_READ, SCOPE_WRITE]).d).map(t => t.name)).toEqual(toolsFor("read").map(t => t.name));
});

test("tools/call ohne passenden Scope: Fehler, nichts ausgeführt", async () => {
  const { d, calls } = deps("full", [SCOPE_READ]);
  const r = await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "send_message", arguments: { agent: "shop", text: "los" } } });
  expect(r.result.isError).toBe(true);
  expect(r.result.content[0].text).toContain("alfred:write");
  expect(calls).toEqual([]);
  const ok = await handleMcp(d, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_agents", arguments: {} } });
  expect(ok.result.isError).toBeUndefined();
  // nur schreiben: lesen geht nicht
  const w = deps("full", [SCOPE_WRITE]);
  expect((await handleMcp(w.d, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_agents", arguments: {} } })).result.content[0].text).toContain("alfred:read");
  expect((await handleMcp(w.d, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "send_message", arguments: { agent: "shop", text: "los" } } })).result.isError).toBeUndefined();
  expect(w.calls).toEqual([["send", "w1:p1", "los"]]);
});

const post = (body: any) => new Request(RES, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("HTTP: fehlender Scope ergibt 403 insufficient_scope (Step-up), auch im Stapel, ohne Ausführung", async () => {
  const { d, calls } = deps("full", [SCOPE_READ]);
  const res = await mcpHttp(d, post({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "start_agent", arguments: { project: "shop" } } }));
  expect(res.status).toBe(403);
  const www = res.headers.get("www-authenticate")!;
  expect(www).toContain('error="insufficient_scope"');
  expect(www).toContain('scope="alfred:read alfred:write"');
  expect(www).toContain('resource_metadata="https://alfred-mcp.example.com/.well-known/oauth-protected-resource/mcp"');
  const body = await res.json();
  expect(body.id).toBe(7);
  expect(body.error.message).toContain("start_agent needs the scope alfred:write");
  const batch = await mcpHttp(d, post([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_agents", arguments: {} } }, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "create_project", arguments: { name: "neu" } } }]));
  expect(batch.status).toBe(403);
  expect(calls).toEqual([]);
  // lesend geht
  const ok = await mcpHttp(d, post({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "list_agents", arguments: {} } }));
  expect(ok.status).toBe(200);
  // Stufe "lesen" bietet send_message gar nicht an: normaler Werkzeugfehler statt Step-up
  const ro = deps("read", [SCOPE_READ]);
  const r2 = await mcpHttp(ro.d, post({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "send_message", arguments: { agent: "shop", text: "x" } } }));
  expect(r2.status).toBe(200);
  expect((await r2.json()).result.isError).toBe(true);
  expect(missingScope(ro.d, [{ method: "tools/call", params: { name: "send_message" } }])).toBeNull();
  // ohne Token-Scopes (Cloudflare Access) wie bisher nur die Stufe
  const cf = deps("full");
  expect(missingScope(cf.d, [{ method: "tools/call", params: { name: "send_message" } }])).toBeNull();
  expect((await mcpHttp(cf.d, post({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "send_message", arguments: { agent: "shop", text: "x" } } }))).status).toBe(200);
  expect(cf.calls).toEqual([["send", "w1:p1", "x"]]);
});

test("Prüfung von außen: 401 mit Metadaten, Anmeldeserver, Discovery, Scopes", async () => {
  const meta = "https://alfred-mcp.example.com/.well-known/oauth-protected-resource/mcp";
  const routes: Record<string, () => Response> = {
    [RES]: () => new Response("{}", { status: 401, headers: { "www-authenticate": challenge(C) } }),
    [meta]: () => Response.json(protectedResourceMetadata(C)),
    [ISS + "/.well-known/openid-configuration"]: () => Response.json({ issuer: ISS, jwks_uri: ISS + "/protocol/openid-connect/certs", scopes_supported: ["openid", "alfred:read", "alfred:write"] }),
  };
  const f = (async (u: any) => (routes[String(u)] || (() => new Response("", { status: 404 })))()) as unknown as typeof fetch;
  expect(await checkOidcSetup(RES, ISS, f)).toEqual({ reach: true, oauth: true, issuer: true, discovery: true, scopes: true, detail: "" });
  expect((await checkOidcSetup(RES, "https://other.example.com/realms/x", f))).toMatchObject({ oauth: true, issuer: false });
  routes[ISS + "/.well-known/openid-configuration"] = () => Response.json({ issuer: ISS, jwks_uri: "x", scopes_supported: ["openid"] });
  expect(await checkOidcSetup(RES, ISS, f)).toMatchObject({ discovery: true, scopes: false });
  routes[RES] = () => new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/" } });
  expect(await checkOidcSetup(RES, ISS, f)).toMatchObject({ reach: true, oauth: false });
  const down = (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch;
  expect((await checkOidcSetup(RES, ISS, down)).detail).toContain("Nicht erreichbar");
});
