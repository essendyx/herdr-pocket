# Remote control (MCP)

[← README](../README.md)

The app can offer an MCP endpoint, `/mcp`, so that an assistant outside your network can see and steer your agents. A typical use is a custom connector in Claude (web, desktop, mobile apps, voice mode): "Who is waiting for me?", "What did the shop agent answer?", "Tell the blog agent to run the tests", "Start a Codex agent in the shop project", "Where did we talk about the Cloudflare tunnel?".

It is off unless you set it up. Sign-in for the endpoint comes from one of two places:

- **Cloudflare Access** (set up in the app): Access acts as the OAuth server (Managed OAuth); the app only checks the Access token of a second Access application. See [Setup with Cloudflare Access](#setup-with-cloudflare-access).
- **Your own OAuth 2.1 / OpenID Connect server such as Keycloak** (set up in the environment only): the app is the resource server of the [MCP authorization spec](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), checks the bearer tokens against the server's keys and grants tools by scope. See [Setup with Keycloak (OIDC)](#setup-with-keycloak-oidc).

Your normal sign-in to the app stays as it is in both cases, and so do the agents' own local MCP server and everything else on the machine.

## Tools

| Tool | Level | What it does |
|---|---|---|
| `list_agents` | read | Agents with project, kind, status, whether they wait for you how many messages wait in the app's queue (`queued`) and `started_via: "mcp"` for agents started with `start_agent`; per agent `model`, `model_id` (exact model, e.g. `claude-opus-5-5`, from the running session) and `effort`; `cost_limit` with limit, usage and `reached` if the agent has a cost limit |
| `read_chat` | read | Latest messages between you and one agent |
| `list_projects` | read | Projects where an agent can be started (the same list as *New agent* in the app), with path, number of running agents and whether it is a git repository. Git worktrees of a project (also folders full of them, such as `BB-wt`, and `<project>-wt`) are listed under it with their branch. Archived projects are hidden unless `include_archived` is true |
| `agent_summary` | read | The result of one agent in 3 to 5 short lines, good to read aloud: task, what was done, what is open, pull request link (see below) |
| `agent_diff` | read | What an agent changed in the git folder it works in: branch, ahead/behind, uncommitted files with line counts, commits of its branch against the main branch, the open pull request with checks, and a shortened patch |
| `usage` | read | Tokens and cost per agent, project or everything in a period (see below) |
| `agent_options` | read | What `start_agent` accepts per kind: models with effort levels and exact `model_id`, permission modes, defaults (a default effort the user set in the app is marked `default_effort_source: app_setting`), whether a title works |
| `search` | read | Searches project names and paths, the chats of all agents (also ended ones) and file contents in the projects folder; ranked results with snippets, filters and pages (see below) |
| `wait_for_agent` | read | Waits until an agent has finished or asks a question (at most `timeout_seconds`, default 180, up to 300), then returns its latest messages and the open question; after the time limit it returns the current state. Answers as SSE with a sign of life every 10 s, so Cloudflare does not cut the long request; clients without SSE wait at most 90 s |
| `get_usage` | read | Subscription usage per kind (Claude, Codex): percent used of the 5-hour window and the weekly limit, with reset time; the same figures as in the app |
| `pr_status` | read | Pull requests from GitHub for one project, the project of one agent or all projects: open ones with CI state, failed checks, merge conflicts, auto-merge, labels and the next step; ones merged since a time (default 24 h) with the release that contains them; and the latest run of each workflow on the main branch (CI, image, release, deployment), so you can tell what is live. Needs `gh` on the server |
| `list_scheduled` | read | Agent starts and messages that wait for a pull request to be merged (`after_pr`), with the pull request and how long they wait |
| `daily_overview` | read | One day at a glance (`date`: today, yesterday or a date): agents started (also those ended since), finished (reported done or ended), stuck (waiting for you, or working without any change, as the hang watchdog sees it), working now, and the cost of the day (Claude at API list prices per project, Codex tokens). Start times come from when the app first saw an agent (`agent-starts.json` in the state folder) |
| `list_schedules` | read | The timed schedules of the app (*Jobs*): name, project or folder, status (active, paused, running), cron and when in words, next run, kind, model, delivery and the last run with its result, duration, cost and the start of its report. With `id`: one schedule with its full task and its latest runs (see below) |
| `pending_questions` | read | Open questions and approvals with their options and a hash |
| `list_settings` | read | All settings of the app by section: key, description, type, current value, allowed values or range, default and whether it can be changed here; secrets only as set or not set (see below) |
| `get_setting` | read | One setting by key (e.g. `notifications.done`) or a whole section, with long texts in full |
| `list_agent_mcp_servers` | read | The MCP servers the agents on the server can use, per agent kind, globally and per project: name, type, URL or command, scope, source, enabled or what disables it; `check` also tests them. Never with secrets (see below) |
| `send_message` | read and control | Sends a message to an agent: queued while it works (`mode` `queue`, default), or right away after interrupting its current step (`force`), or as an emergency stop without a new message (`cancel`); see below |
| `merge_queued_messages` | read and control | Merges the messages waiting in an agent's queue into one, in two steps: `draft` holds the queue and returns a draft, `apply` replaces the originals after your yes, `cancel` leaves everything as it was (see below) |
| `answer_question` | read and control | Answers a pending question or approval with one of its options |
| `start_agent` | read and control | Starts a new agent in a project (`claude`, `codex`, `antigravity` or `opencode`, default `claude`), optionally with model, effort, permission mode, name, a new branch in its own worktree, a cost limit (`cost_limit_usd`, claude only, `0` = none, default from the setting `agents.cost_limit_usd`) and a first message; returns its id once the agent is ready, for `read_chat` and `send_message` |
| `stop_agent` | read and control | Ends an agent cleanly like *End agent* in the app (`/exit`, then its window closes; the session stays on disk). With `archive` it stays in the app's list of ended agents, marked archived, and can be resumed there; without it is not listed. Refuses while the agent works or waits for an answer unless `force` (interrupts first) |
| `close_finished_agents` | read and control | Cleans up: ends all finished agents at once and archives them (as `stop_agent` with `archive`), so they stay resumable in the app's list of ended agents. Finished means reported done (with `include_idle` also idle), quiet for `min_idle_minutes` (default 5) and nothing queued; agents that work, wait for you or have queued messages are never touched. `dry_run` lists what would go and why the rest stays; filters `project` and `only_started_via_mcp`. The app can do the same on its own: *Settings, Remote control, End finished agents automatically* after 1 to 24 hours of quiet, for agents started via remote control or all (stored in `mcp.json`) |
| `rebase_agent` | read and control | Tells an agent on its own branch to rebase onto the current main branch (or `base`): fetch, rebase, resolve conflicts itself, repair tests, push with `--force-with-lease` if the branch was pushed, then report; queued like `send_message` while the agent works, refused while it waits for an answer, on the main branch itself or outside a git repository. `note` adds an instruction |
| `merge_pr` | read and control | Merges an open pull request (URL, `owner/repo#12`, or `#12` with `project` or `agent`), but only if its CI is green (at least one check, every check passed, none running), it has no merge conflicts and GitHub reports it ready to merge (`CLEAN`); otherwise nothing happens and the result says why (see below). Needs `gh` on the server |
| `cancel_scheduled` | read and control | Drops a scheduled start or message before its pull request is merged |
| `set_autonomous` | read and control | Switches autonomous mode of a running agent `on` or off, like the switch *Autonomous* in the app. On: the agent is told to carry its task through to a merged pull request (auto-merge, fix CI failures and conflicts itself, check that it is live) and to end itself, and the app ends it once the pull request is merged; only in a git repository. Off: the agent is told to work normally again and ask, and the app no longer ends it. Queued like `send_message` while the agent works or waits for an answer; `list_agents` shows `autonomous: true` |
| `watch_agent` | read and control | Sends you a push notification with a short summary (from `agent_summary`: what was done, what is open, pull request link) the next time the agent has finished or waits for you (then with the question and answer buttons, like an approval); also when notifications for finished agents are off. One notification, then the watch ends. `start_agent` and `send_message` (`queue`, `force`) do the same with `notify: true`. During quiet hours it only stays silent if quiet hours also silence approvals |
| `create_project` | read and control | Creates a project folder: empty, with `git init`, or cloned from an `https://`, `ssh://` or `git@host:path` URL |
| `archive_project` | read and control | Archives a project: hidden in `list_projects` and the project menus of the app, still searchable and usable with `start_agent`. Only a mark in the app's state folder; the project folder is not moved, renamed or deleted |
| `unarchive_project` | read and control | Takes a project out of the archive |
| `create_schedule` | read and control | Creates a timed schedule like *New job* in the app: name, project (or absolute folder), task, cron, optionally kind, model, effort, Telegram, Telegram group, e-mail and `enabled` |
| `update_schedule` | read and control | Changes the given fields of a schedule, the rest stays |
| `pause_schedule`, `resume_schedule` | read and control | Switches a schedule off and on (the switch on the job card in the app); a run in progress continues |
| `delete_schedule` | read and control | Deletes a schedule for good |
| `run_schedule_now` | read and control | Runs a schedule once right away, like *Run now* in the app, also when it is paused |
| `set_settings` | read and control | Changes one or more settings (`key: value`, `null` for the default), checked and saved like in the app; `dry_run` shows the changes first. Not for secrets or the remote control's own access (see below) |
| `set_agent_mcp_server` | read and control | **Security-relevant.** Enables or disables one MCP server for one kind of agent, globally or in one project; `dry_run` only checks (see below) |
| `add_agent_mcp_server` | read and control | **Security-relevant.** Adds an MCP server (URL or local command) for the chosen agent kinds, without secrets; `dry_run` only checks (see below) |

Agents are addressed by id or by project name. `answer_question` needs the hash from `pending_questions` and fails if the question changed in between. Multiple choice questions and questions that need typed text are answered in the app. The tools ask the assistant to read back every message, answer and start (project, kind, first message) and to wait for your yes before it acts; for `force` and `cancel` also that the agent will be interrupted. Asking it yourself to stop or interrupt a certain agent counts as that yes.

`send_message` has three modes:

- **`queue`** (default, as before): if the agent works, the message waits in the app's queue and goes out when the agent has finished its turn.
- **`force`**: for urgent corrections. The app interrupts the current step like the *Stop* button (Esc; opencode needs it twice), waits until herdr reports the agent idle, and sends the message as its next input. Messages already in the queue stay and follow when the agent is free again, unless `drop_queued` is `true`.
- **`cancel`**: emergency stop. The app interrupts the current step; `text` is optional and is sent after the stop. Queued messages are dropped by default (`drop_queued` defaults to `true` here), because otherwise the next queued message would start the agent again right after the stop. With `drop_queued: false` they stay, and the next one goes out right away. On an idle agent, `cancel` with `drop_queued` only clears the queue.

The result of `force` and `cancel` is JSON with `result` (`sent`: the agent was not working, nothing interrupted; `interrupted_and_sent`; `cancelled`; `nothing_to_cancel`; `duplicate`: the same text a moment ago, not sent twice), `interrupted`, `dropped_queued` with the dropped texts, `queued_remaining` and a `note`. While it runs, the queue of that agent is held, so no queued message slips in between the interrupt and the new message. If Claude puts the interrupted message back into its input field (it does when interrupted before its first answer), the app clears it, so it does not mix with the new message (`cleared_input`). `force` and `cancel` fail instead of queuing if the agent waits for an answer to a question or approval (answer it first), if it no longer exists, or if it still works 10 s after the Esc. The *Stop* button in the app uses the same interrupt on the server.

**Merging queued messages:** `merge_queued_messages` does the same as *Merge messages* in the app. `action: "draft"` (default) holds the queue of that agent, a reply in progress runs to its end, and a small model (default) or the one given with `kind` and `model` writes one message; where the originals contradict each other, the later one wins. The result has the originals, the `draft`, a `merge_id`, `held_until` and `missing_refs` (links and paths the draft lacks). `apply` with the `merge_id` replaces the originals with the draft or with your own `text`, `cancel` frees the queue unchanged; so does an error or a model that takes longer than 85 seconds. There is no window that could keep the hold alive, so it ends by itself after 5 minutes and the originals are delivered; `apply` still works after that as long as all originals are waiting, otherwise it changes nothing and says so. Calling `draft` again makes a new draft with a new `merge_id` and includes messages that arrived meanwhile. `force` and `cancel` of `send_message` are not held back.

`start_agent` starts the agent like *New agent* in the app (the same code path): in the project folder or a new worktree, with the default model and effort for agents unless given, Claude in the app's default mode `auto`. Only kinds set up on the server work; an unknown project, kind, model, effort or mode gets an error that lists the valid values. It returns once herdr reports the agent ready for input, so `send_message` works right away. If a step fails, the error names it; a half-started tab is closed again. If the agent is already running and only setting its name or the first message failed, `start_agent` still returns its id, with `warnings` saying what failed. Starting stops at a limit of running agents, chosen in the settings (10, 20 or 30, default 20).

**Autonomous start:** `start_agent` with `autonomous: true` (needs `prompt` and a git project) appends instructions to the task: work without asking, commit on its own branch, open a pull request with auto-merge (rules of the repository such as `AGENTS.md` take precedence), wait for the CI, fix failures and conflicts itself until the pull request is merged, check that the workflows after the merge are green, then summarize and end itself with the tool `end_session` of the local MCP server `herdr`. Without `branch` the agent gets its own new worktree branch `auto/<first words>-<time>`; Claude runs in mode `auto`. `end_session` closes the agent once its current turn is over, keeps it archived in the list of ended agents and sends its summary to your phone (instead of the usual *done* notification). If an autonomous agent never calls it, the app ends it itself once its pull request is merged and it has been quiet for 15 minutes. If it needs you, it does not end itself; the usual notification for questions applies.

**Merging a pull request:** `merge_pr` reads the pull request with `gh pr view` and refuses with a reason (`merged: false`, `reason`, for red CI also `failed_checks`) when it is closed, a draft, has merge conflicts, has no CI checks, a failed, running or only skipped check, needs or rejects a review, is behind a base branch that must be up to date, is blocked by the branch rules (for example a required check that has not started yet) or GitHub is still checking it. It never uses `--admin`, so branch rules and required checks are never bypassed, and it merges with `--match-head-commit`, so exactly the checked state goes in. The method follows the repository: the method of the pull request's auto-merge if it has one, else squash (as the agents set auto-merge), else what the repository allows; `method` (`squash`, `merge`, `rebase`) overrides it. The result has `merged`, `commit` (the merge commit), `merged_at`, `method` and `release`: whether the repository has a release workflow, which version bump the labels `release:minor`/`release:major` ask for (else patch), the latest release and a hint to check with `pr_status` when it is live. An already merged pull request returns `merged: true` with `already_merged`. Each merge appears in the activity.

**Waiting for a pull request:** `start_agent` and `send_message` (mode `queue`) take `after_pr`: a pull request URL, `owner/repo#12`, or `#12` for the repository of the project or agent. If the pull request is still open, nothing happens now: the start or the message is kept in the app's state folder (`mcp-after.json`, at most 30) and the app asks GitHub every minute (`gh pr view`). Once it is merged, the agent is started or the message is sent, and you get a push notification. If it is closed without merge, if the agent has ended in between, or if it waits longer than 7 days, the action is dropped, also with a push notification. A pull request that is already merged runs the action right away; a closed or unreadable one is an error. `list_scheduled` shows what waits, `cancel_scheduled` drops it. Needs `gh` on the server.

### Timed schedules

The `*_schedule*` tools work on the same jobs as *Jobs* in the app (state folder `jobs.json`, runs in `job-runs/`), not on the actions waiting for a pull request (`list_scheduled`). They go through the same code as the app, so the checks are the same: the folder must exist, cron has five fields (minute, hour, day of month, month, weekday) in the server's local time, model and effort must be in the catalog of the chosen kind, e-mail addresses and the Telegram group must be valid. Creating and running need a kind of agent that can run jobs (Claude Code, Codex, Antigravity or opencode), like in the app. Schedules are addressed by id or by a unique name; a project name from `list_projects` becomes the folder in the projects directory, an absolute path is taken as it is.

Times come back in local time with the offset (`2026-12-15T07:00:00+01:00`) and `time_zone`, so "daily at 7" is `0 7 * * *`. The result of a run is `ok`, `failed` or `nothing_to_report` (the agent answered `KEINE_MELDUNG`, nothing was delivered). `run_schedule_now` starts the run in the background and returns at once; the result is delivered like a scheduled run, and `list_schedules` with the id shows it as `last_run`. Every change is listed in the app's activity log and counts towards the limit of write actions; the jobs screen of an open app updates right away. Before creating, changing, pausing, deleting or running, the assistant is asked to tell you what it will do and wait for your yes.

### Settings

`list_settings`, `get_setting` and `set_settings` cover the settings of the app (*Settings* in the app): 106 values, 87 of them changeable here, in these sections: `notifications` (push, quiet hours, daily review), `general` (name, language, summary above the list), `display` (clock, date format, theme, what the agent list shows), `agents` (sleep, hang and budget warnings, cost limit, folder trust, handover through Recollect), `models` (default AI and model per area including summaries, favourites), `features` (agent kinds, Telegram, mail, search, GitHub, browser, tips, Codex full access, answer buttons, usage status line, pull request watcher), `ai` (background AI), `mail` (SMTP), `voice_input`, `voice_output`, `telegram` (default group), `remote_control` (agent limit, ending finished agents, largest file for `search`), `storage` (old attachments, nightly cleanup of worktrees and branches), `browser` (closing unused tabs) and `prompts` (status check, improving texts). The section `server` shows values from the server environment (origin, sign-in, folders, Docker, commit), read only.

- **Reading** (`list_settings`, optionally one `section`; `get_setting` with a key such as `notifications.done` or a section name): per setting its key, description, type, current value, allowed values or range, default, and `writable: false` with the reason where it cannot be changed. Long prompts are shortened in the list and shown in full by `get_setting`.
- **Secrets are never shown:** API keys, the SMTP password and the Telegram bot token only appear as `set`, `not set` or `set (from the server environment)`, never in full or in part. They can only be entered in the app.
- **Changing** (`set_settings`, level *Read and control*, OIDC scope `alfred:write`): `settings` takes one or more `key: value` pairs; `null` resets a setting to its default (for prompts: the built-in prompt). With `dry_run: true` nothing is saved and the result lists what would change (`would_change` with old and new value, plus `notes`). Values are checked first (type, allowed values, range, length), then saved through the same requests as the app's settings page, so the app checks them again and the side effects are the same (for example switching an agent kind on or off updates the agents' configuration). Settings of one section are saved together; if a section fails, the others still apply and `failed` names it with the reason. The result shows the values as the app stored them.
- **Not changeable here:** secrets, and the access level, address and sign-in of the remote control itself, so a client can neither lock itself out nor raise its own access or redirect it. Security relevant settings such as `agents.auto_trust` and `features.codex_full_access` can be changed; their description says so, and the assistant is asked to mention it.
- **Stored keys stay with their address:** changing the address of the background AI (`ai.base_url`), the voice services or the mail server (`mail.host`) removes the stored key or password, which then has to be entered again in the app; otherwise it would go to the new address. If the key comes from the server environment (`HERDR_APP_AI_KEY`, `HERDR_APP_SMTP_PASS`), such a change is refused.
- Before saving, the assistant is asked to tell you every change (setting, old and new value) and wait for your yes. Every saved change appears in the activity (*Einstellungen geändert*) and counts towards the limit of write actions.

