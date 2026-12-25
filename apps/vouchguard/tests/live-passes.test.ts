import assert from "node:assert/strict";
import { test } from "node:test";

import { getLivePasses } from "../src/lib/live-passes.ts";

/**
 * #1037: the live mandate card reads the network list from the signed scope, never a default.
 *
 * `getLivePasses()` fetches each configured serial from the public API. These tests stub `fetch`,
 * so they pin the mapping and the absence case without a network or a live project.
 */

function body(scope: Record<string, unknown>): string {
  return JSON.stringify({
    serial: "vch_gTKNWbbue_J3AI0UNvoKow",
    status: "active",
    principal: { display: "Northwind Ltd", assertion: "self" },
    scope: {
      per_payment: "2.00",
      window_amount: "20.00",
      window_seconds: 86400,
      expires_at: "2027-01-31T23:59:59Z",
      ...scope,
    },
    verdict_for_seller: "trust",
    charges_note: "no charges recorded",
  });
}

async function withFetch(responseBody: string, run: () => Promise<void>): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(responseBody, { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

test("a live mandate's signed allowed_networks is mapped into the card's network line (#1037)", async () => {
  await withFetch(body({ allowed_networks: ["eip155:8453"] }), async () => {
    const { passes, error } = await getLivePasses();
    assert.equal(error, null);
    assert.deepEqual(passes[0]!.allowedNetworks, ["eip155:8453"]);
  });
});

test("a live mandate without allowed_networks maps to an empty list, not Base (#1037)", async () => {
  await withFetch(body({}), async () => {
    const { passes, error } = await getLivePasses();
    assert.equal(error, null);
    assert.deepEqual(passes[0]!.allowedNetworks, []);
  });
});
