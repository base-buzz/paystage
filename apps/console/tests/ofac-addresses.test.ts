import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const supa = vi.hoisted(() => ({
  isSupabaseConfigured: vi.fn(() => true),
  upsertRow: vi.fn(async (_table: string, row: Record<string, unknown>) => ({
    ...row,
    created_at: "2026-12-26T21:55:00.000Z",
  })),
  insertRow: vi.fn(async () => ({ ok: true, row: {} })),
  selectRows: vi.fn(async () => ({ ok: true, rows: [] })),
}));
vi.mock("@/lib/supabase", () => supa);

vi.mock("@/lib/hosted-challenge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hosted-challenge")>();
  return {
    ...actual,
    hostedFacilitatorUrl: () => "https://facilitator.invalid",
    verifyAndSettleHostedPayment: async () => ({
      ok: true as const,
      transaction: `0x${"ab".repeat(32)}`,
      payer: "0x3333333333333333333333333333333333333333",
      responseHeader: "test-payment-response",
    }),
  };
});

import { POST as registerHosted } from "@/app/api/hosted/route";
import {
  OFAC_ADDRESSES_HANDLER,
  assertOfacAddressesDatasetIntegrity,
  inferChainFromAddressForm,
  loadOfacAddresses,
  parseDigitalCurrencyAddressesFromSdnCsv,
  parseDigitalCurrencyClausesFromRemarks,
  screenOfacAddress,
  type OfacAddressScreenResponse,
  type OfacAddressesDataset,
} from "@/lib/ofac-addresses";
import { describeHandler, parseHandler, parseHostedEndpointInput } from "@/lib/hosted-endpoints";

const DATA_PATH = resolve(import.meta.dirname, "../data/ofac-addresses.json");
const ROWS_PATH = resolve(import.meta.dirname, "fixtures/ofac-sdn-address-rows.csv");
const ENDPOINT_FIXTURE = resolve(import.meta.dirname, "fixtures/ofac-addresses-endpoints.json");
const DATASET = JSON.parse(readFileSync(DATA_PATH, "utf8")) as OfacAddressesDataset;
const ROWS_CSV = readFileSync(ROWS_PATH, "utf8");

/** The current SDN.CSV (2026-12-18, sha256 067395a4…) counts this parser must keep. */
const EXPECTED_CLAUSES = 521;
const EXPECTED_ENTRIES = 114;
const EXPECTED_PREFIXES = 16;

type Handler = (request: Request, context: { params: Promise<{ slug: string }> }) => Promise<Response>;
let hostedGET: Handler;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  process.env.HOSTED_ENDPOINTS_FILE = ENDPOINT_FIXTURE;
  process.env.MINT_TAKEDOWNS_FILE = ENDPOINT_FIXTURE;
  ({ GET: hostedGET } = (await import("@/app/api/hosted/[slug]/route")) as { GET: Handler });
  fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
    throw new Error(`unexpected network fetch while serving the stored address snapshot: ${url}`);
  });
  vi.stubGlobal("fetch", fetchSpy);
});

afterAll(() => {
  delete process.env.HOSTED_ENDPOINTS_FILE;
  delete process.env.MINT_TAKEDOWNS_FILE;
  vi.unstubAllGlobals();
});

beforeEach(() => {
  fetchSpy.mockClear();
  supa.upsertRow.mockClear();
});

function forbiddenScoreKeys(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => forbiddenScoreKeys(item, `${path}[${index}]`));
  if (value === null || typeof value !== "object") return [];
  const found: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const snake = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
    const tokens = snake.split(/[^a-z0-9]+/).filter(Boolean);
    if (tokens.some((token) => ["score", "scores", "confidence", "probability", "similarity"].includes(token))) {
      found.push(path ? `${path}.${key}` : key);
    }
    found.push(...forbiddenScoreKeys(child, path ? `${path}.${key}` : key));
  }
  return found;
}

