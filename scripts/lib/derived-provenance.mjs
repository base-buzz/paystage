/**
 * Provenance for the two derived JSON endpoints — #964.
 *
 * A reader of `/api/provider-resources` or `/api/market/chain-split` gets numbers derived from a committed
 * artefact. Until this module, the payload named its upstream source and its capture date but not **which
 * bytes** of the artefact the answer came from, so a saved copy could not be checked against the repo.
 *
 * The block this module computes has one shape and three fields:
 *
 *   { source, version, readDate }
 *
 *   - `source` is the committed artefact's repo-relative path — the file the endpoint serves.
 *   - `version` is the **sha256 of that file's bytes**, first 12 hex characters. It is computed here from
 *     the bytes; nothing in the repo types it. A tampered artefact produces a different version, which is
 *     the whole point: the hash is the thing a saved payload can be checked against.
 *   - `readDate` is read from the artefact's **own** date field (`readDateField`), never passed in. For the
 *     provider record that is `source.detailReadOn` — the newest read of the endpoint detail — and for the
 *     weekly chain split it is `generatedAt`, the day the series row was written.
 *
 * The block is written to `apps/console/src/lib/derived-provenance.generated.json` by
 * `scripts/gen-derived-provenance.mjs` at build time, and read by the routes and by the endpoint check
 * (`apps/console/tests/derived-endpoint-provenance.test.ts`), which recomputes the hash from disk and
 * fails when a payload is missing it, carries only part of it, or carries a version the artefact no longer
 * matches.
 *
 * The `/api/market/chain-split` route serves `market-chain-split.generated.json`, not
 * `market-chain-split-addresses.json`: the addresses file is an input to the generator, and a hash of it
 * would be a hash of something the endpoint does not serve. The version covers the bytes on the wire.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Schema name for the generated sidecar. */
export const SCHEMA = "paystage-derived-provenance/v1";

/** The generated sidecar, repo-relative, the same path the routes import. */
export const OUTPUT = "apps/console/src/lib/derived-provenance.generated.json";

/**
 * The endpoints this block covers, each with the artefact it actually serves and the field the read date
 * comes from. Adding an endpoint here is the only way to give it a block: a route cannot type one.
 */
export const ENDPOINTS = Object.freeze([
  Object.freeze({
    path: "/api/provider-resources",
    route: "apps/console/src/app/api/provider-resources/route.ts",
    source: "apps/console/src/lib/provider-resources.generated.json",
    readDateField: "source.detailReadOn",
    why: "the observatory provider record the price index links from",
  }),
  Object.freeze({
    path: "/api/market/chain-split",
    route: "apps/console/src/app/api/market/chain-split/route.ts",
    source: "apps/console/src/lib/market-chain-split.generated.json",
    readDateField: "generatedAt",
    why: "the committed weekly per-chain split series",
  }),
]);

/** Thrown when an artefact cannot supply a block: missing file, unparseable JSON, absent date field. */
export class ProvenanceError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProvenanceError";
  }
}

/** A sha256 digest rendered as the 12-character version the block carries. */
export function versionOf(bytes) {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

/** Resolve a dotted field path (`source.detailReadOn`) without evaluating anything. */
export function valueAt(value, dotted) {
  return dotted.split(".").reduce((current, key) => (current && typeof current === "object" ? current[key] : undefined), value);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Read one artefact's bytes and return its block. The date is taken from the artefact, so a date literal in
 * this file is impossible; a missing or non-date field is a refusal, not a fallback.
 */
export function provenanceFor(root, endpoint) {
  const file = join(root, endpoint.source);
  if (!existsSync(file)) throw new ProvenanceError(`${endpoint.path}: artefact missing at ${endpoint.source}`);
  const bytes = readFileSync(file);
  let artefact;
  try {
    artefact = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new ProvenanceError(`${endpoint.path}: artefact ${endpoint.source} is not JSON — ${error.message}`);
  }
  const raw = valueAt(artefact, endpoint.readDateField);
  if (raw === undefined || raw === null || raw === "") {
    throw new ProvenanceError(`${endpoint.path}: ${endpoint.source} has no \`${endpoint.readDateField}\` to date the read`);
  }
  const readDate = String(raw).slice(0, 10);
  if (!DATE.test(readDate) || Number.isNaN(Date.parse(readDate))) {
    throw new ProvenanceError(`${endpoint.path}: \`${endpoint.readDateField}\` is not a date: ${JSON.stringify(raw)}`);
  }
  return { source: endpoint.source, version: versionOf(bytes), readDate };
}

/** Build the whole sidecar for a repo root. The key order is fixed so `--check` compares bytes, not luck. */
export function buildDerivedProvenance(root) {
  const endpoints = {};
  for (const endpoint of ENDPOINTS) {
    const block = provenanceFor(root, endpoint);
    endpoints[endpoint.path] = { ...block, readDateField: endpoint.readDateField };
  }
  return { schema: SCHEMA, endpoints };
}

/** Render the sidecar as the exact bytes the generator writes and `--check` compares. */
export function renderDerivedProvenance(root) {
  return `${JSON.stringify(buildDerivedProvenance(root), null, 2)}\n`;
}
