/**
 * 402board's scan view (#1074): one query, four labelled kinds of answer.
 *
 * The design (`docs/plan/board-scan-view.md`) keeps the ranking on `/` and adds a doorway. The safety of the
 * doorway is the **kind label**: a host that only appeared in a listing sweep must never be rendered as a
 * settlement. This module therefore makes `kind` and `basis` part of every result, and `scanKindLabel()`
 * is the only label the page prints:
 *
 *   host · listing        a swept host — a challenge was read, not a payment
 *   provider · listing    a provider name from the observable listing detail
 *   price · listing       a quoted price on a listing
 *   payee · settlement    a payee with measured 7-day volume
 *   payee · not measured  an address we hold no settlement figure for
 *
 * Every result carries its source and date. A missing field is `not known`, never `0`. Results are ordered by
 * how well they match, never by income — the ranking lives on `/` and stays there.
 *
 * Nothing here reads the network. The live chain block lives in `payee-live.ts`; this file is the held,
 * committed record, so the search page is reproducible offline.
 */
import { DIRECTORY, type DirectoryRow } from "@/lib/directory";
import { PAYEE_MARKET, type PayeeMarketRow } from "@/lib/market-payees";
import { TRANSFERS_DEFINITION_CORE, TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";
import { PAYEE_SWEEP } from "@/lib/payee-sweep";
import {
  ONE_SHOT_PAYEE_LABEL,
  oneShotHosts,
  oneShotPayeeByAddress,
  oneShotPayeeFact,
  oneShotPayeeFor,
  type OneShotPayeeHost,
} from "@/lib/one-shot-payees";
import { PROVIDER_RESOURCES, type ProviderResourceRecord } from "@/lib/provider-resources";
import volumeJson from "@/lib/market-payees.volume.json";

export type ScanKind = "host" | "payee" | "provider" | "price";
export type ScanBasis = "listing" | "settlement" | "not-measured";

export interface ScanSource {
  label: string;
  /** The date of the primary capture, `YYYY-MM-DD`, or `unstated`. */
  date: string;
  /** A second capture date when the result joins two artefacts. */
  joinedDate?: string | null;
  note?: string;
}

export interface ScanFact {
  label: string;
  value: string;
  note?: string;
}

export interface ScanResult {
  id: string;
  kind: ScanKind;
  basis: ScanBasis;
  title: string;
  subtitle: string | null;
  /** A page on 402board, when the result has one. */
  href: string | null;
  /** The seller's own resource, when the result is a listing. */
  externalHref: string | null;
  source: ScanSource;
  facts: ScanFact[];
  /** Match quality only. Never income, never transfers. */
  score: number;
}

interface VolumeRow {
  host: string;
  transfers7d: number;
  income7dUsd: number;
  payers7d: number;
}

interface VolumeFile {
  captureAt?: string | null;
  rows: VolumeRow[];
}

const VOLUME = volumeJson as unknown as VolumeFile;

const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;
const ZERO_ADDRESS = /^0x0{40}$/;

const marketByPayee = new Map<string, PayeeMarketRow>(
  PAYEE_MARKET.payees.map((row) => [row.address.toLowerCase(), row]),
);
const marketRankByPayee = new Map<string, number>(
  PAYEE_MARKET.payees.map((row, index) => [row.address.toLowerCase(), index + 1]),
);
const incomeRankByPayee = new Map<string, number>(
  PAYEE_MARKET.incomeRanking.top.map((row) => [row.address.toLowerCase(), row.rank]),
);
const volumeByHost = new Map<string, VolumeRow>(
  VOLUME.rows.map((row) => [row.host.trim().toLowerCase(), row]),
);
const providerByHost = new Map<string, ProviderResourceRecord>(
  PROVIDER_RESOURCES.providers.map((row) => [row.host.trim().toLowerCase(), row]),
);
const sweepByPayee = new Map<string, typeof PAYEE_SWEEP.rows>();
for (const row of PAYEE_SWEEP.rows) {
  for (const payee of row.payees ?? []) {
    const key = payee.toLowerCase();
    const list = sweepByPayee.get(key) ?? [];
    list.push(row);
    sweepByPayee.set(key, list);
  }
}

const SWEEP_DATE = PAYEE_SWEEP.sweepDate;
const ONE_SHOT_HOSTS = oneShotHosts();
const VOLUME_DATE = VOLUME.captureAt ?? PAYEE_MARKET.sources.volume.captureAt ?? "unstated";
const PROVIDER_DATE = PROVIDER_RESOURCES.source.detailReadOn ?? "unstated";
const DIRECTORY_DATE = DIRECTORY.verifiedOn ?? "unstated";

const count = new Intl.NumberFormat("en-US");

/** A dollar figure with the precision the price actually needs. A null is `not known`, never `$0`. */
export function money(value: number | null | undefined, digits = 6): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "not known";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits })}`;
}

/** Prices in the sweep span $0.000008–$0.20, so rounding to cents would erase the low end. */
export function priceText(value: number | null | undefined, recorded?: string | null): string {
  if (typeof recorded === "string" && recorded.trim() !== "") return recorded;
  return money(value);
}

export function shortPayee(address: string): string {
  return address.length <= 18 ? address : `${address.slice(0, 10)}…${address.slice(-6)}`;
}

const KIND_LABEL: Record<ScanKind, Record<ScanBasis, string>> = {
  host: {
    listing: "host · listing",
    settlement: "host · settlement",
    "not-measured": "host · not measured",
  },
  payee: {
    listing: "payee · listing",
    settlement: "payee · settlement",
    "not-measured": "payee · not measured",
  },
  provider: {
    listing: "provider · listing",
    settlement: "provider · settlement",
    "not-measured": "provider · not measured",
  },
  price: {
    listing: "price · listing",
    settlement: "price · settlement",
    "not-measured": "price · not measured",
  },
};

/**
 * The label a result prints. `payee · settlement` and `host · listing` are different strings on purpose:
 * the failure this feature must not have is a listing wearing the settlement label.
 */
export function scanKindLabel(result: Pick<ScanResult, "kind" | "basis">): string {
  return KIND_LABEL[result.kind][result.basis];
}

function matchScore(query: string, value: string): number {
  const needle = query.toLowerCase();
  const hay = value.toLowerCase();
  if (hay === needle) return 100;
  if (hay.startsWith(needle)) return 80;
  if (hay.includes(needle)) return 60;
  return 0;
}

function getSummaryOfPayee(address: string): { payers: number | null; knownHosts: number; listedHosts: number } {
  const sweepRows = sweepByPayee.get(address.toLowerCase()) ?? [];
  let payers = 0;
  let knownHosts = 0;
  for (const row of sweepRows) {
    const volume = volumeByHost.get(row.host.trim().toLowerCase());
    if (volume && Number.isFinite(volume.payers7d)) {
      payers += volume.payers7d;
      knownHosts += 1;
    }
  }
  return { payers: knownHosts > 0 ? payers : null, knownHosts, listedHosts: sweepRows.length };
}

function payeeSource(): ScanSource {
  return {
    label: "payee sweep + 7-day observatory volume",
    date: SWEEP_DATE,
    joinedDate: VOLUME_DATE,
    note: "the sweep reads the payTo challenge; the volume capture is a dated third-party measurement, not a re-sweep",
  };
}

function settlementResult(address: string, row: PayeeMarketRow): ScanResult {
  const rank = marketRankByPayee.get(address) ?? null;
  const incomeRank = incomeRankByPayee.get(address) ?? null;
  const payers = getSummaryOfPayee(address);
  const perTransfer = row.transfers7d > 0 ? row.incomeUsd / row.transfers7d : null;
  return {
    id: `payee:${address}`,
    kind: "payee",
    basis: "settlement",
    title: shortPayee(address),
    subtitle: address,
    href: `/p/${address}`,
    externalHref: null,
    source: payeeSource(),
    facts: [
      { label: TRANSFERS_INDEX_LABEL, value: count.format(row.transfers7d), note: `the observatory's reported 7-day count, not settled value. ${TRANSFERS_DEFINITION_CORE}` },
      { label: "7-day income", value: money(row.incomeUsd), note: "the observatory's relative index, not settled value" },
      { label: "host listings", value: count.format(row.hosts) },
      { label: "rank by transfers", value: rank === null ? "not ranked" : `#${count.format(rank)} of ${count.format(PAYEE_MARKET.totals.payees)}` },
      { label: "income rank", value: incomeRank === null ? "outside the published top" : `#${count.format(incomeRank)}` },
      {
        label: "payer wallets",
        value: payers.payers === null ? "not known" : count.format(payers.payers),
        note:
          payers.payers === null
            ? "the volume capture carries no payer row for this payee's hosts"
            : `summed across ${count.format(payers.knownHosts)} host listings; a wallet paying two hosts is counted twice`,
      },
      { label: "per transfer", value: perTransfer === null ? "not known" : money(perTransfer) },
    ],
    score: 100,
  };
}