describe("the OFAC SDN Digital Currency Address parser", () => {
  it("runs on the current SDN.CSV rows and parses 521 clauses on 114 entries across 16 prefixes", () => {
    const parsed = parseDigitalCurrencyAddressesFromSdnCsv(ROWS_CSV);
    expect(parsed.clauses).toHaveLength(EXPECTED_CLAUSES);
    expect(parsed.entries).toHaveLength(EXPECTED_ENTRIES);
    expect(new Set(parsed.clauses.map((clause) => clause.prefix)).size).toBe(EXPECTED_PREFIXES);
    // The committed snapshot is exactly what the parser produces from the address-bearing SDN rows.
    expect(parsed.entries).toEqual(DATASET.entries);
    expect(parsed.clauses).toEqual(DATASET.clauses);
    expect(DATASET.counts).toEqual({
      entries: EXPECTED_ENTRIES,
      clauses: EXPECTED_CLAUSES,
      prefixes: EXPECTED_PREFIXES,
    });
    expect(DATASET.source.url).toBe(
      "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV",
    );
    expect(DATASET.source.sha256).toBe("067395a42033cca889fc746155a93f79a566d625c94673ae0e34c12714ceb0f8");
    expect(DATASET.source.sourceDate).toBe("2026-12-18");
    expect(DATASET.source.listVersion).toBe("ofac-sdn@2026-12-18+067395a42033");
    expect(DATASET.snapshot_date).toBe("2026-12-18");
  });

  it("preserves the published prefix and parses the entry's programs and aliases", () => {
    const bank = DATASET.entries.find((entry) => entry.ent_num === "4632");
    expect(bank).toMatchObject({
      name: "BANK MARKAZI JOMHOURI ISLAMI IRAN",
      programs: ["IRAN", "SDGT", "IRGC", "IFSR"],
    });
    const prefixes = new Set(DATASET.clauses.map((clause) => clause.prefix));
    expect([...prefixes].sort()).toEqual([
      "BCH",
      "BNB",
      "BTG",
      "DASH",
      "DOGE",
      "ETC",
      "ETH",
      "LTC",
      "SOL",
      "TRX",
      "USDC",
      "USDT",
      "XBT",
      "XMR",
      "XVG",
      "ZEC",
    ]);
  });

  it("keeps the duplicate listings: the same address under several prefixes or entries", () => {
    const shared = DATASET.clauses.filter((clause) => clause.address.toLowerCase() === "0xb6f5ec1a0a9cd1526536d3f0426c429529471f40");
    expect(shared.map((clause) => clause.prefix).sort()).toEqual(["ETH", "USDC", "USDT"]);
    const repeatedXbt = DATASET.clauses.filter((clause) => clause.address === "1H939dom7i4WDLCKyGbXUp3fs9CSTNRzgL");
    expect(repeatedXbt.map((clause) => clause.ent_num).sort()).toEqual(["38419", "38420"]);
    const repeatedEth = DATASET.clauses.filter(
      (clause) => clause.address.toLowerCase() === "0x761edd5e4546229a0bd35ae99b4d3d01cf4a3510",
    );
    expect(repeatedEth.map((clause) => clause.ent_num).sort()).toEqual(["58886", "58889"]);
  });

  it("fails on a zero parse (a malformed remark or a file with no clause is not 'no addresses')", () => {
    expect(parseDigitalCurrencyClausesFromRemarks("Digital Currency Address - XBT not-a-complete-address")).toEqual([]);
    const malformedRow = '"1","NO ADDRESS","entity","SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"alt. Digital Currency Address - " \r\n';
    expect(() => parseDigitalCurrencyAddressesFromSdnCsv(malformedRow)).toThrow(/zero Digital Currency Address clauses/);
    expect(() => parseDigitalCurrencyAddressesFromSdnCsv("")).toThrow(/zero Digital Currency Address clauses/);
  });

  it("fails on a lost clause: removing one clause drops the parse below the current 521", () => {
    const needle = "Digital Currency Address - TRX TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81";
    expect(ROWS_CSV).toContain(needle);
    const lost = parseDigitalCurrencyAddressesFromSdnCsv(ROWS_CSV.replace(needle, "Digital Currency Address - TRX"));
    expect(lost.clauses).toHaveLength(EXPECTED_CLAUSES - 1);
    expect(() => expect(lost.clauses.length).toBe(EXPECTED_CLAUSES)).toThrow();
  });
});

describe("chain inference comes from the address form, not the printed prefix", () => {
  it("infers the chain for every stored address without using the label as the chain", () => {
    const chains = new Set<string>();
    for (const clause of DATASET.clauses) {
      const chain = inferChainFromAddressForm(clause.address, clause.prefix);
      expect(chain, `${clause.prefix} ${clause.address}`).not.toBe("unknown");
      chains.add(chain);
    }
    expect(chains.has("evm")).toBe(true);
    expect(chains.has("bitcoin")).toBe(true);
    expect(chains.has("tron")).toBe(true);
    expect(chains.has("monero")).toBe(true);
    expect(chains.has("litecoin")).toBe(true);
    expect(chains.has("solana")).toBe(true);
  });

  it("reads USDT/USDC as token tickers: their T… addresses are Tron and their 0x… addresses are EVM", () => {
    expect(inferChainFromAddressForm("TA3941uFAvmVibSkQ6fMJXxmaSNovX86mz", "USDT")).toBe("tron");
    expect(inferChainFromAddressForm("0xfec8a60023265364d066a1212fde3930f6ae8da7", "USDT")).toBe("evm");
    expect(inferChainFromAddressForm("0x983a81ca6FB1e441266D2FbcB7D8E530AC2E05A2", "USDC")).toBe("evm");
    // XBT prints a Tron-form address once; the form decides Tron while the response keeps the printed prefix.
    expect(inferChainFromAddressForm("TUCsTq7TofTCJRRoHk6RvhMoS2mJLm5Yzq", "XBT")).toBe("tron");
    expect(inferChainFromAddressForm("3E6ZCKRrsdPc35chA9Eftp1h3DLW18NFNV", "USDT")).toBe("bitcoin");
  });
});

