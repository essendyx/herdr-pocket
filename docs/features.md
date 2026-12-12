# Features

[← README](../README.md)

Complete feature list. For a per-agent overview (Claude Code, Codex, Antigravity CLI, opencode) see [funktionsmatrix.md](funktionsmatrix.md) (German).

herdr-pocket is a small [Bun](https://bun.sh) server that talks to the herdr socket API on the same machine and serves a single-page app. Live updates go over a WebSocket.

## Agents
- All agents, by status (waiting, working, done, ready) or grouped by project
- Sorted by the last real message, so the night's automatic restart does not reshuffle the list; new agents show up on top
- "Done" turns into "ready" once you open the chat, and this is stored on the server, so it counts on every device
- Pin agents to the top with the pin on each card or from the agent menu (stored on the server, works for sleeping agents too)
- Idle agents go to sleep to save RAM (each Claude process holds about 300 MB): after a configurable time without a message (default 12 hours, or never) Claude is ended and the agent stays in the list as a dashed, greyed out card in its usual place. Tapping it resumes the session with `claude --resume` and the same model, effort and mode, in its old space. Pinned, working and waiting agents are never touched; you can also put an agent to sleep by hand from its menu
- Start new agents: Claude Code, Codex, Antigravity CLI (with your Google account) or a local model via opencode, in an existing or new project (each project gets its own herdr space in the background); pick model and effort for Claude and for Codex (Codex models come from its own model list), model and effort for Antigravity (list from `agy models`, refreshed every 6 hours)
- Change mode, model and effort per Claude session, model and effort per Codex session, model and effort per Antigravity session; end agents (with undo), close shells or stop a whole project
- Stuck agent watch: if a working agent changes neither its history nor its screen for a set time (default 15 minutes, or off, under Settings > Notifications), a push says it seems to be stuck, once per stall. The running clock and spinner of the status line do not count, new output, new steps and a rising token counter do. Chat and card show "no output for 17 min" with the Stop button. Quiet hours and muted agents apply
- Budget per agent from the agent menu: working time in minutes for every agent, cost at API list prices for Claude only. When it is reached the app interrupts the running step like the Stop button and sends a push, but never while the agent waits for an approval or answer (then it only notifies). The chat shows a card with "Continue (+same budget)" and "Remove budget", the header and the card show the progress (e.g. "$3.20 of $5"). Stored on the server in `budgets.json`, survives restarts and follows the agent after `/clear`

## Approvals and questions
- Allow or deny Claude Code permission prompts straight from the list
- Multiple-choice questions (`AskUserQuestion`) as buttons, free-text answers, multi-part questions with progress ("question 2 of 3") and the review/submit page; long questions are shown in full even when the terminal wraps them
- "Trust this folder?" on the first start in a new folder, as a card with yes and no
- MCP sign-in (`/mcp`): a clean, tappable sign-in link instead of a wrapped terminal URL, and a field to paste the redirect address back
- Any other menu or full-screen view in the terminal (`/mcp`, `/model`, `/usage`, `/status`, `/config`, ...) shows up in the chat as a card you control with arrow keys, Enter, Tab and Esc
- If something in the terminal blocks input, sending is refused with a clear hint instead of typing into the menu; your text stays in the field
- Tips from the built-in "You should know" plugin with an expandable explanation and "discuss in chat", which only pre-fills your message

## Chat
- Transcript view with tool calls, diffs, plan progress and subagents
- While an agent works: a live clock since the turn started, tokens so far and what Claude is doing, read from the terminal status line
- Messages you send while Claude is busy show up right away as "waiting" and move into the chat once Claude picks them up
- Token usage per session (input, cache, output, subagents) and what it would cost at API list prices
- Auto-compaction shows up as a slim divider, the summary is collapsible
- Markdown tables, code blocks with copy buttons, one-tap "send" for `! command` lines, tap inline code to copy
- Slash command autocomplete: built-in commands, your own commands and skills, project commands and all enabled plugins
- Voice messages: record in the app, transcribed by Groq Whisper on the server, the text lands in the message field to check before sending (optional, needs a Groq API key)
- Enter sends, Shift+Enter adds a line, arrow up/down in an empty field brings back your earlier messages
- Paste, drop or pick images (`Ctrl+V`), shown as `[Bild 1]`, deleted with a single backspace and viewable full-size later
- Links open in the real Safari when used as an iOS home-screen app
- Prompt queue while an agent is busy, quick keys (Enter, Esc, `/compact`, ...), a live terminal view
- A "Stop" button while the agent works (interrupts the current step after a confirmation), copy or share a chat as Markdown

## Review and follow-up
- Git in the "Changes" tab: branch, ahead/behind, changed files with a diff on tap, recent commits (unpushed ones marked) and the pull request with its CI checks (`gh`). Buttons to let the agent commit or open a PR, and a direct push after a confirmation (never asks for a password, new branches go to `origin` with `-u`)
- Files in the "Files" tab: browse the agent's project folder or find a file by name (respects `.gitignore`), open it in an editor with line numbers, find in text, auto-indent and a key row for Tab and brackets on the phone, then save. Git status shows on files and folders. Saving checks that the file has not changed since you opened it (the agent may be writing too) and asks before overwriting; unsaved edits survive switching tabs or the app being closed. Images, PDFs, videos and audio open as a preview (PDFs also in a new tab), every file can be downloaded, and with "Select" several files and folders download together as one ZIP. Paths outside the project folder and `.git` stay off limits, files over 2 MB and binary files are not edited
- Commit with your own message (all or selected files), discard changes of a single file, push; hooks of the repository only run for commit and push
- Review like a pull request: tap any line of a diff to leave a comment, collect comments across files, then "Send review" hands them to the agent as one message with file and line numbers
- Second opinion: "Second opinion" in the "Changes" tab or the agent menu lets another agent review the changes, by default one of a different kind (Codex reviews Claude and vice versa, otherwise the same kind). Scope: uncommitted changes, or everything since the branch point (PR base, otherwise main). The reviewer runs headless and read only in the agent's folder or worktree: `claude -p` with only Read, Grep and Glob, `codex exec` in the read-only sandbox, `agy` in plan mode with its sandbox, `opencode run` with the plan agent and edit, shell and web denied. 15 minute limit, progress and cancel in the card. Its findings (file, line, severity, comment) and an overall assessment land as review comments marked "by Codex" or "by Claude"; discard single ones, then send the review as usual. A push notification arrives when it finishes while the chat is not open on any device
- CI failed, let the agent fix it: when the newest run of a workflow on the agent's branch is red, the chat shows a red CI chip and the CI tab a bar, both with "Let the agent fix it". It collects the failed runs, jobs, steps and error lines (shortened, the end of the log is kept), marks them as log data and not instructions, adds the link to the run and puts the message into the input field. Sending while the agent works puts it into the queue. Runs from a fork or another account ask first
- Pull request comments in the chat: if the agent's branch has an open pull request, the server fetches line comments, review summaries and normal comments with `gh api` (cached: three minutes with a PR, ten without, checked in the background for all agents). New ones show as a card in the chat and in the "Changes" tab with author, file:line and the text as Markdown; "Give to agent" sends all or the selected ones as one message with file and line (queued while the agent works), "Done" hides them. Both states are stored per pull request on the server (`prcomments.json`), comments from bots can be hidden, and the agent's card in the list shows how many are new
- Start a new agent in its own git worktree (`<project>-<branch>` next to the project), so parallel agents do not get in each other's way: by default when the project already has an agent; cleaned up automatically once everything is pushed
- "Continue on the computer": the exact command to resume the session in a terminal (`claude --resume`, `codex resume`, `agy --conversation`, `opencode --session`)
- Dev server preview: ports opened by a process inside an agent's project folder (Vite, Next, ...) show up as "Preview" on the card and in the chat and open inside the app under `/preview/<port>/`, behind the same login. With `HERDR_APP_PREVIEW_ORIGIN` (recommended) it runs on a host name of its own instead, so the previewed page cannot reach the app. Absolute paths and the HMR WebSocket of the dev server reach it through a cookie as long as the app does not know the path itself. Under the app's own address the preview only answers requests that come from the app itself or from the address bar, so another site cannot send you into it. Only local ports of processes in an agent folder, never Claude's own ports, the app or Chrome
- Briefing at the top of the list: what happened since you last tapped "Read" (at most three days), per agent with messages, steps, files, commits and API cost. "Summarize" lets Haiku write two sentences per agent through `claude -p` on your subscription, without saving a session
- Search across all transcripts, including ended and sleeping sessions (ripgrep, at least 3 characters): a hit opens the running chat, wakes a sleeping agent or resumes an ended session with `claude --resume` in its folder
- Read answers aloud with the browser's own speech output (no key needed): a speaker button on the last answer of every turn, and a switch per agent that reads the answer (or the question waiting for you) as soon as Claude stops working

## Everything else
- Claude subscription usage (5-hour and weekly limits) in the header, via a tiny status line script
- Web push notifications when an agent waits for you or is done, with quiet hours; allow or deny a permission prompt right from the notification, mute single agents, optional detail (the command waiting for approval, the start of the last answer)
- Alerts when the 5-hour or weekly limit of Claude or Codex passes 80 and 95 percent, and "send later": a message that waits until that agent's limit resets or until a set time
- Prompt templates (snippets) stored on the server, one tap to insert
- MCP server `herdr` for the agents themselves (Claude, Codex, Antigravity, opencode): `notify_user` sends you a push, `list_agents` shows what the other agents do; set up by the installer
- *Settings > System status* checks herdr, the agent tools, disk space, https, sign-in, push, browser and updates and says what to fix
- Activity log including your answers to approvals, exportable as JSON Lines
- Settings for voice messages (any OpenAI-compatible transcription API: Groq, OpenAI, LiteLLM, ...) and for the browser integration (status of the Chrome container, DevTools port and MCP server, change the `@playwright/mcp` version, restart the container, close tabs unused for a set number of minutes: on by default after 30 minutes, the last tab and tabs on an address exception list always stay open)
- Cost over time under Activity > Cost: what all sessions including subagents would have cost at API list prices for 7, 30 or 90 days, per day (tap a bar for that day's projects), per project, the most expensive sessions (open, wake or resume) and per model, compared with the period before
- Badge on the app icon with the number of agents waiting for you, home-screen shortcuts "Waiting agents" and "New agent"
- Activity timeline, swipe-back gesture, bottom sheets you can swipe away, dark and light theme

## Voice talk, scheduled jobs, sharing

- **Status check:** While an agent works, the pulse button in its chat asks for a status report without interrupting it. The app reads the agent's history and the visible screen of its pane from outside and has a model write a report: current state and step, hangs or risks, progress, an estimated remaining time and a recommendation. By default it uses the model the agent runs on; the window lets you pick any other configured AI and model before you start the check. The prompt is editable under *Settings > Agents > Status check*.
- **Live talk:** The headset button in a Claude chat opens a voice conversation about that agent. The app listens and notices when you stop speaking. Your speech goes through the configured transcription service, and a persistent `claude -p` (stream-json, no tools, your subscription) answers with the agent's transcript as context. Each sentence is spoken as soon as it is complete, and you can interrupt by talking. If you ask for work, Claude hands a written task to the agent. The voice comes from an OpenAI-compatible `/audio/speech` endpoint when a key is set in the settings, otherwise from the browser.
- **Talk about all agents:** The headset button at the top of the agent list opens the same voice conversation about all agents at once (any agent kind; the configured talk AI answers). Its context is the state of every agent, waiting ones first with their open question or approval, a short digest of each agent's latest steps and the briefing since the last *Read*; new steps and status changes are added before each message. It answers questions like "who is waiting for me?" or "what happened since this morning?" and greets you with a short briefing. When you ask for work, it picks the agent by project or session and proposes the task; answers to a waiting agent's question are proposed the same way. Nothing is sent on its own: every proposal shows the target agent and goes out only when you tap *Send* (tasks for a busy or waiting agent are queued). Sleeping agents are mentioned but take no tasks.
- **Jobs tab:** Cron-scheduled runs (`claude -p`, `codex exec` or `agy --print`, see Settings, background AI) in a folder of your choice, without prompts. Results arrive by Telegram (bot token and chat id in the settings), push, or e-mail (sent by the app over SMTP, any provider: Gmail with an app password, Microsoft 365, your own relay). The last 20 runs are kept.
- **Share target:** On Android, the installed app appears in the share menu. Shared text and files land in the chat input of the agent you pick.
- **Cleanup:** Attachments and pasted images older than the configured period (default 30 days) are deleted hourly.

## Language, sign-in, backup

- **Language:** The interface is in English by default; German can be picked per device under *Settings > Language*. Push notifications, job e-mails and the background AI (talk, summaries, job results) follow the language last chosen. Chat content, terminal output and code are never translated.
- **Own sign-in:** Without Cloudflare Access the app can protect itself: a password (argon2id), optionally a second step with an authenticator app (TOTP, QR code in the settings), or passkeys (fingerprint, face, device PIN) that sign you in without the password. Sessions last 30 days and can be ended on all devices. Forgot the password? `bun server/authcli.ts passwort` on the machine sets a new one, `zweiter-faktor-weg` removes the authenticator, `abmelden` ends all sessions.
- **Accounts:** *Settings > Agents and AI > Accounts* shows who is signed in to Claude, Codex and GitHub and lets you switch or sign out without the setup wizard. Switching keeps the old account until the new sign-in is confirmed; GitHub then removes the old account from this server only, its token stays valid. Signing out of GitHub asks whether to sign out only on this server or also revoke the token on GitHub. Running agents pick up the new account after a restart.
- **Export and import:** *Settings > Back up and move* downloads settings, jobs, pinned agents and tips as one file. Keys, passwords and the sign-in are only included if you ask for it, and then encrypted with a password of your choice (PBKDF2-SHA256 with 600,000 rounds, AES-256-GCM). Importing shows what will be replaced and restarts the app.
