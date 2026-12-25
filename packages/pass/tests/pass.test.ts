import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { X509Certificate, createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as asn1js from "asn1js";
import * as pkijs from "pkijs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issue, revoke, type Mandate, type MandateScope } from "@paystage/mandate";
import {
  APPLE_WWDR_G4_PEM,
  MissingGoogleIssuerError,
  MissingPassCertificateError,
  MissingPassCertificatePasswordError,
  buildApplePass,
  buildGoogleWalletPass,
  buildStoredApplePass,
  generatePass,
  passFace,
  listZip,
  readZipEntry,
  shortCode,
  verificationUrl,
} from "../src/index.js";

/**
 * Offline: every key/certificate is generated in-process and every clock is injected. No network, no
 * committed certificate, no real Apple identity — a self-signed certificate proves the PKCS#7 path
 * works, and it is never an artefact the generator will accept as a phone-ready pass.
 */

const ISSUED = "2026-11-01T00:00:00.000Z";
const EXPIRES = "2026-12-01T00:00:00.000Z";
const NOW = new Date("2026-11-15T12:00:00.000Z");
const SCOPE: MandateScope = { per_payment: "2.00", window_amount: "20.00", window_seconds: 86_400 };

const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

async function keypair() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid: "k-test", use: "sig", alg: "ES256" } };
}

async function signedMandate(overrides: Partial<{ expires_at: string; serial: string; scope: MandateScope }> = {}) {
  const keys = await keypair();
  const mandate = await issue(
    {
      principal: "Northwind Ltd",
      agent: "shopping-agent-7",
      serial: overrides.serial ?? "vch_0123456789abcdefghijkl",
      scope: overrides.scope ?? SCOPE,
      issued_at: ISSUED,
      expires_at: overrides.expires_at ?? EXPIRES,
    },
    { privateKey: keys.privateKey, kid: keys.jwk.kid as string, now: new Date(ISSUED) },
  );
  return { mandate, keys };
}

