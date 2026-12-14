// Texte, die die Fernsteuerung (MCP) an Agents schickt: auf den Hauptbranch rebasen (rebase_agent). Agent-neutral: gilt für Claude Code, Codex, Antigravity und opencode.
// Sprache wie die App (de oder en); Regeln des Repositories (AGENTS.md, CLAUDE.md) gehen immer vor.
import type { Lang } from "./i18n.ts";

// base: Hauptbranch ohne origin/ (main, master); extra: optionaler Zusatz des Nutzers
export function rebasePrompt(base: string, lang: Lang, extra = ""): string {
  const add = extra.trim() ? "\n\n" + extra.trim() : "";
  if (lang === "en") return `Please bring your branch up to date with ${base}: run \`git fetch origin\`, then \`git rebase origin/${base}\`. ` +
    `Commit uncommitted changes first (a WIP commit is fine), never use a plain \`git stash\`. Resolve conflicts yourself so that both sides keep working, ` +
    `then run the tests and fix what broke. If the branch was pushed before, push with \`git push --force-with-lease\`. ` +
    `Do not merge anything yourself. Finally report briefly: which files had conflicts, how you resolved them, and whether the tests pass.` + add;
  return `Bitte bring deinen Branch auf den aktuellen Stand von ${base}: \`git fetch origin\`, dann \`git rebase origin/${base}\`. ` +
    `Uncommittete Änderungen vorher committen (ein WIP-Commit reicht), nie ein einfaches \`git stash\`. Konflikte löst du selbst so, dass beide Seiten funktionieren, ` +
    `danach Tests ausführen und reparieren, was kaputt ging. War der Branch schon gepusht, pushe mit \`git push --force-with-lease\`. ` +
    `Merge nichts selbst. Melde zum Schluss kurz: welche Dateien Konflikte hatten, wie du sie gelöst hast und ob die Tests grün sind.` + add;
}
