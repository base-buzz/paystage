/**
 * The registry helpers are a guard as much as a utility: they must add the tombstone flag to every
 * request, refuse `status=`, and never let a deleted row answer "current version" (#1090).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { latestVersionFromListing, registryUrl } from "./registry.mjs";

const NAME = "io.github.base-buzz/x402-payment-safety";
const meta = (status) => ({ _meta: { "io.modelcontextprotocol.registry/official": { status } } });
const row = (version, status) => ({ server: { name: NAME, version }, ...meta(status) });

test("a listing URL gains include_deleted=true", () => {
  const out = new URL(registryUrl("https://registry.modelcontextprotocol.io/v0/servers?search=x&limit=10"));
  assert.equal(out.searchParams.get("include_deleted"), "true");
});

test("a by-name versions URL gains include_deleted=true — it is still not an existence test", () => {
  const out = new URL(registryUrl("https://registry.modelcontextprotocol.io/v0/servers/io.github.base-buzz%2Fx/versions"));
  assert.equal(out.searchParams.get("include_deleted"), "true");
});

test("status= is refused rather than silently dropped", () => {
  assert.throws(
    () => registryUrl("https://registry.modelcontextprotocol.io/v0/servers?status=deleted"),
    /status=/,
  );
});

test("the latest current version ignores a deleted tombstone", () => {
  const payload = { servers: [row("0.8.18", "active"), row("0.8.19", "active"), row("0.9.0", "deleted")] };
  assert.equal(latestVersionFromListing(payload, NAME), "0.8.19");
});

test("a name that is only a tombstone is not a current version", () => {
  assert.equal(latestVersionFromListing({ servers: [row("0.9.0", "deleted")] }, NAME), null);
});

test("another server's rows are never used for this name", () => {
  const other = { server: { name: "ac.other/server", version: "9.9.9" }, ...meta("active") };
  assert.equal(latestVersionFromListing({ servers: [other] }, NAME), null);
});
