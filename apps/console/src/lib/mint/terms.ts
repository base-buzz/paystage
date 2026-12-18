/**
 * The terms a seller accepts when they mint, the hash that proves which version they accepted, and the small pure
 * validator both the wizard and `POST /api/mint` use.
 *
 * **Why the hash is a constant and not computed at request time.** The text below is the version a seller read. The
 * hash in the mint row has to name that exact text; recomputing it from a mutable string at request time would make
 * the record agree with whatever the text had become, which is the failure acceptance records exist to prevent.
 * `tests/mint-consent.test.ts` recomputes the SHA-256 over `MINT_TERMS_TEXT` and fails when the two drift.
 *
 * The wallet here is the address the seller says accepted the terms. It is recorded, not verified as an identity
 * (there is no sign-in at mint); it is the address a wallet block can name later if the service is abused.
 */
export const MINT_TERMS_VERSION = "mint402-terms-2026-12-15";

/** The page a seller reads before accepting. On mint402.xyz `/policy` rewrites here; the path works on every host. */
export const MINT_TERMS_POLICY_PATH = "/mint/policy";
export const MINT_TERMS_POLICY_URL = "https://mint402.xyz/policy";

/**
 * Canonical terms text. Do not edit without bumping the version and regenerating `MINT_TERMS_HASH`; the test pins
 * both directions and the mint row records the version, hash and acceptance time.
 */
export const MINT_TERMS_TEXT = [
  `mint402 terms, version ${MINT_TERMS_VERSION}.`,
  "",
  "By minting an endpoint on mint402 you accept and record all of the following:",
  "",
  "1. You are responsible for the source URL you submit, the data it returns, and every claim you make about it. mint402 is a 402 wrapping service, not the publisher of your data.",
  "2. You have the right to redistribute that data, or you accept liability if you do not. mint402 does not license the data, claim rights in it, or check that you are allowed to resell it.",
  "3. mint402 does not verify that the data is accurate, complete, lawful, current or of any particular quality, and does not rank, filter, approve or endorse your endpoint.",
  "4. mint402 hosts the 402 endpoint and is the merchant of record for the settlement; it does not guarantee delivery, uptime or that a buyer will pay.",
  "5. mint402 may suspend or remove a hosted endpoint in response to a specific complaint or a report of illegal content, and may stop a wallet that abuses the service from minting again.",
  "6. Quality is the market's business. Legality is not: an endpoint reported for illegal content is stopped through the published illegal-content path, where a named operator makes the decision within the stated response time.",
  "7. Every mint records the wallet address that accepted these terms, the source URL, the time of acceptance, the terms version and the SHA-256 hash of this text.",
].join("\n");

/**
 * SHA-256 of `MINT_TERMS_TEXT` (UTF-8), lowercase hex. Pinned by `tests/mint-consent.test.ts`.
 */
export const MINT_TERMS_HASH = "eabda499b6bb347735f889efbb2f6a81117e9ef197abd771ebe6c01e8f3e7f6b";

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** A valid EVM wallet address, lower-cased; null for anything else. */
export function normalizeWallet(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return EVM_ADDRESS_RE.test(value) ? value.toLowerCase() : null;
}

export type AcceptanceFailure = "invalid_wallet" | "terms_not_accepted" | "terms_changed";

export type AcceptanceCheck =
  | { ok: true; wallet: string; termsHash: string; termsVersion: string }
  | { ok: false; reason: AcceptanceFailure; detail: string };

/**
 * Validate the three values a mint POST must carry: a wallet, an explicit acceptance flag, and the hash of the terms
 * text the seller actually saw. A stale page that sends yesterday's hash is refused (`terms_changed`) instead of
 * having today's acceptance recorded against it.
 */
export function checkMintAcceptance(input: {
  wallet?: unknown;
  termsAccepted?: unknown;
  termsHash?: unknown;
}): AcceptanceCheck {
  const wallet = normalizeWallet(input.wallet);
  if (!wallet) {
    return {
      ok: false,
      reason: "invalid_wallet",
      detail: "wallet must be a 0x-prefixed 20-byte EVM address",
    };
  }
  if (input.termsAccepted !== true) {
    return {
      ok: false,
      reason: "terms_not_accepted",
      detail: "terms must be accepted at mint: send termsAccepted: true and the hash of the terms you read",
    };
  }
  const hash = typeof input.termsHash === "string" ? input.termsHash.trim().toLowerCase() : "";
  if (!hash) {
    return {
      ok: false,
      reason: "terms_not_accepted",
      detail: `termsHash is required; the current terms hash is ${MINT_TERMS_HASH}`,
    };
  }
  if (hash !== MINT_TERMS_HASH) {
    return {
      ok: false,
      reason: "terms_changed",
      detail: `the terms changed since the page loaded (current hash ${MINT_TERMS_HASH}); read them again and re-accept`,
    };
  }
  return { ok: true, wallet, termsHash: MINT_TERMS_HASH, termsVersion: MINT_TERMS_VERSION };
}
