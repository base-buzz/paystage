/**
 * **Facilitator attribution from the transaction sender (#673, #1698).**
 *
 * The facilitator split cannot come from our side: the 402 responses carry no facilitator field,
 * and the one published split has a defective per-facilitator history. It is derivable from the
 * chain instead. A facilitator settles through its own address, so the **transaction sender**
 * (`tx.from`, the EIP-3009 submitter) identifies the facilitator. The USDC `Transfer` `from` is the
 * buyer/authoriser, not the settler: a transfer whose `tx.from` equals the Transfer `from` was sent
 * directly by the buyer and is labelled **self-settled**; a transfer whose `tx.from` is on the map
 * is attributed to that operator; anything else is **unattributed**, never "probably X".
 *
 * Pure: decode a log, join an address map, sum. No network, no clock, no React. The fetcher
 * (`bin/facilitator-attribution.mjs`) supplies the logs, the resolved senders and the two committed
 * inputs:
 *
 *  - `data/exclusions/facilitator-addresses.json` — the 214 chain-tagged sourced settler addresses / 49 operators (read 2026-12-19/2026-12-20);
 *  - `apps/console/src/lib/payto-watchlist.generated.json` — the known seller payTo addresses.
 *
 * Every transfer's `tx.from` is classified into one of four roles before any facilitator share is
 * computed: `buyer` (the submitter is the USDC Transfer `from`), `payee` (the submitter is the
 * Transfer `to`, i.e. the payee relayed its own inflow), `settler:<operator>` (the submitter is a
 * mapped settler address on the scanned chain) or `other` (unknown relayer or unresolved sender).
 * A payee-submitted transfer is never counted as facilitator-settled.
 *
 * The unit of the output is a transfer count and a USDC value per facilitator and per role. The
 * output is a **floor** on facilitator attribution, not a census: the map is 214 addresses of a
 * market with more operators, and a router/relayer/smart-account submitter is not the published
 * settler even when a facilitator caused the payment. `attributionStatement` says all of that in
 * one place so the published copy cannot omit it.
 */

/** USDC on Base mainnet — the only asset this module reads. */
import { asCount } from "@/lib/numeric";

export const USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** keccak256("Transfer(address,address,uint256)") */
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const USDC_DECIMALS = 6;

/**
 * Base's block time is **not** a constant. #638 measured 2 s/block on 2026-12-02; on 2026-12-03 the
 * chain was producing blocks every ~0.2 s, so "7 days = 302,400 blocks" covered only ~17 hours.
 * The fetcher therefore locates the window start by block **timestamp** (binary search), and the
 * output records the blocks actually covered. Never multiply days by a remembered block time.
 */
export const SECONDS_PER_DAY = 86_400;
export const WINDOW_DAYS = 7;

export const ATTRIBUTION_SCHEMA = "paystage-facilitator-attribution/v3";
export const ATTRIBUTION_REMAINDER_LABEL = "other — transaction sender is neither buyer, payee, nor on the facilitator map";
export const SELF_SETTLED_LABEL = "buyer — transaction sender is the buyer (USDC Transfer from)";
export const PAYEE_LABEL = "payee — transaction sender is the payee (USDC Transfer to)";
/** The chain this attribution scans; a map entry counts only when its chain includes this network. */
export const ATTRIBUTION_CHAIN = "eip155:8453";

/** The subset of an `eth_getLogs` log this module reads. */
export interface RawLog {
  address?: string;
  topics?: string[];
  data?: string;
  blockNumber?: string | number;
  transactionHash?: string;
  logIndex?: string | number;
  removed?: boolean;
}

export interface DecodedTransfer {
  tx: string;
  logIndex: number;
  block: number;
  /** Lowercase USDC Transfer `from` — the buyer/authoriser, not the facilitator. */
  from: string;
  /** Lowercase `To` — the seller signal. */
  to: string;
  amountAtomic: string;
  amountUsdc: number;
}

/** A decoded transfer joined to its transaction sender (`tx.from`, the EIP-3009 submitter). */
export interface SubmittedTransfer extends DecodedTransfer {
  /** Lowercase transaction sender, or `null` when the sender lookup failed. */
  txFrom: string | null;
}

/** One row of `data/exclusions/facilitator-addresses.json`, as the attributor consumes it. */
export interface FacilitatorEntry {
  address: string;
  operator: string;
  /** CAIP-2 chain id, or a list when one address is recorded on several chains. */
  chain: string | string[];
  source: string;
  /** x402-list's recorded origin for the address: x402scan | swader | manual | facilitator-supported. */
  sourceOrigin?: string;
  readOn: string;
  alsoCitedBy?: string;
  /** Measured on chain: `live` sends settlements, `idle` is kept only so old ones attribute (#1777). */
  activity?: "live" | "idle";
  observedOn?: string;
  activityBasis?: string;
}

