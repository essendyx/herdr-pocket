# Remote control (MCP)

[← README](../README.md)

The app can offer an MCP endpoint, `/mcp`, so that an assistant outside your network can see and steer your agents. A typical use is a custom connector in Claude (web, desktop, mobile apps, voice mode): "Who is waiting for me?", "What did the shop agent answer?", "Tell the blog agent to run the tests", "Start a Codex agent in the shop project".

It is off unless you set it up, and it needs Cloudflare Access. Access acts as the OAuth server (Managed OAuth); the app only checks the Access token of a second Access application. Your normal sign-in stays as it is.

## Tools

| Tool | Level | What it does |
|---|---|---|
| `list_agents` | read | Agents with project, kind, status and whether they wait for you |
| `read_chat` | read | Latest messages between you and one agent |
| `list_projects` | read | Projects where an agent can be started (the same list as *New agent* in the app), with path, number of running agents and whether it is a git repository |
| `agent_options` | read | What `start_agent` accepts per kind: models with effort levels, permission modes, defaults, whether a title works |
| `pending_questions` | read | Open questions and approvals with their options and a hash |
| `send_message` | read and control | Sends a message to an agent (queued while it works) |
| `answer_question` | read and control | Answers a pending question or approval with one of its options |
| `start_agent` | read and control | Starts a new agent in a project (`claude`, `codex`, `antigravity` or `opencode`, default `claude`), optionally with model, effort, permission mode, name, a new branch in its own worktree and a first message; returns its id once the agent is ready, for `read_chat` and `send_message` |
| `create_project` | read and control | Creates a project folder: empty, with `git init`, or cloned from an `https://`, `ssh://` or `git@host:path` URL |

Agents are addressed by id or by project name. `answer_question` needs the hash from `pending_questions` and fails if the question changed in between. Multiple choice questions and questions that need typed text are answered in the app. The tools ask the assistant to read back every message, answer and start (project, kind, first message) and to wait for your yes before it acts.

`start_agent` starts the agent like *New agent* in the app (the same code path): in the project folder or a new worktree, with the default model and effort for agents unless given, Claude in the app's default mode `auto`. Only kinds set up on the server work; an unknown project, kind, model, effort or mode gets an error that lists the valid values. It returns once herdr reports the agent ready for input, so `send_message` works right away. If a step fails, the error names it; a half-started tab is closed again. If the agent is already running and only setting its name or the first message failed, `start_agent` still returns its id, with `warnings` saying what failed. Starting stops at a limit of running agents, chosen in the settings (10, 20 or 30, default 20).

Under *Settings > Features > Remote control (MCP)* you choose *Off*, *Read only* (the default) or *Read and control*. Every message, answer and start this way shows up in the activity. Write actions are limited to 30 in 10 minutes.

## Setup with Cloudflare Access

Everything is in the app under *Settings > Features > Remote control (MCP)*: the steps below with the redirect addresses to copy, the fields for address and AUD tag, a check button and the level. The installer asks for the same when you choose Cloudflare Access (it can also be left for later).

1. **Second host name** on your tunnel, e.g. `herdr-mcp.example.com`, pointing to the same app address as the app itself (e.g. `http://127.0.0.1:7683`).
2. **Access application** for that host name (self-hosted), with the same identity provider and the same allowed e-mail address as the app. In *Advanced settings* turn on **Managed OAuth** and allow dynamic client registration for the redirect addresses of your client, for Claude `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`. Over the API this is `oauth_configuration` with `enabled`, `dynamic_client_registration.enabled` and `allowed_uris`.
3. **In the app:** enter the address (`https://herdr-mcp.example.com`, `/mcp` is added) and the AUD tag of the new Access application, save, then *Check*. The check calls the address from the server without a token and expects Access to answer with OAuth metadata that names your Access team and allows client registration. No restart needed.
4. **Connector:** in Claude under *Settings > Connectors*, add a custom connector with `https://herdr-mcp.example.com/mcp`. Leave client id and secret empty. Claude opens the Access login once.

Instead of the settings, `HERDR_APP_MCP_AUD` (or `HERDR_APP_MCP_AUD_FILE`) and `HERDR_APP_MCP_URL` can be set in the environment (the installer does this); entries made in the app take precedence.

By hand: `curl -i -X POST -H 'content-type: application/json' https://herdr-mcp.example.com/mcp` answers `401` with a `WWW-Authenticate` header that points to the Access metadata. With Managed OAuth, Access answers API clients this way instead of redirecting to the login page.

## Security

- The endpoint only exists with Cloudflare Access and its own AUD tag. Tokens of the app's own Access application are not accepted there, and the other way round.
- The e-mail addresses allowed in are the same as for the app (`HERDR_APP_EMAIL`).
- Requests with an `Origin` header from other pages are refused (`HERDR_APP_MCP_ORIGINS`), POST bodies must be JSON.
- The agents on your machine do not get this endpoint. Their own MCP server (`bin/herdr-mcp.ts`) has no tools to answer questions or approvals.
- Anyone who can use the connector can steer your agents. Keep *Read only* unless you need more.
