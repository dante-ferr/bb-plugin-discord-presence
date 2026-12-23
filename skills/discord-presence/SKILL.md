---
name: discord-presence
description: Check or refresh bb Discord Rich Presence with `bb discord-presence`. Use when the user asks to enable, disable, inspect, or fix Discord Rich Presence for bb.
---

# Discord Rich Presence

This plugin shows the current bb thread on Discord. Discord or Vesktop must be running on a connected machine. The plugin needs a Discord application ID in `clientId`.

## Commands

| Command | Effect |
| --- | --- |
| `bb discord-presence status` | Show whether presence is enabled, configured, and connected. |
| `bb discord-presence refresh` | Push the current bb activity to Discord now. |
| `bb plugin config discord-presence` | Show plugin settings. |
| `bb plugin config discord-presence set clientId <id>` | Save the Discord application ID. |
| `bb plugin config discord-presence set enabled false` | Turn Rich Presence off. |

Add `--json` to `status` when the output drives code.

## Procedure

1. Run `bb discord-presence status` before changing anything.
2. If `configured` is false, ask the user for a Discord Application ID from the Developer Portal. Do not invent an ID.
3. If Discord is not running, tell the user to start Discord or Vesktop.
4. After a settings change, run `bb discord-presence refresh`.

## Rules

- Do not print or request Discord bot tokens. This plugin does not use them.
- Keep Discord presence generic. Do not turn `showThreadTitles` on unless the user asks to show thread titles.
