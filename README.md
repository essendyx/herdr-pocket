# herdr-pocket

[![CI](https://github.com/essendyx/herdr-pocket/actions/workflows/ci.yml/badge.svg)](https://github.com/essendyx/herdr-pocket/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/essendyx/herdr-pocket)](https://github.com/essendyx/herdr-pocket/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Your coding agents, in your pocket.** A self-hosted web app for [herdr](https://github.com/herdrdev/herdr) that lets you watch, steer and unblock Claude Code, Codex, Antigravity CLI and opencode agents from your phone or desktop.

Coding agents stop whenever they need an approval or an answer. Once you leave the keyboard, nobody sees that, and the agent sits idle for hours. herdr-pocket shows every agent's state at a glance, notifies you when one is waiting, and lets you answer with a tap.

<p align="center">
  <img src="docs/screenshots/mobile-agents.png" width="24%" alt="Agent list with a waiting approval">
  <img src="docs/screenshots/mobile-question.png" width="24%" alt="Multiple-choice question as buttons">
  <img src="docs/screenshots/mobile-chat.png" width="24%" alt="Chat with plan progress and a Markdown table">
  <img src="docs/screenshots/mobile-usage.png" width="24%" alt="Token usage and API cost of a session">
</p>

<details>
<summary>More screenshots</summary>

![Desktop layout, dark](docs/screenshots/desktop-dark.png)
![Desktop layout, light](docs/screenshots/desktop-light.png)

<p align="center">
  <img src="docs/screenshots/mobile-slash.png" width="24%" alt="Slash command autocomplete">
  <img src="docs/screenshots/mobile-menu.png" width="24%" alt="Terminal menu controlled with arrow keys">
  <img src="docs/screenshots/mobile-projects.png" width="24%" alt="Agents grouped by project">
</p>

</details>

## Features

- **Overview:** every agent as a card with its project and state (waiting, working, done): what needs you on top, the rest by time.
- **Unblock:** approve or deny tool calls, answer multiple-choice and free-text questions, and drive any terminal menu (`/model`, `/mcp`, ...) from the chat.
- **Chat:** full transcript with tool calls, diffs and plans; send prompts, images and voice messages; slash command autocomplete; prompt queue.
- **Review:** git changes with inline review comments, commit and push, pull requests with CI status, a file browser and editor, dev server preview.
- **Agents:** start Claude Code, Codex, Antigravity CLI or opencode in any project, in a separate git worktree when needed; idle agents sleep and resume on tap. A lead agent splits a task into sub-tasks, you approve its plan once, then it steers its own agents.
- **Notifications:** web push when an agent waits or finishes (approve right from the notification), usage limit alerts, a briefing of what happened while you were away.
- **More:** scheduled jobs, voice conversations about an agent's work, cost tracking at API prices, cross-session search, backup and restore, remote control over MCP (agents, schedules and all settings).

See [docs/features.md](docs/features.md) for the complete list.

## Quick start

Requirements: a Linux machine (x86_64 or arm64) with Docker Engine and Compose v2, your user in the `docker` group, about 2 GB of disk.

```sh
git clone https://github.com/essendyx/herdr-pocket.git ~/herdr-pocket
bash ~/herdr-pocket/install.sh
```

The setup wizard asks which agents to install and how to reach the app: VPN, Cloudflare Tunnel or local only. It then starts everything with Docker Compose, no sudo needed. Open the URL it prints; on iPhone, use *Share → Add to Home Screen* for a full-screen app with push notifications.

```sh
bash ~/herdr-pocket/install.sh --doctor      # check the installation, changes nothing
bash ~/herdr-pocket/install.sh --uninstall   # remove the containers, keep your data
```

Updates install with one tap in the app. Details, migration from the systemd setup and running without Docker: [docs/install.md](docs/install.md).

## How it works

A small [Bun](https://bun.sh) server talks to the herdr socket API and serves a single-page app without a build step; live updates go over a WebSocket. The installation consists of these containers:

| Container | Role |
|---|---|
| `herdr` | session server, runs all agents |
| `app` | web server and API |
| `ctl` | the only service with the Docker socket, runs a fixed set of commands for updates and restarts |
| `browser` | optional Chrome the agents can drive, viewable in the app |
| `cloudflared` | optional Cloudflare Tunnel |

## Security

herdr-pocket can type into your terminals. Treat access to it like SSH access to the machine.

- The server refuses to start without authentication: its own sign-in (password with authenticator app, or passkeys) or [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/), whose JWT the server verifies itself.
- CSRF protection, origin and host checks against DNS rebinding, and a strict Content Security Policy.
- The containers are packaging, not a sandbox: agents run as your user with access to your home folder and network.

Read [SECURITY.md](SECURITY.md) for the threat model and how to report a vulnerability, and [PRIVACY.md](PRIVACY.md) for what is stored and sent.

## Documentation

| Topic | |
|---|---|
| All features | [docs/features.md](docs/features.md) |
| Installation, agent browser, usage status line | [docs/install.md](docs/install.md) |
| Environment variables | [docs/configuration.md](docs/configuration.md) |
| Incoming webhooks: any system starts an agent with your own prompt, template for Uptime Kuma | [docs/webhooks.md](docs/webhooks.md) |
| Remote control over MCP (e.g. a Claude connector), also reading and changing settings | [docs/remote-mcp.md](docs/remote-mcp.md) |
| CI, releases, updates, testing pull requests | [docs/releases.md](docs/releases.md) |
| Requirements per component (German) | [docs/installation-anforderungen.md](docs/installation-anforderungen.md) |

## Development

```sh
bun install --frozen-lockfile
bun test
HERDR_APP_DEV=1 HOST=127.0.0.1 PORT=7699 bun server/main.ts
```

Server code lives in `server/`, the UI in `web/app/` and `web/app.css`, served as is. The screenshots are generated with made-up data: `PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core node scripts/screenshots.cjs`. Pull requests are welcome; see [docs/releases.md](docs/releases.md#contributing) for how they get merged and released.

The interface is in English by default and in German under *Settings > General*; the screenshots show the German version.

## License

[MIT](LICENSE). herdr-pocket is an unofficial companion app, not affiliated with or endorsed by the herdr project.
