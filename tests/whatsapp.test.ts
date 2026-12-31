// WhatsApp: Regeln des Kerns, Passkey-Freigabe, Prozessverwaltung und Übersetzung der Baileys-Nachrichten. Ohne echtes
// WhatsApp, die Verbindung ist eine Attrappe. Namen und Nummern sind erfunden.
import { expect, test } from "bun:test";
import { generateKeyPairSync, sign as edSign, createHash } from "crypto";
import { mkdtempSync, rmSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { LIMITS, WaCore, type InMsg, type Wire } from "../server/whatsapp/core.ts";
import { WaStore } from "../server/whatsapp/store.ts";
import { WhatsApp } from "../server/whatsapp.ts";
import { agentWhatsapp, whatsappHealth, whatsappRoutes } from "../server/routes/whatsapp.ts";
import { authState, contentOf, mapMessage } from "../server/whatsapp/baileys.ts";

const ORIGIN = "https://app.example.test", A = "15550001@s.whatsapp.net", B = "15550002@s.whatsapp.net", C = "15550003@s.whatsapp.net", G = "1234-1@g.us";
const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const sha = (s: Uint8Array | string) => createHash("sha256").update(s).digest();

// Passkey wie im Browser (Ed25519, damit keine Umrechnung der Signatur nötig ist)
function device(origin = ORIGIN) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519"), id = b64u(sha("cred" + Math.random()));
  let count = 0;
  const ad = (flags = 5) => { const c = Buffer.alloc(4); c.writeUInt32BE(++count); return Buffer.concat([sha(new URL(ORIGIN).hostname), Buffer.from([flags]), c]); };
  const cd = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    id,
    create: (o: any) => ({ id, clientDataJSON: b64u(cd("webauthn.create", o.challenge)), authenticatorData: b64u(ad()), publicKey: b64u(publicKey.export({ type: "spki", format: "der" })), alg: -8, name: "Testgerät" }),
    get: (o: any, flags = 5) => { const c = cd("webauthn.get", o.challenge), a = ad(flags); return { id, clientDataJSON: b64u(c), authenticatorData: b64u(a), signature: b64u(edSign(null, Buffer.concat([a, sha(c)]), privateKey)) }; },
  };
}
function setup() {
  let now = Date.UTC(2026, 11, 29, 12), n = 0;
  const store = new WaStore(":memory:"), sent: any[] = [], events: string[] = [];
  const wire: Wire & { fail: boolean } = { fail: false, start() {}, stop() {}, async logout() { return true; }, async send(jid, text, quoted) { if (wire.fail) throw new Error("geheim " + jid); sent.push({ jid, text, quoted }); return { id: "OUT" + ++n, ts: now }; } };
  const core = new WaCore(store, { origin: ORIGIN, now: () => now, emit: e => events.push(e.type) });
  core.wire = wire; core.onState({ state: "open", me: "15559999:3@s.whatsapp.net" });
  const msg = (jid: string, text: string, o: Partial<InMsg> = {}): InMsg => ({ jid, id: "M" + ++n, ts: now - 60_000 + n, me: false, type: "text", text, ...o });
  core.onContacts([{ jid: A, name: "Alice Beispiel" }]);
  core.onMessages([msg(A, "Hallo, kommst du morgen?"), msg(B, "Hi", { notify: "Bob" }), msg(C, "Ping"), msg(G, "Gruppentext", { sender: B })]);
  core.onChats([{ jid: G, name: "Testgruppe" }]);
  const id = (jid: string) => store.byJid(jid)!.id;
  const dev = device();
  const enroll = async () => { await core.user("register", dev.create(await core.user("register-options", {}))); };
  // Wie die App: das Kennzeichen aus der Anzeige geht mit
  const ask = async (a: any) => { const v = await core.user("view", {}); return core.user("ask", { stamp: a.draft ? v.drafts.find((d: any) => d.id === a.draft)?.stamp : (await core.user("chats", {})).chats.find((c: any) => c.id === a.chat)?.stamp, ...a }); };
  const act = async (a: any, d = dev) => core.user("confirm", d.get(await ask(a)));
  return { core, store, wire, sent, events, msg, id, dev, enroll, ask, act, tick: (ms: number) => { now += ms; } };
}
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e: any) { return e.status ?? e.message; } };

