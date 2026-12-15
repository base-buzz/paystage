import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ReceiptView } from "@/app/mint/[id]/ReceiptView";
import { parseChallenge } from "@/lib/mint/challenge";
import { evaluateReceipt, type MintRequestRow } from "@/lib/mint/receipt";

/**
 * "No challenge → no receipt."
 *
 * The failure path is the one that keeps the page honest, so it is tested against markup: not only does the evaluator
 * return `no_challenge`, the rendered page must say so and must not print a receipt-shaped card with empty fields.
 */

const ROW: MintRequestRow = {
  id: "3f2a9c1b-0000-4000-8000-000000000000",
  created_at: "2026-12-13T00:00:00.000Z",
  source_url: "https://example.com/data",
  final_url: "https://example.com/data",
  status_code: 200,
  content_type: "text/html; charset=utf-8",
  title: "Example data",
  bytes: 120,
  endpoint_slug: "mint-3f2a9c1b",
  endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
  listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
  price_micro_usd: 3000,
  price_basis: "p50–p90 of 21 Base USDC prices advertised by x402 sellers, read 2026-12-05.",
  pay_to: "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
  network: "eip155:8453",
  first_challenge_status: null,
  first_challenge_header: null,
  first_challenge_at: null,
  wallet_address: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
  terms_hash: "eabda499b6bb347735f889efbb2f6a81117e9ef197abd771ebe6c01e8f3e7f6b",
  terms_version: "mint402-terms-2026-12-15",
  terms_accepted_at: "2026-12-13T00:00:00.000Z",
};

const CHALLENGE = {
  x402Version: 2,
  resource: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
      amount: "3000",
      maxTimeoutSeconds: 60,
    },
  ],
};

const HEADER = Buffer.from(JSON.stringify(CHALLENGE)).toString("base64");

describe("evaluateReceipt", () => {
  it("issues no receipt when the endpoint answers 200", async () => {
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () => new Response("<html>ok</html>", { status: 200 })) as typeof fetch,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("no_challenge");
    expect(outcome.status).toBe(200);
    expect(outcome.detail).toContain("not 402");
  });

  it("renders an explicit absence, not a blank receipt", async () => {
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () => new Response("ok", { status: 200 })) as typeof fetch,
    });
    const markup = renderToStaticMarkup(createElement(ReceiptView, { row: ROW, outcome }));
    expect(markup).toContain("No receipt was issued");
    expect(markup).toContain("not 402");
    expect(markup).not.toContain("PAYMENT-REQUIRED");
    expect(markup).not.toContain("payTo");
  });

  it("issues no receipt for a 402 with no readable terms", async () => {
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () => new Response("payment required", { status: 402 })) as typeof fetch,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("unreadable_challenge");
  });

  it("issues no receipt when the endpoint does not answer", async () => {
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () => {
        throw new Error("ECONNREFUSED");
      }) as typeof fetch,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("unreachable");
    expect(outcome.status).toBeNull();
  });

  it("issues a receipt from the live challenge", async () => {
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () =>
        new Response(JSON.stringify(CHALLENGE), {
          status: 402,
          headers: { "content-type": "application/json", "payment-required": HEADER },
        })) as typeof fetch,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.live.status).toBe(402);
    expect(outcome.live.payTo).toBe(ROW.pay_to);
    expect(outcome.live.amountAtomic).toBe("3000");
    expect(outcome.live.network).toBe("eip155:8453");
    expect(outcome.live.x402Version).toBe(2);
    expect(outcome.first).toBeNull();

    const markup = renderToStaticMarkup(createElement(ReceiptView, { row: ROW, outcome }));
    expect(markup).toContain("mint402 · receipt");
    expect(markup).toContain("PAYMENT-REQUIRED");
    // The display wraps base64 at 76 columns; the bytes are still the whole header.
    expect(markup.replace(/\s+/g, "")).toContain(HEADER);
    expect(markup).toContain(ROW.pay_to);
    expect(markup).toContain(ROW.endpoint_url);
    expect(markup).toContain(ROW.listing_url);
    expect(markup).toContain("$0.003");
    expect(markup).toContain("Base (eip155:8453)");
    expect(markup).toContain("Source (seller-declared)");
    expect(markup.replace(/<wbr\s*\/?>/g, "")).toContain(ROW.wallet_address!);
    expect(markup.replace(/<wbr\s*\/?>/g, "")).toContain(ROW.terms_hash!);
  });

  it("rebuilds the challenge when the Worker cannot fetch its own public host (522)", async () => {
    const rebuilt = parseChallenge(
      402,
      new Headers({ "payment-required": HEADER }),
      JSON.stringify(CHALLENGE),
      "2026-12-14T00:00:00.000Z",
    );
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () => new Response("self-fetch blocked", { status: 522 })) as typeof fetch,
      rebuild: async () => rebuilt,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.via).toBe("registry");
    expect(outcome.live.payTo).toBe(ROW.pay_to);
    expect(outcome.live.amountAtomic).toBe("3000");

    const markup = renderToStaticMarkup(createElement(ReceiptView, { row: ROW, outcome }));
    expect(markup).toContain("rebuilt from the live registry");
    expect(markup).toContain(`curl -sS -D - -o /dev/null ${ROW.endpoint_url}`);
    expect(markup).toContain("blocked by Cloudflare");
  });

  it("rebuilds the challenge when the self-fetch throws", async () => {
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () => {
        throw new Error("connection reset");
      }) as typeof fetch,
      rebuild: async () =>
        parseChallenge(402, new Headers({ "payment-required": HEADER }), JSON.stringify(CHALLENGE), "2026-12-14T00:00:00.000Z"),
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.via).toBe("registry");
  });

  it("does not rebuild over the endpoint's own answer (200)", async () => {
    let asked = false;
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () => new Response("ok", { status: 200 })) as typeof fetch,
      rebuild: async () => {
        asked = true;
        return parseChallenge(402, new Headers({ "payment-required": HEADER }), JSON.stringify(CHALLENGE));
      },
    });
    expect(asked).toBe(false);
    expect(outcome.ok).toBe(false);
  });

  it("prints the mint-time capture when one was stored", async () => {
    const firstAt = "2026-12-13T00:00:05.000Z";
    const outcome = await evaluateReceipt(
      { ...ROW, first_challenge_status: 402, first_challenge_header: HEADER, first_challenge_at: firstAt },
      {
        fetch: (async () =>
          new Response(JSON.stringify(CHALLENGE), {
            status: 402,
            headers: { "content-type": "application/json", "payment-required": HEADER },
          })) as typeof fetch,
      },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.first?.capturedAt).toBe(firstAt);

    const markup = renderToStaticMarkup(createElement(ReceiptView, { row: ROW, outcome }));
    expect(markup).toContain(`First captured at mint: ${firstAt}`);
  });
});
