# Remote control (MCP)

[← README](../README.md)

The app can offer an MCP endpoint, `/mcp`, so that an assistant outside your network can see and steer your agents. A typical use is a custom connector in Claude (web, desktop, mobile apps, voice mode): "Who is waiting for me?", "What did the shop agent answer?", "Tell the blog agent to run the tests", "Start a Codex agent in the shop project", "Where did we talk about the Cloudflare tunnel?".

It is off unless you set it up, and it needs Cloudflare Access. Access acts as the OAuth server (Managed OAuth); the app only checks the Access token of a second Access application. Your normal sign-in stays as it is.

## Tools

| Tool | Level | What it does |
|---|---|---|
| `list_agents` | read | Agents with project, kind, status and whether they wait for you |
| `read_chat` | read | Latest messages between you and one agent |
| `list_projects` | read | Projects where an agent can be started (the same list as *New agent* in the app), with path, number of running agents and whether it is a git repository. Git worktrees of a project (also folders full of them, such as `BB-wt`, and `<project>-wt`) are listed under it with their branch. Archived projects are hidden unless `include_archived` is true |
| `agent_summary` | read | The result of one agent in 3 to 5 short lines, good to read aloud: task, what was done, what is open, pull request link (see below) |
| `agent_diff` | read | What an agent changed in the git folder it works in: branch, ahead/behind, uncommitted files with line counts, commits of its branch against the main branch, the open pull request with checks, and a shortened patch |
| `usage` | read | Tokens and cost per agent, project or everything in a period (see below) |
| `agent_options` | read | What `start_agent` accepts per kind: models with effort levels, permission modes, defaults, whether a title works |
| `search` | read | Searches project names and paths, the chats of all agents (also ended ones) and file contents in the projects folder; ranked results with snippets, filters and pages (see below) |
| `wait_for_agent` | read | Waits until an agent has finished or asks a question (at most `timeout_seconds`, default 180, up to 300), then returns its latest messages and the open question; after the time limit it returns the current state. Answers as SSE with a sign of life every 10 s, so Cloudflare does not cut the long request; clients without SSE wait at most 90 s |
| `get_usage` | read | Subscription usage per kind (Claude, Codex): percent used of the 5-hour window and the weekly limit, with reset time; the same figures as in the app |
| `pending_questions` | read | Open questions and approvals with their options and a hash |
| `send_message` | read and control | Sends a message to an agent: queued while it works (`mode` `queue`, default), or right away after interrupting its current step (`force`), or as an emergency stop without a new message (`cancel`); see below |
| `answer_question` | read and control | Answers a pending question or approval with one of its options |
| `start_agent` | read and control | Starts a new agent in a project (`claude`, `codex`, `antigravity` or `opencode`, default `claude`), optionally with model, effort, permission mode, name, a new branch in its own worktree and a first message; returns its id once the agent is ready, for `read_chat` and `send_message` |
| `create_project` | read and control | Creates a project folder: empty, with `git init`, or cloned from an `https://`, `ssh://` or `git@host:path` URL |
| `archive_project` | read and control | Archives a project: hidden in `list_projects` and the project menus of the app, still searchable and usable with `start_agent`. Only a mark in the app's state folder; the project folder is not moved, renamed or deleted |
| `unarchive_project` | read and control | Takes a project out of the archive |

Agents are addressed by id or by project name. `answer_question` needs the hash from `pending_questions` and fails if the question changed in between. Multiple choice questions and questions that need typed text are answered in the app. The tools ask the assistant to read back every message, answer and start (project, kind, first message) and to wait for your yes before it acts; for `force` and `cancel` also that the agent will be interrupted. Asking it yourself to stop or interrupt a certain agent counts as that yes.

`send_message` has three modes:

- **`queue`** (default, as before): if the agent works, the message waits in the app's queue and goes out when the agent has finished its turn.
- **`force`**: for urgent corrections. The app interrupts the current step like the *Stop* button (Esc; opencode needs it twice), waits until herdr reports the agent idle, and sends the message as its next input. Messages already in the queue stay and follow when the agent is free again, unless `drop_queued` is `true`.
- **`cancel`**: emergency stop. The app interrupts the current step; `text` is optional and is sent after the stop. Queued messages are dropped by default (`drop_queued` defaults to `true` here), because otherwise the next queued message would start the agent again right after the stop. With `drop_queued: false` they stay, and the next one goes out right away. On an idle agent, `cancel` with `drop_queued` only clears the queue.