/** A throwaway self-signed certificate in a throwaway .p12. Test-only; not an Apple identity. */
async function makeP12() {
  const keys = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", keys.privateKey);

  const cert = new pkijs.Certificate();
  cert.version = 2;
  cert.serialNumber = new asn1js.Integer({ value: 12_345 });
  const add = (dn: pkijs.RelativeDistinguishedNames, oid: string, value: string) =>
    dn.typesAndValues.push(
      new pkijs.AttributeTypeAndValue({ type: oid, value: new asn1js.Utf8String({ value }) }),
    );
  add(cert.issuer, "2.5.4.3", "Vouch Test");
  add(cert.issuer, "2.5.4.11", "TEAM12345");
  add(cert.issuer, "0.9.2342.19200300.100.1.1", "pass.xyz.paystage.vouch");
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
  const keyBag = authSafe.parsedValue.safeContents[0].value.safeBags[0]
    .bagValue as pkijs.PKCS8ShroudedKeyBag;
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

  const dir = await mkdtemp(join(tmpdir(), "paystage-pass-test-"));
  const path = join(dir, "pass.p12");
  await writeFile(path, Buffer.from(pfx.toSchema().toBER()));
  return { path, password, cert, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Every string value in a JSON tree. Protocol keys are not copy; values are what a holder sees. */
function stringValues(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) for (const item of node) stringValues(item, out);
  else if (node !== null && typeof node === "object") for (const value of Object.values(node)) stringValues(value, out);
  return out;
}

const sha1 = (bytes: Uint8Array) => createHash("sha1").update(bytes).digest("hex");

let fixture: Awaited<ReturnType<typeof makeP12>>;

beforeAll(async () => {
  fixture = await makeP12();
});

afterAll(async () => {
  await fixture.cleanup();
});

describe("@paystage/pass — the Apple archive", () => {
  it("builds the eight-file ZIP in order, with a manifest that hashes every other file", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
      signingTime: NOW,
    });

    const entries = listZip(artifact.buffer);
    expect(entries.map((entry) => entry.name)).toEqual([
      "pass.json",
      "icon.png",
      "icon@2x.png",
      "icon@3x.png",
      "logo.png",
      "strip.png",
      "manifest.json",
      "signature",
    ]);

    const manifest = JSON.parse(readZipEntry(artifact.buffer, "manifest.json").toString("utf8"));
    expect(Object.keys(manifest)).toEqual([
      "pass.json",
      "icon.png",
      "icon@2x.png",
      "icon@3x.png",
      "logo.png",
      "strip.png",
    ]);
    for (const [name, hash] of Object.entries(manifest)) {
      expect(hash).toBe(sha1(readZipEntry(artifact.buffer, name)));
    }
    expect(manifest).toEqual(artifact.files);
  });

  it("signs manifest.json with a detached PKCS#7 that verifies against the supplied certificate", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
      signingTime: NOW,
    });

    const manifest = readZipEntry(artifact.buffer, "manifest.json");
    const signature = readZipEntry(artifact.buffer, "signature");
    const contentInfo = pkijs.ContentInfo.fromBER(toArrayBuffer(signature));
    expect(contentInfo.contentType).toBe(pkijs.ContentInfo.SIGNED_DATA);

    const signedData = new pkijs.SignedData({ schema: contentInfo.content });
    // Detached: the content is not embedded in the signature; the manifest file beside it is the content.
    expect(signedData.encapContentInfo.eContent).toBeUndefined();
    const result = await signedData.verify({
      signer: 0,
      data: toArrayBuffer(manifest),
      trustedCerts: [fixture.cert],
      checkChain: false,
      extendedMode: true,
    });
    expect(result.signatureVerified).toBe(true);
  });

  it("carries the principal, scope, expiry, serial and QR verification URL from the mandate", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    const back = Object.fromEntries(pass.storeCard.backFields.map((field: { key: string; value: string }) => [field.key, field.value]));

    expect(pass.serialNumber).toBe(mandate.serial);
    // #1036: a pass carries exactly one style key, and it is storeCard.
    expect(pass.storeCard).toBeDefined();
    expect(pass.generic).toBeUndefined();
    expect(pass.posterGeneric).toBeUndefined();
    expect(pass.expirationDate).toBe(EXPIRES);
    expect(pass.passTypeIdentifier).toBe("pass.xyz.paystage.vouch");
    expect(pass.teamIdentifier).toBe("TEAM12345");
    /**
     * The mock's field map (#pass-mock, 2026-12-03): the **agent** is the hero, the limit is subordinate, and each of per-purchase, window and
     * expiry gets its own lane. The certificate face's `UP TO` primary and `REMAINING TODAY` auxiliary are gone with it — the honest way to bring
     * remaining back is the live pass, not a dash.
     */
    // StoreCard allows one primary field: the limit leads.
    expect(pass.storeCard.primaryFields).toEqual([
      expect.objectContaining({ key: "limit", label: "UP TO", value: "$2.00" }),
    ]);
    /*
     * 2026-12-15 phone review: the strip is plain (Wallet paints the primary over it), so PER PURCHASE must not repeat
     * the primary, and the VERIFY/PASS short codes left the face because they did not resolve. The header logo
     * carries the wordmark, so logoText is off.
     */
    expect(pass.logoText).toBeUndefined();
    expect(pass.storeCard.secondaryFields).toEqual([
      expect.objectContaining({ key: "dailycap", label: "DAILY CAP", value: "$20.00" }),
      expect.objectContaining({ key: "expires", label: "EXPIRES", value: "1 Dec 2026" }),
      expect.objectContaining({ key: "actingfor", label: "ACTING FOR", value: "Northwind Ltd" }),
    ]);
    expect(pass.storeCard.auxiliaryFields).toEqual([
      expect.objectContaining({ key: "issuedby", label: "ISSUED BY", value: "PayStage" }),
      expect.objectContaining({ key: "fundedby", label: "FUNDED BY" }),
    ]);
    const auxiliary = Object.fromEntries(
      pass.storeCard.auxiliaryFields.map((f: { key: string; value: string }) => [f.key, f.value]),
    );
    // #937: the visible copy names the real principal and the funded-from default is account credits.
    expect(auxiliary.fundedby).toBe("account credits");
    expect(back.chain).toContain(`${mandate.principal} authorises the agent`);
    const backLabels = pass.storeCard.backFields.map((f: { label: string }) => f.label);
    expect(backLabels).toContain("LIMITS");
    expect(backLabels).toContain("CAN BUY / CANNOT");
    expect(backLabels).toContain("WHO IS ACCOUNTABLE");
    expect(backLabels).toContain("HOW TO CHECK IT");
    expect(backLabels).toContain("WHAT IS COMING");
    expect(pass.barcodes).toEqual([
      expect.objectContaining({
        format: "PKBarcodeFormatQR",
        message: `https://paystage.xyz/m/${mandate.serial}`,
        altText: mandate.serial,
      }),
    ]);
    expect(back.verify).toBe(verificationUrl(mandate.serial));
    expect(back.mandate).toBe(mandate.serial);

    // The visible copy is a spending pass: no "card" and no "credit" anywhere a holder can read.
    expect(stringValues(artifact.pass).join(" ")).not.toMatch(/\b(?:card|credit)\b/i);
  });

  it("prints the mandate's allowed payees on the back", async () => {
    const keys = await keypair();
    const mandate = await issue(
      {
        principal: "Northwind Ltd",
        agent: "shopping-agent-7",
        scope: {
          ...SCOPE,
          allowed_payees: ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],
        } as MandateScope,
        issued_at: ISSUED,
        expires_at: EXPIRES,
      },
      { privateKey: keys.privateKey, kid: keys.jwk.kid as string, now: new Date(ISSUED) },
    );
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    const back = Object.fromEntries(pass.storeCard.backFields.map((f: { key: string; value: string }) => [f.key, f.value]));
    expect(back.payees).toContain("0x209693Bc6afc0C5328bA36FaF03C514EF312287C");
  });

  it("names the mandate's own principal on the back, not a fixture company", async () => {
    const keys = await keypair();
    const mandate = await issue(
      {
        principal: "A Different Principal Ltd",
        agent: "shopping-agent-7",
        scope: SCOPE,
        issued_at: ISSUED,
        expires_at: EXPIRES,
      },
      { privateKey: keys.privateKey, kid: keys.jwk.kid as string, now: new Date(ISSUED) },
    );
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    const back = Object.fromEntries(pass.storeCard.backFields.map((f: { key: string; value: string }) => [f.key, f.value]));
    expect(back.chain).toContain("A Different Principal Ltd authorises the agent");
    expect(back.chain).not.toContain("Northwind");
  });

  it("keeps the pass images at Apple's sizes and keeps the PayStage mark off the pass", async () => {
    const consoleDir = new URL("../../../../apps/console/public/pass/", import.meta.url);
    const logo = await readFile(new URL("../assets/logo.png", import.meta.url));
    // PNG IHDR: width and height are big-endian at bytes 16..23.
    expect(logo.readUInt32BE(16)).toBe(160);
    expect(logo.readUInt32BE(20)).toBe(50);

    if (!existsSync(new URL("icon.png", consoleDir))) return;
    for (const name of ["icon.png", "icon@2x.png", "icon@3x.png", "strip.png"]) {
      const packaged = await readFile(new URL(`../assets/${name}`, import.meta.url));
      const rendered = await readFile(new URL(name, consoleDir));
      expect(packaged.equals(rendered), `${name} drifted from apps/console/public/pass`).toBe(true);
    }
    // The pass is the Vouch sibling brand: its logo is not the PayStage site wordmark.
    expect(logo.equals(await readFile(new URL("logo.png", consoleDir)))).toBe(false);
    // ...and the package's logo is the deep-ink wordmark for the white Wallet header, not the paper variant.
    const { sharp } = (await import("sharp")) as typeof import("sharp");
    const { data: logoPixels, info: logoInfo } = await sharp(logo).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let dark = 0;
    let opaque = 0;
    for (let i = 0; i < logoPixels.length; i += logoInfo.channels) {
      if (logoPixels[i + 3] < 128) continue;
      opaque += 1;
      if (logoPixels[i] + logoPixels[i + 1] + logoPixels[i + 2] < 3 * 128) dark += 1;
    }
    expect(opaque).toBeGreaterThan(200);
    expect(dark / opaque, "the Wallet logo must be dark ink on the white header").toBeGreaterThan(0.5);
  });
});

