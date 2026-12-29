import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { Session } from "../src/lib/auth.ts";
import type { OwnedPass } from "../src/lib/passes.ts";
import { buildPkpass, pkpassReadiness } from "../src/lib/passes.ts";
import { handlePkpassRequest, type PkpassRouteDeps } from "../src/lib/pkpass-route.ts";

/**
 * The `.pkpass` route contract (#1036).
 *
 * These tests drive the same handler the route exports, with the session/store/signer injected, because the
 * app's runner has no Next request context. The bytes are real: a self-signed PKCS#12 fixture signs the
 * archive, so "non-empty body with the pkpass content type" is proved against the actual ZIP writer and
 * PKCS#7 path, not a placeholder buffer.
 *
 * The fixture is a throwaway self-signed certificate — never an Apple identity, never a secret. Its password
 * is the literal below, and the route still refuses to build anything when the deployment secrets are absent.
 */

const FIXTURE_P12 = Buffer.from(
  readFileSync(join(import.meta.dirname, "fixtures", "pass-signing-test.p12.b64"), "utf8").replace(/\s+/g, ""),
  "base64",
);
const FIXTURE_PASSWORD = "fixture-pass";

const SIGNING_ENV = {
  APPLE_PASS_P12_BASE64: FIXTURE_P12.toString("base64"),
  APPLE_PASS_P12_PASSWORD: FIXTURE_PASSWORD,
  APPLE_PASS_TYPE_ID: "pass.app.vouchguard",
  APPLE_TEAM_ID: "ZRQ9JYR5S2",
};

const USER: Session = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  accessToken: "user-token",
  refreshToken: null,
  expiresAt: Date.now() + 3_600_000,
  emailHash: "hash",
};

const SERIAL = "4c9f7d99-d5a6-4dce-a828-cc8834a69ae7";

function pass(overrides: Partial<OwnedPass> = {}): OwnedPass {
  return {
    id: SERIAL,
    maxPerCallUsdc: "0.50",
    maxPerDayUsdc: "5.00",
    expiresAt: "2027-01-12T00:00:00.000Z",
    payees: ["api.vendor-a.example", "api.vendor-b.example"],
    mandateSerial: null,
    createdAt: "2026-12-13T00:00:00.000Z",
    revokedAt: null,
    status: "active",
    agentLabel: "research-bot-01",
    ...overrides,
  };
}

function deps(overrides: Partial<PkpassRouteDeps> = {}): PkpassRouteDeps {
  return {
    session: async () => USER,
    getPass: async () => ({ ok: true, pass: pass() }),
    build: (candidate) => buildPkpass(candidate, { env: SIGNING_ENV }),
    ...overrides,
  };
}

