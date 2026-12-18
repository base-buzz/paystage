import { beforeEach, describe, expect, it, vi } from "vitest";

const supabase = vi.hoisted(() => ({
  selectRowsStrict: vi.fn(),
  insertRow: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  selectRowsStrict: supabase.selectRowsStrict,
  insertRow: supabase.insertRow,
}));

import {
  OWN_WALLET_ADDRESSES,
  OWN_WALLET_SET,
  buildHostConversions,
  conversionSourceSentence,
  describeEndpointProbe,
  describeMintState,
  hostedToolForSlug,
  isExternalPayer,
  mintHost,
  mintKind,
  normaliseHost,
  slugFromHostedTool,
  summariseConversion,
  type HostedPaidEventLike,
  type MintRequestLike,
} from "@/lib/prospect-conversion-model";
import {
  HOSTED_PAID_EVENTS_QUERY_PREFIX,
  MINT_REQUESTS_QUERY,
  hostedPaidEventsQuery,
  probeEndpoint,
  readProspectConversion,
} from "@/lib/prospect-conversion";
import { buildHostedPaidEvent, recordHostedPaidCall } from "@/lib/hosted-paid-events";

const TREASURY = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";
const LOADGEN = "0xC64A71E150Cd21EBC4b12695850bED6B067743Bc";
const EXTERNAL = "0x9999999999999999999999999999999999999999";

function mint(overrides: Partial<MintRequestLike> = {}): MintRequestLike {
  return {
    id: "mint-row-1",
    created_at: "2026-12-14T01:00:00.000Z",
    source_url: "https://www.example.com/data",
    final_url: "https://www.example.com/data",
    endpoint_slug: "mint-a",
    endpoint_url: "https://mint402.xyz/api/hosted/mint-a",
    ...overrides,
  };
}

function event(overrides: Partial<HostedPaidEventLike> = {}): HostedPaidEventLike {
  return {
    ts: "2026-12-15T07:55:57.000Z",
    payer: EXTERNAL,
    tool: "hosted:mint-a",
    decision: "settled",
    source: "unknown-agent",
    ...overrides,
  };
}

beforeEach(() => {
  supabase.selectRowsStrict.mockReset();
  supabase.insertRow.mockReset();
});

describe("own wallets are excluded by address, not by source label", () => {
  it("loads the committed known-payers list and compares addresses case-insensitively", () => {
    expect(OWN_WALLET_ADDRESSES.length).toBeGreaterThanOrEqual(2);
    expect(OWN_WALLET_SET.has(TREASURY.toLowerCase())).toBe(true);
    expect(isExternalPayer(TREASURY)).toBe(false);
    expect(isExternalPayer(TREASURY.toUpperCase())).toBe(false);
    expect(isExternalPayer(LOADGEN.toLowerCase())).toBe(false);
    expect(isExternalPayer(EXTERNAL)).toBe(true);
    expect(isExternalPayer(null)).toBe(false);
    expect(isExternalPayer("")).toBe(false);
  });

  it("does not trust the source header: an own payer labelled unknown-agent is excluded, and a non-own payer is counted even if labelled our-probe", () => {
    const rows = buildHostConversions({
      hosts: ["example.com"],
      mints: [mint()],
      events: [
        event({ payer: TREASURY, source: "unknown-agent" }),
        event({ payer: LOADGEN, source: "real" }),
        event({ payer: EXTERNAL, source: "our-probe" }),
      ],
      probes: new Map([["https://mint402.xyz/api/hosted/mint-a", { state: "live", status: 402, checkedAt: "2026-12-15T09:00:00Z" }]]),
    });
    const row = rows.get("example.com")!;
    expect(row.external_paid_calls).toBe(1);
    expect(row.state).toBe("converted");
  });
});

