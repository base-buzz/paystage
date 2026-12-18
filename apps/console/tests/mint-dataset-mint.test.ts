import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseChallenge } from "@/lib/mint/challenge";
import { inspectSource } from "@/lib/mint/inspect";
import { mintPrice } from "@/lib/mint/pricing";
import { createMemorySnapshotStore } from "@/lib/mint/snapshot";
import { MINT_TERMS_HASH, MINT_TERMS_VERSION } from "@/lib/mint/terms";
import { DATASET_MAX_BYTES, datasetBasis, datasetTierForBytes, resolveDatasetPrice } from "@/lib/mint/tier";

/**
 * The mint itself, with the database boundary mocked: a >256 KB source becomes a dataset endpoint whose handler is
 * `snapshot:<id>`, whose snapshot bytes are stored at mint, and whose stored first 402 challenge carries the tier's
 * price. The preview mint is checked in the same file: its handler is still `fetch:<url>` and its price is still the
 * advertised median.
 */

vi.mock("server-only", () => ({}));

const upserted: Array<{ table: string; row: Record<string, unknown> }> = [];
const inserted: Array<{ table: string; row: Record<string, unknown> }> = [];

vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  upsertRow: async (table: string, row: Record<string, unknown>) => {
    upserted.push({ table, row });
    return { ...row, created_at: null };
  },
  insertRow: async (table: string, row: Record<string, unknown>) => {
    inserted.push({ table, row });
    return { ok: true, row };
  },
  selectRowsStrict: async () => ({ ok: true, rows: [] }),
}));

vi.mock("@/lib/mint/snapshot-store", () => ({
  supabaseSnapshotStore: {
    put: async () => ({ ok: false, reason: "write_failed", detail: "the test injects a memory store" }),
    get: async () => ({ ok: false, reason: "not_found" }),
  },
}));

import { createMint } from "@/lib/mint/store";

const ACCEPTANCE = {
  wallet: "0x2222222222222222222222222222222222222222",
  termsHash: MINT_TERMS_HASH,
  termsVersion: MINT_TERMS_VERSION,
};

function csv(rows: number): Uint8Array {
  const lines = ["id,value"];
  for (let i = 0; i < rows; i += 1) lines.push(`${i},value-${String(i).padStart(6, "0")}-${"y".repeat(10)}`);
  return new TextEncoder().encode(lines.join("\n"));
}

describe("createMint — dataset tier and unchanged preview", () => {
  beforeEach(() => {
    upserted.length = 0;
    inserted.length = 0;
  });

  it("mints a >256 KB source by storing a snapshot and registering a snapshot handler at the seller's tier price", async () => {
    const body = csv(14_000);
    expect(body.byteLength).toBeGreaterThan(256 * 1024);
    const inspected = await inspectSource("https://example.com/sales.csv", {
      fetch: (async () =>
        new Response(body, { status: 200, headers: { "content-type": "text/csv; charset=utf-8" } })) as typeof fetch,
      resolve: async () => ["93.184.216.34"],
      maxBytes: DATASET_MAX_BYTES,
      captureBody: true,
    });
    expect(inspected.ok).toBe(true);
    if (!inspected.ok || !inspected.body) return;

    const tier = datasetTierForBytes(inspected.bytes);
    expect(tier.ok).toBe(true);
    if (!tier.ok) return;
    const resolved = resolveDatasetPrice({ price: "0.12" }, tier.tier);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const basis = datasetBasis({
      tier: tier.tier,
      bytes: inspected.bytes,
      rows: inspected.rows,
      priceMicroUsd: resolved.priceMicroUsd,
      sellerSet: resolved.sellerSet,
    });

    const store = createMemorySnapshotStore();
    const created = await createMint({
      inspect: inspected,
      price: { kind: "current", priceMicroUsd: resolved.priceMicroUsd, basis },
      origin: "https://mint402.xyz",
      acceptance: ACCEPTANCE,
      dataset: { tier: tier.tier, bytes: inspected.body, rows: inspected.rows, sellerSet: resolved.sellerSet, store },
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const endpoint = upserted.find((entry) => entry.table === "hosted_endpoints")?.row;
    expect(endpoint?.handler).toBe(`snapshot:${created.row.id}`);
    expect(endpoint?.price_micro_usd).toBe(120_000);
    expect(endpoint?.price_basis).toBe(basis);

    // The snapshot was stored at mint as the exact bytes inspected, not re-fetched.
    expect(store.entries.size).toBe(1);
    const stored = store.entries.get(created.row.id);
    expect(stored?.bytes.byteLength).toBe(body.byteLength);
    expect(Array.from(stored?.bytes ?? [])).toEqual(Array.from(body));

    // The 402 challenge captured at mint carries the seller's tier price.
    const challenge = parseChallenge(
      created.row.first_challenge_status ?? 0,
      new Headers({ "payment-required": created.row.first_challenge_header ?? "" }),
      "",
      created.row.first_challenge_at ?? undefined,
    );
    expect(challenge.challenged).toBe(true);
    expect(challenge.amountAtomic).toBe("120000");
    expect(created.row.price_micro_usd).toBe(120_000);
    expect(created.row.price_basis).toContain("14,000 rows");
    // #1300: the request row records the source's bytes at mint.
    expect(created.row.bytes).toBe(body.byteLength);
    expect(inserted.find((entry) => entry.table === "mint_requests")?.row.bytes).toBe(body.byteLength);
  });

  it("leaves the preview mint as a 256 KB fetch: handler at the advertised median price", async () => {
    const body = new TextEncoder().encode('{"ok":true}');
    const inspected = await inspectSource("https://example.com/small.json", {
      fetch: (async () =>
        new Response(body, { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch,
      resolve: async () => ["93.184.216.34"],
    });
    expect(inspected.ok).toBe(true);
    if (!inspected.ok) return;

    const median = mintPrice("current");
    const created = await createMint({
      inspect: inspected,
      price: median,
      origin: "https://mint402.xyz",
      acceptance: ACCEPTANCE,
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const endpoint = upserted.find((entry) => entry.table === "hosted_endpoints")?.row;
    expect(endpoint?.handler).toBe("fetch:https://example.com/small.json");
    expect(endpoint?.price_micro_usd).toBe(median.priceMicroUsd);
    expect(endpoint?.price_micro_usd).toBe(5_000);
    expect(inserted.find((entry) => entry.table === "mint_requests")?.row.price_basis).toBe(median.basis);
    // #1300: even a preview mint records the source's byte size on the request.
    expect(created.row.bytes).toBe(body.byteLength);
  });
});
