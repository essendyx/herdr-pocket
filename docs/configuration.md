# Configuration

[← README](../README.md)

All settings are environment variables. The setup wizard writes them to `~/.config/herdr-app/docker/.env`; most of them can also be changed in the app under *Settings*. The settings stored in the app can also be read and changed over the remote control, see [Settings over MCP](remote-mcp.md#settings).

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | Address to bind to |
| `PORT` | `7683` | Port |
| `HERDR_APP_ORIGIN` | (required) | Public URL of the app, e.g. `https://herdr.example.com`. Used for CSRF and WebSocket origin checks |
| `HERDR_APP_ALLOWED_HOSTS` | | Extra host names the app answers to, separated by commas or spaces. Requests with any other `Host` header are refused (protection against DNS rebinding); the origin, the bind address and localhost are always allowed |
| `CF_ACCESS_TEAM_DOMAIN` | | Cloudflare Access team domain, e.g. `myteam.cloudflareaccess.com` |
| `CF_ACCESS_AUD` / `CF_ACCESS_AUD_FILE` | | Application AUD tag, directly or from a file |
| `HERDR_APP_EMAIL` | | Email address allowed in, several separated by commas (e.g. `me@example.com,partner@example.com`) |
| `HERDR_APP_MCP_AUD` / `HERDR_APP_MCP_AUD_FILE` | | Optional, Cloudflare Access only. AUD tag of a second Access application for remote control over MCP, see [Remote control (MCP)](remote-mcp.md). Can also be entered in the app (Settings, Features, Remote control), which takes precedence. Without any there is no `/mcp` endpoint |
| `HERDR_APP_MCP_URL` | | Optional. Public address of the MCP endpoint (e.g. `https://herdr-mcp.example.com/mcp`), shown and checked in the settings; can also be entered there. With OIDC required (unless the audience is this address): it is the `resource` in the protected resource metadata |
| `HERDR_APP_MCP_OIDC_ISSUER` | | Optional. Remote control over MCP with your own OAuth 2.1 / OIDC server instead of Cloudflare Access, e.g. Keycloak: the issuer exactly as in the tokens (`https://auth.example.com/realms/alfred`). Needs `HERDR_APP_MCP_OIDC_AUDIENCE` and `HERDR_APP_MCP_URL`. See [Setup with Keycloak](remote-mcp.md#setup-with-keycloak-oidc) |
| `HERDR_APP_MCP_OIDC_AUDIENCE` | | With OIDC: the audience the tokens must carry (`aud`), recommended the endpoint's address. Several separated by commas, one must match |
| `HERDR_APP_MCP_OIDC_CLIENT_ID` | | With OIDC, recommended: only tokens issued to this client (`azp`), several separated by commas. Empty = any client of the issuer |
| `HERDR_APP_MCP_OIDC_USERS` | | With OIDC, optional: only these users (`preferred_username` or verified e-mail), separated by commas. Empty = anyone the issuer signs in |
| `HERDR_APP_MCP_ORIGINS` | `https://claude.ai,https://claude.com` | Pages whose `Origin` header `/mcp` accepts. Server-side MCP clients send none; any other origin is refused (protection against cross-site requests) |
| `HERDR_APP_AUTH` | | `local` = the app's own sign-in (password, authenticator app, passkeys; set the password with `bun server/authcli.ts passwort`). `none` = no login (trusted networks only, see [SECURITY.md](../SECURITY.md)) |
| `HERDR_APP_STATE` | `~/.config/herdr-app` | State: push keys, settings, sleeping agents, queue, usage |
| `HERDR_APP_IMAGE_DIR` | `$HERDR_APP_STATE/images` | Where pasted images are stored |
| `HERDR_APP_PREVIEW_ORIGIN` | | Recommended. Own address for the dev server preview, e.g. `https://preview-herdr.example.com`: a second host name on the same tunnel or proxy, pointing to the same app. Scripts of the previewed page then run outside the app's origin and cannot use the app. The app signs the preview in with a one-time link and its own cookie (12 hours); put the same Cloudflare Access policy in front of it. Pick a subdomain of the app's domain so browsers that block third-party cookies still show the preview inside the app. Without it the preview runs under `/preview/<port>/` of the app. For remote access the installer strongly recommends it and suggests `https://preview-<app host>` |
| `HERDR_APP_UPLOAD_DIR` | `$HERDR_APP_STATE/uploads` | Where files you send to agents are stored |
| `HERDR_APP_PROJECTS` | `~/src` | Folder with your projects (one subfolder each), offered under "new agent" |
| `HERDR_APP_TRUST_CF_IP` | | `1` = trust the `cf-connecting-ip` header for the login throttle. Only when the Cloudflare tunnel runs on this machine (the installer sets it for its own tunnel container) |
| `HERDR_APP_AI_KEY` | | Optional. API key for your own AI provider, instead of entering it in the app |
| `HERDR_APP_SMTP_PASS` | | Optional. SMTP password, instead of entering it in the app |
| `HERDR_APP_INBOX_URL` | `https://inbox.dennis-buerger.de` | Address of the submission service that receives bug reports, ideas and chat reports. Origin only (`https`, no path; `http` only for `localhost`). Empty = off (bug reports and ideas can then only be previewed, chat reports stay on the server). The app signs each submission with its own key (`inbox-key.json` in `$HERDR_APP_STATE`, `600`) and sends it from the server; the check page `/pruefen` of the service is embedded as a frame, so its origin is added to `frame-src` (not `connect-src`) |
| `HERDR_APP_ASSISTANT_URL` | | Optional. Address of the voice assistant service, e.g. `https://192.168.1.10:7698` (origin only). Unlocks *Settings > Features > Personal assistant* (off by default). The app forwards the conversation and the management pages to it after your sign-in |
| `HERDR_APP_ASSISTANT_SECRET_FILE` | | Required with the address. File with the secret (at least 32 characters) the app uses to identify itself to the service. Whoever knows it can manage the assistant, so keep the file `600`. It never reaches the browser |
| `HERDR_APP_ASSISTANT_AGENTS_SOCKET` | | Optional. Path of a Unix socket (created with mode `600`) through which the assistant service sees your agents, passes on tasks and answers their questions. Without it the assistant knows nothing about open questions |
| `HERDR_APP_ASSISTANT_CA_FILE` | | Optional. Certificate (PEM) of the service if it uses its own; the app then trusts exactly this one |
| `CDP_PORT` | `9222` | Port of the agent browser's DevTools endpoint on 127.0.0.1 |
| `HERDR_APP_BROWSER_UPSTREAM` | | Optional. Address of a [Selkies](https://github.com/selkies-project/selkies) web UI showing the browser your agents drive, e.g. `http://127.0.0.1:7684`. Adds a **Browser** tab, see [Agent browser](install.md#agent-browser-optional) |
| `HERDR_APP_BROWSER_DOWNLOADS` | | Optional. Chrome's download folder as the app sees it, for `browser_list_downloads` and `browser_get_download` of the remote control. Without it the app tries `$BROWSER_DIR/config/Downloads` and `/opt/browser/config/Downloads`, see [Browser](remote-mcp.md#browser) |
| `HERDR_APP_GROQ_KEY_FILE` | | Optional. File with a [Groq](https://console.groq.com) API key, the default for voice messages (`whisper-large-v3-turbo`, German). Provider, model, language and key can also be set in the app under *Settings*, which then takes precedence (stored in `$HERDR_APP_STATE`, the key in its own `600` file). Without any key the mic uses the browser's own dictation |
| `HERDR_SOCKET` | `~/.config/herdr/herdr.sock` | herdr API socket |
| `HERDR_APP_DEV` | | `1` = development mode: no login, only together with `HOST=127.0.0.1` |
