import { test, expect } from "bun:test";
import { parseDialog, denyOption, TRUST_YES } from "../server/prompt.ts";

const read = (n: string) => Bun.file(import.meta.dir + "/fixtures/screens/" + n).text();

test("Bash-Dialog: Titel, Befehl, Frage, vier Optionen mit Umbruch", async () => {
  const d = parseDialog(await read("screen-bash.txt"))!;
  expect(d.title).toBe("Bash command");
  expect(d.detail).toContain("echo herdr-app-dialog-test > probe.txt");
  expect(d.question).toBe("Do you want to proceed?");
  expect(d.options.length).toBe(4);
  expect(d.options[0]).toBe("Yes");
  expect(d.options[1]).toContain("from this project");
  expect(d.options[3]).toBe("No");
  expect(d.hash).toMatch(/^[0-9a-f]{16}$/);
});

test("Write-Dialog: drei Optionen, Datei im detail", async () => {
  const d = parseDialog(await read("screen-write.txt"))!;
  expect(d.title).toBe("Create file");
  expect(d.detail).toContain("notiz.md");
  expect(d.options.length).toBe(3);
  expect(denyOption(d)).toBe(3);
});

test("Ablehnen ist im Bash-Dialog die 4", async () => {
  expect(denyOption(parseDialog(await read("screen-bash.txt"))!)).toBe(4);
});

test("gleicher Dialog gleicher Hash, anderer Befehl anderer Hash", async () => {
  const t = await read("screen-bash.txt");
  expect(parseDialog(t)!.hash).toBe(parseDialog(t)!.hash);
  expect(parseDialog(t.replace("probe.txt > probe.txt", "x").replaceAll("echo herdr-app-dialog-test", "rm -rf ziel"))!.hash).not.toBe(parseDialog(t)!.hash);
});

test("kein Dialog ergibt null", async () => {
  expect(parseDialog(await read("screen-idle.txt"))).toBeNull();
  expect(parseDialog("")).toBeNull();
});

test("Auswahlfrage (AskUserQuestion): Optionen über die Trennlinie hinweg, Beschreibungen getrennt, Freitext erkannt", async () => {
  const d = parseDialog(await read("screen-question.txt"))!;
  expect(d).not.toBeNull();
  expect(d.kind).toBe("question");
  expect(d.title).toBe("Test");
  expect(d.question).toBe("Testfrage 2: Welche Farbe soll der Senden-Knopf haben?");
  expect(d.options).toEqual(["Türkis lassen", "Blau", "Grau", "Type something.", "Chat about this"]);
  expect(d.descs).toEqual(["So wie jetzt.", "Wie die Links.", "Dezenter.", "", ""]);
  expect(d.freeText).toBe(4);
});

test("Freigabe-Dialoge bleiben Freigaben: Umbruch gehört zur Option, kein Freitext", async () => {
  const d = parseDialog(await read("screen-bash.txt"))!;
  expect(d.kind).toBe("permission");
  expect(d.freeText).toBeNull();
  expect(d.options[1]).toContain("from this project");
});

test("Bestätigungsseite nach mehreren Teilfragen (ohne Fußzeile): Absenden oder Abbrechen", async () => {
  const d = parseDialog(await read("screen-question-review.txt"))!;
  expect(d).not.toBeNull();
  expect(d.kind).toBe("question");
  expect(d.question).toBe("Antworten prüfen und absenden");
  expect(d.options).toEqual(["Submit answers", "Cancel"]);
  expect(d.detail).toContain("Testfrage C: Lieber Kaffee oder Tee?");
  expect(d.detail).toContain("→ Meer");
  expect(d.freeText).toBeNull();
});

test("nummerierte Liste ohne Fußzeile im normalen Verlauf ist kein Dialog", () => {
  expect(parseDialog("● Plan:\n  1. Erst das\n  2. Dann das\n\n───────────────\n❯ \n───────────────")).toBeNull();
});

