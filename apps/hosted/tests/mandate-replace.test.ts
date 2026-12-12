import { describe, expect, it } from "vitest";
import {
  generateSerial,
  issue,
  revoke,
  type Mandate,
  type MandateScope,
  type Revocation,
} from "@paystage/mandate";
import { createApp, type AppEnv } from "../src/app.js";
import {
  createMemoryMandateStore,
  writeMandate,
  type MandateStore,
  type NewMandateRow,
  type StoredMandateEnvelope,
} from "../src/mandate-store.js";
import { MINT_VERIFICATION_BASE, type VerificationKey } from "../src/routes/mandate-mint.js";

/**
 * `POST /v1/mandate/:serial/replace` (#436).
 *
 * A mandate is signed, so its terms are immutable. Changing the limit, the payees or the expiry is a
 * **replacement**: a new signed envelope under a new serial, and the old serial revoked — in one
 * request. The tests pin the four things that make that safe rather than merely convenient:
 *
 *  1. both signed objects (the new envelope and the old serial's revocation) are verified before
 *     anything is written, so a bad replacement writes nothing;
 *  2. the new envelope lands first and the old row is flipped second, so a caller never ends up with no
 *     authority at all unless the second write fails — and that half-landed state is named with both
 *     serials and is safe to retry;
 *  3. the public read flips to `revoked` for the old serial and answers the new terms for the new serial
 *     on the very next request (`no-store`, no cache, no second round trip);
 *  4. one bearer must clear both halves — the mint token and the revoke token (falling back to the mint
 *     token) — so replacement has no mint-only or revoke-only path.
 *
 * The keys are real throwaway P-256 pairs generated per run. No fixture, no secret, no network, no
 * database.
 */

const NOW = new Date();
const KID = "test-replace-key";
const TOKEN = "replace-token-for-tests-only";
const OTHER_TOKEN = "another-token-for-tests-only";

const baseEnv: AppEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_NETWORK: "eip155:84532",
};

const OLD_SCOPE: MandateScope = {
  per_payment: "2.00",
  window_amount: "20.00",
  window_seconds: 86_400,
};

/** The new terms: a higher per-payment cap, a different payee list and a later expiry. */
const NEW_SCOPE: MandateScope = {
  per_payment: "5.00",
  window_amount: "50.00",
  window_seconds: 86_400,
  allowed_payees: ["0x000000000000000000000000000000000000bEEF"],
};

interface KeyPair {
  privateKey: CryptoKey;
  verificationKey: VerificationKey;
}

async function makeKeyPair(): Promise<KeyPair> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as unknown as Record<string, unknown>;
  return {
    privateKey: pair.privateKey,
    verificationKey: { ...jwk, kid: KID, use: "sig", alg: "ES256" } as unknown as VerificationKey,
  };
}

async function signedMandate(
  key: KeyPair,
  serial = generateSerial(),
  scope: MandateScope = OLD_SCOPE,
  expiresInMs = 86_400_000,
): Promise<Mandate> {
  return issue(
    {
      principal: "Northwind Ltd",
      agent: "agent-wallet-1",
      scope,
      serial,
      issued_at: new Date(NOW.getTime() - 60_000),
      expires_at: new Date(NOW.getTime() + expiresInMs),
    },
    { privateKey: key.privateKey, kid: KID, now: NOW },
  );
}

/** A correctly signed envelope whose expiry is already past, which a replacement must not accept. */
async function signedExpiredMandate(key: KeyPair): Promise<Mandate> {
  return issue(
    {
      principal: "Northwind Ltd",
      agent: "agent-wallet-1",
      scope: NEW_SCOPE,
      serial: generateSerial(),
      issued_at: new Date(NOW.getTime() - 172_800_000),
      expires_at: new Date(NOW.getTime() - 86_400_000),
    },
    { privateKey: key.privateKey, kid: KID, now: NOW },
  );
}

/**
 * The memory store plus counters, so "the new envelope landed once" and "the old row was revoked once"
 * are provable rather than inferred from the response.
 */
