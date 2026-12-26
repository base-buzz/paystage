/**
 * The reverse fixture for #2016: a source file where an env var is read as *code*, not as text.
 *
 * `check-env-vars` must keep failing on this one. If stripping string literals ever goes too far
 * and blanks a real read, the seller-pay snippet test would still pass and this one would go
 * quiet too — which would be a guard that only proves its own happy path. The name is deliberately
 * one that appears nowhere in SECURITY.md or apps/hosted/README.md, so the only correct answer for
 * this file is "read in code but not named in SECURITY.md or apps/hosted/README.md".
 */

export function accountFromEnv(): string {
  const key = process.env.PAYER_PRIVATE_KEY;
  if (!key) throw new Error("PAYER_PRIVATE_KEY is required to sign");
  return key;
}