test("Ordner-Vertrauen: Optionen ohne Nummern werden erkannt, Cursor steht auf der ersten", async () => {
  const s = await Bun.file(import.meta.dir + "/fixtures/screens/screen-trust.txt").text();
  const d = parseDialog(s)!;
  expect(d).not.toBeNull();
  expect(d.kind).toBe("trust");
  expect(d.options).toEqual(["No, exit", "Yes, I trust this folder"]);
  expect(d.detail).toBe("/home/alex/src/neu");
  expect(d.cursor).toBe(1);
  expect(denyOption(d)).toBe(1);
  // Cursor auf der zweiten Option
  expect(parseDialog(s.replace("❯ No, exit", "  No, exit").replace("   Yes, I trust", " ❯ Yes, I trust"))!.cursor).toBe(2);
});

test("MCP-Anmeldung: Server, zusammengesetzte URL, Einfügen möglich", async () => {
  const { parseAuth } = await import("../server/prompt.ts");
  const s = await read("screen-mcp-auth.txt");
  expect(parseAuth(s)).toEqual({
    server: "higgsfield",
    url: "https://example.ai/oauth/authorize?response_type=code&client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fclaude-code-client-metadata&code_challenge=abc&redirect_uri=http%3A%2F%2Flocalhost%3A53561%2Fcallback&state=xyz&scope=openid+email+offline_access&prompt=consent",
    paste: true,
  });
  expect(parseAuth("❯ hi\n● Hallo")).toBeNull();
  expect(parseDialog(s)).toBeNull();
});

test("Offenes Terminal-Menü (z. B. /mcp): Block über der Fußzeile, ohne Rahmenzeichen", async () => {
  const { parsePanel } = await import("../server/prompt.ts");
  expect(parsePanel(await read("screen-mcp-menu.txt"))).toEqual({
    text: "Manage MCP servers\n2 servers\n\n❯ 1. higgsfield                 △ needs authentication\n  2. obsidian                   ✔ connected\n\n※ Tip: Run claude --debug to see logs",
    footer: "↑↓ to navigate · Enter to confirm · Esc to cancel",
  });
  // Normales Eingabefeld ist kein Menü
  expect(parsePanel(await read("screen-idle.txt"))).toBeNull();
  expect(parsePanel(await read("screen-tip.txt"))).toBeNull();
});

test("Brief von Claude Code (Jahresgruß): als Brief erkannt, ohne die Zeile zum Umdrehen", async () => {
  const { parsePanel } = await import("../server/prompt.ts");
  const s = await read("screen-letter.txt");
  const p = parsePanel(s, true)!;
  expect(p.letter).toBe(true);
  expect(p.footer).toBe("esc to close");
  expect(p.text.startsWith("Dear Dennis,")).toBe(true);
  expect(p.text.endsWith("The Claude Code team ✻")).toBe(true);
  // Steht darüber noch etwas im Terminal, gehört es nicht zum Brief
  expect(parsePanel("❯ /clear\n\n" + s, true)).toEqual(p);
  // Nur bei Claude, und andere Menüs mit derselben Fußzeile bleiben Menüs
  expect(parsePanel(s)!.letter).toBeUndefined();
  expect(parsePanel("Changelog\n\nesc to close", true)).toEqual({ text: "Changelog", footer: "esc to close" });
  // Über den Brief spricht nur jemand, das Eingabefeld ist frei
  expect(parsePanel(s + "\n" + "─".repeat(40) + "\n❯ \n" + "─".repeat(40), true)).toBeNull();
});

test("Claude arbeitet, Warnzeile unter dem Eingabefeld: \"esc to interrupt\" ist keine Fußzeile eines Menüs", async () => {
  const { parsePanel } = await import("../server/prompt.ts");
  const line = "─".repeat(80);
  const s = `● Text\n\n✶ Vibing… (5s)\n\n${line}\n❯ \n${line}\n  ⚠ switched to Opus 4.8 after a flagged message · /model\n  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt          ✔ Update installed · /restart to apply`;
  expect(parsePanel(s, true)).toBeNull();
  expect(parsePanel(s)).toBeNull();
  // Steht daneben eine echte Bedienhilfe (Codex-Frage), bleibt es ein Menü
  const foot = "tab to add notes | enter to submit answer | ←/→ to navigate questions | esc to interrupt";
  expect(parsePanel(`${line}\nWelche Farbe?\n${foot}`)).toEqual({ text: "Welche Farbe?", footer: foot });
});

