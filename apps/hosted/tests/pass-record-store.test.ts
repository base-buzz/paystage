import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryPassRecordStore, supabasePassRecordStore } from "../src/pass-record-store.js";

/**
 * The pass-record read (#1038) is where the per-pass token and the revocation signal enter the web service.
 *
 * Two properties matter: the select names only `id, authentication_token, revoked_at` (no owner, no limits)
 * and the service-role key is the only credential used; and a store that has no bindings is `undefined`, so
 * the route answers 503 instead of authenticating against an in-memory table production never has.
 */

const ENV = { SUPABASE_URL: "https://project.supabase.test", SUPABASE_SERVICE_ROLE_KEY: "service-role-key" };

afterEach(() => vi.unstubAllGlobals());

describe("supabasePassRecordStore", () => {
  it("is undefined without both bindings", () => {
    expect(supabasePassRecordStore({})).toBeUndefined();
    expect(supabasePassRecordStore({ SUPABASE_URL: ENV.SUPABASE_URL })).toBeUndefined();
    expect(supabasePassRecordStore({ SUPABASE_SERVICE_ROLE_KEY: ENV.SUPABASE_SERVICE_ROLE_KEY })).toBeUndefined();
  });

  it("reads one row by id and never selects owner or limits", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json([{ id: "serial-1", authentication_token: "a".repeat(64), revoked_at: null }]),
    );
    vi.stubGlobal("fetch", fetchMock);

    const store = supabasePassRecordStore(ENV)!;
    await expect(store.get("serial-1")).resolves.toEqual({
      serialNumber: "serial-1",
      authenticationToken: "a".repeat(64),
      revokedAt: null,
    });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/rest/v1/vouchguard_passes");
    const select = parsed.searchParams.get("select") ?? "";
    expect(select).toBe("id,authentication_token,revoked_at");
    expect(select).not.toMatch(/owner|payees|email/);
    expect(parsed.searchParams.get("id")).toBe("eq.serial-1");
    expect((init.headers as Record<string, string>).apikey).toBe(ENV.SUPABASE_SERVICE_ROLE_KEY);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${ENV.SUPABASE_SERVICE_ROLE_KEY}`);
  });

  it("returns null for a serial with no row and keeps a null token null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
    await expect(supabasePassRecordStore(ENV)!.get("missing")).resolves.toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json([{ id: "serial-1", authentication_token: null, revoked_at: "2026-12-14T00:00:00.000Z" }])),
    );
    await expect(supabasePassRecordStore(ENV)!.get("serial-1")).resolves.toEqual({
      serialNumber: "serial-1",
      authenticationToken: null,
      revokedAt: "2026-12-14T00:00:00.000Z",
    });
  });

  it("throws on an upstream failure or a non-array body, so the route answers 503", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 503 })));
    await expect(supabasePassRecordStore(ENV)!.get("serial-1")).rejects.toThrow(/HTTP 503/);

    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "not an array" })));
    await expect(supabasePassRecordStore(ENV)!.get("serial-1")).rejects.toThrow(/non-array/);
  });
});

describe("createMemoryPassRecordStore", () => {
  it("round-trips the credential and returns copies", async () => {
    const store = createMemoryPassRecordStore([{ serialNumber: "serial-1", authenticationToken: "a".repeat(64), revokedAt: null }]);
    const first = await store.get("serial-1");
    expect(first?.authenticationToken).toBe("a".repeat(64));
    if (first) first.revokedAt = "2026-12-14T00:00:00.000Z";
    expect((await store.get("serial-1"))?.revokedAt).toBeNull();
    await expect(store.get("missing")).resolves.toBeNull();
  });
});