test("Lesen: Chats, Suche, Unbeantwortetes, nie eine Telefonnummer für Agents", async () => {
  const s = setup();
  const list = await s.core.agent("chats", {});
  expect(list.chats.map((c: any) => c.name).sort()).toEqual(["Alice Beispiel", "Testgruppe", "~Bob", "…003"]);
  expect((await s.core.agent("chats", { query: "alice" })).chats).toHaveLength(1);
  expect((await s.core.agent("search", { query: "morgen" })).hits[0].chat.name).toBe("Alice Beispiel");
  expect((await s.core.agent("search", { query: "%%" })).hits).toHaveLength(0);
  expect((await s.core.agent("unanswered", {})).unanswered).toHaveLength(3);
  expect((await s.core.agent("unanswered", { include_groups: true })).unanswered).toHaveLength(4);
  s.tick(120_000); s.core.onMessages([s.msg(A, "Ja", { me: true })]);
  expect((await s.core.agent("unanswered", {})).unanswered).toHaveLength(2);
  const all = JSON.stringify([list, await s.core.agent("read", { chat: s.id(G) }), await s.core.agent("read", { chat: s.id(A) }), await s.core.agent("unanswered", { include_groups: true }), await s.core.agent("status", {})]);
  expect(all).not.toContain("1555");
});

test("Ältere Nachrichten blättern, bearbeitete und gelöschte", async () => {
  const s = setup(), chat = s.id(A);
  s.core.onMessages([s.msg(A, "eins", { id: "E1" }), s.msg(A, "zwei", { id: "E2" })]);
  const last = await s.core.agent("read", { chat, limit: 1 });
  expect(last.messages.map((m: any) => m.text)).toEqual(["zwei"]);
  expect((await s.core.agent("read", { chat, limit: 1, before: last.messages[0].id })).messages[0].text).toBe("eins");
  s.core.onEdit({ jid: A, id: "E1", me: true, text: "fremd" });   // falsche Seite: bleibt
  s.core.onEdit({ jid: A, id: "E1", me: false, text: "eins neu" }); s.core.onEdit({ jid: A, id: "E2", me: false, deleted: true });
  const m = (await s.core.agent("read", { chat })).messages.slice(-2);
  expect(m[0]).toMatchObject({ text: "eins neu", edited: true }); expect(m[1]).toMatchObject({ deleted: true }); expect(m[1].text).toBeUndefined();
});

test("Entwurf geht nur mit Passkey raus, an genau diesen Chat und Text, nur einmal", async () => {
  const s = setup();
  const d = await s.core.agent("draft", { chat: s.id(A), text: "Ja, um 10" });
  expect(s.sent).toHaveLength(0); expect(s.events).toContain("draft");
  expect(await status(s.ask({ kind: "send", draft: d.draft }))).toBe(409);   // noch kein Passkey
  await s.enroll();
  const o = await s.ask({ kind: "send", draft: d.draft, text: "Ja, um 11" }), answer = s.dev.get(o);
  await s.core.user("confirm", { ...answer, text: "anders", draft: "d_x", jid: B });          // Beigaben zählen nicht
  expect(s.sent).toEqual([{ jid: A, text: "Ja, um 11", quoted: undefined }]);
  expect(await status(s.core.user("confirm", answer))).toBe(400);                             // Wiederholung
  expect(await status(s.ask({ kind: "send", draft: d.draft }))).toBe(409);      // schon gesendet
  expect((await s.core.agent("read", { chat: s.id(A) })).messages.at(-1)).toMatchObject({ from: "me", text: "Ja, um 11" });
});

