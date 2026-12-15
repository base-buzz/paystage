/**
 * The config mint402 needs at deploy time, and the default that makes a local build checkable.
 *
 * `payTo` is the one value the minted challenge cannot derive: it is where the seller's money goes. The default is the
 * project's published receiving address — the same address `/api/try` and the payments page already use — so a page
 * built locally names a real address instead of a placeholder. A deployment that wants a different collector sets
 * `MINT402_PAY_TO`; an invalid value is refused rather than silently replaced.
 */
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** The project's published treasury address (`lib/payments-incoming.generated.json`, `/api/try`). */
export const DEFAULT_MINT_PAY_TO = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";

export function mintPayTo(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.MINT402_PAY_TO?.trim();
  if (!raw) return DEFAULT_MINT_PAY_TO;
  if (!ADDRESS_RE.test(raw)) throw new Error("MINT402_PAY_TO is not a 0x-prefixed 20-byte address");
  return raw;
}

/** The host whose root is the mint page. Kept beside payTo because both are deployment decisions. */
export const MINT_HOST = "mint402.xyz";
