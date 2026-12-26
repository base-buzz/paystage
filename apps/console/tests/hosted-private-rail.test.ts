import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  selectRows: vi.fn(),
  isSupabaseConfigured: vi.fn(() => true),
  listActiveTakedowns: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  selectRows: mocks.selectRows,
  isSupabaseConfigured: mocks.isSupabaseConfigured,
}));
vi.mock("@/lib/mint/takedown-store", () => ({
  listActiveTakedowns: mocks.listActiveTakedowns,
  activeTakedownFor: vi.fn(),
  readTakedown: vi.fn(),
  insertTakedown: vi.fn(),
  setTakedownActive: vi.fn(),
}));

import { hostedEndpointView } from "@/lib/mint/contract";
import { readHostedEndpoint } from "@/lib/hosted-registry";

const PAY_TO = "0x1111111111111111111111111111111111111111";
const CORE_ROW = {
  slug: "mint-private",
  price_micro_usd: "5000",
  handler: "echo",
  pay_to: PAY_TO,
  network: "eip155:8453",
  created_at: "2026-12-15T00:00:00.000Z",
  source_url: null,
  source_provenance: null,
  data_kind: null,
  price_basis: null,
};

describe("hosted registry tolerates an unapplied private_rail column", () => {
  beforeEach(() => {
    mocks.selectRows.mockReset();
    mocks.listActiveTakedowns.mockReset();
    mocks.listActiveTakedowns.mockResolvedValue({ ok: true, bySlug: new Map(), rows: [] });
  });

  it("reads the endpoint on the standard rail when the private_rail query fails (42703)", async () => {
    mocks.selectRows.mockImplementation(async (_table: string, query: string) =>
      query.includes("private_rail") ? null : [CORE_ROW],
    );
    const result = await readHostedEndpoint("mint-private");
    expect(result.ok).toBe(true);
    if (!result.ok || !result.endpoint) return;
    expect(result.endpoint.slug).toBe("mint-private");
    expect(result.endpoint.private_rail).toBeNull();
    expect(mocks.selectRows).toHaveBeenCalledTimes(2);
  });

  it("reads private_rail = blind-pack when the column exists", async () => {
    mocks.selectRows.mockImplementation(async (_table: string, query: string) =>
      query.includes("private_rail") ? [{ slug: "mint-private", private_rail: "blind-pack" }] : [CORE_ROW],
    );
    const result = await readHostedEndpoint("mint-private");
    expect(result.ok).toBe(true);
    if (!result.ok || !result.endpoint) return;
    expect(result.endpoint.private_rail).toBe("blind-pack");
  });
});

describe("discovery and receipt say the rail is on", () => {
  const endpoint = {
    slug: "mint-private",
    price_micro_usd: 5000,
    handler: "echo",
    pay_to: PAY_TO,
    network: "eip155:8453",
    created_at: "2026-12-15T00:00:00.000Z",
    private_rail: "blind-pack" as const,
  };

  it("hostedEndpointView carries the rail and the pack URL", () => {
    const view = hostedEndpointView(endpoint, null, "https://mint402.xyz");
    expect(view.private_rail).toBe("blind-pack");
    expect(view.private_rail_pack).toBe("https://mint402.xyz/api/hosted/mint-private/pack");
  });

  it("a standard-rail endpoint says null, not a pack URL", () => {
    const view = hostedEndpointView({ ...endpoint, private_rail: null }, null, "https://mint402.xyz");
    expect(view.private_rail).toBeNull();
    expect(view.private_rail_pack).toBeNull();
  });
});