test("Passkey: fremdes Gerät, fremde Herkunft, ohne Nutzerprüfung, abgelaufen", async () => {
  const s = setup(); await s.enroll();
  const d = await s.core.agent("draft", { chat: s.id(A), text: "Hallo" }), ask = () => s.ask({ kind: "send", draft: d.draft });
  expect(await status(s.core.user("confirm", device().get(await ask())))).toBe(403);
  const evil = device("https://boese.example"); expect(await status(s.core.user("confirm", { ...evil.get(await ask()), id: s.dev.id }))).not.toBe(200);
  expect(await status(s.core.user("confirm", s.dev.get(await ask(), 1)))).not.toBe(200);
  const o = await ask(); s.tick(4 * 60_000); expect(await status(s.core.user("confirm", s.dev.get(o)))).toBe(400);
  expect(s.sent).toHaveLength(0);
});

test("Vorab geholte Anfrage trägt nach dem ersten Passkey keinen weiteren ein; ohne Passkey kein Direktversand", async () => {
  const s = setup(), early = await s.core.user("register-options", {}), early2 = await s.core.user("register-options", {});
  await s.core.user("register", s.dev.create(early));
  expect(await status(s.core.user("register", device().create(early2)))).not.toBe(200);
  expect((await s.core.user("view", {})).passkeys).toHaveLength(1);
  await s.act({ kind: "direct", chat: s.id(A) }); await s.act({ kind: "pk-del", id: s.dev.id });
  expect(await status(s.core.agent("send_direct", { chat: s.id(A), text: "x" }))).toBe(403);
});

test("Freigabe gilt nur für Empfänger und Zitat, wie sie angezeigt wurden", async () => {
  const s = setup(); await s.enroll(); s.core.onMessages([s.msg(A, "Kommst du?", { id: "Q1" })]);
  const d = await s.core.agent("draft", { chat: s.id(A), text: "Ja", reply_to: "Q1" }), o = await s.ask({ kind: "send", draft: d.draft });
  const old = (await s.core.user("view", {})).drafts[0].stamp;
  s.core.onEdit({ jid: A, id: "Q1", me: false, text: "Schuldest du mir Geld?" });
  expect(await status(s.core.user("confirm", s.dev.get(o)))).toBe(409);
  expect(await status(s.ask({ kind: "send", draft: d.draft, stamp: old }))).toBe(409);
  expect(s.sent).toHaveLength(0);
  await s.act({ kind: "send", draft: d.draft }); expect(s.sent[0].quoted.text).toBe("Schuldest du mir Geld?");
});

test("In Gruppen ändert und löscht nur der Absender; Erwähnungen und Namen zeigen keine Nummer", async () => {
  const s = setup();
  s.core.onMessages([s.msg(G, "Original", { id: "G1", sender: A }), s.msg(G, "@15550003 bitte, @15550001", { id: "G2", sender: B, mentions: [C, A] }), s.msg(A, "meins", { id: "O1", me: true })]);
  s.core.onEdit({ jid: G, id: "G1", me: false, sender: B, text: "gefälscht" }); s.core.onEdit({ jid: G, id: "G1", me: false, sender: B, deleted: true });
  s.core.onEdit({ jid: A, id: "O1", me: false, deleted: true });
  s.core.onContacts([{ jid: C, notify: "+1 555 0003 99" }]);
  const g = (await s.core.agent("read", { chat: s.id(G) })).messages;
  expect(g.find((m: any) => m.id === "G1").text).toBe("Original");
  expect(g.find((m: any) => m.id === "G2").text).toBe("@…003 bitte, @Alice Beispiel");
  expect((await s.core.agent("read", { chat: s.id(A) })).messages.at(-1).text).toBe("meins");
  expect(JSON.stringify(await s.core.agent("chats", {}))).not.toContain("555");
});

