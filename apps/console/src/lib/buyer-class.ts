/**
 * Buyer classes for monitor / test wallets (row #1629, R597 measured 2026-12-18).
 *
 * The payee/payer store has no `buyer_class` field, so row #1629's drop-if applies: the class
 * is recorded in `docs/state/monitor-wallets.json`, mirrored byte-for-byte into
 * `buyer-class.generated.json`. Every wallet carries its public source and the date that source
 * was read. The class is provenance, never motive (rule 3): `monitor` is a third party's
 * seller-verification wallet, `test` is an operator's own test payer/agent/gateway and
 * `integration-test` is a third party's integration-test wallet; everything else is
 * `unlabelled`.
 *
 * The one rule this module exists to keep: labelled monitor/test spend is shown beside demand
 * and is never summed into it. `summariseBuyerClasses` returns the labelled bucket and the
 * unlabelled demand bucket separately and no combined total.
 */
import generated from "@/lib/buyer-class.generated.json";

export type BuyerClass = "monitor" | "test" | "integration-test";
export type BuyerClassOrUnlabelled = BuyerClass | "unlabelled";

export interface BuyerClassWallet {
  address: string;
  chain: "stellar" | "base";
  buyer_class: BuyerClass;
  operator: string;
  label: string;
  source: string;
  source_url: string;
  also_sources?: string[];
  date: string;
  evidence?: string;
}

export interface BuyerClassBucket {
  transfersAllTime: number;
  usdc: string;
  usdc_display: string;
  share_transfers_pct: number;
  share_usdc_pct: number;
}

export interface BuyerClassRecord {
  schema: string;
  row: number;
  measured_at: string;
  buyer_class_values: BuyerClass[];
  definitions: Record<BuyerClass, string>;
  unlabelled_definition: string;
  demand_rule: string;
  wallets: BuyerClassWallet[];
  agentpay_monitor_list: {
    source: string;
    source_url: string;
    date: string;
    addresses: { address: string; label: string; buyer_class: BuyerClass }[];
    note: string;
  };
  chain_spend: {
    stellar: {
      measured: true;
      source_file: string;
      source_at: string | null;
      measured_at: string;
      total: { transfersAllTime: number; usdc: string; usdc_display: string };
      classes: Record<BuyerClassOrUnlabelled, BuyerClassBucket & { wallets: string[] }>;
      monitor_test: BuyerClassBucket;
      demand: BuyerClassBucket & { note: string };
      caveat: string;
    };
    base: {
      measured: false;
      labelled_wallets: string[];
      reason: string;
      rule: string;
    };
  };
}

export const BUYER_CLASS = generated as unknown as BuyerClassRecord;
export const BUYER_CLASS_DATE = BUYER_CLASS.measured_at;
export const BUYER_CLASS_WALLETS = BUYER_CLASS.wallets;

/** EVM lower-cased, Stellar case preserved — the same key the ops classifier uses. */
export function canonicalWallet(address: string): string {
  const raw = String(address ?? "").trim();
  return /^0x[0-9a-fA-F]{40}$/.test(raw) ? raw.toLowerCase() : raw;
}

const WALLET_BY_ADDRESS = new Map(
  BUYER_CLASS_WALLETS.map((wallet) => [canonicalWallet(wallet.address), wallet] as const),
);

export function buyerClassWallet(address: string): BuyerClassWallet | null {
  return WALLET_BY_ADDRESS.get(canonicalWallet(address)) ?? null;
}

export function buyerClassOf(address: string): BuyerClassOrUnlabelled {
  return buyerClassWallet(address)?.buyer_class ?? "unlabelled";
}

export interface LiveTransferInput {
  payer: string;
  amountUsd: number;
}

export type ClassifiedTransfer<T extends LiveTransferInput = LiveTransferInput> = T & {
  buyer_class: BuyerClassOrUnlabelled;
  wallet: BuyerClassWallet | null;
};

export interface BuyerClassTotals {
  transfers: number;
  micros: number;
}

