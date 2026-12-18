import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { readZipEntry } from "@paystage/pass";
import type { Session } from "../src/lib/auth.ts";
import { buildPkpass } from "../src/lib/passes.ts";
import { getPass, revokePass, type PassRow } from "../src/lib/passes.ts";
import { handlePkpassRequest } from "../src/lib/pkpass-route.ts";
import {
  signRevocationStatement,
  verifyRevocationStatement,
} from "../src/lib/revocation.ts";

/**
 * #1306 — the revoke button is real.
 *
 * The four done-when properties are asserted against the same store/signer entry points the server
 * action and download route use:
 *
 *   1. an owner revokes their own active pass, with a signed statement and the revoke time reported;
 *   2. the next download is a voided card (`pass.json.voided === true`);
 *   3. another owner's pass cannot be revoked and no PATCH is attempted;
 *   4. a revoke is terminal — a second call returns the first time and writes nothing.
 *
 * The fake PostgREST keeps a mutable row set and applies the PATCH bodies it receives, so the
 * assertions are about the requests the app actually sends and the read that follows.
 */

const FIXTURE_P12 = Buffer.from(
  readFileSync(join(import.meta.dirname, "fixtures", "pass-signing-test.p12.b64"), "utf8").replace(/\s+/g, ""),
  "base64",
);
const SIGNING_ENV = {
  APPLE_PASS_P12_BASE64: FIXTURE_P12.toString("base64"),
  APPLE_PASS_P12_PASSWORD: "fixture-pass",
  APPLE_PASS_TYPE_ID: "pass.app.vouchguard",
  APPLE_TEAM_ID: "ZRQ9JYR5S2",
};

const PASS_TYPE = "pass.app.vouchguard";
const SERIAL = "4c9f7d99-d5a6-4dce-a828-cc8834a69ae7";
const OTHER_SERIAL = "5d8e8eaa-e6b7-4edf-b939-dd9945b7abf8";

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY: "service-key-for-test",
  VOUCHGUARD_REVOCATION_KEY: "revocation-key-for-test",
  APPLE_PASS_TYPE_ID: PASS_TYPE,
};

const USER_A: Session = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  accessToken: "token-for-a",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: "hash-a",
};
const USER_B: Session = {
  userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  accessToken: "token-for-b",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: "hash-b",
};
const NOW = new Date("2026-12-15T04:05:06.000Z");
const LATER = new Date("2026-12-15T05:00:00.000Z");

function row(overrides: Partial<PassRow> = {}): PassRow {
  return {
    id: SERIAL,
    owner_id: USER_A.userId,
    owner_email_hash: USER_A.emailHash,
    max_per_call_usdc: "0.50",
    max_per_day_usdc: "5.00",
    expires_at: "2027-01-14T23:59:59.999Z",
    payees: ["api.vendor-a.example"],
    created_at: "2026-12-14T00:00:00.000Z",
    revoked_at: null,
    ...overrides,
  };
}

