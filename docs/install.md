# Installation

[← README](../README.md)

## Requirements

- A Linux machine (x86_64 or arm64) with [Docker Engine](https://docs.docker.com/engine/install/) and Compose v2 (`docker compose version`)
- Your normal user in the `docker` group. That is root-equivalent on the host, as with any Docker setup. Rootless Docker and Podman are not supported (the user IDs inside the containers have to match your home folder)
- Free ports: 7683 for the app, 7684 and 9222 on 127.0.0.1 for the optional agent browser (both configurable)
- About 2 GB of disk for the image (an update keeps the previous one, so plan for twice that), plus 4.5 GB if you switch on the agent browser
- Claude Code for the transcript, plan and usage features; Codex and opencode are in the image already; the Antigravity CLI is installed on first setup with Google's installer

Running it without Docker ([see below](#without-docker)) needs the [herdr](https://github.com/herdrdev/herdr) server (tested with 0.9.5), [Bun](https://bun.sh) 1.4, `git` and optionally `gh`, `rg`, `ss` and `jq`.

## Setup wizard (recommended)

As your normal user (no sudo):

```sh
git clone https://github.com/essendyx/herdr-pocket.git ~/herdr-pocket
bash ~/herdr-pocket/install.sh
```

The wizard asks for every part and sets up only what you pick: Claude Code, Codex, Antigravity CLI, opencode, access (VPN with the app's own password sign-in, a Cloudflare Tunnel with that password or with Cloudflare Access, or local only), voice messages, Telegram, e-mail for jobs, answer buttons and the usage status line in your Claude settings, GitHub CLI and search. For a tunnel it runs `cloudflared` as a container from the tunnel token you paste. The agent browser is switched on later in the app. Everything runs as a Docker Compose project: `herdr` (the session server with all agents), `app` (the web server), `ctl` (the only service with the Docker socket, it runs a fixed set of commands for updates and restarts), and optionally `browser` and `cloudflared`. All containers rotate their logs (3 x 10 MB) and use the host's time zone; on a server that runs in UTC, start the wizard once with `POCKET_TZ=Europe/Berlin` (or your zone), it is kept for later runs.

Run it again to change your choices; parts you deselect are removed again (data stays). A second run only restarts the session server (and with it the running agents) when the image changed, and asks first (`--yes` proceeds and says so). Answers are kept in `~/.config/herdr-app/install.conf`, `--yes` reuses them without questions; the compose files, `.env` and `ctl.sh` live in `~/.config/herdr-app/docker`, taken from the image. What each part needs is listed in [`docs/installation-anforderungen.md`](installation-anforderungen.md).

```sh
bash ~/herdr-pocket/install.sh --doctor             # checks Docker, ports, disk, containers, health, tunnel, time zone; changes nothing
bash ~/herdr-pocket/install.sh --uninstall          # stops and removes the containers, keeps your data
bash ~/herdr-pocket/install.sh --uninstall --purge  # also deletes ~/.config/herdr-app and the browser profile (asks first)
```

## Migrating from the systemd install

**Moving from the old install (systemd services, before Docker):** the wizard detects a running `herdr.service`, `herdr-app.service` or `herdr-pocket.service` (user units) and the old `browser` container and stops before it starts anything. Run `bash install.sh --migrate` (or answer yes when asked) to stop and disable them; agents still running there are ended. Your data in `~/.config/herdr-app` and the browser profile are taken over. A `cloudflared` system service is not touched (that needs sudo): either remove it with `sudo cloudflared service uninstall` and paste the token into the wizard, or leave the token empty and keep the service. The old installer could set up an nftables firewall (`herdr-pocket-fw.service`); the Docker install does not, so bind `HOST` to a private or VPN address, and disable the old unit with `sudo systemctl disable --now herdr-pocket-fw.service`.

## Feature detection

The app only shows what is set up. The wizard writes `~/.config/herdr-app/features.json`; without that file the app detects it at start:

| Key | Meaning | Detected without the file |
|---|---|---|
| `kinds` | agents offered under "new agent" (`claude`, `codex`, `agy`, `opencode`) | installed commands |
| `localModel` | name shown for opencode, e.g. `Qwen 3.5 9B` | empty |
| `telegram` | Telegram in settings and jobs; it can only be switched off once no job uses Telegram anymore, and jobs can only turn Telegram on while it is on | on |
| `mail` | e-mail field in jobs | an SMTP server (Settings, E-Mail, or the installer) |
| `search` | search across all transcripts | `rg` installed |
| `gh` | pull requests and CI | `gh` installed |

The browser tab and its settings only show up when `HERDR_APP_BROWSER_UPSTREAM` is set.

## Without Docker

```sh
git clone https://github.com/essendyx/herdr-pocket.git ~/herdr-pocket
cd ~/herdr-pocket
bun install --frozen-lockfile
bun test
```

Try it locally without any login (binds to 127.0.0.1 only):

```sh
HERDR_APP_DEV=1 HOST=127.0.0.1 PORT=7683 bun server/main.ts
```

For real use, run it as a service. See [`examples/herdr-pocket.service`](../examples/herdr-pocket.service).

## Agent browser (optional)

Run Chrome in a container that ships a Selkies web UI, for example `lscr.io/linuxserver/chrome`, published on localhost only, and let your agents drive it through the [Playwright MCP server](https://github.com/microsoft/playwright-mcp) over the Chrome DevTools Protocol. No browser extension needed.

```yaml
services:
  browser:
    image: lscr.io/linuxserver/chrome   # pin a version
    environment:
      # Chrome 136+ refuses the DevTools port on its default profile, so point it at the same profile under a second path
      - CHROME_CLI=--remote-debugging-port=9222 --user-data-dir=/config/cdp-profile
    volumes:
      - ./config:/config
      - ./config/.config/google-chrome:/config/cdp-profile
      - ./custom-services:/custom-services.d:ro   # a small TCP forwarder 0.0.0.0:9223 -> 127.0.0.1:9222
    ports:
      - "127.0.0.1:7684:3000"
      - "127.0.0.1:9222:9223"
    shm_size: "1gb"
```

Chrome only listens on 127.0.0.1 inside the container, so a tiny forwarder (any TCP proxy, e.g. a few lines of Python as a linuxserver custom service) has to pass port 9223 on to it. Then add the MCP server under the name `browser`, either in the app under *Settings > Features > MCP servers for the agents* (command `npx`, arguments `-y`, `@playwright/mcp@<version>`, `--cdp-endpoint`, `http://127.0.0.1:9222`, one per line, then tick the agents) or by hand in Claude Code:

```sh
claude mcp add --scope user browser -- npx -y @playwright/mcp@<version> --cdp-endpoint http://127.0.0.1:9222
```

An entry added by hand (or by the installer) is taken over into the app's list on the next start and from then on managed there like any other MCP server.

Set `HERDR_APP_BROWSER_UPSTREAM=http://127.0.0.1:7684`. The app then proxies the UI under `/browser/` (pages and WebSocket, behind the same login, cookies and access headers are not passed on) and shows it in a **Browser** tab. Agents that used a browser tool (`mcp__browser__*`, older transcripts with Claude in Chrome too) in the last three minutes get a "Browser" mark, their browser steps show up in the chat with a "Live" button. `/api/health/browser` answers 200 or 503 without login, for monitoring.

The UI needs no list of allowed origins (`SELKIES_ALLOWED_ORIGINS`): the app checks the origin of every write and WebSocket itself and then talks to the UI under the UI's own address, which Selkies always accepts. Giving the app a new public address therefore does not break the view. `GET /api/health/browser` (no login needed) is meant for monitoring: it answers 503 when the UI is down and also when it refuses the live connection, a state in which the page still loads but only shows "WebSocket disconnected". The Browser tab shows the same finding with a button that restarts Chrome.

The DevTools port gives full control over that browser and its signed-in sessions. Keep it on localhost.

## Subscription usage in the header (optional)

Claude Code passes `rate_limits` to its status line command. `bin/usage-statusline.sh` writes them to `$HERDR_APP_STATE/usage.json` and prints nothing. Add it to `~/.claude/settings.json`:

```json
{
  "statusLine": { "type": "command", "command": "sh ~/herdr-pocket/bin/usage-statusline.sh" }
}
```

## iPhone

Open the URL in Safari, then *Share → Add to Home Screen*. As a home-screen app it runs full screen, without zoom or sideways scrolling, and can receive push notifications (iOS 16.4+).
