import {
  createFakePluginHost,
  makeHostResponse,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import plugin from "./server.js";

describe("discord-presence server", () => {
  it("asks for a Discord application ID before connecting", async () => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "discord-presence",
      experimental_hostEntry: true,
    });
    await plugin(bb);
    expect(harness.needsConfigurationMessages[0]).toMatch(/clientId/);
    await harness.lifecycle.dispose();
  });

  it("pushes running thread presence to the primary host", async () => {
    const calls: Array<{ method: string; input: unknown; hostId: string }> = [];
    const thread = makeThreadResponse({
      id: "thr_1",
      title: "Enable BB discord rich presence",
      projectId: "proj_personal",
      status: "active",
      visibility: "visible",
      updatedAt: 1_700_000_100_000,
    });
    const { bb, harness } = createFakePluginHost({
      pluginId: "discord-presence",
      experimental_hostEntry: true,
      settings: {
        enabled: true,
        clientId: "12345678901234567",
        showThreadTitles: false,
        showIdlePresence: true,
      },
      sdk: {
        threads: {
          listRunning: async () => [{ id: thread.id, hostId: "host-test" }],
          get: async () => thread,
        },
        projects: {
          get: async () => ({
            id: "proj_personal",
            kind: "personal",
            name: "Personal",
            gitRemoteUrl: null,
            createdAt: 1,
            updatedAt: 1,
            sources: [],
          }),
        },
        hosts: {
          list: async () => [makeHostResponse({ id: "host-test", status: "connected" })],
        },
        system: {
          config: async () => ({ primaryHostId: "host-test" }),
        },
      },
      experimental_callHostRpc: async ({ method, input, hostId }) => {
        calls.push({ method, input, hostId });
        if (method === "setPresence") {
          return {
            connected: true,
            socketPath: "/tmp/discord-ipc-0",
            error: null,
          };
        }
        return { cleared: true };
      },
    });

    await plugin(bb);
    const service = harness.behavior.runService("presence");
    await new Promise((resolve) => setTimeout(resolve, 20));
    service.controller.abort();
    await service.done;

    expect(calls[0]).toMatchObject({
      method: "setPresence",
      hostId: "host-test",
      input: {
        clientId: "12345678901234567",
        activity: {
          details: "Working in bb",
          state: "1 thread running",
        },
      },
    });

    const status = await harness.behavior.runCli(["status", "--json"]);
    expect(status.exitCode).toBe(0);
    expect(JSON.parse(status.stdout ?? "{}")).toMatchObject({
      connected: true,
      snapshot: { details: "Working in bb" },
    });

    await harness.lifecycle.dispose();
  });
});
