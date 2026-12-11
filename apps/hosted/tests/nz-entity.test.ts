import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { fetchEntity, MbieClientError, mbieConfigFromEnv } from "../src/mbie/client.js";
import { normaliseEntity, type NzEntityRecord } from "../src/mbie/normalise.js";
import { diffRecords, ingestEntity, type EntityIngestWriter } from "../src/mbie/ingest.js";
import { resetFreeTierBuckets } from "../src/free-tier.js";
import type { NzEntityStore } from "../src/mbie/store.js";

/**
 * The first data product: a real x402 challenge at $0.05, a normaliser that never invents a field,
 * and a client that fails closed when the operator's MBIE subscription key is absent.
 *
 * The raw fixture is **constructed** from the documented NZBN v5 shape, not captured from a live
 * call: the live API is reachable but requires the operator's key, which is not in this container.
 * Its extra address/email/phone/date-of-birth fields are deliberate bait for the privacy allowlist.
 */
const RAW = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/nz-entity-raw.json", import.meta.url)), "utf8"),
) as Record<string, unknown>;

const NZBN = "9429036975273";
const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const TX_HASH = `0x${"ab".repeat(32)}`;
const PAYER = "0x00000000000000000000000000000000000000A1";

const verifiedAt = "2026-12-02T05:40:00.000Z";
const record: NzEntityRecord = normaliseEntity(RAW, {
  verifiedAt,
  sourceVersion: "2026-11-30",
});

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  MBIE_PUBLISH_APPROVED: "true",
  MBIE_API_KEY: "test-subscription-key",
  FREE_TIER_ENABLED: "false",
};

function memoryStore(value: NzEntityRecord | null): NzEntityStore {
  return {
    async get(nzbn: string) {
      return nzbn === NZBN ? { ok: true, record: value } : { ok: true, record: null };
    },
  };
}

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

async function signedHeaderFor(app: App, path: string): Promise<string> {
  const challenge = await app.request(path, { method: "GET" });
  const raw = challenge.headers.get("payment-required");
  expect(raw).toBeTruthy();
  const decoded = JSON.parse(Buffer.from(raw as string, "base64").toString("utf8")) as {
    accepts: unknown[];
  };
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: decoded.accepts[0],
      payload: { authorization: { from: PAYER }, signature: `0x${"11".repeat(65)}` },
    }),
  ).toString("base64");
}

