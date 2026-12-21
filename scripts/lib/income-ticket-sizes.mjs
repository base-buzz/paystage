/**
 * Derivation for the income transfer-size histogram (#1800).
 *
 * The income figure is every USDC receipt to a payout address. This module turns a list of raw
 * transfer amounts into the size bands the board prints, so "income" can be read as what it is:
 * a mix of x402-scale calls and ticket-sized sales. Every number is a sum over the raw amounts;
 * nothing is typed.
 *
 * The rules:
 *  - a band is half-open [min, max) except the last, so each amount falls in exactly one band;
 *  - the x402-scale share is the value at or under the advertised challenge price, not a count;
 *  - the ticket share is the value in the $5–$500 band, and the two shares plus the remainder
 *    must add to 1 (the guard fails rather than rounding them into agreement);
 *  - an unmeasured payee is null, never a zero band.
 */

export const TICKET_RAW_SCHEMA = "paystage-income-ticket-sizes-raw/v1";
export const TICKET_SIZES_SCHEMA = "paystage-income-ticket-sizes/v1";

/** The bands, in order: [min, max) with the last open-ended. Labels are what the page prints. */
export const SIZE_BANDS = [
  { key: "sub-cent", label: "<$0.01", min: 0, max: 0.01 },
  { key: "cent-to-half", label: "$0.01–0.5", min: 0.01, max: 0.5 },
  { key: "half-to-five", label: "$0.5–5", min: 0.5, max: 5 },
  { key: "five-to-fifty", label: "$5–50", min: 5, max: 50 },
  { key: "fifty-to-five-hundred", label: "$50–500", min: 50, max: 500 },
  { key: "five-hundred-to-five-k", label: "$500–5k", min: 500, max: 5000 },
  { key: "over-five-k", label: "≥$5k", min: 5000, max: Infinity },
];

/** The advertised-price band: a transfer at or under the challenge price is x402-scale. */
export const X402_SCALE_MAX_USD = "the advertised 402 challenge price";
/** The ticket band: the gift-card purchase range R729 found 94 of 138 transfers in. */
export const TICKET_BAND = { min: 5, max: 500 };

const ATOMIC = 1_000_000;
const toUsd = (atomic) => Number(BigInt(atomic)) / ATOMIC;

export function bandOf(amountUsd) {
  const band = SIZE_BANDS.find((b) => amountUsd >= b.min && amountUsd < b.max);
  if (!band) throw new Error(`income-ticket-sizes: no band for ${amountUsd}`);
  return band;
}

/** Round to cents for display; the sums keep full precision until the last step. */
export function roundUsd(value, places = 2) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/**
 * One payee's histogram: counts and value per band, the total, the average, and the two shares.
 * `advertisedPriceUsd` null means the price is unknown, so the x402-scale share is null, not 0.
 */
export function histogram(amountsAtomic, { advertisedPriceUsd = null } = {}) {
  const amounts = amountsAtomic.map(toUsd);
  const total = amounts.reduce((sum, value) => sum + value, 0);
  const bands = SIZE_BANDS.map((band) => {
    const inBand = amounts.filter((value) => value >= band.min && value < band.max);
    return {
      key: band.key,
      label: band.label,
      min: band.min,
      max: band.max === Infinity ? null : band.max,
      transfers: inBand.length,
      usd: roundUsd(inBand.reduce((sum, value) => sum + value, 0)),
    };
  });
  const x402Scale =
    advertisedPriceUsd === null
      ? null
      : amounts.filter((value) => value <= advertisedPriceUsd).reduce((sum, value) => sum + value, 0);
  const ticket = amounts
    .filter((value) => value >= TICKET_BAND.min && value <= TICKET_BAND.max)
    .reduce((sum, value) => sum + value, 0);
  const ticketCount = amounts.filter((value) => value >= TICKET_BAND.min && value <= TICKET_BAND.max).length;
  return {
    transfers: amounts.length,
    usd: roundUsd(total),
    averageUsd: amounts.length === 0 ? null : roundUsd(total / amounts.length, 3),
    bands,
    advertisedPriceUsd,
    x402ScaleUsd: x402Scale === null ? null : roundUsd(x402Scale, 6),
    x402ScaleTransfers: advertisedPriceUsd === null ? null : amounts.filter((value) => value <= advertisedPriceUsd).length,
    x402ScaleShare: x402Scale === null || total === 0 ? null : roundUsd(x402Scale / total, 6),
    ticketTransfers: ticketCount,
    ticketUsd: roundUsd(ticket),
    ticketShare: total === 0 ? null : roundUsd(ticket / total, 4),
    overTicketUsd: roundUsd(total - ticket - (x402Scale ?? 0)),
    overTicketShare: total === 0 ? null : roundUsd((total - ticket - (x402Scale ?? 0)) / total, 6),
  };
}