describe("minted but never called is not the same as never minted", () => {
  const hosts = Array.from({ length: 106 }, (_, index) => `prospect-${index}.example`);
  const mints: MintRequestLike[] = [
    mint({ source_url: "https://www.prospect-0.example/data", final_url: "https://www.prospect-0.example/data", endpoint_slug: "mint-a", created_at: "2026-12-14T01:00:00Z" }),
    mint({ source_url: "https://prospect-1.example/data", final_url: "https://prospect-1.example/data", endpoint_slug: "mint-b", endpoint_url: "https://mint402.xyz/api/hosted/mint-b", created_at: "2026-12-14T02:00:00Z" }),
    mint({ source_url: "upload://www.prospect-2.example/data.csv", final_url: "prospect-2.example", endpoint_slug: "mint-c", endpoint_url: "https://mint402.xyz/api/hosted/mint-c", created_at: "2026-12-14T03:00:00Z" }),
  ];
  const events: HostedPaidEventLike[] = [
    event({ ts: "2026-12-15T07:55:57Z", payer: EXTERNAL, tool: "hosted:mint-a" }),
    event({ ts: "2026-12-15T08:10:00Z", payer: EXTERNAL, tool: "hosted:mint-a" }),
    event({ ts: "2026-12-15T09:00:00Z", payer: TREASURY, tool: "hosted:mint-a", source: "unknown-agent" }),
    event({ ts: "2026-12-15T09:05:00Z", payer: LOADGEN, tool: "hosted:mint-b", source: "unknown-agent" }),
    event({ ts: "2026-12-15T09:10:00Z", payer: EXTERNAL, tool: "hosted:mint-c", decision: "do_not_pay" }),
    event({ ts: "2026-12-15T09:15:00Z", payer: EXTERNAL, tool: "hosted:not-a-mint" }),
  ];
  const probes = new Map([
    ["https://mint402.xyz/api/hosted/mint-a", { state: "live" as const, status: 402, checkedAt: "2026-12-15T09:00:00Z" }],
    ["https://mint402.xyz/api/hosted/mint-b", { state: "unreachable" as const, status: 500, checkedAt: "2026-12-15T09:00:00Z" }],
  ]);
  const byHost = buildHostConversions({ hosts, mints, events, probes });
  const summary = summariseConversion({
    hosts,
    byHost,
    mints_state: "ok",
    events_state: "ok",
    as_of: "2026-12-15T09:00:00.000Z",
  });

  it("renders the total conversion count across the 106", () => {
    expect(summary.total).toBe(106);
    expect(summary.converted).toBe(1);
    expect(summary.minted).toBe(3);
    expect(summary.wrapped).toBe(2);
    expect(summary.uploaded).toBe(1);
    expect(summary.minted_never_called).toBe(2);
    expect(summary.external_paid_calls).toBe(2);
    expect(summary.last_external_call).toBe("2026-12-15T08:10:00.000Z");
    expect(summary.live).toBe(1);
    expect(summary.own_wallet_addresses).toBe(OWN_WALLET_ADDRESSES.length);
  });

  it("keeps the three states distinct, with distinct text", () => {
    const converted = byHost.get("prospect-0.example")!;
    const mintedNeverCalled = byHost.get("prospect-1.example")!;
    const uploadedNeverCalled = byHost.get("prospect-2.example")!;
    const neverMinted = byHost.get("prospect-3.example")!;

    expect(converted.state).toBe("converted");
    expect(mintedNeverCalled.state).toBe("minted_never_called");
    expect(uploadedNeverCalled.state).toBe("minted_never_called");
    expect(neverMinted.state).toBe("never_minted");

    expect(describeMintState(neverMinted)).toBe("never minted");
    expect(describeMintState(mintedNeverCalled)).toBe("minted · wrapped · never called");
    expect(describeMintState(uploadedNeverCalled)).toBe("minted · uploaded · never called");
    expect(describeMintState(converted)).toBe("minted · wrapped · converted");
    expect(describeMintState(mintedNeverCalled)).not.toBe(describeMintState(neverMinted));

    expect(describeEndpointProbe(converted)).toBe("live · 402");
    expect(describeEndpointProbe(mintedNeverCalled)).toBe("unreachable · HTTP 500");
    expect(describeEndpointProbe(uploadedNeverCalled)).toBe("not probed");
    expect(describeEndpointProbe(neverMinted)).toBe("—");

    expect(converted.external_paid_calls).toBe(2);
    expect(mintedNeverCalled.external_paid_calls).toBe(0);
    expect(uploadedNeverCalled.external_paid_calls).toBe(0);
    expect(neverMinted.external_paid_calls).toBe(0);
  });
});

