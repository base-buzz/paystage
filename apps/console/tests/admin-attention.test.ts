import { describe, expect, it, vi } from "vitest";

import {
  planAttentionResponse,
  respondToAttention,
  type AttentionDeps,
  type AttentionEvent,
  type AttentionPlan,
} from "@/lib/admin-attention";
import type { AttentionReason } from "@/lib/admin-overview";

const NOW = Date.parse("2026-12-14T09:00:00.000Z");
const iso = new Date(NOW).toISOString();

const configMissing: AttentionReason = {
  key: "config_missing:loop_api",
  class: "config_missing",
  message: "the loop API is not configured",
};
const sourceStale: AttentionReason = {
  key: "source_stale:live_pages",
  class: "source_stale",
  message: "live pages source stale — as of 2026-12-14",
  asOf: "2026-12-14",
};
const trueQuiet: AttentionReason = {
  key: "true_quiet:quiet.example",
  class: "true_quiet",
  message: "quiet.example has had no event for over 24h (had 8 calls in the prior 7 days)",
  surface: "quiet.example",
  calls_7d: 8,
};
const incident: AttentionReason = { key: "incident:open:2", class: "incident", message: "2 open incidents" };

function fakeDeps(overrides: Partial<AttentionDeps> = {}) {
  const events: AttentionEvent[] = [];
  const fileRow = vi.fn(async (plan: AttentionPlan) => ({ id: 1900 + fileRow.mock.calls.length, state: "open" }));
  const runJob = vi.fn(async () => ({ ok: true }));
  const messageCos = vi.fn(async () => undefined);
  const existingRow = vi.fn(async () => null);
  const deps: AttentionDeps = {
    existingRow,
    fileRow,
    runJob,
    messageCos,
    recordEvent: async (event) => {
      events.push(event);
    },
    now: () => NOW,
    ...overrides,
  };
  return { deps, events, fileRow, runJob, messageCos, existingRow };
}

describe("the attention classifier → one response per reason", () => {
  it("maps config_missing to a row, never an incident", () => {
    const plan = planAttentionResponse(configMissing);
    expect(plan.action).toBe("row");
    expect(plan.title).toContain("LOOP_API_URL");
    expect(plan.doneWhen).toContain("closures card");
  });

  it("maps source_stale to the live_pages refresh job", () => {
    expect(planAttentionResponse(sourceStale)).toMatchObject({ action: "job", job: "live_pages_refresh" });
  });

  it("maps true_quiet to one row per surface with a probe done-when", () => {
    const plan = planAttentionResponse(trueQuiet);
    expect(plan.action).toBe("row");
    expect(plan.key).toBe("true_quiet:quiet.example");
    expect(plan.title).toContain("Surface quiet.example quiet");
    expect(plan.doneWhen).toContain("404 / no 402 / demand_host missing from the classifier");
  });

  it("maps incident to a cos message", () => {
    expect(planAttentionResponse(incident)).toMatchObject({ action: "cos", message: "2 open incidents" });
  });

  it("produces exactly one action and one recorded event for every class", async () => {
    const { deps, events, fileRow, runJob, messageCos } = fakeDeps();
    const outcomes = await respondToAttention([configMissing, sourceStale, trueQuiet, incident], deps);

    expect(outcomes.map((outcome) => outcome.action)).toEqual(["row", "job", "row", "cos"]);
    expect(fileRow).toHaveBeenCalledTimes(2);
    expect(runJob).toHaveBeenCalledTimes(1);
    expect(messageCos).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(4);
    expect(events.map((event) => event.class)).toEqual(["config_missing", "source_stale", "true_quiet", "incident"]);
    expect(events.every((event) => event.recorded_at === iso)).toBe(true);
    expect(events[0]?.row_id).toBe(1901);
    expect(events[2]?.row_id).toBe(1902);
    expect(events[1]).toMatchObject({ action: "job", job: "live_pages_refresh", job_ok: true });
    expect(events[3]).toMatchObject({ action: "cos", row_id: null });
  });

  it("dedupes a true_quiet surface that already has a row and links that row instead", async () => {
    const existingRow = vi.fn(async (plan: AttentionPlan) =>
      plan.key === "true_quiet:quiet.example" ? { id: 1717, state: "open" } : null,
    );
    const { deps, events, fileRow } = fakeDeps({ existingRow });
    const outcomes = await respondToAttention([trueQuiet], deps);

    expect(fileRow).not.toHaveBeenCalled();
    expect(outcomes[0]).toMatchObject({ action: "row", row_id: 1717, row_state: "open", deduped: true });
    expect(events).toHaveLength(1);
    expect(events[0]?.row_id).toBe(1717);
  });

  it("turns a failed refresh job into one row carrying the error", async () => {
    const { deps, events, fileRow } = fakeDeps({ runJob: vi.fn(async () => ({ ok: false, error: "psql exit 2" })) });
    const outcomes = await respondToAttention([sourceStale], deps);

    expect(fileRow).toHaveBeenCalledTimes(1);
    expect(fileRow.mock.calls[0]?.[0]).toMatchObject({ action: "row" });
    expect(fileRow.mock.calls[0]?.[0]?.title).toContain("psql exit 2");
    expect(outcomes[0]).toMatchObject({ action: "row", job: "live_pages_refresh", job_ok: false, error: "psql exit 2" });
    expect(events).toHaveLength(1);
    expect(events[0]?.action).toBe("row");
  });
});