/** The whole artefact: one histogram per payee, plus the R729 figures it must agree with. */
export function buildTicketSizes(raw, research) {
  if (!Array.isArray(raw.payees) || raw.payees.length === 0) throw new Error("income-ticket-sizes: raw scan carries no payees");
  const payees = raw.payees.map((payee) => ({
    address: payee.address,
    label: payee.label,
    hosts: payee.hosts,
    advertisedPriceUsd: payee.advertisedPriceUsd,
    advertisedPriceSource: payee.advertisedPriceSource,
    ...histogram(payee.amountsAtomic, { advertisedPriceUsd: payee.advertisedPriceUsd }),
  }));
  for (const payee of payees) assertHistogram(payee);
  // R729's own sample transfers must be in this scan: if they are not, the two reads are different
  // populations and the page cannot cite R729 at all.
  const sharedRaw = raw.payees.find((payee) => payee.address === "0x480cd46e6fade651a0437deadda53d5c8e7d846a");
  for (const sample of research.bitrefill_0x480cd46e.first_samples ?? []) {
    const at = sharedRaw.blocks.indexOf(sample.block);
    const amount = at >= 0 ? Number(BigInt(sharedRaw.amountsAtomic[at])) / ATOMIC : null;
    if (amount === null || Math.abs(amount - sample.amount) > 1e-9) {
      throw new Error(`income-ticket-sizes: R729 sample ${sample.amount} at block ${sample.block} is not in this scan`);
    }
  }
  const shared = payees.find((payee) => payee.address === "0x480cd46e6fade651a0437deadda53d5c8e7d846a");
  const moonbeamOwn = payees.find((payee) => payee.address === "0x3574999dd4c96eb73bd6e11d4177010c83e14f5b");
  if (!shared || !moonbeamOwn) throw new Error("income-ticket-sizes: the shared and moonbeam payees must both be in the scan");
  return {
    schema: TICKET_SIZES_SCHEMA,
    measuredAt: raw.measuredAt,
    chain: raw.chain,
    window: raw.window,
    method: raw.method,
    rpc: raw.rpc,
    bands: SIZE_BANDS.map((band) => ({ key: band.key, label: band.label, min: band.min, max: band.max === Infinity ? null : band.max })),
    x402Scale: { rule: X402_SCALE_MAX_USD },
    ticketBand: TICKET_BAND,
    payees,
    research: {
      file: "data/income-ticket-sizes/r729-2026-12-21.json",
      measuredAt: research.at,
      sharedPayee: {
        transfers: research.bitrefill_0x480cd46e.transfers,
        usdc: research.bitrefill_0x480cd46e.usdc,
        averageUsd: research.bitrefill_0x480cd46e.avg,
        sizes: research.bitrefill_0x480cd46e.sizes,
        ticket5To500: research.bitrefill_0x480cd46e.ticket_5_to_500,
      },
      moonbeamOwnBase: research.moonbeam_0x3574999d_base,
      sampleTransfersReproduced: (research.bitrefill_0x480cd46e.first_samples ?? []).length,
    },
  };
}

/**
 * The guard: a histogram that does not add up to its own total is not a distribution.
 * It throws rather than clamping, and it refuses a share that was silently rounded into another.
 */
export function assertHistogram(payee) {
  const bandTransfers = payee.bands.reduce((sum, band) => sum + band.transfers, 0);
  if (bandTransfers !== payee.transfers) {
    throw new Error(`income-ticket-sizes: ${payee.label} bands hold ${bandTransfers} transfers but the total is ${payee.transfers}`);
  }
  const bandUsd = payee.bands.reduce((sum, band) => sum + band.usd, 0);
  if (Math.abs(bandUsd - payee.usd) > 0.05) {
    throw new Error(`income-ticket-sizes: ${payee.label} bands hold $${bandUsd.toFixed(2)} but the total is $${payee.usd.toFixed(2)}`);
  }
  if (payee.transfers > 0 && payee.averageUsd === null) {
    throw new Error(`income-ticket-sizes: ${payee.label} has transfers but no average`);
  }
  const parts = [payee.x402ScaleShare ?? 0, payee.ticketShare ?? 0, payee.overTicketShare ?? 0];
  const sum = parts.reduce((total, part) => total + part, 0);
  if (Math.abs(sum - 1) > 0.002) {
    throw new Error(`income-ticket-sizes: ${payee.label} shares sum to ${sum.toFixed(4)}, not 1`);
  }
}