function countingStore(): {
  store: MandateStore;
  inserts: () => number;
  revokes: () => number;
  rows: () => Map<string, NewMandateRow & { revoked_at: string | null; revocation: Revocation | null }>;
} {
  const inner = createMemoryMandateStore();
  const rows = new Map<string, NewMandateRow & { revoked_at: string | null; revocation: Revocation | null }>();
  let inserts = 0;
  let revokes = 0;
  const store: MandateStore = {
    get: (serial) => inner.get(serial),
    getEnvelope: (serial): Promise<StoredMandateEnvelope | null> => inner.getEnvelope(serial),
    insert: async (row) => {
      inserts += 1;
      await inner.insert(row);
      rows.set(row.serial, { ...row, revoked_at: null, revocation: null });
    },
    revoke: async (serial, statement, revokedAt) => {
      revokes += 1;
      await inner.revoke(serial, statement, revokedAt);
      const existing = rows.get(serial);
      if (existing !== undefined) {
        rows.set(serial, { ...existing, revoked_at: revokedAt, revocation: statement });
      }
    },
  };
  return { store, inserts: () => inserts, revokes: () => revokes, rows: () => rows };
}

async function seeded(key: KeyPair): Promise<{
  store: MandateStore;
  mandate: Mandate;
  inserts: () => number;
  revokes: () => number;
  rows: () => Map<string, NewMandateRow & { revoked_at: string | null; revocation: Revocation | null }>;
}> {
  const { store, inserts, revokes, rows } = countingStore();
  const mandate = await signedMandate(key);
  await writeMandate(store, mandate, {
    tenantId: "tenant-test",
    verify: { keys: [key.verificationKey] },
    now: NOW,
  });
  // The seed write is not part of what a replace request writes.
  return { store, mandate, inserts: () => inserts() - 1, revokes, rows };
}

interface ReplaceOptions {
  mintToken?: string | undefined;
  revokeToken?: string | undefined;
  tenantId?: string | undefined;
  keys?: readonly VerificationKey[];
}

function appWith(store: MandateStore, key: KeyPair, options: ReplaceOptions = {}) {
  return createApp(baseEnv, {
    protect: false,
    mandateStore: store,
    mandateSource: store,
    mandateReplace: {
      mintToken: "mintToken" in options ? options.mintToken : TOKEN,
      revokeToken: "revokeToken" in options ? options.revokeToken : TOKEN,
      tenantId: "tenantId" in options ? options.tenantId : "tenant-test",
      verificationKeys: async () => options.keys ?? [key.verificationKey],
      now: () => NOW,
    },
  });
}

