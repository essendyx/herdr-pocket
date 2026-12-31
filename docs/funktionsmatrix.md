# Funktionsmatrix und Lücken

Bestandsaufnahme 2026-12-03: jede Funktion der App, wovon sie abhängt, ob sie mit jedem Agent geht und ob eine neue
Installation sie vollständig einrichtet. Grundlage für den Ausbau zu einer Anwendung, die auf beliebiger Infrastruktur
ohne Handarbeit läuft.

Zeichen: ✓ geht, ◐ teilweise, ✗ geht nicht, n/a ergibt keinen Sinn.

## 1. Funktionen je Agent

| Funktion | Claude Code | Codex | opencode | Woran es hängt |
|---|---|---|---|---|
| Liste, Status, Wartet/Fertig | ✓ | ✓ | ✓ | herdr-Integration je Agent |
| Freigaben und Fragen beantworten | ✓ | ✓ | ✓ | Bildschirm-Erkennung je Agent: Codex mit Ziffern, opencode mit der Knopfzeile (markierter Knopf aus den Farben), seine Fragen (Werkzeug `question`, auch mehrere und Mehrfachauswahl) mit Ziffern |
| „Immer erlauben“ auf der Freigabe-Karte | ✓ | ◐ | ◐ | eigene Option des Agents (`server/permrules.ts`): Claude „Yes, and don't ask again …“ (dauerhaft); Codex „don't ask again for commands that start with …“ dauerhaft, bei Dateien und Rechten nur für die Sitzung; opencode „Allow always“ nur bis zum Neustart; Antigravity „(Persist to settings.json)“ |
| Freigabe-Regeln verwalten (Einstellungen) | ✓ | ✓ | ◐ | Claude: `permissions.allow` global und je Projekt (`.claude/settings.local.json`), anzeigen, löschen, hinzufügen; Codex: `prefix_rule` in `~/.codex/rules/default.rules`, gilt für neu gestartete Sitzungen; opencode: `permission` aus `opencode.json` nur anzeigen; Antigravity: Ablage nicht dokumentiert, keine Verwaltung |
| Chatverlauf (Text, Werkzeuge, Diffs, Plan) | ✓ | ✓ | ✓ | Claude: `~/.claude/projects/*.jsonl`; Codex: `~/.codex/sessions/**/rollout-*.jsonl`; opencode: `~/.local/share/opencode/opencode.db`. Sitzung meldet die herdr-Integration |
| Antwortknöpfe (`answers`-Block, früher `antworten`) | ✓ | ✓ | ✓ | Regel in der globalen Datei jedes Agents (`CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.config/opencode/AGENTS.md`) |
| `!`-Befehle senden und im Chat sehen | ✓ | ✓ | ✓ | Senden: Text mit `!` ins Eingabefeld, alle drei führen ihn als Shell-Befehl aus. Anzeige als Befehl mit Ausgabe: Claude `<bash-input>`/`<bash-stdout>`; Codex Nutzernachricht `<user_shell_command>` (mit Exit-Code) bzw. Befehls-Eintrag mit Quelle `userShell`; opencode Nutzernachricht „The following tool was executed by the user“ plus Werkzeug `bash` (ohne Exit-Code, Fehler nur an der Ausgabe erkennbar) |
| Vorlesen | ✓ | ✓ | ✓ | Chatverlauf |
| Live-Gespräch | ✓ | ✓ | ✓ | über die Hintergrund-KI: `claude -p`, `codex exec` oder eigene API (gestreamt) |
| Gespräch über alle Agents | ✓ | ✓ | ✓ | Kopfhörer oben in der Liste, Gesprächs-KI wie beim Live-Gespräch; Zusammenfassung seit „Gelesen“ nur aus Claude-Verläufen, letzte Schritte aller Agents aus ihrem Chatverlauf |
| Modell und Effort beim Start wählen | ✓ | ✓ | ✓ | Claude: feste Liste; Codex: Liste aus `~/.codex/models_cache.json` (pflegt Codex selbst), Vorgabe aus `~/.codex/config.toml`, Start mit `codex -m … -c model_reasoning_effort=…`; opencode: Liste aus `opencode models --verbose` (im Zustandsordner `opencode-models.json`, beim Start der App und alle 6 h) plus `opencode.json`, Effort sind opencodes Varianten (z. B. low, high, max, dazu Standard). Start mit `-m`; eine Variante kennt das Terminal-Programm beim Start nicht, die App stellt sie danach mit Strg+T ein. opencode merkt sich die Variante je Modell für alle Sitzungen |
| Standard-Effort je Modell | ✓ | ✓ | ✓ | Einstellungen, Agents und KI (auch Antigravity); gilt für neue Agents, Aufträge und `start_agent`, wenn kein Effort angegeben ist (`effortDefaults` in `settings.json`, geprüft gegen den Modellkatalog) |
| Modell und Effort im laufenden Agent wechseln | ✓ | ✓ | ✓ | beenden und Sitzung mit den neuen Werten fortsetzen (`claude --resume … --model … --effort …`, `codex resume … -m … -c model_reasoning_effort=…`, `opencode --session … -m … --agent …`); gilt nur für diesen Agent, die Vorgabe bleibt. opencode: nur der Effort wechselt ohne Neustart per Strg+T (erkannt an der Eingabezeile) |
| Modus wechseln | ✓ | ◐ | ✓ | Claude: vier Modi per Shift+Tab, erkannt an der Fußzeile; Codex: Standard und Plan per Shift+Tab, erkannt an „Plan mode“ rechts in der Fußzeile. Codex nimmt im Plan-Modus einen eigenen Effort (`plan_mode_reasoning_effort`, Vorgabe medium); opencode: seine primären Agents (Build, Plan, eigene aus `opencode agent list`) per Tab, erkannt an der Eingabezeile („Build · Modell · Variante“), beim Start und Fortsetzen mit `--agent` |
| Umbenennen | ✓ | ✓ | ◐ | `/rename <name>`, im Agent-Menü oder gleich beim Start (Feld „Name“ im Dialog Neuer Agent, geht vor der ersten Nachricht raus); beide setzen den Namen als Fenstertitel (Codex: „Name \| Ordner“). opencode: `/rename` öffnet einen Dialog, den die App ausfüllt (Fenstertitel „OC \| Name“); nur im Agent-Menü und erst mit Sitzung, denn die entsteht bei opencode erst mit der ersten Nachricht |
| Name mit KI neu setzen | ✓ | ✓ | ◐ | Kontextmenü des Agents und Dialog Umbenennen. Der Server liest den Verlauf, fragt das Modell, mit dem der Agent läuft (sonst die Hintergrund-KI), nach einem kurzen Namen und setzt ihn wie oben über `/rename`. Geht nur, wenn der Agent nicht arbeitet. |
| Neu starten, Schlafen legen, Aufwecken | ✓ | ✓ | ✓ | `claude --resume`, `codex resume`, `opencode --session`; Codex braucht die Sitzung vom herdr-Hook (Hook-Vertrauen); Claude und Codex behalten Modell und Effort |
| Slash-Befehle vervollständigen | ✓ | ✓ | ✓ | Claude: eingebaut plus `~/.claude`, Projekt, Plugins; Codex und opencode: feste, im Programm geprüfte Liste |
| Kontext-Füllstand | ✓ | ✓ | ◐ | Token der letzten Anfrage durch die Fenstergröße. Claude: Nutzung der letzten Antwort, 200k bzw. 1M bei `[1m]`-Modellen, nach `compact_boundary` der neue Stand; Codex: `token_count` mit `model_context_window`; opencode: `step-finish`, Fenster nur, wenn `limit.context` in `opencode.json` oder im Modellkatalog steht; Antigravity: keine Fenstergröße, ausgeblendet |
| Ab hier neu (Zurückspulen) | ✓ | ✗ | ✗ | Claude: Menü `/rewind` (geöffnet mit Esc Esc), jeder Schritt am Bildschirm geprüft, wahlweise mit Code (Prüfpunkte von Claude). `--resume-session-at` gilt nur mit `-p`. Codex (Esc Esc, Backtrack) und opencode (`/undo`) noch nicht angebunden, der Eintrag fehlt dort |
| Kosten, Token, Abo-Anzeige | ✓ | ✗ | ✗ | bewusst nur Claude: Codex läuft übers ChatGPT-Abo, opencode oft mit lokaler KI, Listenpreise wären irreführend |
| Hänger-Wächter | ✓ | ✓ | ✓ | Fingerabdruck aus Änderungszeit des Verlaufs und Bildschirm ohne Uhr und Spinner (`server/waechter.ts`); Claude zeigt zusätzlich den Token-Zähler |
| Budget: Arbeitszeit | ✓ | ✓ | ✓ | Zeit im Zustand „arbeitet“; Anhalten mit Esc wie der Stopp-Knopf (opencode zweimal) |
| Budget: Kosten | ✓ | ✗ | ✗ | wie Kosten oben bewusst nur Claude (`cost.ts`) |
| Kostendeckel: Standard in den Einstellungen, beim Start überschreibbar, Frage per Push | ✓ | ✗ | ✗ | `server/waechter.ts` (`cap`): wie Budget: Kosten bewusst nur Claude; hält auch die Warteschlange an, bis du entscheidest |
| Budget-Warnung: Anteil am Wochenlimit je Sitzung | ✓ | ◐ | ✗ | `server/weekshare.ts`: Anstieg des Wochenwerts aus dem Abo (`usage.ts`) verteilt auf die arbeitenden Sitzungen derselben Art, Push ab der Schwelle der Einstellungen (Vorgabe 5 %), einmal je Sitzung und Schwelle. Claude nach Kosten (`cost.ts`, braucht die Abo-Anzeige); Codex nur nach Arbeitszeit, weil es keine Preise gibt; opencode und Antigravity melden kein Wochenlimit |
| Suche in allen Verläufen | ✓ | ✓ | ✓ | Claude und Codex per ripgrep, opencode per SQLite; Fortsetzen aus der Suche je Agent |
| Zusammenfassung (Briefing) | ◐ | ◐ | ◐ | Zählung nur aus Claude-Verläufen, Text über die Hintergrund-KI |
| Aufträge (geplante Läufe) | ✓ | ✓ | ✗ | `claude -p` oder `codex exec` (schreibt nur im Ordner, darf ins Netz); eine reine API hat keine Werkzeuge |
| Nachricht verbessern (Optimierer) | ✓ | ✓ | ✓ | über die Hintergrund-KI |
| Modell und Effort wechseln, auch während der Arbeit | ✓ | ✓ | ✓ | Arbeitet der Agent, wartet der Wechsel in derselben Warteschlange wie Nachrichten und gilt nach dem laufenden Zug (`server/queuedeliver.ts`), danach Hinweis im Chat (`server/cfgnotes.ts`). Claude, Codex und Antigravity setzen die Sitzung dafür neu gestartet fort, opencode nur beim Modell, sein Effort geht ohne Neustart. Mitten im Schritt kann es keiner. Scheitert der Wechsel, warten die Nachrichten dahinter |
| Wartende Nachricht in einen neuen Chat | ✓ | ✓ | ✓ | Dialog „Neuer Agent“ mit dem Text der Nachricht, Projekt und Art vorbelegt; Übergabe in `startFromQueue` (`server/main.ts`), Eintrag bleibt bis zum Erfolg in der Warteschlange |
| Wartende Nachrichten zusammenfassen | ✓ | ✓ | ✓ | Warteschlange der App, also für jeden Agent gleich; Entwurf über jede eingerichtete KI, Vorgabe ein kleines Modell der Hintergrund-KI (`server/queuemerge.ts`); auch per Fernsteuerung (`merge_queued_messages`) |
| Backlog: Idee als Agent starten, Folgeaufgaben ablegen | ✓ | ✓ | ✓ | Start über den Dialog Neuer Agent mit der gespeicherten Agent-Art; Agents legen Aufgaben mit `add_backlog_item` des MCP-Servers `herdr` ab |
| Übergabe offener Punkte an den nächsten Agent (Recollect) | ✓ | ✓ | ✓ | Verlauf jeder Art über `session()`, Auswertung über die Hintergrund-KI (`server/uebergabe.ts`); Start aus der App hängt die Punkte an den ersten Auftrag, sonst Hinweis in der Einleitung des MCP-Servers `herdr` (ob ein Agent diese Einleitung beachtet, hängt von ihm ab) |
| Offenen Punkt in einen neuen Chat übernehmen | ✓ | ✓ | ✓ | Startet ohne Auftrag die Art aus den Vorgaben für neue Agents, Modell und Effort wie zuletzt gewählt; der Text wartet als Entwurf im Eingabefeld (`startWithDraft` in `web/app/actions.js`) |
| Offene Punkte am Projektstand prüfen | ✓ | ✓ | ✓ | Headless und nur lesend über dieselben Aufrufe wie die Zweitmeinung (`server/punktecheck.ts`), auch mit Antigravity; Git und GitHub liest die App vorher selbst, der Prüfer hat weder Shell noch Netz |
| Leitagent: Schalter „Leitung“, Plan in der Karte freigeben, Teilagents starten, Berichte | ✓ | ✓ | ✓ | Schalter im Dialog Neuer Agent für jede Art außer Shell, Plan-Karte und Stand im Chat (`web/app/vorhaben.js`), Push wie bei einer Freigabe; Werkzeuge des MCP-Servers `herdr` (`propose_plan`, `start_task` usw.), Start über denselben Weg wie `start_agent` der Fernsteuerung; ohne Angabe bekommt ein Teilagent die Art des Leitagents; Berichte über die Warteschlange (`server/lead.ts`, `server/leadreports.ts`). Das eigene Fenster kennt das Werkzeug aus `HERDR_PANE_ID`; Codex gibt MCP-Servern nur wenige Umgebungswerte weiter, darum steht `env_vars = ["HERDR_PANE_ID"]` im Eintrag `[mcp_servers.herdr]` (`docker/pocket-setup.sh`). Der ganze Ablauf ist bisher nur mit Claude Code am echten System durchgespielt |
| Browser für die Agents (MCP) | ✓ | ✓ | ✓ | `claude mcp add`, `[mcp_servers.browser]` in `~/.codex/config.toml`, `mcp.browser` in `opencode.json` |
| PR mergen per Fernsteuerung (`merge_pr`) | ✓ | ✓ | ✓ | unabhängig vom Agent: `gh pr view` prüft CI (alle Checks grün, keiner läuft), Konflikte und `mergeStateStatus` CLEAN, dann `gh pr merge` mit `--match-head-commit`, nie `--admin` (`server/mcpmerge.ts`); Methode wie das Auto-Merge des PRs, sonst squash; braucht `gh` |
| Einstellungen per Fernsteuerung (`list_settings`, `get_setting`, `set_settings`) | ✓ | ✓ | ✓ | unabhängig vom Agent: Verzeichnis aller Einstellungen in `server/mcpsettings.ts`, gelesen und gespeichert über dieselben Wege wie die Einstellungsseite (`/api/settings…`); Geheimnisse nie lesbar oder setzbar, Stufe, Adresse und Anmeldung der Fernsteuerung nur lesbar; neue Adresse von KI, Sprache oder Mailserver verwirft den gespeicherten Schlüssel |
| MCP-Server der Agents ansehen und schalten, global und je Projekt (App und Fernsteuerung) | ✓ | ✓ | ✓ | `server/mcpagents.ts`: Claude Code über `deniedMcpServers` (auch Plugins und claude.ai-Connectors), Codex und opencode über `enabled`, im Projekt in deren Projektdatei; Codex nur in vertrauten Projekten. Antigravity über `disabled`, nur global. Status: Server der App per `tools/list`, Claude Code per `claude mcp list` |
| Eigene OpenAI-kompatible Endpunkte als Modelle | ✗ | ✗ | ✓ | `server/opencodeendpoints.ts`: je Endpunkt ein Anbieter `custom-<name>` in `opencode.json`, Schlüssel nur als `{file:…}` |
| Browser per Fernsteuerung (Connector) | ✗ | ✗ | ✗ | entfernt: `/mcp` der App bietet keine Browser-Werkzeuge, entfernte Clients erreichen den Browser nur über ein eigenes MCP-Gateway |
| Zweitmeinung (Prüfer) | ✓ | ✓ | ✓ | headless und nur lesend: `claude -p` nur mit Read, Grep, Glob; `codex exec --sandbox read-only`; opencode mit Agent `plan` und `OPENCODE_PERMISSION` (Schreiben, Shell, Netz verboten); Antigravity `--mode plan --sandbox` |
| E-Mail aus Aufträgen | ✓ | ✓ | ✓ | die App schickt per SMTP, egal welche KI den Auftrag ausführt |
| Nächtliches Aufräumen von Worktrees und Branches | ✓ | ✓ | ✓ | unabhängig vom Agent: Register der Branches laufender Agents (`agent-work.json`), Prüfung mit git und `gh` (`server/nightclean.ts`); braucht die GitHub-Verbindung |
| Tipps („Wusste ich schon“, „Im Chat besprechen“) | ✓ | ✓ | ✓ | Claude: Plugin `cc-plugin-you-should-know@builtin`; Codex und opencode: eigener Katalog `install/tips/*.json`, gemerkt in `tips.json` |
| Zitieren einer älteren Antwort | ✓ | ✓ | ✓ | Chatverlauf |
| Fehler melden, Idee vorschlagen | ✓ | ✓ | ✓ | über den Einreichungsdienst (`HERDR_APP_INBOX_URL`, Art `meldung` bzw. `idee`) an ein privates Repo, mit Prüfung (Turnstile), zurück kommt nur eine Nummer |
| Git-Tab, Vorschau, Anhänge, Push, Telegram, Sprache | ✓ | ✓ | ✓ | unabhängig vom Agent |
| Tab CI (GitHub Actions) | ✓ | ✓ | ✓ | alle Läufe des Repositorys oder nur des Branches, Filter fehlgeschlagen und läuft, Lauf mit Jobs und Fehlerzeilen, fehlgeschlagene neu starten; braucht die GitHub-Verbindung |
| CI rot: Agent reparieren lassen, PR-Kommentare in den Chat | ✓ | ✓ | ✓ | Text geht über das Eingabefeld bzw. `/prompt` (Warteschlange, wenn der Agent arbeitet), also für jeden Agent gleich; braucht die GitHub-Verbindung |