export interface FacilitatorMap {
  schema: string;
  version: number;
  readOn: string;
  checked?: {
    facilitators?: string[];
    publishedSettlerAddresses?: number;
    attributed?: number;
    unattributed?: number;
    note?: string;
  };
  entries: FacilitatorEntry[];
}

/** One facilitator's share of the scanned transfers. */
export interface FacilitatorSplit {
  operator: string;
  /** How many sourced settler addresses this operator has in the map. */
  addresses: number;
  /**
   * Of `addresses`, how many are marked `live` / `idle` by an on-chain activity check (#1777).
   * Zero on a map with no activity marks, so the copy only names a live subset when one was measured.
   */
  liveAddresses: number;
  idleAddresses: number;
  transfers7d: number;
  usdc: number;
  /** Exact 6-decimal sum, so the total can be re-derived without float rounding. */
  atomic: string;
}

/** Counts and values for the transfers no sourced address explains. */
export interface UnattributedSplit {
  label: string;
  transfers7d: number;
  usdc: number;
  atomic: string;
  /** Share of scanned transfers, 0..1. `null` when nothing was scanned. */
  shareOfTransfers: number | null;
  shareOfUsdc: number | null;
}

/** Counts and values for direct buyer sends (tx.from = the Transfer `from`). */
export interface SelfSettledSplit {
  label: string;
  transfers7d: number;
  usdc: number;
  atomic: string;
  shareOfTransfers: number | null;
  shareOfUsdc: number | null;
}

/** Counts and values for payee-relayed transfers (tx.from = the Transfer `to`). */
export interface PayeeSplit {
  label: string;
  transfers7d: number;
  usdc: number;
  atomic: string;
  shareOfTransfers: number | null;
  shareOfUsdc: number | null;
}

/** One row of the four-way role split: buyer, payee, settler:<operator>, other. */
export interface RoleSplit {
  role: "buyer" | "payee" | "other" | `settler:${string}`;
  transfers7d: number;
  usdc: number;
  atomic: string;
  shareOfTransfers: number | null;
  shareOfUsdc: number | null;
}

export interface AttributionTotals {
  transfers7d: number;
  usdc: number;
  atomic: string;
  addresses: number;
  payers7d: number;
}

export interface AttributionSummary {
  totals: AttributionTotals;
  /** One row per operator with a settler address on the scanned chain, including an operator with zero transfers. */
  split: FacilitatorSplit[];
  /** Four-way role split: buyer, payee, settler:<operator> (every operator), other. */
  roleSplit: RoleSplit[];
  /** Transfers whose transaction sender is the buyer (`tx.from` = USDC Transfer `from`). */
  selfSettled: SelfSettledSplit;
  /** Transfers whose transaction sender is the payee (`tx.from` = USDC Transfer `to`). */
  payee: PayeeSplit;
  /** Transfers whose transaction sender is neither buyer, payee, nor on the map. */
  unattributed: UnattributedSplit;
  coverage: {
    sellerAddresses: number;
    facilitatorAddresses: number;
    facilitatorOperators: number;
    /** Transfers whose tx.from lookup resolved / was missing. */
    transactionSendersResolved: number;
    transactionSendersMissing: number;
    /** attributed transfers / scanned transfers — "what share of transfers the map could address". */
    attributedShareOfTransfers: number | null;
    attributedShareOfUsdc: number | null;
    /** self-settled/buyer transfers / scanned transfers. */
    selfSettledShareOfTransfers: number | null;
    selfSettledShareOfUsdc: number | null;
    /** payee-submitted transfers / scanned transfers. */
    payeeShareOfTransfers: number | null;
    payeeShareOfUsdc: number | null;
    /** Always true: the split is a lower bound for the reasons in `COVERAGE_LIMITS`. */
    floorNotCensus: true;
  };
}

/** The struct the fetcher always reads, so output can be checked without the network. */
export interface AttributionWindow {
  fromBlock: number;
  toBlock: number;
  from: string | null;
  to: string | null;
  days: number;
  blocks: number;
}

export interface AttributionRpc {
  endpoint: string | null;
  primaryEndpoint: string | null;
  chunks: number;
  failedChunks: number;
  /** False when every block in the window was covered and every tx sender resolved; true names the gaps. */
  partial: boolean;
  /** Block ranges no endpoint returned, so a "full" window is never claimed. */
  uncovered: Array<{ fromBlock: number; toBlock: number; reason: string }>;
  transactionSenders?: {
    uniqueTransactions: number;
    resolvedTransactions: number;
    unresolvedTransactions: number;
    unresolvedSample: string[];
    batches: number;
    failedBatches: number;
  };
}