describe("@paystage/pass — a certificate is required, never faked", () => {
  it("fails closed with a named error when APPLE_PASS_CERT is absent", async () => {
    const { mandate } = await signedMandate();
    const savedCert = process.env.APPLE_PASS_CERT;
    const savedPassword = process.env.APPLE_PASS_CERT_PASSWORD;
    delete process.env.APPLE_PASS_CERT;
    delete process.env.APPLE_PASS_CERT_PASSWORD;
    try {
      await expect(buildApplePass(mandate, { now: NOW })).rejects.toMatchObject({
        name: "MissingPassCertificateError",
        code: "missing-pass-certificate",
      });
      await expect(buildApplePass(mandate, { now: NOW })).rejects.toThrow(/APPLE_PASS_CERT/);
    } finally {
      if (savedCert !== undefined) process.env.APPLE_PASS_CERT = savedCert;
      if (savedPassword !== undefined) process.env.APPLE_PASS_CERT_PASSWORD = savedPassword;
    }
  });

  it("names the password variable when the .p12 is supplied without a password", async () => {
    const { mandate } = await signedMandate();
    const savedPassword = process.env.APPLE_PASS_CERT_PASSWORD;
    delete process.env.APPLE_PASS_CERT_PASSWORD;
    try {
      await expect(
        buildApplePass(mandate, { certificatePath: fixture.path, now: NOW }),
      ).rejects.toBeInstanceOf(MissingPassCertificatePasswordError);
    } finally {
      if (savedPassword !== undefined) process.env.APPLE_PASS_CERT_PASSWORD = savedPassword;
    }
  });
});

