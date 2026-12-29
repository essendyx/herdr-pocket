# Privacy

herdr-pocket is self-hosted. It has **no telemetry, no analytics and no account with us**. Everything it stores stays on your server, in its state folder (`~/.config/herdr-app`, mode 700, secret files mode 600).

## What is stored on your server

- Settings, pinned and muted agents, prompt templates, scheduled jobs and their run history
- Images and files you send to agents (deleted automatically after the number of days set under Settings, Storage)
- Login data of the built-in login: password hash (argon2id), TOTP secret, public keys of passkeys, SHA-256 hashes of session tokens
- API keys you enter (voice, AI, text to speech, Telegram, SMTP), never sent back to the browser
- Web push subscriptions of your devices
- With WhatsApp switched on (off by default): the keys of the linked device, chat names, phone numbers and message texts of the last 180 days, drafts and the public keys of the passkeys for approvals, all in the folder `whatsapp` of the state folder (mode 700, files 600). They are never written to logs, push messages or backups of the app. "Disconnect" deletes everything except the passkeys and the counters for the sending limits
- The app icons (PNG with the first letter of the app name), drawn by your browser and uploaded once

The app reads the session logs of Claude Code, Codex and opencode on the same server to show the chat. It does not copy them anywhere.

## Connections to other services

The app only connects to third parties for features you use:

| Service | When | What is sent |
|---|---|---|
| Web push service of your browser (Apple, Google, Mozilla) | Push notifications are on | End-to-end encrypted message: project name, status, and, if you switch on "Show command and reply in the notification" in the notification settings (off by default), the command waiting for approval or the start of the agent's last answer. With the daily review by push (off by default): project names and a short result per agent. With the pull request watcher by push (off by default): repository name, number and reason |
| GitHub (`api.github.com`, `ghcr.io`) | Update check | No personal data, only the request for the latest version |
| Submission service (`HERDR_APP_INBOX_URL`, default `inbox.dennis-buerger.de`) for bug reports and ideas | Only when you use "Report a bug" or "Suggest an idea" in the settings, solve the check (Cloudflare Turnstile) and press send after the preview | Exactly the title, text and, if you tick it, the diagnostics you see in the preview, plus the app version, the installation name if you set one, the contact for questions only if you typed one into that optional field, and the public key of this installation. Keys, addresses and names are redacted before the preview. The answer is only a report number |
| Submission service (`HERDR_APP_INBOX_URL`, default `inbox.dennis-buerger.de`) for chat reports | Only when you use "Report a bug in this chat", solve the check (Cloudflare Turnstile, loaded from the service in a frame) and press send after the preview | Your description, the full chat history of that agent (with tool output and diffs), the raw session log, agent and git metadata, device info, recent page errors, app diagnostics, your images and optionally a frozen copy of the chat view, plus the app version, the installation name if you set one, and the public key of this installation. The service files it in a private GitHub repo and answers only with a report number. Keys, tokens and passwords are redacted, paths and names stay. A copy stays on the server under `reports/` |
| Groq or your configured speech service | You record a voice message | The recording |
| Your assistant service (`HERDR_APP_ASSISTANT_URL`), only with "Personal assistant" switched on | You talk to the assistant on this device | The microphone audio. While the assistant waits for its name, the browser only sends what is loud enough to be speech, and the service drops sentences without the name. Speech recognition and voice run on your own computer, the recognized text and the results of its tools go to the AI service chosen there (Claude by default). If the app is reached through Cloudflare, the audio passes through it as well |
| WhatsApp (Meta) | You switched on WhatsApp and paired your phone | The app is a linked device like WhatsApp Web: it receives your messages end-to-end encrypted and sends the ones you approve. Chats an agent reads go to the AI provider of that agent and stay in its local session log |
| Your configured AI provider | "Verbessern", summaries, daily review, live talk, scheduled jobs that use it | The prompt and the needed context |
| Your Recollect server, only if you added an MCP server named `recollect` | Handover between agents (can be turned off) | Open points of finished agents with the project name, not the chat |
| Telegram | You set up Telegram for job results, the daily review or the pull request watcher | The job result; the daily review with project names and what each agent did; repository, title and link of stuck pull requests |
| Your SMTP server | You set up mail | The mail |
| Cloudflare | You use Cloudflare Tunnel or Access | Your traffic passes through Cloudflare, as with any site behind it |

## Submission service

Bug reports, ideas and chat reports are not posted to a public issue tracker. They go to a small submission service at `inbox.dennis-buerger.de`, operated by the owner of this project, which files each one as an issue in a private GitHub repository of the project. The repository is not public. You get back a report number, no link.

- **Check page:** before sending, the app shows the service's check page `/pruefen` in a frame. It uses Cloudflare Turnstile to tell people from bots; for that, Cloudflare processes your IP address and browser signals. You may have to tap a box to confirm you are human.
- **Key per installation:** each installation signs its submissions with its own key (`inbox-key.json` in the state folder, mode 600). The service only sees the public key, and only an id derived from it is visible in the private repository. It is used to group submissions and to limit abuse, not to identify you.
- **Contact:** a contact for questions is only sent if you type one into the optional field of a bug report or idea. The app does not store or prefill it.
- **Retention:** files of chat reports (history, logs, images) are deleted from the repository 90 days after receipt; the issue text remains. Bug reports and ideas consist of the issue text only.
- **Earlier deletion:** write to mail@db-itsolutions.de with the report number, and the report is deleted.
- **Turning it off:** set `HERDR_APP_INBOX_URL` to an empty value. Nothing is sent then; chat reports stay on your server.

The coding agents themselves (Claude Code, Codex, opencode) talk to their providers under their own terms; herdr-pocket does not change that.

Fonts and all other assets are served by your own server; the app loads nothing from third-party CDNs. If Cloudflare Web Analytics is switched on for your domain, Cloudflare injects its beacon script into pages; the app's Content Security Policy blocks it.
