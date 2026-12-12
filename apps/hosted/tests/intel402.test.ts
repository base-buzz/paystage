import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { SNAPSHOT } from "../src/intel402-catalogue.js";

/**
 * intel402 (#594): three priced routes, each of which must answer a real x402 challenge when
 * unpaid and the contract body when paid.
 *
 * The fixture is read from `tests/fixtures/intel402-response-body.json`, which names the fields
 * `docs/specs/intel402-response-body.md` requires. A hand-written assertion would drift from the
 * spec silently; a fixture makes the drift one file to diff.
 */
const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const TX_HASH = `0x${"ab".repeat(32)}`;
const PAYER = "0x00000000000000000000000000000000000000A1";

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

interface FixtureRoute {
  query: string;
  price_atomic: string;
  required: string[];
  question: string;
  answer_required: string[];
}
const FIXTURE = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/intel402-response-body.json", import.meta.url)), "utf8"),
) as { routes: Record<string, FixtureRoute> };
const ROUTES = Object.keys(FIXTURE.routes);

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

/** The client half of the handshake: read the challenge, then sign exactly its terms. */
async function signedHeaderFor(app: App, path: string): Promise<string> {
  const challenge = await app.request(path, { method: "POST" });
  const decoded = JSON.parse(
    Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
  ) as { accepts: unknown[] };
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: decoded.accepts[0],
      payload: { authorization: { from: PAYER }, signature: `0x${"11".repeat(65)}` },
    }),
  ).toString("base64");
}

function assertNoNull(value: unknown, path = "body"): void {
  if (value === null) throw new Error(`${path} is null — the contract forbids null; omit the key and add a note`);
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoNull(item, `${path}[${index}]`));
  } else if (typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      assertNoNull(child, `${path}.${key}`);
    }
  }
}

describe("intel402 unpaid challenge", () => {
  it("answers 402 with a parseable challenge at each route's own price", async () => {
    const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient(false) });
    for (const path of ROUTES) {
      const route = FIXTURE.routes[path] as FixtureRoute;
      const res = await app.request(path + route.query, { method: "POST" });
      expect(res.status, path).toBe(402);

      const raw = res.headers.get("payment-required");
      expect(raw, path).toBeTruthy();
      const decoded = JSON.parse(Buffer.from(raw as string, "base64").toString("utf8")) as {
        accepts: Array<{ scheme: string; network: string; amount: string; payTo: string; extra?: { verifier?: unknown } }>;
      };
      expect(decoded.accepts.length, path).toBeGreaterThan(0);
      const accept = decoded.accepts[0];
      // The advertised price is the site's price, in atomic USDC — not the $0.002 evaluation price.
      expect(accept?.amount, path).toBe(route.price_atomic);
      expect(accept?.network, path).toBe("eip155:84532");
      expect(accept?.payTo?.toLowerCase(), path).toBe(FAKE_PAYTO.toLowerCase());
      // The same verifier statement every other paid route carries.
      expect(accept?.extra?.verifier, path).toBeTruthy();
    }
  });

  it("is not reachable without payment by GET", async () => {
    const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient(false) });
    // `/v1/intel402/cost` is the one path with a free GET half (#772): the pre-purchase quote.
    for (const path of ROUTES.filter((route) => route !== "/v1/intel402/cost")) {
      const res = await app.request(path + FIXTURE.routes[path]?.query, { method: "GET" });
      expect(res.status, path).toBe(404);
    }
  });
});

