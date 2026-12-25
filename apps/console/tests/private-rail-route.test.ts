import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  privateRailServer: vi.fn(),
  handlePackPurchase: vi.fn(),
  recordHostedPaidCall: vi.fn(),
  verifyAndSettleHostedPayment: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/hosted-paid-events", () => ({ recordHostedPaidCall: mocks.recordHostedPaidCall }));
vi.mock("@/lib/mint/private-rail", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mint/private-rail")>();
  return { ...actual, privateRailServer: mocks.privateRailServer, handlePackPurchase: mocks.handlePackPurchase };
});

/**
 * #1287 — the hosted route wires the private rail without touching the x402 settlement/logging path.
 *
 * A `private_rail = blind-pack` endpoint accepts `Authorization: PrivateToken` and serves the handler through the
 * middleware; the seller's paid-call event is NOT written for that call. A call without a token still gets the
 * standard x402 402, which advertises the pack URL. A replay (the middleware's 401) does not reach the handler.
 */

type Handler = (request: Request, context: { params: Promise<{ slug: string }> }) => Promise<Response>;
type PackHandler = (request: Request, context: { params: Promise<{ slug: string }> }) => Promise<Response>;

const PAY_TO = "0x1111111111111111111111111111111111111111";
const NETWORK = "eip155:8453";
const PRIVATE_SLUG = "mint-private-rail";
const STANDARD_SLUG = "mint-standard-rail";

let hostedGET: Handler;
let packPOST: PackHandler;
let dir: string;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "rail-route-"));
  const fixture = join(dir, "registry.json");
  writeFileSync(
    fixture,
    JSON.stringify({
      endpoints: [
        {
          slug: PRIVATE_SLUG,
          price_micro_usd: 5000,
          handler: "echo",
          pay_to: PAY_TO,
          network: NETWORK,
          created_at: "2026-12-15T00:00:00.000Z",
          private_rail: "blind-pack",
        },
        {
          slug: STANDARD_SLUG,
          price_micro_usd: 5000,
          handler: "echo",
          pay_to: PAY_TO,
          network: NETWORK,
          created_at: "2026-12-15T00:00:00.000Z",
        },
      ],
      takedowns: [],
    }),
    "utf8",
  );
  process.env.HOSTED_ENDPOINTS_FILE = fixture;
  process.env.MINT_TAKEDOWNS_FILE = fixture;
  ({ GET: hostedGET } = (await import("@/app/api/hosted/[slug]/route")) as { GET: Handler });
  ({ POST: packPOST } = (await import("@/app/api/hosted/[slug]/pack/route")) as { POST: PackHandler });
});

afterAll(() => {
  delete process.env.HOSTED_ENDPOINTS_FILE;
  delete process.env.MINT_TAKEDOWNS_FILE;
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  mocks.privateRailServer.mockReset();
  mocks.handlePackPurchase.mockReset();
  mocks.recordHostedPaidCall.mockReset();
  mocks.verifyAndSettleHostedPayment.mockReset();
  fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchSpy);
});

function call(slug: string, authorization?: string): Request {
  return new Request(`https://mint402.xyz/api/hosted/${slug}`, {
    method: "GET",
    headers: authorization ? { authorization } : {},
  });
}

