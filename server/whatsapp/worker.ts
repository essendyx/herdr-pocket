// WhatsApp, eigener Prozess: von server/whatsapp.ts gestartet, solange WhatsApp eingeschaltet ist. Ein Absturz oder ein großer
// Verlauf trifft so nie die App. Aufrufe kommen per IPC, die Ausgabe des Prozesses wird verworfen (Bibliotheken schreiben dort
// Nummern und Schlüssel hinein). Fehler gehen nur mit eigenem Text (WaError, AuthError) hinaus.
import { AuthError } from "../localauth.ts";
import { BaileysWire } from "./baileys.ts";
import { WaCore } from "./core.ts";
import { WaError } from "./errors.ts";
import { WaStore } from "./store.ts";

process.umask(0o077);
const store = new WaStore(process.env.WA_DIR!);
const out = (m: unknown) => { try { process.send!(m); } catch {} };
const core = new WaCore(store, { origin: process.env.WA_ORIGIN || "", emit: e => out({ ev: e.type, state: core?.state.state, reason: core?.state.reason, linked: store.linked, relink: store.relink, targets: core?.targets() }) });
core.wire = new BaileysWire(core, store);

process.on("message", async (m: any) => {
  if (!m || typeof m.n !== "number") return;
  try { out({ n: m.n, ok: await (m.who === "user" ? core.user(m.op, m.args) : m.who === "app" ? core.app(m.op, m.args) : core.agent(m.op, m.args)) }); }
  catch (e) { out(e instanceof WaError || e instanceof AuthError ? { n: m.n, status: e.status, error: e.message } : { n: m.n, status: 500, error: "Interner Fehler im WhatsApp-Prozess" }); }
});
const bye = () => { try { core.wire?.stop(); store.close(); } catch {} process.exit(0); };
process.on("disconnect", bye); process.on("SIGTERM", bye); process.on("SIGINT", bye);
process.on("unhandledRejection", () => {});
core.prune(); setInterval(() => core.prune(), 6 * 3_600_000);
// Ohne Kopplung nichts von selbst verbinden: der QR-Code kommt erst, wenn der Nutzer ihn anfordert
if (store.linked) core.wire.start();
out({ ev: "ready", state: core.state.state, reason: core.state.reason, linked: store.linked, relink: store.relink, targets: core.targets() });
