// Genaue Modell-ID für die Fernsteuerung (mcp.ts). Nur belegte IDs: aus dem Verlauf oder Startbildschirm der
// Sitzung oder aus der Konfiguration von Claude Code. Aus einem Alias ("opus") wird nie eine Version geraten.

// Voreingestellte IDs je Claude-Alias, siehe Model configuration von Claude Code (ANTHROPIC_DEFAULT_*_MODEL)
const ALIASES = ["opus", "sonnet", "haiku", "fable"];
const FAMILY = new RegExp("^claude-(?:[0-9-]+-)?(" + ALIASES.join("|") + ")(?:-|$)");

export const MODEL_ID_UNKNOWN = "Exact model id not known yet: the session has not reported it";

// Claude: nur volle IDs; Zusätze wie [1m] oder "(1M context)" gehören nicht zur ID. Bei den anderen Arten
// (Codex, Antigravity, opencode) ist der Modellname schon die ID.
export function exactModelId(kind: string, model: string | null | undefined): string | null {
  if (!model || model.startsWith("<")) return null;
  if (kind !== "claude") return model;
  const id = model.replace(/\[[^\]]*\]$/, "").replace(/-?\([^)]*\)$/, "");
  return /^claude-[a-z0-9-]+$/.test(id) ? id : null;
}

// Name, den start_agent annimmt: bei Claude das Alias der Familie
export function modelAlias(kind: string, model: string | null | undefined): string | null {
  if (!model || model.startsWith("<")) return null;
  return (kind === "claude" && FAMILY.exec(model)?.[1]) || model;
}

// Fest eingestellte Version je Alias: Umgebung der App, darüber env aus ~/.claude/settings.json (gewinnt bei Claude Code)
export function configuredClaudeIds(env: Record<string, string | undefined>, settings: string | null): Record<string, string> {
  let own: any = {};
  try { own = JSON.parse(settings || "{}").env || {}; } catch {}
  const out: Record<string, string> = {};
  for (const a of ALIASES) {
    const key = "ANTHROPIC_DEFAULT_" + a.toUpperCase() + "_MODEL";
    const id = exactModelId("claude", String(own[key] ?? env[key] ?? ""));
    if (id) out[a] = id;
  }
  return out;
}

// Je Familie die höchste Version unter den gesehenen IDs (fortgesetzte Sitzungen können älter sein)
export function newestPerAlias(ids: (string | null | undefined)[]): Record<string, string> {
  const version = (id: string) => (id.match(/\d+/g) || []).filter(n => n.length < 8).map(n => n.padStart(4, "0")).join(".");
  const out: Record<string, string> = {};
  for (const raw of ids) {
    const id = exactModelId("claude", raw), a = id && FAMILY.exec(id)?.[1];
    if (id && a && (!out[a] || version(id) > version(out[a]))) out[a] = id;
  }
  return out;
}