interface SeenCall {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

interface FakeOptions {
  /** Simulate the live table before the optional #1306 column migration. */
  statementColumn?: boolean;
  /** Return every row regardless of the query filter, proving the app checks ownership again. */
  ignoreOwnerFilter?: boolean;
  /** Answer the registration PATCH with a failure (the revoke itself must still stand). */
  registrationFails?: boolean;
  /** Wallet holder RPC rows. */
  walletRows?: PassRow[];
}

function fakeStore(seed: PassRow[], options: FakeOptions = {}) {
  let rows = seed.map((entry) => ({ ...entry }));
  let walletRows = (options.walletRows ?? seed).map((entry) => ({ ...entry }));
  const calls: SeenCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = typeof init.body === "string" ? init.body : null;
    calls.push({ method, url: String(input), headers, body });

    if (url.pathname === "/rest/v1/rpc/vouchguard_passes_for_holder") {
      if (options.ignoreOwnerFilter) return Response.json(walletRows);
      const addr = String(JSON.parse(body ?? "{}").addr ?? "").toLowerCase();
      return Response.json(walletRows.filter((entry) => String(entry.holder_address ?? "").toLowerCase() === addr));
    }

    if (url.pathname === "/rest/v1/vouchguard_passes") {
      if (method === "GET") {
        if (options.ignoreOwnerFilter) return Response.json(rows);
        const owner = url.searchParams.get("owner_id");
        if (owner?.startsWith("eq.")) {
          const id = owner.slice(3);
          return Response.json(rows.filter((entry) => entry.owner_id === id));
        }
        return Response.json(rows);
      }
      if (method === "PATCH") {
        const patch = JSON.parse(body ?? "{}") as Record<string, unknown>;
        if (options.statementColumn === false && "revocation_statement" in patch) {
          return Response.json(
            {
              code: "PGRST204",
              message: "Could not find the 'revocation_statement' column of 'vouchguard_passes' in the schema cache",
            },
            { status: 400 },
          );
        }
        const idFilter = url.searchParams.get("id") ?? "";
        const wantedId = idFilter.startsWith("eq.") ? idFilter.slice(3) : "";
        const ownerFilter = url.searchParams.get("owner_id");
        const holderFilter = url.searchParams.get("holder_address");
        const onlyRevokedNull = url.searchParams.get("revoked_at") === "is.null";
        let matched = rows.filter((entry) => {
          if (entry.id !== wantedId) return false;
          if (onlyRevokedNull && entry.revoked_at !== null) return false;
          if (ownerFilter?.startsWith("eq.") && entry.owner_id !== ownerFilter.slice(3)) return false;
          if (holderFilter?.startsWith("eq.") && String(entry.holder_address ?? "").toLowerCase() !== holderFilter.slice(3)) {
            return false;
          }
          return true;
        });
        matched = matched.map((entry) => ({ ...entry, ...patch }));
        const matchedIds = new Set(matched.map((entry) => entry.id));
        rows = rows.map((entry) => (matchedIds.has(entry.id) ? ({ ...entry, ...patch } as PassRow) : entry));
        return Response.json(matched);
      }
    }

    if (url.pathname === "/rest/v1/pass_registrations" && method === "PATCH") {
      if (options.registrationFails) return Response.json({ code: "42501", message: "permission denied" }, { status: 403 });
      return Response.json([{ device_library_identifier: "device-1" }]);
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  }) as typeof fetch;
  return {
    fetchImpl,
    calls,
    rows: () => rows,
    callsTo: (path: string, method?: string) =>
      calls.filter((call) => new URL(call.url).pathname === path && (!method || call.method === method)),
  };
}

test("the owner revokes their own active pass: a signed statement sets revoked_at and the Wallet tag moves", async () => {
  const store = fakeStore([row()]);
  const result = await revokePass(USER_A, SERIAL, { env: ENV, fetchImpl: store.fetchImpl, now: NOW });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.alreadyRevoked, false);
  assert.equal(result.pass.status, "revoked");
  assert.equal(result.pass.revokedAt, NOW.toISOString());
  assert.ok(result.statement, "a revoke must carry its signed statement");
  assert.equal(result.statement!.serial, SERIAL);
  assert.equal(result.statement!.owner, USER_A.userId);
  assert.equal(result.statement!.revoked_at, NOW.toISOString());
  assert.equal(
    await verifyRevocationStatement(result.statement, { secret: ENV.VOUCHGUARD_REVOCATION_KEY }),
    true,
    "the statement must verify against the deployment key",
  );

  const [patch] = store.callsTo("/rest/v1/vouchguard_passes", "PATCH");
  assert.ok(patch, "the store must receive the revoke PATCH");
  const query = new URL(patch!.url).searchParams;
  assert.equal(query.get("id"), `eq.${SERIAL}`);
  assert.equal(query.get("owner_id"), `eq.${USER_A.userId}`);
  assert.equal(query.get("revoked_at"), "is.null");
  assert.equal(patch!.headers.Authorization, `Bearer ${USER_A.accessToken}`);
  assert.equal(patch!.headers.apikey, ENV.VOUCHGUARD_SUPABASE_ANON_KEY);
  const body = JSON.parse(patch!.body ?? "{}");
  assert.equal(body.revoked_at, NOW.toISOString());
  assert.deepEqual(body.revocation_statement, result.statement);

  // #719: the next Wallet fetch can see the change because the registration tag moved for this serial.
  const [tagPatch] = store.callsTo("/rest/v1/pass_registrations", "PATCH");
  assert.ok(tagPatch, "the Wallet web-service update tag must move on revoke");
  const tagQuery = new URL(tagPatch!.url).searchParams;
  assert.equal(tagQuery.get("pass_type_identifier"), `eq.${PASS_TYPE}`);
  assert.equal(tagQuery.get("serial_number"), `eq.${SERIAL}`);
  assert.equal(JSON.parse(tagPatch!.body ?? "{}").updated_tag, NOW.toISOString());
  assert.equal(tagPatch!.headers.Authorization, `Bearer ${ENV.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY}`);
  assert.deepEqual(result.passUpdate, { ok: true, updated: 1 });
});