### MCP servers of the agents

These tools are about the MCP servers that Claude Code, Codex, Antigravity and opencode use on your server, not about the tools of this connector. In the app: *Settings > Connections > MCP servers for the agents > All MCP servers of the agents*.

- **Reading** (`list_agent_mcp_servers`, optionally `agent_kind`, `project`, `name`, `check`): without `project` the global servers and, under `projects`, what differs per project; with `project` everything an agent sees in that folder. `source` is `app` (managed in the app), `user` (the agent's own entry), `local` (Claude Code, this project only), `file` (config file in the project), `plugin`, `connector` (claude.ai connector) or `herdr` (the app's own server). To find out whether a server is set up, ask with `name`, for example `{"agent_kind": "claude", "name": "higgsfield", "check": true}`.
- **Status** (`check: true`, up to a minute): servers managed in the app are tested with `initialize` and `tools/list`; for all others of Claude Code the app reads `claude mcp list`, for Codex only a missing sign-in. Own entries of opencode and Antigravity stay `not_checked`. Servers from project files are only contacted if Claude Code already approved them.
- **Switching** (`set_agent_mcp_server`): servers managed in the app follow their tick box; everything else uses the agent's own switch, so the entry and its secrets stay:

  | Agent | Global | Project |
  |---|---|---|
  | Claude Code | `deniedMcpServers` in `~/.claude/settings.json` | `deniedMcpServers` in `.claude/settings.local.json` |
  | Codex | `enabled` in `~/.codex/config.toml` | `enabled` in `.codex/config.toml` (trusted projects only) |
  | opencode | `enabled` in `opencode.json` | `enabled` in the project's `opencode.json` |
  | Antigravity | `disabled` in `mcp_config.json` | not possible |

  A server managed in the app that is off globally can be enabled for one project; the project then gets an entry that points to the app's bridge, without a token. Project files can show up in `git status`, and worktrees are folders of their own. A server that is off globally for Claude Code cannot be enabled in a project. Servers from a project's `.mcp.json` are approved in Claude Code itself, and `herdr` cannot be switched off. Files with comments (JSONC) are never rewritten.