describe("intel402 paid body", () => {
  it("carries price_paid, a receipt, the echoed question and the spec's answer fields", async () => {
    for (const path of ROUTES) {
      const route = FIXTURE.routes[path] as FixtureRoute;
      const client = mockFacilitatorClient(true);
      const app = createApp(baseEnv, { facilitatorClient: client });
      const header = await signedHeaderFor(app, path + route.query);

      const res = await app.request(path + route.query, {
        method: "POST",
        headers: { "payment-signature": header },
      });
      expect(res.status, path).toBe(200);
      expect(client.settle, path).toHaveBeenCalledTimes(1);

      const body = (await res.json()) as Record<string, unknown>;

      for (const field of route.required) expect(body, `${path} missing ${field}`).toHaveProperty(field);
      const answer = body.answer as Record<string, unknown>;
      for (const field of route.answer_required) expect(answer, `${path} answer missing ${field}`).toHaveProperty(field);

      expect(body.question).toBe(route.question);
      expect((body.price_paid as Record<string, unknown>).amount_atomic).toBe(route.price_atomic);
      expect((body.price_paid as Record<string, unknown>).network).toBe("eip155:84532");
      expect((body.price_paid as Record<string, unknown>).asset).toBe("USDC");

      const receipt = body.receipt as Record<string, unknown>;
      expect(receipt.tx).toBe(TX_HASH);
      expect(typeof receipt.settled_at).toBe("string");
      expect(Number.isFinite(Date.parse(receipt.settled_at as string))).toBe(true);

      // Rule 6: no field is null. Rule 4: notes are comparisons or named unknowns, never blanks.
      assertNoNull(body, path);
      const notes = answer.notes as unknown[];
      expect(Array.isArray(notes), path).toBe(true);
      expect(notes.length, path).toBeGreaterThan(0);
      for (const note of notes) expect(typeof note, path).toBe("string");

      // The settlement itself is the same receipt the header carries.
      const settled = JSON.parse(
        Buffer.from(res.headers.get("payment-response") as string, "base64").toString("utf8"),
      ) as { transaction?: string };
      expect(settled.transaction).toBe(receipt.tx);
    }
  });

  it("puts a comparison in the seller notes when the price is far from the category median", async () => {
    const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient(true) });
    const path = "/v1/intel402/seller?host=api.arkm.com";
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { answer: { notes: string[]; price_usd: { min: number } } };
    // 0.2 vs the data category's 0.0025 median is 80x; the note must say so with the number.
    expect(body.answer.notes.some((note) => /\d+(?:\.\d+)?x the .* median/.test(note))).toBe(true);
  });

  it("does not settle a paid call the handler refuses", async () => {
    const client = mockFacilitatorClient(true);
    const app = createApp(baseEnv, { facilitatorClient: client });
    const path = "/v1/intel402/seller?host=not-in-the-snapshot.example";
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
    expect(res.status).toBe(404);
    expect(client.settle).not.toHaveBeenCalled();
  });
});

/**
 * **The challenge shows the shape before payment (#612).**
 *
 * A buyer must be able to see what a verdict is before paying for one — otherwise the first thing they learn about the product costs them a call. R32 found a
 * competitor publishing a real `outputSchema` in its challenge; this asserts ours does too, and that the schema describes fields a real answer actually has.
 */
it("the intel402 challenge publishes the answer's shape, not just its content type", async () => {
  const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient(false) });
  const res = await app.request("/v1/intel402/seller?host=api.paystage.xyz", { method: "POST" });
  expect(res.status).toBe(402);
  const header = res.headers.get("payment-required");
  expect(header).toBeTruthy();
  const challenge = JSON.parse(Buffer.from(header as string, "base64").toString("utf8")) as {
    accepts: { outputSchema?: { properties?: Record<string, unknown> } }[];
  };
  /**
   * The middleware publishes the bazaar extension beside `accepts` in the challenge payload, so the assertion is on the **whole challenge**: the shape must be
   * reachable from what an unpaid caller receives, wherever the spec puts it. A `type: "json"` alone is what we had before, and it told a buyer nothing.
   */
  /**
   * The challenge carries a **pointer**, not the document: inlined it pushed the header 800 bytes past the ceiling #484/#494 exist for. What must be true is that
   * an unpaid buyer can find the shape — so the pointer is in the challenge and the document is served at the URL it names.
   */
  const raw = JSON.stringify(challenge);
  expect(raw).toContain("outputSchemaUrl");
  const url = /"outputSchemaUrl":"([^"]+)"/.exec(raw)?.[1];
  expect(url).toBeTruthy();
  const fetched = await app.request(new URL(url as string).pathname);
  expect(fetched.status).toBe(200);
  const schema = (await fetched.json()) as { properties?: Record<string, unknown> };
  expect(Object.keys(schema.properties ?? {})).toEqual(expect.arrayContaining(["payable", "live"]));
});

/**
 * **The readable quote (#772).**
 *
 * A buyer deciding whether to sign needs the price of the exact request it is about to send, named back
 * to it, before any payment. The assertions derive every expected number from the snapshot rather than
 * typing a price: a fixture with `$0.001` in it would keep passing after the snapshot moved.
 */