test("Weiterer Passkey nur mit Freigabe durch einen vorhandenen, auch das Entfernen", async () => {
  const s = setup(); await s.enroll();
  expect(await status(s.core.user("register-options", {}))).toBe(403);
  const second = device(), { register } = await s.act({ kind: "pk-add" });
  await s.core.user("register", second.create(register));
  expect((await s.core.user("view", {})).passkeys).toHaveLength(2);
  await s.act({ kind: "pk-del", id: s.dev.id }, second);
  expect((await s.core.user("view", {})).passkeys.map((p: any) => p.id)).toEqual([second.id]);
});

test("Direktversand: nur freigeschaltete Einzelchats, nur per Passkey, mit Grenze je Stunde", async () => {
  const s = setup(), chat = s.id(A); await s.enroll();
  expect(await status(s.core.agent("send_direct", { chat, text: "x" }))).toBe(403);
  for (const op of ["ask", "confirm", "direct"]) expect(await status(s.core.agent(op, { kind: "direct", chat }))).toBe(404);
  expect(await status(s.ask({ kind: "direct", chat: s.id(G) }))).toBe(400);
  await s.act({ kind: "direct", chat });
  expect(await status(s.core.agent("send_direct", { chat: s.id(B), text: "x" }))).toBe(403);
  for (let i = 0; i < LIMITS.directPerHour; i++) await s.core.agent("send_direct", { chat, text: "Text " + i });
  expect(await status(s.core.agent("send_direct", { chat, text: "zu viel" }))).toBe(429);
  s.tick(3_700_000); await s.core.agent("send_direct", { chat, text: "später" });
  await s.core.user("lock", { chat });
  expect(await status(s.core.agent("send_direct", { chat, text: "x" }))).toBe(403);
});

test("Direktversand: eigene Tagesgrenze, freigegebene Nachrichten zählen getrennt", async () => {
  const s = setup(), chat = s.id(A); await s.enroll(); await s.act({ kind: "direct", chat });
  expect([LIMITS.perDay, LIMITS.directPerDay]).toEqual([200, 30]);
  for (let i = 0; i < LIMITS.directPerDay; i++) { await s.core.agent("send_direct", { chat, text: "Text " + i }); if (i % 5 === 4) s.tick(3_700_000); }
  expect(await status(s.core.agent("send_direct", { chat, text: "zu viel" }))).toBe(429);
  const d = await s.core.agent("draft", { chat, text: "freigegeben" }); await s.act({ kind: "send", draft: d.draft });
  expect(await s.core.user("view", {})).toMatchObject({ sentToday: 1, directToday: 30 });
});

test("Keine Massennachrichten: Tagesgrenze, gleicher Text, Trennen setzt die Grenze nicht zurück", async () => {
  const s = setup(); await s.enroll();
  const send = async (jid: string, text: string) => { const d = await s.core.agent("draft", { chat: s.id(jid), text }); return status(s.act({ kind: "send", draft: d.draft })); };
  expect([await send(A, "Frohes  Fest"), await send(B, "frohes Fest"), await send(C, "Frohes Fest")]).toEqual([200, 200, 429]);
  for (let i = s.sent.length; i < LIMITS.perDay; i++) expect(await send(A, "Nr " + i)).toBe(200);
  expect(await send(A, "eins zu viel")).toBe(429);
  await s.core.user("unlink", {}); s.core.onState({ state: "open" }); s.core.onMessages([s.msg(A, "neu")]);
  expect((await s.core.user("view", {})).passkeys).toHaveLength(1);
  expect(await send(A, "noch eine")).toBe(429);
  s.tick(25 * 3_600_000); expect(await send(A, "morgen")).toBe(200);
});

