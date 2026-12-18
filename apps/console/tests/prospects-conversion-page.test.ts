import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  countProspects: vi.fn(),
  prospectHosts: vi.fn(),
  readProspectConversion: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {} }) }));
vi.mock("@/lib/prospects-query", () => ({
  countProspects: mocks.countProspects,
  prospectHosts: mocks.prospectHosts,
}));
vi.mock("@/lib/prospect-conversion", () => ({
  readProspectConversion: mocks.readProspectConversion,
}));
vi.mock("@/components/admin/ProspectsTable", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/admin/ProspectsTable")>();
  return { ...actual, ProspectsTable: () => null };
});

import ProspectsPage from "@/app/(admin)/prospects/page";
import { ProspectConversionCells, type ConversionFields } from "@/components/admin/ProspectsTable";
import type { ConversionSummary, HostConversion } from "@/lib/prospect-conversion-model";

const HOSTS = Array.from({ length: 106 }, (_, index) => `prospect-${index}.example`);

function summary(overrides: Partial<ConversionSummary> = {}): ConversionSummary {
  return {
    total: 106,
    minted: 3,
    minted_never_called: 2,
    converted: 1,
    wrapped: 2,
    uploaded: 1,
    live: 1,
    external_paid_calls: 2,
    last_external_call: "2026-12-15T08:10:00.000Z",
    mints_state: "ok",
    events_state: "ok",
    own_wallet_addresses: 11,
    as_of: "2026-12-15T09:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  mocks.countProspects.mockReset();
  mocks.prospectHosts.mockReset();
  mocks.readProspectConversion.mockReset();
});

describe("the Prospects tab renders the conversion count across the 106", () => {
  it("prints N of 106 with at least one external paid call and names the exclusion rule", async () => {
    mocks.countProspects.mockResolvedValue(106);
    mocks.prospectHosts.mockResolvedValue(HOSTS);
    mocks.readProspectConversion.mockResolvedValue({
      byHost: new Map<string, HostConversion>(),
      summary: summary(),
      mints: { ok: true, rows: [], reason: null },
      events: { ok: true, rows: [], reason: null },
      readAt: "2026-12-15T09:00:00.000Z",
      ownWalletAddresses: 11,
    });

    const html = renderToStaticMarkup(await ProspectsPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('data-conversion-count="1"');
    expect(html).toContain('data-conversion-total="106"');
    expect(html).toContain("1 of 106");
    expect(html).toContain("prospects have at least one external paid call");
    expect(html).toContain("minted");
    expect(html).toContain("wrapped");
    expect(html).toContain("uploaded");
    expect(html).toContain("minted but never called");
    expect(html).toContain("data/payments/known-payers.json");
    expect(html).toContain("by address, not by the caller");
    expect(html).toContain("not a ranking");
  });

  it("does not print a zero count when the events read failed", async () => {
    mocks.countProspects.mockResolvedValue(106);
    mocks.prospectHosts.mockResolvedValue(HOSTS);
    mocks.readProspectConversion.mockResolvedValue({
      byHost: new Map<string, HostConversion>(),
      summary: summary({
        converted: null,
        minted_never_called: null,
        external_paid_calls: null,
        last_external_call: null,
        events_state: "unreachable",
      }),
      mints: { ok: true, rows: [], reason: null },
      events: { ok: false, rows: [], reason: "unreachable" },
      readAt: "2026-12-15T09:00:00.000Z",
      ownWalletAddresses: 11,
    });

    const html = renderToStaticMarkup(await ProspectsPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("data-conversion-unreadable");
    expect(html).toContain("External paid calls were not read: the source did not answer.");
    expect(html).not.toContain("0 of 106");
    expect(html).not.toContain('data-conversion-count=');
  });
});

describe("the conversion cells distinguish the states", () => {
  const base: ConversionFields = {
    state: "never_minted",
    minted: false,
    mint_kind: null,
    minted_at: null,
    mint_count: 0,
    endpoint_url: null,
    endpoint_probe: "not_minted",
    endpoint_status: null,
    external_paid_calls: 0,
    last_external_call: null,
  };

  function cellHtml(overrides: Partial<ConversionFields>): string {
    return renderToStaticMarkup(
      createElement(
        "table",
        null,
        createElement("tbody", null, createElement("tr", null, createElement(ProspectConversionCells, { row: { ...base, ...overrides } }))),
      ),
    );
  }

  it("never minted: says never minted and shows no probe or call count", () => {
    const html = cellHtml({});
    expect(html).toContain("never minted");
    expect(html).toContain("—");
    expect(html).not.toContain("never called");
    expect(html).not.toContain("live ·");
  });

  it("minted but never called: says minted, names wrapped/uploaded, and says never called", () => {
    const html = cellHtml({
      state: "minted_never_called",
      minted: true,
      mint_kind: "wrapped",
      minted_at: "2026-12-14T01:00:00.000Z",
      mint_count: 1,
      endpoint_url: "https://mint402.xyz/api/hosted/mint-a",
      endpoint_probe: "unreachable",
      endpoint_status: 500,
      external_paid_calls: 0,
      last_external_call: null,
    });
    expect(html).toContain("minted");
    expect(html).toContain("wrapped");
    expect(html).toContain("never called");
    expect(html).toContain("unreachable");
    expect(html).toContain("HTTP 500");
    expect(html).toContain("never");
    expect(html).toContain('data-conversion-state="minted_never_called"');
  });

  it("converted: shows the paid-call count, live probe and last call in UTC", () => {
    const html = cellHtml({
      state: "converted",
      minted: true,
      mint_kind: "uploaded",
      minted_at: "2026-12-14T01:00:00.000Z",
      mint_count: 2,
      endpoint_url: "https://mint402.xyz/api/hosted/mint-a",
      endpoint_probe: "live",
      endpoint_status: 402,
      external_paid_calls: 3,
      last_external_call: "2026-12-15T08:10:00.000Z",
    });
    expect(html).toContain("uploaded");
    expect(html).toContain("converted");
    expect(html).toContain("3");
    expect(html).toContain("live · 402");
    expect(html).toContain("2026-12-15 08:10 UTC");
    expect(html).toContain('data-conversion-state="converted"');
  });

  it("unreadable: says not read instead of inventing a zero", () => {
    const html = cellHtml({
      state: "unknown",
      minted: null,
      endpoint_probe: "unknown",
      external_paid_calls: null,
    });
    expect(html).toContain("mint state not read");
    expect(html).toContain("not read");
    expect(html).not.toContain("never minted");
  });
});
