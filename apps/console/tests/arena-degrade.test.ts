/**
 * #734: the degrade path and the "unknown payee names no seller" rule, rendered rather than asserted.
 *
 * The done-when is specific: when the stream is unavailable the strip shows `arena-capture.generated.json` **and its
 * date**, so a reader can tell a committed capture from a live reading. The test renders the same view function the
 * page uses and checks the markup, not a helper's return value alone.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArenaLiveView } from "../src/components/arena/ArenaLive";
import {
  captureSummary,
  degradeLine,
  UNMAPPED_PAYEE_REASON,
  type CaptureSummary,
  type LiveSettlement,
} from "../src/lib/arena-live";

const SUMMARY = captureSummary();

function render(over: Partial<Parameters<typeof ArenaLiveView>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(ArenaLiveView, {
      mode: "live",
      block: 8123456,
      rows: [],
      flashBlock: false,
      flashIds: new Set<string>(),
      summary: SUMMARY,
      ...over,
    }),
  );
}

function settlement(over: Partial<LiveSettlement> = {}): LiveSettlement {
  return {
    id: "8123456:4",
    payer: "0x3333333333333333333333333333333333333333",
    payee: "0x1111111111111111111111111111111111111111",
    amountAtomic: "1234",
    amountUsdc: "0.001234",
    txHash: `0x${"a".repeat(64)}`,
    block: 8123456,
    logIndex: 4,
    seller: null,
    sellerUrl: null,
    provenance: "unknown",
    ...over,
  };
}

describe("the degrade path prints the committed capture and its date", () => {
  it("says it is a capture, not a live reading, and carries the capture date", () => {
    const line = degradeLine(SUMMARY);
    expect(line).toContain("committed capture of 2026-12-06");
    expect(line).toContain("not a live reading");
    expect(line).toContain("3,535 hosts");
  });

  it("renders that line and the capture's own numbers in the strip", () => {
    const html = render({ mode: "snapshot", block: null });
    expect(html).toContain("data-arena-degraded");
    expect(html).toContain("committed capture of 2026-12-06");
    expect(html).toContain("not a live reading");
    // The numbers are the capture's, printed with their unit — never a live-looking block height.
    expect(html).toContain(SUMMARY.reportedTransfers7d.toLocaleString("en-US"));
    expect(html).toContain("block —");
  });
});

describe("the capture summary is derived from the committed file", () => {
  it("counts the hosts and sums the observatory's per-host 7-day transfers", () => {
    expect(SUMMARY.hosts).toBe(3535);
    expect(SUMMARY.capturedOn).toBe("2026-12-06");
    expect(SUMMARY.reportedTransfers7d).toBeGreaterThan(0);
  });
});

describe("an unmapped payee names no seller", () => {
  it("prints `unknown` with the payee and the reason instead of a seller name or link", () => {
    const html = render({ rows: [settlement()] });
    expect(html).toContain("unknown · 0x1111…1111");
    expect(html).toContain(UNMAPPED_PAYEE_REASON);
    expect(html).not.toContain("arena-live-seller");
  });

  it("links a real seller only when the server mapped the payee", () => {
    const html = render({
      rows: [settlement({ seller: "seller.example", sellerUrl: "https://seller.example", provenance: "external" })],
    });
    expect(html).toContain('href="https://seller.example"');
    expect(html).toContain("seller.example");
    expect(html).not.toContain("unknown ·");
  });
});

describe("the rendered flash is per value", () => {
  it("leaves both the block and an unchanged row still", () => {
    const html = render({ rows: [settlement()], flashBlock: false, flashIds: new Set() });
    expect(html).not.toContain("is-flash");
  });

  it("flashes the block when only the block changed", () => {
    const html = render({ rows: [], flashBlock: true, flashIds: new Set() });
    expect(html).toMatch(/arena-live-block arena-live-num is-flash/);
    expect(html).not.toContain("arena-live-row is-flash");
  });

  it("flashes only the row whose id is new", () => {
    const html = render({
      rows: [settlement({ id: "8123456:4" }), settlement({ id: "8123456:2", txHash: `0x${"b".repeat(64)}` })],
      flashBlock: false,
      flashIds: new Set(["8123456:4"]),
    });
    expect(html).toContain('data-arena-live-row="8123456:4"');
    expect(html).toMatch(/arena-live-row is-flash" data-arena-live-row="8123456:4"/);
    expect(html).not.toMatch(/arena-live-row is-flash" data-arena-live-row="8123456:2"/);
  });
});

// Keep the type import honest: the fixture must satisfy the same shape the component renders.
const _summary: CaptureSummary = SUMMARY;
void _summary;
