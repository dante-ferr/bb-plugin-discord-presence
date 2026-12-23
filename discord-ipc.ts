import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const OP_HANDSHAKE = 0;
export const OP_FRAME = 1;
export const OP_CLOSE = 2;
export const OP_PING = 3;
export const OP_PONG = 4;

export type DiscordActivityPayload = {
  details: string;
  state: string;
  timestamps?: { start: number };
};

export type DiscordIpcClientOptions = {
  socketPaths?: string[];
  pid?: number;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

export function encodeFrame(opcode: number, payload: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const frame = Buffer.alloc(8 + body.length);
  frame.writeUInt32LE(opcode, 0);
  frame.writeUInt32LE(body.length, 4);
  body.copy(frame, 8);
  return frame;
}

export function decodeFrames(buffer: Buffer): {
  frames: Array<{ opcode: number; payload: unknown }>;
  rest: Buffer;
} {
  const frames: Array<{ opcode: number; payload: unknown }> = [];
  let offset = 0;
  while (buffer.length - offset >= 8) {
    const opcode = buffer.readUInt32LE(offset);
    const length = buffer.readUInt32LE(offset + 4);
    if (buffer.length - offset < 8 + length) break;
    const raw = buffer.subarray(offset + 8, offset + 8 + length).toString("utf8");
    frames.push({ opcode, payload: raw.length === 0 ? null : JSON.parse(raw) });
    offset += 8 + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

export function discordIpcCandidates(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const indexes = Array.from({ length: 10 }, (_, index) => index);
  if (platform === "win32") {
    return indexes.map((index) => `\\\\.\\pipe\\discord-ipc-${index}`);
  }

  const directories = new Set<string>();
  if (env.XDG_RUNTIME_DIR) directories.add(env.XDG_RUNTIME_DIR);
  if (env.TMPDIR) directories.add(env.TMPDIR);
  if (env.TMP) directories.add(env.TMP);
  if (env.TEMP) directories.add(env.TEMP);
  directories.add(os.tmpdir());
  directories.add("/tmp");

  const paths: string[] = [];
  for (const directory of directories) {
    for (const index of indexes) {
      paths.push(path.join(directory, `discord-ipc-${index}`));
      paths.push(path.join(directory, "snap.discord", `discord-ipc-${index}`));
      paths.push(
        path.join(directory, "app", "com.discordapp.Discord", `discord-ipc-${index}`),
      );
    }
  }
  return paths;
}

export function findDiscordIpcPath(
  candidates: string[] = discordIpcCandidates(),
): string | null {
  for (const candidate of candidates) {
    if (candidate.startsWith("\\\\.\\pipe\\") || existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export class DiscordIpcClient {
  private socket: net.Socket | null = null;
  private buffer = Buffer.alloc(0);
  private pending = new Map<string, PendingRequest>();
  private connectedPath: string | null = null;
  private clientId: string | null = null;
  private readonly pid: number;
  private readonly connectTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly socketPaths: string[] | undefined;

  constructor(options: DiscordIpcClientOptions = {}) {
    this.socketPaths = options.socketPaths;
    this.pid = options.pid ?? process.pid;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 2_000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 5_000;
  }

  get socketPath(): string | null {
    return this.connectedPath;
  }

  get connected(): boolean {
    return this.socket !== null && !this.socket.destroyed;
  }

  async connect(clientId: string): Promise<string> {
    if (this.connected && this.clientId === clientId && this.connectedPath) {
      return this.connectedPath;
    }
    await this.close();
    this.clientId = clientId;

    const candidates = this.socketPaths ?? discordIpcCandidates();
    const errors: string[] = [];
    for (const candidate of candidates) {
      if (!candidate.startsWith("\\\\.\\pipe\\") && !existsSync(candidate)) {
        continue;
      }
      try {
        await this.open(candidate, clientId);
        this.connectedPath = candidate;
        return candidate;
      } catch (error) {
        errors.push(
          `${candidate}: ${error instanceof Error ? error.message : String(error)}`,
        );
        await this.close();
      }
    }

    throw new Error(
      errors.length === 0
        ? "Discord is not running. Start Discord or Vesktop, then retry."
        : `Could not connect to Discord IPC. ${errors.join("; ")}`,
    );
  }

  async setActivity(activity: DiscordActivityPayload | null): Promise<void> {
    if (!this.connected) {
      throw new Error("Discord IPC is not connected");
    }
    await this.request({
      cmd: "SET_ACTIVITY",
      args: {
        pid: this.pid,
        activity,
      },
    });
  }

  async close(): Promise<void> {
    const socket = this.socket;
    this.socket = null;
    this.connectedPath = null;
    this.buffer = Buffer.alloc(0);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Discord IPC closed"));
    }
    this.pending.clear();
    if (!socket) return;
    await new Promise<void>((resolve) => {
      socket.once("close", () => resolve());
      socket.destroy();
      if (socket.destroyed) resolve();
    });
  }

  private async open(socketPath: string, clientId: string): Promise<void> {
    const socket = await connectSocket(socketPath, this.connectTimeoutMs);
    this.socket = socket;
    socket.on("data", (chunk) => this.onData(chunk));
    socket.on("error", (error) => this.failAll(error));
    socket.on("close", () => this.failAll(new Error("Discord IPC closed")));

    const ready = this.waitForReady();
    socket.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: clientId }));
    await ready;
  }

  private waitForReady(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("Discord IPC handshake timed out"));
      }, this.requestTimeoutMs);
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onFail = (error: Error) => {
        cleanup();
        reject(error);
      };
      const cleanup = () => {
        clearTimeout(timer);
        this.socket?.off("discord-ready", onReady);
        this.socket?.off("discord-fail", onFail);
      };
      this.socket?.once("discord-ready", onReady);
      this.socket?.once("discord-fail", onFail);
    });
  }

  private request(payload: Record<string, unknown>): Promise<unknown> {
    const socket = this.socket;
    if (!socket || socket.destroyed) {
      return Promise.reject(new Error("Discord IPC is not connected"));
    }
    const nonce = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        reject(new Error("Discord IPC request timed out"));
      }, this.requestTimeoutMs);
      this.pending.set(nonce, { resolve, reject, timer });
      socket.write(encodeFrame(OP_FRAME, { ...payload, nonce }));
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const decoded = decodeFrames(this.buffer);
    this.buffer = Buffer.from(decoded.rest);
    for (const frame of decoded.frames) {
      this.onFrame(frame.opcode, frame.payload);
    }
  }

  private onFrame(opcode: number, payload: unknown): void {
    if (opcode === OP_PING) {
      this.socket?.write(encodeFrame(OP_PONG, payload));
      return;
    }
    if (opcode === OP_CLOSE) {
      const message =
        payload && typeof payload === "object" && "message" in payload
          ? String((payload as { message: unknown }).message)
          : "Discord closed the IPC connection";
      this.socket?.emit("discord-fail", new Error(message));
      this.failAll(new Error(message));
      return;
    }
    if (opcode !== OP_FRAME || payload === null || typeof payload !== "object") {
      return;
    }
    const message = payload as {
      cmd?: string;
      evt?: string | null;
      nonce?: string | null;
      data?: { message?: string };
    };
    if (message.cmd === "DISPATCH" && message.evt === "READY") {
      this.socket?.emit("discord-ready");
      return;
    }
    if (typeof message.nonce === "string") {
      const pending = this.pending.get(message.nonce);
      if (!pending) return;
      this.pending.delete(message.nonce);
      clearTimeout(pending.timer);
      if (message.evt === "ERROR") {
        pending.reject(
          new Error(message.data?.message ?? "Discord rejected the presence update"),
        );
        return;
      }
      pending.resolve(payload);
    }
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

function connectSocket(socketPath: string, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Timed out connecting to ${socketPath}`));
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
