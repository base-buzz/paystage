/**
 * The per-pass authentication token Wallet sends to the pass web service (#1038, replacing #719's derivation).
 *
 * A pass carries `authenticationToken`; Wallet echoes it on every web-service call as
 * `Authorization: ApplePass <token>`. The token is **per pass**, not per deployment: it is minted when the
 * row is written (`issuePass` in `apps/vouchguard`) and stored in `vouchguard_passes.authentication_token`.
 * The verifier reads that value through the service role (`pass-record-store.ts`) and compares it here.
 *
 * Why stored instead of derived: the row owns the credential. Rotating a deployment secret must not silently
 * invalidate every installed card, and the serial alone must not be enough to compute the token. The stored
 * value is 32 random bytes (64 hex chars); the row's floor is 16 characters, enforced on both sides.
 *
 * **Constant-time comparison.** Both sides are SHA-256'd first, then every byte of the two 32-byte digests is
 * XOR-accumulated without an early exit. Hashing first fixes the loop length, so a presented token's length
 * (or a shared prefix) does not change the work done. This is the same construction `service-auth.ts` uses,
 * and it is equivalent to `crypto.timingSafeEqual` on the digests: no byte-dependent branch before the final
 * boolean. The plaintext token is never compared in the clear.
 *
 * A stored token shorter than 16 characters is refused (401, fail closed) rather than accepted as a weaker
 * credential. This module holds no secret: the expected value arrives from the store at request time and is
 * never logged.
 */

export const PASS_AUTH_SCHEME = "ApplePass";

/** The row's minimum, mirrored from `apps/vouchguard/src/lib/pass-token.ts`. */
export const PASS_AUTHENTICATION_TOKEN_MIN_LENGTH = 16;

const encoder = new TextEncoder();

/**
 * The token from an `Authorization` header, or null when the header names no token.
 *
 * `ApplePass` is case-insensitive on the wire; the token itself is compared exactly. A bare `Bearer` token is
 * accepted too, because a test harness or proxy may strip the PassKit scheme; the value still has to match.
 */
export function presentedPassToken(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match = /^(?:ApplePass|Bearer)[ \t]+(\S+)$/i.exec(header.trim());
  return match === null ? null : (match[1] ?? null);
}

/** A stored token the verifier will consider at all: a string at or above the 16-character floor. */
export function isUsablePassAuthenticationToken(value: unknown): value is string {
  return typeof value === "string" && value.length >= PASS_AUTHENTICATION_TOKEN_MIN_LENGTH && value.trim() === value;
}

/** Constant-time compare after both values are SHA-256'd, matching `service-auth.ts`. */
export async function passTokenEquals(presented: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(presented)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

/**
 * True only when the presented header carries exactly the stored token for this pass.
 *
 * A missing/short stored token is a refusal, never an accept: a deployment that has not applied the additive
 * migration answers 401 (the pass cannot authenticate) rather than treating every caller as authorised.
 */
export async function authenticatePassToken(
  authorization: string | undefined,
  expected: string | null | undefined,
): Promise<boolean> {
  const presented = presentedPassToken(authorization);
  if (presented === null) return false;
  if (!isUsablePassAuthenticationToken(expected)) return false;
  return passTokenEquals(presented, expected);
}
