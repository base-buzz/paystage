/**
 * The free self-assay (#1308): probe any host or URL against the x402 challenge before paying for a
 * certificate.
 *
 * What this file pins:
 *  - it answers for a host and for a URL without payment, whatever the preview switch says;
 *  - it reports 402, the v2 dialect (and v1 when that is what answered), and the advertised price band;
 *  - it is rate-limited in its own bucket with a stated limit and a 429 that names it;
 *  - it refuses loopback/private targets before any outbound fetch;
 *  - it is not a certificate: no receipt, no price_paid, and the paid seller route is unchanged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { resetFreeTierBuckets } from "../src/free-tier.js";
import { INTEL402_ASSAY_DAILY_LIMIT } from "../src/free-tier.js";
import { isBlockedAssayHost, resolveAssayTarget } from "../src/intel402-assay.js";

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
    verify: vi.fn().mockResolvedValue({ isValid: false }),
    settle: vi.fn().mockResolvedValue({ success: false }),
  };
}

const V2_CHALLENGE = {
  x402Version: 2,
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      amount: "20000",
      payTo: "0x000000000000000000000000000000000000dEaD",
    },
  ],
};

function v2Response(status = 402): Response {
  return new Response("", {
    status,
    headers: { "payment-required": Buffer.from(JSON.stringify(V2_CHALLENGE)).toString("base64") },
  });
}

function appWith(fetchImpl: typeof fetch, env: Record<string, string> = {}, timeoutMs = 50) {
  return createApp(
    { ...baseEnv, ...env },
    { facilitatorClient: mockFacilitatorClient() as never, assayFetch: fetchImpl, assayTimeoutMs: timeoutMs },
  );
}

beforeEach(() => {
  resetFreeTierBuckets();
});

describe("free self-assay endpoint", () => {
  it("probes a host for free with no payment, and labels what it saw", async () => {
    const fetchImpl = vi.fn(async () => v2Response());
    const app = appWith(fetchImpl as unknown as typeof fetch);
    const res = await app.request("/v1/intel402/assay?host=api.example.com", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.10" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-intel402-assay")).toBe("free");
    expect(res.headers.get("x-intel402-assay-limit")).toBe(String(INTEL402_ASSAY_DAILY_LIMIT));

    const body = (await res.json()) as {
      target: { url: string; host: string; method: string };
      answer: {
        live: boolean;
        liveness: string;
        answers_402: boolean;
        status: number;
        dialect: string;
        x402_version: number;
        pric_band?: unknown;
        price_band: { min_atomic: string; max_atomic: string; min_usd: number; max_usd: number };
      };
      free_assay: { free: boolean; read_only: boolean; certificate: boolean; note: string };
      rate_limit: { limit_per_day: number; remaining_today: number };
      notes: string[];
      receipt?: unknown;
      price_paid?: unknown;
    };
    expect(body.target).toEqual({ url: "https://api.example.com/", host: "api.example.com", method: "POST" });
    expect(body.answer.live).toBe(true);
    expect(body.answer.liveness).toBe("answers_402");
    expect(body.answer.answers_402).toBe(true);
    expect(body.answer.status).toBe(402);
    expect(body.answer.dialect).toBe("v2");
    expect(body.answer.x402_version).toBe(2);
    expect(body.answer.price_band).toMatchObject({ min_atomic: "20000", max_atomic: "20000", min_usd: 0.02, max_usd: 0.02 });
    expect(body.free_assay).toMatchObject({ free: true, read_only: true, certificate: false });
    expect(body.rate_limit.limit_per_day).toBe(INTEL402_ASSAY_DAILY_LIMIT);
    expect(body.rate_limit.remaining_today).toBe(INTEL402_ASSAY_DAILY_LIMIT - 1);
    expect(body.receipt).toBeUndefined();
    expect(body.price_paid).toBeUndefined();
    expect(body.notes.some((note) => /no payment was sent and no certificate/i.test(note))).toBe(true);

    // One outbound request, unpaid, with no payment header and no redirects followed.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.com/");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    const headers = init.headers as Record<string, string>;
    expect(Object.keys(headers).some((key) => /payment/i.test(key))).toBe(false);
  });

  it("accepts a full URL with a path, and can send GET when asked", async () => {
    const fetchImpl = vi.fn(async () => v2Response());
    const app = appWith(fetchImpl as unknown as typeof fetch);
    const target = encodeURIComponent("https://seller.example.com/api/fetch?x=1");
    const res = await app.request(`/v1/intel402/assay?url=${target}&method=GET`, {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.11" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { target: { url: string; method: string } };
    expect(body.target.url).toBe("https://seller.example.com/api/fetch?x=1");
    expect(body.target.method).toBe("GET");
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
  });

  it("reads a v1 challenge from the body and reports the dialect, not a guessed v2", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          x402Version: 1,
          accepts: [{ scheme: "exact", network: "base", maxAmountRequired: "5000", asset: "USDC", payTo: FAKE_PAYTO }],
        }),
        { status: 402, headers: { "content-type": "application/json" } },
      ),
    );
    const app = appWith(fetchImpl as unknown as typeof fetch);
    const res = await app.request("/v1/intel402/assay?host=v1.example.com", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.12" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { answer: { dialect: string; x402_version: number; price_band: { min_atomic: string } } };
    expect(body.answer.dialect).toBe("v1");
    expect(body.answer.x402_version).toBe(1);
    expect(body.answer.price_band.min_atomic).toBe("5000");
  });

  it("reports a non-402 answer as not live rather than as a challenge", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok", { status: 200 }));
    const app = appWith(fetchImpl as unknown as typeof fetch);
    const res = await app.request("/v1/intel402/assay?host=plain.example.com", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.13" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { answer: { live: boolean; liveness: string; answers_402: boolean; status: number; dialect: string } };
    expect(body.answer.live).toBe(false);
    expect(body.answer.liveness).toBe("answered_without_402");
    expect(body.answer.answers_402).toBe(false);
    expect(body.answer.status).toBe(200);
    expect(body.answer.dialect).toBe("none");
  });

  it("reports a timeout and an unreachable target without inventing a status", async () => {
    const hanging = vi.fn(() => new Promise<Response>(() => {}));
    const appTimeout = appWith(hanging as unknown as typeof fetch, {}, 20);
    const timed = await appTimeout.request("/v1/intel402/assay?host=slow.example.com", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.14" },
    });
    expect(timed.status).toBe(200);
    const timedBody = (await timed.json()) as { answer: { live: boolean; liveness: string; status?: number } };
    expect(timedBody.answer.live).toBe(false);
    expect(timedBody.answer.liveness).toBe("timeout");
    expect(timedBody.answer.status).toBeUndefined();

    const failing = vi.fn(async () => {
      throw new Error("ENOTFOUND");
    });
    const appFail = appWith(failing as unknown as typeof fetch);
    const failed = await appFail.request("/v1/intel402/assay?host=missing.example.com", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.15" },
    });
    expect(failed.status).toBe(200);
    const failedBody = (await failed.json()) as { answer: { live: boolean; liveness: string } };
    expect(failedBody.answer).toMatchObject({ live: false, liveness: "unreachable" });
  });

  it("refuses missing, invalid and private targets before calling fetch", async () => {
    const fetchImpl = vi.fn(async () => v2Response());
    const app = appWith(fetchImpl as unknown as typeof fetch);
    for (const query of [
      "",
      "?host=not a host",
      "?url=ftp://example.com/",
      "?url=http://127.0.0.1/",
      "?host=localhost",
      "?host=169.254.169.254",
      "?host=api.example.com&method=DELETE",
    ]) {
      const res = await app.request(`/v1/intel402/assay${query}`, {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.16" },
      });
      expect(res.status, query).toBe(400);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    // Refusals spend none of the allowance.
    const ok = await app.request("/v1/intel402/assay?host=api.example.com", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.16" },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("x-intel402-assay-remaining")).toBe(String(INTEL402_ASSAY_DAILY_LIMIT - 1));
  });

  it("caps at its own stated daily limit with a 429 naming the limit and reset", async () => {
    const fetchImpl = vi.fn(async () => v2Response());
    const app = appWith(fetchImpl as unknown as typeof fetch);
    const headers = { "cf-connecting-ip": "203.0.113.17" };
    for (let i = 0; i < INTEL402_ASSAY_DAILY_LIMIT; i += 1) {
      const res = await app.request(`/v1/intel402/assay?host=api.example.com&i=${i}`, { method: "POST", headers });
      expect(res.status).toBe(200);
    }
    const over = await app.request("/v1/intel402/assay?host=api.example.com", { method: "POST", headers });
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toBeTruthy();
    const body = (await over.json()) as { error: string; limit_per_day: number; resets_in_seconds: number; free_assay: boolean };
    expect(body.error).toBe("assay_cap");
    expect(body.limit_per_day).toBe(INTEL402_ASSAY_DAILY_LIMIT);
    expect(body.resets_in_seconds).toBeGreaterThan(0);
    expect(body.free_assay).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(INTEL402_ASSAY_DAILY_LIMIT);
  });

  it("stays free when the three-route preview switch is on, without taking its free_preview label", async () => {
    const fetchImpl = vi.fn(async () => v2Response());
    const app = appWith(fetchImpl as unknown as typeof fetch, { INTEL402_FREE_MODE: "1" });
    const res = await app.request("/v1/intel402/assay?host=api.example.com", {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.18" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { free_preview?: unknown; free_assay?: { certificate: boolean } };
    expect(body.free_preview).toBeUndefined();
    expect(body.free_assay?.certificate).toBe(false);
  });

  it("leaves the paid seller certificate unchanged", async () => {
    const fetchImpl = vi.fn(async () => v2Response());
    const app = appWith(fetchImpl as unknown as typeof fetch);
    const res = await app.request("/v1/intel402/seller?host=api.arkm.com", { method: "POST" });
    expect(res.status).toBe(402);
    const decoded = JSON.parse(
      Buffer.from(res.headers.get("payment-required") as string, "base64").toString("utf8"),
    ) as { accepts: Array<{ amount: string }> };
    expect(decoded.accepts[0]?.amount).toBe("20000");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("accepts a JSON body target as well as the query string", async () => {
    const fetchImpl = vi.fn(async () => v2Response());
    const app = appWith(fetchImpl as unknown as typeof fetch);
    const res = await app.request("/v1/intel402/assay", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.19" },
      body: JSON.stringify({ url: "https://body.example.com/x" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { target: { url: string } };
    expect(body.target.url).toBe("https://body.example.com/x");
  });
});

describe("assay target guard", () => {
  it("blocks loopback, private and metadata hosts", () => {
    for (const host of ["localhost", "127.0.0.1", "10.0.0.1", "192.168.1.5", "172.16.0.1", "169.254.169.254", "[::1]", "metadata.google.internal"]) {
      expect(isBlockedAssayHost(host), host).toBe(true);
    }
    expect(isBlockedAssayHost("api.arkm.com")).toBe(false);
    expect(isBlockedAssayHost("fcbarcelona.com")).toBe(false);
    expect(isBlockedAssayHost("8.8.8.8")).toBe(false);
  });

  it("resolves a host to its HTTPS root and rejects credentials in a URL", () => {
    const ok = resolveAssayTarget({ host: "https://API.Example.com/path" });
    expect(ok).toEqual({ ok: true, target: { url: "https://api.example.com/", host: "api.example.com", method: "POST" } });
    const bad = resolveAssayTarget({ url: "https://user:pass@example.com/" });
    expect(bad.ok).toBe(false);
  });
});