The result of `force` and `cancel` is JSON with `result` (`sent`: the agent was not working, nothing interrupted; `interrupted_and_sent`; `cancelled`; `nothing_to_cancel`; `duplicate`: the same text a moment ago, not sent twice), `interrupted`, `dropped_queued` with the dropped texts, `queued_remaining` and a `note`. While it runs, the queue of that agent is held, so no queued message slips in between the interrupt and the new message. If Claude puts the interrupted message back into its input field (it does when interrupted before its first answer), the app clears it, so it does not mix with the new message (`cleared_input`). `force` and `cancel` fail instead of queuing if the agent waits for an answer to a question or approval (answer it first), if it no longer exists, or if it still works 10 s after the Esc. The *Stop* button in the app uses the same interrupt on the server.

`start_agent` starts the agent like *New agent* in the app (the same code path): in the project folder or a new worktree, with the default model and effort for agents unless given, Claude in the app's default mode `auto`. Only kinds set up on the server work; an unknown project, kind, model, effort or mode gets an error that lists the valid values. It returns once herdr reports the agent ready for input, so `send_message` works right away. If a step fails, the error names it; a half-started tab is closed again. If the agent is already running and only setting its name or the first message failed, `start_agent` still returns its id, with `warnings` saying what failed. Starting stops at a limit of running agents, chosen in the settings (10, 20 or 30, default 20).

### Summary, diff and usage

- **`agent_summary`** asks a small model (Haiku with Claude, else the background AI set in the app) with only the task and the latest replies, and keeps the result in memory until the chat, the status or the pull request changes; asking again costs nothing. Without background AI, or if the call fails, it returns an excerpt instead: the task, the latest request, the first sentences of the last reply and the pull request link.
- **`agent_diff`** works in the folder where the agent works (its worktree, like *Git* in the app). It does not fetch, so the main branch is the local state (`origin/HEAD`, else `origin/main`, `origin/master`, `main`, `master`). The patch shows uncommitted changes, or the branch if everything is committed; at most 50 lines per file and 200 lines (8000 characters) in all, the rest is named. Files that look like keys or secrets (`.env`, `*.key`, `id_rsa*`, `*secret*`, ...) are listed without content.
- **`usage`** counts Claude from the session logs (all sessions with subagents; cost at API list prices, which a subscription does not bill) and Codex from the logs of running agents (tokens only). Antigravity and opencode are not counted. Filters: `agent` (its current session), `project` (worktrees count to their project), `since` and `until` (same formats as in search); default is the whole session for an agent, else the last 7 days.

### Search

`search` answers questions like "where did I discuss X" or "which file sets Y" without starting an agent.

- **Query:** words, or a phrase in double quotes. All words must occur in the same chat message or the same file (in any line); case does not matter, the text is matched literally (no regular expressions).
- **What it searches** (`scope`, default `all`): `projects` (name and path), `chats` (your messages and the agents' answers in Claude Code, Codex, Antigravity and opencode, running and ended; tool calls and their output are not part of it), `files` (contents of text files in the projects folder).
- **Filters:** `project`, `agent` (a running agent: only its chat), `kind`, `since` and `until` (a date like `2026-12-01`, a time like `2026-12-01T14:00`, or `24h`, `7d`, `2w`, `today`, `yesterday`; for chats the time of the message, for files the last change), `file_type` (extensions, e.g. `ts,md`). `agent` and `kind` narrow `all` to chats, `file_type` to files.
- **Ranking:** best first: all words as whole words or as the phrase, more matches, file name or project name matching, recent activity, a running agent. Each result has up to three snippets with the matches marked as `**match**`; for files with line number and the line before and after.
- **Pages:** `limit` (1 to 50, default 10) and `offset`; the result has `total` and `next_offset`. Results are kept for a minute, so further pages are quick.
- **Limits and safety:** read only. Only the projects folder (`HERDR_APP_PROJECTS`, default `~/src`); chats only if their working folder lies in it; symbolic links are not followed. Never searched: `node_modules`, `.git`, hidden files and folders (such as `.env`), files ignored by `.gitignore`, binary files, files over 1 MB, lock and minified files, and files that look like keys or secrets (`*.pem`, `*.key`, `id_rsa*`, `*secret*`, `*credential*`, ...). Searches run with ripgrep with a time and size limit; if one is hit, `notes` says so.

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