describe("@paystage/pass — an inactive or unsigned mandate produces no pass", () => {
  it("refuses an object with no signature as invalid, not as an active mandate", async () => {
    const { mandate } = await signedMandate();
    const { signature: _signature, ...unsigned } = mandate;
    await expect(buildApplePass(unsigned as Mandate, { now: NOW })).rejects.toMatchObject({
      name: "InvalidMandateError",
      code: "invalid-mandate",
    });
  });

  it("refuses a revoked mandate, even with a signing certificate", async () => {
    const { mandate, keys } = await signedMandate();
    const revocation = await revoke(mandate, { privateKey: keys.privateKey, kid: "k-test", now: NOW });

    await expect(
      buildApplePass(mandate, {
        certificatePath: fixture.path,
        certificatePassword: fixture.password,
        now: NOW,
        revocations: [revocation],
      }),
    ).rejects.toMatchObject({ name: "InactiveMandateError", status: "revoked" });

    await expect(
      generatePass(mandate, {
        certificatePath: fixture.path,
        certificatePassword: fixture.password,
        issuerId: "3388000000000000000",
        now: NOW,
        revocations: [revocation],
      }),
    ).rejects.toMatchObject({ name: "InactiveMandateError", status: "revoked" });
  });

  it("refuses an expired mandate and one that has not started", async () => {
    const { mandate } = await signedMandate();
    await expect(buildApplePass(mandate, { now: new Date("2026-12-02T00:00:00Z") })).rejects.toMatchObject({
      name: "InactiveMandateError",
      status: "expired",
    });
    await expect(buildApplePass(mandate, { now: new Date("2026-10-01T00:00:00Z") })).rejects.toMatchObject({
      name: "InactiveMandateError",
      status: "not-yet-active",
    });
  });
});

