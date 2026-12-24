import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { buildHostedChallenge } from "@/lib/hosted-challenge";
import { runHostedHandler } from "@/lib/hosted-handlers";
import { parseChallenge } from "@/lib/mint/challenge";
import { INSPECT_MAX_BYTES, inspectSource } from "@/lib/mint/inspect";
import { mintPrice } from "@/lib/mint/pricing";
import { createMemorySnapshotStore, sliceSnapshot } from "@/lib/mint/snapshot";
import {
  DATASET_MAX_BYTES,
  DATASET_TIERS,
  PREVIEW_MAX_BYTES,
  countSnapshotRows,
  datasetBasis,
  datasetQuoteFor,
  datasetTierForBytes,
  parseMintMode,
  resolveDatasetPrice,
} from "@/lib/mint/tier";

/**
 * #1279 — the size-tiered dataset mint.
 *
 * The four done-when facts are pinned here:
 *   1. a >256 KB source can be inspected/captured and placed in a dataset tier;
 *   2. two paid reads at different offsets return different bytes (and the slice equals the stored snapshot);
 *   3. the 402 challenge the registered endpoint builds carries the tier's price;
 *   4. the preview mint is unchanged at the advertised median.
 */

const publicResolve = async () => ["93.184.216.34"];

function csvBody(rows: number): Uint8Array {
  const lines = ["id,value"];
  for (let i = 0; i < rows; i += 1) lines.push(`${i},value-${String(i).padStart(6, "0")}-${"x".repeat(8)}`);
  return new TextEncoder().encode(lines.join("\n"));
}

