/**
 * The per-pass Apple Wallet web-service token (#1038).
 *
 * A pass that advertises `webServiceURL` makes Wallet call `/v1/passes/...` and echo the **per-pass**
 * `authenticationToken` as `Authorization: ApplePass <token>`. The token is minted here, once, when the row is
 * written, and stored in `vouchguard_passes.authentication_token`; the web service (`apps/hosted`) reads that
 * column with the service role and compares it in constant time.
 *
 * Why store a random value instead of deriving it from a deployment secret: a derived token changes for every
 * pass when the secret rotates, which silently strands every installed card; and the serial alone must not be
 * enough to compute a credential. A random 32-byte value is 64 hex characters, well above Apple's practical
 * floor and this row's 16-character minimum.
 *
 * The token is a credential, and this module is the only place it is created:
 *  - it is never written to a log, an error body or a dashboard response;
 *  - it is not put into the `.pkpass` in this row — `webServiceURL`/`authenticationToken` stay off the bundle
 *    until "fields on" (the step after #1038), because a card that registers against an endpoint before the
 *    fields are tested on a device is the failure the row exists to avoid.
 */

/** The row's minimum. Anything shorter is refused by the verifier rather than treated as a weak token. */
export const PASS_AUTHENTICATION_TOKEN_MIN_LENGTH = 16;

const TOKEN_BYTES = 32;

function hex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/**
 * A fresh 64-hex-character token. `crypto.getRandomValues` is WebCrypto, available in the Worker and in the
 * `node --test` runner this app uses; no dependency and no fallback to a weaker source.
 */
export function generatePassAuthenticationToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return hex(bytes);
}

/**
 * Whether a stored value is usable as a token: a string at or above the row's 16-character floor.
 *
 * The verifier refuses a shorter/blank value with 401 (fail closed) rather than accepting it. This is not a
 * password-strength estimate; the floor is a contract, and 64-hex generation is the only writer.
 */
export function isUsablePassAuthenticationToken(value: unknown): value is string {
  return typeof value === "string" && value.length >= PASS_AUTHENTICATION_TOKEN_MIN_LENGTH && value.trim() === value;
}