describe("unreadable sources are named, never rendered as zero", () => {
  it("an unreadable events log makes the conversion count null while minted state stays known", () => {
    const byHost = buildHostConversions({
      hosts: ["minted.example", "never.example"],
      mints: [mint({ source_url: "https://minted.example/x", final_url: "https://minted.example/x" })],
      events: null,
      probes: new Map([["https://mint402.xyz/api/hosted/mint-a", { state: "live", status: 402, checkedAt: "2026-12-15T09:00:00Z" }]]),
    });
    expect(byHost.get("minted.example")!.state).toBe("unknown");
    expect(byHost.get("minted.example")!.external_paid_calls).toBeNull();
    expect(byHost.get("minted.example")!.minted).toBe(true);
    expect(byHost.get("never.example")!.state).toBe("never_minted");

    const summary = summariseConversion({
      hosts: ["minted.example", "never.example"],
      byHost,
      mints_state: "ok",
      events_state: "unreachable",
      as_of: "2026-12-15T09:00:00.000Z",
    });
    expect(summary.converted).toBeNull();
    expect(summary.minted).toBe(1);
    expect(summary.minted_never_called).toBeNull();
    expect(summary.events_state).toBe("unreachable");
    expect(conversionSourceSentence(summary)).toContain("External paid calls were not read");
  });

  it("an unreadable mint table marks every row unknown rather than never minted", () => {
    const byHost = buildHostConversions({ hosts: ["example.com"], mints: null, events: [] });
    const row = byHost.get("example.com")!;
    expect(row.state).toBe("unknown");
    expect(row.minted).toBeNull();
    expect(row.endpoint_probe).toBe("unknown");
    const summary = summariseConversion({
      hosts: ["example.com"],
      byHost,
      mints_state: "no_service_key",
      events_state: "ok",
      as_of: "2026-12-15T09:00:00.000Z",
    });
    expect(summary.minted).toBeNull();
    expect(summary.converted).toBeNull();
    expect(conversionSourceSentence(summary)).toContain("Minted endpoints were not read");
  });
});

describe("host matching and mint kind", () => {
  it("folds www/case/port for the same host and never matches a subdomain", () => {
    expect(normaliseHost("https://WWW.Example.COM:443/path")).toBe("example.com");
    expect(normaliseHost("www.example.com.")).toBe("example.com");
    expect(mintHost(mint({ source_url: "https://example.com/a", final_url: "https://www.example.com/a" }))).toBe("example.com");
    expect(mintKind(mint({ source_url: "https://example.com/a" }))).toBe("wrapped");
    expect(mintKind(mint({ source_url: "upload://example.com/a.csv" }))).toBe("uploaded");
    expect(mintHost(mint({ source_url: "upload://example.com/a.csv" }))).toBe("example.com");

    const sub = buildHostConversions({
      hosts: ["example.com"],
      mints: [mint({ source_url: "https://api.example.com/a", final_url: "https://api.example.com/a" })],
      events: [],
    });
    expect(sub.get("example.com")!.state).toBe("never_minted");
  });

  it("uses one hosted: namespace for the tool and its reverse", () => {
    expect(hostedToolForSlug("Mint-ABC")).toBe("hosted:mint-abc");
    expect(slugFromHostedTool("hosted:mint-abc")).toBe("mint-abc");
    expect(slugFromHostedTool("evaluate_mcp_payment")).toBeNull();
  });
});