describe("a >256 KB source is mintable as a dataset tier", () => {
  const body = csvBody(14_000); // ~ 430 KB

  it("inspects and captures a source over the preview cap", async () => {
    expect(body.byteLength).toBeGreaterThan(INSPECT_MAX_BYTES);

    const result = await inspectSource("https://example.com/dataset.csv", {
      fetch: (async () =>
        new Response(body, { status: 200, headers: { "content-type": "text/csv; charset=utf-8" } })) as typeof fetch,
      resolve: publicResolve,
      maxBytes: DATASET_MAX_BYTES,
      captureBody: true,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bytes).toBe(body.byteLength);
    expect(result.bytes).toBeGreaterThan(INSPECT_MAX_BYTES);
    expect(result.rows).toBe(14_000);
    expect(result.body?.byteLength).toBe(body.byteLength);

    const tier = datasetTierForBytes(result.bytes);
    expect(tier.ok).toBe(true);
    if (!tier.ok) return;
    expect(tier.tier.id).toBe("tier-1mb");
    expect(tier.tier.maxBytes).toBe(1024 * 1024);

    const quote = datasetQuoteFor({ bytes: result.bytes, rows: result.rows });
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    expect(quote.quote.tier.id).toBe("tier-1mb");
    expect(quote.quote.rows).toBe(14_000);
    expect(quote.quote.basis).toContain("14,000 rows");
    expect(quote.quote.basis).toContain("not derived from the advertised-price median");
  });

  it("leaves the preview inspection cap unchanged", async () => {
    const result = await inspectSource("https://example.com/dataset.csv", {
      fetch: (async () =>
        new Response(body, { status: 200, headers: { "content-type": "text/csv; charset=utf-8" } })) as typeof fetch,
      resolve: publicResolve,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("body_too_large");
    expect(PREVIEW_MAX_BYTES).toBe(INSPECT_MAX_BYTES);
    expect(INSPECT_MAX_BYTES).toBe(256 * 1024);
  });

  it("names the largest tier the storage holds and refuses above it", async () => {
    expect(DATASET_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(DATASET_TIERS.map((tier) => tier.id)).toEqual(["tier-1mb", "tier-10mb"]);

    const tooLarge = datasetTierForBytes(DATASET_MAX_BYTES + 1);
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.reason).toBe("too_large");
      expect(tooLarge.detail).toContain("10,485,760");
      expect(tooLarge.detail).toContain("10 MB");
    }

    const twoMb = datasetTierForBytes(2 * 1024 * 1024);
    expect(twoMb.ok).toBe(true);
    if (twoMb.ok) expect(twoMb.tier.id).toBe("tier-10mb");

    const refused = await inspectSource("https://example.com/huge.csv", {
      fetch: (async () =>
        new Response("x", {
          status: 200,
          headers: { "content-type": "text/csv", "content-length": String(DATASET_MAX_BYTES + 1) },
        })) as typeof fetch,
      resolve: publicResolve,
      maxBytes: DATASET_MAX_BYTES,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toBe("body_too_large");

    const sql = readFileSync(new URL("../sql/mint_snapshots.sql", import.meta.url), "utf8");
    expect(sql).toContain("10485760");
    expect(sql).toContain("10,485,760");
  });

  it("counts rows only when the document has a readable structure", () => {
    const csv = new TextEncoder().encode("a,b\n1,2\n3,4\n");
    expect(countSnapshotRows(csv, "text/csv", "text")).toBe(2);
    const json = new TextEncoder().encode(JSON.stringify([{ a: 1 }, { a: 2 }, { a: 3 }]));
    expect(countSnapshotRows(json, "application/json", "json")).toBe(3);
    expect(countSnapshotRows(json, "application/json", "binary")).toBeNull();
  });
});

describe("the seller sets the price for the snapshot's tier", () => {
  const tier = DATASET_TIERS[0];

  it("defaults to the tier suggestion and accepts a seller-set dollar price", () => {
    const defaulted = resolveDatasetPrice({}, tier);
    expect(defaulted).toEqual({ ok: true, priceMicroUsd: tier.suggestedPriceMicroUsd, sellerSet: false });

    const seller = resolveDatasetPrice({ price: "0.12" }, tier);
    expect(seller).toEqual({ ok: true, priceMicroUsd: 120_000, sellerSet: true });

    const micros = resolveDatasetPrice({ priceMicroUsd: 990_000 }, tier);
    expect(micros).toEqual({ ok: true, priceMicroUsd: 990_000, sellerSet: true });

    expect(resolveDatasetPrice({ price: "not-a-price" }, tier).ok).toBe(false);
    expect(resolveDatasetPrice({ priceMicroUsd: 0 }, tier).ok).toBe(false);
  });

  it("states size, rows and that the price is not derived from the median", () => {
    const basis = datasetBasis({
      tier,
      bytes: 307_200,
      rows: 12_000,
      priceMicroUsd: 120_000,
      sellerSet: true,
    });
    expect(basis).toContain("Seller-set price $0.12");
    expect(basis).toContain("up to 1 MB dataset tier");
    expect(basis).toContain("307,200 bytes");
    expect(basis).toContain("12,000 rows");
    expect(basis).toContain("not derived from the advertised-price median");
    expect(basis).toContain("preview mint stays at that median");
  });

  it("the 402 challenge's price equals the tier's price", async () => {
    const resolved = resolveDatasetPrice({ price: "0.25" }, tier);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    const built = await buildHostedChallenge(
      {
        slug: "mint-dataset01",
        price_micro_usd: resolved.priceMicroUsd,
        handler: "snapshot:00000000-0000-4000-8000-000000000001",
        pay_to: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
        network: "eip155:8453",
        created_at: null,
      },
      "https://mint402.xyz/api/hosted/mint-dataset01",
    );
    const facts = parseChallenge(
      402,
      new Headers({ "payment-required": built.header }),
      JSON.stringify(built.paymentRequired),
    );
    expect(facts.challenged).toBe(true);
    expect(facts.amountAtomic).toBe(String(resolved.priceMicroUsd));
    expect(facts.amountAtomic).toBe("250000");

    // The challenge itself tells the buyer how to advance through the snapshot, not just the operators listing.
    expect(built.paymentRequired.resource.description).toContain("?offset=");
    expect(built.paymentRequired.resource.description).toContain("?range=");
    expect(built.paymentRequired.resource.description).toContain("snapshot stored at mint");
  });

  it("parses preview/dataset modes and defaults an absent mode to preview", () => {
    expect(parseMintMode(undefined)).toEqual({ ok: true, mode: "preview" });
    expect(parseMintMode("preview")).toEqual({ ok: true, mode: "preview" });
    expect(parseMintMode("dataset")).toEqual({ ok: true, mode: "dataset" });
    expect(parseMintMode("stream").ok).toBe(false);
  });
});

describe("the preview mint is unchanged at the median", () => {
  it("prices a preview mint at the advertised median", () => {
    const price = mintPrice();
    expect(price.priceMicroUsd).toBe(5_000);
    expect(price.priceMicroUsd).toBe(Math.round(price.lowUsd * 1_000_000));
    expect(price.basis).toContain("The median $0.005 is the recommended price");
  });
});

describe("paid reads advance through the snapshot with offset and range", () => {
  const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i % 251);
  const record = {
    id: "mint-dataset01",
    bytes,
    contentType: "text/csv; charset=utf-8",
    rows: 14_000,
    createdAt: "2026-12-15T00:00:00.000Z",
  };

  it("two reads at different offsets return different bytes and match the snapshot", async () => {
    const store = createMemorySnapshotStore();
    expect(await store.put(record)).toEqual({ ok: true });

    const first = await runHostedHandler(
      "snapshot:mint-dataset01",
      new Request("https://mint402.xyz/api/hosted/mint-dataset01?offset=0"),
      "",
      { readSnapshot: store.get },
    );
    expect(first.status).toBe(200);
    expect(first.raw).toBeDefined();
    if (!first.raw) return;
    expect(first.raw.bytes.byteLength).toBe(65_536);
    expect(Array.from(first.raw.bytes)).toEqual(Array.from(bytes.slice(0, 65_536)));
    expect(first.extraHeaders?.["x-snapshot-next-offset"]).toBe("65536");
    expect(first.extraHeaders?.["x-snapshot-eof"]).toBe("false");

    const second = await runHostedHandler(
      "snapshot:mint-dataset01",
      new Request("https://mint402.xyz/api/hosted/mint-dataset01?offset=65536"),
      "",
      { readSnapshot: store.get },
    );
    expect(second.status).toBe(200);
    if (!second.raw) return;
    expect(second.raw.bytes.byteLength).toBe(65_536);
    expect(Array.from(second.raw.bytes)).toEqual(Array.from(bytes.slice(65_536, 131_072)));
    expect(Array.from(second.raw.bytes)).not.toEqual(Array.from(first.raw.bytes));
    expect(second.extraHeaders?.["x-snapshot-offset"]).toBe("65536");
    expect(second.extraHeaders?.["x-snapshot-next-offset"]).toBe("131072");
  });

  it("accepts an inclusive range and clamps a range to the 64 KB reply cap", async () => {
    const store = createMemorySnapshotStore();
    await store.put(record);

    const ranged = await runHostedHandler(
      "snapshot:mint-dataset01",
      new Request("https://mint402.xyz/api/hosted/mint-dataset01?range=100-199"),
      "",
      { readSnapshot: store.get },
    );
    expect(ranged.status).toBe(200);
    if (!ranged.raw) return;
    expect(ranged.raw.bytes.byteLength).toBe(100);
    expect(Array.from(ranged.raw.bytes)).toEqual(Array.from(bytes.slice(100, 200)));

    const clamped = sliceSnapshot(record, new URL("https://mint402.xyz/x?range=0-999999"));
    expect(clamped.ok).toBe(true);
    if (clamped.ok) expect(clamped.bytes.byteLength).toBe(65_536);
  });

  it("refuses malformed, conflicting or past-the-end selections with the total named", async () => {
    const store = createMemorySnapshotStore();
    await store.put(record);

    const conflict = await runHostedHandler(
      "snapshot:mint-dataset01",
      new Request("https://mint402.xyz/api/hosted/mint-dataset01?offset=0&range=0-10"),
      "",
      { readSnapshot: store.get },
    );
    expect(conflict.status).toBe(400);

    const bad = await runHostedHandler(
      "snapshot:mint-dataset01",
      new Request("https://mint402.xyz/api/hosted/mint-dataset01?offset=-5"),
      "",
      { readSnapshot: store.get },
    );
    expect(bad.status).toBe(400);

    const past = await runHostedHandler(
      "snapshot:mint-dataset01",
      new Request("https://mint402.xyz/api/hosted/mint-dataset01?offset=300000"),
      "",
      { readSnapshot: store.get },
    );
    expect(past.status).toBe(416);
    expect(JSON.stringify(past.body)).toContain("300000 bytes");
  });

  it("refuses missing snapshots and a route without a snapshot store", async () => {
    const store = createMemorySnapshotStore();
    const missing = await runHostedHandler(
      "snapshot:mint-missing",
      new Request("https://mint402.xyz/api/hosted/mint-missing"),
      "",
      { readSnapshot: store.get },
    );
    expect(missing.status).toBe(404);

    const noStore = await runHostedHandler(
      "snapshot:mint-dataset01",
      new Request("https://mint402.xyz/api/hosted/mint-dataset01"),
      "",
    );
    expect(noStore.status).toBe(500);
  });
});
