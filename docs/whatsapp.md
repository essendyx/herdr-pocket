# WhatsApp

Optional and off by default. The app becomes a linked device of your WhatsApp account, like WhatsApp Web. Your agents can then find and read chats and write drafts; you approve what is sent. Everything runs inside the app: no extra service, container or gateway.

## Risks, read this first

- **Unofficial connection.** It uses the open library [Baileys](https://github.com/WhiskeySockets/Baileys), not an official WhatsApp interface. WhatsApp can restrict your number or ban it permanently. The app sends little: approved messages, chats you unlocked, and its own messages to groups you chose. That lowers the risk but does not remove it.
- **Chats leave your server when an agent reads them.** They go to the provider of the agent's AI model and stay in the agent's local session history. Deleting data in the app does not delete that history.
- **Messages are foreign text.** Someone can write instructions into a chat to trick an agent. Drafts still need your approval; chats unlocked for direct sending do not have this protection.
- **Agents run as your user.** The approval protects against mistakes and injected instructions, not against an agent that deliberately changes files on your server.

## Set up

1. *Settings > Connections > WhatsApp*: switch it on.
2. Press *Show QR code* and confirm the notice.
3. On your phone in WhatsApp: *Settings > Linked devices > Link a device*, then scan the code.
4. Add a passkey right away. Sending needs it. Passkeys work only over HTTPS with a host name or on `localhost`, not with an IP address. Without one, reading and drafting still work.

The agents get the tools `whatsapp_*` through the MCP server `herdr`. The app adds it to Claude Code, Codex, Antigravity and opencode by itself and puts it back when it is missing; the settings show the state per agent. Agents that were already running when it was added need a restart. Switching WhatsApp off only removes the `whatsapp_*` tools. They are not part of the [remote control](remote-mcp.md) from outside.

## Sending

- **Default:** an agent writes a draft. The app shows recipient and text, you can edit it and approve it with your passkey. The approval counts for exactly this recipient and text, once.
- **Direct sending:** you can unlock single chats with your passkey. There an agent may send when you tell it to. The app cannot check whether the order really came from you. There is no switch for all chats, and groups cannot be unlocked.
- **App messages:** WhatsApp can be a channel like Telegram for results of jobs, the daily review, the pull request watcher and the disk space warning. Under *App messages* you search a group or chat and add it with your passkey; one of them is the default, and each function can use another. Only the app itself sends there, agents get no tool for it. The text of a job is still written by an agent, and everyone in the group reads it. General messages of the app (Codex self-test, unknown Codex screens, fallback to production) go there only if you switch them on. A target in use cannot be removed, and WhatsApp cannot be switched off while something still sends through it; disconnecting works at any time and removes all targets.
- **Limits of app messages:** 100 in 24 hours, 20 per chat and hour, counted separately. Long texts are split into at most five messages, the full text stays in the app.
- **Limits:** 200 approved messages in 24 hours; direct sending 30 in 24 hours and 5 per chat and hour, counted separately; the same text to at most two chats a day, one recipient per message, existing chats only.
- Incoming messages never trigger anything. Read receipts are not sent, media are not downloaded.

## Monitoring

`GET /api/health/whatsapp` needs no login and contains no numbers, names or messages:

```json
{ "ok": true, "status": "OK", "state": "open" }
```

It answers 503 with the reason in `status` when someone has to act: more than 5 minutes without connection, process not running, sign-in refused, or signed out on the phone so that it must be paired again. Switched off, never paired and disconnected by yourself count as OK. If a login service such as Cloudflare Access sits in front of the app, query the app directly in your network or add an exception for this path.

After a crash or restart the app reconnects by itself without a new QR code.

## Disconnect and delete the data

- **Disconnect** in the settings signs the device out and deletes keys, history, drafts, unlocked chats and targets for app messages on the server. Passkeys and the counters for the sending limits stay. If the phone was not reachable, the app says so: then remove the device under *Linked devices* as well.
- **Switch off** stops the connection but keeps pairing and history.
- **Delete everything:** disconnect, switch off, then delete the folder `whatsapp` in the state folder (`~/.config/herdr-app/whatsapp` by default).
- History is deleted by itself after 180 days. The data is not part of the app's backup.
- **Passkey lost:** run `bun bin/whatsapp-passkeys-reset.ts --ja` in the app folder on the server. It removes all WhatsApp passkeys and locks all chats again; then add a new passkey.

## Why Baileys

It is written in TypeScript, runs directly in the app on x86_64 and arm64 without a browser or compiled program, and is MIT licensed. [whatsmeow](https://github.com/tulir/whatsmeow) is equally well maintained but written in Go, so every platform would need its own binary next to the app. The version is pinned.
