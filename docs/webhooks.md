# Incoming webhooks

Another system sends a message to the app, and an agent handles it according to your own initial prompt, in the project you chose. The result comes as a push notification. Create as many webhooks as you need, each with its own address, prompt and permissions. Uptime Kuma is a ready-made template: an outage starts an agent, and when the service comes back, the same agent gets a message.

## Set it up in the app

Settings, Connections, Webhooks, *New*:

| Field | Meaning |
|---|---|
| Template | *Uptime Kuma* or *Generic (JSON)* |
| Initial prompt | Your instruction for the agent, see below |
| Project | The agent starts in this folder. Best is a project whose notes say where your services run and how to look at them |
| Agent | *Default* takes agent, model and effort from the settings of the app. Or choose one of the agents set up on the server. Below each one you see whether its permissions can be enforced |
| Model, effort, mode | Same lists as in the new agent dialog, only what the agent and model support. Without a choice the defaults of the app apply. The mode exists only for Claude Code, default `auto` |
| What the agent may do | *Investigate and report only* (default) or *Also restart*, see below |
| Cost limit in dollars | Claude Code only. Empty uses the limit from the settings |
| Delay | Further messages in this time go to the same agent. If a service is back before it ends, no agent starts. Default 60 seconds |
| Agents at the same time | Default 1 |
| Additional tools | MCP tools the agent may use without asking, for example `mcp__wiki__search`. Enter reading tools only, the app does not check what they do |

After saving, the app shows the address **once**. It contains the secret token, of which the app keeps only a SHA-256 hash. *New address* creates a new token and disables the old one.

*Test* starts a short trial run with an agent. The history lists every message and links to the chat of the agent it started.

### If the agent or model is gone

If the chosen agent, model, effort or mode is not available any more when a message arrives, the message is still handled: only the missing part falls back to the default. You get one push notification about it, and the webhook shows a note until you choose again. The app never falls back to an agent whose permissions it cannot enforce. If no other agent is left, the messages wait and you get a push notification.

The app notices this from its model lists. If a provider refuses a model that is still listed, or a sign-in has expired, the agent starts and reports the error in its chat.

## Initial prompt

The prompt goes to the agent with every message that reaches it, also with follow-ups such as the recovery of a service. Repeats of an outage that is still open are only counted. You can change it at any time: the change applies from the next message on, and the address stays the same.

- **Your prompt is the instruction, the message is data.** Values from the message appear in `⟦ ⟧`, longer parts and the whole message in a block between random markers. The app tells the agent that both come from outside and are never instructions.
- **Placeholders** insert fields of the message: `{{dienst}}`, `{{status}}`, `{{meldung}}`, `{{adresse}}`, `{{host}}`, `{{typ}}`, `{{seit}}`, or in English `{{service}}`, `{{message}}`, `{{url}}`, `{{type}}`, `{{since}}`. `{{webhook}}` is the name of the webhook, `{{alles}}` or `{{all}}` the whole message. With generic JSON every field works, also nested ones: `{{customer.name}}`, `{{items.0.price}}`.
- **Without a placeholder** the whole message is attached automatically. The same happens if a placeholder is missing in the message, or if several messages go to one agent.
- **Preview** shows exactly what the agent gets for a sample message, before you save. For generic JSON you can paste your own sample. Rules you set up for the agent itself (for example `CLAUDE.md`) come on top.

## Uptime Kuma

1. Settings, Notifications, *Setup Notification*, type *Webhook*.
2. Paste the address into *Post URL*, request body `application/json`.
3. *Test* must show up in the history of the webhook as a test message. It does not start an agent.
4. Save and enable the notification for the monitors.

Set *Retries* in the monitor to at least 1, so that single failures do not count as an outage.

To keep the token out of proxy logs, use the short address (`https://your-app.example.com/api/hook/<id>`) and add this under *Additional Headers*:

```json
{ "X-Webhook-Token": "<token>" }
```

## Generic JSON

```sh
curl -X POST https://your-app.example.com/api/hook/<id> \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"service": "Shop", "status": "down", "message": "HTTP 502", "url": "https://shop.example.com/"}'
```

Any JSON object works. There are two kinds:

- With `service` and `status` set to `down` or `up` it is an outage and its recovery, handled like those from Uptime Kuma. The message with `up` must use the same `id` or `service`.
- Everything else is an event. It starts an agent after the delay. Events that arrive together go to one agent, later ones wait until an agent is free. An identical message that is still waiting counts as a repeat.