test("Vollbild-Anzeige ohne Fußzeile (z. B. /usage): erkannt, weil das Eingabefeld fehlt", async () => {
  const { parsePanel } = await import("../server/prompt.ts");
  const p = parsePanel(await read("screen-usage.txt"), true)!;
  expect(p).not.toBeNull();
  expect(p.text.split("\n")[0]).toBe("Settings  Status   Config   Usage   Stats");
  expect(p.text).toContain("Current week (all models)");
  expect(p.text).not.toContain("❯ /clear");
  // Ohne Claude-Kennzeichen (andere Agents) keine Vermutung
  expect(parsePanel(await read("screen-usage.txt"))).toBeNull();
  // Normales Eingabefeld, auch mit Tipp darüber: kein Menü
  expect(parsePanel(await read("screen-idle.txt"), true)).toBeNull();
  expect(parsePanel(await read("screen-tip.txt"), true)).toBeNull();
  expect(parsePanel(await read("screen-tip-explained.txt"), true)).toBeNull();
});

test("Hintergrund-Agents von Claude: nur laufende zählen (Liste unter der Fußzeile)", async () => {
  const { parseBgAgents } = await import("../server/prompt.ts");
  const box = "\n────────────────────\n❯\n────────────────────\n\n  ⏵⏵ auto mode on (shift+tab to cycle) · ↓ to manage\n\n  ● main\n";
  const run = (d: string, t: string) => "  ◯ general-purpose  " + d + "                                         " + t + " · ↓ 253.2k tokens";
  expect(parseBgAgents(box + run("Polling background agent status", "7m 10s") + "\n" + run("Tests", "14s"))).toBe(2);
  expect(parseBgAgents(box + run("Schlaf eins", "stopped · 20s") + "\n" + run("Schlaf zwei", "1h 2m 3s"))).toBe(1);
  expect(parseBgAgents(box + run("Schlaf eins", "stopped · 20s"))).toBe(0);
  // Ohne Liste (keine Hintergrund-Agents) oder eine Zeile im Chat, die nur so aussieht
  expect(parseBgAgents("  ◯ general-purpose  Tests        7m · ↓ 2k tokens" + box)).toBe(0);
  expect(parseBgAgents(box.replace("  ● main\n", ""))).toBe(0);
});

test("Statuszeile beim Arbeiten: Dauer, Tokens und Hinweis aus dem Terminal", async () => {
  const { parseSpinner } = await import("../server/prompt.ts");
  const box = "\n────────────────────\n❯\n────────────────────\n  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt";
  expect(parseSpinner("● Hallo\n* Vibing… (10m 47s · ↓ 11.2k tokens · thinking)" + box)).toEqual({ secs: 647, tokens: "11.2k", note: "thinking" });
  expect(parseSpinner("· Incubating… (18s · ↓ 1.4k tokens)" + box)).toEqual({ secs: 18, tokens: "1.4k", note: "" });
  expect(parseSpinner("✻ Pondering… (1h 2m 3s · ↑ 900 tokens · esc to interrupt)" + box)).toEqual({ secs: 3723, tokens: "900", note: "" });
  expect(parseSpinner("✳ Pondering…" + box)).toEqual({ secs: null, tokens: "", note: "" });
  // Abgeschlossene Runde und normale Antwort sind keine Statuszeile
  expect(parseSpinner("✻ Churned for 11s · done 11:40 PM" + box)).toBeNull();
  expect(parseSpinner("● Ich prüfe das…" + box)).toBeNull();
});

test("Mehrere Teilfragen: Reiter werden erkannt, umgebrochene Frage bleibt vollständig", async () => {
  const d = parseDialog(await read("screen-question-multi.txt"))!;
  expect(d.kind).toBe("question");
  expect(d.question).toBe("In Miniconda gibt es zwei Conda-Umgebungen: 'tts' und 'vision'. Wenn Miniconda wegfällt, sind die auch weg. Brauchst du die noch?");
  expect(d.title).toBe("Conda-Envs");
  expect(d.tabs).toEqual([{ label: "Codex", done: true }, { label: "Conda-Envs", done: false }, { label: "ComfyUI", done: false }]);
  expect(d.step).toBe(1);
  expect(d.options.slice(0, 2)).toEqual(["Können weg", "Als venv nachbauen"]);
  expect(d.descs[1]).toBe("Ich baue beide als uv-venv auf Python 3.14 neu auf (Torch/CUDA kann dabei hakelig werden), danach fliegt Miniconda raus.");
  expect(d.freeText).toBe(3);
});