function notMeasuredPayeeResult(address: string): ScanResult {
  const listed = getSummaryOfPayee(address);
  return {
    id: `payee:${address}`,
    kind: "payee",
    basis: "not-measured",
    title: shortPayee(address),
    subtitle: address,
    href: `/p/${address}`,
    externalHref: null,
    source: {
      label: "no committed settlement capture contains this address",
      date: SWEEP_DATE,
      joinedDate: VOLUME_DATE,
      note: "checked against the payee sweep and the 7-day volume capture; an unmeasured address is not a zero",
    },
    facts: [
      { label: "7-day volume", value: "not measured", note: "this address is not in the dated volume capture" },
      {
        label: "swept host listings",
        value: listed.listedHosts === 0 ? "none" : count.format(listed.listedHosts),
        note: listed.listedHosts === 0 ? "no host in the payee sweep names this address" : "the listing is a challenge read, not a payment",
      },
    ],
    score: 100,
  };
}

/**
 * A sampled address of a one-shot host, searched by address.
 *
 * It is a payee result with no settlement figure: the address answered one challenge and the host quotes a
 * different one next time, so the card names the class and the sample date instead of ranking a wallet.
 */
function oneShotSampledAddressResult(address: string, host: OneShotPayeeHost): ScanResult {
  const fact = oneShotPayeeFact(host.host);
  return {
    id: `payee:${address}`,
    kind: "payee",
    basis: "not-measured",
    title: host.host,
    subtitle: address,
    href: `/p/${address}`,
    externalHref: null,
    source: {
      label: "census payee field — one-shot payee class",
      date: host.sampleDate,
      note: "one sampled address from a host that quotes a fresh payee per request; not a seller wallet",
    },
    facts: [
      { label: "payee", value: fact?.value ?? ONE_SHOT_PAYEE_LABEL, note: fact?.note ?? `sampled ${host.sampleDate}` },
      { label: "7-day volume", value: "not measured", note: "a per-request address is not a stable payee to measure" },
    ],
    score: 100,
  };
}

