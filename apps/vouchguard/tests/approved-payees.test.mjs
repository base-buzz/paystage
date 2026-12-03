import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * #667: the pass surface an agent reads (`.well-known/vouchguard.json`) must name the
 * intel402 data endpoints as approved payees with their caps, from the same shared file
 * the PayStage agent manifest reads. The route is a Next response factory, so the test
 * reads its source rather than importing it with a JSON attribute the Next build does
 * not use; the shape itself is asserted against the shared JSON directly.
 */
const ROUTE = readFileSync(
  new URL("../src/app/.well-known/vouchguard.json/route.ts", import.meta.url),
  "utf8",
);
const APPROVED = JSON.parse(
  readFileSync(new URL("../../../data/payees/intel402-approved.json", import.meta.url), "utf8"),
);

test("the pass descriptor publishes the shared approved-payee list", () => {
  assert.match(ROUTE, /import intel402ApprovedPayees from "\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/data\/payees\/intel402-approved\.json"/);
  assert.match(ROUTE, /approved_payees:\s*intel402ApprovedPayees/);
});

test("the shared list names api.paystage.xyz and every data endpoint with its cap", () => {
  assert.equal(APPROVED.length, 1);
  const merchant = APPROVED[0];
  assert.equal(merchant.payee, "api.paystage.xyz");
  assert.equal(merchant.per_purchase_cap_usdc, "0.03");
  assert.deepEqual(
    merchant.endpoints.map((endpoint) => [endpoint.method, endpoint.path, endpoint.price_usdc]),
    [
      ["POST", "/v1/intel402/seller", "0.02"],
      ["POST", "/v1/intel402/category", "0.03"],
      ["POST", "/v1/intel402/cost", "0.01"],
    ],
  );
  assert.equal(merchant.authorisation.header, "X-VouchGuard-Pass");
});
