import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Both the panel's host module and the chart primitive are server/client boundaries; they are dissolved here as the other component tests do.
vi.mock("server-only", () => ({}));

// The real AreaLine wraps apexcharts, a browser chart library. The panel's contract is which series it hands the chart, so this stub records
// that and the test asserts one card per series rather than an SVG.
vi.mock("@/components/charts/AreaLine", async () => {
  const React = await import("react");
  return {
    AreaLine: ({ ariaLabel }: { ariaLabel?: string }) =>
      React.createElement("div", { "data-stub-chart": ariaLabel ?? "" }),
  };
});

vi.mock("@/lib/loop-telemetry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/loop-telemetry")>();
  return { ...actual, readLoopTelemetry: vi.fn() };
});

import { LoopPerformance } from "@/components/admin/LoopPerformance";
import { readLoopTelemetry } from "@/lib/loop-telemetry";

const read = vi.mocked(readLoopTelemetry);

const PAYLOAD = {
  generated_at: "2026-12-12T04:00:00.000Z",
  hours: [
    { hour: "2026-12-12T03:00:00.000Z", closed_total: 4, goodput: 0.8, jam: false, max_concurrent_lanes: 2 },
    { hour: "2026-12-12T02:00:00.000Z", closed_total: 3, goodput: null, jam: true, max_concurrent_lanes: 5 },
  ],
};

beforeEach(() => {
  read.mockReset();
});

describe("the dashboard root's loop-performance panel", () => {
  it("draws all four named series, not a subset", async () => {
    read.mockResolvedValue({
      ok: true,
      body: PAYLOAD,
      text: JSON.stringify(PAYLOAD),
      computedAt: PAYLOAD.generated_at,
    });

    const html = renderToStaticMarkup(await LoopPerformance());

    for (const field of ["closures_per_hour", "goodput", "jam", "lanes"]) {
      expect(html).toContain(`data-loop-series="${field}"`);
    }
    // Each card is bound to the host field it reads, so a rename on either side is a failing test rather than a silently empty chart.
    for (const hostField of ["closed_total", "goodput", "jam", "max_concurrent_lanes"]) {
      expect(html).toContain(`data-host-field="${hostField}"`);
    }
    expect(html).toContain("Loop performance");
    expect(html.match(/data-stub-chart=/g)).toHaveLength(4);
  });

  it("draws no series when the host is unreachable", async () => {
    read.mockResolvedValue({ ok: false, reason: "unreachable" });

    const html = renderToStaticMarkup(await LoopPerformance());

    expect(html).toContain('data-loop-state="unreachable"');
    expect(html).not.toContain("data-loop-series=");
    expect(html).not.toContain("data-stub-chart=");
  });

  it("draws no series when the host returns no hourly rows", async () => {
    read.mockResolvedValue({ ok: true, body: { generated_at: PAYLOAD.generated_at, hours: [] }, text: "{}", computedAt: null });

    const html = renderToStaticMarkup(await LoopPerformance());

    expect(html).toContain('data-loop-state="no_hours"');
    expect(html).not.toContain("data-loop-series=");
  });
});
