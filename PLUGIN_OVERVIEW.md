Show the current bb thread on Discord Rich Presence.

## What you get

- Discord Rich Presence while bb is running, using Discord or Vesktop on a connected machine.
- Generic running or idle status. Thread titles stay off Discord unless you turn them on.
- Settings for the Discord application ID, thread-title privacy, and idle presence.

## How it works

The plugin reads running bb threads on the server, then asks the machine host to update Discord over the local IPC socket. Discord requires a Developer Portal application ID. The plugin does not use a bot token and does not send thread content to Discord beyond the presence text you allow.

## Setup

Create a Discord application, copy its Application ID, and set `clientId` in the plugin settings. Then run `bb discord-presence status`.
