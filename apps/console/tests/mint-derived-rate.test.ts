import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FirstMint } from "@/app/mint/FirstMint";
import { ReceiptView } from "@/app/mint/[id]/ReceiptView";
import { parseChallenge } from "@/lib/mint/challenge";
import type { MintRequestRow, ReceiptOutcome } from "@/lib/mint/receipt";
import {
  DATASET_TIERS,
  DERIVED_RATE_NOTE,
  PREVIEW_REPLY_MAX_BYTES,
  PREVIEW_TIER,
  datasetBasis,
  derivedPerMbText,
  derivedRateSentence,
  payloadTierForRow,
} from "@/lib/mint/tier";

/**
 * #1300 — the per-mint payload size and the derived $/MB.
 *
 * The arithmetic is ours, not a quote: a per-call price divided by the tier's maximum bytes. These assertions pin
 * the exact sentence, the receipt rows, the mint-page label and the prohibition on calling it a market rate.
 */

const SELLER = "0x2222222222222222222222222222222222222222";
const PUBLISHER = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";

function receiptRow(overrides: Partial<MintRequestRow>): MintRequestRow {
  return {
    id: "3f2a9c1b-0000-4000-8000-000000000000",
    created_at: "2026-12-15T00:00:00.000Z",
    source_url: "https://example.com/data",
    final_url: "https://example.com/data",
    status_code: 200,
    content_type: "text/csv; charset=utf-8",
    title: "Example dataset",
    bytes: 300_000,
    endpoint_slug: "mint-3f2a9c1b",
    endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
    listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
    price_micro_usd: 120_000,
    price_basis: "p50–p90 of 19 Base USDC prices advertised by x402 sellers, read 2026-12-05.",
    pay_to: SELLER,
    network: "eip155:8453",
    first_challenge_status: null,
    first_challenge_header: null,
    first_challenge_at: null,
    ...overrides,
  };
}

function outcomeFor(amountAtomic: string): ReceiptOutcome {
  const challenge = {
    x402Version: 2,
    resource: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: SELLER,
        amount: amountAtomic,
        maxTimeoutSeconds: 60,
      },
    ],
  };
  const header = Buffer.from(JSON.stringify(challenge)).toString("base64");
  const live = parseChallenge(
    402,
    new Headers({ "payment-required": header }),
    JSON.stringify(challenge),
    "2026-12-15T00:00:00.000Z",
  );
  return {
    ok: true,
    live,
    via: "registry",
    first: null,
    checkedAt: "2026-12-15T00:00:00.000Z",
  };
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("derived $/MB arithmetic (#1300)", () => {
  it("divides the per-call price by the tier maximum, exactly", () => {
    const oneMb = DATASET_TIERS.find((tier) => tier.id === "tier-1mb")!;
    const tenMb = DATASET_TIERS.find((tier) => tier.id === "tier-10mb")!;
    expect(derivedPerMbText(250_000, tenMb.maxBytes)).toBe("$0.025/MB");
    expect(derivedPerMbText(50_000, oneMb.maxBytes)).toBe("$0.05/MB");
    expect(derivedPerMbText(120_000, oneMb.maxBytes)).toBe("$0.12/MB");
    expect(derivedPerMbText(5_000, PREVIEW_REPLY_MAX_BYTES)).toBe("$0.08/MB");
    expect(derivedPerMbText(1, tenMb.maxBytes)).toBe("$0.0000001/MB");
    expect(PREVIEW_REPLY_MAX_BYTES).toBe(64 * 1024);
    expect(() => derivedPerMbText(0, oneMb.maxBytes)).toThrow();
    expect(() => derivedPerMbText(5_000, 0)).toThrow();
  });

  it("prints the exact publishable sentence with the word derived", () => {
    const tenMb = DATASET_TIERS.find((tier) => tier.id === "tier-10mb")!;
    expect(derivedRateSentence(250_000, tenMb)).toBe(
      "up to 10 MB — derived $0.025/MB at the tier maximum",
    );
    expect(derivedRateSentence(5_000, PREVIEW_TIER)).toBe(
      "up to 64 KB — derived $0.08/MB at the tier maximum",
    );
    expect(DERIVED_RATE_NOTE).toContain("no x402 seller we measured quotes a price per MB");
  });

  it("maps a row to its payload tier from bytes, and refuses a guessed tier above the cap", () => {
    const oneMb = DATASET_TIERS.find((tier) => tier.id === "tier-1mb")!;
    const basis = datasetBasis({
      tier: oneMb,
      bytes: 300_000,
      rows: 14_000,
      priceMicroUsd: 120_000,
      sellerSet: true,
    });
    expect(payloadTierForRow({ bytes: 300_000, price_basis: basis })?.id).toBe("tier-1mb");
    expect(payloadTierForRow({ bytes: 5 * 1024 * 1024, price_basis: basis })?.id).toBe("tier-10mb");
    expect(payloadTierForRow({ bytes: 11 * 1024 * 1024, price_basis: basis })).toBeNull();
    expect(payloadTierForRow({ bytes: 1_146, price_basis: "p50–p90 of 19 advertised prices" })?.id).toBe("preview");
  });
});