function hostResult(row: (typeof PAYEE_SWEEP.rows)[number], score: number): ScanResult {
  const evmPayee = (row.payees ?? []).find((payee) => EVM_ADDRESS.test(payee) && !ZERO_ADDRESS.test(payee)) ?? null;
  const provider = providerByHost.get(row.host.trim().toLowerCase());
  const oneShot = oneShotPayeeFor(row.host);
  const oneShotFact = oneShotPayeeFact(row.host);
  return {
    id: `host:${row.host}`,
    kind: "host",
    basis: "listing",
    title: row.host,
    subtitle: `${row.method} ${row.path}`,
    href: oneShot ? null : evmPayee ? `/p/${evmPayee.toLowerCase()}` : null,
    externalHref: row.url,
    source: {
      label: oneShot ? "census payee field + payee sweep" : "payee sweep — challenge read",
      date: oneShot ? oneShot.sampleDate : SWEEP_DATE,
      joinedDate: oneShot ? SWEEP_DATE : null,
      note: oneShot
        ? "the payee field is the one-shot class: the host quotes a fresh EVM payee on every 402 request, so one sampled address is not its wallet"
        : "a listing means the host answered a payment challenge; it does not mean anybody paid it",
    },
    facts: [
      { label: "quoted price", value: priceText(row.priceUsd, provider?.priceUsdText) },
      { label: "challenge", value: row.outcome === "ok" ? `x402 v${row.x402Version ?? "?"} · ${row.challengeSource ?? "unknown source"}` : row.outcome },
      { label: "HTTP status", value: row.status === null ? "no answer" : String(row.status) },
      oneShotFact
        ? { label: "payee", value: oneShotFact.value, note: oneShotFact.note }
        : { label: "payee", value: evmPayee ? shortPayee(evmPayee) : (row.payees ?? [])[0] ?? "no readable payTo" },
    ],
    score,
  };
}

