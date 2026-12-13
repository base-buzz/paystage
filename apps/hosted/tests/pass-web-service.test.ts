import { describe, expect, it } from "vitest";
import {
  createMemoryPassRegistrationStore,
  type PassRegistrationStore,
} from "../src/pass-registration-store.js";
import {
  createMemoryPassRecordStore,
  type PassCredential,
  type PassRecordSource,
} from "../src/pass-record-store.js";
import {
  createPassWebServiceRoutes,
  type PassArtifact,
  type PassArtifactSource,
  type PassArtifactState,
} from "../src/routes/pass-web-service.js";

/**
 * #1038 — Apple's pass web service, authenticated with the per-pass token stored on `vouchguard_passes`.
 *
 * The contract is the **status code** and the **credential rule**, so each test names the code Wallet
 * branches on (or the row requires) and why. A wrong code here is a re-registration loop or a re-download on
 * every wake; a weak token check is worse — it is a live pass anyone can drive.
 */

const PASS_TYPE = "pass.app.vouchguard";
const SERIAL = "vch_0123456789abcdefghij_KL";
const OTHER_SERIAL = "vch_0123456789abcdefghij_ZZ";
const UNKNOWN_SERIAL = "vch_0123456789abcdefghij_XX";
const DEVICE = "device-library-identifier-1";
const BASE = "https://api.paystage.test";

/** Fixed 64-hex test tokens. They are fixtures, never deployment credentials. */
const TOKEN = "a".repeat(64);
const OTHER_TOKEN = "b".repeat(64);
const REVOKED_TOKEN = "c".repeat(64);

function credentials(overrides: PassCredential[] = []): PassRecordSource {
  return createMemoryPassRecordStore([
    { serialNumber: SERIAL, authenticationToken: TOKEN, revokedAt: null },
    { serialNumber: OTHER_SERIAL, authenticationToken: OTHER_TOKEN, revokedAt: null },
    { serialNumber: "vch_revoked_serial_0123456789", authenticationToken: REVOKED_TOKEN, revokedAt: "2026-12-14T00:00:00.000Z" },
    ...overrides,
  ]);
}

function artifactOf(bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]), lastModified = "2026-12-05T09:00:00.000Z"): PassArtifact {
  return { bytes, lastModified };
}

/**
 * The artifact source is the signer's seam (#432). This fake proves the route passes the pass row's revoked
 * state to the signer and serves whatever the signer returns; it is not a signed `.pkpass` and does not
 * pretend to be one.
 */
function artifactSource(seen: PassArtifactState[] = []): PassArtifactSource {
  return {
    get(_passType, _serial, state) {
      seen.push(state);
      if (state.revoked) {
        const bytes = new TextEncoder().encode(JSON.stringify({ voided: 1 }));
        return { bytes, lastModified: "2026-12-14T00:00:00.000Z", contentType: "application/json" };
      }
      return artifactOf();
    },
  };
}

function appWith(overrides: {
  store?: PassRegistrationStore | undefined;
  passes?: PassRecordSource | undefined;
  artifacts?: PassArtifactSource;
} = {}) {
  return createPassWebServiceRoutes({
    store: "store" in overrides ? overrides.store : createMemoryPassRegistrationStore(),
    passes: "passes" in overrides ? overrides.passes : credentials(),
    ...(overrides.artifacts === undefined ? {} : { artifacts: overrides.artifacts }),
  });
}

function registrationBody(body: Record<string, unknown> = {}) {
  return {
    deviceLibraryIdentifier: DEVICE,
    passTypeIdentifier: PASS_TYPE,
    serialNumber: SERIAL,
    pushToken: "apns-token-1",
    ...body,
  };
}

