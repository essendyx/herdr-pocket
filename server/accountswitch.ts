// Kontowechsel bei laufenden Agents: Claude Code und Codex lesen die Anmeldung beim Start und behalten sie im Speicher.
// Nach einem Wechsel arbeiten ältere Sitzungen also mit dem vorherigen Konto weiter, und ihre Statuszeile meldet dessen
// Abo-Verbrauch. Dieses Modul erkennt solche Sitzungen, damit die App sie auf Nachfrage neu starten kann.
//
// Claude: jede Anfrage schreibt eine Zeile {"type":"session-owner","accountUuid":…} in den Verlauf. Weicht die letzte vom
// angemeldeten Konto (~/.claude.json, oauthAccount.accountUuid) ab, läuft die Sitzung noch mit dem alten Konto.
// Codex vermerkt das Konto nicht im Verlauf: maßgeblich ist, ob der Prozess vor dem Wechsel gestartet wurde. Den
// Zeitpunkt merkt sich die App selbst (accountSince), sobald sie ein anderes Konto in ~/.codex/auth.json sieht.
import { readFileSync, statSync, openSync, readSync, closeSync } from "fs";
import { join } from "path";

export type Ident = { id: string; label: string | null };
export type Since = Record<string, { id: string; since: number }>;

// ~/.claude.json ist groß und wird oft gefragt: je Datei und Änderungszeit zwischengespeichert
const idents = new Map<string, { mtime: number; size: number; v: Ident | null }>();
export function claudeIdent(home: string): Ident | null {
  const f = join(home, ".claude.json");
  let st: { mtimeMs: number; size: number };
  try { st = statSync(f); } catch { idents.delete(f); return null; }
  const c = idents.get(f);
  if (c && c.mtime === st.mtimeMs && c.size === st.size) return c.v;
  let v: Ident | null = null;
  try {
    const a = JSON.parse(readFileSync(f, "utf8"))?.oauthAccount;
    if (a && typeof a.accountUuid === "string" && a.accountUuid) v = { id: a.accountUuid, label: typeof a.emailAddress === "string" ? a.emailAddress : null };
  } catch { return c?.v ?? null; }   // gerade halb geschrieben: letzter Stand
  idents.set(f, { mtime: st.mtimeMs, size: st.size, v });
  return v;
}

// Codex: Konto-ID aus auth.json (tokens.account_id oder aus dem id_token; nur gelesen, nicht geprüft)
export function codexIdent(codexHome: string): Ident | null {
  try {
    const t = JSON.parse(readFileSync(join(codexHome, "auth.json"), "utf8"))?.tokens;
    let pl: any = null;
    if (typeof t?.id_token === "string") { try { pl = JSON.parse(Buffer.from(t.id_token.split(".")[1] || "", "base64url").toString("utf8")); } catch {} }
    const id = t?.account_id || pl?.["https://api.openai.com/auth"]?.chatgpt_account_id || pl?.sub;
    if (typeof id !== "string" || !id) return null;
    const label = pl?.email || pl?.["https://api.openai.com/profile"]?.email;
    return { id, label: typeof label === "string" ? label : null };
  } catch { return null; }
}

// Wechsel merken: beim ersten Mal ist der Zeitpunkt unbekannt (0), dann gilt kein Codex-Prozess als veraltet
export function trackSince(prev: Since, kind: string, cur: Ident | null, now = Date.now()): Since {
  if (!cur) return prev;
  const p = prev[kind];
  if (p && p.id === cur.id) return prev;
  return { ...prev, [kind]: { id: cur.id, since: p ? now : 0 } };
}

// Letzte Kontozeile eines Claude-Verlaufs. Liest vom Ende her in Stücken, je Datei und Größe zwischengespeichert.
const OWNER = /"type":"session-owner","accountUuid":"([^"]+)"/g;
const owners = new Map<string, { size: number; owner: string | null }>();
export function sessionOwner(file: string): string | null {
  let size = 0;
  try { size = statSync(file).size; } catch { owners.delete(file); return null; }
  const c = owners.get(file);
  if (c && c.size === size) return c.owner;
  let owner: string | null = null;
  try {
    const fd = openSync(file, "r");
    try {
      const CH = 256 * 1024;
      // Nur der neue Teil, wenn die Datei gewachsen ist (ohne Kontozeile bisher bleibt es so auch billig)
      const floor = c && c.size < size ? c.size : 0;
      let end = size;
      while (end > floor && !owner) {
        const start = Math.max(floor, end - CH);
        // Überlappung, damit eine Zeile an der Stückgrenze nicht verloren geht
        const from = Math.max(floor, start - 512);
        const buf = Buffer.alloc(end - from);
        readSync(fd, buf, 0, buf.length, from);
        let last: string | null = null;
        for (const m of buf.toString("utf8").matchAll(OWNER)) last = m[1];
        owner = last;
        end = start;
      }
    } finally { closeSync(fd); }
  } catch {}
  if (!owner && c?.owner && c.size < size) owner = c.owner;
  owners.set(file, { size, owner });
  return owner;
}