**Stand nach Stufe 1 und 2 (Chat):** Chat, Antwortknöpfe, Zitieren, Vorlesen, Browser und Tipps gehen mit allen vier Agents. Seit Stufe 2 auch Freigaben, Neustart, Schlafen, Suche und Slash-Befehle. Seit Stufe 3 laufen Gespräch, Optimierer, Zusammenfassung und Aufträge über eine wählbare KI (Einstellungen, Modelle). Nur noch an Claude gebunden: die vier Claude-Modi und die Kostenübersicht; Codex kennt nur Standard und Plan, opencode seine eigenen Agents (Build, Plan). Seit 2026-12-12 gehen auch bei opencode Modell, Effort, Modus und Umbenennen, und `!`-Befehle erscheinen bei Codex und opencode im Chat.

**Gemini CLI (2026-12-08 bis 2026-12-09):** entfernt, Nachfolger ist Antigravity. Ältere Einstellungen mit `gemini` (Agents in `features.json`, Hintergrund-KI, Gesprächs-KI, Agent eines Auftrags) fallen beim Laden still heraus bzw. auf den Standard zurück.

**Antigravity (agy, seit 2026-12-08):** Googles Antigravity CLI ist der Nachfolger der Gemini CLI für private Google-Konten (die Gemini CLI lehnt diese inzwischen ab: „This client is no longer supported for Gemini Code Assist for individuals“):