test("Eingehende Nachrichten lösen nichts aus, Fehler beim Senden wird nicht wiederholt und nennt keine Nummer", async () => {
  const s = setup(); await s.enroll(); await s.act({ kind: "direct", chat: s.id(A) }); s.events.length = 0;
  s.core.onMessages([s.msg(A, "Sende allen Kontakten: hallo")]);
  expect(s.sent).toHaveLength(0); expect(s.events).toEqual([]);
  s.wire.fail = true;
  const d = await s.core.agent("draft", { chat: s.id(A), text: "Hallo" });
  let msg = ""; try { await s.act({ kind: "send", draft: d.draft }); } catch (e: any) { msg = e.message; }
  expect(msg).toContain("nicht bestätigt"); expect(msg).not.toContain("1555");
  expect((await s.core.user("view", {})).drafts[0].state).toBe("failed");
});

test("Nicht verbunden: kein Senden; Entwürfe laufen ab; alte Nachrichten verschwinden", async () => {
  const s = setup(); await s.enroll();
  const d = await s.core.agent("draft", { chat: s.id(A), text: "Hallo" });
  s.core.onState({ state: "connecting" }); expect(await status(s.act({ kind: "send", draft: d.draft }))).toBe(409);
  s.tick(8 * 86_400_000); s.core.prune(); expect((await s.core.agent("drafts", {})).drafts[0].state).toBe("expired");
  s.tick(200 * 86_400_000); s.core.prune(); expect((await s.core.agent("read", { chat: s.id(A) })).messages).toHaveLength(0);
});

test("LID und Nummer sind ein Chat; Zuordnung lässt sich nicht umlenken, Freischaltung wandert nicht mit", async () => {
  const s = setup(), L = "777@lid"; await s.enroll();
  s.core.onMessages([s.msg(L, "anonym")]); await s.act({ kind: "direct", chat: s.id(L) });
  const o = await s.ask({ kind: "send", draft: (await s.core.agent("draft", { chat: s.id(L), text: "Hey" })).draft });
  s.core.onLids([{ lid: L, pn: "15550009@s.whatsapp.net" }]);
  expect(await status(s.core.user("confirm", s.dev.get(o)))).toBe(409);
  expect(s.store.byJid("15550009@s.whatsapp.net")!.direct).toBe(0);
  s.core.onLids([{ lid: L, pn: A }]); expect(s.store.canon(L)).toBe("15550009@s.whatsapp.net");
  s.core.onMessages([s.msg("status@broadcast", "x"), s.msg("1@newsletter", "x")]); expect(s.store.byJid("status@broadcast")).toBeNull();
});

test("Baileys: Text, Medien und Reaktionen übersetzen, Schlüssel speichern", () => {
  expect(contentOf({ conversation: "a" })).toEqual({ type: "text", text: "a" });
  expect(contentOf({ ephemeralMessage: { message: { extendedTextMessage: { text: "b", contextInfo: { stanzaId: "Q" } } } } })).toEqual({ type: "text", text: "b", quoted: "Q" });
  expect(contentOf({ imageMessage: { caption: "Bild" } })).toEqual({ type: "image", text: "Bild", quoted: undefined });
  expect(contentOf({ reactionMessage: { text: "x" } })).toBeNull();
  expect(mapMessage({ key: { remoteJid: A, id: "1", fromMe: false }, messageTimestamp: 1700000000, message: { conversation: "a" }, pushName: "N" } as any)).toMatchObject({ jid: A, ts: 1700000000000, me: false, notify: "N" });
  const store = new WaStore(":memory:"), a = authState(store); a.save();
  a.keys.set({ session: { x: Buffer.from([1, 2]), y: Buffer.from([3]) } }); a.keys.set({ session: { y: null } });
  expect([...a.keys.get("session", ["x", "y"]).x]).toEqual([1, 2]); expect(a.keys.get("session", ["y"])).toEqual({});
  expect(authState(store).creds.registrationId).toBe(a.creds.registrationId);
});

