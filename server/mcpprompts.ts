// Texte, die die Fernsteuerung (MCP) an Agents schickt: auf den Hauptbranch rebasen (rebase_agent) und der Zusatz für
// den autonomen Modus (start_agent mit autonomous, set_autonomous, Schalter in der App). Agent-neutral: gilt für Claude Code, Codex, Antigravity und opencode.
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

// Autonomen Modus bei einem laufenden Agent einschalten (App, set_autonomous): derselbe Zusatz als eigene Nachricht
export function autonomousOnPrompt(lang: Lang): string {
  return autonomousSuffix(lang).replace(/^\n\n---\n/, "") + (lang === "en"
    ? " This applies from now on to your current task; if it is already finished, carry it through to the merge right away."
    : " Das gilt ab jetzt für deine laufende Aufgabe; ist sie schon fertig, bring sie gleich bis zum Merge.");
}
// Autonomen Modus ausschalten: wieder normal arbeiten, nachfragen, nicht selbst beenden
export function autonomousOffPrompt(lang: Lang): string {
  if (lang === "en") return "Autonomous mode is off: from now on work normally again. Ask the user when something is unclear or before steps with consequences, " +
    "do not enable auto-merge and do not merge on your own unless the user asks for it, and do not end yourself (no end_session). Briefly report where you stand.";
  return "Autonomer Modus aus: arbeite ab jetzt wieder normal. Frag den Nutzer, wenn etwas unklar ist oder bevor du Schritte mit Folgen machst, " +
    "setze kein Auto-Merge und merge nichts, solange der Nutzer es nicht verlangt, und beende dich nicht selbst (kein end_session). Sag kurz, wo du gerade stehst.";
}

// Zusatz zum ersten Auftrag bei autonomous: bis gemergt und live, Fehler selbst beheben, danach selbst beenden
export function autonomousSuffix(lang: Lang): string {
  if (lang === "en") return "\n\n---\nAutonomous mode: work without asking questions. When the task is done: commit on your own branch (never on the main branch), push, " +
    "open a pull request and enable auto-merge (rules of the repository, such as AGENTS.md or CLAUDE.md, take precedence, also for release labels). " +
    "Then wait for the CI. If it fails or the branch conflicts with the main branch, fix it yourself (rebase onto the current main branch, repair tests, push again) " +
    "until the pull request is merged. Never merge it by hand and never bypass required checks. After the merge check that the change is live " +
    "(the workflows that run after the merge, such as release or deployment, are green). Finally summarize in a few lines what you did, with the pull request link, " +
    "and end yourself with the tool end_session of the MCP server herdr (summary as its argument). If a problem needs the user, do not end yourself: describe it and wait.";
  return "\n\n---\nAutonomer Modus: arbeite ohne Rückfragen. Ist die Aufgabe erledigt: auf einem eigenen Branch committen (nie auf dem Hauptbranch), pushen, " +
    "einen Pull Request anlegen und Auto-Merge setzen (Regeln des Repositories wie AGENTS.md oder CLAUDE.md gehen vor, auch für Release-Labels). " +
    "Dann auf die CI warten. Schlägt sie fehl oder hat der Branch Konflikte mit dem Hauptbranch, behebe das selbst (auf den aktuellen Hauptbranch rebasen, Tests reparieren, erneut pushen), " +
    "bis der Pull Request gemergt ist. Nie von Hand mergen und nie Pflicht-Checks umgehen. Prüfe nach dem Merge, ob die Änderung live ist " +
    "(die Workflows nach dem Merge wie Release oder Deployment sind grün). Fasse zum Schluss in wenigen Zeilen zusammen, was du gemacht hast, mit dem Link zum Pull Request, " +
    "und beende dich dann selbst mit dem Werkzeug end_session des MCP-Servers herdr (die Zusammenfassung als Argument). Braucht ein Problem den Nutzer, beende dich nicht: beschreibe es und warte.";
}
