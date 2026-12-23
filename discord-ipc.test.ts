import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DiscordIpcClient,
  OP_FRAME,
  OP_HANDSHAKE,
  decodeFrames,
  encodeFrame,
} from "./discord-ipc.js";

const servers: net.Server[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
  await Promise.all(tempDirs.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function startFakeDiscord(): Promise<{
  socketPath: string;
  activities: unknown[];
}> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "bb-discord-ipc-"));
  tempDirs.push(directory);
  const socketPath = path.join(directory, "discord-ipc-0");
  const activities: unknown[] = [];
  const server = net.createServer((socket) => {
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const decoded = decodeFrames(buffer);
      buffer = Buffer.from(decoded.rest);
      for (const frame of decoded.frames) {
        if (frame.opcode === OP_HANDSHAKE) {
          socket.write(
            encodeFrame(OP_FRAME, {
              cmd: "DISPATCH",
              evt: "READY",
              data: { v: 1 },
            }),
          );
          continue;
        }
        if (frame.opcode === OP_FRAME && frame.payload && typeof frame.payload === "object") {
          const payload = frame.payload as {
            cmd?: string;
            nonce?: string;
            args?: { activity?: unknown };
          };
          if (payload.cmd === "SET_ACTIVITY") {
            activities.push(payload.args?.activity ?? null);
            socket.write(
              encodeFrame(OP_FRAME, {
                cmd: "SET_ACTIVITY",
                evt: null,
                nonce: payload.nonce,
                data: payload.args?.activity ?? null,
              }),
            );
          }
        }
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(socketPath, () => resolve());
  });
  return { socketPath, activities };
}

describe("Discord IPC", () => {
  it("round-trips frames", () => {
    const encoded = encodeFrame(OP_FRAME, { cmd: "SET_ACTIVITY" });
    expect(decodeFrames(encoded).frames).toEqual([
      { opcode: OP_FRAME, payload: { cmd: "SET_ACTIVITY" } },
    ]);
  });

  it("handshakes and sets activity against a local socket", async () => {
    const fake = await startFakeDiscord();
    const client = new DiscordIpcClient({ socketPaths: [fake.socketPath] });
    await client.connect("12345678901234567");
    await client.setActivity({ details: "Idle", state: "bb" });
    await client.setActivity(null);
    await client.close();
    expect(fake.activities).toEqual([{ details: "Idle", state: "bb" }, null]);
  });
});