/**
 * What the method cannot reach. Published verbatim beside the split so a reader can subtract the
 * claim's confidence from the number without reading this file.
 */
export const COVERAGE_LIMITS = [
  "The seller set is the committed watched-payTo set, not every seller: transfers to a payTo outside it are not scanned at all.",
  "The facilitator map is 214 chain-tagged sourced settler addresses across 49 operators, read 2026-12-19 (81 from x402-trust) and 2026-12-20 (133 added from x402-list); a map entry counts on this Base scan only when its recorded chain includes eip155:8453, and operators or unpublished settler addresses outside it land in the other remainder. An address marked idle is kept on purpose so an older settlement still attributes, so the map is a superset of the addresses currently sending.",
  "The join is the transaction sender (`tx.from`, the EIP-3009 submitter). A router, relayer, smart account or batching contract that submits a transaction is not the facilitator's published settler address even when a facilitator caused the payment; those transfers stay other.",
  "The join is transaction-level, not transfer-log: the 20-address Coinbase sending pool (R801/R802) is a transaction sender, and it is 0 of 20 among the 266 token senders and 0 among the 407 payees of the R756 logs. A USDC Transfer log's `from` (buyer) or `to` (seller payTo) never identifies a facilitator, so the facilitator share is never read from a transfer-log column.",
  "A transfer whose transaction sender equals the USDC Transfer `from` is classified buyer (a direct buyer send); no facilitator is visible on it, even when a facilitator helped off-chain.",
  "A transfer whose transaction sender equals the USDC Transfer `to` is classified payee (the payee relayed its own inflow, e.g. EIP-3009 transferWithAuthorization); it is never counted as facilitator-settled.",
  "A facilitator that pays gas only, or settles off-chain / nets balances, produces no Transfer and is invisible here.",
  "Reorgs, failed chunks and unresolved transaction-sender lookups are bounded by the recorded head and named as gaps; nothing is filled in from another source.",
] as const;

const ADDRESS_TOPIC = /^0x[0-9a-f]{64}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH = /^0x[0-9a-f]{64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

function topicAddress(topic: string | undefined): string | null {
  if (typeof topic !== "string" || !ADDRESS_TOPIC.test(topic)) return null;
  const body = topic.slice(2 + 24);
  if (!/^[0-9a-f]{40}$/.test(body)) return null;
  return `0x${body}`;
}

/** Decode one raw log into a transfer, or `null` when it is not a live USDC Transfer. */
export function decodeAttributionLog(log: RawLog): DecodedTransfer | null {
  if (!log || log.removed) return null;
  if (typeof log.address !== "string" || normalizeAddress(log.address) !== normalizeAddress(USDC_ADDRESS)) return null;
  const topics = log.topics;
  if (!Array.isArray(topics) || topics.length < 3) return null;
  if (topics[0]?.toLowerCase() !== TRANSFER_TOPIC) return null;
  const from = topicAddress(topics[1]);
  const to = topicAddress(topics[2]);
  if (!from || !to) return null;
  const data = log.data;
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(data)) return null;
  const atomic = BigInt(data);
  if (atomic <= 0n) return null;
  const tx = typeof log.transactionHash === "string" ? log.transactionHash.toLowerCase() : "";
  if (!TX_HASH.test(tx)) return null;
  const block = Number(log.blockNumber);
  const logIndex = Number(log.logIndex);
  if (!Number.isSafeInteger(block) || block <= 0) return null;
  if (!Number.isSafeInteger(logIndex) || logIndex < 0) return null;
  return {
    tx,
    logIndex,
    block,
    from,
    to,
    amountAtomic: atomic.toString(),
    amountUsdc: Number(atomic) / 10 ** USDC_DECIMALS,
  };
}

/** Decode a batch and drop everything that is not a live USDC Transfer. */
export function decodeAttributionLogs(logs: RawLog[]): DecodedTransfer[] {
  const decoded: DecodedTransfer[] = [];
  for (const log of logs) {
    const transfer = decodeAttributionLog(log);
    if (transfer) decoded.push(transfer);
  }
  return decoded;
}

/** The recorded chains of a map entry as a list (a single string or an array of CAIP-2 ids). */
export function entryChains(entry: FacilitatorEntry): string[] {
  if (Array.isArray(entry.chain)) return entry.chain;
  return typeof entry.chain === "string" && entry.chain.length > 0 ? [entry.chain] : [];
}