/** A one-shot host the sweep did not reach: the payee field is a class, so there is no address link to open. */
function oneShotHostResult(host: OneShotPayeeHost, score: number): ScanResult {
  const fact = oneShotPayeeFact(host.host);
  return {
    id: `host:${host.host}`,
    kind: "host",
    basis: "listing",
    title: host.host,
    subtitle: "402 challenge · one-shot payee",
    href: null,
    externalHref: `https://${host.host}`,
    source: {
      label: "census payee field — one-shot payee class",
      date: host.sampleDate,
      note: "the host quotes a fresh EVM payee on every 402 request; a listing is not a payment",
    },
    facts: [
      {
        label: "payee",
        value: fact?.value ?? ONE_SHOT_PAYEE_LABEL,
        note: fact?.note ?? `sampled ${host.sampleDate} · not a seller wallet`,
      },
      { label: "challenge", value: "402 · payee per request" },
    ],
    score,
  };
}

function directoryHostResult(row: DirectoryRow, score: number): ScanResult {
  return {
    id: `host:${row.host}`,
    kind: "host",
    basis: "listing",
    title: row.host,
    subtitle: `${row.method} ${row.resource}`,
    href: EVM_ADDRESS.test(row.payTo) ? `/p/${row.payTo.toLowerCase()}` : null,
    externalHref: row.resource,
    source: {
      label: "merchant directory — verified listing",
      date: row.lastVerifiedOn || DIRECTORY_DATE,
      note: "a listing means this host answered a payment challenge when we asked, not that anybody paid it",
    },
    facts: [
      { label: "quoted price", value: priceText(row.priceUsd) },
      { label: "category", value: row.categoryBasis === "default" ? `${row.category} (default)` : row.category },
      { label: "last verified", value: row.lastVerifiedOn || "unstated" },
      { label: "payee", value: row.payTo ? shortPayee(row.payTo) : "not recorded" },
    ],
    score,
  };
}

function providerResult(record: ProviderResourceRecord, kind: "provider" | "price", score: number): ScanResult {
  const volume = volumeByHost.get(record.host.trim().toLowerCase());
  const payerCount = volume && Number.isFinite(volume.payers7d) ? volume.payers7d : null;
  const perTransfer =
    typeof record.transfers7d === "number" && record.transfers7d > 0 && typeof record.income7dUsd === "number"
      ? record.income7dUsd / record.transfers7d
      : null;
  const name = record.name && record.name.trim() !== "" ? record.name.trim() : record.host;
  return {
    id: `${kind}:${record.host}`,
    kind,
    basis: "listing",
    title: kind === "price" ? `${record.priceUsdText} — ${name}` : name,
    subtitle: `${record.host} · ${record.method} ${record.path}`,
    href: null,
    externalHref: record.url,
    source: {
      label: "observatory provider detail",
      date: PROVIDER_DATE,
      joinedDate: volume ? VOLUME_DATE : null,
      note: "the quoted price is the endpoint's own priceMicroUsd; payer and volume figures come from the dated capture",
    },
    facts: [
      { label: "quoted price", value: record.priceUsdText },
      { label: TRANSFERS_INDEX_LABEL, value: record.transfers7d === null ? "not known" : count.format(record.transfers7d), note: `the observatory's reported 7-day count, not settled value. ${TRANSFERS_DEFINITION_CORE}` },
      { label: "7-day income", value: record.income7dUsd === null ? "not known" : money(record.income7dUsd), note: "reported by the observatory, not settled value" },
      { label: "payer wallets", value: payerCount === null ? "not known" : count.format(payerCount) },
      { label: "per transfer", value: perTransfer === null ? "not known" : money(perTransfer) },
    ],
    score,
  };
}