function replaceRequest(
  body: { envelope?: unknown; revocation?: unknown } | string,
  token: string | null = TOKEN,
): RequestInit {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

async function refusal(res: Response): Promise<{ error: string; detail: string; status: number }> {
  const body = (await res.json()) as Record<string, unknown>;
  return { error: String(body.error), detail: String(body.detail), status: res.status };
}

async function readSerial(app: ReturnType<typeof createApp>, serial: string) {
  const res = await app.request(`/v1/mandate/${serial}`);
  return {
    status: res.status,
    cacheControl: res.headers.get("cache-control"),
    body: (await res.json()) as {
      serial: string;
      status: string;
      verdict_for_seller: string;
      scope: { per_payment: string; window_amount: string; window_seconds: number; expires_at: string } | null;
      principal: { display: string } | null;
    },
  };
}

/** A complete, valid replacement for one seeded old mandate. */
async function validReplacement(key: KeyPair, old: Mandate): Promise<{
  envelope: Mandate;
  revocation: Revocation;
}> {
  const envelope = await signedMandate(key, generateSerial(), NEW_SCOPE, 172_800_000);
  const revocation = await revoke(old, {
    privateKey: key.privateKey,
    kid: KID,
    now: NOW,
    reason: "terms changed: higher cap, new payee, later expiry",
  });
  return { envelope, revocation };
}

describe("POST /v1/mandate/:serial/replace — the write", () => {
  it("writes the new envelope, revokes the old serial, and the public read flips on the next request", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);
    const app = appWith(store, key);

    const res = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest({ envelope, revocation }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      replaced: mandate.serial,
      serial: envelope.serial,
      verification_url: `${MINT_VERIFICATION_BASE}${envelope.serial}`,
    });
    expect(inserts()).toBe(1);
    expect(revokes()).toBe(1);

    // "Visible on a scan within one request": the very next read of the old serial is `revoked`, with
    // no cache to outlive it.
    const oldRead = await readSerial(app, mandate.serial);
    expect(oldRead.status).toBe(200);
    expect(oldRead.body.status).toBe("revoked");
    expect(oldRead.body.verdict_for_seller).toBe("do_not_trust");
    expect(oldRead.cacheControl).toBe("no-store, max-age=0");

    // And the new serial answers the new terms, not the old ones.
    const newRead = await readSerial(app, envelope.serial);
    expect(newRead.status).toBe(200);
    expect(newRead.body.status).toBe("active");
    expect(newRead.body.verdict_for_seller).toBe("trust");
    expect(newRead.body.scope?.per_payment).toBe("5.00");
    expect(newRead.body.scope?.window_amount).toBe("50.00");
    expect(newRead.body.scope?.expires_at).toBe(envelope.expires_at);
  });

  it("never returns the envelope, the signature or the scope", async () => {
    const key = await makeKeyPair();
    const { store, mandate } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);
    const app = appWith(store, key);

    const res = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest({ envelope, revocation }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["replaced", "serial", "verification_url"]);
    expect(JSON.stringify(body)).not.toContain(envelope.signature);
    expect(JSON.stringify(body)).not.toContain("5.00");
  });

  it("is idempotent: the exact replacement again is a 200 with no second write", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);
    const app = appWith(store, key);

    const first = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest({ envelope, revocation }));
    expect(first.status).toBe(200);
    expect(inserts()).toBe(1);
    expect(revokes()).toBe(1);

    // A retry after a timeout, or a caller that did not read the first answer. It must not mint a second
    // new serial and must not move the old row's revocation timestamp.
    const second = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest({ envelope, revocation }));
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.clone().json());
    expect(inserts()).toBe(1);
    expect(revokes()).toBe(1);
  });

  it("refuses a different replacement for an already-revoked old serial", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts } = await seeded(key);
    const first = await validReplacement(key, mandate);
    const app = appWith(store, key);
    expect(
      (await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest(first))).status,
    ).toBe(200);

    // A second, different new envelope: the old authority is already ended, so there is nothing left to
    // replace. Answering success here would claim a replacement that never happened.
    const other = await validReplacement(key, mandate);
    const res = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest(other));
    expect(res.status).toBe(409);
    expect((await refusal(res)).error).toBe("mandate_already_revoked");
    expect(inserts()).toBe(1);
  });

  it("refuses a new serial whose stored envelope is a different mandate", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts } = await seeded(key);
    const { revocation } = await validReplacement(key, mandate);

    // A different mandate already owns this serial: same serial, different signed terms, so a different
    // signature. Treating it as the already-landed first half would point the replacement at authority
    // the caller did not submit.
    const storedNew = await signedMandate(key, generateSerial(), NEW_SCOPE);
    await writeMandate(store, storedNew, { tenantId: "tenant-test", verify: { keys: [key.verificationKey] }, now: NOW });
    const conflicting = await signedMandate(key, storedNew.serial, { ...NEW_SCOPE, per_payment: "9.00" });
    const app = appWith(store, key);

    const res = await app.request(
      `/v1/mandate/${mandate.serial}/replace`,
      replaceRequest({ envelope: conflicting, revocation }),
    );
    expect(res.status).toBe(409);
    expect((await refusal(res)).error).toBe("mandate_already_minted");
    // The old serial is untouched by a request that could not write its half.
    expect((await store.get(mandate.serial))?.status).toBe("active");
    expect(inserts()).toBe(1);
  });

  it("refuses a bad token with 403 and writes nothing", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);
    const app = appWith(store, key);

    for (const token of ["not-the-token", null] as const) {
      const res = await app.request(
        `/v1/mandate/${mandate.serial}/replace`,
        replaceRequest({ envelope, revocation }, token),
      );
      expect(res.status, String(token)).toBe(403);
      expect((await refusal(res)).error).toBe("mandate_replace_forbidden");
    }
    expect(inserts()).toBe(0);
    expect(revokes()).toBe(0);
    expect((await store.get(mandate.serial))?.status).toBe("active");
  });

  it("requires one bearer to clear both halves when a distinct revoke token is configured", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);

    // A deployment where revoke is delegated: no single bearer holds both rights, so replacement has no
    // path — by design rather than by accident.
    const app = appWith(store, key, { mintToken: TOKEN, revokeToken: OTHER_TOKEN });

    for (const token of [TOKEN, OTHER_TOKEN]) {
      const res = await app.request(
        `/v1/mandate/${mandate.serial}/replace`,
        replaceRequest({ envelope, revocation }, token),
      );
      expect(res.status, token).toBe(403);
      const body = await refusal(res);
      expect(body.error).toBe("mandate_replace_forbidden");
      expect(body.detail).toMatch(/did not authorise the (mint|revoke) write/);
    }
    expect(inserts()).toBe(0);
    expect(revokes()).toBe(0);
  });

  it("falls back to the mint token when no separate revoke token is configured", async () => {
    const key = await makeKeyPair();
    const { store, mandate } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);
    const app = appWith(store, key, { mintToken: TOKEN, revokeToken: undefined });

    const res = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest({ envelope, revocation }));
    expect(res.status).toBe(200);
  });

  it("refuses every replacement when the deployment is not configured", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);

    for (const [label, app] of [
      ["no mint token", appWith(store, key, { mintToken: undefined, revokeToken: undefined })],
      ["no key", appWith(store, key, { keys: [] })],
      ["no tenant", appWith(store, key, { tenantId: "" })],
    ] as const) {
      const res = await app.request(
        `/v1/mandate/${mandate.serial}/replace`,
        replaceRequest({ envelope, revocation }),
      );
      expect(res.status, label).toBe(503);
      expect((await refusal(res)).error, label).toBe("mandate_replace_not_configured");
    }
    expect(inserts()).toBe(0);
    expect(revokes()).toBe(0);
  });

  it("answers 404 for an old serial that is not on record and writes nothing", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const unknownOld = await signedMandate(key);
    const { envelope } = await validReplacement(key, mandate);
    const revocation = await revoke(unknownOld, { privateKey: key.privateKey, kid: KID, now: NOW });
    const app = appWith(store, key);

    const res = await app.request(
      `/v1/mandate/${unknownOld.serial}/replace`,
      replaceRequest({ envelope, revocation }),
    );
    expect(res.status).toBe(404);
    expect((await refusal(res)).error).toBe("mandate_not_found");
    expect(inserts()).toBe(0);
    expect(revokes()).toBe(0);
  });

  it("refuses a malformed or unverifiable new envelope and writes nothing", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);
    const app = appWith(store, key);

    const cases: Array<[string, unknown, string]> = [
      ["no envelope", { revocation }, "mandate_envelope_required"],
      ["malformed envelope", { envelope: { hello: "world" }, revocation }, "mandate_unsigned"],
      [
        "tampered envelope",
        { envelope: { ...envelope, scope: { ...NEW_SCOPE, per_payment: "500.00" } }, revocation },
        "mandate_tampered",
      ],
      [
        "expired envelope",
        { envelope: await signedExpiredMandate(key), revocation },
        "mandate_expired",
      ],
    ];

    for (const [label, body, code] of cases) {
      const res = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest(body as never));
      expect(res.status, label).toBe(400);
      expect((await refusal(res)).error, label).toBe(code);
    }
    expect(inserts()).toBe(0);
    expect(revokes()).toBe(0);
    expect((await store.get(mandate.serial))?.status).toBe("active");
  });

  it("refuses a revocation statement that names another serial or does not verify", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const { envelope } = await validReplacement(key, mandate);
    const other = await signedMandate(key);
    const app = appWith(store, key);

    const otherSerialStatement = await revoke(other, { privateKey: key.privateKey, kid: KID, now: NOW });
    const badSignature = {
      ...(await revoke(mandate, { privateKey: key.privateKey, kid: KID, now: NOW })),
      signature: "AAAA",
    } as Revocation;

    for (const [label, statement] of [
      ["another serial", otherSerialStatement],
      ["bad signature", badSignature],
      ["missing revocation", undefined],
    ] as const) {
      const res = await app.request(
        `/v1/mandate/${mandate.serial}/replace`,
        replaceRequest({ envelope, revocation: statement }),
      );
      expect(res.status, label).toBe(400);
      expect((await refusal(res)).error, label).toMatch(/mandate_revocation_(rejected|malformed)/);
    }
    expect(inserts()).toBe(0);
    expect(revokes()).toBe(0);
    expect((await store.get(mandate.serial))?.status).toBe("active");
  });

  it("refuses a replacement that reuses the old serial", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts, revokes } = await seeded(key);
    const sameSerial = await signedMandate(key, mandate.serial, NEW_SCOPE);
    const revocation = await revoke(mandate, { privateKey: key.privateKey, kid: KID, now: NOW });
    const app = appWith(store, key);

    const res = await app.request(
      `/v1/mandate/${mandate.serial}/replace`,
      replaceRequest({ envelope: sameSerial, revocation }),
    );
    expect(res.status).toBe(400);
    expect((await refusal(res)).error).toBe("mandate_replace_same_serial");
    expect(inserts()).toBe(0);
    expect(revokes()).toBe(0);
  });

  it("reports the half-landed state with both serials when the revoke write fails, and a retry finishes it", async () => {
    const key = await makeKeyPair();
    const { store, mandate, inserts } = await seeded(key);
    const { envelope, revocation } = await validReplacement(key, mandate);

    let failRevoke = true;
    let revokes = 0;
    const flaky: MandateStore = {
      get: (serial) => store.get(serial),
      getEnvelope: (serial) => store.getEnvelope(serial),
      insert: (row) => store.insert(row),
      revoke: async (serial, statement, revokedAt) => {
        if (failRevoke) throw new Error("simulated store outage");
        revokes += 1;
        await store.revoke(serial, statement, revokedAt);
      },
    };
    const app = createApp(baseEnv, {
      protect: false,
      mandateStore: flaky,
      mandateSource: flaky,
      mandateReplace: {
        mintToken: TOKEN,
        revokeToken: TOKEN,
        tenantId: "tenant-test",
        verificationKeys: async () => [key.verificationKey],
        now: () => NOW,
      },
    });

    const res = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest({ envelope, revocation }));
    expect(res.status).toBe(500);
    const body = await refusal(res);
    expect(body.error).toBe("mandate_replace_partial");
    expect(body.detail).toContain(envelope.serial);
    expect(body.detail).toContain(mandate.serial);
    expect(inserts()).toBe(1);

    // The new half is on record and answers its new terms while the old half is still active — the state
    // the problem code describes.
    expect((await store.get(envelope.serial))?.status).toBe("active");
    expect((await store.get(mandate.serial))?.status).toBe("active");

    // A retry does not insert the new envelope twice; it retries only the revoke and completes.
    failRevoke = false;
    const retry = await app.request(`/v1/mandate/${mandate.serial}/replace`, replaceRequest({ envelope, revocation }));
    expect(retry.status).toBe(200);
    expect(inserts()).toBe(1);
    expect(revokes).toBe(1);
    expect((await store.get(mandate.serial))?.status).toBe("revoked");
  });
});