/** Lowercased submitter → operator lookup for one chain. Only base-chain entries are in the Base index. */
export function facilitatorIndex(map: FacilitatorMap, chain: string = ATTRIBUTION_CHAIN): Map<string, string> {
  const index = new Map<string, string>();
  for (const entry of map.entries) {
    if (!entryChains(entry).includes(chain)) continue;
    const address = normalizeAddress(entry.address);
    /* The first source wins; a duplicate address across operators is a map defect, reported by
       `attributionMapProblems`, and must not silently become a last-writer-wins guess. */
    if (!index.has(address)) index.set(address, entry.operator);
  }
  return index;
}

/**
 * Join each decoded transfer to its transaction sender (`tx.from`) from the fetched hash → sender
 * map. A missing hash stays `null` and is counted in coverage, never filled with the buyer.
 */
export function withTransactionSenders(
  transfers: DecodedTransfer[],
  senders: ReadonlyMap<string, string>,
): SubmittedTransfer[] {
  return transfers.map((transfer) => {
    const raw = senders.get(transfer.tx.toLowerCase());
    const txFrom = typeof raw === "string" && EVM_ADDRESS.test(raw) ? normalizeAddress(raw) : null;
    return { ...transfer, txFrom };
  });
}

/**
 * The attribution rule for one transfer, applied before any share is computed:
 *  - transaction sender is the payee (`tx.from` = Transfer `to`) → `payee` (relayed by the payee,
 *    never facilitator-settled even if that address also appears on the map);
 *  - transaction sender is the buyer (`tx.from` = Transfer `from`) → `buyer` (direct buyer send);
 *  - transaction sender is on the chain's map → `settler:<operator>`;
 *  - otherwise (unknown relayer or unresolved sender) → `other`.
 */
export type TransferRole = "buyer" | "payee" | "other" | `settler:${string}`;

export interface TransferAttribution {
  tx: string;
  /** USDC Transfer `from` — the buyer/authoriser. */
  buyer: string;
  /** USDC Transfer `to` — the seller payTo. */
  payee: string;
  /** Transaction sender — the EIP-3009 submitter, or null when unresolved. */
  txFrom: string | null;
  /** One of buyer, payee, settler:<operator>, other. */
  role: TransferRole;
  operator: string | null;
}

export function labelTransfer(
  transfer: SubmittedTransfer,
  mapOrIndex: FacilitatorMap | Map<string, string>,
  chain: string = ATTRIBUTION_CHAIN,
): TransferAttribution {
  const index = mapOrIndex instanceof Map ? mapOrIndex : facilitatorIndex(mapOrIndex, chain);
  const buyer = normalizeAddress(transfer.from);
  const payee = normalizeAddress(transfer.to);
  const txFrom = transfer.txFrom === null ? null : normalizeAddress(transfer.txFrom);
  const base = { tx: transfer.tx, buyer, payee, txFrom };
  if (txFrom === null) return { ...base, role: "other", operator: null };
  if (txFrom === payee) return { ...base, role: "payee", operator: null };
  if (txFrom === buyer) return { ...base, role: "buyer", operator: null };
  const operator = index.get(txFrom) ?? null;
  if (operator) return { ...base, role: `settler:${operator}`, operator };
  return { ...base, role: "other", operator: null };
}

/** The attribution rule for a submitter address in a lookup context. */
export function facilitatorFor(
  submitter: string,
  mapOrIndex: FacilitatorMap | Map<string, string>,
  chain: string = ATTRIBUTION_CHAIN,
): string | null {
  const index = mapOrIndex instanceof Map ? mapOrIndex : facilitatorIndex(mapOrIndex, chain);
  return index.get(normalizeAddress(submitter)) ?? null;
}

function addAtomic(total: bigint, transfer: DecodedTransfer): bigint {
  return total + BigInt(transfer.amountAtomic);
}

/**
 * Aggregate transfers into a per-operator split, the self-settled remainder and the unattributed
 * remainder.
 *
 * Every operator in the map appears in `split`, even at zero, so "no transfers" is a visible row
 * rather than an absent one. Both remainders are always present, even at zero, because a split that
 * only shows what it explained is the defect this row exists to fix.
 */
