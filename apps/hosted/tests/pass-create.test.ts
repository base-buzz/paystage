import { createHash } from "node:crypto";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { describe, expect, it } from "vitest";
import { issue, type MandateScope } from "@paystage/mandate";
import { listZip, readZipEntry } from "@paystage/pass";
import { createPassCreateRoutes } from "../src/routes/pass-create.js";
import { createPassWebServiceRoutes } from "../src/routes/pass-web-service.js";
import { memoryPassArtifactStore } from "../src/pass-artifact-store.js";
import { createDefaultPassSigner } from "../src/pass-signer.js";
import { derivePassAuthenticationToken } from "../src/pass-auth.js";
import { sha256Hex, type IssuerKey } from "../src/pass-issuers.js";

/**
 * #1069 — the mint, its refusals, and the store the registration protocol reads.
 *
 * The signer here is the deployment signer, with a throwaway self-signed certificate: the ZIP, the
 * manifest hashes and the detached PKCS#7 are produced by the same code the Worker runs, not by a
 * stub. The document is not a phone-ready Apple identity; that is the operator's certificate and the
 * package's own tests cover it.
 */

const ISSUED = "2026-11-01T00:00:00.000Z";
const EXPIRES = "2026-12-01T00:00:00.000Z";
const NOW = new Date("2026-11-15T12:00:00.000Z");
const SCOPE: MandateScope = { per_payment: "2.00", window_amount: "20.00", window_seconds: 86_400 };
const PASS_TYPE = "pass.xyz.paystage.vouch";
const AUTH_SECRET = "pass-auth-secret-for-test";
const HOLDER = "holder@example.com";

const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

async function keypair() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as unknown as Record<string, unknown>;
  const keys = [{ ...jwk, kid: "k-test", use: "sig", alg: "ES256" }];
  return { privateKey: pair.privateKey, keys };
}

async function signedMandate(
  privateKey: CryptoKey,
  overrides: Partial<{ expires_at: string; serial: string }> = {},
) {
  const mandate = await issue(
    {
      principal: "Northwind Ltd",
      agent: "shopping-agent-7",
      serial: overrides.serial ?? "vch_0123456789abcdefghijkl",
      scope: SCOPE,
      issued_at: ISSUED,
      expires_at: overrides.expires_at ?? EXPIRES,
    },
    { privateKey, kid: "k-test", now: new Date(ISSUED) },
  );
  return { mandate };
}

/** A throwaway self-signed Pass Type ID certificate. Test-only; not an Apple identity. */
async function makeP12() {
  const keys = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = (await crypto.subtle.exportKey("pkcs8", keys.privateKey)) as ArrayBuffer;

  const cert = new pkijs.Certificate();
  cert.version = 2;
  cert.serialNumber = new asn1js.Integer({ value: 12_345 });
  const add = (dn: pkijs.RelativeDistinguishedNames, oid: string, value: string) =>
    dn.typesAndValues.push(
      new pkijs.AttributeTypeAndValue({ type: oid, value: new asn1js.Utf8String({ value }) }),
    );
  add(cert.issuer, "2.5.4.3", "Vouch Test");
  add(cert.issuer, "2.5.4.11", "TEAM12345");
  add(cert.issuer, "0.9.2342.19200300.100.1.1", PASS_TYPE);
  cert.subject = cert.issuer;
  cert.notBefore.value = new Date("2026-01-01T00:00:00Z");
  cert.notAfter.value = new Date("2027-01-01T00:00:00Z");
  await cert.subjectPublicKeyInfo.importKey(keys.publicKey);
  await cert.sign(keys.privateKey, "SHA-256");

  const password = "testpass";
  const passwordBytes = toArrayBuffer(new TextEncoder().encode(password));
  const pfx = new pkijs.PFX({
    parsedValue: {
      integrityMode: 0,
      authenticatedSafe: new pkijs.AuthenticatedSafe({
        parsedValue: {
          safeContents: [
            {
              privacyMode: 0,
              value: new pkijs.SafeContents({
                safeBags: [
                  new pkijs.SafeBag({
                    bagId: "1.2.840.113549.1.12.10.1.2",
                    bagValue: new pkijs.PKCS8ShroudedKeyBag({
                      parsedValue: pkijs.PrivateKeyInfo.fromBER(pkcs8),
                    }),
                  }),
                ],
              }),
            },
            {
              privacyMode: 1,
              value: new pkijs.SafeContents({
                safeBags: [
                  new pkijs.SafeBag({
                    bagId: "1.2.840.113549.1.12.10.1.3",
                    bagValue: new pkijs.CertBag({ parsedValue: cert }),
                  }),
                ],
              }),
            },
          ],
        },
      }),
    },
  });
  const authSafe = pfx.parsedValue!.authenticatedSafe!;
  const keyBag = authSafe.parsedValue.safeContents[0].value.safeBags[0].bagValue as pkijs.PKCS8ShroudedKeyBag;
  const protection = {
    password: passwordBytes,
    contentEncryptionAlgorithm: { name: "AES-CBC", length: 256 } as pkijs.ContentEncryptionAlgorithm,
    hmacHashAlgorithm: "SHA-256",
    iterationCount: 100_000,
  };
  await keyBag.makeInternalValues(protection);
  await authSafe.makeInternalValues({ safeContents: [{}, protection] });
  await pfx.makeInternalValues({
    password: passwordBytes,
    iterations: 100_000,
    pbkdf2HashAlgorithm: "SHA-256",
    hmacHashAlgorithm: "SHA-256",
  });
  return { bytes: new Uint8Array(pfx.toSchema().toBER()), password, cert };
}

