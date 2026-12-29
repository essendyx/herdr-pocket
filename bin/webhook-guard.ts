#!/usr/bin/env bun
// PreToolUse-Hook für Agents, die ein Webhook gestartet hat (server/webhookguard.ts). Aufruf: webhook-guard.ts <ordner> <id>
// Liest <id>.json (Stufe, erlaubte Adressen und Werkzeuge) bei jedem Aufruf neu und hält Neustarts in <id>.restarts fest,
// daraus erkennt die App Folgen eigener Neustarts. Jeder Fehler sperrt: Exit-Code 2 lehnt den Aufruf ab.
import { appendFileSync, readFileSync } from "fs";
import { join } from "path";
import { decide, LEVELS, type Guard } from "../server/webhookguard.ts";

try {
  const [dir, id] = process.argv.slice(2);
  if (!dir || !/^[a-z0-9-]+$/.test(id || "")) throw new Error("Aufruf ohne Vorfall");
  const g = JSON.parse(readFileSync(join(dir, id + ".json"), "utf8")) as Guard;
  if (!LEVELS.includes(g.level) || !Array.isArray(g.hosts) || !Array.isArray(g.tools)) throw new Error("Wächterdatei ungültig");
  const call = JSON.parse(await Bun.stdin.text());
  if (typeof call.tool_name !== "string") throw new Error("Aufruf ohne Werkzeug");
  const log = join(dir, id + ".restarts");
  let used = 0; try { used = readFileSync(log, "utf8").split("\n").filter(Boolean).length; } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
  const r = decide(call.tool_name, call.tool_input, g, used);
  if (r.restarts?.length) appendFileSync(log, r.restarts.map(t => JSON.stringify({ at: Date.now(), target: t }) + "\n").join(""), { mode: 0o600 });
  if (r.d) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: r.d, permissionDecisionReason: "Alfred: " + r.why } }));
  process.exit(0);
} catch (e: any) {
  console.error("Der Wächter dieses Webhooks ist gestört, der Aufruf wurde gesperrt: " + String(e?.message || e).slice(0, 200));
  process.exit(2);
}
