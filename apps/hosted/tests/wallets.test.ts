import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type {
  PayeeObservationRow,
  PayeeObservationStore,
} from "../src/payee-observation-store.js";

const ADDRESS = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const LOWER = ADDRESS.toLowerCase();
const READ_AT = "2026-11-21T00:00:00.000Z";

const baseEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_NETWORK: "eip155:84532",
};

function storeOf(
  rows: PayeeObservationRow[],
  lastCollectedAt: string | null = rows[0]?.observed_at ?? null,
): PayeeObservationStore & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async list(address: string): Promise<PayeeObservationRow[]> {
      calls.push(address);
      return rows;
    },
    async lastCollectedAt(): Promise<string | null> {
      return lastCollectedAt;
    },
  };
}

describe("GET /wallets/:address", () => {
  it("returns an honest empty result when the address has no stored observations", async () => {
    const store = storeOf([]);
    const app = createApp(baseEnv, { protect: false, payeeObservationStore: store });

    const res = await app.request(`/wallets/${ADDRESS}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-observation-count")).toBe("0");
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.schema).toBe("paystage.payee-categories.v1");
    expect(body.address).toBe(LOWER);
    expect(body.last_collected_at).toBeNull();
    expect(body.observation_count).toBe(0);
    expect(body.labels).toEqual([]);
    expect(body.observations).toEqual([]);
    expect(body.disagreements).toEqual([]);
    expect(Object.keys(body).sort()).toEqual([
      "address",
      "disagreements",
      "labels",
      "last_collected_at",
      "observation_count",
      "observations",
      "schema",
    ]);
    expect(store.calls).toEqual([LOWER]);
  });

  it("serves labels with the source and read date from each observation", async () => {
    const store = storeOf([
      { source: "base-rpc eth_getCode", observed_at: READ_AT, field: "code", value: false },
      {
        source: "GoPlus address_security",
        observed_at: "2026-11-20T09:00:00.000Z",
        field: "goplus",
        value: "phishing",
      },
    ]);
    const app = createApp(baseEnv, { protect: false, payeeObservationStore: store });

    const res = await app.request(`/wallets/${LOWER}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      last_collected_at: string | null;
      observation_count: number;
      labels: Array<{
        field: string;
        value: unknown;
        provenance: Array<{ source: string; observed_at: string }>;
      }>;
      observations: Array<{ source: string; observed_at: string; field: string; value: unknown }>;
      disagreements: unknown[];
    };

    expect(body.labels).toEqual([
      expect.objectContaining({
        field: "goplus",
        value: "phishing",
        provenance: [
          { source: "GoPlus address_security", observed_at: "2026-11-20T09:00:00.000Z" },
        ],
      }),
      expect.objectContaining({
        field: "kind",
        value: "eoa",
        provenance: [{ source: "base-rpc eth_getCode", observed_at: READ_AT }],
      }),
    ]);
    expect(body.observations).toHaveLength(2);
    expect(body.observation_count).toBe(2);
    expect(body.last_collected_at).toBe(READ_AT);
    for (const observation of body.observations) {
      expect(observation.source).not.toBe("");
      expect(observation.observed_at).not.toBe("");
    }
    expect(body.disagreements).toEqual([]);
  });

  it("returns the store-level last_collected_at even when this address has no rows", async () => {
    const store = storeOf([], "2026-12-15T06:00:00.000Z");
    const app = createApp(baseEnv, { protect: false, payeeObservationStore: store });

    const res = await app.request(`/wallets/${LOWER}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.last_collected_at).toBe("2026-12-15T06:00:00.000Z");
    expect(body.observation_count).toBe(0);
    expect(body.observations).toEqual([]);
  });

  it("keeps both sides of a disagreement instead of collapsing them", async () => {
    const store = storeOf([
      { source: "source-a", observed_at: READ_AT, field: "first_seen", value: "2020-01-01T00:00:00.000Z" },
      { source: "source-b", observed_at: READ_AT, field: "first_seen", value: "2026-10-01T00:00:00.000Z" },
      { source: "OFAC SDN", observed_at: READ_AT, field: "sanctions", value: true },
    ]);
    const app = createApp(baseEnv, { protect: false, payeeObservationStore: store });

    const res = await app.request(`/wallets/${LOWER}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      labels: Array<{ field: string; value: unknown }>;
      disagreements: Array<{
        field: string;
        values: Array<{ value: unknown; source: string; observed_at: string }>;
      }>;
    };

    expect(body.disagreements).toHaveLength(1);
    expect(body.disagreements[0]?.field).toBe("first_seen");
    expect(body.disagreements[0]?.values).toEqual([
      { value: "2020-01-01T00:00:00.000Z", source: "source-a", observed_at: READ_AT },
      { value: "2026-10-01T00:00:00.000Z", source: "source-b", observed_at: READ_AT },
    ]);
    expect(body.labels.filter((label) => label.field === "age_band")).toHaveLength(2);
    expect(body.labels.some((label) => label.field === "listed" && label.value === "sanctions")).toBe(true);
  });

  it("rejects a non-EVM address without reading storage", async () => {
    const store = storeOf([]);
    const app = createApp(baseEnv, { protect: false, payeeObservationStore: store });

    const res = await app.request("/wallets/not-an-address");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; field?: string; is_retriable?: boolean };
    expect(body.error).toBe("invalid_address");
    expect(body.field).toBe("address");
    expect(body.is_retriable).toBe(false);
    expect(store.calls).toEqual([]);
  });

  it("answers storage_not_configured rather than an empty observation list when there is no store", async () => {
    const app = createApp(baseEnv, { protect: false });
    const res = await app.request(`/wallets/${LOWER}`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; detail: string };
    expect(body.error).toBe("payee_storage_not_configured");
    expect(body.detail).toContain("Do not read this as an address with no observations");
  });

  it("turns a failed store read into 503, never into empty arrays", async () => {
    const app = createApp(baseEnv, {
      protect: false,
      payeeObservationStore: {
        async list(): Promise<PayeeObservationRow[]> {
          throw new Error("postgrest down");
        },
        async lastCollectedAt(): Promise<string | null> {
          return READ_AT;
        },
      },
    });

    const res = await app.request(`/wallets/${LOWER}`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; is_retriable?: boolean };
    expect(body.error).toBe("payee_storage_unavailable");
    expect(body.is_retriable).toBe(true);
  });

  it("turns a failed store-level collection-time read into 503, never a guessed timestamp", async () => {
    const app = createApp(baseEnv, {
      protect: false,
      payeeObservationStore: {
        async list(): Promise<PayeeObservationRow[]> {
          return [];
        },
        async lastCollectedAt(): Promise<string | null> {
          throw new Error("postgrest down");
        },
      },
    });

    const res = await app.request(`/wallets/${LOWER}`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; is_retriable?: boolean };
    expect(body.error).toBe("payee_storage_unavailable");
    expect(body.is_retriable).toBe(true);
  });

  it("refuses a corrupt row instead of dropping the fact", async () => {
    const app = createApp(baseEnv, {
      protect: false,
      payeeObservationStore: storeOf([
        { source: "source-a", observed_at: READ_AT, field: "reputation", value: 99 },
      ]),
    });

    const res = await app.request(`/wallets/${LOWER}`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("payee_store_corrupt");
  });
});

