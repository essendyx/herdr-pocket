# Regeln für Agents in diesem Repo

Gilt für jeden Agent (Claude Code, Codex, opencode).

## Pull Requests: bauen, prüfen, abgeben, nicht warten

Nach einer Änderung:

1. Eigener Branch von `main`, nie direkt auf `main` (das Ruleset lehnt Pushes ohne grüne CI ohnehin ab).
2. Lokal prüfen, was schnell geht: `bun test`, bei Shell-Skripten `bash -n` und `shellcheck -S error`.
3. Den eigenen Diff einmal kritisch durchsehen.
4. PR anlegen und sofort Auto-Merge setzen:
   ```
   gh pr create --fill   # oder mit Titel und Text
   gh pr merge --auto --squash
   ```
5. Fertig. Nicht auf die CI warten, nicht selbst mergen, keinen Release anstoßen.

Den Rest erledigt GitHub: Wird der Check `CI grün` grün, merged GitHub den PR. Danach baut der Workflow Image das Image,
und der Workflow Release veröffentlicht automatisch eine neue Version. Rote Läufe meldet der Workflow Meldungen per
Telegram; dann setzt der Mensch gezielt einen Agent auf den PR an. Bleibt ein PR hängen (Konflikt mit `main`, CI nie
gestartet, kein Auto-Merge), meldet das der PR-Wächter in der App, wenn er eingeschaltet ist. Rote CI startet er vorher
einmal neu, veraltete Branches aktualisiert er, und auf Wunsch startet er einen Agent für Konflikte und bleibend rote CI.
Dasselbe macht er bei roter CI auf `main`, der Agent legt dafür einen eigenen PR an.

Ausnahmen:

- **PR mit dem Label `warten`:** kein `--auto`. Der Mensch will ihn vorher ausprobieren (in der App unter *PR testen*).
  Ein schon gesetztes Auto-Merge nimmt `gh pr merge --disable-auto` wieder heraus.
- **Versionsstufe:** Standard ist patch. Neue Funktionen bekommen das Label `release:minor`, inkompatible Änderungen
  `release:major` (`gh pr edit <nr> --add-label release:minor`).

## Fremde Pull Requests

PRs, die nicht du in dieser Sitzung angelegt hast (Forks, andere Autoren), bekommen **nie** Auto-Merge und werden **nie**
von einem Agent gemergt. Prüfen ja: Code lesen, auf Sicherheit achten (der Code läuft mit den Anmeldungen des Nutzers),
gern lokal testen, dann dem Nutzer eine Bewertung mit Empfehlung geben. Mergen entscheidet der Nutzer.

## Datenformat des Zustandsordners

Die App kann auf ältere Releases zurückspringen. Speichert eine Änderung Daten so, dass eine ältere Version sie falsch
liest oder nicht mehr startet (Feld umbenannt, Bedeutung geändert, Datei ersetzt), `STATE_FORMAT` in
`server/stateformat.ts` um eins erhöhen. Dann lehnt die App den Rücksprung auf Versionen davor ab. Neue, optionale
Felder brauchen das nicht.
