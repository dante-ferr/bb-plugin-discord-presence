import { describe, expect, it } from "vitest";
import {
  buildPresenceSnapshot,
  clipPresenceText,
  toDiscordActivity,
} from "./presence.js";

const thread = {
  id: "thr_1",
  title: "Enable BB discord rich presence",
  titleFallback: null,
  projectId: "proj_personal",
  updatedAt: 1_700_000_100_000,
  visibility: "visible" as const,
};

describe("clipPresenceText", () => {
  it("pads short values with the fallback", () => {
    expect(clipPresenceText("x", "bb")).toBe("bb");
  });

  it("truncates values longer than Discord's limit", () => {
    const value = "a".repeat(140);
    expect(clipPresenceText(value, "bb")).toHaveLength(128);
    expect(clipPresenceText(value, "bb").endsWith("...")).toBe(true);
  });
});

describe("buildPresenceSnapshot", () => {
  it("shows idle presence when nothing is running", () => {
    expect(
      buildPresenceSnapshot({
        running: [],
        projectNames: new Map(),
        showThreadTitles: true,
        showIdlePresence: true,
        idleStartedAtMs: 50,
      }),
    ).toEqual({
      details: "Idle",
      state: "bb",
      startedAtMs: 50,
      runningCount: 0,
    });
  });

  it("clears presence when idle presence is off", () => {
    expect(
      buildPresenceSnapshot({
        running: [],
        projectNames: new Map(),
        showThreadTitles: true,
        showIdlePresence: false,
        idleStartedAtMs: 50,
      }),
    ).toBeNull();
  });

  it("uses generic running text when titles are hidden", () => {
    expect(
      buildPresenceSnapshot({
        running: [thread],
        projectNames: new Map([["proj_personal", "Personal"]]),
        showThreadTitles: false,
        showIdlePresence: true,
        idleStartedAtMs: 50,
      }),
    ).toMatchObject({
      details: "Working in bb",
      state: "1 thread running",
      runningCount: 1,
    });
  });

  it("omits hidden threads", () => {
    expect(
      buildPresenceSnapshot({
        running: [{ ...thread, visibility: "hidden" }],
        projectNames: new Map(),
        showThreadTitles: true,
        showIdlePresence: true,
        idleStartedAtMs: 50,
      })?.details,
    ).toBe("Idle");
  });

  it("summarizes several running threads", () => {
    const snapshot = buildPresenceSnapshot({
      running: [
        thread,
        { ...thread, id: "thr_2", title: "Newer thread", updatedAt: thread.updatedAt + 10 },
      ],
      projectNames: new Map([["proj_personal", "Personal"]]),
      showThreadTitles: true,
      showIdlePresence: true,
      idleStartedAtMs: 50,
    });
    expect(snapshot).toMatchObject({
      details: "2 threads running",
      state: "Newer thread",
      runningCount: 2,
    });
    expect(
      buildPresenceSnapshot({
        running: [
          thread,
          { ...thread, id: "thr_2", title: "Newer thread", updatedAt: thread.updatedAt + 10 },
        ],
        projectNames: new Map([["proj_personal", "Personal"]]),
        showThreadTitles: false,
        showIdlePresence: true,
        idleStartedAtMs: 50,
      }),
    ).toMatchObject({
      details: "Working in bb",
      state: "2 threads running",
      runningCount: 2,
    });
    expect(toDiscordActivity(snapshot!).timestamps?.start).toBe(
      Math.floor(thread.updatedAt / 1000),
    );
  });
});
