import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const accountLookup = vi.hoisted(() => ({ rowsByHash: new Map<string, unknown>() }));
const registry = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>() }));

function filtersOf(query: string): Map<string, string> {
  const filters = new Map<string, string>();
  for (const [key, value] of new URLSearchParams(query)) {
    if (value.startsWith("eq.")) filters.set(key, decodeURIComponent(value.slice(3)));
  }
  return filters;
}

function matching(filter: string): Record<string, unknown>[] {
  const wanted = filtersOf(filter);
  return [...registry.rows.values()].filter((row) =>
    [...wanted.entries()].every(([key, value]) => String(row[key] ?? "") === value),
  );
}

vi.mock("@/lib/developer-store", () => ({
  getAccountRowByKeyHash: async (hash: string) => ({ ok: true, value: accountLookup.rowsByHash.get(hash) ?? null }),
}));

vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  selectRows: async () => [],
  selectRowsStrict: async (_table: string, query: string) => {
    const [filterPart] = query.split("&order=");
    return { ok: true, rows: matching(filterPart ?? query) };
  },
  upsertRow: async (_table: string, row: Record<string, unknown>) => {
    registry.rows.set(String(row.slug), { ...row });
    return { ...row };
  },
  updateRows: async (_table: string, patch: Record<string, unknown>, filter: string) => {
    const matches = matching(filter);
    if (matches.length === 0) return { ok: false, reason: "not_found", status: 404 };
    const slug = String(matches[0]!.slug);
    const next = { ...matches[0]!, ...patch };
    registry.rows.set(slug, next);
    return { ok: true, row: next };
  },
  deleteRows: async (_table: string, filter: string) => {
    const matches = matching(filter);
    if (matches.length === 0) return { ok: false, reason: "not_found", status: 404 };
    for (const row of matches) registry.rows.delete(String(row.slug));
    return { ok: true, row: matches };
  },
}));

import { hashAppKey, type DeveloperAccountRow } from "@/lib/developer-program";
import { POST as registerPost, GET as listGet } from "@/app/api/mint/register/route";
import { GET as getOne, PATCH as patchOne, DELETE as deleteOne } from "@/app/api/mint/register/[slug]/route";

/**
 * #1636 — mint402's seller key: register/read/update/delete accept `Bearer psk_…`, scope rows
 * to the owning account, and say the key is identity, not payment.
 */

const PAY_TO = "0x1111111111111111111111111111111111111111";
const BODY = {
  serviceName: "Example Data API",
  endpointUrl: "https://api.example.com/v1/price/{symbol}",
  method: "GET",
  price: "0.01",
  networks: ["Base"],
  payTo: PAY_TO,
  description: "Spot prices for one symbol.",
  exampleUrl: "https://api.example.com/v1/price/BTC",
  tags: "finance, crypto",
  responseFormat: "application/json",
};

const KEY_A = "psk_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const KEY_B = "psk_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const ACCOUNT_A: DeveloperAccountRow = {
  id: "a1a1a1a1a1a1a1a1a1a1a1a1",
  owner_address: null,
  property: "mint402.xyz",
  name: "seller-a",
  key_prefix: "psk_aaaaaaaa",
  key_hash: "",
  created_at: "2026-12-18T00:00:00.000Z",
  claimed_at: null,
  rotated_at: null,
  revoked_at: null,
};
const ACCOUNT_B: DeveloperAccountRow = {
  ...ACCOUNT_A,
  id: "b1b1b1b1b1b1b1b1b1b1b1b1",
  name: "seller-b",
  key_prefix: "psk_bbbbbbbb",
};

const sellerCalls: string[] = [];
const originalFetch = globalThis.fetch;

function sellerResponse(): Response {
  const payload = {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: PAY_TO,
        amount: "10000",
        maxTimeoutSeconds: 60,
      },
    ],
  };
  return new Response(JSON.stringify(payload), {
    status: 402,
    headers: {
      "content-type": "application/json",
      "payment-required": Buffer.from(JSON.stringify(payload)).toString("base64"),
    },
  });
}

function stubNetwork() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
        const type = new URL(url).searchParams.get("type");
        return new Response(JSON.stringify({ Answer: type === "A" ? [{ type: 1, data: "93.184.216.34" }] : [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      sellerCalls.push(url);
      return sellerResponse();
    }),
  );
}

function req(url: string, init: RequestInit): Request {
  return new Request(`https://mint402.xyz${url}`, init);
}

function auth(key?: string): Record<string, string> {
  return key ? { authorization: `Bearer ${key}` } : {};
}

beforeAll(async () => {
  accountLookup.rowsByHash.clear();
  accountLookup.rowsByHash.set(await hashAppKey(KEY_A), { ...ACCOUNT_A, key_hash: await hashAppKey(KEY_A) });
  accountLookup.rowsByHash.set(await hashAppKey(KEY_B), { ...ACCOUNT_B, key_hash: await hashAppKey(KEY_B) });
});

beforeEach(() => {
  registry.rows.clear();
  sellerCalls.length = 0;
  stubNetwork();
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
});