describe("the receipt states the source bytes and the derived $/MB (#1300)", () => {
  it("prints both for a dataset mint", () => {
    const oneMb = DATASET_TIERS.find((tier) => tier.id === "tier-1mb")!;
    const row = receiptRow({
      bytes: 300_000,
      price_micro_usd: 120_000,
      price_basis: datasetBasis({
        tier: oneMb,
        bytes: 300_000,
        rows: 14_000,
        priceMicroUsd: 120_000,
        sellerSet: true,
      }),
    });
    const markup = renderToStaticMarkup(
      createElement(ReceiptView, { row, outcome: outcomeFor("120000") }),
    );
    expect(markup).toContain("Source bytes");
    expect(markup).toContain("300,000 bytes");
    expect(markup).toContain("Derived $/MB");
    expect(markup).toContain("up to 1 MB — derived $0.12/MB at the tier maximum");
    expect(markup.toLowerCase()).not.toContain("market per mb");
  });

  it("prints the source bytes and the preview tier derivation for a preview mint", () => {
    const row = receiptRow({
      bytes: 1_146,
      price_micro_usd: 5_000,
      price_basis: "p50–p90 of 19 Base USDC prices advertised by x402 sellers, read 2026-12-05.",
    });
    const markup = renderToStaticMarkup(
      createElement(ReceiptView, { row, outcome: outcomeFor("5000") }),
    );
    expect(markup).toContain("1,146 bytes");
    expect(markup).toContain("up to 64 KB — derived $0.08/MB at the tier maximum");
    expect(markup).toContain("Derived $/MB");
  });
});

describe("the mint page labels every $/MB as derived (#1300)", () => {
  it("renders the derived label and sentence on the first-mint receipt", () => {
    const markup = renderToStaticMarkup(createElement(FirstMint));
    expect(markup).toContain("Source bytes");
    expect(markup).toContain("1,146 bytes");
    expect(markup).toContain("Derived $/MB");
    expect(markup).toContain("up to 64 KB — derived $0.08/MB at the tier maximum");
  });

  it("puts the word derived beside every $/MB in the mint page and receipt source", () => {
    const root = fileURLToPath(new URL("../src/", import.meta.url));
    for (const relative of [
      "app/mint/MintWizard.tsx",
      "app/mint/FirstMint.tsx",
      "app/mint/page.tsx",
      "app/mint/[id]/ReceiptView.tsx",
    ]) {
      const text = readFileSync(join(root, relative), "utf8");
      const lines = text.split("\n").filter((line) => line.includes("$/MB"));
      expect(lines.length, relative).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line.toLowerCase(), `${relative}: ${line}`).toContain("derived");
      }
    }
  });

  it("never says market per MB anywhere in the mint copy", () => {
    const root = fileURLToPath(new URL("../src/", import.meta.url));
    const files = [...walk(join(root, "app/mint")), ...walk(join(root, "lib/mint"))];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const normalized = readFileSync(file, "utf8").replace(/\s+/g, " ").toLowerCase();
      expect(normalized, `${file} must not say market per MB`).not.toContain("market per MB".toLowerCase());
      expect(normalized, `${file} must not say market $/MB`).not.toContain("market $/MB");
    }
  });
});