test("Einzelne Frage: Reiter oben ist der Titel, keine Reiterliste", async () => {
  const d = parseDialog(await read("screen-question.txt"))!;
  expect(d.title).toBe("Test");
  expect(d.question).toBe("Testfrage 2: Welche Farbe soll der Senden-Knopf haben?");
  expect(d.tabs).toBeUndefined();
});

test("Freigabe mit Countdown: gleicher Dialog trotz tickender Uhr, Optionen ohne Scroll-Hinweis", async () => {
  const s = await read("screen-bash-countdown.txt");
  const a = parseDialog(s)!, b = parseDialog(s.replace("0:38", "0:37"))!;
  expect(a.kind).toBe("permission");
  expect(a.hash).toBe(b.hash);
  expect(a.options).toEqual(["Yes", "No"]);
  expect(a.question).toBe("Do you want to proceed?");
  expect(a.detail).not.toContain("automatically block");
  expect(a.detail).toContain("Claude Code can't be sure");
  expect(a.autoBlock).toBe(38);
  // Oberer Teil ist weggescrollt: die erste sichtbare Zeile ist kein Titel
  expect(a.title).toBe("");
  expect(a.detail.split("\n")[0]).toContain("ol { margin: 46px");
});

test("Mehrfachauswahl: Kästchen werden zu checked, Submit ist keine Beschreibung, Hash bleibt beim Umschalten gleich", async () => {
  const s = await read("screen-question-multiselect.txt");
  const d = parseDialog(s)!;
  expect(d.kind).toBe("question");
  expect(d.multi).toBe(true);
  expect(d.options.slice(0, 5)).toEqual(["Rot", "Gruen", "Blau", "Gelb", "Type something"]);
  expect(d.checked!.slice(0, 5)).toEqual([false, true, false, false, false]);
  expect(d.descs[4]).toBe("");
  expect(d.freeText).toBe(5);
  expect(d.submitAt).toBe(5);
  expect(d.cursor).toBe(1);
  expect(d.title).toBe("Farben");
  const off = parseDialog(s.replace("[✔] Gruen", "[ ] Gruen").replace("☒ Farben", "☐ Farben"))!;
  expect(off.checked![1]).toBe(false);
  expect(off.hash).toBe(d.hash);
});

test("Mehrfachauswahl: Cursor auf Submit und eigener Text in der Freitext-Zeile", async () => {
  const s = (await read("screen-question-multiselect.txt")).replace("❯ 1. [ ] Rot", "  1. [ ] Rot").replace("  5. [ ] Type something", "  5. [✔] Lila").replace("     Submit", "❯    Submit");
  const d = parseDialog(s)!;
  expect(d.cursor).toBe(0);
  expect(d.options[4]).toBe("Lila");
  expect(d.checked![4]).toBe(true);
  expect(d.freeText).toBe(5);
});

test("Einfachauswahl hat kein multi", async () => {
  const d = parseDialog(await read("screen-question.txt"))!;
  expect(d.multi).toBeUndefined();
});

test("Mehrfachauswahl mit Teilfragen: Zeile heißt Next statt Submit", async () => {
  const d = parseDialog(await read("screen-question-multiselect-next.txt"))!;
  expect(d.multi).toBe(true);
  expect(d.submitAt).toBe(4);
  expect(d.freeText).toBe(4);
  expect(d.descs[3]).toBe("");
  expect(d.tabs!.map(t => t.label)).toEqual(["Farben", "Obst"]);
  expect(d.step).toBe(0);
});

test("markCurrentTab: farbig hinterlegter Reiter bekommt ein Zeichen, Teilfrage richtig erkannt", async () => {
  const { markCurrentTab } = await import("../server/prompt.ts");
  const text = (await read("screen-question-multiselect-next.txt")).replace("☐ Farben", "☒ Farben");
  const row = (cur: string) => "\x1b[0m\x1b[38;2;153;153;153m← \x1b[0m" + ["☒ Farben", "☐ Obst", "✔ Submit"].map(t => t === cur ? "\x1b[38;2;0;0;0m\x1b[48;2;177;185;249m " + t + "  \x1b[0m" : t + "  ").join("") + "→\r";
  // Farben ist angehakt, aber noch dran: ohne Markierung hielte man Obst für dran
  expect(parseDialog(text)!.step).toBe(1);
  const d = parseDialog(markCurrentTab(text, "x\n" + row("☒ Farben") + "\ny"))!;
  expect(d.step).toBe(0);
  expect(d.title).toBe("Farben");
  expect(d.tabs!.map(t => t.label)).toEqual(["Farben", "Obst"]);
  const d2 = parseDialog(markCurrentTab(text, row("☐ Obst")))!;
  expect(d2.step).toBe(1);
  expect(markCurrentTab(text, "ohne Reiter")).toBe(text);
});

