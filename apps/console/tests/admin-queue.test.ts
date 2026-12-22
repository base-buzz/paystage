import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// Every tab module reaches `server-only` through the Supabase helper. No test here opens a socket.
vi.mock("server-only", () => ({}));

import { summariseBacklog, type QueueRow } from "@/lib/admin-queue";

const NOW = Date.parse("2026-12-14T00:00:00.000Z");

function row(overrides: Partial<QueueRow> & { id: number }): QueueRow {
  return {
    title: `row ${overrides.id}`,
    gate: "none",
    claimed_by: null,
    lease_expires_at: null,
    filed_at: null,
    ...overrides,
  };
}

describe("find the oldest claimable row by filing time (#1167)", () => {
  it("orders on filed_at, not row number, and puts undated rows last by id", () => {
    const rows = [
      row({ id: 40, filed_at: "2026-12-10T00:00:00.000Z" }),
      row({ id: 10, filed_at: "2026-12-12T00:00:00.000Z" }),
      row({ id: 30, filed_at: "2026-12-01T00:00:00.000Z" }),
      row({ id: 20, filed_at: null }),
      row({ id: 5, filed_at: "not-a-date" }),
      row({ id: 60, filed_at: "2026-12-11T00:00:00.000Z" }),
    ];
    const backlog = summariseBacklog({ ok: true, rows }, NOW);
    expect(backlog.claimable.map((entry) => entry.id)).toEqual([30, 40, 60, 10, 5]);
    expect(backlog.claimableN).toBe(6);
  });

  it("keeps a live claim out and lets an expired lease back in", () => {
    const rows = [
      row({ id: 1, filed_at: "2026-12-01T00:00:00.000Z", claimed_by: "lane-a", lease_expires_at: "2026-12-14T01:00:00.000Z" }),
      row({ id: 2, filed_at: "2026-12-02T00:00:00.000Z", claimed_by: "lane-b", lease_expires_at: "2026-12-13T23:00:00.000Z" }),
      row({ id: 3, filed_at: "2026-12-03T00:00:00.000Z" }),
    ];
    const backlog = summariseBacklog({ ok: true, rows }, NOW);
    expect(backlog.claimable.map((entry) => entry.id)).toEqual([2, 3]);
    expect(backlog.claimableN).toBe(2);
  });

  it("picks the earliest-filed row per blocking gate, not the lowest id", () => {
    const rows = [
      row({ id: 100, gate: "money", filed_at: "2026-12-12T00:00:00.000Z" }),
      row({ id: 200, gate: "money", filed_at: "2026-12-01T00:00:00.000Z" }),
      row({ id: 50, gate: "identity", filed_at: null }),
      row({ id: 51, gate: "identity", filed_at: null }),
    ];
    const backlog = summariseBacklog({ ok: true, rows }, NOW);
    expect(backlog.oldestByGate).toEqual([
      { gate: "identity", id: 50, title: "row 50" },
      { gate: "money", id: 200, title: "row 200" },
    ]);
  });

  it("the live query selects filed_at and the panels no longer claim it is absent", () => {
    // #1138 moved the shared `backlog_rows` reader to admin-actions.ts so the BFF's actionable table
    // and the Queue tab read one query; the assertion follows it rather than duplicating the query.
    const lib = readFileSync(new URL("../src/lib/admin-actions.ts", import.meta.url), "utf8");
    expect(lib).toContain("select=id::text,title,gate,claimed_by,lease_expires_at,filed_at");
    const tab = readFileSync(new URL("../src/components/admin/tabs/QueueTab.tsx", import.meta.url), "utf8");
    expect(tab).not.toContain("no filed timestamp");
    expect(tab).not.toContain("no filed/created timestamp");
    expect(tab).toContain("filed_at");
  });
});
