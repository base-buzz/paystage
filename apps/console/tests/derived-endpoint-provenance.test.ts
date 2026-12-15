/**
 * The provenance block on the two derived JSON endpoints (#964).
 *
 * Both routes serve numbers derived from a committed artefact. A saved copy has to be checkable against the
 * repo, so each payload carries `{ provenance: { source, version, readDate } }`:
 *
 *   - `source` is the artefact's repo-relative path;
 *   - `version` is the sha256 of that artefact's **committed bytes**, first 12 hex;
 *   - `readDate` is the date in the artefact's own date field.
 *
 * This test is the fetch half of the guard: it calls **each route handler** (the app's own GET, not the
 * lib module), parses the JSON, and recomputes the expected hash from disk. It fails when the block is
 * missing, carries only some fields, carries an extra field, or its version/date does not match the
 * artefact. The negative cases below run the same assertion against a tampered copy of the artefact, so
 * the assertion is shown to be capable of failing rather than trusted to.
 */
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import DERIVED from "../src/lib/derived-provenance.generated.json";
import { GET as chainSplitGET } from "../src/app/api/market/chain-split/route";
import { GET as providerGET } from "../src/app/api/provider-resources/route";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(APP_ROOT, "../..");

type Block = { source: string; version: string; readDate: string };

/** The three fields a payload must carry, in the order the assertion expects them to be the whole block. */
const SERVED_FIELDS = ["readDate", "source", "version"] as const;

const endpoints = DERIVED.endpoints as Record<string, Block & { readDateField: string }>;

/** Resolve `source.detailReadOn` without evaluating anything. */
function valueAt(value: unknown, dotted: string): unknown {
  return dotted
    .split(".")
    .reduce<unknown>((current, key) => (current && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined), value);
}