test("Frage hochgescrollt (Waiting for your answer statt Fußzeile): trotzdem erkannt, behind gesetzt", async () => {
  const s = await read("screen-question-multiselect-behind.txt");
  const d = parseDialog(s)!;
  expect(d.kind).toBe("question");
  expect(d.multi).toBe(true);
  expect(d.behind).toBe(true);
  expect(d.submitAt).toBe(4);
  expect(d.options).toEqual(["Rot", "Grün", "Blau", "Type something"]);
  // Variante: Hinweis steht hinten in der Submit-Zeile, Linie darunter fehlt
  const lines = s.trimEnd().split("\n");
  const v = lines.slice(0, -1).join("\n").replace(/^(\s*Submit)\s*$/m, "$1                               Waiting for your answer (ctrl+End) ↓");
  const d2 = parseDialog(v)!;
  expect(d2.behind).toBe(true);
  expect(d2.submitAt).toBe(4);
  expect(d2.hash).toBe(d.hash);
});

test("parseWelcome: Version, Modell, Effort, Abo und Ordner aus dem Startbildschirm von Claude Code", async () => {
  const { parseWelcome } = await import("../server/prompt.ts");
  const s = await Bun.file(import.meta.dir + "/fixtures/screens/screen-welcome.txt").text();
  expect(parseWelcome(s)).toEqual({ version: "2.1.330", model: "Haiku 5.5", modelId: "claude-haiku-5-5", effort: "low", plan: "Claude Ultra", cwd: "~/src/zz-herdr-testprojekt" });
  expect(parseWelcome(s.replace("Haiku 5.5 with low effort · Claude Ultra", "Opus 5.5 · API Usage Billing"))).toMatchObject({ model: "Opus 5.5", modelId: "claude-opus-5-5", effort: null, plan: "API Usage Billing" });
  expect(parseWelcome("Normaler Bildschirm ohne Logo")).toBeNull();
  // Einrichtung beim allerersten Start: unter "Welcome to Claude Code v…" steht eine Punktlinie, kein Modell
  expect(parseWelcome("pocket@x:~/src/test$ claude\nWelcome to Claude Code v2.1.336\n.......................................\n\n *    ▒▒▒\nLet's get started.")).toBeNull();
  expect(parseWelcome(" ▐▛███▜▌   Claude Code v2.1.336\n▝▜█████▛▘  ----------------------\n  ▘▘ ▝▝    ~/src/x")).toBeNull();
});

test("Codex beim Start: Frage zum Vertrauen in Hooks wird als Frage mit drei Optionen erkannt", async () => {
  const { parseDialog } = await import("../server/prompt.ts");
  const d = parseDialog(await Bun.file(import.meta.dir + "/fixtures/screens/screen-codex-hooks.txt").text())!;
  expect(d.question).toBe("Hooks need review");
  expect(d.options).toEqual(["Review hooks", "Trust all and continue", "Continue without trusting (hooks won't run)"]);
  expect(d.cursor).toBe(1);
});

// Claude Code 2.1.341 schreibt die Fußzeilen klein: "tab to amend · … · esc to cancel", "enter to confirm · esc to cancel"
test("Bash-Dialog ab Claude Code 2.1.341: Fußzeile klein geschrieben", async () => {
  const d = parseDialog(await read("screen-bash-2.1.341.txt"))!;
  expect(d).not.toBeNull();
  expect(d.kind).toBe("permission");
  expect(d.title).toBe("Bash command");
  expect(d.detail).toContain('python3 -c "print(1+1)"');
  expect(d.question).toBe("Do you want to proceed?");
  expect(d.options.length).toBe(4);
  expect(d.options[2]).toContain("switch to auto mode");
  expect(denyOption(d)).toBe(4);
});

