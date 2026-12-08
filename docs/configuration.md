# Configuration

[← README](../README.md)

All settings are environment variables. The setup wizard writes them to `~/.config/herdr-app/docker/.env`; most of them can also be changed in the app under *Settings*.

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Address to bind to |
| `PORT` | `7683` | Port |
| `HERDR_APP_ORIGIN` | (required) | Public URL of the app, e.g. `https://herdr.example.com`. Used for CSRF and WebSocket origin checks |
| `HERDR_APP_ALLOWED_HOSTS` | | Extra host names the app answers to, separated by commas or spaces. Requests with any other `Host` header are refused (protection against DNS rebinding); the origin, the bind address and localhost are always allowed |
| `CF_ACCESS_TEAM_DOMAIN` | | Cloudflare Access team domain, e.g. `myteam.cloudflareaccess.com` |
| `CF_ACCESS_AUD` / `CF_ACCESS_AUD_FILE` | | Application AUD tag, directly or from a file |
| `HERDR_APP_EMAIL` | | Email address allowed in, several separated by commas (e.g. `me@example.com,partner@example.com`) |
| `HERDR_APP_AUTH` | | `local` = the app's own sign-in (password, authenticator app, passkeys; set the password with `bun server/authcli.ts passwort`). `none` = no login (trusted networks only, see [SECURITY.md](../SECURITY.md)) |
| `HERDR_APP_STATE` | `~/.config/herdr-app` | State: push keys, settings, pins, sleeping agents, queue, usage |
| `HERDR_APP_IMAGE_DIR` | `$HERDR_APP_STATE/images` | Where pasted images are stored |
| `HERDR_APP_PREVIEW_ORIGIN` | | Recommended. Own address for the dev server preview, e.g. `https://preview-herdr.example.com`: a second host name on the same tunnel or proxy, pointing to the same app. Scripts of the previewed page then run outside the app's origin and cannot use the app. The app signs the preview in with a one-time link and its own cookie (12 hours); put the same Cloudflare Access policy in front of it. Pick a subdomain of the app's domain so browsers that block third-party cookies still show the preview inside the app. Without it the preview runs under `/preview/<port>/` of the app. For remote access the installer strongly recommends it and suggests `https://preview-<app host>` |
| `HERDR_APP_UPLOAD_DIR` | `$HERDR_APP_STATE/uploads` | Where files you send to agents are stored |
| `HERDR_APP_PROJECTS` | `~/src` | Folder with your projects (one subfolder each), offered under "new agent" |
| `HERDR_APP_TRUST_CF_IP` | | `1` = trust the `cf-connecting-ip` header for the login throttle. Only when the Cloudflare tunnel runs on this machine (the installer sets it for its own tunnel container) |
| `HERDR_APP_AI_KEY` | | Optional. API key for your own AI provider, instead of entering it in the app |
| `HERDR_APP_SMTP_PASS` | | Optional. SMTP password, instead of entering it in the app |
| `HERDR_APP_REPORT_REPO` | `essendyx/herdr-pocket` | GitHub repository that bug reports from the app go to |
| `HERDR_APP_CHAT_REPORT_REPO` | `essendyx/herdr-pocket-reports` | Private GitHub repository for "Report a bug in this chat": issue plus a branch `report/<id>` with history, metadata and screenshots. Empty, or no write access for the signed-in `gh` account: the report stays on the server under `reports/` in the state folder |
| `HERDR_APP_INBOX_URL` | `https://inbox.dennis-buerger.de` | Address of the submission service that receives bug reports, ideas and chat reports. Origin only (`https`, no path; `http` only for `localhost`). Empty = off. The app signs each submission with its own key (`inbox-key.json` in `$HERDR_APP_STATE`, `600`) and sends it from the server; the check page `/pruefen` of the service is embedded as a frame, so its origin is added to `frame-src` (not `connect-src`) |
| `CDP_PORT` | `9222` | Port of the agent browser's DevTools endpoint on 127.0.0.1 |
| `HERDR_APP_BROWSER_UPSTREAM` | | Optional. Address of a [Selkies](https://github.com/selkies-project/selkies) web UI showing the browser your agents drive, e.g. `http://127.0.0.1:7684`. Adds a **Browser** tab, see [Agent browser](install.md#agent-browser-optional) |
| `HERDR_APP_GROQ_KEY_FILE` | | Optional. File with a [Groq](https://console.groq.com) API key, the default for voice messages (`whisper-large-v3-turbo`, German). Provider, model, language and key can also be set in the app under *Settings*, which then takes precedence (stored in `$HERDR_APP_STATE`, the key in its own `600` file). Without any key the mic uses the browser's own dictation |
| `HERDR_SOCKET` | `~/.config/herdr/herdr.sock` | herdr API socket |
| `HERDR_APP_DEV` | | `1` = development mode: no login, only together with `HOST=127.0.0.1` |