/** sha256 prefix of the committed bytes — the same definition the generator uses. */
function versionOf(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

/** What the block must say for an endpoint, recomputed from the file the route serves. */
function expected(endpoint: string): Block {
  const entry = endpoints[endpoint];
  expect(entry, `${endpoint} has no entry in derived-provenance.generated.json`).toBeTruthy();
  const bytes = readFileSync(join(REPO_ROOT, entry.source));
  const artefact = JSON.parse(bytes.toString("utf8")) as unknown;
  const raw = valueAt(artefact, entry.readDateField);
  const readDate = String(raw ?? "").slice(0, 10);
  return { source: entry.source, version: versionOf(bytes), readDate };
}

/** The assertion the check exists for: a missing, partial, extra-field or mismatched block throws. */
function assertProvenance(payload: unknown, endpoint: string, want: Block): void {
  const block = (payload as { provenance?: unknown } | null)?.provenance;
  if (!block || typeof block !== "object" || Array.isArray(block)) {
    throw new Error(`${endpoint}: payload carries no provenance block`);
  }
  const fields = Object.keys(block).sort();
  if (fields.join(",") !== [...SERVED_FIELDS].join(",")) {
    throw new Error(`${endpoint}: provenance is ${JSON.stringify(fields)}, expected exactly source, version and readDate`);
  }
  const record = block as Record<string, unknown>;
  for (const field of SERVED_FIELDS) {
    if (typeof record[field] !== "string" || (record[field] as string).trim() === "") {
      throw new Error(`${endpoint}: provenance.${field} is missing`);
    }
  }
  if (record.source !== want.source) throw new Error(`${endpoint}: provenance.source ${String(record.source)} != ${want.source}`);
  if (record.version !== want.version) {
    throw new Error(`${endpoint}: provenance.version ${String(record.version)} does not match the artefact hash ${want.version}`);
  }
  if (record.readDate !== want.readDate) {
    throw new Error(`${endpoint}: provenance.readDate ${String(record.readDate)} != the artefact's date ${want.readDate}`);
  }
}

const fetchEndpoint = async (endpoint: string) => {
  const response = endpoint === "/api/provider-resources" ? providerGET() : await chainSplitGET();
  expect(response.status, `${endpoint} status`).toBe(200);
  const payload = (await response.json()) as Record<string, unknown>;
  return { endpoint, payload };
};

describe("the two derived endpoints carry a provenance block (#964)", () => {
  it("serves the block on /api/provider-resources and it re-derives from the artefact", async () => {
    const { payload } = await fetchEndpoint("/api/provider-resources");
    expect(Array.isArray(payload.providers)).toBe(true);
    assertProvenance(payload, "/api/provider-resources", expected("/api/provider-resources"));
  });

  it("serves the block on /api/market/chain-split and it re-derives from the artefact", async () => {
    const { payload } = await fetchEndpoint("/api/market/chain-split");
    expect(Array.isArray(payload.weeks)).toBe(true);
    assertProvenance(payload, "/api/market/chain-split", expected("/api/market/chain-split"));
  });

  it("carries exactly the three fields, so the sidecar's bookkeeping never reaches the wire", async () => {
    for (const endpoint of ["/api/provider-resources", "/api/market/chain-split"]) {
      const { payload } = await fetchEndpoint(endpoint);
      expect(Object.keys((payload as { provenance: object }).provenance).sort()).toEqual([...SERVED_FIELDS]);
    }
  });

  it("dates the read from the artefact's own field, not from a typed literal", async () => {
    for (const endpoint of ["/api/provider-resources", "/api/market/chain-split"]) {
      const entry = endpoints[endpoint];
      const block = (await fetchEndpoint(endpoint)).payload as { provenance: Block };
      const artefact = JSON.parse(readFileSync(join(REPO_ROOT, entry.source), "utf8")) as unknown;
      const raw = valueAt(artefact, entry.readDateField);
      expect(block.provenance.readDate, `${endpoint} readDate`).toBe(String(raw).slice(0, 10));
      expect(block.provenance.readDate, `${endpoint} readDate shape`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(block.provenance.version, `${endpoint} version shape`).toMatch(/^[0-9a-f]{12}$/);
    }
  });

  it("fails on a missing block, a partial block and a mismatched version", async () => {
    const want = expected("/api/provider-resources");
    const payload = (await fetchEndpoint("/api/provider-resources")).payload as Record<string, unknown>;

    const { provenance, ...withoutBlock } = payload as { provenance: Block } & Record<string, unknown>;
    expect(provenance).toBeTruthy();
    expect(() => assertProvenance(withoutBlock, "/api/provider-resources", want)).toThrow(/no provenance block/);

    expect(() => assertProvenance({ provenance: { source: want.source } }, "/api/provider-resources", want)).toThrow(
      /expected exactly source, version and readDate/,
    );
    expect(() => assertProvenance({ provenance: { ...want, extra: "x" } }, "/api/provider-resources", want)).toThrow(
      /expected exactly source, version and readDate/,
    );
    expect(() => assertProvenance({ provenance: { ...want, version: "000000000000" } }, "/api/provider-resources", want)).toThrow(
      /does not match the artefact hash/,
    );
    expect(() => assertProvenance({ provenance: { ...want, readDate: "2026-01-01" } }, "/api/provider-resources", want)).toThrow(
      /!= the artefact's date/,
    );
  });

  it("changes the version when one byte of the artefact changes, so the assertion really fails", async () => {
    const entry = endpoints["/api/provider-resources"];
    const committed = readFileSync(join(REPO_ROOT, entry.source));
    const scratch = mkdtempSync(join(tmpdir(), "paystage-964-"));
    try {
      const tamperedPath = join(scratch, "provider-resources.generated.json");
      copyFileSync(join(REPO_ROOT, entry.source), tamperedPath);
      appendFileSync(tamperedPath, "\n");
      const tampered = readFileSync(tamperedPath);
      expect(tampered.length).toBe(committed.length + 1);
      expect(versionOf(tampered), "a one-byte change must change the version").not.toBe(versionOf(committed));

      const { payload } = await fetchEndpoint("/api/provider-resources");
      const want = expected("/api/provider-resources");
      expect(() => assertProvenance(payload, "/api/provider-resources", { ...want, version: versionOf(tampered) })).toThrow(
        /does not match the artefact hash/,
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("adds a block without altering the payload fields the endpoints already served", async () => {
    const provider = (await fetchEndpoint("/api/provider-resources")).payload as Record<string, unknown>;
    for (const field of ["schema", "source", "population", "distribution", "providers", "verification", "pathProbe"]) {
      expect(provider[field], `/api/provider-resources lost \`${field}\``).toBeTruthy();
    }
    const split = (await fetchEndpoint("/api/market/chain-split")).payload as Record<string, unknown>;
    for (const field of ["schema", "generatedAt", "source", "weeks", "latest", "gaps"]) {
      expect(split[field], `/api/market/chain-split lost \`${field}\``).toBeTruthy();
    }
  });
});
