/** Types for the JS derivation behind `/.well-known/x402` (#956) and the price-page selector (#958). */

export interface X402SellerPayPair {
  chain: string;
  asset: string;
  payTo: string | null;
}

export interface X402Seller {
  name: string;
  host: string;
  priceUsd: number;
  priceText: string;
  chain: string;
  asset: string;
  payTo: string | null;
  capUsd: number;
  networks: string[];
  payPairs: X402SellerPayPair[];
}

export interface X402SellerDocument {
  schema: string;
  generatedAt: string;
  cap: { usd: number; basis: string; quantile: number | null; rule: string; source: string; sourceAt: string | null };
  sources: unknown;
  selection: string;
  coverage: unknown;
  count: number;
  sellers: X402Seller[];
}

export declare function deriveX402Sellers(input: unknown): X402SellerDocument;
export declare function validateX402Sellers(document: unknown): string[];
export declare function cheapestSellers(document: X402SellerDocument, limit?: number): (X402Seller & { rank: number })[];
export declare const PRICES_FILE: string;
export declare const PAY_PAIRS_FILE: string;
export declare const CAP_FILE: string;