describe("the address screen response", () => {
  it("matches a known EVM address case-insensitively and returns every prefix listing, entry, chain and date", () => {
    const response = screenOfacAddress(DATASET, "0x983a81ca6fb1e441266d2fbcb7d8e530ac2e05a2");
    expect(response.verdict).toBe("match");
    expect(response.match_count).toBe(3);
    expect(response.prefixes).toEqual(["ETH", "USDT", "USDC"]);
    expect(response.chains).toEqual(["evm"]);
    expect(response.snapshot_date).toBe("2026-12-18");
    for (const match of response.matches) {
      expect(match.chain).toBe("evm");
      expect(match.snapshot_date).toBe("2026-12-18");
      expect(match.match).toEqual({ field: "digital_currency_address", method: "exact" });
      expect(match.entry).toMatchObject({ ent_num: "45314", name: "VALERIAN LABS, INC." });
    }
    expect(response.entry).toMatchObject({ ent_num: "45314", name: "VALERIAN LABS, INC." });
    expect(response.prefix).toBe("ETH");
    expect(response.chain).toBe("evm");
    expect(response.wording).toBe("address match in the OFAC SDN digital-currency clauses as of 2026-12-18");
  });

  it("matches a base58 address exactly and returns the entry plus the printed prefix and inferred chain", () => {
    const response = screenOfacAddress(DATASET, "TA3941uFAvmVibSkQ6fMJXxmaSNovX86mz");
    expect(response.verdict).toBe("match");
    expect(response.match_count).toBe(1);
    expect(response.prefix).toBe("USDT");
    expect(response.chain).toBe("tron");
    expect(response.entry).not.toBeNull();
    expect(response.entry?.name).toBe("CHEIL CREDIT BANK");
    // A single changed case is a different base58 string and must not match.
    const wrongCase = screenOfacAddress(DATASET, "ta3941uFAvmVibSkQ6fMJXxmaSNovX86mz");
    expect(wrongCase.verdict).toBe("no_match");
    expect(wrongCase.matches).toEqual([]);
  });

  it("returns the duplicate XBT listing under both entries", () => {
    const response = screenOfacAddress(DATASET, "1H939dom7i4WDLCKyGbXUp3fs9CSTNRzgL");
    expect(response.verdict).toBe("match");
    expect(response.match_count).toBe(2);
    expect(response.matches.map((match) => match.entry.ent_num).sort()).toEqual(["38419", "38420"]);
    expect(response.matches.every((match) => match.prefix === "XBT" && match.chain === "bitcoin")).toBe(true);
  });

  it("answers no match with the exact scoped wording, the snapshot date and no entries", () => {
    const response = screenOfacAddress(DATASET, "0x0000000000000000000000000000000000000000");
    expect(response.verdict).toBe("no_match");
    expect(response.wording).toBe("no address match in the OFAC SDN digital-currency clauses as of 2026-12-18");
    expect(response.matches).toEqual([]);
    expect(response.match_count).toBe(0);
    expect(response.entry).toBeNull();
    expect(response.prefix).toBeNull();
    expect(response.chain).toBeNull();
    expect(response.snapshot_date).toBe("2026-12-18");
  });

  it("carries no score-like field on a match or a no-match answer", () => {
    expect(forbiddenScoreKeys(screenOfacAddress(DATASET, "0x983a81ca6fb1e441266d2fbcb7d8e530ac2e05a2"))).toEqual([]);
    expect(forbiddenScoreKeys(screenOfacAddress(DATASET, "0x0000000000000000000000000000000000000000"))).toEqual([]);
  });

  it("fails closed when the snapshot has zero clauses or inconsistent counts", () => {
    expect(assertOfacAddressesDatasetIntegrity(DATASET)).toBeNull();
    const empty = { ...DATASET, clauses: [], counts: { ...DATASET.counts, clauses: 0 } };
    expect(assertOfacAddressesDatasetIntegrity(empty)).toMatch(/zero entries or clauses/);
    expect(() => screenOfacAddress(empty, "0x983a81ca6fb1e441266d2fbcb7d8e530ac2e05a2")).toThrow(/zero entries or clauses/);
    const broken = { ...DATASET, counts: { ...DATASET.counts, clauses: 520 } };
    expect(assertOfacAddressesDatasetIntegrity(broken)).toMatch(/declares/);
  });

  it("loads the committed snapshot once without network access", async () => {
    const loaded = await loadOfacAddresses();
    expect(loaded.source.sha256).toBe(DATASET.source.sha256);
  });
});