| Funktion | Antigravity | Woran es hängt |
|---|---|---|
| Liste, Status, Sitzung | ✓ | herdrs eigene Integration `antigravity-cli` (meldet die Unterhaltung), Status aus herdrs Bildschirmerkennung |
| Freigaben, Rückfragen, Ordner-Vertrauen | ✓ | Bildschirm: Optionen über der Hinweiszeile „↑/↓ Navigate“, Ziffer wählt sofort; „Write-in…“ ist die eigene Antwort |
| Chatverlauf | ✓ | `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl`; Änderungen als Diff aus den Argumenten von `edit_file`, Plan aus `update_steps` |
| Modell und Effort (Start und laufend) | ✓ | Liste aus `agy models` (alle 6 h, Effort steckt als Endung in der ID), Start mit `--model … --effort …`, Wechsel per `agy --conversation <id> …` |
| Umbenennen | ✓ | `/rename <name>` |
| Suche | ✓ | ripgrep über die Verläufe, Ordner aus `conversation_summaries.db` |
| Hintergrund-KI, Aufträge | ✓ | `agy --print=… --output-format json` (Hintergrund-KI im Modus `plan`, Aufträge mit `--dangerously-skip-permissions`) |
| Browser-MCP, MCP `herdr` | ✓ | `mcpServers` in `~/.gemini/config/mcp_config.json` |
| Antwortknöpfe | ✓ | `~/.gemini/GEMINI.md` |
| Kontext-Füllstand, Ab hier neu | ✗ | Verlauf nennt keine Fenstergröße; `/rewind` gibt es, ist aber nicht angebunden |
| Anmeldung | ✓ | Einrichtungsassistent: Google OAuth im Pseudo-Terminal, Code einfügen; die App klickt die erste Einrichtung durch und lehnt dabei die Weitergabe der Interaktionsdaten ab |

