// Fester Name nach /clear: Claude Code nimmt einen Namen aus /rename (auch den aus dem Namensfeld der App oder von
// /branch) in die neue Unterhaltung mit und vergibt danach keinen eigenen mehr. Die Liste zeigt dann den alten Namen,
// obwohl es um etwas anderes geht. Nach der ersten Antwort schickt die App deshalb einmal "/rename" ohne Namen, dann
// benennt Claude die Sitzung aus dem Gespräch neu.
//
// Nötig, wenn die Sitzung aus /clear entstand, den geerbten Namen noch trägt, schon eine Antwort hat und der Nutzer in
// ihr nicht selbst /rename aufgerufen hat. Ein erneuter Aufruf nach dem Neubenennen entfällt von selbst: der letzte
// Name ist dann ein anderer als der geerbte.

const RENAME_CMD = /<command-name>\/rename<\/command-name>/;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c: any) => (c && typeof c.text === "string" ? c.text : "")).join("\n");
  return "";
}

// Echte Nachricht des Nutzers: kein Werkzeugergebnis, kein lokaler Befehl (/clear) und keine Systemeinblendung
function isPrompt(content: unknown): boolean {
  if (Array.isArray(content) && content.some((c: any) => c?.type === "tool_result")) return false;
  const t = textOf(content).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  return !!t && !/^<(local-command-caveat|command-name|local-command-stdout)>/.test(t);
}

// "now": jetzt "/rename" schicken; "later": nach /clear mit geerbtem Namen, aber noch keine Antwort; "never": nichts zu tun
export type ClearRename = "now" | "later" | "never";

export function clearRename(jsonl: string): ClearRename {
  let fromClear = false, inherited: string | null = null, last: string | null = null;
  let prompted = false, answered = false;
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let o: any;
    try { o = JSON.parse(line); } catch { continue; }
    if (!o || typeof o !== "object") continue;
    if (o.type === "derived-from" && Array.isArray(o.sessions) && o.sessions.some((s: any) => s?.via === "clear")) fromClear = true;
    else if (o.type === "custom-title" && typeof o.customTitle === "string") {
      if (!prompted && inherited === null) inherited = o.customTitle;
      last = o.customTitle;
    } else if (o.type === "user" && !o.isSidechain) {
      const c = o.message?.content;
      if (RENAME_CMD.test(textOf(c))) return "never";
      if (isPrompt(c)) prompted = true;
    } else if (o.type === "assistant" && !o.isSidechain && prompted) answered = true;
  }
  if (!fromClear || inherited === null || last !== inherited) return "never";
  return answered ? "now" : "later";
}

export const needsRenameAfterClear = (jsonl: string) => clearRename(jsonl) === "now";
