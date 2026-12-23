# bb-plugin-discord-presence

Show the current bb thread on Discord Rich Presence.

Discord desktop or Vesktop must be running on a connected machine. The plugin talks to Discord over the local IPC socket. It does not use a bot token.

## Setup

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and create an application. Name it `bb` if you want Discord to show **Playing bb**.
2. Copy the **Application ID**.
3. Install this plugin, then set the ID:

```sh
bb plugin install .
bb plugin config discord-presence set clientId <application-id>
```

4. Check the connection:

```sh
bb discord-presence status
```

Rich Presence needs a real Discord application ID. Discord rejects unknown IDs.

## Settings

| Key | Default | Effect |
| --- | --- | --- |
| `enabled` | `true` | Turn Rich Presence on or off. |
| `clientId` | empty | Discord application ID. |
| `showThreadTitles` | `false` | Keep presence generic. Turn this on only if you want the current thread title on Discord. |
| `showIdlePresence` | `true` | Keep a presence while no thread is running. |

## Commands

| Command | Effect |
| --- | --- |
| `bb discord-presence status` | Show whether Discord is connected and what presence is set. |
| `bb discord-presence refresh` | Push the current bb activity to Discord now. |

## What Discord shows

- One running thread: `Working in bb` / `1 thread running`.
- Several running threads: `Working in bb` / `N threads running`.
- No running thread: `Idle` / `bb`, unless idle presence is off.

Hidden threads are omitted. Thread titles stay off Discord unless you turn `showThreadTitles` on.
