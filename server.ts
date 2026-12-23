import {
  cliCommand,
  defineCli,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { hostContract } from "./contract.js";
import {
  buildPresenceSnapshot,
  toDiscordActivity,
  type PresenceSnapshot,
  type PresenceThread,
} from "./presence.js";

const CLIENT_ID_PATTERN = /^\d{17,20}$/;
const REFRESH_MS = 15_000;

type PresenceStatus = {
  enabled: boolean;
  configured: boolean;
  connected: boolean;
  hostId: string | null;
  socketPath: string | null;
  error: string | null;
  snapshot: PresenceSnapshot | null;
};

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enabled: {
      type: "boolean",
      label: "Show Rich Presence",
      default: true,
    },
    clientId: {
      type: "string",
      label: "Discord application ID",
      experimental_schema: z
        .string()
        .refine(
          (value) => value === "" || CLIENT_ID_PATTERN.test(value),
          "Use the numeric Application ID from the Discord Developer Portal",
        ),
      default: "",
    },
    showThreadTitles: {
      type: "boolean",
      label: "Show thread titles",
      default: false,
    },
    showIdlePresence: {
      type: "boolean",
      label: "Show idle presence",
      default: true,
    },
  });

  const host = bb.hosts.experimental_client({ contract: hostContract });
  const idleStartedAtMs = Date.now();
  let lastStatus: PresenceStatus = {
    enabled: true,
    configured: false,
    connected: false,
    hostId: null,
    socketPath: null,
    error: null,
    snapshot: null,
  };
  let wake: (() => void) | null = null;
  const activeHostIds = new Set<string>();

  const currentSettings = await settings.get();
  if (currentSettings.enabled && !CLIENT_ID_PATTERN.test(currentSettings.clientId)) {
    bb.status.needsConfiguration(
      "Set clientId to a Discord application ID with `bb plugin config discord-presence set clientId <id>`.",
    );
  }

  function requestRefresh(): void {
    wake?.();
  }

  settings.onChange(() => {
    requestRefresh();
  });

  bb.events.on("thread.created", () => requestRefresh());
  bb.events.on("thread.active", () => requestRefresh());
  bb.events.on("thread.idle", () => requestRefresh());
  bb.events.on("thread.failed", () => requestRefresh());
  bb.events.on("thread.archived", () => requestRefresh());
  bb.events.on("thread.unarchived", () => requestRefresh());
  bb.events.on("thread.deleted", () => requestRefresh());
  host.experimental_onWorkerExit(() => {
    requestRefresh();
  });

  async function listConnectedHostIds(): Promise<string[]> {
    const hosts = await bb.sdk.hosts.list();
    const connected = hosts
      .filter((entry) => entry.status === "connected")
      .map((entry) => entry.id);
    const config = await bb.sdk.system.config();
    if (config.primaryHostId && connected.includes(config.primaryHostId)) {
      return [
        config.primaryHostId,
        ...connected.filter((id) => id !== config.primaryHostId),
      ];
    }
    return connected;
  }

  async function loadRunningThreads(): Promise<PresenceThread[]> {
    const running = await bb.sdk.threads.listRunning();
    const threads: PresenceThread[] = [];
    for (const entry of running) {
      const thread = await bb.sdk.threads.get({ threadId: entry.id });
      threads.push({
        id: thread.id,
        title: thread.title,
        titleFallback: thread.titleFallback,
        projectId: thread.projectId,
        updatedAt: thread.updatedAt,
        visibility: thread.visibility,
      });
    }
    return threads;
  }

  async function projectNamesFor(
    threads: PresenceThread[],
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const ids = [...new Set(threads.map((thread) => thread.projectId))];
    for (const projectId of ids) {
      try {
        const project = await bb.sdk.projects.get({ projectId });
        names.set(projectId, project.name);
      } catch {
        names.set(projectId, projectId === "proj_personal" ? "Personal" : "bb");
      }
    }
    return names;
  }

  async function clearHosts(
    hostIds: Iterable<string>,
    signal?: AbortSignal,
  ): Promise<void> {
    for (const hostId of hostIds) {
      try {
        await host.call("clearPresence", null, { hostId, signal });
      } catch (error) {
        bb.log.warn(
          `Could not clear Discord presence on ${hostId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  async function refreshPresence(signal?: AbortSignal): Promise<PresenceStatus> {
    const current = await settings.get();
    const configured = CLIENT_ID_PATTERN.test(current.clientId);
    if (!current.enabled || !configured) {
      await clearHosts(activeHostIds, signal);
      activeHostIds.clear();
      lastStatus = {
        enabled: current.enabled,
        configured,
        connected: false,
        hostId: null,
        socketPath: null,
        error: configured
          ? null
          : "Set a Discord application ID in the plugin settings.",
        snapshot: null,
      };
      return lastStatus;
    }

    const running = await loadRunningThreads();
    const snapshot = buildPresenceSnapshot({
      running,
      projectNames: await projectNamesFor(running),
      showThreadTitles: current.showThreadTitles,
      showIdlePresence: current.showIdlePresence,
      idleStartedAtMs,
    });
    const activity = snapshot === null ? null : toDiscordActivity(snapshot);
    const hostIds = await listConnectedHostIds();
    if (hostIds.length === 0) {
      lastStatus = {
        enabled: true,
        configured: true,
        connected: false,
        hostId: null,
        socketPath: null,
        error: "No connected machine is available for Discord IPC.",
        snapshot,
      };
      return lastStatus;
    }

    let connectedHostId: string | null = null;
    let socketPath: string | null = null;
    let lastError: string | null = null;
    const nextActive = new Set<string>();

    for (const hostId of hostIds) {
      try {
        const result = await host.call(
          "setPresence",
          { clientId: current.clientId, activity },
          { hostId, signal },
        );
        if (result.connected) {
          connectedHostId = hostId;
          socketPath = result.socketPath;
          nextActive.add(hostId);
        } else if (result.error) {
          lastError = result.error;
        } else if (activity === null) {
          nextActive.delete(hostId);
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }

    for (const hostId of activeHostIds) {
      if (!nextActive.has(hostId)) {
        await clearHosts([hostId], signal);
      }
    }
    activeHostIds.clear();
    for (const hostId of nextActive) activeHostIds.add(hostId);

    lastStatus = {
      enabled: true,
      configured: true,
      connected: connectedHostId !== null,
      hostId: connectedHostId,
      socketPath,
      error: connectedHostId === null ? lastError : null,
      snapshot,
    };
    return lastStatus;
  }

  bb.background.service("presence", {
    async start(signal) {
      while (!signal.aborted) {
        try {
          await refreshPresence(signal);
        } catch (error) {
          bb.log.warn(
            `Discord presence refresh failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
        await waitForRefresh(signal, REFRESH_MS, (resume) => {
          wake = resume;
        });
      }
    },
  });

  bb.cli.register(
    defineCli({
      name: "discord-presence",
      summary: "Show bb activity on Discord Rich Presence",
      commands: {
        status: cliCommand({
          summary: "Show Discord Rich Presence status",
          options: {
            json: { type: "boolean", description: "Emit machine-readable JSON" },
          },
          async run(input) {
            const status = await refreshPresence();
            if (input.options.json) {
              return { exitCode: 0, stdout: JSON.stringify(status) };
            }
            const lines = [
              `enabled: ${status.enabled}`,
              `configured: ${status.configured}`,
              `connected: ${status.connected}`,
              `host: ${status.hostId ?? "none"}`,
              `socket: ${status.socketPath ?? "none"}`,
              `details: ${status.snapshot?.details ?? "none"}`,
              `state: ${status.snapshot?.state ?? "none"}`,
            ];
            if (status.error) lines.push(`error: ${status.error}`);
            return { exitCode: status.connected || !status.enabled ? 0 : 1, stdout: lines.join("\n") };
          },
        }),
        refresh: cliCommand({
          summary: "Push the current bb activity to Discord now",
          async run() {
            const status = await refreshPresence();
            if (!status.enabled) {
              return { exitCode: 0, stdout: "Discord Rich Presence is disabled." };
            }
            if (!status.configured) {
              return {
                exitCode: 1,
                stderr:
                  "Set a Discord application ID with `bb plugin config discord-presence set clientId <id>`.",
              };
            }
            if (!status.connected) {
              return {
                exitCode: 1,
                stderr: status.error ?? "Discord Rich Presence is not connected.",
              };
            }
            return {
              exitCode: 0,
              stdout: `Discord presence updated: ${status.snapshot?.details ?? "cleared"}`,
            };
          },
        }),
      },
    }),
  );

  bb.onDispose(async () => {
    await clearHosts(activeHostIds);
    activeHostIds.clear();
  });
}

function waitForRefresh(
  signal: AbortSignal,
  timeoutMs: number,
  setWake: (resume: (() => void) | null) => void,
): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      setWake(null);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    if (signal.aborted) {
      finish();
      return;
    }
    signal.addEventListener("abort", finish, { once: true });
    setWake(finish);
  });
}