describe("hosted endpoint private rail route wiring", () => {
  it("serves a PrivateToken call through the middleware and writes no paid-call event", async () => {
    const nextCalls: number[] = [];
    mocks.privateRailServer.mockResolvedValue({
      middleware: async (request: Request, next: (request: Request) => Promise<Response>) => {
        nextCalls.push(1);
        return next(request);
      },
    });

    const res = await hostedGET(call(PRIVATE_SLUG, 'PrivateToken token="valid"'), {
      params: Promise.resolve({ slug: PRIVATE_SLUG }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-private-rail")).toBe("blind-pack");
    expect(res.headers.get("payment-response")).toBeNull();
    expect(res.headers.get("x-payment-transaction")).toBeNull();
    expect(nextCalls).toHaveLength(1);
    const body = (await res.json()) as { ok?: boolean; data?: unknown };
    expect(body.ok).toBe(true);
    expect(JSON.stringify(body)).not.toContain(PAY_TO);
    // The seller's paid-call log (payer + transaction per call) is deliberately not written on this path.
    expect(mocks.recordHostedPaidCall).not.toHaveBeenCalled();
    expect(mocks.verifyAndSettleHostedPayment).not.toHaveBeenCalled();
  });

  it("refuses a replay (401 from the middleware) and does not serve the handler", async () => {
    const nextCalls: number[] = [];
    mocks.privateRailServer.mockResolvedValue({
      middleware: async (_request: Request, next: (request: Request) => Promise<Response>) => {
        nextCalls.push(1);
        return new Response(JSON.stringify({ error: "token_already_redeemed" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        });
      },
    });

    const res = await hostedGET(call(PRIVATE_SLUG, 'PrivateToken token="replayed"'), {
      params: Promise.resolve({ slug: PRIVATE_SLUG }),
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "token_already_redeemed" });
    expect(nextCalls).toHaveLength(1); // the middleware ran; its `next` (the handler answer) was not called
    expect(mocks.recordHostedPaidCall).not.toHaveBeenCalled();
  });

  it("answers the standard 402 on a private endpoint, advertising the pack URL", async () => {
    mocks.privateRailServer.mockResolvedValue({
      middleware: async (_request: Request, next: (request: Request) => Promise<Response>) => next(_request),
    });

    const res = await hostedGET(call(PRIVATE_SLUG), {
      params: Promise.resolve({ slug: PRIVATE_SLUG }),
    });
    expect(res.status).toBe(402);
    const body = (await res.json()) as {
      private_rail?: { rail?: string; pack_url?: string };
      accepts?: unknown[];
    };
    expect(body.private_rail?.rail).toBe("blind-pack");
    expect(body.private_rail?.pack_url).toBe(`https://mint402.xyz/api/hosted/${PRIVATE_SLUG}/pack`);
    expect(body.accepts?.length).toBeGreaterThan(0);
    expect(mocks.privateRailServer).not.toHaveBeenCalled();
  });

  it("does not route the standard rail through the private middleware", async () => {
    const res = await hostedGET(call(STANDARD_SLUG, 'PrivateToken token="whatever"'), {
      params: Promise.resolve({ slug: STANDARD_SLUG }),
    });
    expect(res.status).toBe(402);
    const body = (await res.json()) as { private_rail?: unknown };
    expect(body.private_rail).toBeNull();
    expect(mocks.privateRailServer).not.toHaveBeenCalled();
    expect(mocks.recordHostedPaidCall).not.toHaveBeenCalled();
  });

  it("routes POST /api/hosted/<slug>/pack to the blind-pack purchase handler", async () => {
    mocks.handlePackPurchase.mockResolvedValue(
      new Response(JSON.stringify({ error: "payment required" }), {
        status: 402,
        headers: { "content-type": "application/json" },
      }),
    );
    const res = await packPOST(
      new Request(`https://mint402.example/api/hosted/${PRIVATE_SLUG}/pack`, { method: "POST" }),
      { params: Promise.resolve({ slug: PRIVATE_SLUG }) },
    );
    expect(res.status).toBe(402);
    expect(mocks.handlePackPurchase).toHaveBeenCalledTimes(1);
    const [endpoint, origin] = mocks.handlePackPurchase.mock.calls[0] as [Record<string, unknown>, string];
    expect(endpoint.slug).toBe(PRIVATE_SLUG);
    expect(endpoint.private_rail).toBe("blind-pack");
    expect(origin).toBe("https://mint402.example");
  });

  it("answers 404 for a pack on a standard-rail endpoint and never issues one", async () => {
    const res = await packPOST(
      new Request(`https://mint402.xyz/api/hosted/${STANDARD_SLUG}/pack`, { method: "POST" }),
      { params: Promise.resolve({ slug: STANDARD_SLUG }) },
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "private_rail_not_enabled" });
    expect(mocks.handlePackPurchase).not.toHaveBeenCalled();
  });
});
