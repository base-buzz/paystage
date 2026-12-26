import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const supa = vi.hoisted(() => ({
  isSupabaseConfigured: vi.fn(() => true),
  upsertRow: vi.fn(async (_table: string, row: Record<string, unknown>) => ({
    ...row,
    created_at: "2026-12-26T19:20:00.000Z",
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
  assertWatchlistDatasetIntegrity,
  fuzzyScore,
  normalizeName,
  screenOfacWatchlist,
  type OfacWatchlistDataset,
} from "@/lib/datasets/ofac-watchlist";
import { parseDatasetHandler } from "@/lib/dataset-handlers";
import { describeHandler, parseHostedEndpointInput } from "@/lib/hosted-endpoints";

const DATASET_PATH = resolve(import.meta.dirname, "../data/ofac-watchlist.json");
const FIXTURE_PATH = resolve(import.meta.dirname, "fixtures/ofac-watchlist.json");
const DATASET = JSON.parse(readFileSync(DATASET_PATH, "utf8")) as OfacWatchlistDataset;
const FIXTURE = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as {
  endpoints: Array<{ slug: string; handler: string }>;
};

type Handler = (request: Request, context: { params: Promise<{ slug: string }> }) => Promise<Response>;
let hostedGET: Handler;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  process.env.HOSTED_ENDPOINTS_FILE = FIXTURE_PATH;
  process.env.MINT_TAKEDOWNS_FILE = FIXTURE_PATH;
  ({ GET: hostedGET } = (await import("@/app/api/hosted/[slug]/route")) as { GET: Handler });
  fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
    throw new Error(`unexpected network fetch while serving the stored watchlist: ${url}`);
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

describe("the stored OFAC watchlist dataset", () => {
  it("is the committed 5.87 MB SDN snapshot with an integrity-checked source label", () => {
    expect(assertWatchlistDatasetIntegrity(DATASET)).toBeNull();
    expect(DATASET.dataset).toBe("ofac-watchlist");
    expect(DATASET.source.url).toBe(
      "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV",
    );
    expect(DATASET.source.bytes).toBe(5_873_521);
    expect(DATASET.source.sha256).toBe(
      "067395a42033cca889fc746155a93f79a566d625c94673ae0e34c12714ceb0f8",
    );
    expect(DATASET.source.sourceDate).toBe("2026-12-18");
    expect(DATASET.source.listVersion).toBe("ofac-sdn@2026-12-18+067395a42033");
    expect(DATASET.recordCount).toBe(DATASET.records.length);
    expect(DATASET.recordCount).toBeGreaterThan(19_000);
  });

  it("states the match contract (exact/fuzzy, aliases, programs, sourced fields) on every answer", () => {
    const answer = screenOfacWatchlist(DATASET, "PUTIN, Vladimir Vladimirovich");
    expect(answer.match_contract.bands.exact).toMatch(/exact/i);
    expect(answer.match_contract.bands.fuzzy).toMatch(/fuzzy/i);
    expect(answer.match_contract.aliases).toMatch(/alias/i);
    expect(answer.match_contract.programs).toMatch(/program/i);
    expect(answer.match_contract.sourced_fields).toEqual(
      expect.arrayContaining([
        "record_id",
        "name",
        "aliases",
        "programs",
        "list_version",
        "source_url",
        "source_sha256",
        "source_date",
      ]),
    );
    expect(answer.match_contract.disclaimer).toMatch(/not identity proof/i);
  });

  it("returns an exact name hit with aliases, programs, kind and every sourced field", () => {
    const answer = screenOfacWatchlist(DATASET, "PUTIN, Vladimir Vladimirovich");
    expect(answer.verdict).toBe("match");
    expect(answer.match_band).toBe("exact");
    expect(answer.matches.length).toBeGreaterThan(0);
    const hit = answer.matches[0]!;
    expect(hit.record_id).toBe("ofac-sdn:35096");
    expect(hit.name).toBe("PUTIN, Vladimir Vladimirovich");
    expect(hit.kind).toBe("individual");
    expect(hit.programs).toEqual(["RUSSIA-EO14024"]);
    expect(Array.isArray(hit.aliases)).toBe(true);
    expect(hit.matched_on).toBe("name");
    expect(hit.matched_value).toBe("PUTIN, Vladimir Vladimirovich");
    expect(hit.band).toBe("exact");
    expect(hit.score).toBe(1);
    expect(hit.list).toBe("ofac-sdn");
    expect(hit.list_version).toBe(DATASET.source.listVersion);
    expect(hit.source_url).toBe(DATASET.source.url);
    expect(hit.source_sha256).toBe(DATASET.source.sha256);
    expect(hit.source_date).toBe(DATASET.source.sourceDate);
    expect(hit.dataset_built_at).toBe(DATASET.builtAt);
    expect(answer.versions_checked).toEqual({ "ofac-sdn": DATASET.source.listVersion });
  });

  it("matches an alias and says the alias matched, with the publisher's programs", () => {
    const answer = screenOfacWatchlist(DATASET, "BNC");
    expect(answer.verdict).toBe("match");
    expect(answer.match_band).toBe("exact");
    const hit = answer.matches.find((match) => match.record_id === "ofac-sdn:306");
    expect(hit).toBeDefined();
    expect(hit).toMatchObject({
      name: "BANCO NACIONAL DE CUBA",
      matched_on: "alias",
      matched_value: "BNC",
      band: "exact",
      programs: ["CUBA"],
    });
  });

  it("uses the labelled fuzzy band only when there is no exact match", () => {
    const answer = screenOfacWatchlist(DATASET, "vladimir putin");
    expect(answer.verdict).toBe("match");
    expect(answer.match_band).toBe("fuzzy");
    expect(answer.matches[0]).toMatchObject({
      record_id: "ofac-sdn:35096",
      band: "fuzzy",
      matched_on: "name",
    });
    expect(answer.matches[0]!.score).toBeGreaterThanOrEqual(0.8);
    expect(answer.matches.every((match) => match.band === "fuzzy")).toBe(true);
  });

  it("returns no-match with the version checked and the contract, never an empty answer", () => {
    const answer = screenOfacWatchlist(DATASET, "Zzzq Nonexistent Person Xyzzy");
    expect(answer.verdict).toBe("no-match");
    expect(answer.match_band).toBeNull();
    expect(answer.matches).toEqual([]);
    expect(answer.versions_checked).toEqual({ "ofac-sdn": DATASET.source.listVersion });
    expect(answer.match_contract.handler).toBe("dataset:ofac-watchlist");
  });

  it("normalises case, punctuation, diacritics and whitespace, and keeps single-word fuzzy scores at zero", () => {
    expect(normalizeName("  AL-Nu'aymi, Abd  al-Rahman ")).toBe("al nuaymi abd al rahman");
    expect(normalizeName("José María")).toBe("jose maria");
    expect(fuzzyScore("vladimir putin", "putin vladimir vladimirovich")).toBeGreaterThanOrEqual(0.8);
    expect(fuzzyScore("putin", "putin vladimir vladimirovich")).toBe(0);
  });
});

describe("dataset: handler registration and description", () => {
  it("accepts dataset:ofac-watchlist at POST /api/hosted and saves the handler", async () => {
    const result = parseDatasetHandler("dataset:ofac-watchlist");
    expect(result).toEqual({ ok: true, handler: "dataset:ofac-watchlist" });
    const input = await parseHostedEndpointInput({
      slug: "ofac-watchlist",
      price: "0.01",
      handler: "dataset:ofac-watchlist",
      payTo: "0x1111111111111111111111111111111111111111",
    });
    expect(input.ok).toBe(true);

    const response = await registerHosted(
      new Request("https://paystage.xyz/api/hosted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: "ofac-watchlist",
          price: "$0.01",
          payTo: "0x1111111111111111111111111111111111111111",
          handler: "dataset:ofac-watchlist",
        }),
      }),
    );
    expect(response.status).toBe(201);
    expect(supa.upsertRow).toHaveBeenCalledWith(
      "hosted_endpoints",
      expect.objectContaining({ slug: "ofac-watchlist", handler: "dataset:ofac-watchlist" }),
      "slug",
    );
  });

  it("refuses an unknown dataset id and saves nothing", async () => {
    expect(parseDatasetHandler("dataset:not-a-stored-dataset").ok).toBe(false);
    const response = await registerHosted(
      new Request("https://paystage.xyz/api/hosted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: "ofac-watchlist",
          price: "$0.01",
          payTo: "0x1111111111111111111111111111111111111111",
          handler: "dataset:not-a-stored-dataset",
        }),
      }),
    );
    expect(response.status).toBe(400);
    expect(supa.upsertRow).not.toHaveBeenCalled();
  });

  it("describes the stored dataset contract on the listing", () => {
    const description = describeHandler("dataset:ofac-watchlist");
    expect(description).toMatch(/stored OFAC SDN/i);
    expect(description).toMatch(/exact then fuzzy/i);
    expect(description).toMatch(/aliases and programs/i);
    expect(description).toMatch(/no per-call fetch/i);
  });
});

