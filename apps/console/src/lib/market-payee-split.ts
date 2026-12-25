/**
 * #1557 / R452 — the payee-market paid/tail split and its chain scope.
 *
 * Every figure and both capture dates are read from `market-payee-split.generated.json`, derived by
 * `scripts/gen-market-payee-split.mjs` from R452's committed research artefact. This module types no
 * figure: the split is 1,251 of 1,932 outside-cohort Base-EVM payees with a Base-USDC receipt in the
 * observatory's 7-day field and 681 without, and the 681 is a zero on a Base-USDC field, not "paid
 * nowhere". The chain scope (Arbitrum, Polygon, Optimism read; Ethereum, eip155:5042, eip155:4663 and
 * Solana unread) travels with every sentence that states the tail.
 */
import generated from "@/lib/market-payee-split.generated.json";

export interface PayeeSplitReceipt {
  payee: string;
  host: string | null;
  path: string | null;
  advertisedNetworks: string[];
  reportedTransfers7d: number | null;
  listedPriceUsd: number;
  chains: string[];
  transfers7d: number;
  amountUsd: number;
  atListedPrice: boolean;
  shape: string;
}

export interface PayeeSplitChainRead {
  chain: string;
  name: string;
  payeesRead: number;
  payeesWithReceipt: number;
  transfers7d: number;
}

export interface PayeeSplitUnreadChain {
  chain: string;
  name: string | null;
  label: string;
  reason: string;
}

export interface PayeeSplitRecord {
  schema: string;
  sources: {
    research: { file: string; schema: string | null; generatedAt: string | null; sha256: string };
    sweep: { file: string; date: string; window: string };
    volume: { file: string; date: string; window: string };
  };
  labels: { paidField: string; zeroField: string; caveat: string };
  population: {
    baseEvmPayees: number;
    shippingCohort: number;
    outsideCohort: number;
    outsidePaid: number;
    outsideUnpaid: number;
    outsideUnpaidPct: number;
    unpaidNoMainnetHost: number;
  };
  exposure: {
    advertiseAnyNonBaseEvm: number;
    advertiseAnyNonBaseEvmPct: number;
    advertiseSolana: number;
    advertiseBaseOnly: number;
    advertiseNoNetworks: number;
    advertiseOnlyRareChains: number;
    sweepHostRowsForUnpaid: number;
    joinedHostRows: number;
  };
  otherChainRead: {
    window: { from: string; to: string } | null;
    chainsRead: PayeeSplitChainRead[];
    payeesWithReceipt: number;
    payeesWithReceiptPct: number;
    payeesWithNoReceipt: number;
    payeesWithNoReceiptPct: number;
    receipts: PayeeSplitReceipt[];
    unreadChains: PayeeSplitUnreadChain[];
  };
}

export const PAYEE_SPLIT = generated as unknown as PayeeSplitRecord;

const count = new Intl.NumberFormat("en-US");
const amount = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

export function formatSplitCount(value: number): string {
  return count.format(value);
}

export function formatSplitUsd(value: number): string {
  return amount.format(value);
}

/** The two captures, both dated, as printed beside the split. */
export function splitDatesLabel(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  return `sweep ${record.sources.sweep.date} · volume ${record.sources.volume.date}`;
}

export function splitReadChains(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  return record.otherChainRead.chainsRead.map((row) => row.name).join(", ");
}

export function splitUnreadChains(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  return record.otherChainRead.unreadChains.map((row) => row.label).join(", ");
}

/** The chain scope and the unread chains — required beside the split's numbers. */
export function splitChainScopeSentence(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  const read = record.otherChainRead.chainsRead;
  const unpaid = record.population.outsideUnpaid;
  const window = record.otherChainRead.window;
  const windowText = window ? `${window.from.slice(0, 10)} → ${window.to.slice(0, 10)} UTC` : "the capture window";
  return (
    `Chain scope: the split counts a ${record.labels.paidField} — the observatory's 7-day field is Base USDC — not an all-chain payment. ` +
    `R452 read all ${formatSplitCount(unpaid)} addresses on ${splitReadChains(record)} over ${windowText}; ` +
    `${record.otherChainRead.chainsRead.map((row) => `${row.name} ${row.payeesWithReceipt} of ${formatSplitCount(row.payeesRead)}`).join(", ")}. ` +
    `Unread chains: ${splitUnreadChains(record)}.`
  );
}

