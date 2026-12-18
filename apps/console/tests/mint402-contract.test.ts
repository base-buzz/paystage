import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { middleware } from "@/middleware";
import {
  MINT402_DATA_KEYS,
  MINT402_ENVELOPE_KEYS,
  MINT402_ENVELOPE_SCHEMA_ID,
  MINT402_ERROR_KEYS,
  MINT402_ERROR_SCHEMA_ID,
  buildHostedEnvelope,
  mint402ErrorBody,
} from "@/lib/mint/contract";
import { buildMint402Discovery } from "@/lib/mint/discovery";
import type { HostedEndpoint } from "@/lib/hosted-endpoints";

/**
 * #1242 — the 402 contract's three promises, pinned against a fixture containing two different sellers' raw
 * responses (a JSON API and a CSV file):
 *
 *  1. both endpoints' paid answers have the same envelope shape and schema id;
 *  2. the discovery document carries the schema id and each endpoint's uptime in one call, in registry order;
 *  3. a seller's raw response is normalised into `data`, never handed through as the envelope.
 */

const FIXTURE_PATH = resolve(import.meta.dirname, "fixtures/mint402-contract.json");
const FIXTURE = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as {
  endpoints: HostedEndpoint[];
  health: Array<{
    slug: string;
    checks: number;
    successes: number;
    last_checked_at: string;
    last_success_at: string;
    last_status: number;
  }>;
  responses: Record<string, { status: number; contentType: string; body: string }>;
};

function fetchResult(url: string) {
  const response = FIXTURE.responses[url]!;
  return {
    status: 200,
    body: {
      handler: "fetch",
      upstream_status: response.status,
      upstream_content_type: response.contentType,
      followed_redirects: false,
      body: response.body,
    },
  };
}