describe("GET /v1/nz/entity challenge", () => {
  it("answers 402 with $0.05 in atomic USDC, the env network and the treasury payTo", async () => {
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(false) as never,
      nzEntityStore: memoryStore(record),
    });
    const res = await app.request(`/v1/nz/entity?id=${NZBN}`, { method: "GET" });
    expect(res.status).toBe(402);

    const raw = res.headers.get("payment-required");
    expect(raw).toBeTruthy();
    const decoded = JSON.parse(Buffer.from(raw as string, "base64").toString("utf8")) as {
      accepts: Array<{ scheme: string; network: string; amount: string; payTo: string }>;
    };
    const accept = decoded.accepts[0];
    expect(accept?.amount).toBe("50000"); // 6-decimal USDC: exactly $0.05
    expect(accept?.scheme).toBe("exact");
    expect(accept?.network).toBe("eip155:84532");
    expect(accept?.payTo.toLowerCase()).toBe(FAKE_PAYTO.toLowerCase());
  });

  it("extends the stored provenance with version and readAt, copied rather than clocked", async () => {
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(true) as never,
      nzEntityStore: memoryStore(record),
    });
    const path = `/v1/nz/entity?id=${NZBN}`;
    const header = await signedHeaderFor(app, path);
    const before = Date.now();
    const res = await app.request(path, { method: "GET", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      provenance?: {
        source?: unknown;
        version?: unknown;
        readAt?: unknown;
        observedAt?: unknown;
        sourceUrl?: unknown;
        sourceVersion?: unknown;
      };
    };
    const provenance = body.provenance;
    expect(provenance).toBeTruthy();
    expect(provenance?.source).toBe("MBIE NZBN register");
    // The version is the stored record's source version, and readAt is the stored ingest read time.
    expect(provenance?.version).toBe("2026-11-30");
    expect(provenance?.readAt).toBe(verifiedAt);
    const parsed = Date.parse(provenance?.readAt as string);
    expect(Number.isNaN(parsed)).toBe(false);
    expect(parsed).toBeLessThanOrEqual(Date.now());
    expect(parsed).toBeLessThanOrEqual(before);
    // Extended, not replaced: the record's own provenance fields are still in the same object.
    expect(provenance?.observedAt).toBe(verifiedAt);
    expect(provenance?.sourceVersion).toBe("2026-11-30");
    expect(String(provenance?.sourceUrl)).toContain("api.business.govt.nz");
  });

  it("leaves provenance.version null when the stored record supplied none, rather than inventing one", async () => {
    // Same fixture, but no sourceVersion was supplied at ingestion and the payload's last-updated
    // date is removed: the normaliser stores null and a named note. The response must carry that
    // null, not the read date or a composed string.
    const withoutVersion = { ...RAW };
    delete withoutVersion.lastUpdatedDate;
    const undated = normaliseEntity(withoutVersion, { verifiedAt });
    expect(undated.provenance.sourceVersion).toBeNull();
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(true) as never,
      nzEntityStore: memoryStore(undated),
    });
    const path = `/v1/nz/entity?id=${NZBN}`;
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "GET", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { provenance?: { version?: unknown; readAt?: unknown } };
    expect(body.provenance?.version).toBeNull();
    expect(body.provenance?.readAt).toBe(verifiedAt);
  });

  it("serves the stored record when paid, and never calls MBIE on the request path", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = mockFacilitatorClient(true);
    const app = createApp(baseEnv, {
      facilitatorClient: client as never,
      nzEntityStore: memoryStore(record),
    });
    const header = await signedHeaderFor(app, `/v1/nz/entity?id=${NZBN}`);
    const res = await app.request(`/v1/nz/entity?id=${NZBN}`, {
      method: "GET",
      headers: { "payment-signature": header },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as NzEntityRecord & { access?: { paid?: boolean } };
    expect(body.identity.nzbn).toBe(NZBN);
    expect(body.freshness.verifiedAt).toBe(verifiedAt);
    expect(body.licence.derived).toBe(true);
    expect(body.access?.paid).toBe(true);
    // The endpoint reads storage; the MBIE client belongs to ingestion. No request to
    // api.business.govt.nz may originate from this call.
    const mbies = fetchSpy.mock.calls.filter(([url]) => String(url).includes("api.business.govt.nz"));
    expect(mbies).toEqual([]);
    fetchSpy.mockRestore();
  });
});

describe("free tier for the schema", () => {
  beforeEach(() => resetFreeTierBuckets());

  it("serves 100 calls/day per caller IP without payment, labelled and counted", async () => {
    const app = createApp(
      { ...baseEnv, FREE_TIER_ENABLED: "true" },
      { facilitatorClient: mockFacilitatorClient(false) as never, nzEntityStore: memoryStore(record) },
    );
    const url = `/v1/nz/entity?id=${NZBN}`;
    const first = await app.request(url, { method: "GET", headers: { "cf-connecting-ip": "203.0.113.10" } });
    const second = await app.request(url, { method: "GET", headers: { "cf-connecting-ip": "203.0.113.10" } });
    expect(first.status).toBe(200);
    expect(first.headers.get("x-paystage-free-tier")).toBe("free");
    expect(first.headers.get("x-paystage-free-remaining")).toBe("99");
    expect(second.headers.get("x-paystage-free-remaining")).toBe("98");
  });

  it("does not count a request that carries a payment signature", async () => {
    const app = createApp(
      { ...baseEnv, FREE_TIER_ENABLED: "true" },
      { facilitatorClient: mockFacilitatorClient(false) as never, nzEntityStore: memoryStore(record) },
    );
    const res = await app.request(`/v1/nz/entity?id=${NZBN}`, {
      method: "GET",
      headers: { "payment-signature": "fake" },
    });
    expect(res.headers.get("x-paystage-free-tier")).toBeNull();
  });
});