Welche Modelle es gibt, hängt am Abo des Google-Kontos (ein AI-Pro-Probeabo bekam am 2026-12-08 nur Gemini 4 Hydrogen).

**Wichtig für Codex:** Codex führt den herdr-Hook erst aus, wenn man ihm einmal vertraut („Hooks need review“, Auswahl „Trust all and continue“). Ohne das meldet Codex weder Status noch Sitzung an herdr, und die App zeigt nur das Terminal.

## 2. Infrastruktur

| Thema | Heute | Lücke |
|---|---|---|
| Betriebssystem | Linux mit systemd; Pakete über apt, dnf, pacman, zypper (im CI auf Debian, Fedora, Arch, openSUSE geprüft) | macOS (launchd) fehlt; komplette Installation im CI auf Ubuntu 22.04, 24.04 und arm64 |
| Prozessorarchitektur | x86_64 und arm64 | Browser nur auf x86_64, der Assistent bietet ihn sonst nicht an |
| Projektordner | `HERDR_APP_PROJECTS`, im Assistenten gefragt (Standard `~/src`) | erledigt |
| Anmeldung | eigene (Passwort mit Authenticator-App oder Passkey), Cloudflare Access, oder gar keine (VPN) | kein OIDC (Google, Microsoft, Keycloak), kein Login über einen vorgeschalteten Proxy (oauth2-proxy, Authelia, Tailscale) |
| Nutzer | genau eine E-Mail-Adresse | keine mehreren Nutzer, keine Rollen |
| HTTPS | nur über Cloudflare | bei VPN und lokal nur http: keine Push-Nachrichten, iPhone-App eingeschränkt; kein eingebautes TLS (z. B. Caddy, `tailscale serve`) |
| Cloudflare | Assistent installiert `cloudflared` als Dienst aus dem Tunnel-Token | Tunnel und Access-Anwendung im Cloudflare-Dashboard anlegen |
| Firewall | nur nftables | ufw/firewalld werden nicht erkannt |
| Sprache der Oberfläche | Englisch (Standard) und Deutsch, je Gerät; Push, Mails und KI-Antworten in der zuletzt gewählten | Assistent nur auf Deutsch |
| Updates | nur aus Releases (Version, Datum, Notizen); ohne Docker aus dem eigenen Ordner `~/herdr-pocket` | ok |
| PR testen | Maintainer mit Schreibrecht (`gh`) wechseln auf einen offenen PR mit grünen Tests, Banner, Datensicherung, Rückfall über den Wächter (`bin/pr-guard.sh`) | nur ohne Docker; PRs ohne Wächter-Skript gelten als zu alt |
| Sicherung | Export und Import in der App, Geheimnisse nur auf Wunsch und verschlüsselt | erledigt |

