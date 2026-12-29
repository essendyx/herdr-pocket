# Plan: Eingehende Webhooks

Stand 2026-12-29, Branch `feat/webhooks`. Einrichtung und Bedienung stehen in [webhooks.md](webhooks.md).

## Bausteine, die es schon gibt

| Baustein | Datei | Verwendung |
|---|---|---|
| Agent starten (Projekt, Modell, Modus, Kostendeckel) | `startNewAgent` in `server/main.ts` | unverändert, dazu ein Haken, der vor dem Start das neue Fenster nennt |
| Wächter mit Zustand und Verlauf | `server/prwatch.ts` | Vorbild für Aufbau, Verlauf und Routen |
| Push mit Fazit | `server/mcpwatch.ts`, `scheduleWatchPush` | meldet das Ergebnis, auch wenn "fertig" sonst aus ist |
| Kostendeckel | `server/waechter.ts` | je Webhook, nur Claude |
| Nachricht an laufenden Agent, Warteschlange | `actions.sendPrompt`, `server/queue.ts` | Wiederkehr und weitere Ausfälle |

## Aufbau

1. `server/webhooks.ts`: Einstellungen, Token, Lesen der Meldungen (Uptime Kuma, allgemeines JSON), Vorfälle, Bündeln, Grenzen, Auftragstext. Ohne Zugriff auf herdr, damit alles mit Attrappen testbar ist.
2. `server/routes/webhooks.ts`: Verwaltung unter `/api/webhooks` (mit Anmeldung der App) und Eingang `POST /api/hook/<id>/<token>` (nur mit Token, vor der Anmeldung).
3. `server/webhookguard.ts` und `bin/webhook-guard.ts`: Wächter über die Werkzeuge des Agents, bei Claude als PreToolUse-Hook.
   `server/webhooktext.ts`: Initial-Prompt, Platzhalter, Trennung von fremden Daten, Vorschau.
4. `web/app/webhooks.js`: Abschnitt in den Einstellungen, Editor, Verlauf.
5. `docs/webhooks.md`, Zeilen in SECURITY.md, features.md und README.

## Ablauf

Webhooks sind allgemein nutzbar, Uptime Kuma ist eine Vorlage. Der Initial-Prompt des Nutzers geht mit jeder Meldung an den Agent, getrennt vom Inhalt der Meldung. Bei Ausfällen: Meldung, Token prüfen, Vorfall je Dienst. Andere Meldungen sind Ereignisse und mit dem Start erledigt. Nach der Wartezeit startet ein Agent für alle gerade offenen Vorfälle des Webhooks. Kommt der Dienst vorher wieder, startet keiner. Kommt er später wieder, geht eine Nachricht an den Agent.

## Rechte des Agents

- `report` (Vorgabe): nur lesende Befehle, alles andere lehnt der Wächter ab.
- `fix`: dazu Neustart einzelner Dienste und Container, höchstens zwei je Vorfall. Alles andere fragt den Nutzer.
- Claude über den Wächter, Codex über seine Sandbox, OpenCode über ein eigenes Profil, das vor jedem Befehl fragt. Antigravity und Codex im Container lassen sich nicht begrenzen.
- Fehlt die gewählte Agent-Art, das Modell oder der Effort, läuft die Meldung mit dem Standard (`resolveAgent`), nie mit einem Agent ohne erzwingbare Rechte. Sonst wartet sie.
- Der Wächter arbeitet mit einer Liste erlaubter Befehle. Was er nicht sicher erkennt, gilt als verändernd.
