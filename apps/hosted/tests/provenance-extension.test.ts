import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import {
  DERIVED_DATA_ROUTES,
  INTEL402_PROVENANCE,
  PROVENANCE_EXTENSION_KEY,
  buildRoutesConfig,
  type X402Config,
} from "../src/x402.js";
import {
  AS_OF_RAW_SHAPES,
  AS_OF_SCHEMA_PATTERN,
  INTEL402_PROVENANCE_AS_OF,
  PROVENANCE_JSON_SCHEMA,
  isPublishedAsOf,
  normaliseAsOf,
  provenanceDescription,
} from "../src/provenance-extension.js";

/**
 * #1824 — `paystage.provenance` on every derived-data challenge, plus its public JSON Schema.
 *
 * The four fields are `{source, datasetVersion, as_of, snapshotId}`. The challenge is what a buyer
 * reads before paying, so the test reads the actual `PAYMENT-REQUIRED` header from the app and
 * re-derives the id from the committed snapshot bytes — not from the exported constant.
 *
 * #2022 / R855: `as_of` is an ISO-8601 date in UTC (`YYYY-MM-DD`). A datetime is accepted on input
 * and truncated to its UTC date, naming the raw shape it came from; non-dates such as
 * `rolling_probes` and `2024` are rejected.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SNAPSHOT_REL = "apps/hosted/src/intel402-snapshot.generated.json";
const SCHEMA_FILE = "apps/hosted/src/paystage-provenance-1.schema.json";

const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

function mockFacilitatorClient() {
  return {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
    }),
    verify: vi.fn(),
    settle: vi.fn(),
  };
}

const CFG: X402Config = {
  price: "$0.002",
  network: "eip155:8453",
  payTo: FAKE_PAYTO,
  facilitatorUrl: "https://x402.org/facilitator",
};

function expectedFromCommittedBytes() {
  const bytes = readFileSync(join(ROOT, SNAPSHOT_REL));
  const snapshot = JSON.parse(bytes.toString("utf8")) as { schema: string; verifiedOn: string };
  const hash = createHash("sha256").update(bytes).digest("hex");
  const slug = snapshot.schema.split("/")[0];
  return {
    source: SNAPSHOT_REL,
    datasetVersion: snapshot.schema,
    as_of: snapshot.verifiedOn,
    snapshotId: `${slug}@${snapshot.verifiedOn}#sha256:${hash}`,
  };
}

type RouteShape = { description?: string; extensions?: Record<string, unknown> };

function routes(): Record<string, RouteShape> {
  return buildRoutesConfig(CFG) as unknown as Record<string, RouteShape>;
}

describe("#1824 paystage.provenance on derived-data challenges", () => {
  it("lists exactly the three intel402 derived-data routes", () => {
    expect([...DERIVED_DATA_ROUTES]).toEqual([
      "POST /v1/intel402/seller",
      "POST /v1/intel402/category",
      "POST /v1/intel402/cost",
    ]);
  });

  it("re-derives source, datasetVersion, as_of and snapshotId from the committed snapshot bytes", () => {
    const expected = expectedFromCommittedBytes();
    expect(INTEL402_PROVENANCE).toEqual(expected);
    expect(INTEL402_PROVENANCE.snapshotId).toMatch(
      /^[a-z0-9][a-z0-9-]*@\d{4}-\d{2}-\d{2}#sha256:[0-9a-f]{64}$/,
    );
  });

  it("puts exactly the four fields on every derived-data route, and nowhere else", () => {
    const expected = expectedFromCommittedBytes();
    const table = routes();
    for (const key of Object.keys(table)) {
      const value = (table[key]?.extensions ?? {})[PROVENANCE_EXTENSION_KEY];
      if ((DERIVED_DATA_ROUTES as readonly string[]).includes(key)) {
        expect(value, `${key} has no ${PROVENANCE_EXTENSION_KEY}`).toBeTruthy();
        expect(Object.keys(value as object).sort()).toEqual([
          "as_of",
          "datasetVersion",
          "snapshotId",
          "source",
        ]);
        expect(value).toEqual(expected);
      } else {
        expect(table[key]?.extensions ?? {}, key).not.toHaveProperty(PROVENANCE_EXTENSION_KEY);
      }
    }
  });

  it("carries the readable provenance sentence in every derived resource description", () => {
    const expected = expectedFromCommittedBytes();
    const table = routes();
    for (const key of DERIVED_DATA_ROUTES) {
      const description = table[key]?.description ?? "";
      expect(description, key).toContain("Derived from PayStage intel402 snapshot");
      expect(description, key).toContain(`datasetVersion ${expected.datasetVersion}`);
      expect(description, key).toContain(`as_of ${expected.as_of}`);
      expect(description, key).toContain(PROVENANCE_EXTENSION_KEY);
    }
  });

  it("emits the extension and matching description sentence on each real 402 response", async () => {
    const expected = expectedFromCommittedBytes();
    const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient() as never });
    for (const key of DERIVED_DATA_ROUTES) {
      const [, path] = key.split(" ");
      const res = await app.request(path as string, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(res.status, key).toBe(402);
      const header = res.headers.get("payment-required") as string;
      expect(header, key).toBeTruthy();
      const challenge = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as {
        resource?: { description?: string };
        extensions?: Record<string, unknown>;
      };
      expect(challenge.extensions?.[PROVENANCE_EXTENSION_KEY], key).toEqual(expected);
      const description = challenge.resource?.description ?? "";
      expect(description, key).toContain(`datasetVersion ${expected.datasetVersion}`);
      expect(description, key).toContain(`as_of ${expected.as_of}`);
      expect(description, key).toContain(PROVENANCE_EXTENSION_KEY);
    }
  });

  it("serves the JSON Schema on the API host and matches the committed schema file", async () => {
    const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient() as never });
    const res = await app.request("/schema/paystage-provenance-1");
    expect(res.status).toBe(200);
    const served = (await res.json()) as Record<string, unknown>;
    const committed = JSON.parse(readFileSync(join(ROOT, SCHEMA_FILE), "utf8")) as Record<string, unknown>;
    expect(served).toEqual(committed);
    expect(served).toEqual(PROVENANCE_JSON_SCHEMA);
    expect(served.$id).toBe("https://paystage.xyz/specs/paystage-provenance-1.schema.json");
    expect(served.required).toEqual(["source", "datasetVersion", "as_of", "snapshotId"]);
    expect(served.additionalProperties).toBe(false);
  });

  it("keeps the description helper deterministic (no request-time clock)", () => {
    expect(provenanceDescription("Q?")).toBe(
      "Q? Derived from PayStage intel402 snapshot (datasetVersion intel402-seller-snapshot/v2, as_of 2026-12-01); exact id in paystage.provenance.",
    );
  });

  it("publishes as_of as an ISO-8601 UTC date (YYYY-MM-DD), not a datetime", () => {
    expect(INTEL402_PROVENANCE.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(isPublishedAsOf(INTEL402_PROVENANCE.as_of)).toBe(true);
    expect(INTEL402_PROVENANCE_AS_OF).toEqual({
      value: INTEL402_PROVENANCE.as_of,
      rawShape: "date",
      raw: INTEL402_PROVENANCE.as_of,
    });
    expect(isPublishedAsOf("2026-12-01T00:00:00.000Z")).toBe(false);
    expect(isPublishedAsOf("rolling_probes")).toBe(false);
    expect(isPublishedAsOf("2024")).toBe(false);
  });

  it("accepts a datetime and truncates to the UTC date, naming the raw shape beside the value", () => {
    expect([...AS_OF_RAW_SHAPES]).toEqual(["date", "iso-datetime-utc", "iso-datetime-offset"]);
    expect(normaliseAsOf("2026-12-01")).toEqual({ value: "2026-12-01", rawShape: "date", raw: "2026-12-01" });
    expect(normaliseAsOf("2026-11-20T00:00:00.000Z")).toEqual({
      value: "2026-11-20",
      rawShape: "iso-datetime-utc",
      raw: "2026-11-20T00:00:00.000Z",
    });
    expect(normaliseAsOf("2026-12-01T23:59:59Z")).toEqual({
      value: "2026-12-01",
      rawShape: "iso-datetime-utc",
      raw: "2026-12-01T23:59:59Z",
    });
    // An offset datetime is converted to its UTC instant before truncation.
    expect(normaliseAsOf("2026-12-01T00:30:00+13:00")).toEqual({
      value: "2026-11-30",
      rawShape: "iso-datetime-offset",
      raw: "2026-12-01T00:30:00+13:00",
    });
    expect(normaliseAsOf("2026-12-01T23:30:00-05:00")).toEqual({
      value: "2026-12-02",
      rawShape: "iso-datetime-offset",
      raw: "2026-12-01T23:30:00-05:00",
    });
  });

  it("rejects non-dates instead of coercing them", () => {
    for (const bad of [
      "rolling_probes",
      "2024",
      "1791884931",
      1791884931,
      "2026-13-01",
      "2026-02-30",
      "2026-12-01T00:00:00",
      "yesterday",
      "",
      null,
      undefined,
      {},
    ]) {
      expect(normaliseAsOf(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("publishes the format contract in the served JSON Schema", () => {
    const asOf = (PROVENANCE_JSON_SCHEMA.properties as Record<string, { pattern?: string; description?: string }>).as_of;
    expect(asOf).toBeTruthy();
    expect(asOf?.pattern).toBe(AS_OF_SCHEMA_PATTERN);
    const re = new RegExp(asOf?.pattern as string);
    expect(re.test("2026-12-01")).toBe(true);
    expect(re.test("2026-11-20T00:00:00.000Z")).toBe(true);
    expect(re.test("rolling_probes")).toBe(false);
    expect(re.test("2024")).toBe(false);
    expect(asOf?.description).toContain("YYYY-MM-DD");
    expect(asOf?.description).toContain("UTC");
    expect(asOf?.description).toContain("truncated");
    expect(asOf?.description).toContain("rolling_probes");
  });
});