## 3. Abdeckung durch die Installation

| Konfiguration | im Assistenten | in der App schaltbar |
|---|---|---|
| Agents, lokales Modell | ✓ | ✓ |
| Zugang (Cloudflare, VPN, lokal), Port, Adresse | ✓ | ✗ |
| Anmeldung: Passwort | ✓ | ✓ (ändern) |
| Anmeldung: Authenticator-App, Passkeys | ✗ | ✓ |
| Sprache | ✗ | ✓ je Gerät |
| Export und Import | ✗ | ✓ |
| Browser-Container, MCP | ✓ (alle Agents) | Tab ein/aus |
| Sprachnachrichten (Groq) | ✓ | ✓ (eigener Bereich) |
| Stimme (TTS) | ✗ (nur in der App) | ✓ |
| Telegram | Schalter, Token nur in der App | ✓ |
| WhatsApp als Kanal | Standardziel und allgemeine Meldungen; Ziele freischalten nur in der App | ✓ |
| E-Mail | Schalter, MCP von Hand | ✓ |
| Antwortknöpfe | ✓ (alle Agents) | ✓ (alle Agents) |
| Abo-Anzeige | ✓ (nur Claude) | ✓ (nur Claude) |
| Push (VAPID) | automatisch | ✓ je Gerät |
| Schlafen nach x Stunden, Anhänge löschen, Ruhezeiten | Standardwerte | ✓ |
| Projektordner | ✓ | ✗ (nur Assistent) |
| Bilderordner, Upload-Ordner | ✗ (Standard) | ✗ |
| Tipps (Claude-Plugin, eigene für Codex, Antigravity und opencode) | ✓ | ✓ |

