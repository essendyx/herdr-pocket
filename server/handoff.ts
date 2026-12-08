// Befehl zum Weitermachen am Rechner: in den Ordner wechseln und die Sitzung des Agents fortsetzen.
// Sitzungs-IDs sind bei allen Agents einfache Zeichenfolgen; alles andere gibt keinen Befehl.
const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

// codexFull: Codex läuft ohne Sandbox (Einstellung), dann auch hier mit --sandbox danger-full-access
export function handoffCommand(kind: string | undefined, cwd: string, sid: string | null | undefined, codexFull = false): string | null {
  if (!sid || !/^[A-Za-z0-9_.-]{1,128}$/.test(sid)) return null;
  const run = kind === "codex" ? "codex resume " + (codexFull ? "--sandbox danger-full-access " : "") + sid : kind === "opencode" ? "opencode --session " + sid : kind === "agy" ? "agy --conversation " + sid : kind === "gemini" ? "gemini --resume " + sid : kind === "claude" || !kind ? "claude --resume " + sid : null;
  return run && "cd " + q(cwd) + " && " + run;
}