describe("@paystage/pass — the Google object carries the same mandate", () => {
  it("emits a class and object with the same serial, principal and scope as the Apple face", async () => {
    const { mandate } = await signedMandate();
    const google = buildGoogleWalletPass(mandate, { issuerId: "3388000000000000000", now: NOW });
    const modules = Object.fromEntries(
      (google.object.textModulesData as { id: string; body: string }[]).map((module) => [module.id, module.body]),
    );

    expect(google.classObject.id).toBe("3388000000000000000.vouch-pass");
    expect(google.object.id).toBe(`3388000000000000000.${mandate.serial}`);
    expect(google.object).toMatchObject({
      classId: google.classId,
      state: "ACTIVE",
      barcode: {
        type: "QR_CODE",
        value: `https://paystage.xyz/m/${mandate.serial}`,
        alternateText: mandate.serial,
      },
    });
    expect(modules).toMatchObject({
      principal: "Northwind Ltd",
      per_payment: "$2.00",
      window: "$20.00 per 24h",
      expires: "1 Dec 2026",
      serial: mandate.serial,
      mandate: mandate.serial,
    });
    expect(stringValues(google.object).join(" ")).not.toMatch(/\b(?:card|credit)\b/i);
  });

  it("fails closed with a named error when no issuer id is set", async () => {
    const { mandate } = await signedMandate();
    const saved = process.env.GOOGLE_WALLET_ISSUER_ID;
    delete process.env.GOOGLE_WALLET_ISSUER_ID;
    try {
      expect(() => buildGoogleWalletPass(mandate, { now: NOW })).toThrow(MissingGoogleIssuerError);
      expect(() => buildGoogleWalletPass(mandate, { now: NOW })).toThrow(/GOOGLE_WALLET_ISSUER_ID/);
    } finally {
      if (saved !== undefined) process.env.GOOGLE_WALLET_ISSUER_ID = saved;
    }
  });

  it("refuses a revoked mandate before an object is built", async () => {
    const { mandate, keys } = await signedMandate();
    const revocation = await revoke(mandate, { privateKey: keys.privateKey, kid: "k-test", now: NOW });
    expect(() =>
      buildGoogleWalletPass(mandate, {
        issuerId: "3388000000000000000",
        now: NOW,
        revocations: [revocation],
      }),
    ).toThrow(/revoked/);
  });
});

/**
 * The pass says, on its back, that it cannot update itself (#503).
 *
 * A `.pkpass` is a signed snapshot. Without a PassKit web service — device registration, an `authenticationToken`, APNs — Wallet cannot
 * be told that a mandate was revoked, so the card on the phone keeps reading "active" after the server has revoked it. That is a real
 * limitation of the artefact, not a wording problem, and the honest fix that costs nothing is to say so where the holder will read it:
 * a field whose label is the sentence itself.
 *
 * The alternative (build the web service) is a separate row. What this test prevents is the limitation quietly disappearing from the
 * copy while the behaviour stays the same.
 */
describe("the card's liveness limit is stated, not implied", () => {
  it("carries a back field that says the card does not update", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    const back = Object.fromEntries(pass.storeCard.backFields.map((field: { key: string; value: string }) => [field.key, field.value]));
    const entry = pass.storeCard.backFields.find((f: { key: string }) => f.key === "liveness");

    expect(back.liveness, "no liveness field on the back").toBeTruthy();
    expect(String(entry?.label).toLowerCase()).toContain("does not update");
    expect(back.liveness.toLowerCase()).toContain("snapshot");
    expect(back.liveness.toLowerCase()).toContain("live answer");
  });
});

/**
 * The code printed under the QR is the serial, because that is the only thing the verify page resolves (#502).
 *
 * The old altText was `vch-000` — derived from the last three characters of the serial — which looks typeable and answers "unknown" if
 * you type it. A pass whose printed reference cannot resolve is worse than one with no reference, and the test pins the serial so the
 * two cannot drift apart again.
 */
describe("the printed reference resolves", () => {
  it("prints the serial under the QR, not a short code", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    expect(pass.barcodes).toHaveLength(1);
    expect(pass.barcodes[0].altText).toBe(mandate.serial);
    expect(pass.barcodes[0].message).toContain(encodeURIComponent(mandate.serial));
    // The unusable SHORT CODE field is gone from the style key.
    expect(pass.storeCard.backFields.map((f: { key: string }) => f.key)).not.toContain("code");
  });
});

/**
 * #719: a pass that is meant to be live carries the two PassKit web-service keys together.
 *
 * `webServiceURL` tells Wallet where to register the device; `authenticationToken` is the per-pass token
 * it sends back as `Authorization: ApplePass <token>`. One without the other is worse than neither: a URL
 * with no token makes Wallet register and be refused, and a token with no URL is never sent.
 */
