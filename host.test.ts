import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { afterEach, describe, expect, it } from "vitest";
import {
  OP_FRAME,
  OP_HANDSHAKE,
  decodeFrames,
  encodeFrame,
} from "./discord-ipc.js";

const servers: net.Server[] = [];
const tempDirs: string[] = [];
const originalRuntimeDir = process.env.XDG_RUNTIME_DIR;

afterEach(async () => {
  process.env.XDG_RUNTIME_DIR = originalRuntimeDir;
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
  await Promise.all(
    tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("discord-presence host", () => {
  it("sets presence through Discord IPC and retains the worker", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "bb-discord-host-"));
    tempDirs.push(directory);
    process.env.XDG_RUNTIME_DIR = directory;
    const socketPath = path.join(directory, "discord-ipc-0");
    const server = net.createServer((socket) => {
      let buffer = Buffer.alloc(0);
      socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        const decoded = decodeFrames(buffer);
        buffer = Buffer.from(decoded.rest);
        for (const frame of decoded.frames) {
          if (frame.opcode === OP_HANDSHAKE) {
            socket.write(
              encodeFrame(OP_FRAME, { cmd: "DISPATCH", evt: "READY", data: { v: 1 } }),
            );
            continue;
          }
          if (frame.opcode === OP_FRAME && frame.payload && typeof frame.payload === "object") {
            const payload = frame.payload as { cmd?: string; nonce?: string };
            socket.write(
              encodeFrame(OP_FRAME, {
                cmd: payload.cmd,
                evt: null,
                nonce: payload.nonce,
                data: {},
              }),
            );
          }
        }
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) => {
      server.listen(socketPath, () => resolve());
    });

    const { default: hostEntry } = await import("./host.js");
    const harness = experimental_createHostEntryHarness(hostEntry);
    const probe = await harness.experimental_call("probe", null);
    expect(probe.socketPath).toBe(socketPath);

    const result = await harness.experimental_call("setPresence", {
      clientId: "12345678901234567",
      activity: { details: "Idle", state: "bb" },
    });
    expect(result).toEqual({
      connected: true,
      socketPath,
      error: null,
    });
    expect(harness.experimental_getRetainedWorkerLeaseCount()).toBe(1);

    await harness.experimental_call("clearPresence", null);
    expect(harness.experimental_getRetainedWorkerLeaseCount()).toBe(0);
    await harness.experimental_dispose();
  });
});