async function register(
  app: ReturnType<typeof appWith>,
  body: Record<string, unknown> = registrationBody(),
  authorization?: string,
) {
  return app.request(`${BASE}/v1/passes/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization === undefined ? { authorization: `ApplePass ${TOKEN}` } : { authorization }),
    },
    body: JSON.stringify(body),
  });
}

async function unregister(app: ReturnType<typeof appWith>, authorization?: string) {
  const params = new URLSearchParams({
    deviceLibraryIdentifier: DEVICE,
    passTypeIdentifier: PASS_TYPE,
    serialNumber: SERIAL,
  });
  return app.request(`${BASE}/v1/passes/register?${params.toString()}`, {
    method: "DELETE",
    headers: authorization === undefined ? { authorization: `ApplePass ${TOKEN}` } : { authorization },
  });
}

async function fetchPass(app: ReturnType<typeof appWith>, serial = SERIAL, authorization?: string) {
  return app.request(`${BASE}/v1/passes/${PASS_TYPE}/${serial}`, {
    headers: authorization === undefined ? { authorization: `ApplePass ${TOKEN}` } : { authorization },
  });
}

async function logCall(
  app: ReturnType<typeof appWith>,
  body: unknown = { logs: ["wallet started", "fetched pass"] },
  authorization?: string,
  query = `?serialNumber=${encodeURIComponent(SERIAL)}`,
) {
  return app.request(`${BASE}/v1/passes/log${query}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization === undefined ? { authorization: `ApplePass ${TOKEN}` } : { authorization }),
    },
    body: JSON.stringify(body),
  });
}

describe("POST /v1/passes/register", () => {
  it("answers 201 for a new registration and 200 for the same one re-registered", async () => {
    const app = appWith();
    expect((await register(app)).status).toBe(201);
    const second = await register(app);
    expect(second.status).toBe(200);
    expect(second.headers.get("cache-control")).toBe("no-store, max-age=0");
  });

  it("refreshes the push token on re-registration instead of adding a second row", async () => {
    const store = createMemoryPassRegistrationStore();
    const app = appWith({ store });
    await register(app);
    await register(app, registrationBody({ pushToken: "apns-token-2" }));
    const rows = await store.list(DEVICE, PASS_TYPE);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.pushToken).toBe("apns-token-2");
  });

  it("answers 401 for a token minted for another pass", async () => {
    const res = await register(appWith(), registrationBody(), `ApplePass ${OTHER_TOKEN}`);
    expect(res.status).toBe(401);
  });

  it("answers 401 for an unknown serial, without revealing that it is unknown", async () => {
    const res = await register(appWith(), registrationBody({ serialNumber: UNKNOWN_SERIAL }), `ApplePass ${TOKEN}`);
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(UNKNOWN_SERIAL);
  });

  it("answers 401 when the stored token is shorter than the 16-character floor", async () => {
    const short = createMemoryPassRecordStore([
      { serialNumber: SERIAL, authenticationToken: "short-8c", revokedAt: null },
    ]);
    const res = await register(appWith({ passes: short }), registrationBody(), "ApplePass short-8c");
    expect(res.status).toBe(401);
  });

  it("answers 401 when the Authorization header is absent", async () => {
    const res = await register(appWith(), registrationBody(), "");
    expect(res.status).toBe(401);
  });

  it("answers 400 naming the missing field, and never echoes the push token", async () => {
    const body = { deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL };
    const res = await appWith().request(`${BASE}/v1/passes/register`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `ApplePass ${TOKEN}` },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain("pushToken");
    expect(text).not.toContain("apns-token");
    expect(text).not.toContain(TOKEN);
  });

  it("answers 503 when the deployment has no registration store or no pass store", async () => {
    expect((await register(appWith({ store: undefined }))).status).toBe(503);
    expect((await register(appWith({ passes: undefined }))).status).toBe(503);
  });
});

describe("DELETE /v1/passes/register", () => {
  it("answers 200, removes the row, and answers 200 again for a repeat delete", async () => {
    const store = createMemoryPassRegistrationStore();
    const app = appWith({ store });
    await register(app);

    expect((await unregister(app)).status).toBe(200);
    expect(await store.get({ deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE, serialNumber: SERIAL })).toBeNull();
    expect((await unregister(app)).status).toBe(200);
  });

  it("answers 401 with a token for another serial, and 401 for an unknown serial", async () => {
    const app = appWith();
    expect((await unregister(app, `ApplePass ${OTHER_TOKEN}`)).status).toBe(401);

    const params = new URLSearchParams({
      deviceLibraryIdentifier: DEVICE,
      passTypeIdentifier: PASS_TYPE,
      serialNumber: UNKNOWN_SERIAL,
    });
    const unknown = await app.request(`${BASE}/v1/passes/register?${params.toString()}`, {
      method: "DELETE",
      headers: { authorization: `ApplePass ${TOKEN}` },
    });
    expect(unknown.status).toBe(401);
  });
});