test("the route returns a non-empty .pkpass body with Apple's content type", async () => {
  const response = await handlePkpassRequest(SERIAL, deps());

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/vnd.apple.pkpass");
  assert.equal(
    response.headers.get("content-disposition"),
    `attachment; filename="${SERIAL}.pkpass"`,
  );
  assert.equal(response.headers.get("cache-control"), "private, no-store");

  const body = new Uint8Array(await response.arrayBuffer());
  assert.ok(body.byteLength > 1_000, `the body is ${body.byteLength} bytes`);
  // A ZIP local-file header: the artefact is a real archive, not an error page with a pass MIME type.
  assert.deepEqual([...body.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
  assert.equal(response.headers.get("content-length"), String(body.byteLength));
});

test("an unauthenticated request is refused, with no bytes", async () => {
  const response = await handlePkpassRequest(SERIAL, deps({ session: async () => null }));

  assert.equal(response.status, 401);
  assert.equal((await response.text()).includes("Sign in"), true);
  assert.equal(response.headers.get("content-type")?.startsWith("text/plain"), true);
});

test("another account's serial is 404, not that account's card", async () => {
  const response = await handlePkpassRequest(SERIAL, deps({
    getPass: async () => ({
      ok: false,
      reason: "not-found",
      message: "No pass with that id belongs to this session.",
    }),
  }));

  assert.equal(response.status, 404);
  assert.equal(response.headers.get("content-type")?.startsWith("text/plain"), true);
  assert.equal((await response.text()).includes("No such pass"), true);
});

test("a missing signing secret is a 503 that names the variable, never a fabricated pass", async () => {
  const response = await handlePkpassRequest(
    SERIAL,
    deps({ build: (candidate) => buildPkpass(candidate, { env: {} }) }),
  );

  assert.equal(response.status, 503);
  const body = await response.text();
  assert.match(body, /APPLE_PASS_P12_BASE64/);
  assert.match(body, /APPLE_PASS_P12_PASSWORD/);
  assert.match(body, /APPLE_PASS_TYPE_ID/);
  assert.match(body, /APPLE_TEAM_ID/);
  assert.match(body, /card could not be built/);
  assert.doesNotMatch(body, /PK/);
});

test("readiness names one missing variable in the singular, and none when all four are set", () => {
  const onlyTeam = { ...SIGNING_ENV };
  delete (onlyTeam as Record<string, string | undefined>).APPLE_TEAM_ID;
  const missing = pkpassReadiness(onlyTeam);
  assert.equal(missing.ready, false);
  assert.match(missing.ready === false ? missing.reason : "", /APPLE_TEAM_ID is not set/);

  assert.deepEqual(pkpassReadiness(SIGNING_ENV), { ready: true });
});

test("a revoked stored pass is still downloadable, but the card is voided", async () => {
  const revoked = pass({ status: "revoked", revokedAt: "2026-12-14T00:00:00.000Z" });
  const response = await handlePkpassRequest(SERIAL, deps({ getPass: async () => ({ ok: true, pass: revoked }) }));
  assert.equal(response.status, 200);

  // The route returns the same archive shape; the voided flag is a pass.json property, checked directly here
  // through the builder so a regression in the mapping cannot hide behind the route's headers.
  const built = await buildPkpass(revoked, { env: SIGNING_ENV });
  assert.equal(built.ok, true);
  if (built.ok) {
    const { readZipEntry } = await import("@paystage/pass");
    const passJson = JSON.parse(readZipEntry(built.bytes, "pass.json").toString("utf8"));
    assert.equal(passJson.voided, true);
    assert.equal(passJson.expirationDate, revoked.expiresAt);
  }
});

test("a mandate-backed row puts that mandate's serial in the QR, not the row uuid", async () => {
  const mandateSerial = "vch_0123456789abcdefghijkl";
  const built = await buildPkpass(pass({ id: SERIAL, mandateSerial }), { env: SIGNING_ENV });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  const { readZipEntry } = await import("@paystage/pass");
  const passJson = JSON.parse(readZipEntry(built.bytes, "pass.json").toString("utf8"));
  assert.equal(passJson.serialNumber, mandateSerial);
  assert.equal(passJson.barcodes[0].message, `https://paystage.xyz/m/${mandateSerial}`);
  assert.equal(passJson.barcodes[0].altText, mandateSerial);
  // The back carries the same verification URL and serial as the QR (#937).
  const back = Object.fromEntries(
    (passJson.storeCard?.backFields ?? []).map((field: { key: string; value: string }) => [field.key, field.value]),
  ) as Record<string, string>;
  assert.equal(back.verify, `https://paystage.xyz/m/${mandateSerial}`);
  assert.equal(back.mandate, mandateSerial);
});

test("a downloaded stored pass carries the vault face, every new asset and the row's agent label", async () => {
  const built = await buildPkpass(pass(), { env: SIGNING_ENV });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  const { listZip, readZipEntry } = await import("@paystage/pass");
  const names = listZip(built.bytes).map((entry) => entry.name);
  for (const name of [
    "background.png",
    "background@2x.png",
    "background@3x.png",
    "logo@2x.png",
    "strip@2x.png",
  ]) {
    assert.ok(names.includes(name), `archive misses ${name}`);
  }
  const passJson = JSON.parse(readZipEntry(built.bytes, "pass.json").toString("utf8"));
  assert.equal(passJson.backgroundColor, "rgb(8, 10, 14)");
  assert.equal(passJson.foregroundColor, "rgb(246, 238, 222)");
  assert.equal(passJson.labelColor, "rgb(201, 169, 110)");
  assert.equal(passJson.posterGeneric.headerFields[0].value, "RESEARCH-BOT-01");
  assert.equal(passJson.posterGeneric.primaryFields[0].label, "DAILY CEILING (SNAPSHOT)");
  assert.equal(passJson.storeCard.secondaryFields[1].value, "SNAPSHOT");
  assert.equal(passJson.storeCard.backFields.find((f: { key: string }) => f.key === "payees").value, "api.vendor-a.example +1");
});