- **Adding** (`add_agent_mcp_server`): `url` or `command` with `args`, and `agent_kinds`. Tokens, headers and environment variables are not accepted, and neither are URLs or arguments that look like they contain a key; enter those in the app. A local command runs on the server with your rights whenever an agent starts, so read it before you say yes. Changing and deleting servers is done in the app.

Both changing tools count towards the limit of write actions and appear in the app's activity log. Running agents see changes after their next start.

### Summary, diff and usage

- **`agent_summary`** asks the model chosen under *Settings > Models > Summaries* (without a choice a small one, Haiku with Claude) with only the task and the latest replies, and keeps the result in memory until the chat, the status or the pull request changes; asking again costs nothing. Without background AI, or if the call fails, it returns an excerpt instead: the task, the latest request, the first sentences of the last reply and the pull request link.
- **`agent_diff`** works in the folder where the agent works (its worktree, like *Git* in the app). It does not fetch, so the main branch is the local state (`origin/HEAD`, else `origin/main`, `origin/master`, `main`, `master`). The patch shows uncommitted changes, or the branch if everything is committed; at most 50 lines per file and 200 lines (8000 characters) in all, the rest is named. Files that look like keys or secrets (`.env`, `*.key`, `id_rsa*`, `*secret*`, ...) are listed without content.
- **`usage`** counts Claude from the session logs (all sessions with subagents; cost at API list prices, which a subscription does not bill) and Codex from the logs of running agents (tokens only). Antigravity and opencode are not counted. Filters: `agent` (its current session), `project` (worktrees count to their project), `since` and `until` (same formats as in search); default is the whole session for an agent, else the last 7 days.