describe("the ofac-addresses hosted handler", () => {
  it("is accepted at POST /api/hosted and described on the listing", async () => {
    expect(parseHandler(OFAC_ADDRESSES_HANDLER)).toEqual({ ok: true, handler: OFAC_ADDRESSES_HANDLER });
    expect(describeHandler(OFAC_ADDRESSES_HANDLER)).toMatch(/stored OFAC SDN|stored snapshot/i);
    expect(describeHandler(OFAC_ADDRESSES_HANDLER)).toMatch(/no score/i);
    const input = await parseHostedEndpointInput({
      slug: "ofac-addresses",
      price: "$0.01",
      handler: OFAC_ADDRESSES_HANDLER,
      payTo: "0x1111111111111111111111111111111111111111",
    });
    expect(input.ok).toBe(true);

    const response = await registerHosted(
      new Request("https://mint402.xyz/api/hosted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: "ofac-addresses",
          price: "$0.01",
          handler: OFAC_ADDRESSES_HANDLER,
          payTo: "0x1111111111111111111111111111111111111111",
        }),
      }),
    );
    expect(response.status).toBe(201);
    expect(supa.upsertRow).toHaveBeenCalledWith(
      "hosted_endpoints",
      expect.objectContaining({ slug: "ofac-addresses", handler: OFAC_ADDRESSES_HANDLER }),
      "slug",
    );
  });

  it("answers a paid call for a known SDN address with the entry, prefix, chain and snapshot date", async () => {
    const response = await hostedGET(
      new Request(
        "https://mint402.xyz/api/hosted/ofac-addresses?address=0x983a81ca6fb1e441266d2fbcb7d8e530ac2e05a2",
        { headers: { "payment-signature": "test-payment-signature" } },
      ),
      { params: Promise.resolve({ slug: "ofac-addresses" }) },
    );
    expect(response.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
    const envelope = (await response.json()) as {
      schema_id: string;
      source: { handler: string; url: string | null };
      data: { object: OfacAddressScreenResponse };
    };
    expect(envelope.schema_id).toBe("mint402.envelope.v1");
    expect(envelope.source.handler).toBe(OFAC_ADDRESSES_HANDLER);
    const answer = envelope.data.object;
    expect(answer.verdict).toBe("match");
    expect(answer.prefixes).toEqual(["ETH", "USDT", "USDC"]);
    expect(answer.chain).toBe("evm");
    expect(answer.snapshot_date).toBe("2026-12-18");
    expect(answer.entry).toMatchObject({ ent_num: "45314", name: "VALERIAN LABS, INC." });
    expect(answer.matches[0]?.prefix).toBe("ETH");
    expect(forbiddenScoreKeys(answer)).toEqual([]);
  });

  it("answers a paid call for an unknown address with the exact no-match wording", async () => {
    const response = await hostedGET(
      new Request(
        "https://mint402.xyz/api/hosted/ofac-addresses?address=0x0000000000000000000000000000000000000000",
        { headers: { "payment-signature": "test-payment-signature" } },
      ),
      { params: Promise.resolve({ slug: "ofac-addresses" }) },
    );
    expect(response.status).toBe(200);
    const envelope = (await response.json()) as { data: { object: OfacAddressScreenResponse } };
    expect(envelope.data.object.verdict).toBe("no_match");
    expect(envelope.data.object.wording).toBe(
      "no address match in the OFAC SDN digital-currency clauses as of 2026-12-18",
    );
    expect(envelope.data.object.snapshot_date).toBe("2026-12-18");
  });

  it("answers 400 when the address is missing instead of screening an empty string", async () => {
    const response = await hostedGET(
      new Request("https://mint402.xyz/api/hosted/ofac-addresses", {
        headers: { "payment-signature": "test-payment-signature" },
      }),
      { params: Promise.resolve({ slug: "ofac-addresses" }) },
    );
    expect(response.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