describe("normaliser", () => {
  it("builds the declared record with freshness, provenance and the licence object", () => {
    expect(record.identity).toMatchObject({
      nzbn: NZBN,
      companyNumber: "1234567",
      legalName: "Example Trading Limited",
      sourceRegister: "Companies Register",
    });
    expect(record.status).toEqual({ code: "REGISTERED", description: "Registered", asAt: "2026-11-30" });
    expect(record.dates).toEqual({ registeredOn: "2011-04-06", lastUpdatedOn: "2026-11-30" });
    expect(record.directors).toEqual([
      { name: "Jane Example", role: "Director", appointedOn: "2020-02-03", endedOn: null },
    ]);
    expect(record.filings?.map((filing) => filing.type)).toEqual(["Annual return", "Director change"]);
    expect(record.insolvencyEvent).toEqual({ present: false, events: [] });
    expect(record.freshness).toEqual({ verifiedAt, sourceVersion: "2026-11-30" });
    expect(record.provenance.observedAt).toBe(verifiedAt);
    expect(record.provenance.sections).toContain("directors");
    expect(record.licence).toMatchObject({
      source: "MBIE",
      licence: "CC-BY-4.0",
      derived: true,
      changes: "normalised, deduplicated and dated by PayStage",
    });
    expect(record.notes).toEqual([]);
  });

  it("never carries a risk score: the record alone cannot honestly compute one", () => {
    expect(record).not.toHaveProperty("risk");
  });

  it("excludes addresses, emails, phones and birth dates even when the payload carries them", () => {
    const serialised = JSON.stringify(record);
    for (const forbidden of [
      "jane@example.invalid",
      "info@example.invalid",
      "+64 4 000 0000",
      "1 Example Street",
      "1970-01-01",
      "example.invalid",
    ]) {
      expect(serialised).not.toContain(forbidden);
    }
  });

  it("returns null plus a reason for every field the source did not supply", () => {
    const sparse = normaliseEntity({ nzbn: NZBN }, { verifiedAt });
    expect(sparse.identity.companyNumber).toBeNull();
    expect(sparse.identity.legalName).toBeNull();
    expect(sparse.identity.entityType).toBeNull();
    expect(sparse.status).toBeNull();
    expect(sparse.dates).toEqual({ registeredOn: null, lastUpdatedOn: null });
    expect(sparse.directors).toBeNull();
    expect(sparse.filings).toBeNull();
    expect(sparse.insolvencyEvent).toBeNull();
    expect(sparse.freshness.sourceVersion).toBeNull();

    const notes = sparse.notes.join("\n");
    expect(notes).toContain("identity.companyNumber");
    expect(notes).toContain("identity.legalName");
    expect(notes).toContain("status");
    expect(notes).toContain("directors");
    expect(notes).toContain("filings");
    expect(notes).toContain("insolvencyEvent");
    // An absent insolvency field is not a claim that no insolvency exists.
    expect(notes).toContain("absence is not a statement that no insolvency exists");
    for (const value of [
      sparse.identity.companyNumber,
      sparse.identity.legalName,
      sparse.status,
      sparse.directors,
      sparse.filings,
      sparse.insolvencyEvent,
    ]) {
      expect(value).toBeNull();
    }
  });
});

