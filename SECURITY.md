# Security

herdr-pocket remote-controls coding agents that run with your user's rights on your server. Whoever can use the app can, in effect, run commands on that server. This page explains how the app protects that access, where its limits are, and how to report a vulnerability.

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's private vulnerability reporting ("Security" tab of the repository, "Report a vulnerability"). You will get an answer within a few days. Please include the version (commit shown in Settings, About) and steps to reproduce.

## Threat model

| Who | What the app does about it |
|---|---|
| Someone on the internet who finds your URL | Every request needs a login: Cloudflare Access (JWT checked against your team and the allowed e-mail addresses) or the built-in login (password with argon2id plus TOTP, or a passkey). Without a login only `/api/health` and the login page answer. |
| A malicious web page you visit while logged in | Writing requests need the app's own `Origin` and the header `X-Herdr-App`, which a foreign page cannot set. WebSockets check the `Origin` too. The `Host` header must be one the app knows (`HERDR_APP_ALLOWED_HOSTS` adds more), which blocks DNS rebinding, also in local mode without a login. A Content Security Policy only allows the app's own scripts, and the app cannot be framed by other sites. |
| Brute force on the built-in login | Failed attempts are limited per client address (10 per 15 minutes) and in total (60 per 15 minutes). While the limit is active, sign-in still works with a passkey, or with password plus authenticator code: those attempts run one at a time with a pause, the code is checked and used up first, and the answer never says which of the two was wrong. So an attacker can neither lock you out nor use the lockout to guess the password. Session tokens are 256-bit random values, stored only as SHA-256 hashes, cookies are `HttpOnly`, `SameSite=Lax` and `Secure` over https. Changing the password ends all other sessions. Setting up or replacing the authenticator app, adding a passkey and removing one all ask for the current password (an account without a password needs a sign-in from the last five minutes instead), so an open device or a stolen session cookie cannot plant a lasting way in. Every such change sends a push notification to all your devices. |
| A malicious repository an agent opens | Claude Code asks "Do you trust this folder?" before it runs hooks or MCP servers from a repo. The app shows that question as a card and does not answer it on its own unless you turn on "Ordner-Vertrauen selbst bestätigen". The app's own `git status`, `git log`, `git diff`, `git add` and `git worktree add` calls run with `core.fsmonitor` and hooks disabled, diffs without external diff programs or textconv. Only `git commit` and `git push`, which you start yourself, run the repository's hooks. |
| A local program on the server | The MCP server `herdr` for the agents talks to the app over `/api/agent/*`. These routes accept only connections from the server itself (loopback or the app's own bind address), never via Cloudflare, and need the random token in `agent-token` (mode 600) in the state folder. They can only send a notification and list agents. |
| A dev server in the preview | The preview proxy never forwards the app's session cookie or Cloudflare cookies to the dev server. It drops cookies the dev server tries to set under the app's or Cloudflare's names and never serves a service worker from the preview. With `HERDR_APP_PREVIEW_ORIGIN` set (recommended) the preview runs on a host name of its own: the app serves only the preview there, signs it in with a one-time link (60 seconds) and a cookie for that host only (12 hours), allows framing only by the app and offers no preview under the app's own address. Without it the preview runs under the app's origin, so scripts of the page you preview can use the app like you can, including running commands; then only preview your own projects, and not while the page shows content from others (user comments, issue text, data copied from production). In that mode the app at least refuses requests into the preview (`/preview/<port>/`, the cookie fallback for absolute paths and the HMR WebSocket) that another site starts: `Sec-Fetch-Site` must be `same-origin` or `none` (typed address, bookmark), and browsers without that header must send a matching `Origin` or `Referer` if they send one. A foreign page can therefore not navigate you into the preview to run the dev server's scripts with the app's rights. For remote access (Cloudflare, VPN) the installer strongly recommends a preview host and suggests a name for it. |
| Text in the agent's history (web pages, files, tool output) | The voice conversation sees the agent's history. That history is marked as untrusted data for the conversation model, and text in it cannot close that marking or fake a hand-off to the agent. Once the conversation has seen any of the agent's history, a task it wants to pass to the agent is only shown with a "Send to agent" button and goes out only when you tap it. Bug reports send exactly the text you saw in the preview (sealed by the server) and black out keys, addresses, the app's host names, the Cloudflare team domain and project folder names. |

## Limits you should know

- **Agents are not sandboxed by the app.** They run as your user and can do what your user can do, including reading your files and, if your user is in the `docker` group, controlling Docker (which is equivalent to root on the host). The Docker packaging makes installation reproducible; it is not a security boundary. Run herdr-pocket under a dedicated user if you want to limit what agents can reach.
- **The Docker control service** (`ctl`, holds the Docker socket) reads its script and compose files from `~/.config/herdr-app/docker`. They are read-only inside the agent containers, but since they sit in your home folder, an agent can replace them by renaming a parent folder; they take effect on the next start of `ctl`. Same class as an agent editing `~/.bashrc`.
- **The browser for the agents** (optional Chrome container) keeps the sessions you log in to. Its control port listens on `127.0.0.1` only, so any local user of the server can reach it. Use it on single-user servers.
- **Mode "VPN" without login** (`HERDR_APP_AUTH=none`) is only safe inside a network that only you can reach.
- **Mode "local" without login** listens on `127.0.0.1` only. Every user account on that machine can reach it and run commands as you. Use it on single-user machines, or turn on the built-in login.
- **Codex** runs inside the container without its own sandbox (`danger-full-access`), because Codex's sandbox does not work in a container. With the approval setting "on request", commands run without asking you. Choose a stricter approval setting in Codex if agents work on repositories you do not trust.
- **The installer** reads `install.conf` as plain `KEY=value` lines and never executes it, and it takes the compose files from the image rather than from the checkout. The checkout itself (including `install.sh`) sits in your home folder, so check `git status` before you run it again if agents work there.
- **The `app` container** shares the host's process namespace (`pid: host`) to find the working folders of dev servers for the preview. It can see all processes and signal those of your user. Turning on "Docker for agents" (`POCKET_DOCKER=1`) gives the agents root on the host.
- **Backups with secrets** are encrypted with your password (PBKDF2, 600 000 rounds, AES-256-GCM). Importing a backup means fully trusting it: scheduled jobs from it run with your rights.

## What the app stores and sends

See [PRIVACY.md](PRIVACY.md).

## Hardening checklist

- Use https (Cloudflare Tunnel or Tailscale). Push notifications and passkeys need it anyway.
- Prefer Cloudflare Access with a single allowed e-mail, or the built-in login with a passkey.
- Bind `HOST` to an address only your proxy or tunnel can reach, and firewall the port (the Docker installer does not set up a firewall).
- Keep "Ordner-Vertrauen selbst bestätigen" off.
- Keep the app updated (Settings, Update). The Settings page "Systemzustand" shows what needs attention.