test("the next download after the revoke is a voided .pkpass card", async () => {
  const store = fakeStore([row()]);
  const revoked = await revokePass(USER_A, SERIAL, { env: ENV, fetchImpl: store.fetchImpl, now: NOW });
  assert.equal(revoked.ok, true);

  const response = await handlePkpassRequest(SERIAL, {
    session: async () => USER_A,
    getPass: (session, id) => getPass(session, id, { env: ENV, fetchImpl: store.fetchImpl, now: NOW }),
    build: (pass) => buildPkpass(pass, { env: { ...ENV, ...SIGNING_ENV }, now: NOW }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/vnd.apple.pkpass");
  const bytes = Buffer.from(await response.arrayBuffer());
  const passJson = JSON.parse(readZipEntry(bytes, "pass.json").toString("utf8"));
  assert.equal(passJson.voided, true, "the rebuilt card must carry Wallet's voided flag");
  assert.equal(passJson.serialNumber, SERIAL);
});

test("another owner's pass cannot be revoked: no PATCH, no statement, the row stays active", async () => {
  // The store deliberately ignores the owner filter, so both the request filter and the in-app
  // ownership check are exercised.
  const store = fakeStore([row()], { ignoreOwnerFilter: true });
  const result = await revokePass(USER_B, SERIAL, { env: ENV, fetchImpl: store.fetchImpl, now: NOW });

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, "not-found");
  assert.equal(store.callsTo("/rest/v1/vouchguard_passes", "PATCH").length, 0);
  assert.equal(store.callsTo("/rest/v1/pass_registrations", "PATCH").length, 0);
  assert.equal(store.rows()[0]!.revoked_at, null);
});

test("a revoke is terminal: a second revoke returns the first time and writes nothing", async () => {
  const store = fakeStore([row()]);
  const first = await revokePass(USER_A, SERIAL, { env: ENV, fetchImpl: store.fetchImpl, now: NOW });
  assert.equal(first.ok, true);
  const patchCountAfterFirst = store.callsTo("/rest/v1/vouchguard_passes", "PATCH").length;
  const tagCountAfterFirst = store.callsTo("/rest/v1/pass_registrations", "PATCH").length;

  const second = await revokePass(USER_A, SERIAL, { env: ENV, fetchImpl: store.fetchImpl, now: LATER });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.alreadyRevoked, true);
  assert.equal(second.statement, null);
  assert.equal(second.pass.revokedAt, NOW.toISOString(), "the first revocation time wins");
  assert.equal(second.pass.status, "revoked");
  assert.equal(store.callsTo("/rest/v1/vouchguard_passes", "PATCH").length, patchCountAfterFirst);
  assert.equal(store.callsTo("/rest/v1/pass_registrations", "PATCH").length, tagCountAfterFirst);
  assert.equal(
    store.callsTo("/rest/v1/vouchguard_passes", "PATCH").some((call) => call.body?.includes('"revoked_at":null')),
    false,
    "no code path may send an un-revoke",
  );
});

test("a pre-migration table without revocation_statement still revokes, falling back to revoked_at", async () => {
  const store = fakeStore([row()], { statementColumn: false });
  const result = await revokePass(USER_A, SERIAL, { env: ENV, fetchImpl: store.fetchImpl, now: NOW });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.pass.status, "revoked");
  assert.equal(result.pass.revokedAt, NOW.toISOString());
  const patches = store.callsTo("/rest/v1/vouchguard_passes", "PATCH");
  assert.equal(patches.length, 2, "the first PATCH names the new column, the fallback does not");
  assert.deepEqual(Object.keys(JSON.parse(patches[1]!.body ?? "{}")), ["revoked_at"]);
  assert.equal(store.rows()[0]!.revoked_at, NOW.toISOString());
});