### Search

`search` answers questions like "where did I discuss X" or "which file sets Y" without starting an agent.

- **Query:** words, or a phrase in double quotes. All words must occur in the same chat message or the same file (in any line); case does not matter, the text is matched literally (no regular expressions).
- **What it searches** (`scope`, default `all`): `projects` (name and path), `chats` (your messages and the agents' answers in Claude Code, Codex, Antigravity and opencode, running and ended; tool calls and their output are not part of it), `files` (contents of text files in the projects folder).
- **Filters:** `project`, `agent` (a running agent: only its chat), `kind`, `since` and `until` (a date like `2026-12-01`, a time like `2026-12-01T14:00`, or `24h`, `7d`, `2w`, `today`, `yesterday`; for chats the time of the message, for files the last change), `file_type` (extensions, e.g. `ts,md`). `agent` and `kind` narrow `all` to chats, `file_type` to files.
- **Ranking:** best first: all words as whole words or as the phrase, more matches, file name or project name matching, recent activity, a running agent. Each result has up to three snippets with the matches marked as `**match**`; for files with line number and the line before and after.
- **Pages:** `limit` (1 to 50, default 10) and `offset`; the result has `total` and `next_offset`. Results are kept for a minute, so further pages are quick.
- **Limits and safety:** read only. Only the projects folder (`HERDR_APP_PROJECTS`, default `~/src`); chats only if their working folder lies in it; symbolic links are not followed. Never searched: `node_modules`, `.git`, hidden files and folders (such as `.env`), files ignored by `.gitignore`, binary files, files over the size limit (10 MB by default; 1, 5, 10, 20 or 50 MB under *Settings > Connections > Remote control* or with `set_settings` and `remote_control.search_max_file_mb`), lock and minified files, and files that look like keys or secrets (`*.pem`, `*.key`, `id_rsa*`, `*secret*`, `*credential*`, ...). Searches run with ripgrep with a time and size limit; if one is hit, `notes` says so. Output is read as a stream; matching lines over 4 MB (such as a data dump in one line) are skipped, and `notes` names the files.

### No browser tools

The remote endpoint has no `browser_*` tools and no browser setting. Remote clients reach the browser on the server only through a separate MCP gateway, not through `/mcp`. An old `browser` entry in `mcp.json` is ignored. The browser for the coding agents (their own MCP server `browser`, the app's **Browser** tab) is not affected, see [Agent browser](install.md#agent-browser-optional).

Under *Settings > Connections > Remote control (MCP)* you choose *Off*, *Read only* (the default) or *Read and control*. Every message, answer and start this way shows up in the activity. Write actions are limited to 30 in 10 minutes.

## Setup with Cloudflare Access

Everything is in the app under *Settings > Connections > Remote control (MCP)*: the steps below with the redirect addresses to copy, the fields for address and AUD tag, a check button and the level. The installer asks for the same when you choose Cloudflare Access (it can also be left for later).

1. **Second host name** on your tunnel, e.g. `herdr-mcp.example.com`, pointing to the same app address as the app itself (e.g. `http://127.0.0.1:7683`).
2. **Access application** for that host name (self-hosted), with the same identity provider and the same allowed e-mail address as the app. In *Advanced settings* turn on **Managed OAuth** and allow dynamic client registration for the redirect addresses of your client, for Claude `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`. Over the API this is `oauth_configuration` with `enabled`, `dynamic_client_registration.enabled` and `allowed_uris`.
3. **In the app:** enter the address (`https://herdr-mcp.example.com`, `/mcp` is added) and the AUD tag of the new Access application, save, then *Check*. The check calls the address from the server without a token and expects Access to answer with OAuth metadata that names your Access team and allows client registration. No restart needed.
4. **Connector:** in Claude under *Settings > Connectors*, add a custom connector with `https://herdr-mcp.example.com/mcp`. Leave client id and secret empty. Claude opens the Access login once.

Instead of the settings, `HERDR_APP_MCP_AUD` (or `HERDR_APP_MCP_AUD_FILE`) and `HERDR_APP_MCP_URL` can be set in the environment (the installer does this); entries made in the app take precedence.

By hand: `curl -i -X POST -H 'content-type: application/json' https://herdr-mcp.example.com/mcp` answers `401` with a `WWW-Authenticate` header that points to the Access metadata. With Managed OAuth, Access answers API clients this way instead of redirecting to the login page.

## Setup with Keycloak (OIDC)

The app does not run an authorization server. Keycloak (or another OIDC server with JWT access tokens) signs the user in and issues the tokens; the app publishes where to get them, checks every token and maps its scopes to tools. When `HERDR_APP_MCP_OIDC_ISSUER` is set, this takes the place of the Cloudflare Access variant for `/mcp`, whatever sign-in the app itself uses.

Placeholders used below, replace them with your values:

| Placeholder | Meaning | Example |
|---|---|---|
| `<DOMAIN>` | Your domain on Cloudflare | `example.com` |
| `<KEYCLOAK_HOST>` | Public host name of Keycloak | `auth.example.com` |
| `<KEYCLOAK_URL>` | Public base address of Keycloak | `https://auth.example.com` |
| `<KEYCLOAK_ORIGIN>` | Where the tunnel reaches Keycloak | `http://192.0.2.10:8080` |
| `<REALM>` | Keycloak realm | `alfred` |
| `<MCP_HOST>` | Public host name of the endpoint | `alfred-mcp.example.com` |
| `<APP_ORIGIN>` | Where the tunnel reaches the app | `http://192.0.2.20:7683` |
| `<CLIENT_ID>` | Keycloak client for the connector | `claude-alfred` |
| `<USERNAME>` | Your Keycloak user | `me` |

### Scopes

| Scope | Tools |
|---|---|
| `alfred:read` | Every tool of the level *Read only*: `list_agents`, `read_chat`, `list_projects`, `agent_options`, `search`, `pending_questions`, `list_schedules` and the other reading tools (agent summary, diff, usage, waiting for an agent) |
| `alfred:write` | Every other tool: `start_agent`, `stop_agent`, `send_message`, `answer_question`, `create_project`, the schedule tools (`create_schedule`, `update_schedule`, `pause_schedule`, `resume_schedule`, `delete_schedule`, `run_schedule_now`) and future control tools such as archiving |

A tool counts as `alfred:read` only if it is one of the reading tools; anything new is `alfred:write` until it is added there. The level in the app still applies on top: a token with both scopes gets only reading tools while the app is set to *Read only*, and nothing while it is *Off*.

`tools/list` shows only the tools the token's scopes and the level allow. Calling a tool the level offers but the token lacks the scope for is refused with `403` and `WWW-Authenticate: Bearer error="insufficient_scope", scope="..."` (step-up as in the MCP spec); nothing is run.

### 1. Keycloak: realm

1. **Host name and proxy.** Keycloak must know its public address, because the `iss` claim of every token is built from it and must match `HERDR_APP_MCP_OIDC_ISSUER` exactly. Behind the Cloudflare tunnel: `KC_HOSTNAME=<KEYCLOAK_URL>`, `KC_PROXY_HEADERS=xforwarded`, `KC_HTTP_ENABLED=true`.
2. **Realm:** *Create realm*, name `<REALM>`. Using a realm of its own keeps other users and clients out.
3. *Realm settings > Login:* **User registration off** (otherwise anyone could create an account and use the connector).
4. *Users > Add user:* `<USERNAME>`, *Email verified* on; under *Credentials* set a password (not temporary). Recommended: required action *Configure OTP*.
5. *Realm settings > Sessions:* the connector keeps working only as long as its refresh token is valid. With the defaults (SSO Session Idle 30 minutes, Max 10 hours) you sign in again often. Either raise *SSO Session Idle* and *SSO Session Max* (e.g. 14 and 30 days), or add the client scope `offline_access` to the client in step 3 (refresh tokens then follow *Offline Session Idle*, 30 days by default).

### 2. Keycloak: client scopes with audience

Do this twice, for `alfred:read` and `alfred:write`:

1. *Client scopes > Create client scope:* name `alfred:read` (then `alfred:write`), type *None*, protocol *OpenID Connect*, *Include in token scope* **on**, *Display on consent screen* as you like. Save.
2. Tab *Mappers > Configure a new mapper > Audience:* name `alfred-mcp-audience`, *Included Custom Audience* `https://<MCP_HOST>/mcp` (the value of `HERDR_APP_MCP_OIDC_AUDIENCE`), *Add to access token* **on**, *Add to ID token* off.

The audience mapper puts the endpoint into `aud` of every token that carries one of the scopes. The app refuses tokens without it, so a token Keycloak issued for another application cannot be used here (RFC 8707 audience binding, which Keycloak does not do by itself).

### 3. Keycloak: client for the connector

1. *Clients > Create client:* type *OpenID Connect*, client ID `<CLIENT_ID>`.
2. *Capability config:* *Client authentication* **on** (confidential client), *Authorization* off, flows: only *Standard flow* (turn off *Direct access grants*).
3. *Login settings:* *Valid redirect URIs* `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback` (for other clients their callback addresses). *Web origins* empty.
4. Tab *Advanced > Advanced settings:* *Proof Key for Code Exchange Code Challenge Method* `S256`.
5. Tab *Client scopes > Add client scope:* `alfred:read` and `alfred:write` as **Default** (always in the token). For a read-only connector add only `alfred:read`. Optional: `offline_access` as Default, see step 1.5.
6. Tab *Credentials:* copy the client secret (for the connector, never into the repo or the app's environment).

Dynamic client registration is not needed: the connector gets the fixed client ID and secret. Keycloak's anonymous registration would need its own *Client registration policies* and is not covered here.

Check: `curl -s <KEYCLOAK_URL>/realms/<REALM>/.well-known/openid-configuration` lists `"issuer": "<KEYCLOAK_URL>/realms/<REALM>"`, a `jwks_uri` and in `scopes_supported` both scopes.

### 4. The app

Set in the environment of the app (systemd unit, `app.env` for Docker), template in [examples/mcp-keycloak.env](../examples/mcp-keycloak.env):

```sh
HERDR_APP_MCP_URL=https://<MCP_HOST>/mcp
HERDR_APP_MCP_OIDC_ISSUER=<KEYCLOAK_URL>/realms/<REALM>
HERDR_APP_MCP_OIDC_AUDIENCE=https://<MCP_HOST>/mcp
HERDR_APP_MCP_OIDC_CLIENT_ID=<CLIENT_ID>
# optional: only these users (preferred_username or verified e-mail)
HERDR_APP_MCP_OIDC_USERS=<USERNAME>
```

Restart the app. The journal shows `Fernsteuerung (MCP): Anmeldung über <issuer>, Adresse <url>`; a mistake in the variables is reported there and leaves the OIDC endpoint off (never open). Under *Settings > Connections > Remote control (MCP)* the app shows the setup, the level, the agent limit and a *Check* button; address and issuer cannot be changed there.

What the app checks on every request: signature against the keys from the realm's `jwks_uri` (found through OIDC discovery, cached, only asymmetric algorithms), `iss`, `exp` (30 s clock skew), `aud` contains the audience, `typ` is `Bearer` (no ID or refresh tokens), `azp` is one of `HERDR_APP_MCP_OIDC_CLIENT_ID` (if set), the user is in `HERDR_APP_MCP_OIDC_USERS` (if set), then the scopes per tool. Tokens are only taken from the `Authorization: Bearer` header, never from the URL.

### 5. Cloudflare tunnel

1. **Endpoint:** public host name `<MCP_HOST>` on your tunnel, service `<APP_ORIGIN>` (the same target as the app itself). **No Access application on this host name**: Access would answer before the app, and the Keycloak token would never reach it. If the Cloudflare Access variant used this host name before, pick a new one or remove that Access application first.
2. **Keycloak:** public host name `<KEYCLOAK_HOST>`, service `<KEYCLOAK_ORIGIN>`. The connector's browser login and Claude's servers (token endpoint, keys) must reach `/realms/<REALM>/...` and `/resources/...` without Access in front. Protect only the admin console, e.g. with an Access application on the path `<KEYCLOAK_HOST>/admin`.
3. **Long requests (100 s limit):** Cloudflare ends a proxied request with error 524 when the origin sends no byte for 100 seconds. Most tools answer within seconds. `wait_for_agent` waits up to 300 s, so it answers as SSE (`text/event-stream`) and sends a sign of life every 10 s (an SSE comment, or `notifications/progress` if the client sent a progress token); the connection is never idle for 100 s. Clients that do not accept SSE get plain JSON and wait at most 90 s. For this to work nothing may buffer the response: keep `disableChunkedEncoding` off in the tunnel's origin settings (the default), add no cache rules for `<MCP_HOST>` (the app sends `cache-control: no-store`), and if a reverse proxy such as nginx sits between tunnel and app, turn its buffering off for `/mcp` (`proxy_buffering off;`, the app also sends `X-Accel-Buffering: no`). The app itself lifts its idle timeout for authenticated `/mcp` requests.

Check from outside:

```sh
curl -s https://<MCP_HOST>/.well-known/oauth-protected-resource/mcp
# {"resource":"https://<MCP_HOST>/mcp","authorization_servers":["<KEYCLOAK_URL>/realms/<REALM>"],"scopes_supported":["alfred:read","alfred:write"],...}
curl -si -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"ping"}' https://<MCP_HOST>/mcp
# HTTP 401, WWW-Authenticate: Bearer resource_metadata="https://<MCP_HOST>/.well-known/oauth-protected-resource/mcp", scope="alfred:read alfred:write"
```

The *Check* button in the app does the same from the server and also reads the realm's discovery.

### 6. Connector

In Claude under *Settings > Connectors*, add a custom connector with `https://<MCP_HOST>/mcp`; under *Advanced settings* enter `<CLIENT_ID>` and the client secret. Claude reads the metadata, opens the Keycloak login once and from then on refreshes the token itself.

If a client cannot find the authorization server: Keycloak serves its metadata under `<KEYCLOAK_URL>/realms/<REALM>/.well-known/openid-configuration` (and `.../oauth-authorization-server`), which current MCP clients try. Clients that only try the RFC 8414 form at the host root (`<KEYCLOAK_URL>/.well-known/oauth-authorization-server/realms/<REALM>`) need a rewrite of that path to the realm's address in front of Keycloak.

## Security

- The endpoint only exists with Cloudflare Access and its own AUD tag, or with `HERDR_APP_MCP_OIDC_*`. Tokens of the app's own Access application are not accepted there, and the other way round.
- With Keycloak (OIDC): tokens must be signed by the realm, unexpired, issued for the endpoint (`aud`), access tokens (`typ`), from the allowed client and user; each tool needs its scope. Restrict who can sign in on the Keycloak side as well (own realm, no self-registration, `HERDR_APP_MCP_OIDC_USERS`).
- The e-mail addresses allowed in are the same as for the app (`HERDR_APP_EMAIL`).
- Requests with an `Origin` header from other pages are refused (`HERDR_APP_MCP_ORIGINS`), POST bodies must be JSON.
- The agents on your machine do not get this endpoint. Their own MCP server (`bin/herdr-mcp.ts`) has no tools to answer questions or approvals.
- Anyone who can use the connector can steer your agents. Keep *Read only* unless you need more.
