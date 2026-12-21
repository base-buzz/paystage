/**
 * The transfer-size histogram of the income (#1800 / R729).
 *
 * `income7dUsd` is every USDC receipt to a payout address, so an income figure on its own reads as
 * x402 revenue. It is not: on bitrefill/moonbeam's shared Base payee, 94 of 138 transfers in the
 * R729 window were $5–$500 gift-card tickets and 27 were sub-cent x402-scale calls. This module
 * turns the committed histogram in `income-ticket-sizes.generated.json` into the page's rows and
 * sentences; every number is read from that artefact, and `scripts/gen-income-ticket-sizes.mjs
 * --check` re-derives it from the raw Base USDC transfer amounts.
 *
 * The rules:
 *  - the average is printed only beside the distribution, never as the finding;
 *  - the x402-scale share is a share of **value**, and it is `not measured` when the advertised
 *    price is unknown — never 0%;
 *  - a band with no transfers prints 0 and $0.00 as a measured zero, not a dash;
 *  - the page says which payees share one address, because a shared total is not one host's income.
 */
import generated from "@/lib/income-ticket-sizes.generated.json";

export interface TicketBand {
  key: string;
  label: string;
  min: number;
  max: number | null;
  transfers: number;
  usd: number;
}

export interface TicketPayee {
  address: string;
  label: string;
  hosts: string[];
  advertisedPriceUsd: number | null;
  advertisedPriceSource: string | null;
  transfers: number;
  usd: number;
  averageUsd: number | null;
  bands: TicketBand[];
  x402ScaleUsd: number | null;
  x402ScaleTransfers: number | null;
  x402ScaleShare: number | null;
  ticketTransfers: number;
  ticketUsd: number;
  ticketShare: number | null;
  overTicketUsd: number;
  overTicketShare: number | null;
}

export interface IncomeTicketSizesRecord {
  schema: string;
  measuredAt: string;
  chain: { id: number; name: string; asset: string; assetAddress: string };
  window: { days: number; fromBlock: number; toBlock: number; fromTs: string; toTs: string };
  method: string;
  bands: { key: string; label: string; min: number; max: number | null }[];
  x402Scale: { rule: string };
  ticketBand: { min: number; max: number };
  payees: TicketPayee[];
  research: {
    file: string;
    measuredAt: string;
    sharedPayee: {
      transfers: number;
      usdc: number;
      averageUsd: number;
      sizes: Record<string, number>;
      ticket5To500: number;
    };
    moonbeamOwnBase: { transfers: number; usdc: number };
  };
  sources: { raw: { file: string; sha256: string }; research: { file: string; sha256: string } };
}

export const INCOME_TICKET_SIZES = generated as unknown as IncomeTicketSizesRecord;

export const SHARED_PAYEE = "0x480cd46e6fade651a0437deadda53d5c8e7d846a";
export const MOONBEAM_OWN_PAYEE = "0x3574999dd4c96eb73bd6e11d4177010c83e14f5b";

/** The sub-cent band is the x402-scale band: the challenge prices are 0.001 and 0.0008 USDC. */
export const SUB_CENT_BAND = "<$0.01";

export function ticketPayee(address: string): TicketPayee | null {
  return INCOME_TICKET_SIZES.payees.find((payee) => payee.address === address) ?? null;
}

export function formatTicketCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatTicketUsd(value: number | null, places = 2): string {
  if (value === null || !Number.isFinite(value)) return "not measured";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places })}`;
}

/** A share of value as a whole percent, with a floor note under 1%: never rounded up to 1%. */
export function formatTicketShare(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "not measured";
  if (value === 0) return "0%";
  if (value < 0.01) return "<1%";
  return `${Math.round(value * 100)}%`;
}

/** `27 × <$0.01, 3 × $0.01–0.5, …` — the histogram in one line, every band named. */
export function histogramLine(payee: TicketPayee): string {
  return payee.bands.map((band) => `${formatTicketCount(band.transfers)} × ${band.label}`).join(", ");
}

/** The sentence beside the income: the distribution first, the average last and labelled as such. */
export function ticketFindingSentence(payee: TicketPayee): string {
  const avg = payee.averageUsd === null ? "no average" : `${formatTicketUsd(payee.averageUsd)} average`;
  return (
    `${formatTicketCount(payee.transfers)} Base USDC transfers to ${payee.label} in 7 days: ${histogramLine(payee)} ` +
    `(${formatTicketUsd(payee.usd)} total, ${avg} — the average hides both modes).`
  );
}

/** The two shares, kept separate: x402-scale value and ticket-band value. */
export function ticketShareSentence(payee: TicketPayee): string {
  const x402 =
    payee.advertisedPriceUsd === null
      ? "x402-scale share not measured (no advertised price)"
      : `${formatTicketShare(payee.x402ScaleShare)} of value (${formatTicketUsd(payee.x402ScaleUsd, 6)}) at or under the advertised ${formatTicketUsd(payee.advertisedPriceUsd, 6)} price`;
  return (
    `${x402}; ${formatTicketShare(payee.ticketShare)} of value (${formatTicketUsd(payee.ticketUsd)}) is ticket-sized, ` +
    `$${INCOME_TICKET_SIZES.ticketBand.min}–$${INCOME_TICKET_SIZES.ticketBand.max} across ${formatTicketCount(payee.ticketTransfers)} transfers.`
  );
}

/** What the income number would look like if it were read as x402 revenue: the count, not the value. */
export function x402CountSentence(payee: TicketPayee): string {
  if (payee.x402ScaleTransfers === null) return "The advertised price is unknown, so the x402-scale transfer count is not measured.";
  return (
    `${formatTicketCount(payee.x402ScaleTransfers)} of ${formatTicketCount(payee.transfers)} transfers are x402-scale; ` +
    `the other ${formatTicketCount(payee.transfers - payee.x402ScaleTransfers)} carry ${formatTicketShare(
      payee.usd === 0 ? null : 1 - (payee.x402ScaleShare ?? 0),
    )} of the value.`
  );
}

/** The shared-address warning: bitrefill and moonbeam are one payee on Base. */
export function sharedPayeeSentence(shared: TicketPayee, own: TicketPayee): string {
  return (
    `${shared.label} is one address for ${shared.hosts.join(" and ")}; moonbeam's own Base payee received ` +
    `${formatTicketCount(own.transfers)} transfers / ${formatTicketUsd(own.usd, 6)} in the same window, so its Base income arrives through the shared address.`
  );
}
