import { describe, expect, it, vi, beforeEach } from "vitest";
import { createApp } from "../src/app.js";
import { resetFreeTierBuckets, PROPERTY_FREE_DAILY_LIMIT } from "../src/free-tier.js";
import {
  ebrpTaxRoll,
  newYorkRoll,
  nyc311,
  ohioParcel,
  type PropertyRecord,
  type ServiceRequest,
} from "@paystage/property-underwrite";
import type { PropertySource } from "../src/routes/property.js";

const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const TX_HASH = `0x${"ab".repeat(32)}`;
const PAYER = "0x00000000000000000000000000000000000000A1";
const NOW = "2026-12-26T00:00:00.000Z";
const CTX = { snapshot: "2026-12-26" };

const records: PropertyRecord[] = [
  ohioParcel(
    {
      county: "Clark",
      local_parcel_id: "1301504672100023",
      state_parcel_id: "39023-1301504672100023",
      state_luc: "511: Res-Custom Code",
      situs_address_all: "817  SYLVAN SHORES DR  SOUTH VIENNA 45369",
      cama_data_site: "https://clarkcountyauditor.org/Parcel?Parcel=1301504672100023",
    },
    CTX,
  ),
  newYorkRoll(
    {
      roll_year: "2023",
      county_name: "Albany",
      municipality_name: "Albany",
      swis_code: "010100",
      property_class: "210",
      property_class_description: "One Family Year-Round Residence",
      print_key_code: "40.00-3-1",
      parcel_address_number: "817",
      parcel_address_street: "SYLVAN SHORES",
      parcel_address_suff: "DR",
      primary_owner_first_name: "LEROYAL",
      primary_owner_last_name: "WILSON",
      full_market_value: "140000",
      assessment_total: "110000",
    },
    CTX,
  ),
  newYorkRoll(
    {
      roll_year: "2024",
      county_name: "Albany",
      municipality_name: "Albany",
      swis_code: "010100",
      property_class: "210",
      property_class_description: "One Family Year-Round Residence",
      print_key_code: "40.00-3-1",
      parcel_address_number: "817",
      parcel_address_street: "SYLVAN SHORES",
      parcel_address_suff: "DR",
      primary_owner_first_name: "LEROYAL",
      primary_owner_last_name: "WILSON",
      full_market_value: "150000",
      assessment_total: "120000",
    },
    CTX,
  ),
  ebrpTaxRoll(
    {
      assessment_no: "011-0499-3",
      tax_year: "2025",
      taxpayer_name: "WILSON, LEROYAL",
      parcel_address: "817 SYLVAN SHORES DR",
      structure_use: "SINGLE FAMILY",
      unit_type: "DWELLING",
      fair_market_val: "150000",
      total_value: "15000",
    },
    CTX,
  ),
];

const requests: ServiceRequest[] = [
  nyc311(
    {
      unique_key: "1",
      created_date: "2026-06-01T12:00:00.000",
      complaint_type: "HEAT/HOT WATER",
      status: "Open",
      incident_address: "817 SYLVAN SHORES DR",
      agency: "HPD",
      borough: "QUEENS",
    },
    CTX,
  ),
  nyc311(
    {
      unique_key: "2",
      created_date: "2026-07-01T12:00:00.000",
      complaint_type: "NOISE - RESIDENTIAL",
      status: "Closed",
      incident_address: "1 Other Street",
      agency: "NYPD",
      borough: "QUEENS",
    },
    CTX,
  ),
];

const source: PropertySource = {
  records,
  requests,
  snapshot: "2026-12-26",
  dockets: {
    snapshot: "2026-12-20",
    cases: [
      {
        caseId: "case-2",
        caseName: "Leroyal Wilson v. Example Holdings LLC",
        caseNumber: "3:24-cv-00002",
        court: "N.D. Ala.",
        url: "https://example.test/case-2",
      },
    ],
  },
  refusals: [{ source: "cook-assessor", reason: "not loaded in this fixture" }],
};

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

