import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The payee-quiet lib reaches `server-only` and the Supabase helper; no test opens a socket.
vi.mock("server-only", () => ({}));
const supabase = vi.hoisted(() => ({ selectRowsStrict: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ selectRowsStrict: supabase.selectRowsStrict }));

import { LivenessHostRows } from "@/components/board-site/LivenessHostRows";
import {
  PAYEE_QUIET_MIN_DAYS,
  PAYEE_QUIET_NOTE,
  attachPayeeQuiet,
  daysBetweenDays,
  lastTransferByPayee,
  payeeQuietFlag,
  readPayeeActivity,
} from "@/lib/payee-quiet";

const PAYEE = "0x86e00a8f8248fb47d8e95d42d51dca0191dca4ac";

/** The R829 fixture: a 402 host whose payee took no transfer for 3 days. */
const LIVE_HOST = {
  host: "api.sevenfourone.studio",
  rootStatus: 404,
  discoveryStatus: 200,
  discoverySource: "x402",
  discoveryPath: "/.well-known/x402",
  discoverySourceUrl: "https://api.sevenfourone.studio/.well-known/x402",
  resourcesProbed: 2,
  resourcesTotal: 3,
  rootUrl: "https://api.sevenfourone.studio/",
  discoveryUrl: "https://api.sevenfourone.studio/.well-known/x402",
  handlerState: null,
  handlerKind: null,
  handlerSamplePath: null,
  handlerSampleStatus: null,
  payee: PAYEE,
  payees: [PAYEE],
  sampleCount: 1,
  multiPayee: false,
  zeroPayToRoutes: 0,
  payToLabels: [],
  state: "live" as const,
  live: true,
  resourceCount: 1,
  probedUrl: "https://api.sevenfourone.studio/events",
  probedUrls: ["https://api.sevenfourone.studio/events"],
  reason: "root 404, discovery 200, one resource answered 402",
};

describe("#1903 the payee-quiet flag is days since the last transfer, separate from liveness", () => {
  it("counts whole calendar days and flags a payee quiet from PAYEE_QUIET_MIN_DAYS", () => {
    expect(daysBetweenDays("2026-12-19", "2026-12-22")).toBe(3);
    expect(daysBetweenDays(null, "2026-12-22")).toBeNull();
    expect(PAYEE_QUIET_MIN_DAYS).toBe(2);
    expect(payeeQuietFlag("2026-12-19", "2026-12-22")).toEqual({
      quiet: true,
      days: 3,
      label: "no transfer in 3 days",
    });
    expect(payeeQuietFlag("2026-12-22", "2026-12-22")).toMatchObject({ quiet: false, days: 0, label: "transfer today" });
    expect(payeeQuietFlag("2026-12-21", "2026-12-22")).toMatchObject({ quiet: false, days: 1 });
    expect(payeeQuietFlag(null, "2026-12-22")).toBeNull();
  });

  it("keeps the newest run_date per payee from the dated payee sets", () => {
    const { lastTransfer, asOf } = lastTransferByPayee([
      { run_date: "2026-12-20", payee_set: [PAYEE.toUpperCase()] },
      { run_date: "2026-12-22", payee_set: ["0x1111111111111111111111111111111111111111"] },
      { run_date: "2026-12-21", payee_set: [PAYEE] },
      { run_date: "2026-12-19", payee_set: [PAYEE] },
    ]);
    expect(asOf).toBe("2026-12-22");
    expect(lastTransfer.get(PAYEE)).toBe("2026-12-21");
  });

  it("attaches the flag without touching the liveness state in either direction", () => {
    const quiet = attachPayeeQuiet([LIVE_HOST], new Map([[PAYEE, "2026-12-19"]]), "2026-12-22")[0];
    expect(quiet.state).toBe("live");
    expect(quiet.live).toBe(true);
    expect(quiet.payeeQuiet).toEqual({ quiet: true, days: 3, label: "no transfer in 3 days" });

    const recent = attachPayeeQuiet([LIVE_HOST], new Map([[PAYEE, "2026-12-22"]]), "2026-12-22")[0];
    expect(recent.state).toBe("live");
    expect(recent.payeeQuiet?.quiet).toBe(false);

    const unknown = attachPayeeQuiet([LIVE_HOST], new Map(), "2026-12-22")[0];
    expect(unknown.state).toBe("live");
    expect(unknown.payeeQuiet).toBeNull();
  });

  it("reads the payee sets from market_supply and names an unreadable table rather than an empty map", async () => {
    supabase.selectRowsStrict.mockResolvedValueOnce({
      ok: true,
      rows: [
        { run_date: "2026-12-22", payee_set: ["0x1111111111111111111111111111111111111111"] },
        { run_date: "2026-12-19", payee_set: [PAYEE] },
      ],
    });
    const ok = await readPayeeActivity();
    expect(ok.state).toBe("ok");
    expect(ok.asOf).toBe("2026-12-22");
    expect(ok.lastTransfer.get(PAYEE)).toBe("2026-12-19");

    supabase.selectRowsStrict.mockResolvedValueOnce({ ok: false, reason: "unreachable", status: 503 });
    const failed = await readPayeeActivity();
    expect(failed.state).toBe("unreachable");
    expect(failed.lastTransfer.size).toBe(0);
    expect(failed.asOf).toBeNull();
    expect(supabase.selectRowsStrict).toHaveBeenCalledWith("market_supply", expect.stringContaining("payee_set"));
  });
});

describe("#1903 the liveness rows show a 3-day payee gap as live + payee-quiet 3d", () => {
  it("renders the 402 host as Live with a separate payee-quiet badge", () => {
    const rows = attachPayeeQuiet([LIVE_HOST], new Map([[PAYEE, "2026-12-19"]]), "2026-12-22");
    const markup = renderToStaticMarkup(createElement(LivenessHostRows, { rows }));
    expect(markup).toContain('data-state="live"');
    expect(markup).toContain(">Live<");
    expect(markup).toContain('data-payee-quiet="true"');
    expect(markup).toContain('data-payee-quiet-days="3"');
    expect(markup).toContain("payee quiet · no transfer in 3 days");
    expect(markup).not.toContain('data-state="dead"');
    expect(markup).not.toContain('data-state="unknown"');
  });

  it("does not print a payee-quiet badge for a payee with a transfer today or no payee", () => {
    const rows = attachPayeeQuiet(
      [LIVE_HOST, { ...LIVE_HOST, host: "no-payee.example", payee: null, payees: [] }],
      new Map([[PAYEE, "2026-12-22"]]),
      "2026-12-22",
    );
    const markup = renderToStaticMarkup(createElement(LivenessHostRows, { rows }));
    expect(markup).not.toContain("data-payee-quiet");
    expect(markup).toContain('data-state="live"');
  });

  it("says a payee gap is not a liveness state", () => {
    expect(PAYEE_QUIET_NOTE).toContain("not a liveness state");
    expect(PAYEE_QUIET_NOTE).toContain("not a 5xx");
  });
});
