import { afterEach, describe, expect, it } from "vitest";

import {
  parseHostedEndpointInput,
  parseHandler,
} from "@/lib/hosted-endpoints";
import { isBlsQuotaResponse, runHostedHandler } from "@/lib/hosted-handlers";
import { buildHostedEnvelope } from "@/lib/mint/contract";

const BLS_QUOTA_MESSAGE =
  '{"status":"REQUEST_NOT_PROCESSED","responseTime":0,"message":["Request could not be serviced, as the daily threshold for total number of requests allocated to the user with registration key  has been reached."],"Results":{}}';

const BLS_SUCCESS = JSON.stringify({
  status: "REQUEST_SUCCEEDED",
  responseTime: 3,
  message: [],
  Results: {
    series: [
      {
        seriesID: "CUUR0000SA0",
        data: [
          {
            year: "2026",
            period: "M11",
            periodName: "November",
            latest: "true",
            value: "336.040",
            footnotes: [{}],
          },
        ],
      },
    ],
  },
});

const BLS_SERIES = [
  "CUUR0000SA0",
  "LNS14000000",
  "CES0000000001",
  "JTS000000000000000JOL",
  "WPSFD4",
  "CUUR0000SAH1",
] as const;

const originalKey = process.env.BLS_API_REGISTRATION_KEY;

afterEach(() => {
  if (originalKey === undefined) delete process.env.BLS_API_REGISTRATION_KEY;
  else process.env.BLS_API_REGISTRATION_KEY = originalKey;
});