describe("the reader joins mint_requests and hosted paid events and probes only minted endpoints", () => {
  it("reads both tables with the documented filters, probes the minted endpoint, and returns a converted row", async () => {
    supabase.selectRowsStrict.mockImplementation(async (table: string) => {
      if (table === "mint_requests") {
        return { ok: true, rows: [mint({ source_url: "https://www.Example.com/data", final_url: "https://www.Example.com/data" })] };
      }
      if (table === "events") return { ok: true, rows: [event()] };
      return { ok: false, reason: "unreachable" };
    });
    const fetchImpl = vi.fn(async (_url: string | URL | Request) => new Response(null, { status: 402 }));

    const read = await readProspectConversion(["www.example.com", "never.example"], {
      now: Date.parse("2026-12-15T09:00:00.000Z"),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(supabase.selectRowsStrict).toHaveBeenCalledWith("mint_requests", MINT_REQUESTS_QUERY);
    const eventsCall = supabase.selectRowsStrict.mock.calls.find(([table]) => table === "events");
    expect(eventsCall?.[1]).toBe(hostedPaidEventsQuery(0));
    expect(HOSTED_PAID_EVENTS_QUERY_PREFIX).toContain("decision=in.(settled,pay)");
    expect(HOSTED_PAID_EVENTS_QUERY_PREFIX).toContain("tool=like.hosted:*");

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe("https://mint402.xyz/api/hosted/mint-a");
    expect(read.byHost.get("example.com")!.state).toBe("converted");
    expect(read.byHost.get("example.com")!.endpoint_probe).toBe("live");
    expect(read.byHost.get("never.example")!.state).toBe("never_minted");
    expect(read.summary.converted).toBe(1);
    expect(read.summary.total).toBe(2);
  });

  it("treats a non-402 answer or a network error as unreachable", async () => {
    const notChallenge = await probeEndpoint("https://mint402.xyz/api/hosted/a", (async () => new Response(null, { status: 500 })) as typeof fetch);
    expect(notChallenge).toMatchObject({ state: "unreachable", status: 500 });
    const failed = await probeEndpoint("https://mint402.xyz/api/hosted/a", (async () => {
      throw new Error("no answer");
    }) as typeof fetch);
    expect(failed).toMatchObject({ state: "unreachable", status: null });
  });
});

describe("a hosted paid call writes the event the conversion join reads", () => {
  const endpoint = {
    slug: "mint-a",
    price_micro_usd: 5000,
    pay_to: "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
    network: "eip155:8453",
  };

  it("puts the slug in tool, the payer lower-cased, and names 402board's own provenance label", () => {
    const row = buildHostedPaidEvent({
      endpoint,
      transaction: "0xtx",
      payer: EXTERNAL.toUpperCase(),
      sourceHeader: "our-probe",
      requestId: "req-1",
      latencyMs: 12.4,
    });
    expect(row).toMatchObject({
      source: "our-probe",
      tool: "hosted:mint-a",
      decision: "settled",
      reason_codes: [],
      network: "eip155:8453",
      amount_usdc: 0.005,
      pay_to: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
      tx_hash: "0xtx",
      payer: EXTERNAL.toLowerCase(),
      request_id: "req-1",
      caller_provenance: "unknown",
    });
    expect(row.latency_ms).toBe(12.4);
  });

  it("never throws when the event write fails", async () => {
    supabase.insertRow.mockResolvedValueOnce({ ok: false, reason: "unreachable" });
    await expect(
      recordHostedPaidCall({
        endpoint,
        transaction: "0xtx",
        payer: EXTERNAL,
        sourceHeader: null,
        requestId: null,
      }),
    ).resolves.toBe(false);
    supabase.insertRow.mockRejectedValueOnce(new Error("network"));
    await expect(
      recordHostedPaidCall({
        endpoint,
        transaction: "0xtx",
        payer: EXTERNAL,
        sourceHeader: null,
        requestId: null,
      }),
    ).resolves.toBe(false);
    supabase.insertRow.mockResolvedValueOnce({ ok: true, row: {} });
    await expect(
      recordHostedPaidCall({
        endpoint,
        transaction: "0xtx",
        payer: EXTERNAL,
        sourceHeader: null,
        requestId: null,
      }),
    ).resolves.toBe(true);
  });
});