function mockFacilitatorClient(paid: boolean) {
  return {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
    }),
    verify: vi.fn().mockResolvedValue(paid ? { isValid: true, payer: PAYER } : { isValid: false }),
    settle: vi.fn().mockResolvedValue({
      success: true,
      transaction: TX_HASH,
      network: "eip155:84532",
      payer: PAYER,
    }),
  };
}

type App = ReturnType<typeof createApp>;

const PATH = "/v1/property/underwrite";
const BODY = { address: "817 Sylvan Shores Dr, South Vienna OH" };

async function signedHeaderFor(app: App, body: unknown): Promise<string> {
  const challenge = await app.request(PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(challenge.status).toBe(402);
  const raw = challenge.headers.get("payment-required");
  expect(raw).toBeTruthy();
  const decoded = JSON.parse(Buffer.from(raw as string, "base64").toString("utf8")) as { accepts: unknown[] };
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: decoded.accepts[0],
      payload: { authorization: { from: PAYER }, signature: `0x${"11".repeat(65)}` },
    }),
  ).toString("base64");
}

describe("POST /v1/property/underwrite", () => {
  beforeEach(() => resetFreeTierBuckets());

  it("answers 503 before payment when no property store is configured", async () => {
    const client = mockFacilitatorClient(false);
    const app = createApp(baseEnv, { facilitatorClient: client as never });
    const res = await app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(BODY),
    });
    expect(res.status).toBe(503);
    expect(res.headers.get("payment-required")).toBeNull();
    const body = (await res.json()) as { error?: string; is_retriable?: boolean };
    expect(body.error).toBe("property_store_not_configured");
    expect(body.is_retriable).toBe(false);
    expect(client.settle).not.toHaveBeenCalled();
  });

  it("still answers the x402 challenge to a bare probe when no property store is configured", async () => {
    const client = mockFacilitatorClient(false);
    const app = createApp(baseEnv, { facilitatorClient: client as never });
    const res = await app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(402);
    expect(res.headers.get("payment-required")).toBeTruthy();
    expect(client.settle).not.toHaveBeenCalled();
  });

  it("challenges an unpaid call at $0.05 (50,000 atomic USDC) with a real x402 envelope", async () => {
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(false) as never,
      propertySource: source,
      propertyNow: () => NOW,
    });
    const res = await app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(BODY),
    });
    expect(res.status).toBe(402);
    const raw = res.headers.get("payment-required") as string;
    expect(Buffer.byteLength(raw, "utf8")).toBeLessThan(3072);
    const decoded = JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as {
      accepts: Array<{ scheme: string; network: string; amount: string; payTo: string }>;
    };
    expect(decoded.accepts[0]).toMatchObject({
      scheme: "exact",
      network: "eip155:84532",
      amount: "50000",
    });
    expect(decoded.accepts[0]?.payTo.toLowerCase()).toBe(FAKE_PAYTO.toLowerCase());
  });

  it("serves the cross-county answer when paid, with trajectory, distress, litigation and provenance", async () => {
    const client = mockFacilitatorClient(true);
    const app = createApp(baseEnv, {
      facilitatorClient: client as never,
      propertySource: source,
      propertyNow: () => NOW,
    });
    const header = await signedHeaderFor(app, BODY);
    const res = await app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json", "payment-signature": header },
      body: JSON.stringify(BODY),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      query: { address: string };
      properties: Array<{ record: { provenance: { source: string; snapshot: string } }; matchedOn: string[] }>;
      trajectory: { points: Array<{ year: number; provenance: unknown[] }> };
      distress: { requestCount: number; provenance: Array<{ source: string }>; caveat: string };
      litigation: { flags: Array<{ matches: Array<{ caseName: string; role: string }> }> };
      refusals: Array<{ source: string; reason: string }>;
      caveats: string[];
      snapshot: string;
      asOf: string;
      access: { paid: boolean; price_atomic: string; network: string; free_tier: unknown };
    };

    expect(body.ok).toBe(true);
    expect(body.query.address).toBe("817 SYLVAN SHORES DRIVE");
    expect(body.properties.map((match) => match.record.provenance.source).sort()).toEqual([
      "ebrp-tax-roll",
      "ny-assessment-rolls",
      "ny-assessment-rolls",
      "oh-parcels",
    ]);
    expect(body.properties.every((match) => match.matchedOn.includes("address"))).toBe(true);
    expect(body.properties.every((match) => match.record.provenance.snapshot === "2026-12-26")).toBe(true);
    expect(body.trajectory.points.map((point) => point.year)).toEqual([2023, 2024, 2025]);
    expect(body.trajectory.points.every((point) => point.provenance.length > 0)).toBe(true);
    // The 311 index counts only requests attached to the joined address.
    expect(body.distress.requestCount).toBe(1);
    expect(body.distress.provenance[0]?.source).toBe("nyc-311");
    expect(body.distress.caveat).toContain("report, not a finding");
    expect(body.litigation.flags[0]?.matches[0]).toMatchObject({
      caseName: "Leroyal Wilson v. Example Holdings LLC",
      role: "plaintiff",
    });
    expect(body.refusals).toEqual([{ source: "cook-assessor", reason: "not loaded in this fixture" }]);
    expect(body.caveats.length).toBeGreaterThanOrEqual(4);
    expect(body.snapshot).toBe("2026-12-26");
    expect(body.asOf).toBe(NOW);
    expect(body.access).toMatchObject({
      paid: true,
      price_atomic: "50000",
      network: "eip155:84532",
      free_tier: null,
    });
    expect(client.settle).toHaveBeenCalledTimes(1);
  });

  it("answers a malformed body or a body with no key with 400 problem details", async () => {
    const app = createApp({ ...baseEnv, FREE_TIER_ENABLED: "false" }, {
      protect: false,
      propertySource: source,
      propertyNow: () => NOW,
    });

    const badJson = await app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as { error: string }).error).toBe("property_invalid_body");

    const noKey = await app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: "   " }),
    });
    expect(noKey.status).toBe(400);
    expect(((await noKey.json()) as { error: string }).error).toBe("property_invalid_query");
  });

  it("serves 25 free calls/day per caller and then reaches the 402 challenge without burning calls on bad bodies", async () => {
    const app = createApp(
      { ...baseEnv, FREE_TIER_ENABLED: "true" },
      {
        facilitatorClient: mockFacilitatorClient(false) as never,
        propertySource: source,
        propertyNow: () => NOW,
      },
    );
    const headers = { "content-type": "application/json", "cf-connecting-ip": "203.0.113.205" };

    // A bare probe must not burn a free call; it reaches the x402 challenge.
    const bare = await app.request(PATH, { method: "POST", headers, body: JSON.stringify({}) });
    expect(bare.status).toBe(402);

    const first = await app.request(PATH, { method: "POST", headers, body: JSON.stringify(BODY) });
    expect(first.status).toBe(200);
    expect(first.headers.get("x-paystage-free-tier")).toBe("free");
    expect(first.headers.get("x-paystage-free-remaining")).toBe(String(PROPERTY_FREE_DAILY_LIMIT - 1));
    const firstBody = (await first.json()) as {
      access: { paid: boolean; free_tier: { limit: number; remaining: number; period: string } };
      properties: unknown[];
    };
    expect(firstBody.access.paid).toBe(false);
    expect(firstBody.access.free_tier).toMatchObject({
      limit: PROPERTY_FREE_DAILY_LIMIT,
      remaining: PROPERTY_FREE_DAILY_LIMIT - 1,
      period: "day",
    });
    expect(firstBody.properties.length).toBeGreaterThan(0);

    for (let i = 1; i < PROPERTY_FREE_DAILY_LIMIT; i += 1) {
      const res = await app.request(PATH, { method: "POST", headers, body: JSON.stringify(BODY) });
      expect(res.status).toBe(200);
    }
    const over = await app.request(PATH, { method: "POST", headers, body: JSON.stringify(BODY) });
    expect(over.status).toBe(402);
    expect(over.headers.get("payment-required")).toBeTruthy();
  });
});