describe("get a pre-purchase quote for one request", () => {
  const row = SNAPSHOT.rows[0];
  if (!row) throw new Error("the directory snapshot has no rows");

  it("returns the snapshot's price for the named request, with no charge and no receipt", async () => {
    const client = mockFacilitatorClient(false);
    const app = createApp(baseEnv, { facilitatorClient: client });
    const resource = new URL(row.resource).pathname;
    const path =
      `/v1/intel402/cost?host=${encodeURIComponent(row.host)}` +
      `&resource=${encodeURIComponent(resource)}&method=${encodeURIComponent(row.method)}`;
    const res = await app.request(path);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      question: string;
      request: { host: string; resource: string; method: string; category: string };
      quote: {
        amount_usd: number;
        amount_atomic: string;
        asset: string;
        network: string;
        verified_on: string;
        snapshot_generated_at: string;
      };
      notes: string[];
    };

    expect(body.question).toBe("what does this request cost");
    // The quote names the request it priced — the row's own URL and method, not the ones typed.
    expect(body.request.host).toBe(row.host);
    expect(body.request.resource).toBe(row.resource);
    expect(body.request.method).toBe(row.method);
    expect(body.request.category).toBe(row.category);

    // Every number is the snapshot's, converted once; nothing here was typed into the route.
    expect(body.quote.amount_usd).toBe(row.priceUsd);
    expect(body.quote.amount_atomic).toBe(BigInt(Math.round(row.priceUsd * 1_000_000)).toString());
    expect(body.quote.asset).toBe("USDC");
    expect(body.quote.network).toBe("eip155:84532");
    expect(body.quote.verified_on).toBe(row.lastVerifiedOn);
    expect(body.quote.snapshot_generated_at).toBe(SNAPSHOT.generatedAt);
    expect(body.notes.some((note) => note.includes("not a request-time probe"))).toBe(true);

    // Free means free: no payment request, no settlement, no receipt body.
    expect(res.headers.get("payment-required")).toBeNull();
    expect(client.settle).not.toHaveBeenCalled();
    expect(body).not.toHaveProperty("price_paid");
    expect(body).not.toHaveProperty("receipt");
  });

  it("refuses a method the snapshot did not price, and lists the ones it did", async () => {
    const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient(false) });
    const resource = new URL(row.resource).pathname;
    const wrong = row.method === "GET" ? "POST" : "GET";
    const res = await app.request(
      `/v1/intel402/cost?host=${encodeURIComponent(row.host)}` +
        `&resource=${encodeURIComponent(resource)}&method=${wrong}`,
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as { field: string; available_methods: string[] };
    expect(body.field).toBe("method");
    expect(body.available_methods).toContain(row.method);
  });

  it("answers 400 when the request is not named", async () => {
    const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient(false) });
    const missing = await app.request(`/v1/intel402/cost?host=${encodeURIComponent(row.host)}`);
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { field: string }).field).toBe("resource");

    const mixed = await app.request(
      `/v1/intel402/cost?host=${encodeURIComponent(row.host)}&resource=https%3A%2F%2Fother.example%2Ffetch`,
    );
    expect(mixed.status).toBe(400);
    expect(((await mixed.json()) as { field: string }).field).toBe("resource");
  });
});

/**
 * **The free quote is what fills the demand log (#696).**
 *
 * The missing-API list is built from `events.demand_host`, and until now only the paid `/seller` route wrote it — so the log was null on almost every row. A
 * stranger deciding whether to buy reaches the free quote first, and a quote asked of a host the snapshot does not list is the same lead the paid route captured.
 *
 * Three properties, each of which fails silently if it regresses: the uncovered host writes exactly one row naming only the host, a covered host writes nothing
 * (writing it would describe the catalogue rather than the gap), and an events write that fails is invisible to the buyer.
 */