describe("the normalised envelope", () => {
  it("returns the same shape for two endpoints over different underlying sources", () => {
    const [jsonEndpoint, csvEndpoint] = FIXTURE.endpoints;
    const jsonEnvelope = buildHostedEnvelope({
      slug: jsonEndpoint!.slug,
      endpointUrl: `https://mint402.xyz/api/hosted/${jsonEndpoint!.slug}`,
      handler: jsonEndpoint!.handler,
      result: fetchResult(jsonEndpoint!.handler.slice("fetch:".length)),
      observedAt: "2026-12-14T05:00:00.000Z",
    });
    const csvEnvelope = buildHostedEnvelope({
      slug: csvEndpoint!.slug,
      endpointUrl: `https://mint402.xyz/api/hosted/${csvEndpoint!.slug}`,
      handler: csvEndpoint!.handler,
      result: fetchResult(csvEndpoint!.handler.slice("fetch:".length)),
      observedAt: "2026-12-14T05:01:00.000Z",
    });

    expect(Object.keys(jsonEnvelope)).toEqual([...MINT402_ENVELOPE_KEYS]);
    expect(Object.keys(csvEnvelope)).toEqual([...MINT402_ENVELOPE_KEYS]);
    expect(Object.keys(jsonEnvelope.source)).toEqual(Object.keys(csvEnvelope.source));
    expect(Object.keys(jsonEnvelope.data)).toEqual(Object.keys(csvEnvelope.data));
    expect(Object.keys(jsonEnvelope.data)).toEqual([...MINT402_DATA_KEYS]);
    expect(jsonEnvelope.endpoint).toEqual({ slug: "mint-json-gdp", url: "https://mint402.xyz/api/hosted/mint-json-gdp" });
    expect(csvEnvelope.endpoint).toEqual({ slug: "mint-csv-roll", url: "https://mint402.xyz/api/hosted/mint-csv-roll" });

    expect(jsonEnvelope.schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
    expect(csvEnvelope.schema_id).toBe(jsonEnvelope.schema_id);
    expect(jsonEnvelope.data.kind).toBe("records");
    expect(csvEnvelope.data.kind).toBe("records");
    expect(jsonEnvelope.data.fields).toEqual(["country", "gdp_usd", "year"]);
    expect(csvEnvelope.data.fields).toEqual(jsonEnvelope.data.fields);
    expect(jsonEnvelope.data.record_count).toBe(2);
    expect(csvEnvelope.data.record_count).toBe(2);
    expect(jsonEnvelope.source.kind).toBe("json");
    expect(csvEnvelope.source.kind).toBe("csv");
    expect(Object.keys(jsonEnvelope.data.records[0]!).sort()).toEqual(
      Object.keys(csvEnvelope.data.records[0]!).sort(),
    );
  });

  it("normalises a seller's raw JSON response instead of passing it through unchanged", () => {
    const endpoint = FIXTURE.endpoints[0]!;
    const url = endpoint.handler.slice("fetch:".length);
    const raw = FIXTURE.responses[url]!;
    const parsedRaw = JSON.parse(raw.body) as { indicator: string; results: unknown[] };
    const envelope = buildHostedEnvelope({
      slug: endpoint.slug,
      endpointUrl: `https://mint402.xyz/api/hosted/${endpoint.slug}`,
      handler: endpoint.handler,
      result: fetchResult(url),
      observedAt: "2026-12-14T05:00:00.000Z",
    });

    // The raw body's top-level keys are not the envelope's keys, and no `body` passes through.
    expect(envelope).not.toHaveProperty("body");
    expect(envelope).not.toHaveProperty("indicator");
    expect(envelope).not.toHaveProperty("results");
    expect(JSON.stringify(envelope)).not.toBe(raw.body);
    // The content is kept, in the normalised place.
    expect(envelope.data.records).toEqual(parsedRaw.results);
    expect(envelope.data.object).toMatchObject({ indicator: parsedRaw.indicator });
    expect(envelope.data.kind).toBe("records");
    expect(envelope.data.text).toBeNull();
  });

  it("normalises a seller's raw CSV response into keyed records", () => {
    const endpoint = FIXTURE.endpoints[1]!;
    const url = endpoint.handler.slice("fetch:".length);
    const raw = FIXTURE.responses[url]!;
    const envelope = buildHostedEnvelope({
      slug: endpoint.slug,
      endpointUrl: `https://mint402.xyz/api/hosted/${endpoint.slug}`,
      handler: endpoint.handler,
      result: fetchResult(url),
      observedAt: "2026-12-14T05:01:00.000Z",
    });

    expect(envelope).not.toHaveProperty("body");
    expect(envelope.data.kind).toBe("records");
    expect(envelope.data.text).toBeNull();
    expect(envelope.data.object).toBeNull();
    expect(envelope.data.records).toEqual([
      { country: "NZ", year: "2023", gdp_usd: "251000000000" },
      { country: "NZ", year: "2022", gdp_usd: "247000000000" },
    ]);
    expect(JSON.stringify(envelope)).not.toContain(raw.body);
  });

  it("gives every error code the same body shape", () => {
    const notFound = mint402ErrorBody("unknown_slug", "no endpoint", 404, { slug: "nope", origin: "https://mint402.xyz" });
    const tooLarge = mint402ErrorBody("body_too_large", "too big", 413, { slug: "mint-json-gdp", origin: "https://mint402.xyz" });
    expect(Object.keys(notFound)).toEqual([...MINT402_ERROR_KEYS]);
    expect(Object.keys(tooLarge)).toEqual(Object.keys(notFound));
    expect(notFound.schema_id).toBe(MINT402_ERROR_SCHEMA_ID);
    expect(notFound.discovery).toBe("https://mint402.xyz/api/mint/contract");
  });
});

describe("the discovery document", () => {
  it("carries the schema id and each endpoint's uptime in one call, without ranking", () => {
    const document = buildMint402Discovery({
      origin: "https://mint402.xyz",
      endpoints: FIXTURE.endpoints,
      health: new Map(FIXTURE.health.map((row) => [row.slug, row])),
      healthAvailable: true,
      registry: { available: true, source: "file" },
      generatedAt: "2026-12-14T05:02:00.000Z",
    });

    expect(document.schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
    expect(document.contract.envelope.schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
    expect(document.endpoints.map((entry) => entry.slug)).toEqual(["mint-json-gdp", "mint-csv-roll"]);
    const [first, second] = document.endpoints;
    expect(first!.schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
    expect(first!.uptime_pct).toBe(90);
    expect(first!.last_success_at).toBe("2026-12-14T04:59:00.000Z");
    expect(first!.observations).toBe(10);
    expect(first!.uptime).toMatchObject({ pct: 90, observations: 10, successes: 9 });
    expect(second!.uptime_pct).toBe(100);
    expect(second!.last_success_at).toBe("2026-12-14T05:01:00.000Z");
    // No sort by uptime, no rank, no badge.
    expect(first).not.toHaveProperty("rank");
    expect(first).not.toHaveProperty("badge");
    expect(JSON.stringify(document)).not.toMatch(/"rank"|"badge"/);
    expect(document.contract.uptime.sorting).toContain("none");
  });

  it("publishes null uptime when an endpoint has no observation yet, never a fake 100", () => {
    const document = buildMint402Discovery({
      origin: "https://mint402.xyz",
      endpoints: FIXTURE.endpoints,
      health: new Map(),
      healthAvailable: false,
      registry: { available: true, source: "file" },
    });
    expect(document.health.available).toBe(false);
    expect(document.endpoints.every((entry) => entry.uptime_pct === null)).toBe(true);
    expect(document.endpoints.every((entry) => entry.observations === 0)).toBe(true);
  });
});

describe("the discovery rewrite", () => {
  it("serves mint402's own contract at /.well-known/x402 on mint402.xyz", async () => {
    const request = new NextRequest("https://mint402.xyz/.well-known/x402", { headers: { host: "mint402.xyz" } });
    const response = await middleware(request);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/api/mint/contract");
  });

  it("keeps PayStage's /.well-known/x402 on paystage.xyz", async () => {
    const request = new NextRequest("https://paystage.xyz/.well-known/x402", { headers: { host: "paystage.xyz" } });
    const response = await middleware(request);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/x402/discovery");
  });
});
