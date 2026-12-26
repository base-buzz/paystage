import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { parseHandler, parseHostedEndpointInput, type SnapshotLookup } from "@/lib/hosted-endpoints";

/**
 * #2070: `POST /api/hosted` rejected `snapshot:<id>` handlers with the old 400 ("handler must be echo, json, sha256,
 * or fetch:<https url>") even though `runHostedHandler` already served them. The fixture records that old refusal and
 * the snapshot it refers to; these assertions cover the fixed registration path and the paid answer, including that
 * serving the stored snapshot never calls the upstream.
 *
 * Everything below the fixture is exercised through the real route, the real registry file seam and the real
 * Supabase snapshot store; only `fetch` is stubbed, and it throws on any URL that is not the test Supabase host, so
 * an upstream call would fail the test rather than pass silently.
 */

const FIXTURE_PATH = resolve(import.meta.dirname, "fixtures/hosted-snapshot-endpoint.json");
const FIXTURE = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as {
  snapshot_id: string;
  request: { slug: string; price: string; handler: string; payTo: string };
  prior_validator: { status: number; errors: string[] };
  snapshot: { id: string; content_type: string; rows: number; created_at: string; body: string };
  endpoints: Array<Record<string, unknown>>;
};

vi.mock("server-only", () => ({}));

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

const SUPABASE_URL = "https://supabase.test";
const SERVICE_KEY = "test-service-role-key";

type HostedHandler = (
  request: Request,
  context: { params: Promise<{ slug: string }> },
) => Promise<Response>;

let hostedGET: HostedHandler;
let hostedPOST: (request: Request) => Promise<Response>;
let snapshotReadFails = false;
let snapshotRows = new Map<string, Record<string, unknown>>();
let upserted: Array<{ table: string; row: Record<string, unknown> }> = [];
const fetchCalls: string[] = [];

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICE_KEY);
  vi.stubEnv("HOSTED_ENDPOINTS_FILE", FIXTURE_PATH);
  vi.stubEnv("MINT_TAKEDOWNS_FILE", FIXTURE_PATH);

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
      fetchCalls.push(url);
      if (!url.startsWith(`${SUPABASE_URL}/rest/v1/`)) throw new Error(`unexpected upstream fetch: ${url}`);
      const parsed = new URL(url);
      const table = parsed.pathname.split("/").pop() ?? "";
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

      if (table === "mint_snapshots" && method === "GET") {
        if (snapshotReadFails) return new Response("unavailable", { status: 500 });
        const wanted = parsed.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
        const row = snapshotRows.get(wanted);
        if (!row) return Response.json([]);
        if (parsed.searchParams.get("select") === "id") return Response.json([{ id: row.id }]);
        return Response.json([row]);
      }
      if (table === "hosted_endpoints" && method === "POST") {
        const row = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        upserted.push({ table, row });
        return Response.json([{ ...row, created_at: null }]);
      }
      if (table === "events" && method === "POST") return Response.json([{ id: 1 }]);
      if (table === "hosted_endpoint_health") return Response.json([]);
      throw new Error(`unexpected Supabase request: ${method} ${url}`);
    }),
  );

  const hostedRoute = (await import("@/app/api/hosted/route")) as { POST: (request: Request) => Promise<Response> };
  ({ GET: hostedGET } = (await import("@/app/api/hosted/[slug]/route")) as { GET: HostedHandler });
  hostedPOST = hostedRoute.POST;
});

