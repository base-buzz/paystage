import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import CostsPage, { metadata } from "@/app/(admin)/sift/costs/page";
import {
  LIMIT_READ_ON,
  R2_CLASS_A_LIMIT,
  R2_CLASS_B_LIMIT,
  R2_STORAGE_LIMIT_BYTES,
  SUPABASE_DATABASE_LIMIT_BYTES,
  SUPABASE_STORAGE_LIMIT_BYTES,
  formatBytes,
  readCosts,
} from "@/lib/sift-costs";

/**
 * #668: Costs shows measured usage or the word `unknown` naming the missing credential.
 *
 * Two failure modes are pinned here:
 *  1. a missing token becoming a plausible-looking zero; and
 *  2. a measured figure losing the limit source that makes it readable.
 *
 * Neither test touches the network: the measured path gets a stub `fetch`, the unknown path gets one
 * that throws if called.
 */

const NOW = new Date("2026-12-03T12:00:00Z");

const env = {
  SUPABASE_ACCESS_TOKEN: "test-supabase-management-token",
  SIFT_SUPABASE_PROJECT_REF: "abcdefghijklmnop",
  CLOUDFLARE_API_TOKEN: "test-cloudflare-token",
  CLOUDFLARE_ACCOUNT_ID: "test-account",
  SIFT_R2_BUCKET: "sift-test",
} as unknown as NodeJS.ProcessEnv;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function measuredFetch(calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);

    if (url.startsWith("https://api.supabase.com/")) {
      return json([
        {
          database_bytes: 120_000_000,
          storage_bytes: 250_000_000,
        },
      ]);
    }

    if (url === "https://api.cloudflare.com/client/v4/graphql") {
      return json({
        data: {
          viewer: {
            accounts: [
              {
                r2StorageAdaptiveGroups: [
                  {
                    max: { payloadSize: 3_000_000_000, objectCount: 42 },
                    dimensions: { datetime: "2026-12-03T06:00:00Z" },
                  },
                ],
                r2OperationsAdaptiveGroups: [
                  { sum: { requests: 500_000 }, dimensions: { actionType: "PutObject" } },
                  { sum: { requests: 250_000 }, dimensions: { actionType: "GetObject" } },
                  { sum: { requests: 100 }, dimensions: { actionType: "DeleteObject" } },
                ],
              },
            ],
          },
        },
      });
    }

    throw new Error(`unexpected request: ${url}`);
  }) as typeof fetch;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("when the deployment holds no usage credential", () => {
  it("reports unknown and names every missing variable, without calling a network", async () => {
    const fetchImpl = (async () => {
      throw new Error("a missing credential must not reach the network");
    }) as unknown as typeof fetch;

    const report = await readCosts({} as unknown as NodeJS.ProcessEnv, fetchImpl, NOW);

    expect(report.supabase.state).toBe("unknown");
    expect(report.supabase.missing).toEqual(["SUPABASE_ACCESS_TOKEN", "SIFT_SUPABASE_PROJECT_REF"]);
    expect(report.supabase.metrics.every((metric) => metric.usage.state === "unknown")).toBe(true);

    expect(report.r2.state).toBe("unknown");
    expect(report.r2.missing).toEqual(["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "SIFT_R2_BUCKET"]);
    expect(report.r2.metrics.every((metric) => metric.usage.state === "unknown")).toBe(true);
  });

  it("still renders the limits and sources beside unknown", async () => {
    vi.stubEnv("SUPABASE_ACCESS_TOKEN", "");
    vi.stubEnv("SIFT_SUPABASE_PROJECT_REF", "");
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", "");
    vi.stubEnv("SIFT_R2_BUCKET", "");

    const html = renderToStaticMarkup(await CostsPage());

    expect(html).toContain("unknown");
    expect(html).toContain("SUPABASE_ACCESS_TOKEN");
    expect(html).toContain("CLOUDFLARE_API_TOKEN");
    expect(html).toContain("Free plan");
    expect(html).toContain("500 MB");
    expect(html).toContain("10 GB-month");
    expect(html).toContain(LIMIT_READ_ON);
    // No measured slot may be filled by a zero just because the read failed.
    expect(html).not.toContain("0 B of");
  });

  it("carries noindex metadata", () => {
    expect(metadata.robots).toMatchObject({ index: false, follow: false, nocache: true });
  });
});

describe("a measured read", () => {
  it("renders the actual Supabase and R2 figures against their published limits", async () => {
    const calls: string[] = [];
    const report = await readCosts(env, measuredFetch(calls), NOW);

    expect(calls).toHaveLength(2);
    expect(report.supabase.state).toBe("measured");
    expect(report.supabase.plan).toBe("Free");
    expect(report.supabase.metrics[0]).toMatchObject({
      id: "supabase.database_bytes",
      limit: SUPABASE_DATABASE_LIMIT_BYTES,
      limitLabel: "500 MB",
      usage: { state: "measured", value: 120_000_000, unit: "bytes" },
    });
    expect(report.supabase.metrics[1]).toMatchObject({
      id: "supabase.storage_bytes",
      limit: SUPABASE_STORAGE_LIMIT_BYTES,
      usage: { state: "measured", value: 250_000_000 },
    });

    expect(report.r2.state).toBe("measured");
    expect(report.r2.metrics[0]).toMatchObject({
      id: "r2.storage_bytes",
      limit: R2_STORAGE_LIMIT_BYTES,
      usage: { state: "measured", value: 3_000_000_000, unit: "bytes" },
    });
    expect(report.r2.metrics[1]).toMatchObject({
      id: "r2.class_a_operations",
      limit: R2_CLASS_A_LIMIT,
      usage: { state: "measured", value: 500_000, unit: "requests" },
    });
    expect(report.r2.metrics[2]).toMatchObject({
      id: "r2.class_b_operations",
      limit: R2_CLASS_B_LIMIT,
      usage: { state: "measured", value: 250_000, unit: "requests" },
    });

    // DeleteObject is free and not in either paid class; the page says so instead of folding it in.
    expect(report.r2.metrics[1]!.note).toContain("DeleteObject");
    expect(report.r2.metrics[1]!.note).toContain("floor");

    for (const section of [report.supabase, report.r2]) {
      for (const metric of section.metrics) {
        expect(metric.limitSource).toContain(section.sourceUrl);
        expect(metric.limitSource).toContain(LIMIT_READ_ON);
      }
    }
  });

  it("turns a refused usage read into unknown with the status, not a zero", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      return url.startsWith("https://api.supabase.com/")
        ? json({ message: "forbidden" }, 403)
        : json({ errors: [{ message: "not authorized" }] });
    }) as typeof fetch;

    const report = await readCosts(env, fetchImpl, NOW);
    expect(report.supabase.state).toBe("unknown");
    expect(report.supabase.reason).toContain("HTTP 403");
    expect(report.r2.state).toBe("unknown");
    expect(report.r2.reason).toContain("not authorized");
    expect(report.supabase.metrics.every((metric) => metric.usage.state === "unknown")).toBe(true);
  });
});

describe("formatting never hides a unit change", () => {
  it("formats bytes and counts plainly", () => {
    expect(formatBytes(120_000_000)).toBe("120.0 MB");
    expect(formatBytes(3_000_000_000)).toBe("3.00 GB");
  });
});