describe("the quote records demand for an uncovered host (#696)", () => {
  const row = SNAPSHOT.rows[0];
  if (!row) throw new Error("the directory snapshot has no rows");

  const TELEMETRY_ENV = {
    ...baseEnv,
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-key",
  };

  /** Capture the row `recordEvent` POSTs, without reaching Supabase. `failing` makes the write itself fail. */
  async function captureEvents(
    run: () => Promise<void>,
    options: { failing?: boolean } = {},
  ): Promise<Array<Record<string, unknown>>> {
    const posts: Array<Record<string, unknown>> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      posts.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      if (options.failing) throw new Error("supabase unreachable");
      return new Response("{}", { status: 201 });
    }) as typeof fetch;
    try {
      await run();
      /** `recordEvent` is fire-and-forget; the write is scheduled before the response leaves, but let its microtask settle. */
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      globalThis.fetch = realFetch;
    }
    return posts;
  }

  function quoteApp() {
    return createApp(TELEMETRY_ENV, { facilitatorClient: mockFacilitatorClient(false) });
  }

  const coveredQuotePath = (): string =>
    `/v1/intel402/cost?host=${encodeURIComponent(row.host)}` +
    `&resource=${encodeURIComponent(new URL(row.resource).pathname)}` +
    `&method=${encodeURIComponent(row.method)}`;

  it("writes exactly one demand row naming the uncovered host, and nothing about the caller", async () => {
    const posts = await captureEvents(async () => {
      const res = await quoteApp().request(
        "/v1/intel402/cost?host=uncovered.example&resource=%2Fv1%2Fweather",
        {},
        TELEMETRY_ENV as never,
      );
      expect(res.status).toBe(404);
      const body = (await res.json()) as { error: string; field: string };
      expect(body.error).toBe("not_in_snapshot");
      expect(body.field).toBe("resource");
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.demand_host).toBe("uncovered.example");
    expect(posts[0]!.tool).toBe("intel402.cost.quote");
    expect(posts[0]!.decision).toBe("not_in_snapshot");
    expect(posts[0]!.network).toBe("eip155:84532");
    /** No signed label was sent, which is `unknown-agent` — not a claim that the caller was external. */
    expect(posts[0]!.source).toBe("unknown-agent");
    /** The row names the host and the request, never the person: no IP, user agent or email. */
    for (const never of ["ip", "user_agent", "email"]) expect(posts[0]![never]).toBeUndefined();
  });

  it("writes exactly one row under the free-preview flag, not a middleware duplicate", async () => {
    /** The flag is on in production today, and the free middleware wraps this route; one quote must still be one row. */
    const posts = await captureEvents(async () => {
      const app = createApp({ ...TELEMETRY_ENV, INTEL402_FREE_MODE: "1" }, { facilitatorClient: mockFacilitatorClient(false) });
      const res = await app.request(
        "/v1/intel402/cost?host=uncovered.example&resource=%2Fv1%2Fweather",
        {},
        TELEMETRY_ENV as never,
      );
      expect(res.status).toBe(404);
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.demand_host).toBe("uncovered.example");
    expect(posts[0]!.tool).toBe("intel402.cost.quote");
  });

  it("writes nothing when the host is in the snapshot", async () => {
    const posts = await captureEvents(async () => {
      const res = await quoteApp().request(coveredQuotePath(), {}, TELEMETRY_ENV as never);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { quote: { amount_usd: number } }).quote.amount_usd).toBe(row.priceUsd);
    });
    expect(posts).toHaveLength(0);
  });

  it("writes nothing for a covered host whose resource or method is unpriced", async () => {
    const posts = await captureEvents(async () => {
      /** A resource the snapshot never priced on a host it does list: a coverage gap in the request, not a demand lead. */
      const unpriced = await quoteApp().request(
        `/v1/intel402/cost?host=${encodeURIComponent(row.host)}&resource=%2Fnever-priced`,
        {},
        TELEMETRY_ENV as never,
      );
      expect(unpriced.status).toBe(404);
      expect(((await unpriced.json()) as { error: string }).error).toBe("not_in_snapshot");

      const wrong = row.method === "GET" ? "POST" : "GET";
      const mismatch = await quoteApp().request(
        `/v1/intel402/cost?host=${encodeURIComponent(row.host)}` +
          `&resource=${encodeURIComponent(new URL(row.resource).pathname)}&method=${wrong}`,
        {},
        TELEMETRY_ENV as never,
      );
      expect(mismatch.status).toBe(404);
    });
    expect(posts).toHaveLength(0);
  });

  it("still returns the quote and the same refusal when the events write fails", async () => {
    const posts = await captureEvents(
      async () => {
        /** The covered quote is the response a buyer must still receive. */
        const quote = await quoteApp().request(coveredQuotePath(), {}, TELEMETRY_ENV as never);
        expect(quote.status).toBe(200);
        expect(((await quote.json()) as { quote: { amount_usd: number } }).quote.amount_usd).toBe(row.priceUsd);

        /** And the uncovered refusal keeps its exact error, with the write attempted and failing. */
        const refused = await quoteApp().request(
          "/v1/intel402/cost?host=uncovered.example&resource=%2Fv1%2Fweather",
          {},
          TELEMETRY_ENV as never,
        );
        expect(refused.status).toBe(404);
        expect(((await refused.json()) as { error: string }).error).toBe("not_in_snapshot");
      },
      { failing: true },
    );
    /** The write was attempted once and failed; the buyer never saw it. */
    expect(posts).toHaveLength(1);
    expect(posts[0]!.demand_host).toBe("uncovered.example");
  });
});
