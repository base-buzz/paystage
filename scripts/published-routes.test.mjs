import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_BYTE_BUDGET,
  derivePublishedRoute,
  formatMegabytes,
  scanRouteCount,
} from "./lib/published-routes.mjs";

test("counts OpenAPI paths in pretty and minified JSON identically", () => {
  const doc = {
    openapi: "3.1.0",
    paths: {
      "/a": { get: { responses: { 200: { description: "ok" } } } },
      "/b": { post: { parameters: [{ name: "x", required: true }] } },
      "/c": { get: { tags: ["a", "b"] } },
    },
  };
  const pretty = JSON.stringify(doc, null, 2);
  const minified = JSON.stringify(doc);
  assert.equal(scanRouteCount(pretty).routes, 3);
  assert.equal(scanRouteCount(minified).routes, 3);
  assert.equal(scanRouteCount(pretty).key, "paths");
});

test("counts an x402 manifest's resources array", () => {
  const manifest = JSON.stringify({ version: 1, resources: ["https://a.test/one", "https://a.test/two"] });
  assert.deepEqual(scanRouteCount(manifest), { routes: 2, key: "resources" });
  assert.equal(scanRouteCount(JSON.stringify({ resources: [] })).routes, 0);
});

test("a truncated prefix counts the complete path entries seen before the cut, as a floor", () => {
  const full = JSON.stringify({
    openapi: "3.1.0",
    paths: {
      "/a": { get: { description: "first" } },
      "/b": { post: { description: "second" } },
      "/c": { delete: { description: "third" } },
    },
  }, null, 2);
  /** Cut inside the third path key, so only the two complete entries before it count. */
  const cut = full.indexOf('"/c"');
  const prefix = full.slice(0, cut + 2);
  assert.equal(scanRouteCount(prefix).routes, 2);
});

test("a document with neither root paths nor resources returns no key", () => {
  const result = scanRouteCount(JSON.stringify({ openapi: "3.1.0", info: { title: "x" } }));
  assert.equal(result.key, null);
  assert.equal(result.routes, 0);
});

test("derivePublishedRoute keeps the floor flag and full content length beside a truncated count", () => {
  const record = derivePublishedRoute("X402Helper.xyz", {
    kind: "openapi",
    sourceUrl: "https://x402helper.xyz/openapi.json",
    readOn: "2026-12-15",
    routesPublished: 11500,
    bytesRead: 62_500_000,
    contentLength: 171_727_034,
    truncated: true,
    status: 200,
  });
  assert.equal(record.host, "x402helper.xyz");
  assert.equal(record.countIsFloor, true);
  assert.equal(record.truncated, true);
  assert.equal(record.contentLength, 171_727_034);
  assert.equal(DEFAULT_BYTE_BUDGET, 62_500_000);
});

test("an absent host record is kept with its checked URLs and reason", () => {
  const record = derivePublishedRoute("blockrun.test", {
    kind: "none",
    readOn: "2026-12-15",
    checked: [
      { url: "https://blockrun.test/openapi.json", status: 404, reason: "HTTP 404" },
      { url: "https://blockrun.test/.well-known/x402", status: 404, reason: "HTTP 404" },
    ],
    reason: "both 404",
  });
  assert.equal(record.kind, "none");
  assert.equal(record.checked.length, 2);
  assert.equal(record.reason, "both 404");
});

test("formats a byte slice as MB without hiding the size", () => {
  assert.equal(formatMegabytes(62_500_000), "62.5");
  assert.equal(formatMegabytes(171_727_034), "172");
  assert.equal(formatMegabytes(0), null);
});