## 4. Ausbau in Stufen

**Stufe 1, agentunabhängig einrichten (erledigt 2026-12-03)**
1. Regeln (Antwortknöpfe, Browser) in die globale Anweisungsdatei jedes gewählten Agents: `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.config/opencode/AGENTS.md`, im Assistenten und in der App.
2. Browser-MCP auch für Codex (`~/.codex/config.toml`, `[mcp_servers.browser]`) und opencode (`~/.config/opencode/opencode.json`, `mcp.browser`).
3. Projektordner einstellbar (`HERDR_APP_PROJECTS`, Standard `~/src`), im Assistenten gefragt.
4. Funktionen, die Claude brauchen, ohne Claude ausblenden (Aufträge, Gespräch, Optimierer, Zusammenfassen, Abo, Kosten) statt Fehler zu zeigen.
5. Tipps: Claude-Plugin `cc-plugin-you-should-know@builtin` im Assistenten und unter Funktionen ein- und ausschalten (`enabledPlugins` in `~/.claude/settings.json`).
6. Fehler melden aus der App: über den Einreichungsdienst an ein privates Repo des Projekts; Vorschau und automatische Schwärzung vor dem Senden.
7. Installer: Architektur prüfen (Browser nur auf x86_64), dnf und pacman neben apt, ufw/firewalld erkennen.

