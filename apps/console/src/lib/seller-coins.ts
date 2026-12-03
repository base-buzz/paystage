/**
 * The coin field on a seller row (#650).
 *
 * **What this can and cannot claim.** A seller may have a pump.fun coin; a public index says so, and that is a fact about the
 * chain, not about us. So the field is **read-only and sourced**: a ticker and a link when a registry entry exists, and nothing
 * when it does not — never a placeholder ticker, and never a word that implies we made, back or endorse a token. The registry is
 * empty until an entry is verified against the public index, which is why the default render is the `no token` chip.
 *
 * The row's gate is explicit: reading a public index is free; **creating, buying or promoting a coin is `money`** and is not this
 * field. Nothing here can write, sign or spend.
 */

export interface SellerCoin {
  /** The pump.fun or equivalent ticker, without the `$`. */
  ticker: string;
  /** Public, verifiable link to the coin's page. */
  url: string;
  /** The chain the token lives on, as published by the index. */
  chain: string;
  /** ISO date the entry was verified against the public index. */
  verifiedOn: string;
}

/**
 * Verified seller → coin entries. Empty by default: an entry is added only after a human checks the public index, because a wrong
 * ticker on a seller's row is a false statement about someone else's business.
 */
export const SELLER_COINS: Readonly<Record<string, SellerCoin>> = {};

/** The label every rendered coin carries, so the field never reads as an endorsement. */
export const COIN_PROVENANCE = "sourced from the chain, not from us";

/** Why a row shows no coin: absence is a fact with a reason, not an empty cell. */
export const NO_COIN_REASON = "no coin in the public index";

/** The coin for a host, normalised for the host's case, or null when the registry has none. */
export function coinFor(host: string | null | undefined, registry: Readonly<Record<string, SellerCoin>> = SELLER_COINS): SellerCoin | null {
  if (!host) return null;
  const entry = registry[host.trim().toLowerCase()];
  if (!entry) return null;
  if (!entry.ticker || !entry.url) return null;
  return entry;
}

/** The chip text for a row: the ticker when there is a coin, the reason when there is not. */
export function coinLabel(coin: SellerCoin | null): string {
  return coin ? `$${coin.ticker}` : NO_COIN_REASON;
}