export function summariseAttribution(transfers: SubmittedTransfer[], map: FacilitatorMap): AttributionSummary {
  const index = facilitatorIndex(map);
  const operators = new Map<
    string,
    { addresses: Set<string>; live: Set<string>; idle: Set<string>; transfers7d: number; atomic: bigint }
  >();
  for (const entry of map.entries) {
    if (!entryChains(entry).includes(ATTRIBUTION_CHAIN)) continue;
    const operator = entry.operator;
    const address = normalizeAddress(entry.address);
    const row = operators.get(operator) ?? { addresses: new Set<string>(), live: new Set<string>(), idle: new Set<string>(), transfers7d: 0, atomic: 0n };
    row.addresses.add(address);
    /* The activity mark is measured per address (#1777); an unmarked map leaves both subsets empty. */
    if (entry.activity === "live") row.live.add(address);
    else if (entry.activity === "idle") row.idle.add(address);
    operators.set(operator, row);
  }

  let totalAtomic = 0n;
  let buyerTransfers = 0;
  let buyerAtomic = 0n;
  let payeeTransfers = 0;
  let payeeAtomic = 0n;
  let otherTransfers = 0;
  let otherAtomic = 0n;
  let missingSenders = 0;
  const payers = new Set<string>();
  const payees = new Set<string>();

  for (const transfer of transfers) {
    totalAtomic = addAtomic(totalAtomic, transfer);
    payers.add(transfer.from);
    payees.add(transfer.to);
    if (transfer.txFrom === null) missingSenders += 1;
    const label = labelTransfer(transfer, index);
    if (label.role === "payee") {
      payeeTransfers += 1;
      payeeAtomic += BigInt(transfer.amountAtomic);
      continue;
    }
    if (label.role === "buyer") {
      buyerTransfers += 1;
      buyerAtomic += BigInt(transfer.amountAtomic);
      continue;
    }
    if (label.role.startsWith("settler:") && label.operator) {
      const row = operators.get(label.operator);
      /* `facilitatorIndex` only holds addresses from `map.entries`, so the row always exists. */
      if (!row) continue;
      row.transfers7d += 1;
      row.atomic += BigInt(transfer.amountAtomic);
      continue;
    }
    otherTransfers += 1;
    otherAtomic += BigInt(transfer.amountAtomic);
  }

  const split: FacilitatorSplit[] = [...operators.entries()]
    .map(([operator, entry]) => ({
      operator,
      addresses: entry.addresses.size,
      liveAddresses: entry.live.size,
      idleAddresses: entry.idle.size,
      transfers7d: entry.transfers7d,
      /* `entry.atomic` is a bigint this module summed itself, not a database row; no decode boundary applies. */
      usdc: Number(entry.atomic) / 10 ** USDC_DECIMALS,
      atomic: entry.atomic.toString(),
    }))
    .sort((a, b) => {
      if (b.atomic.length !== a.atomic.length) return b.atomic.length - a.atomic.length;
      if (b.atomic !== a.atomic) return b.atomic > a.atomic ? 1 : -1;
      return a.operator.localeCompare(b.operator);
    });

  const totalUsdc = Number(totalAtomic) / 10 ** USDC_DECIMALS;
  const buyerUsdc = Number(buyerAtomic) / 10 ** USDC_DECIMALS;
  const payeeUsdc = Number(payeeAtomic) / 10 ** USDC_DECIMALS;
  const otherUsdc = Number(otherAtomic) / 10 ** USDC_DECIMALS;
  const attributedTransfers = transfers.length - buyerTransfers - payeeTransfers - otherTransfers;
  const attributedAtomic = totalAtomic - buyerAtomic - payeeAtomic - otherAtomic;
  const attributedUsdc = Number(attributedAtomic) / 10 ** USDC_DECIMALS;
  const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);
  const shareOfTransfers = (part: number) => share(part, transfers.length);
  const shareOfUsdc = (part: number) => share(part, totalUsdc);

  const selfSettled: SelfSettledSplit = {
    label: SELF_SETTLED_LABEL,
    transfers7d: buyerTransfers,
    usdc: buyerUsdc,
    atomic: buyerAtomic.toString(),
    shareOfTransfers: shareOfTransfers(buyerTransfers),
    shareOfUsdc: shareOfUsdc(buyerUsdc),
  };
  const payee: PayeeSplit = {
    label: PAYEE_LABEL,
    transfers7d: payeeTransfers,
    usdc: payeeUsdc,
    atomic: payeeAtomic.toString(),
    shareOfTransfers: shareOfTransfers(payeeTransfers),
    shareOfUsdc: shareOfUsdc(payeeUsdc),
  };
  const unattributed: UnattributedSplit = {
    label: ATTRIBUTION_REMAINDER_LABEL,
    transfers7d: otherTransfers,
    usdc: otherUsdc,
    atomic: otherAtomic.toString(),
    shareOfTransfers: shareOfTransfers(otherTransfers),
    shareOfUsdc: shareOfUsdc(otherUsdc),
  };
  const roleSplit: RoleSplit[] = [
    {
      role: "buyer",
      transfers7d: buyerTransfers,
      usdc: buyerUsdc,
      atomic: buyerAtomic.toString(),
      shareOfTransfers: selfSettled.shareOfTransfers,
      shareOfUsdc: selfSettled.shareOfUsdc,
    },
    {
      role: "payee",
      transfers7d: payeeTransfers,
      usdc: payeeUsdc,
      atomic: payeeAtomic.toString(),
      shareOfTransfers: payee.shareOfTransfers,
      shareOfUsdc: payee.shareOfUsdc,
    },
    ...split.map((row) => ({
      role: `settler:${row.operator}` as const,
      transfers7d: row.transfers7d,
      usdc: row.usdc,
      atomic: row.atomic,
      shareOfTransfers: shareOfTransfers(row.transfers7d),
      shareOfUsdc: shareOfUsdc(row.usdc),
    })),
    {
      role: "other",
      transfers7d: otherTransfers,
      usdc: otherUsdc,
      atomic: otherAtomic.toString(),
      shareOfTransfers: unattributed.shareOfTransfers,
      shareOfUsdc: unattributed.shareOfUsdc,
    },
  ];

  return {
    totals: {
      transfers7d: transfers.length,
      usdc: totalUsdc,
      atomic: totalAtomic.toString(),
      addresses: payees.size,
      payers7d: payers.size,
    },
    split,
    roleSplit,
    selfSettled,
    payee,
    unattributed,
    coverage: {
      sellerAddresses: payees.size,
      facilitatorAddresses: index.size,
      facilitatorOperators: operators.size,
      transactionSendersResolved: transfers.length - missingSenders,
      transactionSendersMissing: missingSenders,
      attributedShareOfTransfers: share(attributedTransfers, transfers.length),
      attributedShareOfUsdc: share(attributedUsdc, totalUsdc),
      selfSettledShareOfTransfers: selfSettled.shareOfTransfers,
      selfSettledShareOfUsdc: selfSettled.shareOfUsdc,
      payeeShareOfTransfers: payee.shareOfTransfers,
      payeeShareOfUsdc: payee.shareOfUsdc,
      floorNotCensus: true,
    },
  };
}