describe("fail-closed MBIE client", () => {
  it("reports mbie_not_configured without calling fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(mbieConfigFromEnv({})).toMatchObject({ ok: false, code: "mbie_not_configured" });
    await expect(fetchEntity(NZBN, {}, fetchSpy as never)).rejects.toMatchObject({
      code: "mbie_not_configured",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("refuses the route with a named 503 before payment when the key is absent", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const app = createApp(
      { ...baseEnv, MBIE_API_KEY: undefined },
      { facilitatorClient: mockFacilitatorClient(true) as never, nzEntityStore: memoryStore(record) },
    );
    const res = await app.request(`/v1/nz/entity?id=${NZBN}`, { method: "GET" });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error?: string; detail?: string };
    expect(body.error).toBe("mbie_not_configured");
    expect(body.detail).toContain("No outbound request was made");
    // No facilitator settlement and no MBIE request: the readiness gate runs before both.
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).includes("api.business.govt.nz"))).toEqual([]);
    fetchSpy.mockRestore();
  });

  it("answers 503 mbie_publish_not_approved unless the release gate is exactly true", async () => {
    for (const value of [undefined, "false", "TRUE", "yes"]) {
      const app = createApp(
        { ...baseEnv, MBIE_PUBLISH_APPROVED: value },
        { facilitatorClient: mockFacilitatorClient(true) as never, nzEntityStore: memoryStore(record) },
      );
      const res = await app.request(`/v1/nz/entity?id=${NZBN}`, { method: "GET" });
      expect(res.status, String(value)).toBe(503);
      const body = (await res.json()) as { error?: string };
      expect(body.error, String(value)).toBe("mbie_publish_not_approved");
    }
  });

  it("does not take payment for an NZBN it has not ingested", async () => {
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(true) as never,
      nzEntityStore: memoryStore(null),
    });
    const res = await app.request(`/v1/nz/entity?id=${NZBN}`, { method: "GET" });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("nz_entity_not_ingested");
  });
});

describe("ingestion diff log", () => {
  it("does not report a change when only the freshness stamp moved", () => {
    const later = normaliseEntity(RAW, { verifiedAt: "2026-12-03T00:00:00.000Z", sourceVersion: "2026-11-30" });
    expect(diffRecords(record, later)).toEqual([]);
  });

  it("reports the fact that changed, with before and after", () => {
    const changedRaw = { ...RAW, entityName: "Example Trading Two Limited" };
    const next = normaliseEntity(changedRaw, { verifiedAt: "2026-12-03T00:00:00.000Z", sourceVersion: "2026-11-30" });
    const changes = diffRecords(record, next);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.field).toBe("identity");
    expect(changes[0]?.from).toMatchObject({ legalName: "Example Trading Limited" });
    expect(changes[0]?.to).toMatchObject({ legalName: "Example Trading Two Limited" });
  });

  it("pulls, normalises, versions and appends in one off-request step", async () => {
    const appended: Array<{ version: number; changedFields: string[] }> = [];
    const writer: EntityIngestWriter = {
      async latest() {
        return { ok: true, value: { version: 0, record: null } };
      },
      async append(input) {
        appended.push({ version: input.version, changedFields: input.changedFields });
        return { ok: true };
      },
    };
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/roles")) return new Response(JSON.stringify({ roles: RAW.roles }), { status: 200 });
      if (url.endsWith("/filings")) return new Response(JSON.stringify({ filings: RAW.filings }), { status: 200 });
      return new Response(JSON.stringify(RAW), { status: 200 });
    });

    const result = await ingestEntity(NZBN, { MBIE_API_KEY: "test-key" }, writer, {
      fetchImpl,
      now: () => new Date(verifiedAt),
    });
    expect(result.version).toBe(1);
    expect(result.record.freshness.verifiedAt).toBe(verifiedAt);
    expect(result.payloadSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(appended).toEqual([
      { version: 1, changedFields: ["dates", "directors", "filings", "identity", "insolvencyEvent", "notes", "sourceVersion", "status"] },
    ]);
  });

  it("refuses a keyless ingestion before the first request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const writer: EntityIngestWriter = {
      async latest() {
        return { ok: true, value: { version: 0, record: null } };
      },
      async append() {
        return { ok: true };
      },
    };
    await expect(ingestEntity(NZBN, {}, writer)).rejects.toMatchObject({ code: "mbie_not_configured" });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("MbieClientError", () => {
  it("is a named error, not a bare throw", () => {
    const error = new MbieClientError("mbie_not_configured", "no key");
    expect(error.name).toBe("MbieClientError");
    expect(error.code).toBe("mbie_not_configured");
  });
});
