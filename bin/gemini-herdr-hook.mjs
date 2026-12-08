#!/usr/bin/env node
// herdr-Integration für Gemini CLI (herdr 0.9.5 bringt keine mit): Gemini ruft dieses Skript als Hook auf
// (~/.gemini/settings.json, eingetragen von der App) und das Skript meldet den Zustand sofort an herdr, über denselben
// Socket und dieselben Methoden wie herdrs eigene Integrationen:
//   BeforeAgent, AfterTool      -> working
//   Notification ToolPermission -> blocked
//   AfterAgent, SessionEnd      -> idle (herdr zeigt "fertig", solange es keiner angesehen hat)
//   AfterTool, vom Nutzer abgebrochen -> idle
//   SessionStart                -> Sitzungskennung (herdr 0.9.5 speichert sie für Gemini noch nicht; die App ordnet
//                                  die Sitzung ohnehin selbst zu)
// Nach jeder Meldung geht die Hoheit zurück an herdrs Bildschirmerkennung (pane.clear_agent_authority): Bricht man mit
// Esc oder Strg+C ab, während Gemini nachdenkt oder auf eine Freigabe wartet, schickt Gemini keinen Hook mehr, und ein
// gemeldeter Zustand bliebe sonst hängen. Die Hooks machen den Wechsel sofort, der Bildschirm sichert ab.
// Läuft nur in einem herdr-Fenster (HERDR_ENV, HERDR_SOCKET_PATH, HERDR_PANE_ID); antwortet Gemini immer mit {} und
// Exit 0, damit ein Fehler hier nie einen Agent aufhält.
import net from "node:net";

const SOURCE = "herdr:gemini";
const STATE = { BeforeAgent: "working", AfterTool: "working", AfterAgent: "idle", SessionEnd: "idle" };
// Gemini schreibt das in die Antwort eines Werkzeugs, das man mit Esc oder Strg+C abgebrochen hat; danach kommt kein AfterAgent
const CANCELLED = /\bcancel(?:l)?ed by (?:the )?user\b/i;

const done = () => { process.stdout.write("{}\n"); process.exit(0); };

// Eine Verbindung je Meldung, nacheinander (wie herdrs eigene Integrationen)
function sendOne(socketPath, msg) {
  return new Promise(resolve => {
    const c = net.createConnection(socketPath, () => c.write(JSON.stringify(msg) + "\n"));
    const end = () => { c.destroy(); resolve(); };
    c.setTimeout(500, end);
    c.on("data", end); c.on("error", end); c.on("end", end); c.on("close", resolve);
  });
}

export function plan(input, env) {
  if (env.HERDR_ENV !== "1" || !env.HERDR_SOCKET_PATH || !env.HERDR_PANE_ID) return [];
  const ev = String(input?.hook_event_name || "");
  let state = STATE[ev];
  if (ev === "Notification") state = input?.notification_type === "ToolPermission" ? "blocked" : undefined;
  if (ev === "AfterTool") {
    const r = input?.tool_response;
    if (CANCELLED.test(typeof r === "string" ? r : JSON.stringify(r ?? ""))) state = "idle";
  }
  const sid = typeof input?.session_id === "string" && /^[0-9a-f-]{8,64}$/i.test(input.session_id) ? input.session_id.toLowerCase() : null;
  // Reihenfolge über Prozesse hinweg: Wanduhr in Mikrosekunden (herdr verwirft Meldungen mit kleinerer Nummer)
  let seq = Math.floor((performance.timeOrigin + performance.now()) * 1000);
  const base = method => ({ id: `${SOURCE}:${Date.now()}:${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`, method, params: { pane_id: env.HERDR_PANE_ID, source: SOURCE, agent: "gemini", seq: ++seq } });
  const out = [];
  if (ev === "SessionStart" && sid) {
    const m = base("pane.report_agent_session");
    m.params.agent_session_id = sid;
    if (typeof input.transcript_path === "string" && input.transcript_path) m.params.agent_session_path = input.transcript_path;
    if (typeof input.source === "string" && input.source) m.params.session_start_source = input.source;
    out.push(m);
  }
  if (state) {
    const m = base("pane.report_agent");
    m.params.state = state;
    if (sid) m.params.agent_session_id = sid;
    out.push(m);
  }
  if (state) out.push(base("pane.clear_agent_authority"));
  return out;
}

async function main() {
  // Spätestens nach 1,5 s fertig, egal was herdr tut
  setTimeout(done, 1500).unref();
  let raw = "";
  try { for await (const ch of process.stdin) { raw += ch; if (raw.length > 1 << 20) break; } } catch {}
  let input = {};
  try { input = JSON.parse(raw); } catch {}
  const msgs = plan(input, process.env);
  for (const m of msgs) await sendOne(process.env.HERDR_SOCKET_PATH, m).catch(() => {});
  done();
}
if (/gemini-herdr-hook\.mjs$/.test(process.argv[1] || "")) main().catch(done);
