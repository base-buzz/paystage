import raw from "./x402scan-toll.json";

/**
 * The measured paid toll on x402scan's discovery API, committed as an artefact so the board's copy and the guard
 * read one dated record rather than a hand-typed sentence (#1278).
 *
 * This is a measurement of the toll (one payTo, Base USDC `Transfer` logs, `eth_getLogs` over 180 days), not a claim
 * about x402scan's revenue or about whether the paid-read model works. The 3-day and 7-day slices are kept beside the
 * 180-day window so the numbers can be checked against R385 and R394 without retyping them.
 */
export interface X402scanTollWindow {
  days: number;
  startAt: string;
  endAt: string;
  distinctWallets: number;
  totalUsdc: number;
}

export interface X402scanToll7dWindow extends X402scanTollWindow {
  transfers7d: number;
}

export interface X402scanToll3dWindow extends X402scanTollWindow {
  transfers3d: number;
}

export interface X402scanToll {
  subject: string;
  measuredOn: string;
  measuredAt: string;
  source: string;
  method: string;
  payTo: string;
  chain: string;
  asset: string;
  assetAddress: string;
  pricePerReadUsd: number;
  searchPriceUsd: number;
  pathsDecoded: number;
  pathsTotal: number;
  windowDays: number;
  startBlock: number;
  endBlock: number;
  startAt: string;
  endAt: string;
  transfers180d: number;
  distinctWallets: number;
  totalUsdc: number;
  amounts: number[];
  firstAt: string;
  lastAt: string;
  windows: {
    days7: X402scanToll7dWindow;
    days3: X402scanToll3dWindow;
  };
}

export const X402SCAN_TOLL = raw as X402scanToll;

export function formatTollUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatTollDate(iso: string): string {
  return iso.slice(0, 10);
}