function pct(value: number | null): string {
  if (value === null) return "n/a";
  return `${(value * 100).toFixed(1)}%`;
}

function usd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The published copy. One function so the split, both remainders and the coverage statement are
 * written together; a caller cannot print the volume without the remainders and the floor caveat.
 */
export function attributionStatement(summary: AttributionSummary, context: {
  fromBlock: number;
  toBlock: number;
  from: string | null;
  to: string | null;
  sellerAddresses: number;
  mapReadOn: string;
  partial?: boolean;
}): string[] {
  const window = `${context.fromBlock.toLocaleString("en-US")}–${context.toBlock.toLocaleString("en-US")}`;
  const lines: string[] = [
    `Volume scanned: ${summary.totals.transfers7d.toLocaleString("en-US")} USDC transfers (${usd(summary.totals.usdc)}) to ${context.sellerAddresses} known seller payTo addresses in Base blocks ${window}${context.partial ? " (partial — uncovered ranges and unresolved transaction senders are listed in the JSON)" : ""}.`,
  ];
  for (const row of summary.split) {
    /* Name the measured live subset when there is one: 40 mapped Coinbase addresses are not 40 senders (#1777). */
    const activity =
      row.liveAddresses + row.idleAddresses > 0
        ? ` ${row.liveAddresses} of them measured sending, ${row.idleAddresses} idle`
        : "";
    lines.push(`${row.operator}: ${row.transfers7d.toLocaleString("en-US")} transfers, ${usd(row.usdc)} (${row.addresses} settler address${row.addresses === 1 ? "" : "es"} on the map${activity}).`);
  }
  lines.push("Role split (classified before any facilitator share is computed):");
  for (const row of summary.roleSplit) {
    lines.push(`  ${row.role}: ${row.transfers7d.toLocaleString("en-US")} transfers, ${usd(row.usdc)} (${pct(row.shareOfTransfers)} of transfers, ${pct(row.shareOfUsdc)} of value).`);
  }
  lines.push(
    `Self-settled — ${summary.selfSettled.label}: ${summary.selfSettled.transfers7d.toLocaleString("en-US")} transfers, ${usd(summary.selfSettled.usdc)} (${pct(summary.selfSettled.shareOfTransfers)} of transfers, ${pct(summary.selfSettled.shareOfUsdc)} of value). The buyer sent the transfer directly, so no facilitator is visible on it.`,
  );
  lines.push(
    `Payee-submitted — ${summary.payee.label}: ${summary.payee.transfers7d.toLocaleString("en-US")} transfers, ${usd(summary.payee.usdc)} (${pct(summary.payee.shareOfTransfers)} of transfers, ${pct(summary.payee.shareOfUsdc)} of value). The payee relayed its own inflow, so it is never counted as facilitator-settled.`,
  );
  lines.push(
    `Other — ${summary.unattributed.label}: ${summary.unattributed.transfers7d.toLocaleString("en-US")} transfers, ${usd(summary.unattributed.usdc)} (${pct(summary.unattributed.shareOfTransfers)} of transfers, ${pct(summary.unattributed.shareOfUsdc)} of value). It is named, not dropped.`,
  );
  lines.push(
    `Coverage: the map (${summary.coverage.facilitatorAddresses} Base settler addresses, ${summary.coverage.facilitatorOperators} operators, read ${context.mapReadOn}) could address ${pct(summary.coverage.attributedShareOfTransfers)} of scanned transfers through the transaction sender (\`tx.from\`, the EIP-3009 submitter); ${pct(summary.coverage.selfSettledShareOfTransfers)} are buyer-submitted and ${pct(summary.coverage.payeeShareOfTransfers)} are payee-submitted. That is a floor on facilitator attribution, not a census — the seller set is the committed watchlist, not every seller, and a router, relayer or unpublished settler is counted as other.`,
  );
  lines.push(...COVERAGE_LIMITS);
  return lines;
}