test("Ordner-Vertrauen ab Claude Code 2.1.341: enter to confirm klein", async () => {
  const d = parseDialog(await read("screen-trust-2.1.341.txt"))!;
  expect(d).not.toBeNull();
  expect(d.options).toContain("Yes, I trust this folder");
});

test("Angebot des Vollbild-Renderers: die Frage ist die Zeile mit ?, die Punkte darunter sind Detail", async () => {
  const d = parseDialog(await read("screen-fullscreen-angebot-2.1.341.txt"))!;
  expect(d).not.toBeNull();
  expect(d.question).toBe("Try the new fullscreen renderer?");
  expect(d.title).toBe("");
  expect(d.detail).toContain("· Selected text auto-copies to your clipboard");
  expect(d.detail).toContain("· Flicker-free output");
  expect(d.options).toEqual(["Yes, try it", "Not now"]);
});

test("Bash-Dialog im Vollbild-Renderer: Randstrich │ vor dem Befehl fällt weg", async () => {
  const d = parseDialog(await read("screen-bash-vollbild-2.1.341.txt"))!;
  expect(d).not.toBeNull();
  expect(d.title).toBe("Bash command");
  expect(d.question).toBe("Do you want to proceed?");
  expect(d.detail).not.toContain("│");
  expect(d.detail).toContain("git fetch -q origin && git log");
  expect(d.detail).toContain('"chat|transcript|parse|screen" | head -30');
  expect(d.options.length).toBe(4);
});

test("agentVersion: Version je Agent, unbekannter Agent leer", async () => {
  const { agentVersion } = await import("../server/unknownscreen.ts");
  const run = async (cmd: string[]) => cmd[0] === "claude" ? "2.1.341 (Claude Code)\n" : "opencode 1.4.2\n";
  expect(await agentVersion("claude", run)).toBe("2.1.341");
  expect(await agentVersion("opencode", run)).toBe("1.4.2");
  expect(await agentVersion("agy", run)).toBe("");
});

test("Eingabefeld mit Sitzungsname in der oberen Linie ist kein Menü (Claude Code ab 2.1.341)", async () => {
  const { parsePanel } = await import("../server/prompt.ts");
  expect(parsePanel(await read("screen-idle-session-title.txt"), true)).toBeNull();
});

test("Ohne ▔-Linie und ohne erkanntes Eingabefeld: keine Menü-Karte (sperrt sonst das Senden)", async () => {
  const { parsePanel } = await import("../server/prompt.ts");
  // z. B. eine künftige Form des Eingabefelds, die die App noch nicht kennt
  const s = "✻ Worked for 8s\n\n═══════════════ Thema ═══\n> \n═════════════════════════\n  ⏵⏵ auto mode on (shift+tab to cycle)\n";
  expect(parsePanel(s, true)).toBeNull();
});

// Claude Code 2.1.346: Kopfzeile "Ask · Titel" bzw. Reiter "Ask  A ✔   B   Submit", "Type something else", kleine Fußzeilen
const withColors = async (n: string) => {
  const { markCurrentTab } = await import("../server/prompt.ts");
  return markCurrentTab(await read(n + ".txt"), await read(n + ".ansi"));
};

test("2.1.346: Teilfragen mit Reiterzeile, Frage hinter Randstrich, Freitext", async () => {
  const d = parseDialog(await withColors("screen-question-tabs-2.1.346"))!;
  expect(d.kind).toBe("question");
  expect(d.title).toBe("Server-URL");
  expect(d.question).toBe("Unter welcher URL läuft der Anmeldeserver? Dokumentiert ist noch keiner.");
  expect(d.options).toEqual(["Platzhalter", "auth.example.org", "sso.example.org", "Type something else"]);
  expect(d.descs[1]).toBe("https://auth.example.org");
  expect(d.freeText).toBe(4);
  expect(d.tabs).toEqual([{ label: "Server-URL", done: false }, { label: "Bereich", done: false }, { label: "Domain", done: false }]);
  expect(d.step).toBe(0);
});

test("2.1.346: beantworteter Reiter mit ✔, aktueller nur invers", async () => {
  const d = parseDialog(await withColors("screen-question-tabs2-2.1.346"))!;
  expect(d.tabs).toEqual([{ label: "Farbe", done: true }, { label: "Tier", done: false }]);
  expect(d.step).toBe(1);
  expect(d.title).toBe("Tier");
  expect(d.question).toBe("Was ist dein Lieblingstier?");
  expect(d.freeText).toBe(3);
});