describe("the live pass carries its web-service keys", () => {
  it("writes webServiceURL and authenticationToken into pass.json", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
      webServiceURL: "https://api.paystage.xyz",
      authenticationToken: "derived-token-for-this-serial",
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    expect(pass.webServiceURL).toBe("https://api.paystage.xyz");
    expect(pass.authenticationToken).toBe("derived-token-for-this-serial");
    // The back no longer claims a live pass cannot update.
    const liveness = pass.storeCard.backFields.find((field: { key: string }) => field.key === "liveness");
    expect(String(liveness?.label).toLowerCase()).toContain("updates");
    expect(JSON.stringify(pass.storeCard.backFields).toLowerCase()).not.toContain("does not update");
  });

  it("omits both keys when the web service is not configured, and keeps the snapshot caveat", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    expect(pass.webServiceURL).toBeUndefined();
    expect(pass.authenticationToken).toBeUndefined();
    const liveness = pass.storeCard.backFields.find((field: { key: string }) => field.key === "liveness");
    expect(String(liveness?.label).toLowerCase()).toContain("does not update");
  });

  it("omits both keys when only one half is supplied", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
      webServiceURL: "https://api.paystage.xyz",
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    expect(pass.webServiceURL).toBeUndefined();
    expect(pass.authenticationToken).toBeUndefined();
  });
});