describe("#1636 mint402 seller key", () => {
  it("registers under the key account, reads/updates/deletes only its own rows, and says the key is identity, not payment", async () => {
    const created = await registerPost(
      req("/api/mint/register", {
        method: "POST",
        headers: { "content-type": "application/json", ...auth(KEY_A) },
        body: JSON.stringify(BODY),
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      ok: boolean;
      endpoint: { slug: string; account_id: string };
      key: { account_id: string; key_prefix: string; payment: boolean; identity_not_payment: string };
      identity_not_payment: string;
    };
    expect(createdBody.ok).toBe(true);
    expect(createdBody.endpoint.account_id).toBe(ACCOUNT_A.id);
    expect(createdBody.key).toMatchObject({ account_id: ACCOUNT_A.id, key_prefix: "psk_aaaaaaaa", payment: false });
    expect(createdBody.key.identity_not_payment).toMatch(/identity.*not payment/i);
    expect(createdBody.identity_not_payment).toMatch(/identity.*not payment/i);
    const slug = createdBody.endpoint.slug;

    // A second key cannot take over the slug.
    const conflict = await registerPost(
      req("/api/mint/register", {
        method: "POST",
        headers: { "content-type": "application/json", ...auth(KEY_B) },
        body: JSON.stringify(BODY),
      }),
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ reason: "slug_owned" });

    // Read is scoped to the account.
    const listA = await listGet(req("/api/mint/register", { headers: auth(KEY_A) }));
    expect(listA.status).toBe(200);
    expect(await listA.json()).toMatchObject({ count: 1, endpoints: [{ slug, account_id: ACCOUNT_A.id }] });
    const listB = await listGet(req("/api/mint/register", { headers: auth(KEY_B) }));
    expect(listB.status).toBe(200);
    expect(await listB.json()).toMatchObject({ count: 0, endpoints: [] });

    const readA = await getOne(req(`/api/mint/register/${slug}`, { headers: auth(KEY_A) }), {
      params: Promise.resolve({ slug }),
    });
    expect(readA.status).toBe(200);
    const readB = await getOne(req(`/api/mint/register/${slug}`, { headers: auth(KEY_B) }), {
      params: Promise.resolve({ slug }),
    });
    expect(readB.status).toBe(404);

    // Update: another key is 404; the owning key changes the row and re-probes.
    const patchB = await patchOne(
      req(`/api/mint/register/${slug}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", ...auth(KEY_B) },
        body: JSON.stringify({ description: "hijack" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(patchB.status).toBe(404);

    const patchA = await patchOne(
      req(`/api/mint/register/${slug}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", ...auth(KEY_A) },
        body: JSON.stringify({ price: "0.05", description: "Stocks for one symbol." }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    expect(patchA.status).toBe(200);
    const patched = (await patchA.json()) as {
      endpoint: { price_micro_usd: number; description: string; account_id: string };
      key: { identity_not_payment: string };
    };
    expect(patched.endpoint).toMatchObject({
      price_micro_usd: 50_000,
      description: "Stocks for one symbol.",
      account_id: ACCOUNT_A.id,
    });
    expect(patched.key.identity_not_payment).toMatch(/identity.*not payment/i);
    expect(sellerCalls).toHaveLength(2);

    // Delete: another key is 404; the owning key deletes the row.
    const deleteB = await deleteOne(req(`/api/mint/register/${slug}`, { method: "DELETE", headers: auth(KEY_B) }), {
      params: Promise.resolve({ slug }),
    });
    expect(deleteB.status).toBe(404);
    const deleteA = await deleteOne(req(`/api/mint/register/${slug}`, { method: "DELETE", headers: auth(KEY_A) }), {
      params: Promise.resolve({ slug }),
    });
    expect(deleteA.status).toBe(200);
    expect(await deleteA.json()).toMatchObject({ ok: true, deleted: true, slug });
    const after = await getOne(req(`/api/mint/register/${slug}`, { headers: auth(KEY_A) }), {
      params: Promise.resolve({ slug }),
    });
    expect(after.status).toBe(404);
  });

  it("requires a key to read/manage and keeps unowned anonymous rows out of a key's scope", async () => {
    const missing = await listGet(req("/api/mint/register", {}));
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({ error: "missing_key" });

    const bad = await listGet(req("/api/mint/register", { headers: auth("psk_ffffffffffffffffffffffffffffffffffffffffffffffff") }));
    expect(bad.status).toBe(401);
    expect(await bad.json()).toMatchObject({ error: "invalid_api_key" });

    const anonymous = await registerPost(
      req("/api/mint/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(BODY),
      }),
    );
    expect(anonymous.status).toBe(201);
    const anonBody = (await anonymous.json()) as { endpoint: { slug: string; account_id: string | null } };
    expect(anonBody.endpoint.account_id).toBeNull();

    // A key cannot delete a legacy unowned row.
    const cannotDelete = await deleteOne(
      req(`/api/mint/register/${anonBody.endpoint.slug}`, { method: "DELETE", headers: auth(KEY_A) }),
      { params: Promise.resolve({ slug: anonBody.endpoint.slug }) },
    );
    expect(cannotDelete.status).toBe(404);
  });
});