test("2.1.346: Prüfseite mit den Antworten", async () => {
  const d = parseDialog(await withColors("screen-question-review-2.1.346"))!;
  expect(d.kind).toBe("question");
  expect(d.question).toBe("Antworten prüfen und absenden");
  expect(d.detail).toBe("Farbe:  Blau\nTier:   Hund");
  expect(d.options).toEqual(["Submit answers", "Cancel"]);
  // ohne Farben genauso (Optionen verraten die Prüfseite)
  expect(parseDialog(await read("screen-question-review-2.1.346.txt"))!.question).toBe("Antworten prüfen und absenden");
});

test("2.1.346: einzelne Frage mit Titel aus 'Ask · …'", async () => {
  const d = parseDialog(await read("screen-question-single-2.1.346.txt"))!;
  expect(d.kind).toBe("question");
  expect(d.title).toBe("Getränk");
  expect(d.question).toBe("Kaffee oder Tee?");
  expect(d.options).toEqual(["Kaffee", "Tee", "Type something else"]);
  expect(d.freeText).toBe(3);
  expect(d.tabs).toBeUndefined();
  // Eigener Text wird gerade getippt: Fußzeile "enter to submit", bleibt eine Frage (keine Freigabe)
  expect(parseDialog(await read("screen-question-free-2.1.346.txt"))!.kind).toBe("question");
});

test("2.1.346: Mehrfachauswahl ('space to toggle') ist eine Frage, keine Freigabe", async () => {
  const d = parseDialog(await read("screen-question-multi-2.1.346.txt"))!;
  expect(d.kind).toBe("question");
  expect(d.multi).toBe(true);
  expect(d.options).toEqual(["Apfel", "Birne", "Kirsche", "Type something else"]);
  expect(d.checked).toEqual([false, false, false, false]);
  expect(d.submitAt).toBe(4);
  expect(d.freeText).toBe(4);
  expect(d.cursor).toBe(1);
  const s = parseDialog(await read("screen-question-multi3-2.1.346.txt"))!;
  expect(s.checked).toEqual([false, true, false, false]);
  expect(s.cursor).toBe(0);
  expect(s.hash).toBe(d.hash);
});

test("Ordner-Vertrauen neuerer Claude-Code-Versionen: 'and its repository', Hinweise zu Repository und Werkzeugen an der Ja-Option", async () => {
  const d = parseDialog(await read("screen-trust-repo.txt"))!;
  expect(d).not.toBeNull();
  expect(d.kind).toBe("trust");
  expect(d.options).toEqual(["No, exit", "Yes, I trust this folder and its repository"]);
  expect(d.detail).toBe("/home/alex/src/neu-wt-r1abc");
  expect(d.cursor).toBe(1);
  expect(d.descs[0]).toBe("");
  expect(d.descs[1]).toContain("pre-approves 3 tool permissions in .claude/settings.local.json: mcp__obsidian__vault_list");
  expect(d.descs[1]).toContain("Trusts the whole repository /home/alex/src/neu");
  expect(denyOption(d)).toBe(1);
});

test("Ordner-Vertrauen in der kurzen Form ab Claude Code 2.1.358, auch schmal mit umgebrochenem Pfad", async () => {
  const d = parseDialog(await read("screen-trust-2.1.358.txt"))!;
  expect(d).toMatchObject({ kind: "trust", detail: "/home/alex/src/neu", options: ["No, exit", "Yes, I trust this folder"], cursor: 1 });
  const r = parseDialog(await read("screen-trust-2.1.358-schmal.txt"))!;
  expect(r).toMatchObject({ kind: "trust", detail: "/home/alex/src/ein-ziemlich-langer-projektname/unterordner", options: ["No, exit", "Yes, I trust this repository"], cursor: 1 });
  expect(r.descs[1]).toContain("whole repository");
  for (const o of [d.options[1], r.options[1]]) expect(TRUST_YES.test(o)).toBe(true);
  // Nur zitiert, darunter steht das Eingabefeld: keine Abfrage
  expect(parseDialog(await read("screen-trust-2.1.358.txt") + "\n────────────────────────\n❯ \n────────────────────────\n")).toBeNull();
});