/**
 * #1739 / R690: the census's non-EVM payees on chains the Base-EVM collector does not observe must answer
 * a schema document with `observed: false` and `reason: "unsupported_chain"`, never `invalid_address`.
 * The chain comes from the shared @paystage/preflight classifier (the sweep uses the same one).
 */
describe("GET /wallets/:address — unsupported chains (#1739)", () => {
  const CASES: [string, string][] = [
    ["rDxNZCDfLxUzeMWGGwsY3sjQT8eoZCf8UJ", "xrp"],
    ["C7IIHG7SPLPZ5H7ZT6HW3UV2OQMQQE6Y2HBNGZXSLRJULE42BEE2OY2XIE", "algorand"],
    ["GAROVY3KM7MSM44NXTWXQPHBGJAVX3JXT3Q3M43NGMJNSS2DPAYWMOIV", "stellar"],
    ["0.0.10911827", "hedera"],
    ["nodetrail.near", "near"],
    ["addr1qx20n6qqgczkdyvv0w7j7fq7dm5qjqwjast458j8z3jdlwwz6l8rwv5q9fjyu8hzu2xvfdmgw4se9g6w654t3rzuwdwss852z6", "cardano"],
    ["3h5FxEBUs4x14GbB7MJDyQ1An12Lr7d74EkqAGsnUmpkh2vcaG", "concordium"],
    ["03c913d061dfe0adbfd87c0e98e66033be0dbbb2413de26bd363c63970480a9a80", "lightning"],
    ["c5r7d-3yu7p-te3eh-zbs7b-degry-ah6n6-s7fb2-zdz6b-sulml-nmpwq-6ae", "icp"],
    ["SP23XKWSEQ9D4CVPT0H39N2TYVEE5AJECPKW6CZ3C", "stacks"],
    ["erd1wz6yvu3yqe7fsvw6mryuq5zx8k52ql2yk4j3v75e36dyylkm4r8qpzhx2y", "multiversx"],
    ["nano_31pdfnays5z7gu1tfpjpqdyfzm1ncm8h4q73g5q5w9i1u6x1kx3d3znf5rdy", "nano"],
    ["1Noy4xhKXrmBSKoQmH5nLpf7PBMu4TWsDv", "bsv"],
    ["u12aqzh5mc270u33zhz6xjah4cl4zmc6g2rfzxxv8ywaxzxt50j975v38x3dsakw7e7wfkg657s2p8rv6ne4p6njlw68tlwws2aunumuc5", "zcash"],
    ["k:bad65546c7a8217b3506f7e2a1fc60e557b4a1e1a1c3c13b2fcd2e4519d9ef70", "kadena"],
    ["urn:x402:agentic-commerce:see-quote", "aws"],
  ];

  for (const [address, chain] of CASES) {
    it(`answers unsupported_chain for a ${chain} payee`, async () => {
      const app = createApp(baseEnv, { protect: false, payeeObservationStore: storeOf([]) });
      const res = await app.request(`/wallets/${address}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.schema).toBe("paystage.payee-categories.v1");
      expect(body.address).toBe(address);
      expect(body.chain).toBe(chain);
      expect(body.observed).toBe(false);
      expect(body.reason).toBe("unsupported_chain");
      expect(body.labels).toEqual([]);
      expect(body.observations).toEqual([]);
      expect(body.disagreements).toEqual([]);
      expect(String(body.note)).toContain("does not observe");
      expect(String(body.note)).toContain("not an observation");
    });
  }

  it("keeps Solana on its current path and still 400s a random string", async () => {
    const app = createApp(baseEnv, { protect: false, payeeObservationStore: storeOf([]) });
    const solana = await app.request("/wallets/AQqnMFBwGZEoti85aTVRy8XYpKrho7GaMDx9ZB3CEeKA");
    expect(solana.status).toBe(400);
    const junk = await app.request("/wallets/not-an-address");
    expect(junk.status).toBe(400);
    const evm = await app.request(`/wallets/${ADDRESS}`);
    expect(evm.status).toBe(200);
    const body = (await evm.json()) as Record<string, unknown>;
    expect(body.observation_count).toBe(0);
    expect("chain" in body).toBe(false);
  });
});