describe("@paystage/pass — the WWDR G4 intermediate is part of the artefact", () => {
  it("is Apple's published certificate, not a lookalike", () => {
    const certificate = new X509Certificate(APPLE_WWDR_G4_PEM);
    expect(certificate.subject).toContain("Apple Worldwide Developer Relations Certification Authority");
    expect(certificate.subject).toContain("OU=G4");
    expect(certificate.issuer).toContain("Apple Root CA");
    expect(certificate.fingerprint).toBe(
      "9E:C5:BF:33:3B:04:47:DA:85:85:00:DD:46:60:86:54:A1:D1:25:38",
    );
    expect(certificate.fingerprint256).toBe(
      "EA:47:57:88:55:38:DD:8C:B5:9F:F4:55:6F:67:60:87:D8:3C:85:E7:09:02:C1:22:E4:2C:08:08:B5:BC:E1:4C",
    );
    expect(new Date(certificate.validTo).getUTCFullYear()).toBe(2030);
  });

  it("embeds the intermediate in the signature so a phone can build the chain", async () => {
    const { mandate } = await signedMandate();
    const artifact = await buildApplePass(mandate, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const contentInfo = pkijs.ContentInfo.fromBER(toArrayBuffer(readZipEntry(artifact.buffer, "signature")));
    const signedData = new pkijs.SignedData({ schema: contentInfo.content });
    const subjects = (signedData.certificates ?? []).map((certificate) =>
      certificate.subject.typesAndValues
        .filter((item) => item.type === "2.5.4.3")
        .map((item) => String(item.value.valueBlock.value))
        .join(" "),
    );
    expect(subjects.join("\n")).toContain("Apple Worldwide Developer Relations");
  });
});

describe("@paystage/pass — a stored pass record, without inventing a mandate", () => {
  const record = {
    serial: "4c9f7d99-d5a6-4dce-a828-cc8834a69ae7",
    principal: "this account",
    agent: "your agent",
    perPayment: "0.50",
    windowAmount: "5.00",
    windowSeconds: 86_400,
    issuedAt: "2026-12-13T00:00:00.000Z",
    expiresAt: "2027-01-12T00:00:00.000Z",
  };

  it("carries the stored limits, the serial QR and an expirationDate", async () => {
    const artifact = await buildStoredApplePass(record, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    expect(pass.storeCard).toBeDefined();
    expect(pass.serialNumber).toBe(record.serial);
    expect(pass.expirationDate).toBe(record.expiresAt);
    expect(pass.voided).toBeUndefined();
    expect(pass.barcodes[0]).toEqual(
      expect.objectContaining({
        message: `https://paystage.xyz/m/${record.serial}`,
        altText: record.serial,
      }),
    );
    expect(pass.storeCard.secondaryFields).toEqual([
      expect.objectContaining({ key: "dailycap", value: "$5.00" }),
      expect.objectContaining({ key: "expires", value: "12 Jan 2027" }),
      expect.objectContaining({ key: "actingfor", value: "this account" }),
    ]);
    // The copy must not claim a signature the row does not have.
    expect(JSON.stringify(pass).toLowerCase()).not.toContain("signed mandate");
  });

  it("prints the lifetime cap, the 24h window, the network and the named payees as native fields", async () => {
    const withEnvelope = {
      ...record,
      totalCap: "50.00",
      totalWindowDays: 30,
      payees: ["0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae", "0x209693bc6afc0c5328ba36faf03c514ef312287c"],
      allowedNetworks: ["eip155:8453"],
    };
    const artifact = await buildStoredApplePass(withEnvelope, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    const back = Object.fromEntries(
      pass.storeCard.backFields.map((field: { key: string; value: string }) => [field.key, field.value]),
    );
    expect(pass.storeCard.headerFields).toEqual([
      expect.objectContaining({ key: "networks", label: "NETWORKS", value: "Base" }),
    ]);
    expect(pass.storeCard.secondaryFields).toEqual([
      expect.objectContaining({ key: "dailycap", value: "$5.00" }),
      expect.objectContaining({ key: "totalcap", label: "LIFETIME CAP", value: "$50.00 per 30d" }),
      expect.objectContaining({ key: "expires", value: "12 Jan 2027" }),
      expect.objectContaining({ key: "actingfor", value: "this account" }),
    ]);
    expect(back.limits).toContain("$50.00 per 30d");
    expect(back.payees).toContain("0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae");
    expect(artifact.face.networkLine).toBe("Base");
    expect(artifact.face.payees).toHaveLength(2);
  });

  it("prints Base for [\"eip155:8453\"] and prints no network line for an empty array", async () => {
    const base = await buildStoredApplePass(
      { ...record, allowedNetworks: ["eip155:8453"] },
      { certificatePath: fixture.path, certificatePassword: fixture.password, now: NOW },
    );
    expect(base.face.networkLine).toBe("Base");
    expect(JSON.parse(base.passJson.toString("utf8")).storeCard.headerFields).toEqual([
      { key: "networks", label: "NETWORKS", value: "Base" },
    ]);

    const empty = await buildStoredApplePass(
      { ...record, allowedNetworks: [] },
      { certificatePath: fixture.path, certificatePassword: fixture.password, now: NOW },
    );
    expect(empty.face.networkLine).toBeNull();
    const emptyPass = JSON.parse(empty.passJson.toString("utf8"));
    expect(emptyPass.storeCard.headerFields).toEqual([]);
    expect(JSON.stringify(emptyPass)).not.toContain("NETWORKS");
  });

  it("reads the network line from a signed mandate and prints none when allowed_networks is absent or empty", async () => {
    const withNetwork = await signedMandate({ scope: { ...SCOPE, allowed_networks: ["eip155:8453"] } });
    expect(passFace(withNetwork.mandate).networkLine).toBe("Base");

    const absent = await signedMandate();
    expect(passFace(absent.mandate).networkLine).toBeNull();

    const emptyMandate: Mandate = { ...absent.mandate, scope: { ...SCOPE, allowed_networks: [] } };
    expect(passFace(emptyMandate).networkLine).toBeNull();
  });

  it("marks a revoked stored pass voided instead of refusing or looking fresh", async () => {
    const artifact = await buildStoredApplePass(record, {
      certificatePath: fixture.path,
      certificatePassword: fixture.password,
      now: NOW,
      voided: true,
    });
    const pass = JSON.parse(artifact.passJson.toString("utf8"));
    expect(pass.voided).toBe(true);
    // A future expirationDate is retained: voided is the state, expiry is still the row's own date.
    expect(pass.expirationDate).toBe(record.expiresAt);
  });

  it("accepts a base64 .p12, which is how the Worker receives it", async () => {
    const base64 = (await readFile(fixture.path)).toString("base64");
    const artifact = await buildStoredApplePass(record, {
      certificateBase64: base64,
      certificatePassword: fixture.password,
      now: NOW,
    });
    expect(artifact.buffer.length).toBeGreaterThan(1_000);
    expect(artifact.filename).toBe(`${record.serial}.pkpass`);
  });

  it("refuses a revoked mandate unless the caller explicitly asks for a voided card", async () => {
    const { mandate, keys } = await signedMandate();
    const revocation = await revoke(mandate, { privateKey: keys.privateKey, kid: "k-test", now: NOW });
    await expect(
      buildApplePass(mandate, {
        certificatePath: fixture.path,
        certificatePassword: fixture.password,
        now: NOW,
        revocations: [revocation],
        voided: true,
      }),
    ).resolves.toMatchObject({ face: { serial: mandate.serial } });
  });
});