beforeEach(() => {
  snapshotReadFails = false;
  upserted = [];
  fetchCalls.length = 0;
  snapshotRows = new Map([
    [
      FIXTURE.snapshot.id,
      {
        id: FIXTURE.snapshot.id,
        content_type: FIXTURE.snapshot.content_type,
        rows: FIXTURE.snapshot.rows,
        created_at: FIXTURE.snapshot.created_at,
        body_base64: Buffer.from(FIXTURE.snapshot.body, "utf8").toString("base64"),
      },
    ],
  ]);
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function lookup(ids: string[]): (id: string) => SnapshotLookup {
  return (id) => (ids.includes(id) ? "exists" : "missing");
}

describe("#2070 snapshot handlers on POST /api/hosted", () => {
  it("covers the 400 the old validator returned and now accepts the same request when the snapshot exists", async () => {
    expect(FIXTURE.prior_validator).toEqual({
      status: 400,
      errors: ["handler must be echo, json, sha256, or fetch:<https url>"],
    });
    expect(parseHandler(FIXTURE.request.handler)).toEqual({ ok: true, handler: `snapshot:${FIXTURE.snapshot.id}` });

    const parsed = await parseHostedEndpointInput(FIXTURE.request, {
      lookupSnapshot: lookup([FIXTURE.snapshot.id]),
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.row.handler).toBe(`snapshot:${FIXTURE.snapshot.id}`);
    expect(parsed.row.price_micro_usd).toBe(10_000);
  });

  it("rejects a snapshot id that is not in public.mint_snapshots with a 400 naming the table", async () => {
    const parsed = await parseHostedEndpointInput(FIXTURE.request, { lookupSnapshot: lookup([]) });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.status).toBeUndefined();
    expect(parsed.errors).toContain(`snapshot:${FIXTURE.snapshot.id} does not exist in public.mint_snapshots`);
  });

  it("refuses malformed snapshot ids and treats an unreadable snapshot store as 503, not a bad id", async () => {
    const malformed = await parseHostedEndpointInput(
      { ...FIXTURE.request, handler: "snapshot:../not-a-slug" },
      { lookupSnapshot: lookup([FIXTURE.snapshot.id]) },
    );
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.errors.join(" ")).toContain("snapshot: must be followed by an id");

    const unavailable = await parseHostedEndpointInput(FIXTURE.request, {
      lookupSnapshot: async (): Promise<SnapshotLookup> => "unavailable",
    });
    expect(unavailable.ok).toBe(false);
    if (!unavailable.ok) {
      expect(unavailable.status).toBe(503);
      expect(unavailable.errors.join(" ")).toContain("public.mint_snapshots could not be read");
    }
  });

  it("registers a snapshot:<id> handler with 201 when public.mint_snapshots has the id", async () => {
    const response = await hostedPOST(
      new Request("https://mint402.xyz/api/hosted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(FIXTURE.request),
      }),
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as { ok: boolean; endpoint?: { handler?: string } };
    expect(body.ok).toBe(true);
    expect(body.endpoint?.handler).toBe(`snapshot:${FIXTURE.snapshot.id}`);
    expect(upserted.find((entry) => entry.table === "hosted_endpoints")?.row.handler).toBe(
      `snapshot:${FIXTURE.snapshot.id}`,
    );
    expect(
      fetchCalls.some(
        (url) =>
          url.startsWith(`${SUPABASE_URL}/rest/v1/mint_snapshots?id=eq.${FIXTURE.snapshot.id}`) &&
          url.includes("select=id"),
      ),
    ).toBe(true);
  });

  it("answers 400 for an unknown snapshot id and 503 when the snapshot table cannot be read", async () => {
    const unknown = await hostedPOST(
      new Request("https://mint402.xyz/api/hosted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...FIXTURE.request, handler: "snapshot:missing-snapshot" }),
      }),
    );
    expect(unknown.status).toBe(400);
    const unknownBody = (await unknown.json()) as { errors: string[] };
    expect(unknownBody.errors).toContain("snapshot:missing-snapshot does not exist in public.mint_snapshots");
    expect(upserted).toHaveLength(0);

    snapshotReadFails = true;
    const unreadable = await hostedPOST(
      new Request("https://mint402.xyz/api/hosted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(FIXTURE.request),
      }),
    );
    expect(unreadable.status).toBe(503);
    expect(upserted).toHaveLength(0);
  });
});

describe("#2070 a hosted snapshot endpoint answers 402 and serves the stored snapshot after payment", () => {
  it("serves the stored bytes with snapshot headers and never fetches the upstream", async () => {
    const slug = FIXTURE.request.slug;
    const unpaid = await hostedGET(new Request(`https://mint402.xyz/api/hosted/${slug}`), {
      params: Promise.resolve({ slug }),
    });
    expect(unpaid.status).toBe(402);
    expect(unpaid.headers.get("payment-required")).toBeTruthy();
    const challenge = (await unpaid.json()) as { handler: string };
    expect(challenge.handler).toBe(`snapshot:${FIXTURE.snapshot.id}`);

    fetchCalls.length = 0;
    const paid = await hostedGET(
      new Request(`https://mint402.xyz/api/hosted/${slug}`, {
        headers: { "payment-signature": "test-payment-signature" },
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(paid.status).toBe(200);
    expect(paid.headers.get("content-type")).toBe(FIXTURE.snapshot.content_type);
    expect(paid.headers.get("x-snapshot-id")).toBe(FIXTURE.snapshot.id);
    expect(paid.headers.get("payment-response")).toBe("test-payment-response");
    const served = new TextDecoder().decode(new Uint8Array(await paid.arrayBuffer()));
    expect(served).toBe(FIXTURE.snapshot.body);
    expect(fetchCalls.every((url) => url.startsWith(`${SUPABASE_URL}/rest/v1/`))).toBe(true);
  });
});