describe("the OFAC watchlist endpoint never fetches the 5.87 MB SDN.CSV per call", () => {
  it("registers the dataset handler, not a fetch: URL", () => {
    const endpoint = FIXTURE.endpoints.find((row) => row.slug === "ofac-watchlist");
    expect(endpoint?.handler).toBe("dataset:ofac-watchlist");
    expect(endpoint?.handler.startsWith("fetch:")).toBe(false);
  });

  it("serves a paid screen against stored data with zero network calls", async () => {
    const response = await hostedGET(
      new Request(
        "https://mint402.xyz/api/hosted/ofac-watchlist?name=PUTIN%2C%20Vladimir%20Vladimirovich",
        { headers: { "payment-signature": "test-payment-signature" } },
      ),
      { params: Promise.resolve({ slug: "ofac-watchlist" }) },
    );
    expect(response.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(
      fetchSpy.mock.calls.filter((call) => {
        const target = call[0];
        const url = target instanceof URL ? target.href : typeof target === "string" ? target : (target as Request).url;
        return /SDN\.CSV/i.test(url);
      }),
    ).toEqual([]);

    const envelope = (await response.json()) as {
      schema_id: string;
      source: { handler: string; url: string | null };
      data: {
        kind: string;
        object: {
          verdict: string;
          matches: Array<{ record_id: string; programs: string[]; matched_on: string; band: string }>;
          match_contract: { handler: string };
        };
      };
    };
    expect(envelope.schema_id).toBe("mint402.envelope.v1");
    expect(envelope.source.handler).toBe("dataset:ofac-watchlist");
    expect(envelope.source.url).toBeNull();
    expect(envelope.data.object.verdict).toBe("match");
    expect(envelope.data.object.match_contract.handler).toBe("dataset:ofac-watchlist");
    expect(envelope.data.object.matches[0]).toMatchObject({
      record_id: "ofac-sdn:35096",
      matched_on: "name",
      band: "exact",
      programs: ["RUSSIA-EO14024"],
    });
  });

  it("answers 400 when the name is missing instead of screening an empty string", async () => {
    const response = await hostedGET(
      new Request("https://mint402.xyz/api/hosted/ofac-watchlist", {
        headers: { "payment-signature": "test-payment-signature" },
      }),
      { params: Promise.resolve({ slug: "ofac-watchlist" }) },
    );
    expect(response.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
