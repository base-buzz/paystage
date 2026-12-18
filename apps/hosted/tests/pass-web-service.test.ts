import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryPassRegistrationStore,
  type PassRegistrationStore,
} from "../src/pass-registration-store.js";
import {
  createPassWebServiceRoutes,
  type PassArtifact,
  type PassArtifactSource,
} from "../src/routes/pass-web-service.js";
import { derivePassAuthenticationToken } from "../src/pass-auth.js";
import { notifyPassUpdated, pushRegistration, unavailablePassPushClient } from "../src/pass-push.js";

/**
 * #719 — Apple's pass web service.
 *
 * The contract is the **status code**, not a body shape, so each test names the code Wallet branches
 * on and why. A wrong code here is a re-registration loop or a re-download on every wake.
 */

const SECRET = "test-pass-auth-secret";
const PASS_TYPE = "pass.app.vouchguard";
const SERIAL = "vch_0123456789abcdefghij_KL";
const OTHER_SERIAL = "vch_0123456789abcdefghij_ZZ";
const DEVICE = "device-library-identifier-1";
const BASE = "https://api.paystage.test";

async function tokenFor(serial = SERIAL, passType = PASS_TYPE): Promise<string> {
  return derivePassAuthenticationToken(SECRET, passType, serial);
}

function artifactOf(bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]), lastModified = "2026-12-05T09:00:00.000Z"): PassArtifact {
  return { bytes, lastModified };
}

function appWith(overrides: {
  store?: PassRegistrationStore | undefined;
  secret?: string | undefined;
  artifacts?: PassArtifactSource;
  now?: () => Date;
} = {}) {
  return createPassWebServiceRoutes({
    store: "store" in overrides ? overrides.store : createMemoryPassRegistrationStore(),
    secret: "secret" in overrides ? overrides.secret : SECRET,
    ...(overrides.artifacts === undefined ? {} : { artifacts: overrides.artifacts }),
    ...(overrides.now === undefined ? {} : { now: overrides.now }),
  });
}

async function register(
  app: ReturnType<typeof appWith>,
  body: Record<string, unknown> = { deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL, pushToken: "apns-token-1" },
  authorization?: string,
) {
  return app.request(`${BASE}/v1/passes/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization === undefined ? { authorization: `ApplePass ${await tokenFor(String(body.serialNumber ?? SERIAL), String(body.passTypeIdentifier ?? PASS_TYPE))}` } : { authorization }),
    },
    body: JSON.stringify(body),
  });
}

describe("POST /v1/passes/register", () => {
  it("answers 201 for a new registration and 200 for the same one re-registered", async () => {
    const app = appWith();
    const first = await register(app);
    expect(first.status).toBe(201);
    expect(first.headers.get("cache-control")).toBe("no-store, max-age=0");

    const second = await register(app);
    expect(second.status).toBe(200);
  });

  it("refreshes the push token on re-registration instead of adding a second row", async () => {
    const store = createMemoryPassRegistrationStore();
    const app = appWith({ store });
    await register(app);
    await register(app, { deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL, pushToken: "apns-token-2" });
    const rows = await store.list(DEVICE, PASS_TYPE);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.pushToken).toBe("apns-token-2");
  });

  it("answers 401 for a token minted for another pass", async () => {
    const app = appWith();
    const otherPassToken = await tokenFor(OTHER_SERIAL);
    const res = await register(app, undefined, `ApplePass ${otherPassToken}`);
    expect(res.status).toBe(401);
  });

  it("answers 401 when the Authorization header is absent", async () => {
    const app = appWith();
    const res = await app.request(`${BASE}/v1/passes/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL, pushToken: "apns-token-1" }),
    });
    expect(res.status).toBe(401);
  });

  it("answers 400 naming the missing field, and never echoes the push token", async () => {
    const app = appWith();
    const body = { deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL };
    const res = await app.request(`${BASE}/v1/passes/register`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `ApplePass ${await tokenFor()}`,
      },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain("pushToken");
    expect(text).not.toContain("apns-token");
  });

  it("answers 503 when the deployment has no store or no auth secret", async () => {
    const noStore = appWith({ store: undefined });
    expect((await register(noStore)).status).toBe(503);
    const noSecret = appWith({ secret: undefined });
    expect((await register(noSecret)).status).toBe(503);
  });
});