export type StaleIn = { id: string; kind: string; project: string; title: string; status: string };
export type Stale = StaleIn & { account: string | null };
// Laufende Agents mit vorherigem Konto.
// claudeFile: Verlauf der Sitzung des Agents; codexStart: Startzeit des Codex-Prozesses im Fenster (ms, 0 = unbekannt)
export function staleAgents(agents: StaleIn[], o: {
  claude: Ident | null; codex: Ident | null; since: Since;
  claudeFile: (a: StaleIn) => string | null; codexStart: (a: StaleIn) => number;
}): Stale[] {
  const out: Stale[] = [];
  for (const a of agents) {
    if (a.kind === "claude" && o.claude) {
      const f = o.claude && o.claudeFile(a);
      const owner = f ? sessionOwner(f) : null;
      if (owner && owner !== o.claude.id) out.push({ ...a, account: o.claude.label });
    } else if (a.kind === "codex" && o.codex) {
      const s = o.since.codex;
      const start = o.codexStart(a);
      if (s && s.id === o.codex.id && s.since && start && start < s.since) out.push({ ...a, account: o.codex.label });
    }
  }
  return out;
}

// Rückfrage von Claude Code beim Fortsetzen einer Sitzung eines anderen Kontos:
//   This session belongs to another account
//   ❯ Exit Claude Code / Change login / Copy to <neu> and continue / Continue, and don't ask again …
// danach die Bestätigung "Continue" / "Go Back". Liefert, wie oft nach unten bzw. oben zu drücken ist (Ziel minus Zeiger).
export type OwnerStep = { step: "copy" | "confirm"; moves: number } | null;
export function ownerPrompt(screen: string): OwnerStep {
  const lines = screen.split("\n").map(l => l.replace(/\s+$/, ""));
  const pick = (opts: string[], want: RegExp) => {
    const cur = opts.findIndex(l => /^\s*❯/.test(l));
    const tgt = opts.findIndex(l => want.test(l.replace(/^\s*❯?\s*/, "")));
    return cur >= 0 && tgt >= 0 ? tgt - cur : null;
  };
  // Bestätigung "Continuing this conversation in a new account shares its history …"
  const c = lines.findIndex(l => /Continuing this conversation in a new account/i.test(l));
  if (c >= 0) {
    const opts = lines.slice(c + 1).filter(l => /^\s*(❯\s*)?(Continue|Go Back)\s*$/.test(l));
    const m = pick(opts, /^Continue$/);
    return m === null ? null : { step: "confirm", moves: m };
  }
  const h = lines.findIndex(l => /This session belongs to another account/i.test(l));
  if (h < 0) return null;
  const opts = lines.slice(h + 1).filter(l => /^\s*(❯\s*)?(Exit Claude Code|Change login|Copy to .+ and continue|Continue, and don't ask again.*)$/.test(l));
  const m = pick(opts, /^Copy to .+ and continue$/);
  return m === null ? null : { step: "copy", moves: m };
}

// Text im Eingabefeld von Claude Code (zwischen den beiden Linien, erste Zeile mit ❯). Leer: "".
// Die obere Linie trägt ab 2.1.341 rechts den Sitzungsnamen.
const TOP = /^\s*[─━]{10,}(?:\s+\S.*)?$/, BOTTOM = /^\s*[─━]{10,}\s*$/;
export function claudeDraft(screen: string): string | null {
  const lines = screen.split("\n").map(l => l.replace(/\s+$/, ""));
  for (let i = lines.length - 1; i > 0; i--) {
    if (!/^\s*❯/.test(lines[i]) || !TOP.test(lines[i - 1])) continue;
    let j = i + 1;
    while (j < lines.length && !BOTTOM.test(lines[j])) j++;
    if (j >= lines.length || j - i > 40) return null;
    const first = lines[i].replace(/^\s*❯\s?/, "");
    const rest = lines.slice(i + 1, j).map(l => l.replace(/^ {2}/, ""));
    return [first, ...rest].join("\n").trim();
  }
  return null;
}

// Steht im Eingabefeld nur ein Vorschlag von Claude Code (grau, "Try …" oder die vermutete nächste Bitte) statt echtem Text?
// Den erkennt nur die ANSI-Ansicht: der Vorschlag ist gedimmt (SGR 2), getippter oder zurückgelegter Text nicht.
// screen und ansi: derselbe Bildschirm als Text und mit Farben (gleiche Zeilen).
export function claudeDraftIsHint(screen: string, ansi: string): boolean {
  const lines = screen.split("\n").map(l => l.replace(/\s+$/, ""));
  const ansiLines = ansi.split("\n");
  for (let i = lines.length - 1; i > 0; i--) {
    if (!/^\s*❯/.test(lines[i]) || !TOP.test(lines[i - 1])) continue;
    const l = ansiLines[i] ?? "";
    const k = l.indexOf("❯");
    if (k < 0) return false;
    let dim = false;
    for (const m of l.slice(k + 1).matchAll(/\x1b\[([0-9;?]*)([A-Za-z])|([^\s\x1b])/g)) {
      if (m[3]) return dim;
      if (m[2] !== "m") continue;
      const p = (m[1] || "0").split(";").map(Number);
      for (let n = 0; n < p.length; n++) {
        if (p[n] === 38 || p[n] === 48) { n += p[n + 1] === 2 ? 4 : p[n + 1] === 5 ? 2 : 0; continue; }
        if (p[n] === 0 || p[n] === 22) dim = false;
        else if (p[n] === 2) dim = true;
      }
    }
    return false;
  }
  return false;
}
