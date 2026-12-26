import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluateIntel402Live,
  evaluateIntel402Sources,
  EXPECTED_AMOUNT,
  EXPECTED_NETWORK,
  EXPECTED_PAY_TO,
} from "./check-intel402-host-split.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const realRead = (relative) => {
  try {
    return readFileSync(resolve(ROOT, relative), "utf8");
  } catch {
    return null;
  }
};

const SOURCE_FILES = [
  ...[
    "index.html",
    "seller.html",
    "category.html",
    "cost.html",
    "pricing.html",
    "quickstart.html",
    "method.html",
    "missing-api.html",
    "status.html",
    "terms.html",
    "privacy.html",
  ].map((file) => `apps/intel402/${file}`),
  "apps/intel402/.well-known/x402",
  "apps/intel402/openapi.json",
  "apps/hosted/src/seller-manifest.json",
  "apps/console/src/lib/agent-manifest.ts",
  "apps/console/src/app/llms.txt/route.ts",
];

/** A fresh copy of the real source tree, minus the optional product registry. */
function sourceFixture() {
  const files = new Map(SOURCE_FILES.map((rel) => [rel, realRead(rel)]));
  files.delete("apps/console/src/lib/agentic-commerce-products.json");
  return (rel) => files.get(rel) ?? null;
}

function withFile(rel, value) {
  const files = new Map(SOURCE_FILES.map((r) => [r, realRead(r)]));
  files.delete("apps/console/src/lib/agentic-commerce-products.json");
  files.set(rel, value);
  return (r) => files.get(r) ?? null;
}

const FAILURE = (result, pattern) => {
  assert.ok(result.problems.length > 0, "expected at least one failure");
  assert.ok(
    result.problems.some((problem) => pattern.test(problem)),
    `expected a problem matching ${pattern}, got: ${result.problems.join(" | ")}`,
  );
};

const challenge = (overrides = {}) =>
  Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: EXPECTED_NETWORK,
          amount: EXPECTED_AMOUNT,
          asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          payTo: EXPECTED_PAY_TO,
          ...overrides,
        },
      ],
    }),
  ).toString("base64");

const x402Doc = (resources) => JSON.stringify({ version: 1, resources });
const openapiDoc = (servers) => JSON.stringify({ openapi: "3.1.0", servers: servers.map((url) => ({ url })), paths: { "/v1/intel402/seller": {} } });

function liveFixture() {
  return {
    intelRoutes: {
      "/v1/intel402/seller": 404,
      "/v1/intel402/category": 404,
      "/v1/intel402/cost": 404,
      "/v1/intel402/wallet": 404,
      "/v1/intel402/ask": 404,
      "/v1/intel402/not-a-route": 404,
    },
    intelX402: { status: 200, text: x402Doc(["https://api.paystage.xyz/v1/intel402/seller"]) },
    intelOpenapi: { status: 200, text: openapiDoc(["https://api.paystage.xyz"]) },
    apiSeller: { status: 402, paymentRequired: challenge() },
    apiX402: { status: 200, text: x402Doc(["https://api.paystage.xyz/v1/intel402/seller"]) },
  };
}

test("source guard passes on the real tree", () => {
  const result = evaluateIntel402Sources(sourceFixture());
  assert.equal(result.problems.length, 0, result.problems.join(" | "));
});

