import { experimental_threadDisplayTitle } from "@get-bb/plugin-sdk";

export const DISCORD_TEXT_MAX = 128;
export const DISCORD_TEXT_MIN = 2;

export type PresenceThread = {
  id: string;
  title: string | null;
  titleFallback: string | null;
  projectId: string;
  statusChangedAt?: number;
  updatedAt: number;
  visibility: "hidden" | "visible";
};

export type DiscordActivity = {
  details: string;
  state: string;
  timestamps?: { start: number };
};

export type PresenceSnapshot = {
  details: string;
  state: string;
  startedAtMs: number | null;
  runningCount: number;
};

export function clipPresenceText(value: string, fallback: string): string {
  const trimmed = value.trim();
  const source = trimmed.length >= DISCORD_TEXT_MIN ? trimmed : fallback;
  if (source.length <= DISCORD_TEXT_MAX) return source;
  return `${source.slice(0, DISCORD_TEXT_MAX - 3)}...`;
}

export function threadTitle(thread: PresenceThread): string {
  return experimental_threadDisplayTitle({
    id: thread.id,
    title: thread.title,
    titleFallback: thread.titleFallback,
  });
}

export function buildPresenceSnapshot(args: {
  running: PresenceThread[];
  projectNames: ReadonlyMap<string, string>;
  showThreadTitles: boolean;
  showIdlePresence: boolean;
  idleStartedAtMs: number;
}): PresenceSnapshot | null {
  const visible = args.running.filter((thread) => thread.visibility !== "hidden");
  if (visible.length === 0) {
    if (!args.showIdlePresence) return null;
    return {
      details: "Idle",
      state: "bb",
      startedAtMs: args.idleStartedAtMs,
      runningCount: 0,
    };
  }

  const newest = [...visible].sort((left, right) => right.updatedAt - left.updatedAt)[0]!;
  const startedAtMs = Math.min(
    ...visible.map((thread) => thread.statusChangedAt ?? thread.updatedAt),
  );
  const projectName = args.projectNames.get(newest.projectId) ?? "bb";

  if (!args.showThreadTitles) {
    return {
      details: "Working in bb",
      state: runningThreadCountLabel(visible.length),
      startedAtMs,
      runningCount: visible.length,
    };
  }

  if (visible.length === 1) {
    return {
      details: clipPresenceText(threadTitle(newest), "Working in bb"),
      state: clipPresenceText(projectName, "bb"),
      startedAtMs,
      runningCount: 1,
    };
  }

  return {
    details: `${visible.length} threads running`,
    state: clipPresenceText(threadTitle(newest), "Working in bb"),
    startedAtMs,
    runningCount: visible.length,
  };
}

export function runningThreadCountLabel(count: number): string {
  return count === 1 ? "1 thread running" : `${count} threads running`;
}

export function toDiscordActivity(snapshot: PresenceSnapshot): DiscordActivity {
  return {
    details: clipPresenceText(snapshot.details, "bb"),
    state: clipPresenceText(snapshot.state, "bb"),
    ...(snapshot.startedAtMs === null
      ? {}
      : { timestamps: { start: Math.floor(snapshot.startedAtMs / 1000) } }),
  };
}