function fetchReturning(body: string, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

describe("BLS v1 quota message detection", () => {
  it("recognises the exact REQUEST_NOT_PROCESSED daily-threshold answer", () => {
    expect(isBlsQuotaResponse(BLS_QUOTA_MESSAGE)).toBe(true);
    expect(isBlsQuotaResponse(BLS_SUCCESS)).toBe(false);
    expect(isBlsQuotaResponse('{"status":"REQUEST_NOT_PROCESSED","message":["bad series id"]}')).toBe(false);
    expect(isBlsQuotaResponse("not json")).toBe(false);
  });
});

describe("the BLS registration key is injected server-side", () => {
  it("adds BLS_API_REGISTRATION_KEY to an api.bls.gov request and answers with the live data", async () => {
    process.env.BLS_API_REGISTRATION_KEY = "server-side-bls-key";
    const calls: string[] = [];
    const handler = "fetch:https://api.bls.gov/publicAPI/v1/timeseries/data/CUUR0000SA0";

    // The mock behaves like BLS: it answers data only when the key reached the upstream request.
    const result = await runHostedHandler(handler, new Request("https://402board.com/api/hosted/bls-cpi"), "", {
      fetch: (async (input: RequestInfo | URL) => {
        const called = String(input);
        calls.push(called);
        const url = new URL(called);
        if (url.searchParams.get("registrationkey") !== "server-side-bls-key") {
          return new Response(BLS_QUOTA_MESSAGE, { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(BLS_SUCCESS, { status: 200, headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });

    expect(calls).toHaveLength(1);
    const upstream = new URL(calls[0]!);
    expect(upstream.hostname).toBe("api.bls.gov");
    expect(upstream.searchParams.get("registrationkey")).toBe("server-side-bls-key");
    expect(result.status).toBe(200);
    const body = result.body as { body: string; snapshot?: unknown };
    expect(body.snapshot).toBeUndefined();
    expect(body.body).toContain("REQUEST_SUCCEEDED");
    expect(body.body).not.toContain("REQUEST_NOT_PROCESSED");

    // The key is a server secret, never part of the public handler URL or the answer.
    expect(handler).not.toContain("registrationkey");
    expect(handler).not.toContain("server-side-bls-key");
    expect(JSON.stringify(result.body)).not.toContain("server-side-bls-key");
  });

  it("does not add the BLS key to another host's fetch handler", async () => {
    process.env.BLS_API_REGISTRATION_KEY = "server-side-bls-key";
    const calls: string[] = [];
    const result = await runHostedHandler(
      "fetch:https://api.example.com/series",
      new Request("https://402board.com/api/hosted/example"),
      "",
      { fetch: fetchReturning('{"ok":true}', calls) },
    );
    expect(result.status).toBe(200);
    expect(calls[0]).toBe("https://api.example.com/series");
    expect(calls[0]).not.toContain("registrationkey");
  });

  it("strips a key that someone baked into the registered URL and uses the server key instead", async () => {
    process.env.BLS_API_REGISTRATION_KEY = "server-side-bls-key";
    const calls: string[] = [];
    const result = await runHostedHandler(
      "fetch:https://api.bls.gov/publicAPI/v1/timeseries/data/CUUR0000SA0?registrationkey=leaked-key",
      new Request("https://402board.com/api/hosted/bls-cpi"),
      "",
      { fetch: fetchReturning(BLS_SUCCESS, calls) },
    );
    expect(result.status).toBe(200);
    const upstream = new URL(calls[0]!);
    expect(upstream.searchParams.get("registrationkey")).toBe("server-side-bls-key");
    expect(upstream.toString()).not.toContain("leaked-key");
  });

  it("refuses a new handler URL that carries a BLS registration key", async () => {
    const parsed = parseHandler(
      "fetch:https://api.bls.gov/publicAPI/v1/timeseries/data/CUUR0000SA0?registrationkey=leaked-key",
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toContain("BLS_API_REGISTRATION_KEY");

    const input = await parseHostedEndpointInput({
      slug: "bls-cpi",
      price: "0.001",
      handler: "fetch:https://api.bls.gov/publicAPI/v1/timeseries/data/CUUR0000SA0?registrationkey=leaked-key",
      payTo: "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
    });
    expect(input.ok).toBe(false);
  });
});

describe("BLS series answer from a stored snapshot when the unregistered quota is spent", () => {
  it.each(BLS_SERIES)("answers %s with data, not REQUEST_NOT_PROCESSED, without a key", async (seriesId) => {
    delete process.env.BLS_API_REGISTRATION_KEY;
    const handler = `fetch:https://api.bls.gov/publicAPI/v1/timeseries/data/${seriesId}`;
    const result = await runHostedHandler(handler, new Request("https://402board.com/api/hosted/bls"), "", {
      fetch: fetchReturning(BLS_QUOTA_MESSAGE),
    });

    expect(result.status).toBe(200);
    const body = result.body as { body: string; snapshot?: { source?: string; retrieved_at?: string; upstream_status?: string } };
    expect(body.body).not.toContain("REQUEST_NOT_PROCESSED");
    expect(body.body).toContain("REQUEST_SUCCEEDED");
    expect(body.snapshot?.upstream_status).toBe("REQUEST_NOT_PROCESSED");
    expect(body.snapshot?.retrieved_at).toBeTruthy();
    expect(body.snapshot?.source).toContain("FRED");
    const parsed = JSON.parse(body.body) as {
      status: string;
      Results: { series: Array<{ seriesID: string; data: Array<{ value: string; period: string }> }> };
    };
    expect(parsed.status).toBe("REQUEST_SUCCEEDED");
    expect(parsed.Results.series[0]!.seriesID).toBe(seriesId);
    expect(parsed.Results.series[0]!.data.length).toBeGreaterThan(0);
    expect(parsed.Results.series[0]!.data[0]!.value).toMatch(/^\d+(\.\d+)?$/);
  });

  it("keeps the snapshotted BLS response in the normal envelope and states it came from a snapshot", async () => {
    delete process.env.BLS_API_REGISTRATION_KEY;
    const handler = "fetch:https://api.bls.gov/publicAPI/v1/timeseries/data/CUUR0000SA0";
    const result = await runHostedHandler(handler, new Request("https://402board.com/api/hosted/bls-cpi"), "", {
      fetch: fetchReturning(BLS_QUOTA_MESSAGE),
    });
    const envelope = buildHostedEnvelope({
      slug: "bls-cpi",
      endpointUrl: "https://402board.com/api/hosted/bls-cpi",
      handler,
      result,
      observedAt: "2026-12-26T17:50:00.000Z",
    });
    expect(envelope.source.kind).toBe("json");
    expect(envelope.source.url).toBe(handler.slice("fetch:".length));
    expect(envelope.source.snapshot).toMatchObject({
      upstream_status: "REQUEST_NOT_PROCESSED",
      fred_series: "CPIAUCNS",
    });
    expect(JSON.stringify(envelope.data)).not.toContain("REQUEST_NOT_PROCESSED");
    expect(envelope.data.object).toMatchObject({ status: "REQUEST_SUCCEEDED" });
  });

  it("returns a clear 502 (not a 200 quota body) for a series with no snapshot", async () => {
    delete process.env.BLS_API_REGISTRATION_KEY;
    const calls: string[] = [];
    const result = await runHostedHandler(
      "fetch:https://api.bls.gov/publicAPI/v1/timeseries/data/NOT_A_REAL_SERIES",
      new Request("https://402board.com/api/hosted/bls-unknown"),
      "",
      { fetch: fetchReturning(BLS_QUOTA_MESSAGE, calls) },
    );
    expect(calls).toHaveLength(1);
    expect(result.status).toBe(502);
    const body = result.body as { error: string };
    expect(body.error).toContain("BLS daily quota exceeded");
    expect(body.error).toContain("BLS_API_REGISTRATION_KEY");
  });
});