test("source guard fails when a page omits the host split statement", () => {
  const page = realRead("apps/intel402/index.html").replace(
    /Discovery is at intel402\.xyz; the paid routes are at api\.paystage\.xyz\/v1\/intel402\./,
    "Routes are live.",
  );
  FAILURE(evaluateIntel402Sources(withFile("apps/intel402/index.html", page)), /does not say "Discovery is at intel402\.xyz/);
});

test("source guard fails when a page puts an API route on intel402.xyz", () => {
  const page = realRead("apps/intel402/index.html").replace("</main>", '<p><a href="https://intel402.xyz/v1/intel402/seller">buy</a></p></main>');
  FAILURE(evaluateIntel402Sources(withFile("apps/intel402/index.html", page)), /links an API route on intel402\.xyz/);
});

test("source guard fails when .well-known/x402 publishes a route on intel402.xyz", () => {
  const x402 = realRead("apps/intel402/.well-known/x402").replace(
    '"https://api.paystage.xyz/v1/intel402/seller"',
    '"https://intel402.xyz/v1/intel402/seller"',
  );
  FAILURE(evaluateIntel402Sources(withFile("apps/intel402/.well-known/x402", x402)), /points routes at api\.paystage\.xyz/);
});

test("source guard fails when openapi.json serves intel402.xyz", () => {
  FAILURE(
    evaluateIntel402Sources(withFile("apps/intel402/openapi.json", openapiDoc(["https://intel402.xyz"]))),
    /openapi\.json servers are api\.paystage\.xyz/,
  );
});

test("source guard fails when the seller manifest moves an intel402 route to intel402.xyz", () => {
  const manifest = JSON.parse(realRead("apps/hosted/src/seller-manifest.json"));
  manifest.routes.find((route) => route.resource.includes("/v1/intel402/")).resource = "https://intel402.xyz/v1/intel402/seller";
  FAILURE(
    evaluateIntel402Sources(withFile("apps/hosted/src/seller-manifest.json", JSON.stringify(manifest))),
    /intel402 resources on another host|contains an API\/mcp URL on intel402\.xyz|no Agentic Commerce endpoint on intel402\.xyz/,
  );
});

test("source guard fails when a second Agentic Commerce product names intel402.xyz", () => {
  const registry = JSON.stringify({
    products: [
      { id: "api.paystage.xyz", endpointUrl: "https://api.paystage.xyz", iss: "https://api.paystage.xyz" },
      { id: "intel402.xyz", endpointUrl: "https://intel402.xyz/v1/intel402", iss: "https://intel402.xyz/v1/intel402" },
    ],
  });
  const result = evaluateIntel402Sources(withFile("apps/console/src/lib/agentic-commerce-products.json", registry));
  FAILURE(result, /product registry names no intel402\.xyz product/);
  FAILURE(result, /product registry has one Agentic Commerce product/);
});

test("source guard fails when an agent manifest names an endpoint on intel402.xyz", () => {
  const llms = realRead("apps/console/src/app/llms.txt/route.ts").replace(
    "https://api.paystage.xyz/v1/intel402/seller",
    "https://intel402.xyz/v1/intel402/seller",
  );
  FAILURE(evaluateIntel402Sources(withFile("apps/console/src/app/llms.txt/route.ts", llms)), /manifest .* names no endpoint on intel402\.xyz/);
});

test("live guard passes on the real split fixture", () => {
  const result = evaluateIntel402Live(liveFixture());
  assert.equal(result.problems.length, 0, result.problems.join(" | "));
});

test("live guard fails when intel402.xyz serves an API route", () => {
  const fixture = liveFixture();
  fixture.intelRoutes["/v1/intel402/seller"] = 200;
  FAILURE(evaluateIntel402Live(fixture), /intel402\.xyz \/v1\/intel402\/seller answers 404/);
});

test("live guard fails when intel402.xyz serves any route under the prefix", () => {
  const fixture = liveFixture();
  fixture.intelRoutes["/v1/intel402/not-a-route"] = 200;
  FAILURE(evaluateIntel402Live(fixture), /intel402\.xyz \/v1\/intel402\/not-a-route answers 404/);
});

test("live guard fails when intel402.xyz discovery manifest disappears", () => {
  const fixture = liveFixture();
  fixture.intelX402 = { status: 404, text: "not found" };
  fixture.intelOpenapi = { status: 404, text: "not found" };
  const result = evaluateIntel402Live(fixture);
  FAILURE(result, /intel402\.xyz \/\.well-known\/x402 answers 200/);
  FAILURE(result, /intel402\.xyz \/openapi\.json answers 200/);
});

test("live guard fails when a discovery manifest routes at intel402.xyz", () => {
  const fixture = liveFixture();
  fixture.intelX402.text = x402Doc(["https://intel402.xyz/v1/intel402/seller"]);
  FAILURE(evaluateIntel402Live(fixture), /routes only to api\.paystage\.xyz/);
});

test("live guard fails when the API seller route does not answer 402", () => {
  const fixture = liveFixture();
  fixture.apiSeller = { status: 404, paymentRequired: null };
  FAILURE(evaluateIntel402Live(fixture), /api\.paystage\.xyz \/v1\/intel402\/seller answers 402/);
});

test("live guard fails when the seller challenge has the wrong payTo", () => {
  const fixture = liveFixture();
  fixture.apiSeller.paymentRequired = challenge({ payTo: "0x0000000000000000000000000000000000000000" });
  FAILURE(evaluateIntel402Live(fixture), /stated payTo and amount/);
});

test("live guard fails when the seller challenge has the wrong amount", () => {
  const fixture = liveFixture();
  fixture.apiSeller.paymentRequired = challenge({ amount: "19999" });
  FAILURE(evaluateIntel402Live(fixture), /stated payTo and amount/);
});

test("live guard fails when the seller challenge has the wrong network", () => {
  const fixture = liveFixture();
  fixture.apiSeller.paymentRequired = challenge({ network: "eip155:84532" });
  FAILURE(evaluateIntel402Live(fixture), /stated payTo and amount/);
});
