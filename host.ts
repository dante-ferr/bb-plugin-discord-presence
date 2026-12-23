import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract } from "./contract.js";
import {
  DiscordIpcClient,
  findDiscordIpcPath,
} from "./discord-ipc.js";

const client = new DiscordIpcClient();
let lease: { dispose(): Promise<void> } | null = null;

async function retain(context: {
  experimental_retainWorker(): { dispose(): Promise<void> };
}): Promise<void> {
  if (lease) return;
  lease = context.experimental_retainWorker();
}

async function release(): Promise<void> {
  const current = lease;
  lease = null;
  if (current) await current.dispose();
}

async function disconnect(): Promise<void> {
  try {
    if (client.connected) {
      await client.setActivity(null);
    }
  } catch {
    // Discord may already have closed the socket.
  }
  await client.close();
  await release();
}

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    probe: async () => ({
      socketPath: findDiscordIpcPath(),
    }),
    setPresence: async ({ clientId, activity }, context) => {
      try {
        const socketPath = await client.connect(clientId);
        await client.setActivity(activity);
        if (activity === null) {
          await disconnect();
          return { connected: false, socketPath, error: null };
        }
        await retain(context);
        return { connected: true, socketPath, error: null };
      } catch (error) {
        await disconnect();
        return {
          connected: false,
          socketPath: client.socketPath,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
    clearPresence: async () => {
      await disconnect();
      return { cleared: true };
    },
  },
  dispose: async () => {
    await disconnect();
  },
});
