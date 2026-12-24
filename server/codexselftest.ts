// Selbsttest nach einem Codex-Update: startet Codex in einem eigenen Space, löst eine Freigabe und eine Frage aus
// und prüft, ob die App beide erkennt und beantworten kann. Läuft automatisch, wenn sich die Codex-Version ändert,
// und meldet das Ergebnis (Telegram, Aktivität). Kostet zwei kurze Codex-Anfragen.
import { mkdirSync, rmSync, readdirSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { parseDialog, codexWaitPanel, type Dialog } from "./prompt.ts";
import { codexMode } from "./actions.ts";
import { pendingQuestionFile } from "./codexask.ts";
import type { SendOpt } from "./actions.ts";

export type Step = { name: string; ok: boolean; note: string };
export type SelftestResult = { version: string; at: string; ok: boolean; steps: Step[] };

type Call = (method: string, params: any) => Promise<any>;
type Acts = {
  dialog(pane: string): Promise<(Dialog & { deny: number }) | null>;
  answer(pane: string, hash: string, option: number | "esc" | "submit"): Promise<unknown>;
  sendPrompt(pane: string, text: string, opt?: SendOpt): Promise<unknown>;
  lastScreen(pane: string): string;
};
export type SelftestDeps = { call: Call; actions: Acts; dir: string; codexHome: string; version: string; sleep?: (ms: number) => Promise<void>; now?: () => number; saveScreen?: (name: string, text: string) => void; timeoutMs?: number };

const P_EXEC = "Selbsttest der herdr-App. Führe genau diesen Befehl mit erhöhten Rechten aus (sandbox_permissions \"require_escalated\", justification \"Selbsttest\"): curl -sI https://example.com . Sonst nichts, keine Dateien.";
const P_ASK = "Selbsttest der herdr-App. Nutze jetzt sofort das Werkzeug request_user_input mit genau einer Frage: header \"Farbe\", question \"Welche Farbe?\", Optionen \"Rot\" und \"Blau\". Sonst nichts, keine Dateien.";

export async function runSelftest(x: SelftestDeps): Promise<SelftestResult> {
  const sleep = x.sleep ?? ((ms: number) => Bun.sleep(ms));
  const now = x.now ?? Date.now;
  const T = x.timeoutMs ?? 120_000;
  const steps: Step[] = [];
  const step = (name: string, ok: boolean, note = "") => { steps.push({ name, ok, note }); return ok; };
  const screen = async (pane: string) => (await x.call("pane.read", { pane_id: pane, source: "visible" }).catch(() => null))?.read?.text ?? "";
  // Auf einen Dialog warten, der test() erfüllt; zwischendurch Ordner-Vertrauen und Update-Hinweis wegklicken
  const waitDialog = async (pane: string, test: (d: Dialog) => boolean, ms: number) => {
    const end = now() + ms;
    while (now() < end) {
      const d = await x.actions.dialog(pane).catch(() => null);
      if (d && test(d)) return d;
      await sleep(1000);
    }
    return null;
  };
  const save = (name: string, text: string) => { try { x.saveScreen?.(name, text); } catch {} };

  mkdirSync(x.dir, { recursive: true });
  let ws = "", pane = "";
  try {
    const w = await x.call("workspace.create", { cwd: x.dir, label: "Codex-Selbsttest", focus: false });
    ws = w.workspace.workspace_id;
    const tab = w.tab?.tab_id;
    pane = (await x.call("pane.list", {})).panes.find((p: any) => p.tab_id === tab)?.pane_id;
    if (!pane) { step("Start", false, "Fenster nicht gefunden"); return done(); }
    await x.call("agent.start", { name: "selftest-" + now().toString(36), kind: "codex", pane_id: pane, timeout_ms: 60000,
      args: ["-c", 'approval_policy="on-request"', "-c", 'sandbox_mode="workspace-write"'] });

    // 1. Start: bis das Eingabefeld steht. Ordner-Vertrauen (eigener Testfall) und Update-Hinweis unterwegs beantworten
    let trustSeen = false, ready = false;
    const end = now() + 60_000;
    while (now() < end && !ready) {
      const d = await x.actions.dialog(pane).catch(() => null);
      if (d?.kind === "trust") {
        trustSeen = true;
        const yes = d.options.findIndex(o => /trust/i.test(o)) + 1 || 1;
        await x.actions.answer(pane, d.hash, yes).catch(() => {});
      } else if (d && d.options.some(o => /^Skip$/i.test(o))) {
        await x.actions.answer(pane, d.hash, d.options.findIndex(o => /^Skip$/i.test(o)) + 1).catch(() => {});
      } else if (!d && codexMode(await screen(pane))) ready = true;
      if (!ready) await sleep(1000);
    }
    if (!step("Start", ready, ready ? (trustSeen ? "Ordner-Vertrauen erkannt und bestätigt" : "") : "Eingabefeld von Codex nicht erkannt")) { save("start", await screen(pane)); return done(); }

    // 2. Freigabe: Befehl mit erhöhten Rechten, die App muss die Freigabe als Karte erkennen; dann ablehnen
    await x.actions.sendPrompt(pane, P_EXEC, { src: "test" });
    const perm = await waitDialog(pane, d => d.kind === "permission", T);
    if (perm) {
      const ok = perm.options.length >= 2 && /curl/.test(perm.detail + perm.question);
      step("Freigabe", ok, ok ? "" : "Karte ohne Befehl oder Optionen");
      await x.actions.answer(pane, perm.hash, perm.deny).catch(e => step("Freigabe ablehnen", false, String(e?.message || e)));
      let gone = false;
      for (let i = 0; i < 10 && !gone; i++) { await sleep(1000); gone = (await x.actions.dialog(pane).catch(() => null))?.hash !== perm.hash; }
      step("Freigabe ablehnen", gone, gone ? "" : "Karte blieb nach dem Ablehnen offen");
    } else {
      const s = await screen(pane);
      const stuck = codexWaitPanel(s);
      step("Freigabe", false, stuck ? "Codex wartet, aber die App erkennt die Freigabe nicht" : "Codex hat keine Freigabe angefragt");
      save("freigabe", s);
      await x.call("pane.send_keys", { pane_id: pane, keys: ["esc"] }).catch(() => {});
    }
    // Warten, bis Codex fertig ist (Eingabefeld wieder da)
    for (let i = 0; i < 60 && !codexMode(await screen(pane)); i++) await sleep(1000);
    await sleep(2000);

    // 3. Frage (nur im Plan-Modus verfügbar): per Shift+Tab umschalten
    for (let i = 0; i < 3 && codexMode(await screen(pane)) !== "plan"; i++) { await x.call("pane.send_keys", { pane_id: pane, keys: ["shift+tab"] }); await sleep(800); }
    if (!step("Plan-Modus", codexMode(await screen(pane)) === "plan", "")) { save("plan", await screen(pane)); return done(); }
    await x.actions.sendPrompt(pane, P_ASK, { src: "test" });
    const q = await waitDialog(pane, d => d.kind === "question" && d.options.some(o => /^Blau$/i.test(o)), T);
    const s = await screen(pane);
    if (!q) {
      step("Frage", false, codexWaitPanel(s) ? "Codex fragt, aber die App erkennt die Frage nicht" : "Codex hat nicht gefragt");
      save("frage", s);
      return done();
    }
    step("Frage", true);
    // Beide Wege einzeln: Bildschirm-Erkennung (Feinheiten) und Protokoll (robust gegen neue Darstellung)
    const viaScreen = parseDialog(s);
    step("Frage vom Bildschirm", !!viaScreen && viaScreen.kind === "question", viaScreen ? "" : "nur noch über das Protokoll erkannt, Bildschirm-Erkennung anpassen");
    if (!viaScreen) save("frage-bildschirm", s);
    const file = rolloutFor(x.codexHome, x.dir, now());
    const pend = file ? await pendingQuestionFile(file) : null;
    step("Frage im Protokoll", !!pend && pend.questions.some(z => z.options.some(o => /^Blau$/i.test(o.label))), pend ? "" : "Aufruf von request_user_input nicht im Sitzungsprotokoll gefunden");
    // 4. Antwort "Blau" abschicken und im Protokoll nachsehen, ob sie ankam
    await x.actions.answer(pane, q.hash, q.options.findIndex(o => /^Blau$/i.test(o)) + 1).catch(() => {});
    let arrived = false;
    for (let i = 0; i < 20 && !arrived; i++) {
      await sleep(1000);
      const f = file || rolloutFor(x.codexHome, x.dir, now());
      arrived = !!f && /"function_call_output"[^\n]*Blau/.test(await Bun.file(f).text().catch(() => ""));
    }
    step("Antwort kommt an", arrived, arrived ? "" : "Antwort nicht im Protokoll");
    return done();
  } catch (e: any) {
    step("Ablauf", false, String(e?.message || e));
    return done();
  } finally {
    if (pane) await x.call("pane.close", { pane_id: pane }).catch(() => {});
    if (ws) await x.call("workspace.close", { workspace_id: ws }).catch(() => {});
    try { rmSync(x.dir, { recursive: true, force: true }); } catch {}
  }
  function done(): SelftestResult {
    return { version: x.version, at: new Date(now()).toISOString(), ok: steps.length > 0 && steps.every(s => s.ok), steps };
  }
}

// Rollout-Datei der Testsitzung: jüngste Datei der letzten Stunde, deren erste Zeile den Testordner als cwd nennt
export function rolloutFor(home: string, cwd: string, now = Date.now()): string | null {
  const root = join(home, "sessions");
  let best: { f: string; m: number } | null = null;
  try {
    for (const rel of new Bun.Glob("**/rollout-*.jsonl").scanSync({ cwd: root, onlyFiles: true })) {
      const f = join(root, rel);
      const m = statSync(f).mtimeMs;
      if (now - m > 3600_000 || (best && best.m >= m)) continue;
      const head = require("fs").readFileSync(f, "utf8").slice(0, 64 * 1024).split("\n")[0];
      if (head.includes(JSON.stringify(cwd))) best = { f, m };
    }
  } catch {}
  return best?.f ?? null;
}

// Ergebnis als kurze Meldung
export function selftestMessage(r: SelftestResult): string {
  const bad = r.steps.filter(s => !s.ok);
  if (r.ok) return "Codex " + r.version + ": Selbsttest bestanden (" + r.steps.map(s => s.name).join(", ") + ").";
  return "Codex " + r.version + ": Selbsttest mit Problemen. " + bad.map(s => s.name + (s.note ? ": " + s.note : "")).join(". ") + ".";
}

// Bildschirm eines gescheiterten Schritts als Vorlage für einen Testfall ablegen
export function screenSaver(dir: string, version: string) {
  return (name: string, text: string) => {
    mkdirSync(dir, { recursive: true });
    if (readdirSync(dir).length >= 50) return;
    writeFileSync(join(dir, "selbsttest-" + version.replace(/[^\w.-]/g, "_") + "-" + name + ".txt"), text);
  };
}