test("no revocation signing key refuses by name before any pass is written", async () => {
  const store = fakeStore([row()]);
  const noKey = {
    VOUCHGUARD_SUPABASE_URL: ENV.VOUCHGUARD_SUPABASE_URL,
    VOUCHGUARD_SUPABASE_ANON_KEY: ENV.VOUCHGUARD_SUPABASE_ANON_KEY,
    APPLE_PASS_TYPE_ID: ENV.APPLE_PASS_TYPE_ID,
  };
  const result = await revokePass(USER_A, SERIAL, { env: noKey, fetchImpl: store.fetchImpl, now: NOW });

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, "revocation-key-unavailable");
  assert.match(result.message, /VOUCHGUARD_REVOCATION_KEY/);
  assert.equal(store.callsTo("/rest/v1/vouchguard_passes", "PATCH").length, 0);
  assert.equal(store.rows()[0]!.revoked_at, null);
});

test("a statement is bound to its serial, owner and instant", async () => {
  const statement = await signRevocationStatement(
    { serial: SERIAL, owner: USER_A.userId, revokedAt: NOW },
    { secret: ENV.VOUCHGUARD_REVOCATION_KEY, now: NOW },
  );
  assert.equal(await verifyRevocationStatement(statement, { secret: ENV.VOUCHGUARD_REVOCATION_KEY }), true);
  assert.equal(
    await verifyRevocationStatement({ ...statement, serial: OTHER_SERIAL }, { secret: ENV.VOUCHGUARD_REVOCATION_KEY }),
    false,
  );
  assert.equal(
    await verifyRevocationStatement({ ...statement, owner: USER_B.userId }, { secret: ENV.VOUCHGUARD_REVOCATION_KEY }),
    false,
  );
  assert.equal(
    await verifyRevocationStatement({ ...statement, revoked_at: LATER.toISOString() }, { secret: ENV.VOUCHGUARD_REVOCATION_KEY }),
    false,
  );
  assert.equal(
    await verifyRevocationStatement({ ...statement, signature: "00".repeat(32) }, { secret: ENV.VOUCHGUARD_REVOCATION_KEY }),
    false,
  );
  assert.equal(
    await verifyRevocationStatement(statement, { secret: "a-different-secret" }),
    false,
  );
});

test("a wallet session can revoke its own pass, and another wallet cannot", async () => {
  const WALLET = "0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e";
  const OTHER_WALLET = "0x1111111111111111111111111111111111111111";
  const walletRow = row({
    owner_id: null,
    owner_email_hash: null,
    holder_address: WALLET,
  });
  const walletSession: Session = {
    userId: "",
    accessToken: "",
    refreshToken: null,
    expiresAt: Date.now() + 3_600_000,
    emailHash: null,
    walletAddress: WALLET,
  };
  const otherSession: Session = { ...walletSession, walletAddress: OTHER_WALLET };

  // Ignore the RPC filter so the app's second ownership layer is the one being checked.
  const deniedStore = fakeStore([walletRow], { ignoreOwnerFilter: true, walletRows: [walletRow] });
  const denied = await revokePass(otherSession, SERIAL, { env: ENV, fetchImpl: deniedStore.fetchImpl, now: NOW });
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.reason, "not-found");
  assert.equal(deniedStore.callsTo("/rest/v1/vouchguard_passes", "PATCH").length, 0);

  const store = fakeStore([walletRow], { walletRows: [walletRow] });
  const revoked = await revokePass(walletSession, SERIAL, { env: ENV, fetchImpl: store.fetchImpl, now: NOW });
  assert.equal(revoked.ok, true);
  if (!revoked.ok) return;
  assert.equal(revoked.statement?.owner, WALLET);
  const [patch] = store.callsTo("/rest/v1/vouchguard_passes", "PATCH");
  assert.ok(patch);
  assert.equal(new URL(patch!.url).searchParams.get("holder_address"), `eq.${WALLET}`);
  assert.equal(patch!.headers.Authorization, `Bearer ${ENV.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY}`);
  assert.equal(store.rows()[0]!.revoked_at, NOW.toISOString());
});

test("a failed Wallet tag write is reported without rolling back the revocation", async () => {
  const store = fakeStore([row()], { registrationFails: true });
  const result = await revokePass(USER_A, SERIAL, { env: ENV, fetchImpl: store.fetchImpl, now: NOW });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.pass.status, "revoked");
  assert.equal(result.passUpdate?.ok, false);
  assert.equal(result.passUpdate?.updated, 0);
  assert.equal(new URL(store.callsTo("/rest/v1/vouchguard_passes", "PATCH")[0]!.url).searchParams.get("id"), `eq.${SERIAL}`);
});