interface Harness {
  routes: ReturnType<typeof createPassCreateRoutes>;
  artifacts: ReturnType<typeof memoryPassArtifactStore>;
  mail: { to: string; subject: string; text: string; attachments: { filename: string; contentBase64: string }[] }[];
  issuer: IssuerKey;
  keys: Awaited<ReturnType<typeof keypair>>["keys"];
  privateKey: CryptoKey;
  p12: Awaited<ReturnType<typeof makeP12>>;
}

async function harness(options: { signing?: boolean; mail?: boolean; revoked?: boolean } = {}): Promise<Harness> {
  const { privateKey, keys } = await keypair();
  const p12 = await makeP12();
  const issuer: IssuerKey = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Test business",
    principal: null,
    keySha256: await sha256Hex("vg_issuer_test_key"),
    createdAt: ISSUED,
    revokedAt: options.revoked === true ? "2026-11-10T00:00:00.000Z" : null,
    active: options.revoked !== true,
  };
  const artifacts = memoryPassArtifactStore();
  const mail: Harness["mail"] = [];
  const signer = createDefaultPassSigner({
    APPLE_PASS_CERT_B64: Buffer.from(p12.bytes).toString("base64"),
    APPLE_PASS_CERT_PASSWORD: p12.password,
    PASS_AUTH_SECRET: AUTH_SECRET,
    PASS_WEB_SERVICE_URL: "https://api.paystage.test",
  });
  const routes = createPassCreateRoutes({
    issuerStore: { async findByHash(hash) { return hash === issuer.keySha256 ? issuer : null; } },
    artifactStore: artifacts,
    signer: options.signing === false ? undefined : signer,
    mailer:
      options.mail === false
        ? undefined
        : {
            async send(message) {
              mail.push(message as Harness["mail"][number]);
            },
          },
    verificationKeys: async () => keys,
    holderSalt: "holder-salt",
    now: () => NOW,
  });
  return { routes, artifacts, mail, issuer, keys, privateKey, p12 };
}

function mintRequest(body: unknown, authorization: string | null = "Bearer vg_issuer_test_key") {
  return new Request("http://hosted.test/v1/passes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authorization === null ? {} : { Authorization: authorization }),
    },
    body: JSON.stringify(body),
  });
}

async function envelopeFor(harness: Harness, serial = "vch_0123456789abcdefghijkl") {
  const { mandate } = await signedMandate(harness.privateKey, { serial });
  return { envelope: mandate, holder: { email: HOLDER, name: "Sam" } };
}