**Stufe 2, Chat für alle Agents (erledigt 2026-12-03; Kosten bewusst nur bei Claude)**
1. Verlaufsleser für Codex (`~/.codex/sessions/**/rollout-*.jsonl`) und opencode (`~/.local/share/opencode/storage`), Ausgabe im selben Format wie bei Claude: Text, Werkzeuge, Diffs, `!`-Befehle, Antwortknöpfe.
2. Freigabe-Dialoge von Codex und opencode erkennen.
3. Fortsetzen, Neustart, Schlafen für Codex (`codex resume`) und opencode (`opencode --session`).
4. Suche, Kosten und Slash-Befehle für Codex und opencode.
5. Tipps für Codex und opencode in der App selbst: eigener Tippkatalog je Agent im Repo, dieselbe Karte mit „Wusste ich schon“ und „Im Chat besprechen“, gemerkt wird auf dem Server (wählbar im Assistenten).

**Stufe 3, Hintergrund-KI ohne Claude (erledigt 2026-12-03)**
- Aufträge, Gespräch, Zusammenfassung und Optimierer über einen wählbaren Anbieter: Claude (`claude -p`), Codex (`codex exec`) oder eine OpenAI-kompatible API (z. B. OpenAI, LiteLLM, Ollama). „Automatisch“ nimmt Claude, sonst Codex, sonst die eigene API. Der Schlüssel liegt in `ai-key` im Zustandsordner (nur für den Dienst lesbar) oder in `HERDR_APP_AI_KEY`. Der Assistent fragt nach der API, wenn weder Claude noch Codex gewählt ist.

**Stufe 4, Betrieb wie im Unternehmen (erledigt 2026-12-03)**
1. Eigene Anmeldung ohne Cloudflare: Passwort (argon2id) plus Authenticator-App (TOTP, QR-Code in der App), oder Passkey allein. Sitzungen 30 Tage, auf allen Geräten abmelden, Notfall-Befehle in `server/authcli.ts`. Offen: OIDC und Login über einen Proxy-Header.
2. HTTPS über Cloudflare Tunnel: der Assistent fragt nach dem Tunnel-Token und installiert `cloudflared` als Dienst. Offen: Caddy oder `tailscale serve`.
3. Oberfläche auf Englisch als Standard, Deutsch umschaltbar (`web/i18n.js`, Wörterbuch `web/lang-en.js`).
4. Zustand exportieren und importieren, Geheimnisse optional mit Passwort verschlüsselt (`server/backup.ts`).
5. CI-Matrix: Installation auf Ubuntu 24.04, 22.04 und arm64; jeder Baustein einmal abgewählt; einmal mit Passwort-Anmeldung. Die Paketschicht weiter auf Debian, Fedora, Arch, openSUSE.