export interface BuyerClassSummary<T extends LiveTransferInput = LiveTransferInput> {
  rows: ClassifiedTransfer<T>[];
  classes: Record<BuyerClassOrUnlabelled, BuyerClassTotals>;
  /** Unlabelled payers only — the demand side of the split. */
  demand: BuyerClassTotals;
  /** Labelled monitor/test/integration-test payers only — never added to `demand`. */
  monitorTest: BuyerClassTotals;
}

const MICROS = 1_000_000;

/** A dollar figure with 2–6 decimals; a missing value is not formatted as zero. */
export function formatBuyerUsd(micros: number): string {
  return `$${(micros / MICROS).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
}

export function transferCount(transfers: number): string {
  return `${transfers.toLocaleString("en-US")} transfer${transfers === 1 ? "" : "s"}`;
}

/**
 * Classify every live transfer and total each class separately. There is deliberately no
 * combined total: `demand` is the unlabelled bucket and `monitorTest` is the sum of the three
 * labelled buckets; the page prints them side by side and says they are never summed.
 */
export function summariseBuyerClasses<T extends LiveTransferInput>(transfers: T[]): BuyerClassSummary<T> {
  const empty = (): BuyerClassTotals => ({ transfers: 0, micros: 0 });
  const classes: Record<BuyerClassOrUnlabelled, BuyerClassTotals> = {
    monitor: empty(),
    test: empty(),
    "integration-test": empty(),
    unlabelled: empty(),
  };
  const rows: ClassifiedTransfer<T>[] = [];
  for (const transfer of transfers) {
    const wallet = buyerClassWallet(transfer.payer);
    const cls: BuyerClassOrUnlabelled = wallet?.buyer_class ?? "unlabelled";
    const micros = Math.round(Number(transfer.amountUsd) * MICROS);
    classes[cls].transfers += 1;
    classes[cls].micros += micros;
    rows.push({ ...transfer, buyer_class: cls, wallet });
  }
  const monitorTest: BuyerClassTotals = empty();
  for (const cls of ["monitor", "test", "integration-test"] as const) {
    monitorTest.transfers += classes[cls].transfers;
    monitorTest.micros += classes[cls].micros;
  }
  return {
    rows,
    classes,
    demand: { ...classes.unlabelled },
    monitorTest,
  };
}

/** The frozen definitions, as printed beside the figures. */
export function buyerClassDefinitionsSentence(record: BuyerClassRecord = BUYER_CLASS): string {
  return (
    `Buyer classes (read ${record.measured_at}): ` +
    `monitor — ${record.definitions.monitor}; ` +
    `test — ${record.definitions.test}; ` +
    `integration-test — ${record.definitions["integration-test"]}. ` +
    `An unlabelled wallet is ${record.unlabelled_definition}. ` +
    `${record.demand_rule}`
  );
}

/** The Stellar spend split from the committed Horizon capture. */
export function stellarMonitorTestSentence(record: BuyerClassRecord = BUYER_CLASS): string {
  const s = record.chain_spend.stellar;
  return (
    `Stellar: ${s.monitor_test.transfersAllTime.toLocaleString("en-US")} of ${s.total.transfersAllTime.toLocaleString("en-US")} transfers ` +
    `(${s.monitor_test.share_transfers_pct}%) and ${s.monitor_test.usdc_display} of ${s.total.usdc_display} USDC ` +
    `(${s.monitor_test.share_usdc_pct}%) come from labelled monitor/test/integration-test wallets; ` +
    `${s.demand.transfersAllTime.toLocaleString("en-US")} transfers / ${s.demand.usdc_display} USDC are from unlabelled senders. ` +
    `Shown beside demand and never summed into it.`
  );
}

export function stellarCaveat(record: BuyerClassRecord = BUYER_CLASS): string {
  return record.chain_spend.stellar.caveat;
}

export function baseClassificationSentence(record: BuyerClassRecord = BUYER_CLASS): string {
  const base = record.chain_spend.base;
  return (
    `Base: ${base.labelled_wallets.length} monitor wallets are labelled (vet402 and Lumi); ` +
    `the live lookup above classifies each Base payer with the same buyer_class labels and keeps monitor/test spend ` +
    `beside demand, never summed into it. ${base.reason}.`
  );
}