describe("POST /v1/passes", () => {
  it("mints a signed pass, emails it, and serves it by serial from the same store", async () => {
    const h = await harness();
    const body = await envelopeFor(h);
    const response = await h.routes.request(mintRequest(body));
    expect(response.status).toBe(201);
    const answer = (await response.json()) as {
      serial: string;
      pass_type_identifier: string;
      pass: { filename: string; bytes_base64: string };
      delivery: { status: string };
      key: { issuer_key_id: string; identity: boolean; payment: boolean; identity_not_payment: string };
    };
    expect(answer.serial).toBe(body.envelope.serial);
    expect(answer.key.issuer_key_id).toBe(h.issuer.id);
    expect(answer.key.identity).toBe(true);
    expect(answer.key.payment).toBe(false);
    expect(answer.key.identity_not_payment).toMatch(/identity.*not payment/i);
    expect(answer.pass_type_identifier).toBe(PASS_TYPE);
    expect(answer.delivery.status).toBe("sent");

    // One email, addressed to the holder, carrying the same bytes the response returns.
    expect(h.mail).toHaveLength(1);
    const sent = h.mail[0]!;
    expect(sent.to).toBe(HOLDER);
    expect(sent.attachments).toHaveLength(1);
    expect(sent.attachments[0]!.contentBase64).toBe(answer.pass.bytes_base64);
    expect(sent.text).toMatch(/records a spending limit/);
    expect(sent.text).not.toMatch(/balance of/);

    // The archive is a real signed .pkpass: thirteen entries (#1521 adds the vault background set
    // and the @2x logo/strip pairs), manifest hashes, detached PKCS#7.
    const bytes = Buffer.from(answer.pass.bytes_base64, "base64");
    expect(listZip(bytes).map((entry) => entry.name)).toEqual([
      "pass.json",
      "icon.png",
      "icon@2x.png",
      "icon@3x.png",
      "logo.png",
      "logo@2x.png",
      "strip.png",
      "strip@2x.png",
      "background.png",
      "background@2x.png",
      "background@3x.png",
      "manifest.json",
      "signature",
    ]);
    const passJson = JSON.parse(readZipEntry(bytes, "pass.json").toString("utf8"));
    expect(passJson.serialNumber).toBe(body.envelope.serial);
    expect(passJson.posterGeneric).toBeDefined();
    expect(passJson.storeCard).toBeDefined();
    expect(passJson.passTypeIdentifier).toBe(PASS_TYPE);
    expect(passJson.teamIdentifier).toBe("TEAM12345");
    expect(passJson.webServiceURL).toBe("https://api.paystage.test");
    expect(typeof passJson.authenticationToken).toBe("string");

    const manifest = readZipEntry(bytes, "manifest.json");
    const files = JSON.parse(manifest.toString("utf8")) as Record<string, string>;
    for (const [name, hash] of Object.entries(files)) {
      expect(createHash("sha1").update(readZipEntry(bytes, name)).digest("hex")).toBe(hash);
    }
    const contentInfo = pkijs.ContentInfo.fromBER(
      toArrayBuffer(readZipEntry(bytes, "signature")),
    );
    const signedData = new pkijs.SignedData({ schema: contentInfo.content });
    const verified = await signedData.verify({
      signer: 0,
      data: toArrayBuffer(manifest),
      trustedCerts: [h.p12.cert],
      checkChain: false,
      extendedMode: true,
    });
    expect(verified.signatureVerified).toBe(true);

    // The registration protocol serves exactly the stored artifact when Wallet presents the
    // per-pass token, which is how "it appears in the store by serial" is observable.
    const webService = createPassWebServiceRoutes({
      // The fetch route refuses to run without a registration store; this test is about the artifact,
      // so a store that never matches is enough.
      store: {
        async register() { return "created" as const; },
        async unregister() { return false; },
        async get() { return null; },
        async list() { return []; },
        async listForPass() { return []; },
        async markUpdated() { return 0; },
      },
      secret: AUTH_SECRET,
      artifacts: {
        async get(passTypeIdentifier, serialNumber) {
          const row = await h.artifacts.get(passTypeIdentifier, serialNumber);
          return row === null
            ? null
            : { bytes: Buffer.from(row.bytesBase64, "base64"), lastModified: row.lastModified };
        },
      },
    });
    const token = await derivePassAuthenticationToken(AUTH_SECRET, PASS_TYPE, body.envelope.serial);
    const fetched = await webService.request(
      new Request(`http://hosted.test/v1/passes/${encodeURIComponent(PASS_TYPE)}/${body.envelope.serial}`, {
        headers: { Authorization: `ApplePass ${token}` },
      }),
    );
    expect(fetched.status).toBe(200);
    expect(Buffer.from(await fetched.arrayBuffer())).toEqual(bytes);
  });

  it("refuses a bad envelope with a 4xx and stores nothing", async () => {
    const h = await harness();
    const { envelope } = await envelopeFor(h);
    const tampered = { ...envelope, scope: { ...envelope.scope, per_payment: "200.00" } };
    const response = await h.routes.request(mintRequest({ envelope: tampered, holder: { email: HOLDER } }));
    expect(response.status).toBe(400);
    const answer = (await response.json()) as { error: string; reason: string };
    expect(answer.error).toBe("invalid_envelope");
    expect(answer.reason).toBe("tampered");
    expect(h.mail).toHaveLength(0);
    expect(await h.artifacts.get(PASS_TYPE, envelope.serial)).toBeNull();
  });

  it("refuses an unsigned, expired or malformed envelope before any write", async () => {
    const h = await harness();
    const { envelope } = await envelopeFor(h);
    const { signature: _signature, ...unsigned } = envelope;
    const expired = await signedMandate(h.privateKey, { expires_at: "2026-11-10T00:00:00.000Z" });
    const cases = [
      { envelope: unsigned, holder: { email: HOLDER } },
      { envelope: expired.mandate, holder: { email: HOLDER } },
      { envelope: "not an object", holder: { email: HOLDER } },
      { envelope, holder: {} },
      { envelope, holder: { email: "not-an-address" } },
    ];
    for (const body of cases) {
      const response = await h.routes.request(mintRequest(body));
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    }
    expect(h.mail).toHaveLength(0);
    expect(await h.artifacts.get(PASS_TYPE, envelope.serial)).toBeNull();
  });

  it("answers 401 to a missing, unknown or revoked issuer key and never touches the stores", async () => {
    const h = await harness();
    const body = await envelopeFor(h);

    const missing = await h.routes.request(mintRequest(body, null));
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as { error: string }).error).toBe("issuer_key_missing");

    const unknown = await h.routes.request(mintRequest(body, "Bearer vg_not_a_key"));
    expect(unknown.status).toBe(401);
    expect(((await unknown.json()) as { error: string }).error).toBe("issuer_key_unknown");

    const revoked = await harness({ revoked: true });
    const revokedResponse = await revoked.routes.request(mintRequest(await envelopeFor(revoked)));
    expect(revokedResponse.status).toBe(401);
    expect(((await revokedResponse.json()) as { error: string }).error).toBe("issuer_key_revoked");
    expect(revoked.mail).toHaveLength(0);
  });

  it("revokes a key in the store and refuses the next mint with no deploy", async () => {
    const h = await harness();
    const first = await h.routes.request(mintRequest(await envelopeFor(h, "vch_aaaaaaaaaaaaaaaaaaaa")));
    expect(first.status).toBe(201);

    // This is exactly what `pass-issuer-key revoke` does: one row update, no restart, no release.
    h.issuer.revokedAt = NOW.toISOString();
    h.issuer.active = false;

    const second = await h.routes.request(mintRequest(await envelopeFor(h, "vch_bbbbbbbbbbbbbbbbbbbb")));
    expect(second.status).toBe(401);
    expect(((await second.json()) as { error: string }).error).toBe("issuer_key_revoked");
    expect(h.mail).toHaveLength(1);
    expect(await h.artifacts.get(PASS_TYPE, "vch_bbbbbbbbbbbbbbbbbbbb")).toBeNull();
  });

  it("refuses a mandate that names a different principal than a bound key", async () => {
    const h = await harness();
    h.issuer.principal = "A Different Ltd";
    const response = await h.routes.request(mintRequest(await envelopeFor(h)));
    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: string }).error).toBe("issuer_principal_mismatch");
    expect(h.mail).toHaveLength(0);
  });

  it("refuses a duplicate serial with 409 rather than emailing a second pass", async () => {
    const h = await harness();
    const body = await envelopeFor(h);
    expect((await h.routes.request(mintRequest(body))).status).toBe(201);
    const again = await h.routes.request(mintRequest(body));
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toBe("pass_exists");
    expect(h.mail).toHaveLength(1);
  });

  it("deletes the artifact and answers 502 when delivery fails", async () => {
    const h = await harness();
    const signer = createDefaultPassSigner({
      APPLE_PASS_CERT_B64: Buffer.from(h.p12.bytes).toString("base64"),
      APPLE_PASS_CERT_PASSWORD: h.p12.password,
      PASS_AUTH_SECRET: AUTH_SECRET,
      PASS_WEB_SERVICE_URL: "https://api.paystage.test",
    });
    const failing = createPassCreateRoutes({
      issuerStore: { async findByHash(hash) { return hash === h.issuer.keySha256 ? h.issuer : null; } },
      artifactStore: h.artifacts,
      signer: signer!,
      mailer: { async send() { throw new Error("relay down"); } },
      verificationKeys: async () => h.keys,
      holderSalt: "holder-salt",
      now: () => NOW,
    });
    const body = await envelopeFor(h);
    const response = await failing.request(mintRequest(body));
    expect(response.status).toBe(502);
    expect(((await response.json()) as { error: string }).error).toBe("pass_delivery_failed");
    expect(await h.artifacts.get(PASS_TYPE, body.envelope.serial)).toBeNull();
  });

  it("answers 503 and stores nothing when signing or delivery is not configured", async () => {
    for (const options of [{ signing: false }, { mail: false }]) {
      const h = await harness(options);
      const response = await h.routes.request(mintRequest(await envelopeFor(h)));
      expect(response.status).toBe(503);
      const answer = (await response.json()) as { error: string; missing: string[] };
      expect(answer.error).toBe("pass_creation_not_configured");
      expect(answer.missing.length).toBeGreaterThan(0);
      expect(h.mail).toHaveLength(0);
    }
  });

  it("stores only the salted hash of the holder address", async () => {
    const h = await harness();
    const body = await envelopeFor(h);
    expect((await h.routes.request(mintRequest(body))).status).toBe(201);
    const stored = await h.artifacts.get(PASS_TYPE, body.envelope.serial);
    expect(stored).not.toBeNull();
    expect(stored!.holderSha256).toBe(await sha256Hex(`holder-salt:${HOLDER}`));
    expect(JSON.stringify(stored)).not.toContain(HOLDER);
  });
});