/** The headline: 1,251 of 1,932 outside-cohort Base-EVM payees paid, 681 not. */
export function splitHeadlineSentence(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  const p = record.population;
  return (
    `${formatSplitCount(p.outsidePaid)} of ${formatSplitCount(p.outsideCohort)} outside-cohort Base-EVM payees have a ` +
    `${record.labels.paidField} and ${formatSplitCount(p.outsideUnpaid)} do not.`
  );
}

/** What the 681 without a receipt means, in the only wording the source supports. */
export function splitZeroFieldSentence(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  const p = record.population;
  return (
    `${formatSplitCount(p.outsideUnpaid)} of ${formatSplitCount(p.outsideCohort)} (${p.outsideUnpaidPct.toFixed(1)}%) are ` +
    `${record.labels.zeroField}. That is a Base-USDC-receipt statement, not a claim that the payee received nothing on any chain. ` +
    `${formatSplitCount(p.shippingCohort)} Base-EVM payees form the shipping cohort and ${formatSplitCount(p.outsideCohort)} are outside it; ` +
    `${formatSplitCount(p.unpaidNoMainnetHost)} of the ${formatSplitCount(p.outsideUnpaid)} have no mainnet-listed host.`
  );
}

/** How exposed the unpaid tail is on other chains by what its hosts advertise. */
export function splitExposureSentence(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  const e = record.exposure;
  const unpaid = record.population.outsideUnpaid;
  return (
    `${formatSplitCount(e.advertiseAnyNonBaseEvm)}/${formatSplitCount(unpaid)} (${e.advertiseAnyNonBaseEvmPct.toFixed(1)}%) advertise any non-Base EVM chain; ` +
    `${formatSplitCount(e.advertiseSolana)} advertise Solana, ${formatSplitCount(e.advertiseBaseOnly)} advertise Base only, ` +
    `${formatSplitCount(e.advertiseNoNetworks)} advertise no networks, and ${formatSplitCount(e.advertiseOnlyRareChains)} advertise only ` +
    `eip155:5042 or eip155:4663. Advertised chains are not a filter for the read: three of the four receipts sit at hosts advertising Base only.`
  );
}

/** The other-chain read: 4 of 681 with a receipt on the three chains read, 677 without. */
export function splitOtherChainSentence(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  const o = record.otherChainRead;
  const unpaid = record.population.outsideUnpaid;
  return (
    `The same ${formatSplitCount(unpaid)} addresses were read for USDC transfers on ${splitReadChains(record)}: ` +
    `${formatSplitCount(o.payeesWithReceipt)} of ${formatSplitCount(unpaid)} (${o.payeesWithReceiptPct.toFixed(2)}%, ${formatSplitCount(o.payeesWithReceipt)}/${formatSplitCount(unpaid)}) have a USDC receipt there and ` +
    `${formatSplitCount(o.payeesWithNoReceipt)} of ${formatSplitCount(unpaid)} (${o.payeesWithNoReceiptPct.toFixed(2)}%, ${formatSplitCount(o.payeesWithNoReceipt)}/${formatSplitCount(unpaid)}) have no USDC receipt on the three chains read. ` +
    `That is a floor on the three chains read, not the whole of "another chain": ${splitUnreadChains(record)} were not read.`
  );
}

/** The one receipt at a listed price, and the caveat that the other three are address inflows. */
export function splitReceiptsSentence(record: PayeeSplitRecord = PAYEE_SPLIT): string {
  const receipts = record.otherChainRead.receipts;
  const priced = receipts.find((row) => row.atListedPrice);
  const others = receipts.filter((row) => !row.atListedPrice).length;
  const pricedText = priced
    ? `${priced.host} received ${formatSplitCount(priced.transfers7d)} transfers of ${formatSplitUsd(priced.amountUsd)} at its listed ${formatSplitUsd(priced.listedPriceUsd)} price on ${priced.chains.join(", ")} (${priced.shape})`
    : "no receipt matches a listed price";
  return (
    `${pricedText}. The other ${others} receipts are address inflows, not x402 revenue: ${record.labels.caveat} ` +
    `All four report 0 in the observatory's 7-day \`transfers7d\` field.`
  );
}