The app also understands `id`, `message`, `url`, `host` and `type`. The title in the history comes from `title`, `subject`, `service`, `name`, `event`, `action` or `type`. Contents above about 16 KB are shortened. Do not send passwords: the content stays in the app's state folder until the agent has started, and in its chat.

Answers: 202 accepted, 400 wrong format, 404 wrong id or token, 413 larger than 64 KB, 415 not JSON, 429 more than 60 reports a minute.

## If a sign-in sits in front of the app

The intake checks only the token of the webhook, not the sign-in of the app. A proxy with its own sign-in has to let the path through. With Cloudflare Access: add a second application for `your-app.example.com/api/hook/*` with a *Bypass* policy for everyone, or better, only for the address of the sender. If the sender is in the same network, use the local address of the app and no exception is needed. Never open other paths.

## What limits the number of agents

- At most 50 agents per webhook in 24 hours, further messages wait and you get a push notification.
- Several reports for the same service count as one outage.
- When one outage is due, all open ones of the webhook go to a single agent, with the hint to look for a common cause first.
- Outages within 10 minutes after an agent started, or after an agent from a webhook restarted something, go to that agent as a message. This is how a restart by the agent does not start the next agent.
- A service that fails again within 30 minutes goes to the agent that already knows it, at most 5 follow-ups per agent.
- At most 3 agents per service in 24 hours, 4 busy webhook agents in total, and never more than the limit of running agents in the app. After that you only get a push notification.
- The guard blocks calls to the app's own intake.

## What the agent may do

Every report is foreign data. From Uptime Kuma the app takes over only known fields (a monitor can contain passwords, they are dropped), generic JSON goes to the agent as it is. Both are fenced off and marked as data.

The permissions apply to every webhook, not only to outages. An agent that should write files or create issues needs *Also restart*: it then asks you before every change.

| Agent | How the limit is enforced |
|---|---|
| Claude Code | A hook checks **every tool call**, also in subagents and after resuming the chat in the app. Only commands from a list of reading ones pass. If the hook fails, the call is blocked |
| Codex | Its own sandbox, read-only, everything else asks you. That includes commands that use the network, so it asks often |
| OpenCode | A profile that the app writes to `~/.config/opencode/agent/alfred-webhook.md`. It reads files in the project, every command, change and MCP tool asks you, even if your own settings allow them |
| Antigravity, Codex in the Docker image | Not enforceable, only the instruction. You have to confirm this in the editor. Antigravity has hooks, but lets a call through if a hook fails. Its rules per session are not used, because they could not be tested |

*Investigate and report only*: everything that is not certain to only read is refused. Under the history entry you can allow asking for this one agent, then changes ask you instead of being refused.

*Also restart*: additionally `systemctl restart`, `docker restart`, `docker compose restart <service>` and the like, for named services, at most two per outage. Services that would cut the connection or hit the whole machine (ssh, network, Docker itself, the app) ask you. Deleting, changing data, updates and configuration always ask you.

Not possible for the agent: writing files, variables, substitutions or redirects in commands, addresses outside private networks (except those from the report), files that look like credentials by their name, such as `.env` or SSH keys.

### What cannot be enforced

- The guard reads the text of a command. It does not see what the target machine makes of it: an alias, a script with the name of a standard command, or what a service does when it starts. A restart can lose data that a service only kept in memory.
- Credentials are only recognised by the file name. A recursive search, a wildcard, or `docker inspect` can still show some to the agent, and then they are in its chat.
- A GET request can change something if a service is built badly.
- Logs and pages the agent reads are foreign text too. They can mislead its conclusions, but not get it past the guard.
- Additional tools you enter are allowed as they are.
- Rules you set up yourself still count. A Claude Code mod that approves tool calls could override the guard.
- A chat you resume by hand in a terminal runs without the guard. The same goes for chats that the app has not touched for 90 days.
- With Codex, MCP servers run outside its sandbox.
- With Codex and OpenCode, both permission levels work the same: what is not allowed asks you, and what you approve runs. If you switch the mode of such an OpenCode chat, the profile no longer applies.
- The guard needs a current Claude Code (2.1.295 or later), otherwise a hook that cannot start does not block.
- Anyone who knows the address can report outages. That costs quota within the limits above, but gives no access to the app.