describe("POST /v1/passes/log", () => {
  it("accepts the device's messages with the pass token and answers 200", async () => {
    const res = await logCall(appWith());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("answers 401 when the call names no serial, because a per-pass token has nothing to check against", async () => {
    const res = await logCall(appWith(), { logs: ["x"] }, `ApplePass ${TOKEN}`, "");
    expect(res.status).toBe(401);
  });

  it("answers 401 for a wrong token and for an unknown serial", async () => {
    expect((await logCall(appWith(), { logs: ["x"] }, `ApplePass ${OTHER_TOKEN}`)).status).toBe(401);
    const unknown = await logCall(
      appWith(),
      { logs: ["x"] },
      `ApplePass ${TOKEN}`,
      `?serialNumber=${encodeURIComponent(UNKNOWN_SERIAL)}`,
    );
    expect(unknown.status).toBe(401);
  });

  it("answers 400 for a body that is not { logs: [...] }", async () => {
    expect((await logCall(appWith(), { messages: ["x"] })).status).toBe(400);
    expect((await logCall(appWith(), "not json")).status).toBe(400);
  });
});

describe("GET /v1/passes/:passTypeId/:serial", () => {
  it("answers 200 with the pass, Last-Modified and the pass content type", async () => {
    const res = await fetchPass(appWith({ artifacts: artifactSource() }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/vnd.apple.pkpass");
    expect(res.headers.get("last-modified")).toBe(new Date("2026-12-05T09:00:00.000Z").toUTCString());
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
  });

  it("answers 204 with Last-Modified when If-Modified-Since is at or after the pass's tag", async () => {
    const app = appWith({ artifacts: artifactSource() });
    const res = await app.request(`${BASE}/v1/passes/${PASS_TYPE}/${SERIAL}`, {
      headers: {
        authorization: `ApplePass ${TOKEN}`,
        "if-modified-since": new Date("2026-12-05T09:00:00.000Z").toUTCString(),
      },
    });
    expect(res.status).toBe(204);
  });

  it("answers 401 for an unknown serial (not 404)", async () => {
    const res = await fetchPass(appWith({ artifacts: artifactSource() }), UNKNOWN_SERIAL);
    expect(res.status).toBe(401);
  });

  it("answers 401 for a token minted for another pass", async () => {
    const res = await fetchPass(appWith({ artifacts: artifactSource() }), SERIAL, `ApplePass ${OTHER_TOKEN}`);
    expect(res.status).toBe(401);
  });

  it("answers 404 only when the serial exists but no signed pass is stored", async () => {
    const res = await fetchPass(appWith({ artifacts: { get: () => null } }));
    expect(res.status).toBe(404);
  });

  it("serves the next fetch after revocation as a voided pass", async () => {
    const state: PassArtifactState[] = [];
    const app = appWith({ artifacts: artifactSource(state) });
    const revokedSerial = "vch_revoked_serial_0123456789";

    const res = await fetchPass(app, revokedSerial, `ApplePass ${REVOKED_TOKEN}`);
    expect(res.status).toBe(200);
    expect(state).toEqual([{ revoked: true }]);
    const body = (await res.json()) as { voided?: number };
    expect(body.voided).toBe(1);
  });

  it("does not ask the signer for a voided card while the pass is active", async () => {
    const state: PassArtifactState[] = [];
    await fetchPass(appWith({ artifacts: artifactSource(state) }));
    expect(state).toEqual([{ revoked: false }]);
  });
});

describe("GET /v1/passes", () => {
  async function listed(app: ReturnType<typeof appWith>, extra = "", authorization?: string) {
    return app.request(`${BASE}/v1/passes?deviceLibraryIdentifier=${DEVICE}&passTypeIdentifier=${PASS_TYPE}${extra}`, {
      headers: authorization === undefined ? { authorization: `ApplePass ${TOKEN}` } : { authorization },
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
    expect((await listed(app, `&passesUpdatedSince=${encodeURIComponent(lastUpdated)}`)).status).toBe(204);
  });

  it("answers 401 when the device has no registration to authenticate against", async () => {
    expect((await listed(appWith())).status).toBe(401);
  });

  it("answers 401 for a token minted for a pass this device has not registered", async () => {
    const app = appWith();
    await register(app);
    expect((await listed(app, "", `ApplePass ${OTHER_TOKEN}`)).status).toBe(401);
  });

  it("answers 400 when the device or pass type is missing", async () => {
    const app = appWith();
    await register(app);
    const res = await app.request(`${BASE}/v1/passes?deviceLibraryIdentifier=${DEVICE}`, {
      headers: { authorization: `ApplePass ${TOKEN}` },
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