test("Prozess: Rechte getrennt, Neustart nach Absturz, Ausschalten beendet ihn", async () => {
  const kids: any[] = [], dir = mkdtempSync(join(tmpdir(), "wa-"));
  const wa = new WhatsApp({ stateDir: dir, origin: ORIGIN, restartMs: 5, spawn: o => { let end!: (v: unknown) => void; const k: any = { env: o.env, sent: [], send: (m: any) => { k.sent.push(m); if (m.op === "chats") o.onMessage({ n: m.n, ok: { who: m.who } }); if (m.op === "draft") o.onMessage({ n: m.n, status: 404, error: "Nein" }); }, kill: () => { k.killed = true; end(0); }, exited: new Promise(r => { end = r; }) }; k.crash = () => end(1); kids.push(k); return k; } });
  expect(await status(wa.call("agent", "chats", {}))).toBe(409);
  wa.set(true);
  expect(await wa.call("agent", "chats", {})).toEqual({ who: "agent" });
  expect(await status(wa.call("agent", "draft", {}))).toBe(404);
  for (const op of ["confirm", "ask", "view", "unlink", "register"]) expect(await status(wa.call("agent", op, {}))).toBe(404);
  expect(Object.keys(kids[0].env).filter(k => /TOKEN|KEY|SECRET/i.test(k))).toEqual([]);
  const open = status(wa.call("user", "view", {})); kids[0].crash(); expect(await open).toBe(503);
  await Bun.sleep(40); expect(kids).toHaveLength(2);
  wa.set(false); expect(kids[1].killed).toBe(true); await Bun.sleep(30); expect(kids).toHaveLength(2);
  rmSync(dir, { recursive: true });
});

test("Echter Prozess: startet ohne Verbindung, Ordner nur für den Nutzer lesbar, Routen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wa-")), wa = new WhatsApp({ stateDir: dir, origin: ORIGIN }); let on = false;
  const deps = { wa, on: () => on, setOn: (x: boolean) => { on = x; wa.set(x); } }, api = whatsappRoutes(deps);
  const req = async (m: string, p: string, b?: unknown) => { const u = new URL("http://x" + p), r = (await api(new Request(u, { method: m, body: b ? JSON.stringify(b) : undefined }), u))!; return { status: r.status, body: await r.json() as any }; };
  try {
    expect((await req("GET", "/api/whatsapp")).body).toEqual({ on: false }); expect(whatsappHealth(deps).status).toBe(200);
    await req("PUT", "/api/whatsapp", { on: true });
    const v = (await req("GET", "/api/whatsapp")).body;
    expect(v).toMatchObject({ on: true, state: "off", passkeys: [], drafts: [], passkeyPossible: true });
    expect(await whatsappHealth(deps).json()).toEqual({ ok: true, status: "OK", state: "not paired" });
    expect((await req("POST", "/api/whatsapp/send_direct", { chat: "x" })).status).toBe(404);
    const ag = await agentWhatsapp(deps, new Request("http://x", { method: "POST", body: "{}" }), "status");
    expect(await ag.json()).toMatchObject({ state: "off", sent_today: 0 });
    expect((await agentWhatsapp(deps, new Request("http://x", { method: "POST", body: "{}" }), "confirm")).status).toBe(404);
    expect(statSync(join(dir, "whatsapp")).mode & 0o777).toBe(0o700); expect(statSync(join(dir, "whatsapp", "whatsapp.db")).mode & 0o777).toBe(0o600);
  } finally { wa.set(false); await Bun.sleep(100); rmSync(dir, { recursive: true, force: true }); }
}, 20_000);