/** Schema check for the committed output. Empty list = publishable. */
export function attributionProblems(file: unknown): string[] {
  const problems: string[] = [];
  if (file === null || typeof file !== "object") return ["the attribution file is not an object"];
  const candidate = file as Record<string, unknown>;

  if (candidate.schema !== ATTRIBUTION_SCHEMA) problems.push(`\`schema\` is not ${ATTRIBUTION_SCHEMA}`);
  if (typeof candidate.generatedAt !== "string" || Number.isNaN(Date.parse(candidate.generatedAt))) {
    problems.push("`generatedAt` is not an ISO timestamp");
  }
  if (typeof candidate.readOn !== "string" || !ISO_DATE.test(candidate.readOn)) problems.push("`readOn` is not a YYYY-MM-DD date");

  const window = candidate.window as Partial<AttributionWindow> | undefined;
  if (!window || typeof window !== "object") {
    problems.push("`window` is missing");
  } else {
    if (!Number.isSafeInteger(window.fromBlock) || (window.fromBlock as number) <= 0) problems.push("`window.fromBlock` is not a positive block");
    if (!Number.isSafeInteger(window.toBlock) || (window.toBlock as number) < (window.fromBlock as number)) {
      problems.push("`window.toBlock` is not a block at or after `fromBlock`");
    }
    if (!window.from || !window.to) problems.push("`window` has no readable timestamps");
  }

  const rpc = candidate.rpc as Partial<AttributionRpc> | undefined;
  if (!rpc || typeof rpc !== "object") problems.push("`rpc` is missing");
  else if (typeof rpc.endpoint !== "string" || rpc.endpoint.length === 0) problems.push("`rpc.endpoint` is missing — an unrecorded endpoint is an uncheckable number");

  const totals = candidate.totals as Partial<AttributionTotals> | undefined;
  const split = candidate.split as unknown;
  const roleSplit = candidate.roleSplit as unknown;
  const selfSettled = candidate.selfSettled as Partial<SelfSettledSplit> | undefined;
  const payee = candidate.payee as Partial<PayeeSplit> | undefined;
  const unattributed = candidate.unattributed as Partial<UnattributedSplit> | undefined;
  if (!Array.isArray(split)) problems.push("`split` is not an array");
  if (!Array.isArray(roleSplit)) problems.push("`roleSplit` is not an array — the four-way role split must be present");
  if (!totals || typeof totals !== "object") problems.push("`totals` is missing");
  if (!selfSettled || typeof selfSettled !== "object") problems.push("`selfSettled` is missing — the buyer role must be visible");
  if (!payee || typeof payee !== "object") problems.push("`payee` is missing — the payee-submitted role must be visible");
  if (!unattributed || typeof unattributed !== "object") problems.push("`unattributed` is missing — the other role must be visible");

  if (Array.isArray(split) && totals && selfSettled && payee && unattributed) {
    let transfers = 0;
    let atomic = 0n;
    const operators = new Set<string>();
    for (const [index, raw] of split.entries()) {
      const row = raw as Partial<FacilitatorSplit>;
      if (typeof row.operator !== "string" || row.operator.length === 0) problems.push(`split[${index}].operator is missing`);
      else if (operators.has(row.operator)) problems.push(`split[${index}] repeats operator ${row.operator}`);
      else operators.add(row.operator);
      if (!Number.isSafeInteger(row.transfers7d) || (row.transfers7d as number) < 0) problems.push(`split[${index}].transfers7d is not a count`);
      else transfers += row.transfers7d as number;
      if (typeof row.atomic !== "string" || !/^\d+$/.test(row.atomic)) problems.push(`split[${index}].atomic is not an integer string`);
      else atomic += BigInt(row.atomic);
    }
    for (const [name, bucket] of [
      ["selfSettled", selfSettled],
      ["payee", payee],
      ["unattributed", unattributed],
    ] as const) {
      const bucketTransfers = bucket.transfers7d as number;
      if (!Number.isSafeInteger(bucketTransfers) || bucketTransfers < 0) problems.push(`\`${name}.transfers7d\` is not a count`);
      else transfers += bucketTransfers;
      if (typeof bucket.atomic === "string" && /^\d+$/.test(bucket.atomic)) atomic += BigInt(bucket.atomic);
      else problems.push(`\`${name}.atomic\` is not an integer string`);
    }
    if (transfers !== totals.transfers7d) problems.push(`split + selfSettled + payee + remainder = ${transfers}, but totals.transfers7d = ${String(totals.transfers7d)}`);
    if (atomic.toString() !== totals.atomic) problems.push(`split + selfSettled + payee + remainder atomic = ${atomic.toString()}, but totals.atomic = ${String(totals.atomic)}`);
    if (selfSettled.label !== SELF_SETTLED_LABEL) problems.push("`selfSettled.label` does not name the buyer role");
    if (payee.label !== PAYEE_LABEL) problems.push("`payee.label` does not name the payee-submitted role");
    if (unattributed.label !== ATTRIBUTION_REMAINDER_LABEL) problems.push("`unattributed.label` does not name the other role");
  }

  if (Array.isArray(roleSplit)) {
    let transfers = 0;
    let atomic = 0n;
    const roles = new Set<string>();
    const settlerRoles = new Map<string, { transfers7d: number; atomic: string }>();
    for (const [index, raw] of roleSplit.entries()) {
      const row = raw as Partial<RoleSplit>;
      const role = row.role;
      if (typeof role !== "string" || !/^(buyer|payee|other|settler:.+)$/.test(role)) {
        problems.push(`roleSplit[${index}].role is not buyer, payee, settler:<operator> or other`);
        continue;
      }
      if (roles.has(role)) problems.push(`roleSplit[${index}] repeats role ${role}`);
      roles.add(role);
      const transfers7d = asCount(row.transfers7d);
      if (transfers7d === null) problems.push(`roleSplit[${index}].transfers7d is not a count`);
      else transfers += transfers7d;
      if (typeof row.atomic !== "string" || !/^\d+$/.test(row.atomic)) problems.push(`roleSplit[${index}].atomic is not an integer string`);
      else atomic += BigInt(row.atomic);
      if (role.startsWith("settler:")) {
        settlerRoles.set(role.slice("settler:".length), {
          transfers7d: transfers7d ?? 0,
          atomic: String(row.atomic),
        });
      }
    }
    for (const required of ["buyer", "payee", "other"]) {
      if (!roles.has(required)) problems.push(`roleSplit is missing the ${required} role`);
    }
    if (totals && transfers !== totals.transfers7d) problems.push(`roleSplit transfers = ${transfers}, but totals.transfers7d = ${String(totals.transfers7d)}`);
    if (totals && atomic.toString() !== totals.atomic) problems.push(`roleSplit atomic = ${atomic.toString()}, but totals.atomic = ${String(totals.atomic)}`);
    if (Array.isArray(split)) {
      for (const raw of split) {
        const row = raw as Partial<FacilitatorSplit>;
        if (typeof row.operator !== "string") continue;
        const roleRow = settlerRoles.get(row.operator);
        if (!roleRow) problems.push(`roleSplit is missing settler:${row.operator}`);
        else if (roleRow.transfers7d !== row.transfers7d || roleRow.atomic !== row.atomic) {
          problems.push(`roleSplit settler:${row.operator} does not match split row`);
        }
      }
    }
  }

  const coverage = candidate.coverage as Record<string, unknown> | undefined;
  if (!coverage || coverage.floorNotCensus !== true) problems.push("`coverage.floorNotCensus` is not true — the split must be published as a floor");

  const txLookup = rpc?.transactionSenders;
  if (txLookup !== undefined && (!Number.isSafeInteger(txLookup.unresolvedTransactions) || txLookup.unresolvedTransactions < 0)) {
    problems.push("`rpc.transactionSenders.unresolvedTransactions` is not a count");
  }

  return problems;
}
