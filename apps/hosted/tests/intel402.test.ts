import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";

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
    for (const path of ROUTES) {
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