/** `$0.002`, `0.002`, `usd 0.002` — but not a hostname with digits, and never a negative price. */
export function parsePriceQuery(raw: string): number | null {
  const value = raw.trim().toLowerCase().replace(/,/g, "");
  const match = value.match(/^(?:usd\s*)?\$?\s*(\d+(?:\.\d+)?)\s*(?:usd|dollars?)?$/);
  if (!match) return null;
  const price = Number(match[1]);
  return Number.isFinite(price) && price > 0 ? price : null;
}

function cheapestTerm(raw: string): string | null {
  const match = raw.trim().match(/^cheapest\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function hostMatches(query: string, limit: number): ScanResult[] {
  const needle = query.toLowerCase();
  const results: ScanResult[] = [];
  const seen = new Set<string>();

  const sweep = PAYEE_SWEEP.rows
    .map((row) => ({ row, score: matchScore(needle, row.host) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.row.host.localeCompare(b.row.host));
  for (const entry of sweep) {
    const key = entry.row.host.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(hostResult(entry.row, entry.score));
  }

  for (const row of DIRECTORY.rows) {
    const key = row.host.toLowerCase();
    if (seen.has(key)) continue;
    const score = matchScore(needle, row.host);
    if (score === 0) continue;
    seen.add(key);
    results.push(directoryHostResult(row, score));
  }

  for (const host of ONE_SHOT_HOSTS) {
    const key = host.host.toLowerCase();
    if (seen.has(key)) continue;
    const score = matchScore(needle, host.host);
    if (score === 0) continue;
    seen.add(key);
    results.push(oneShotHostResult(host, score));
  }

  return results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}

function providerMatches(query: string, limit: number): ScanResult[] {
  const needle = query.toLowerCase();
  return PROVIDER_RESOURCES.providers
    .map((record) => {
      const name = (record.name ?? "").trim();
      if (name === "" || name.toLowerCase() === record.host.toLowerCase()) return null;
      const score = matchScore(needle, name);
      return score > 0 ? { record, score } : null;
    })
    .filter((entry): entry is { record: ProviderResourceRecord; score: number } => entry !== null)
    .sort((a, b) => b.score - a.score || (a.record.name ?? "").localeCompare(b.record.name ?? "") || a.record.host.localeCompare(b.record.host))
    .slice(0, limit)
    .map((entry) => providerResult(entry.record, "provider", entry.score));
}

function priceMatches(price: number, limit: number): ScanResult[] {
  const tolerance = Math.max(price * 0.05, 1e-12);
  return PROVIDER_RESOURCES.providers
    .map((record) => ({ record, diff: Math.abs(record.priceUsd - price) }))
    .filter((entry) => entry.diff <= tolerance)
    .sort((a, b) => a.diff - b.diff || a.record.host.localeCompare(b.record.host))
    .slice(0, limit)
    .map((entry) => providerResult(entry.record, "price", 100 - entry.diff));
}

function cheapestMatches(term: string, limit: number): ScanResult[] {
  const tokens = term
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && token !== "api" && token !== "the" && token !== "and");
  if (tokens.length === 0) return [];
  return PROVIDER_RESOURCES.providers
    .map((record) => {
      const hay = `${record.name ?? ""} ${record.host}`.toLowerCase();
      const matched = tokens.filter((token) => hay.includes(token)).length;
      return matched > 0 ? { record, matched } : null;
    })
    .filter((entry): entry is { record: ProviderResourceRecord; matched: number } => entry !== null)
    .sort((a, b) => a.record.priceUsd - b.record.priceUsd || a.record.host.localeCompare(b.record.host) || b.matched - a.matched)
    .slice(0, limit)
    .map((entry) => providerResult(entry.record, "price", entry.matched));
}

/**
 * One search. The result set may hold several kinds; every one is labelled and none is ordered by income.
 * `limit` caps each branch, not the total: a query can be a host and a provider name at once.
 */
export function searchScan(raw: string, limit = 20): ScanResult[] {
  const query = raw.trim();
  if (query === "") return [];

  if (EVM_ADDRESS.test(query) && !ZERO_ADDRESS.test(query)) {
    const address = query.toLowerCase();
    const oneShot = oneShotPayeeByAddress(address);
    if (oneShot) return [oneShotSampledAddressResult(address, oneShot)];
    const market = marketByPayee.get(address);
    return [market ? settlementResult(address, market) : notMeasuredPayeeResult(address)];
  }

  const cheapest = cheapestTerm(query);
  if (cheapest !== null) return cheapestMatches(cheapest, limit);

  const price = parsePriceQuery(query);
  if (price !== null) return priceMatches(price, limit);

  const results = [...hostMatches(query, limit), ...providerMatches(query, limit)];
  return results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit * 3);
}

/* ---------- the payee page's held figures ---------- */

export interface PayeeHeldHost {
  host: string;
  price: string;
  url: string;
  path: string;
  status: number | null;
}

export interface PayeeHeld {
  address: string;
  market: PayeeMarketRow | null;
  transferRank: number | null;
  incomeRank: number | null;
  payerSum: number | null;
  payerHosts: number;
  perTransferUsd: number | null;
  hosts: PayeeHeldHost[];
  listedHosts: number;
  window: { label: string; sweepDate: string; volumeDate: string };
}

/** What the committed captures hold for a payee — the left half of `/p/<payee>`, with its window. */
export function heldPayee(address: string): PayeeHeld {
  const clean = address.toLowerCase();
  const market = marketByPayee.get(clean) ?? null;
  const payers = getSummaryOfPayee(clean);
  const sweepRows = sweepByPayee.get(clean) ?? [];
  const hosts: PayeeHeldHost[] = sweepRows
    .map((row) => ({
      host: row.host,
      price: priceText(row.priceUsd, providerByHost.get(row.host.trim().toLowerCase())?.priceUsdText),
      url: row.url,
      path: row.path,
      status: row.status,
    }))
    .sort((a, b) => a.host.localeCompare(b.host));
  return {
    address: clean,
    market,
    transferRank: marketRankByPayee.get(clean) ?? null,
    incomeRank: incomeRankByPayee.get(clean) ?? null,
    payerSum: payers.payers,
    payerHosts: payers.knownHosts,
    perTransferUsd: market && market.transfers7d > 0 ? market.incomeUsd / market.transfers7d : null,
    hosts,
    listedHosts: sweepRows.length,
    window: {
      label: "7-day observatory window, joined to the payTo sweep",
      sweepDate: SWEEP_DATE,
      volumeDate: VOLUME_DATE,
    },
  };
}

/** The search page's four kinds, in the order they are explained to a visitor. */
export const SCAN_KINDS: { kind: ScanKind; label: string; meaning: string }[] = [
  { kind: "host", label: "host", meaning: "a hostname that answered a payment challenge — a listing, not a payment" },
  { kind: "payee", label: "payee", meaning: "a 0x… settlement address, with its measured 7-day figures when we hold them" },
  { kind: "provider", label: "provider", meaning: "a provider name from the observatory's endpoint detail" },
  { kind: "price", label: "price", meaning: "a quoted price on a listing, or cheapest <term> to sort matches by price" },
];

/** The capture dates the scan page prints once, so no result has to repeat them in prose. */
export const SCAN_CAPTURES = {
  sweepDate: SWEEP_DATE,
  volumeDate: VOLUME_DATE,
  providerDate: PROVIDER_DATE,
  directoryDate: DIRECTORY_DATE,
} as const;