describe("DELETE /v1/passes/register", () => {
  it("answers 200, removes the row, and answers 200 again for a repeat delete", async () => {
    const store = createMemoryPassRegistrationStore();
    const app = appWith({ store });
    await register(app);

    const params = new URLSearchParams({
      deviceLibraryIdentifier: DEVICE,
      passTypeIdentifier: PASS_TYPE,
      serialNumber: SERIAL,
    });
    const first = await app.request(`${BASE}/v1/passes/register?${params.toString()}`, {
      method: "DELETE",
      headers: { authorization: `ApplePass ${await tokenFor()}` },
    });
    expect(first.status).toBe(200);
    expect(await store.get({ deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL })).toBeNull();

    const second = await app.request(`${BASE}/v1/passes/register?${params.toString()}`, {
      method: "DELETE",
      headers: { authorization: `ApplePass ${await tokenFor()}` },
    });
    expect(second.status).toBe(200);
  });

  it("answers 401 with a token for another serial", async () => {
    const app = appWith();
    const params = new URLSearchParams({
      deviceLibraryIdentifier: DEVICE,
      passTypeIdentifier: PASS_TYPE,
      serialNumber: SERIAL,
    });
    const res = await app.request(`${BASE}/v1/passes/register?${params.toString()}`, {
      method: "DELETE",
      headers: { authorization: `ApplePass ${await tokenFor(OTHER_SERIAL)}` },
    });
    expect(res.status).toBe(401);
  });
});

