/**
 * Keys for the private rail.
 *
 * A deployment should set `MINT402_PRIVACY_PASS_KEY` to a base64 PKCS#8 RSA-2048 private key (the public half is
 * derived from it). When it is absent — local builds and tests — an ephemeral key is generated for this process and
 * the choice is stated on the privacy page: a token issued by one process is not valid in another. That is a
 * development fallback, not a production key.
 *
 * The Cashu keyset is derived in `cashu.ts` from `MINT402_CASHU_MINT_SECRET` (64 hex chars) with the same
 * ephemeral-if-absent rule.
 */
import { createPrivateKey, createPublicKey } from "node:crypto";

import { publicVerif } from "@cloudflare/privacypass-ts";

import { MINT_HOST } from "@/lib/mint/config";

export const PRIVACY_PASS_ISSUER_NAME = MINT_HOST;
/** Token lifetime advertised in the challenge; the redemption context is derived per endpoint and price by the caller. */
export const PRIVACY_PASS_MAX_AGE_SECONDS = 3600;

export interface PrivacyPassIssuer {
  issuer: publicVerif.Issuer;
  publicKeyBytes: Uint8Array;
  issuerName: string;
}

let cached: Promise<PrivacyPassIssuer> | null = null;

async function importConfiguredKey(encoded: string): Promise<{ privateKey: CryptoKey; publicKey: CryptoKey }> {
  const privateDer = Buffer.from(encoded.trim(), "base64");
  if (privateDer.length === 0) throw new Error("MINT402_PRIVACY_PASS_KEY is empty");
  // Node derives the public half from the PKCS#8 private key; the WebCrypto import below is the blind-RSA key type.
  const privateKeyObject = createPrivateKey({ key: privateDer, format: "der", type: "pkcs8" });
  const publicKeyObject = createPublicKey(privateKeyObject);
  const publicDer = publicKeyObject.export({ format: "der", type: "spki" });
  const algorithm = { name: "RSA-PSS", hash: "SHA-384" } as const;
  const privateKey = await crypto.subtle.importKey("pkcs8", privateDer, algorithm, true, ["sign"]);
  const publicKey = await crypto.subtle.importKey("spki", publicDer, algorithm, true, ["verify"]);
  return { privateKey, publicKey };
}

async function generateKey(): Promise<{ privateKey: CryptoKey; publicKey: CryptoKey }> {
  const pair = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSSZero, {
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  });
  return { privateKey: pair.privateKey, publicKey: pair.publicKey };
}

/** Lazily load (or generate for local development) the Blind-RSA issuer. */
export function getPrivacyPassIssuer(): Promise<PrivacyPassIssuer> {
  if (!cached) {
    cached = (async () => {
      const configured = process.env.MINT402_PRIVACY_PASS_KEY?.trim();
      const keys = configured ? await importConfiguredKey(configured) : await generateKey();
      const issuer = new publicVerif.Issuer(
        publicVerif.BlindRSAMode.PSSZero,
        PRIVACY_PASS_ISSUER_NAME,
        keys.privateKey,
        keys.publicKey,
      );
      const publicKeyBytes = await publicVerif.getPublicKeyBytes(keys.publicKey);
      return { issuer, publicKeyBytes, issuerName: PRIVACY_PASS_ISSUER_NAME };
    })().catch((error) => {
      cached = null;
      throw error;
    });
  }
  return cached;
}

/** Test seam: regenerate the key so tests can prove that a token from another issuer is refused. */
export function resetPrivacyPassIssuerForTests(): void {
  cached = null;
}
