Show a generic bb status on Discord, including whether work is running and how many threads are active.

## What you get

- Discord Rich Presence while bb is open, using Discord or Vesktop on a connected machine.
- A running status with the number of active threads, or an idle status when nothing is running.
- Settings for the Discord application ID, optional thread titles, and idle presence.

By default Discord shows `Working in bb` with `1 thread running` or `N threads running`. Thread titles stay off the profile unless you turn `showThreadTitles` on.

## How it works

The plugin reads running bb threads on the server, then asks the machine host to update Discord over the local IPC socket. It does not use a bot token. Hidden threads are omitted.

## Requirements

- Discord desktop or Vesktop running on a connected machine.
- A Discord application ID from the [Discord Developer Portal](https://discord.com/developers/applications). Discord rejects unknown IDs. You do not need a bot or client secret.

## Setup

Install the plugin, set `clientId` in the plugin settings, then run `bb discord-presence status`. Use `bb discord-presence refresh` to push the current status immediately.