describe("GET /v1/passes/:passTypeId/:serial", () => {
  it("answers 200 with the pass and Last-Modified", async () => {
    const app = appWith({ artifacts: { get: () => artifactOf() } });
    const res = await app.request(`${BASE}/v1/passes/${PASS_TYPE}/${SERIAL}`, {
      headers: { authorization: `ApplePass ${await tokenFor()}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/vnd.apple.pkpass");
    expect(res.headers.get("last-modified")).toBe(new Date("2026-12-05T09:00:00.000Z").toUTCString());
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
  });

  it("records one passes_used conversion for the served pass (#1008)", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const pending: Promise<unknown>[] = [];
    const app = appWith({
      artifacts: { get: () => artifactOf() },
      now: () => new Date("2026-12-12T09:30:00.000Z"),
    });
    try {
      const res = await app.request(
        `${BASE}/v1/passes/${PASS_TYPE}/${SERIAL}`,
        { headers: { authorization: `ApplePass ${await tokenFor()}` } },
        { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-service-key" },
        { waitUntil: (promise: Promise<unknown>) => pending.push(promise) } as unknown as ExecutionContext,
      );
      expect(res.status).toBe(200);
      await Promise.all(pending);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://example.supabase.co/rest/v1/events");
      const row = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(row).toMatchObject({
        source: "property-conversion",
        tool: "passes_used",
        decision: "conversion",
        referrer: "vouchguard.app",
        amount_usdc: 1,
        request_id: `pass:${SERIAL}`,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("answers 204 with Last-Modified when If-Modified-Since is at or after the pass's tag", async () => {
    const app = appWith({ artifacts: { get: () => artifactOf() } });
    const res = await app.request(`${BASE}/v1/passes/${PASS_TYPE}/${SERIAL}`, {
      headers: {
        authorization: `ApplePass ${await tokenFor()}`,
        "if-modified-since": new Date("2026-12-05T09:00:00.000Z").toUTCString(),
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("last-modified")).toBe(new Date("2026-12-05T09:00:00.000Z").toUTCString());
  });

  it("answers 200 when If-Modified-Since predates the pass's tag", async () => {
    const app = appWith({ artifacts: { get: () => artifactOf() } });
    const res = await app.request(`${BASE}/v1/passes/${PASS_TYPE}/${SERIAL}`, {
      headers: {
        authorization: `ApplePass ${await tokenFor()}`,
        "if-modified-since": new Date("2026-12-04T09:00:00.000Z").toUTCString(),
      },
    });
    expect(res.status).toBe(200);
  });

  it("answers 404 when no signed pass exists for the serial", async () => {
    const app = appWith({ artifacts: { get: () => null } });
    const res = await app.request(`${BASE}/v1/passes/${PASS_TYPE}/${SERIAL}`, {
      headers: { authorization: `ApplePass ${await tokenFor()}` },
    });
    expect(res.status).toBe(404);
  });

  it("counts nothing when no signed pass exists, so a retried 404 cannot inflate passes_used (#1008)", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const app = appWith({ artifacts: { get: () => null } });
    try {
      const res = await app.request(
        `${BASE}/v1/passes/${PASS_TYPE}/${SERIAL}`,
        { headers: { authorization: `ApplePass ${await tokenFor()}` } },
        { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "test-service-key" },
        { waitUntil: () => {} } as unknown as ExecutionContext,
      );
      expect(res.status).toBe(404);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("answers 401 for a token minted for another pass", async () => {
    const app = appWith({ artifacts: { get: () => artifactOf() } });
    const res = await app.request(`${BASE}/v1/passes/${PASS_TYPE}/${SERIAL}`, {
      headers: { authorization: `ApplePass ${await tokenFor(OTHER_SERIAL)}` },
    });
    expect(res.status).toBe(401);
  });
});

describe("GET /v1/passes", () => {
  async function listed(app: ReturnType<typeof appWith>, extra = "") {
    return app.request(`${BASE}/v1/passes?deviceLibraryIdentifier=${DEVICE}&passTypeIdentifier=${PASS_TYPE}${extra}`, {
      headers: { authorization: `ApplePass ${await tokenFor()}` },
    });
  }

  it("answers 200 with lastUpdated and the serial numbers", async () => {
    const app = appWith();
    await register(app);
    const res = await listed(app);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { lastUpdated: string; serialNumbers: string[] };
    expect(body.serialNumbers).toEqual([SERIAL]);
    expect(Number.isFinite(Date.parse(body.lastUpdated))).toBe(true);
  });

  it("answers 204 when passesUpdatedSince is at or after every tag", async () => {
    const app = appWith();
    await register(app);
    const first = await listed(app);
    const { lastUpdated } = (await first.json()) as { lastUpdated: string };
    const res = await listed(app, `&passesUpdatedSince=${encodeURIComponent(lastUpdated)}`);
    expect(res.status).toBe(204);
  });

  it("answers 401 when the device has no registration to authenticate against", async () => {
    // With no rows there is nothing to match the per-pass token to, so the list cannot claim the
    // caller owns this pass type. 401 is the honest code; Apple's 204 is for "registered, no change".
    const app = appWith();
    const res = await app.request(`${BASE}/v1/passes?deviceLibraryIdentifier=${DEVICE}&passTypeIdentifier=${PASS_TYPE}`, {
      headers: { authorization: `ApplePass ${await tokenFor()}` },
    });
    expect(res.status).toBe(401);
  });

  it("answers 401 for a token minted for a pass this device has not registered", async () => {
    const app = appWith();
    await register(app);
    const res = await app.request(`${BASE}/v1/passes?deviceLibraryIdentifier=${DEVICE}&passTypeIdentifier=${PASS_TYPE}`, {
      headers: { authorization: `ApplePass ${await tokenFor(OTHER_SERIAL)}` },
    });
    expect(res.status).toBe(401);
  });

  it("answers 400 when the device or pass type is missing", async () => {
    const app = appWith();
    await register(app);
    const res = await app.request(`${BASE}/v1/passes?deviceLibraryIdentifier=${DEVICE}`, {
      headers: { authorization: `ApplePass ${await tokenFor()}` },
    });
    expect(res.status).toBe(400);
  });
});

describe("the registration store round-trips", () => {
  it("registers, reads, lists, retags and unregisters one row", async () => {
    const store = createMemoryPassRegistrationStore();
    const registration = {
      deviceLibraryIdentifier: DEVICE,
      pushToken: "apns-token-1",
      passTypeIdentifier: PASS_TYPE,
      serialNumber: SERIAL,
      updatedTag: "2026-12-05T09:00:00.000Z",
      updatedAt: "2026-12-05T09:00:00.000Z",
    };
    expect(await store.register(registration)).toBe("created");
    expect(await store.get({ deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL })).toEqual(registration);
    expect(await store.list(DEVICE, PASS_TYPE)).toEqual([registration]);
    expect(await store.listForPass(PASS_TYPE, SERIAL)).toEqual([registration]);

    expect(await store.register({ ...registration, pushToken: "apns-token-2" })).toBe("existing");
    expect((await store.get({ deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL }))?.pushToken).toBe("apns-token-2");

    expect(await store.markUpdated(PASS_TYPE, SERIAL, "2026-12-05T10:00:00.000Z")).toBe(1);
    expect((await store.listForPass(PASS_TYPE, SERIAL))[0]?.updatedTag).toBe("2026-12-05T10:00:00.000Z");

    expect(await store.unregister({ deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL })).toBe(true);
    expect(await store.unregister({ deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL })).toBe(false);
  });
});

describe("push is a boundary, not a fabricated success", () => {
  it("returns push_unavailable and moves the updated tag anyway", async () => {
    const store = createMemoryPassRegistrationStore([
      {
        deviceLibraryIdentifier: DEVICE,
        pushToken: "apns-token-1",
        passTypeIdentifier: PASS_TYPE,
        serialNumber: SERIAL,
        updatedTag: "2026-12-05T09:00:00.000Z",
        updatedAt: "2026-12-05T09:00:00.000Z",
      },
    ]);
    const result = await notifyPassUpdated(store, unavailablePassPushClient("no APNs key in this container"), PASS_TYPE, SERIAL, "2026-12-05T10:00:00.000Z");
    expect(result.registrations).toBe(1);
    expect(result.delivered).toBe(false);
    expect(result.pushes).toEqual([
      { ok: false, deviceToken: "apns-token-1", reason: "push_unavailable", detail: "no APNs key in this container" },
    ]);
    // The tag moved, so the phone finds the change on its next fetch even though nobody pushed it.
    expect((await store.listForPass(PASS_TYPE, SERIAL))[0]?.updatedTag).toBe("2026-12-05T10:00:00.000Z");
  });

  it("pushes one known registration through the same boundary", async () => {
    const result = await pushRegistration(unavailablePassPushClient(), {
      deviceLibraryIdentifier: DEVICE,
      pushToken: "apns-token-1",
      passTypeIdentifier: PASS_TYPE,
      serialNumber: SERIAL,
      updatedTag: "2026-12-05T09:00:00.000Z",
      updatedAt: "2026-12-05T09:00:00.000Z",
    });
    expect(result).toMatchObject({ ok: false, reason: "push_unavailable" });
  });
});
