/**
 * The signing half of the pass-creation API (#1069).
 *
 * `@paystage/pass` already builds and signs a `.pkpass` from a verified mandate; this module supplies
 * the three things a Worker cannot get from a file: the PKCS#12 bytes, the password, and the ten
 * vault pass images (#1521). The certificate and password are Wrangler secrets (`APPLE_PASS_CERT_B64`,
 * `APPLE_PASS_CERT_PASSWORD`); the images are inlined by `scripts/gen-pass-assets.mjs` from the
 * package copy, so the Worker's pass face is the same bytes the package renders.
 *
 * **The pass also carries Apple's web-service keys.** `webServiceURL` and a per-pass
 * `authenticationToken` are written together, derived from `PASS_AUTH_SECRET` and the serial by
 * `pass-auth.ts`, so the fetch route can refuse a token minted for another serial. A deployment with
 * no `PASS_AUTH_SECRET` does not emit a half-configured web service: it omits both and the pass is a
 * signed snapshot, exactly as the package specifies.
 *
 * The issuer key that authorises a mint is identity, not payment: it names the business allowed to
 * issue a pass; it holds no balance and moves no money.
 */

import type { Mandate } from "@paystage/mandate";
import { buildApplePass, loadSigningIdentity, type PassAssets } from "@paystage/pass";
import { derivePassAuthenticationToken } from "./pass-auth.js";
import { PASS_ASSETS } from "./generated/pass-assets.js";

export interface SignedPass {
  bytes: Uint8Array;
  filename: string;
  passTypeIdentifier: string;
  serialNumber: string;
}

export interface PassSigner {
  /** The Pass Type ID this deployment signs with. Lets the route answer a duplicate before signing. */
  passTypeIdentifier(): Promise<string>;
  sign(mandate: Mandate, options?: { now?: Date }): Promise<SignedPass>;
}

export interface PassSignerEnv {
  APPLE_PASS_CERT_B64?: string;
  APPLE_PASS_CERT_PASSWORD?: string;
  PASS_AUTH_SECRET?: string;
  PASS_WEB_SERVICE_URL?: string;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

/** Base64 of a `.pkpass` as an artifact row stores it. Exported for the read adapter. */
export function base64ToPassBytes(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, "");
  return Uint8Array.from(atob(clean), (character) => character.charCodeAt(0));
}

function decodeBase64(text: string): Uint8Array {
  return base64ToPassBytes(text);
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function assets(): PassAssets {
  return {
    icon: Buffer.from(decodeBase64(PASS_ASSETS.icon)),
    icon2x: Buffer.from(decodeBase64(PASS_ASSETS.icon2x)),
    icon3x: Buffer.from(decodeBase64(PASS_ASSETS.icon3x)),
    logo: Buffer.from(decodeBase64(PASS_ASSETS.logo)),
    logo2x: Buffer.from(decodeBase64(PASS_ASSETS.logo2x)),
    strip: Buffer.from(decodeBase64(PASS_ASSETS.strip)),
    strip2x: Buffer.from(decodeBase64(PASS_ASSETS.strip2x)),
    background: Buffer.from(decodeBase64(PASS_ASSETS.background)),
    background2x: Buffer.from(decodeBase64(PASS_ASSETS.background2x)),
    background3x: Buffer.from(decodeBase64(PASS_ASSETS.background3x)),
  };
}

/**
 * The deployment signer, or undefined when the certificate or its password is unset.
 *
 * A missing certificate is not an error until a caller mints: the rest of the Worker keeps working,
 * and the mint route answers 503 `pass_creation_not_configured` with the variable names. The identity
 * is parsed once per isolate because PKCS#12 parsing is the expensive part and the certificate does
 * not change between requests.
 */
export function createDefaultPassSigner(env: PassSignerEnv): PassSigner | undefined {
  if (!nonEmpty(env.APPLE_PASS_CERT_B64) || !nonEmpty(env.APPLE_PASS_CERT_PASSWORD)) return undefined;
  const certificateBase64 = env.APPLE_PASS_CERT_B64;
  const certificatePassword = env.APPLE_PASS_CERT_PASSWORD;
  const passAuthSecret = nonEmpty(env.PASS_AUTH_SECRET) ? env.PASS_AUTH_SECRET : undefined;
  const webServiceURL = nonEmpty(env.PASS_WEB_SERVICE_URL) ? env.PASS_WEB_SERVICE_URL.trim() : undefined;
  const passAssets = assets();

  let identity: ReturnType<typeof loadSigningIdentity> | undefined;
  const load = () => {
    identity ??= loadSigningIdentity({ certificateBase64, certificatePassword });
    return identity;
  };

  return {
    async passTypeIdentifier(): Promise<string> {
      return (await load()).passTypeIdentifier;
    },

    async sign(mandate: Mandate, options: { now?: Date } = {}): Promise<SignedPass> {
      const loaded = await load();
      // The token is per pass, and both web-service keys are present or neither is.
      const authenticationToken =
        passAuthSecret === undefined || webServiceURL === undefined
          ? undefined
          : await derivePassAuthenticationToken(passAuthSecret, loaded.passTypeIdentifier, mandate.serial);

      const artifact = await buildApplePass(mandate, {
        certificateBase64,
        certificatePassword,
        assets: passAssets,
        ...(options.now === undefined ? {} : { now: options.now }),
        ...(webServiceURL === undefined || authenticationToken === undefined
          ? {}
          : { webServiceURL, authenticationToken }),
      });

      return {
        bytes: new Uint8Array(artifact.buffer),
        filename: artifact.filename,
        passTypeIdentifier: artifact.pass.passTypeIdentifier as string,
        serialNumber: artifact.pass.serialNumber as string,
      };
    },
  };
}

export const passBytesToBase64 = encodeBase64;