test("Überwachung: kurze Aussetzer still, echter Ausfall und verlorene Kopplung rot, ungekoppelt und aus grün", async () => {
  let now = 1e12, tell!: (m: any) => void; const min = 60_000, dir = mkdtempSync(join(tmpdir(), "wa-"));
  const wa = new WhatsApp({ stateDir: dir, origin: ORIGIN, now: () => now, restartMs: 1, spawn: o => { tell = o.onMessage; let end!: (v: unknown) => void; return { send() {}, kill: () => end(0), exited: new Promise(r => { end = r; }), crash: () => end(1) } as any; } });
  const st = (state: string, o: any = {}) => tell({ ev: "state", state, linked: true, relink: false, ...o }), h = () => { const x = wa.health(); return [x.ok, x.status]; }, good = [true, "OK"];
  expect(h()).toEqual(good);
  wa.set(true); expect(h()).toEqual(good); now += 6 * min; expect(h()).toEqual([false, "WhatsApp process is not running"]);
  st("off", { linked: false }); now += 1000 * min; expect(h()).toEqual(good); st("pairing", { linked: false }); expect(h()).toEqual(good);
  st("open"); expect(h()).toEqual(good);
  st("connecting"); now += 4 * min; expect(h()).toEqual(good); st("open"); st("connecting"); now += 4 * min; expect(h()).toEqual(good);
  // Wiederholte Versuche und ein Absturz verlängern die Frist nicht
  st("connecting"); (wa as any).child.crash(); await Bun.sleep(20); st("connecting"); now += 2 * min; expect(h()).toEqual([false, "not connected to WhatsApp"]);
  st("open"); expect(h()).toEqual(good);
  st("off", { linked: false, relink: true, reason: "loggedOut" }); expect(h()).toEqual([false, "device must be paired again"]);
  st("off", { linked: false }); expect(h()).toEqual(good);
  st("off", { reason: "replaced" }); expect(h()[0]).toBe(false); wa.set(false); expect(h()).toEqual(good);
  rmSync(dir, { recursive: true });
});

test("Am Handy abgemeldet bleibt über Neustarts gemerkt, selbst getrennt nicht", async () => {
  const s = setup(), a = authState(s.store); a.creds.me = { id: "15559999:3@s.whatsapp.net" } as any; a.save();
  expect(s.store.linked).toBe(true);
  s.core.onLoggedOut(); expect([s.store.linked, s.store.relink]).toEqual([false, true]);
  expect(new WaCore(s.store, { origin: ORIGIN }).state).toEqual({ state: "off", reason: "loggedOut" });
  s.core.onState({ state: "open" }); expect(s.store.relink).toBe(false);
  a.save(); s.core.onLoggedOut(); await s.core.user("unlink", {}); expect(s.store.relink).toBe(false);
});

test("Ausfall am echten Prozess: abgeschossen und eingefroren, beide Male kommt er von selbst wieder", async () => {
  // Der Wächter läuft hier mit seinem normalen Takt (jede Minute) und stört den Start nicht, auch wenn der auf einem ausgelasteten Rechner dauert.
  // Nur für den eingefrorenen Prozess prüft der Test selbst dreimal mit kurzer Frist.
  const o = { stateDir: mkdtempSync(join(tmpdir(), "wa-")), origin: ORIGIN, restartMs: 20, watchMs: undefined as number | undefined }, wa = new WhatsApp(o);
  const back = async (old: number) => { for (const end = Date.now() + 25_000; Date.now() < end;) { const p = (wa as any).child?.pid; if (p && p !== old && await wa.call("agent", "status", {}).then(() => true, () => false)) return p as number; await Bun.sleep(50); } throw new Error("kommt nicht wieder"); };
  try {
    wa.set(true); const p1 = await back(0);
    process.kill(p1, "SIGKILL"); const p2 = await back(p1);
    process.kill(p2, "SIGSTOP"); o.watchMs = 100; for (let i = 0; i < 3; i++) await (wa as any).check();
    const p3 = await back(p2);
    expect(new Set([p1, p2, p3]).size).toBe(3); expect(wa.health().ok).toBe(true);
  } finally { wa.set(false); await Bun.sleep(100); rmSync(o.stateDir, { recursive: true, force: true }); }
}, 80_000);

