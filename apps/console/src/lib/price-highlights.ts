/**
 * The two figures on the price page that must never be typed (#958).
 *
 *  - **the pass cap** — the ceilings a Vouch pass carries. A pass is a rendering of a signed mandate
 *    (`docs/specs/mandate.md`), and the mandate's `scope.per_payment` / `scope.window_amount` are the
 *    per-payment and per-window ceilings (`packages/mandate/src/types.ts`). The committed demo pass
 *    archive is the source of the rendered numbers; this module only shapes the generated record.
 *  - **the three cheapest endpoints** — selected by `scripts/lib/x402-sellers.mjs` from the same two
 *    committed artefacts `/.well-known/x402` uses (#956): a quoted price from
 *    `provider-resources.generated.json` and a chain/asset pay pair from
 *    `market-chain-split-addresses.json`.
 *
 * Every price string is produced by #944's `formatPrice`, so the chain and asset precede the `$` and
 * a bare dollar figure is a thrown error rather than a render. Dates come from the artefacts, never
 * from the wall clock.
 */

import PRICE_HIGHLIGHTS from "@/lib/price-highlights.generated.json";
import { formatPrice } from "@/lib/price-label";
import { chainLabel } from "@/lib/market-chain-split";

export interface PassCapCeiling {
  id: string;
  label: string;
  amount: string;
  amountText: string;
  window: string | null;
  rule: string;
}

export interface PassCap {
  schema: string;
  unit: string;
  caps: PassCapCeiling[];
  pass: {
    serial: string;
    description: string | null;
    archive: string;
    passJsonSha1: string;
    committedOn: string;
  };
  sources: { meaning: string; archive: string; field: string };
}

export interface CheapestEndpoint {
  rank: number;
  host: string;
  name: string;
  priceUsd: number;
  priceText: string;
  chain: string;
  asset: string;
  payTo: string | null;
  url: string | null;
  method: string | null;
  path: string | null;
  priceAsOf: string | null;
  payPairAsOf: string | null;
}

export interface PriceHighlights {
  schema: string;
  sources: {
    prices: { file: string; capturedOn: string | null; detailReadOn: string | null };
    payPairs: { file: string; generatedAt: string | null };
    passCap: { file: string; committedOn: string };
  };
  selection: string;
  passCap: PassCap;
  cheapest: CheapestEndpoint[];
}

export const PRICE_HIGHLIGHT_RECORD = PRICE_HIGHLIGHTS as unknown as PriceHighlights;

/**
 * Known asset contracts. The seller document records the asset **address** from the 402, which is the
 * precise thing to publish; the page also needs the ticker the reader recognises. An address absent
 * from this map is not guessed at — such a row falls back to the explicit `aggregate:` label, which
 * says the record carried an address rather than inventing a ticker for it.
 */
const ASSET_SYMBOLS: Record<string, string> = {
  // USDC, per chain (Circle's canonical contracts).
  "eip155:8453:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "USDC",
  "eip155:42161:0xaf88d065e77c8cc2239327c5edb3a432268e5831": "USDC",
  "eip155:137:0x3c499c542cef5e3811e1192ce70d8cc03d5c3359": "USDC",
  "solana:5eykt4usfvekv5n8pNJdtZqt7yqkqzkvdp:epjfwdd5aufqssqem2qn1xzybapc8g4weggkzwytdt1v": "USDC",
  // Bitcoin on Lightning is denominated in BTC, not a token contract.
  "lnbtc:000000000019d6689c085ae165831e93:btc": "BTC",
};

/** The ticker for an address the record carries, or null when the map cannot vouch for one. */
export function assetSymbol(chain: string, asset: string): string | null {
  const key = `${chain.trim().toLowerCase()}:${asset.trim().toLowerCase()}`;
  return ASSET_SYMBOLS[key] ?? null;
}

/**
 * `USDC on Base · $<amount>` — #944's formatter, with the chain named and the asset resolved from the
 * address. A row whose asset this module cannot name is still labelled, never printed as a bare `$`:
 * `aggregate: asset <address> on <chain> · $<amount>`.
 */
export function cheapestLabel(row: Pick<CheapestEndpoint, "chain" | "asset" | "priceText">): string {
  const chain = chainLabel(row.chain);
  const symbol = assetSymbol(row.chain, row.asset);
  if (symbol) return formatPrice({ amountText: row.priceText, asset: symbol, chain });
  return formatPrice({ amountText: row.priceText, aggregate: `asset ${row.asset} on ${chain}` });
}

/** The three rows, already ordered by the generator (ascending price, host tie-break). */
export function threeCheapest(record: PriceHighlights = PRICE_HIGHLIGHT_RECORD): CheapestEndpoint[] {
  return record.cheapest;
}

/** The pass's per-payment and per-window ceilings, as the mandatory two rows. */
export function passCapCeilings(record: PriceHighlights = PRICE_HIGHLIGHT_RECORD): PassCapCeiling[] {
  return record.passCap.caps;
}

/** `3 Dec 2026` from an ISO date or timestamp; the artefact's own date, never "today". */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function sourceDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (!Number.isFinite(date.getTime())) return null;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
