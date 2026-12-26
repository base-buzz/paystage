import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MachineView } from "@/components/admin/tabs/MachineTab";
import { readLoopTelemetry, type LoopTelemetryRead } from "@/lib/admin-loop";
import { summariseScheduler, type MachineData } from "@/lib/admin-machine";
import { fixtureMachine } from "@/lib/admin-fixtures";

/**
 * #1169: the Machine tab prints the scheduler's last tick from `loop.events` where `kind='tick'`.
 * A missing tick is null and reads "not recorded", never a zero or the epoch.
 */

const MERGE_HEALTH: Extract<LoopTelemetryRead, { ok: true }>["mergeHealth"] = {
  state: "not_reported",
  asOf: null,
  window: null,
  claimed: null,
  live: null,
  stale: null,
  cap: null,
  oldestMinutes: null,
  conflict_rate: null,
  lanes_in_flight: null,
  claim_age: null,
  closures_by_day: null,
};

const OK_READ = (lastTick: string | null): LoopTelemetryRead => ({
  ok: true,
  generatedAt: "2026-12-14T08:52:00.000Z",
  lastTick,
  hours: [],
  sessions: [],
  queue: [],
  mergeHealth: MERGE_HEALTH,
});

describe("the scheduler summary carries last_tick", () => {
  it("keeps a recorded tick and keeps a missing one null", () => {
    expect(summariseScheduler(OK_READ("2026-12-14T08:45:00.000Z")).lastTick).toBe("2026-12-14T08:45:00.000Z");
    expect(summariseScheduler(OK_READ(null)).lastTick).toBeNull();
    expect(summariseScheduler({ ok: false, reason: "not_configured" }).lastTick).toBeNull();
    expect(
      summariseScheduler({ ok: false, reason: "unreachable" }, { at: "2026-12-14T08:52:00.000Z", rows: 3, states: null }).lastTick,
    ).toBeNull();
  });

  it("renders not recorded for a missing tick and prints the recorded tick when present", () => {
    const data: MachineData = fixtureMachine();
    const missing = renderToStaticMarkup(
      createElement(MachineView, { data: { ...data, scheduler: { ...data.scheduler, lastTick: null } } }),
    );
    const missingScheduler = missing.slice(missing.indexOf('data-panel="machine-scheduler"'));
    expect(missingScheduler).toContain("not recorded");
    expect(missingScheduler).not.toMatch(/data-figure[^>]*data-value="0"/);

    const recorded = renderToStaticMarkup(createElement(MachineView, { data }));
    const recordedScheduler = recorded.slice(recorded.indexOf('data-panel="machine-scheduler"'));
    expect(recordedScheduler).toMatch(/data-figure[^>]*data-value="[^"]*NZ(?:DT|ST)"/);
  });
});

describe("readLoopTelemetry parses last_tick without inventing a date", () => {
  const original = { url: process.env.LOOP_API_URL, token: process.env.LOOP_API_TOKEN };
  afterEach(() => {
    process.env.LOOP_API_URL = original.url;
    process.env.LOOP_API_TOKEN = original.token;
    vi.unstubAllGlobals();
  });

  const payload = (body: Record<string, unknown>) => {
    process.env.LOOP_API_URL = "https://loop.example";
    process.env.LOOP_API_TOKEN = "test-token";
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => body })));
    return readLoopTelemetry();
  };

  it("reads an ISO last_tick as UTC", async () => {
    const read = await payload({
      generated_at: "2026-12-14T08:52:00.000Z",
      last_tick: "2026-12-14T08:45:00.000Z",
      hours: [],
      sessions: [],
      queue: [],
    });
    expect(read.ok && read.lastTick).toBe("2026-12-14T08:45:00.000Z");
  });

  it("maps a null, missing, zero or garbage last_tick to null, never the epoch", async () => {
    for (const last_tick of [null, undefined, 0, "", "not-a-date"]) {
      const read = await payload({
        generated_at: "2026-12-14T08:52:00.000Z",
        ...(last_tick === undefined ? {} : { last_tick }),
        hours: [],
        sessions: [],
        queue: [],
      });
      expect(read.ok && read.lastTick, String(last_tick)).toBeNull();
    }
  });
});
