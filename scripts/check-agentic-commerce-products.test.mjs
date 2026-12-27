#!/usr/bin/env node
/**
 * Tests for `scripts/check-agentic-commerce-products.mjs` (row #1927).
 *
 * The row's guard is about product identity, not about AWS: the one product is api.paystage.xyz,
 * a property is a product only when it has its own x402 endpoint host, and no property is listed
 * while its endpoint 404s. No test touches the network; the live probe receives a fake fetch.
 *
 *   node --test scripts/check-agentic-commerce-products.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  POLICY_KEY_SENTENCE,
  REGISTER_PATH,
  auditRegister,
  parseKnownX402Routes,
  probeLive,
} from "./check-agentic-commerce-products.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const POLICY_NOTE = join(ROOT, "docs/research/agentic-commerce-product-identity.md");
const DISCOVERY_SOURCE = join(ROOT, "apps/hosted/src/x402-discovery.ts");

const committedRegister = () => JSON.parse(readFileSync(join(ROOT, REGISTER_PATH), "utf8"));
const policyNote = () => readFileSync(POLICY_NOTE, "utf8");
const knownRoutes = () =>
  parseKnownX402Routes(readFileSync(DISCOVERY_SOURCE, "utf8")).routes;

const audit = (register, routes = knownRoutes()) =>
  auditRegister({ register, knownRoutes: routes, policyNote: policyNote() });

/** A fixture where intel402.xyz has become its own endpoint host with its own identity. */
function secondProductRegister() {
  const register = committedRegister();
  register.candidates = register.candidates.map((candidate) =>
    candidate.property === "intel402.xyz"
      ? { ...candidate, status: "endpoint host", ownEndpointHost: true, endpointHost: "api.intel402.xyz" }
      : candidate,
  );
  register.products.push({
    productId: "prod-intel402-001",
    listingStatus: "listed",
    name: "intel402",
    endpointUrl: "https://api.intel402.xyz",
    quoteSigningKey: "key-intel402-001",
    iss: "https://api.intel402.xyz",
    properties: ["intel402.xyz"],
    notes: "fixture: paid routes resolve on its own host",
  });
  return register;
}

test("the committed single-product register passes offline", () => {
  const register = committedRegister();
  assert.deepEqual(audit(register), []);
  assert.equal(register.products.length, 1);
  assert.equal(register.products[0].endpointUrl, "https://api.paystage.xyz");
  assert.equal(register.products[0].listingStatus, "pending listing");
  assert.equal(register.products[0].productId, null);
  assert.ok(policyNote().includes(POLICY_KEY_SENTENCE));
});

test("a register that lists intel402.xyz as a product while it has no own endpoint host fails", () => {
  const register = committedRegister();
  register.products.push({
    productId: "prod-intel402-001",
    listingStatus: "listed",
    name: "intel402",
    endpointUrl: "https://api.intel402.xyz",
    quoteSigningKey: "key-intel402-001",
    iss: "https://api.intel402.xyz",
    properties: ["intel402.xyz"],
    notes: "fixture: a property split without its own endpoint host",
  });
  // Even with a route on the claimed host, the register itself says it is not an endpoint host.
  const problems = audit(register, [...knownRoutes(), "https://api.intel402.xyz/v1/intel402/seller"]);
  assert.equal(problems.length > 0, true);
  assert.ok(
    problems.some((problem) => /intel402\.xyz.*no x402 endpoint host/.test(problem)),
    `expected the no-endpoint-host problem, got: ${problems.join(" | ")}`,
  );
});

test("listing intel402.xyz on the shared host is also a property split", () => {
  const register = committedRegister();
  register.products.push({
    productId: "prod-intel402-001",
    listingStatus: "listed",
    name: "intel402",
    endpointUrl: "https://api.paystage.xyz",
    quoteSigningKey: "key-intel402-001",
    iss: "https://api.paystage.xyz",
    properties: ["intel402.xyz"],
    notes: "fixture: same shared endpoint, second product",
  });
  const problems = audit(register);
  assert.ok(
    problems.some((problem) => /intel402\.xyz.*no x402 endpoint host|without its own x402 endpoint host/.test(problem)),
    `expected a property-split problem, got: ${problems.join(" | ")}`,
  );
});

test("a listed product whose endpoint 404s (fake fetch) fails", async () => {
  const register = committedRegister();
  const fake404 = async (url) => ({ status: 404, ok: false, url, json: async () => ({}) });
  const problems = await probeLive({ register, fetchImpl: fake404 });
  assert.equal(problems.length > 0, true);
  assert.ok(
    problems.some((problem) => /404/.test(problem)),
    `expected a 404 problem, got: ${problems.join(" | ")}`,
  );
});

test("a discovery document that points only at another host is not its own endpoint host", async () => {
  const register = {
    products: [
      {
        name: "intel402",
        endpointUrl: "https://intel402.xyz",
        iss: "https://intel402.xyz",
        listingStatus: "fixture",
      },
    ],
  };
  const fakePointer = async (url) =>
    url.endsWith("/.well-known/x402")
      ? {
          status: 200,
          ok: true,
          json: async () => ({ resources: ["https://api.paystage.xyz/v1/intel402/seller"] }),
        }
      : { status: 200, ok: true };
  const problems = await probeLive({ register, fetchImpl: fakePointer });
  assert.ok(
    problems.some((problem) => /names no paid resource under/.test(problem)),
    `expected a pointer-is-not-a-host problem, got: ${problems.join(" | ")}`,
  );
});

test("a second product with its own productId, key and iss passes", () => {
  const register = secondProductRegister();
  const routes = [...knownRoutes(), "https://api.intel402.xyz/v1/intel402/seller"];
  assert.deepEqual(audit(register, routes), []);
  assert.equal(register.products.length, 2);
});

test("a listed product missing its project identity fails", () => {
  const register = secondProductRegister();
  register.products[1].productId = null;
  register.products[1].quoteSigningKey = null;
  const problems = audit(register, [...knownRoutes(), "https://api.intel402.xyz/v1/intel402/seller"]);
  assert.ok(problems.some((problem) => /listed without a productId/.test(problem)));
  assert.ok(problems.some((problem) => /listed without a quote-signing key/.test(problem)));
});

test("iss must equal the registered endpoint URL character for character", () => {
  const register = secondProductRegister();
  register.products[1].iss = "https://api.intel402.xyz/v1";
  const problems = audit(register, [...knownRoutes(), "https://api.intel402.xyz/v1/intel402/seller"]);
  assert.ok(problems.some((problem) => /must equal the endpoint URL/.test(problem)));
});

test("the offline CLI exits 0 on the committed register without touching the network", () => {
  const run = spawnSync(process.execPath, ["scripts/check-agentic-commerce-products.mjs"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  assert.equal(run.status, 0, `stderr: ${run.stderr}`);
  assert.match(run.stdout, /agentic-commerce-products: ok/);
});