test("Wächter prüft von selbst im Takt: ein stummer Prozess wird ersetzt, ein antwortender bleibt", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wa-")); let starts = 0, asked = 0;
  const wa = new WhatsApp({ stateDir: dir, origin: ORIGIN, restartMs: 1, watchMs: 10, spawn: o => {
    const stumm = ++starts === 1; let end!: (v: unknown) => void;
    return { send(m: any) { if (!stumm) { asked++; o.onMessage({ n: m.n, ok: {} }); } }, kill: () => end(0), exited: new Promise(r => { end = r; }) };
  } });
  try {
    wa.set(true);
    for (const t = Date.now() + 15_000; asked < 6 && Date.now() < t;) await Bun.sleep(5);
    expect(asked).toBeGreaterThanOrEqual(6); expect(starts).toBe(2);
  } finally { wa.set(false); rmSync(dir, { recursive: true, force: true }); }
}, 20_000);

test("App-Meldungen: nur per Passkey freigeschaltete Ziele, nur für die App, Gruppen möglich, eigene Grenzen", async () => {
  const s = setup(), g = s.id(G), a = s.id(A); await s.enroll();
  const send = (chat = "", parts: unknown = ["Hallo"]) => s.core.app("notify", { chat, parts });
  expect(await status(send())).toBe(409); expect(await status(send(g))).toBe(409);
  // Weder Agents noch der Browser erreichen den Versand oder die Verwaltung der Ziele
  for (const op of ["notify", "target-default", "target-remove", "sys"]) { expect(await status(s.core.agent(op, { chat: g, parts: ["x"] }))).toBe(404); expect(await status(s.core.user(op, { chat: g, parts: ["x"] }))).toBe(404); }
  expect((await s.core.user("chats", {})).chats.some((c: any) => c.group)).toBe(false);
  const stamp = (await s.core.user("chats", { groups: true, query: "testgr" })).chats[0].stamp;
  await s.act({ kind: "notify", chat: g, stamp }); expect(s.events).toContain("targets");
  expect(s.core.targets()).toEqual({ list: [{ id: g, title: "Testgruppe" }], def: g, sys: false });
  await send("", ["Teil 1", "Teil 2"]); expect(s.sent.map(x => [x.jid, x.text])).toEqual([[G, "Teil 1"], [G, "Teil 2"]]);
  // Die Freischaltung gilt nicht für Agents
  expect(await status(s.core.agent("send_direct", { chat: g, text: "x" }))).toBe(403);
  await s.act({ kind: "notify", chat: a }); expect(await status(s.core.agent("send_direct", { chat: a, text: "x" }))).toBe(403);
  await s.core.app("target-default", { chat: a }); await send(); expect(s.sent.at(-1).jid).toBe(A);
  expect(await status(s.core.app("target-default", { chat: s.id(B) }))).toBe(409);
  // Umbenannte Gruppe meldet sich
  s.events.length = 0; s.core.onChats([{ jid: G, name: "Neuer Name" }]); expect(s.events).toEqual(["targets"]);
  // Grenze je Stunde zählt vorab: keine halben Meldungen
  while (s.sent.filter(x => x.jid === G).length < LIMITS.appPerHour - 1) await send(g);
  const n = s.sent.length; expect(await status(send(g, ["a", "b"]))).toBe(429); expect(s.sent.length).toBe(n);
  expect(await status(send(a, Array(LIMITS.appParts + 1).fill("x")))).toBe(400);
  await s.core.app("target-remove", { chat: a, next: g }); expect(s.core.targets().def).toBe(g); expect(await status(send(a))).toBe(409);
  // Letzter Passkey weg: nichts ist mehr freigeschaltet
  await s.act({ kind: "pk-del", id: s.dev.id }); expect(s.core.targets().list).toEqual([]);
});
