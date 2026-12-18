/**
 * The config mint402 needs at deploy time, and the default that makes a local build checkable.
 *
 * `payTo` is the one value the minted challenge cannot derive: it is where the seller's money goes. The default is the
 * project's published receiving address — the same address `/api/try` and the payments page already use — so a page
 * built locally names a real address instead of a placeholder. A deployment that wants a different collector sets
 * `MINT402_PAY_TO`; an invalid value is refused rather than silently replaced.
 */
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
/** Base58 (Bitcoin alphabet), 32–44 characters: a syntactically valid Solana address, not an EVM one. */
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** The project's published treasury address (`lib/payments-incoming.generated.json`, `/api/try`). */
export const DEFAULT_MINT_PAY_TO = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";

export type MintPayToSource = "seller" | "default";

export type ResolveMintPayTo =
  | { ok: true; payTo: string; source: MintPayToSource }
  | { ok: false; reason: "invalid_pay_to" | "unsupported_pay_to_chain" | "bad_config"; detail: string };

export function mintPayTo(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.MINT402_PAY_TO?.trim();
  if (!raw) return DEFAULT_MINT_PAY_TO;
  if (!ADDRESS_RE.test(raw)) throw new Error("MINT402_PAY_TO is not a 0x-prefixed 20-byte address");
  return raw;
}

function defaultMintPayTo(env: NodeJS.ProcessEnv): ResolveMintPayTo {
  try {
    return { ok: true, payTo: mintPayTo(env), source: "default" };
  } catch (error) {
    return {
      ok: false,
      reason: "bad_config",
      detail: error instanceof Error ? error.message : "MINT402_PAY_TO is not a 0x-prefixed 20-byte address",
    };
  }
}

/**
 * Resolve the pay_to a mint should name in its challenge.
 *
 * A seller may supply their own address (#1295); when they leave it out or blank, the deployment's configured
 * `MINT402_PAY_TO` (or the published treasury) stays the payee so internal mints do not change behaviour.
 *
 * Only Base (`eip155:8453`) USDC challenges are minted here. The EVM address is kept as supplied (EIP-55 checksums are
 * case-sensitive presentation; comparisons are case-insensitive). A Solana address is a valid address on its own
 * chain but cannot be paid by this Base-only endpoint, so it is refused with that reason instead of being written
 * into an EVM challenge where no Base payer could pay it.
 */
export function resolveMintPayTo(raw: unknown, env: NodeJS.ProcessEnv = process.env): ResolveMintPayTo {
  if (raw === undefined || raw === null) return defaultMintPayTo(env);
  if (typeof raw !== "string") {
    return { ok: false, reason: "invalid_pay_to", detail: "pay_to must be a string address" };
  }
  const text = raw.trim();
  if (!text) return defaultMintPayTo(env);
  if (ADDRESS_RE.test(text)) return { ok: true, payTo: text, source: "seller" };
  if (SOLANA_ADDRESS_RE.test(text)) {
    return {
      ok: false,
      reason: "unsupported_pay_to_chain",
      detail:
        "pay_to is a Solana address, but this endpoint settles on Base (eip155:8453) USDC only; supply a 0x-prefixed 20-byte address",
    };
  }
  return {
    ok: false,
    reason: "invalid_pay_to",
    detail: "pay_to must be a 0x-prefixed 20-byte address (40 hex characters after 0x)",
  };
}

/** The host whose root is the mint page. Kept beside payTo because both are deployment decisions. */
export const MINT_HOST = "mint402.xyz";
