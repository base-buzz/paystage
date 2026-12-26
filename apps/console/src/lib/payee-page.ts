/**
 * `/p/<address>` — one citable page per payee (#1164).
 *
 * The page states facts about an address, never a reputation score. Every figure is derived from a
 * committed artefact and carries its own as-of date:
 *
 *   - **hosts and advertised price** — the 2026-12-06 host sweep (`docs/state/host-sweep-2026-12-06.json`)
 *     and the 2026-12-06 payee sweep (`payee-sweep.generated.json`), merged by host;
 *   - **7-day transfers** — the x402 Observatory providers capture of 2026-12-06, joined on host. A host
 *     contributes its volume once, to its primary payee, and identical
 *     `(transfers7d, income7dUsd, payers7d)` observations across a payee's hosts collapse to one (R143);
 *   - **top-1 payer share** — the committed six-hour per-payer sample of 2026-12-05 (#720). Only the six
 *     measured apps carry a payer map, so every other address reads `not measured`, never `0%`;
 *   - **earliest seen** — the earliest observation date across the committed captures that name the
 *     address (directory, chain-coverage probe, payee sweep, host sweep, payer sample);
 *   - **coverage** — R336's countable-income line (`#1142`, `payee-coverage.ts`).
 *
 * "Every payee we can map" is the union of the addresses named by those committed captures (the
 * directory, the host sweep, the payee sweep, the chain-coverage map and the payer sample), excluding
 * the zero address. An unknown address returns `null` so the route can answer 404.
 */
import HOST_SWEEP_JSON from "../../../../docs/state/host-sweep-2026-12-06.json";
import PAYEE_SWEEP_JSON from "@/lib/payee-sweep.generated.json";
import OBSERVATORY_JSON from "@/lib/market-observatory.providers.json";
import PAYER_JSON from "@/lib/market-payer-concentration.generated.json";
import DIRECTORY_JSON from "@/lib/directory.generated.json";
import CHAIN_SPLIT_JSON from "@/lib/market-chain-split-addresses.json";
import {
  PAYEE_INCOME_COVERAGE,
  PAYEE_MAP_COVERAGE,
  payeeCoverageLine,
  payeeCoverageSentence,
} from "@/lib/payee-coverage";
import {
  AX1_PRICE_MEASURED_ON,
  ax1PriceLadderNote,
  ax1PriceLadderValue,
  ax1SupplyRunNote,
  ax1SupplyRunValue,
  isAx1Payee,
} from "@/lib/ax1-price-ladder";

/* ---------- artifact shapes (minimal; the committed files are the source) ---------- */

interface HostSweepRow {
  host?: string | null;
  path?: string | null;
  method?: string | null;
  pagePrice?: number | null;
  status?: number | null;
  payTo?: string | null;
  alive?: boolean | null;
}

interface HostSweepFile {
  at?: string | null;
  rows?: HostSweepRow[] | null;
}

interface PayeeSweepRow {
  host?: string | null;
  url?: string | null;
  path?: string | null;
  method?: string | null;
  priceUsd?: number | null;
  readAt?: string | null;
  status?: number | null;
  payees?: string[] | null;
  payTo?: string | null;
}

interface PayeeSweepFile {
  sweepDate?: string | null;
  rows?: PayeeSweepRow[] | null;
}

interface ObservatoryRow {
  host: string;
  transfers7d: number;
  income7dUsd: number;
  payers7d: number;
}

interface ObservatoryFile {
  at?: string | null;
  rows?: ObservatoryRow[] | null;
}

interface PayerApp {
  host: string;
  payoutAddress: string | null;
  status: "measured" | "not measured";
  topPayerShare: number | null;
  distinctPayers: number | null;
  /** The artefact's transfer count for the sample window; named with the window so it cannot be read as 7-day. */
  transfers6h: number | null;
  income7dUsd: number | null;
}

interface PayerFile {
  capture?: { at?: string | null } | null;
  window?: { label?: string | null; fromIso?: string | null; toIso?: string | null } | null;
  apps?: PayerApp[] | null;
}

interface DirectoryRow {
  host?: string | null;
  resource?: string | null;
  method?: string | null;
  priceUsd?: number | null;
  firstVerifiedOn?: string | null;
  lastVerifiedOn?: string | null;
  payTo?: string | null;
}

interface ChainEntry {
  chain?: string | null;
  address?: string | null;
  source?: string | null;
}

interface ChainSeller {
  host?: string | null;
  chains?: ChainEntry[] | null;
}

const HOST_SWEEP = HOST_SWEEP_JSON as unknown as HostSweepFile;
const PAYEE_SWEEP = PAYEE_SWEEP_JSON as unknown as PayeeSweepFile;
const OBSERVATORY = OBSERVATORY_JSON as unknown as ObservatoryFile;
const PAYER = PAYER_JSON as unknown as PayerFile;
const DIRECTORY = DIRECTORY_JSON as unknown as { verifiedOn?: string | null; firstVerifiedOn?: string | null; rows?: DirectoryRow[] | null };
const CHAIN_SPLIT = CHAIN_SPLIT_JSON as unknown as { sellers?: ChainSeller[] | null };

const ZERO_ADDRESS = /^0x0+$/i;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const countFormatter = new Intl.NumberFormat("en-US");

function dateOnly(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match?.[1] ?? fallback;
}

const HOST_SWEEP_DATE = dateOnly(HOST_SWEEP.at, "2026-12-06");
const PAYEE_SWEEP_DATE = PAYEE_SWEEP.sweepDate ?? "2026-12-06";
const OBSERVATORY_DATE = dateOnly(OBSERVATORY.at, "2026-12-06");
const PAYER_DATE = dateOnly(PAYER.window?.toIso ?? PAYER.capture?.at, "2026-12-21");
const PAYER_WINDOW_LABEL = PAYER.window?.label ?? "6 hours";
const PAYER_WINDOW_END = PAYER.window?.toIso ?? PAYER_DATE;
const DIRECTORY_DATE = dateOnly(DIRECTORY.verifiedOn, "2026-11-27");

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** A short UTC stamp for a window end; long ISO strings are hard to wrap on a narrow card. */
function utcStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const value = date.toISOString();
  return `${value.slice(0, 10)} ${value.slice(11, 16)} UTC`;
}

function keyOf(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const key = trimmed.toLowerCase();
  if (ZERO_ADDRESS.test(key)) return null;
  return key;
}

/* ---------- public shapes ---------- */

/** A figure that can only render with its as-of date. `assertPayeeFigure` enforces it. */
export interface DatedFigure {
  id: string;
  label: string;
  value: string;
  /** ISO date or datetime the figure was measured. Required, never blank. */
  asOf: string;
  window?: string | null;
  note?: string | null;
  source?: string | null;
}

export interface PayeeHostRow {
  host: string;
  url: string;
  method: string | null;
  path: string | null;
  priceUsd: number | null;
  priceText: string;
  priceAsOf: string;
  priceSource: string;
  priceNote: string | null;
  transfers7d: number | null;
  transfersText: string;
  transfersAsOf: string;
  transfersNote: string | null;
  status: number | null;
  statusAsOf: string;
}

export interface PayeeCoverageView {
  line: string;
  sentence: string;
  asOf: string;
  sweepWindow: string;
  captureWindow: string;
  reprobeWindow: string;
  addressable: number;
  withPayee: number;
  reprobed: number;
  recoverable: number;
  payeeRecordsRaw: number;
  distinctHostSweepPayees: number;
  mappedPayeePages: number;
  hostsCapture: number;
  hostsMatched: number;
  hostsUnmapped: number;
  countableIncomeUsd: number;
  addressableIncomeUsd: number;
  unaddressableIncomeUsd: number;
}

export interface PayeeProfile {
  /** Canonical address used in the page URL (lower-case for EVM, original casing where known otherwise). */
  address: string;
  /** Original address as recorded by the sweeps, for display beside the canonical. */
  displayAddress: string;
  isEvm: boolean;
  hostCount: number;
  hosts: PayeeHostRow[];
  figures: DatedFigure[];
  earliestSeen: DatedFigure;
  coverage: PayeeCoverageView;
}

/* ---------- the figure guard and formatters ---------- */

/**
 * The row's failure guard: a figure rendered without its as-of throws, rather than reaching a page.
 * The React renderer calls this for every figure card, and the profile builder calls it for every
 * figure it emits, so a future edit that drops `asOf` fails at render and in the test suite.
 */
export function assertPayeeFigure(figure: DatedFigure): DatedFigure {
  if (!figure || typeof figure !== "object") throw new Error("payee-page: a figure is missing");
  if (typeof figure.id !== "string" || figure.id.trim() === "") {
    throw new Error("payee-page: a figure has no id");
  }
  if (typeof figure.label !== "string" || figure.label.trim() === "") {
    throw new Error(`payee-page: figure "${figure.id}" has no label`);
  }
  if (typeof figure.value !== "string" || figure.value.trim() === "") {
    throw new Error(`payee-page: figure "${figure.label}" has no value`);
  }
  if (typeof figure.asOf !== "string" || figure.asOf.trim() === "") {
    throw new Error(`payee-page: figure "${figure.label}" renders without an as-of date`);
  }
  if (!Number.isFinite(Date.parse(figure.asOf))) {
    throw new Error(`payee-page: figure "${figure.label}" has an unparseable as-of date "${figure.asOf}"`);
  }
  return figure;
}

export function formatCount(value: number): string {
  return countFormatter.format(value);
}

/** Prices in the sweep span $0.000008–$659, so rounding to cents would erase most of the range. */
export function formatAdvertisedPrice(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "not quoted";
  if (value === 0) return "$0";
  if (value >= 1) {
    return `$${value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 8 })}`;
  }
  const fixed = value.toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
  return `$${fixed}`;
}

/** Short display form for headings and metadata; the full address is always printed on the page. */
export function shortPayeeAddress(address: string): string {
  const clean = address.trim();
  if (clean.length <= 16) return clean;
  return `${clean.slice(0, 10)}…${clean.slice(-6)}`;
}

/* ---------- building the map from committed captures ---------- */

interface PriceCandidate {
  value: number;
  asOf: string;
  source: string;
  score: number;
}

interface HostRecord {
  hostDisplay: string;
  key: string;
  url: string;
  method: string | null;
  path: string | null;
  primaryKey: string | null;
  addressKeys: Set<string>;
  priceCandidates: PriceCandidate[];
  priceCheckedAsOf: string;
  status: number | null;
  statusCheckedAsOf: string;
}

interface AddressRecord {
  display: string;
  hostKeys: Set<string>;
}

interface SeenHint {
  date: string;
  source: string;
}

const hostRecords = new Map<string, HostRecord>();
const addressRecords = new Map<string, AddressRecord>();
const seenHints = new Map<string, SeenHint[]>();
const observedByHost = new Map<string, ObservatoryRow>();
const payerByKey = new Map<string, PayerApp>();

function addSeen(key: string, date: string, source: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  const list = seenHints.get(key) ?? [];
  if (!list.some((entry) => entry.date === date && entry.source === source)) list.push({ date, source });
  seenHints.set(key, list);
}

function ensureHost(hostRaw: string): HostRecord {
  const host = hostRaw.trim();
  const key = host.toLowerCase();
  let record = hostRecords.get(key);
  if (!record) {
    record = {
      hostDisplay: host,
      key,
      url: `https://${host}`,
      method: null,
      path: null,
      primaryKey: null,
      addressKeys: new Set(),
      priceCandidates: [],
      priceCheckedAsOf: HOST_SWEEP_DATE,
      status: null,
      statusCheckedAsOf: HOST_SWEEP_DATE,
    };
    hostRecords.set(key, record);
  }
  return record;
}

function addAddressToHost(hostRecord: HostRecord, rawAddress: string | null | undefined): string | null {
  const key = keyOf(rawAddress);
  if (key === null) return null;
  const trimmed = String(rawAddress).trim();
  let record = addressRecords.get(key);
  if (!record) {
    record = { display: trimmed, hostKeys: new Set() };
    addressRecords.set(key, record);
  } else if (record.display === key && trimmed.toLowerCase() === key && trimmed !== key) {
    // Prefer the original mixed-case spelling when one of the captures recorded it.
    record.display = trimmed;
  }
  record.hostKeys.add(hostRecord.key);
  hostRecord.addressKeys.add(key);
  return key;
}

function sweepPath(host: string, rawPath: string | null | undefined): string | null {
  if (typeof rawPath !== "string" || rawPath.trim() === "") return null;
  let path = rawPath.trim();
  if (path.startsWith(host)) path = path.slice(host.length);
  if (!path.startsWith("/")) path = `/${path}`;
  return path;
}

function pathFromUrl(url: string | null | undefined): string | null {
  if (typeof url !== "string" || url.trim() === "") return null;
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return null;
  }
}

function sourceDate(raw: string | null | undefined, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const match = /(\d{4}-\d{2}-\d{2})/.exec(raw);
  return match?.[1] ?? fallback;
}

/* 1. The 2026-12-06 host sweep — the 5,113-host map the row's 2,361 raw payee records come from. */
for (const row of HOST_SWEEP.rows ?? []) {
  if (typeof row?.host !== "string" || row.host.trim() === "") continue;
  const host = row.host.trim();
  const record = ensureHost(host);
  const path = sweepPath(host, row.path);
  if (path) {
    record.path = path;
    record.url = `https://${host}${path}`;
  }
  if (row.method) record.method = String(row.method).toUpperCase();
  if (row.payTo) {
    const key = addAddressToHost(record, row.payTo);
    if (key && record.primaryKey === null) record.primaryKey = key;
    if (key) addSeen(key, HOST_SWEEP_DATE, "host sweep");
  }
  if (typeof row.pagePrice === "number" && Number.isFinite(row.pagePrice)) {
    record.priceCandidates.push({
      value: row.pagePrice,
      asOf: HOST_SWEEP_DATE,
      source: "host sweep",
      score: row.pagePrice > 0 ? 30 : 5,
    });
  }
  if (typeof row.status === "number" && Number.isFinite(row.status)) {
    record.status = row.status;
    record.statusCheckedAsOf = HOST_SWEEP_DATE;
  }
  record.priceCheckedAsOf = HOST_SWEEP_DATE;
}

/* 2. The 2026-12-06 payee sweep — adds the hosts, prices and accept list it recorded. */
for (const row of PAYEE_SWEEP.rows ?? []) {
  if (typeof row?.host !== "string" || row.host.trim() === "") continue;
  const host = row.host.trim();
  const record = ensureHost(host);
  if (typeof row.url === "string" && row.url.trim() !== "") record.url = row.url.trim();
  if (row.method) record.method = String(row.method).toUpperCase();
  if (typeof row.path === "string" && row.path.trim() !== "") record.path = row.path.trim();
  const readDate = dateOnly(row.readAt, PAYEE_SWEEP_DATE);
  const primaryKey = keyOf(row.payTo);
  if (primaryKey && record.primaryKey === null) record.primaryKey = primaryKey;
  const payeeKeys = new Set<string>();
  for (const raw of row.payees ?? []) {
    const key = addAddressToHost(record, raw);
    if (key) payeeKeys.add(key);
  }
  if (primaryKey) payeeKeys.add(primaryKey);
  if (record.primaryKey === null && payeeKeys.size > 0) record.primaryKey = [...payeeKeys].sort()[0];
  for (const key of payeeKeys) addSeen(key, readDate, "payee sweep");
  if (typeof row.priceUsd === "number" && Number.isFinite(row.priceUsd)) {
    record.priceCandidates.push({
      value: row.priceUsd,
      asOf: PAYEE_SWEEP_DATE,
      source: "payee sweep",
      score: row.priceUsd > 0 ? 40 : 10,
    });
  }
  record.priceCheckedAsOf = record.priceCheckedAsOf >= PAYEE_SWEEP_DATE ? record.priceCheckedAsOf : PAYEE_SWEEP_DATE;
  if (record.status === null && typeof row.status === "number" && Number.isFinite(row.status)) {
    record.status = row.status;
    record.statusCheckedAsOf = readDate;
  }
}

/* 3. The directory census — oldest observation for some addresses, and the one distinct price it carries. */
for (const row of DIRECTORY.rows ?? []) {
  if (typeof row?.host !== "string" || row.host.trim() === "") continue;
  const host = row.host.trim();
  const record = ensureHost(host);
  const key = addAddressToHost(record, row.payTo);
  if (!key) continue;
  if (record.primaryKey === null) record.primaryKey = key;
  if (typeof row.resource === "string" && row.resource.trim() !== "") {
    record.url = row.resource.trim();
    record.path = record.path ?? pathFromUrl(row.resource);
  }
  if (row.method) record.method = record.method ?? String(row.method).toUpperCase();
  if (typeof row.priceUsd === "number" && Number.isFinite(row.priceUsd)) {
    record.priceCandidates.push({
      value: row.priceUsd,
      asOf: dateOnly(row.lastVerifiedOn, DIRECTORY_DATE),
      source: "directory census",
      score: row.priceUsd > 0 ? 20 : 1,
    });
  }
  addSeen(key, dateOnly(row.firstVerifiedOn, DIRECTORY_DATE), "directory census");
}

/* 4. The chain-coverage probe map — adds addresses it observed even where the sweep had a null payTo. */
for (const seller of CHAIN_SPLIT.sellers ?? []) {
  if (typeof seller?.host !== "string" || seller.host.trim() === "") continue;
  const host = seller.host.trim();
  const record = ensureHost(host);
  for (const chain of seller.chains ?? []) {
    const key = addAddressToHost(record, chain?.address);
    if (!key) continue;
    if (record.primaryKey === null) record.primaryKey = key;
    addSeen(key, sourceDate(chain?.source, "2026-12-02"), "chain-coverage probe");
  }
}

/* 5. The six-hour per-payer sample — the only committed source of payer share, for six addresses. */
for (const app of PAYER.apps ?? []) {
  if (typeof app?.host !== "string" || app.host.trim() === "") continue;
  const key = keyOf(app.payoutAddress);
  if (!key) continue;
  const record = ensureHost(app.host.trim());
  addAddressToHost(record, app.payoutAddress);
  if (record.primaryKey === null) record.primaryKey = key;
  addSeen(key, PAYER_DATE, "payer concentration sample");
  const existing = payerByKey.get(key);
  if (!existing || (existing.status !== "measured" && app.status === "measured")) payerByKey.set(key, app);
}

/* The observatory capture, joined by host — the same 5,113 host list as the host sweep. */
for (const row of OBSERVATORY.rows ?? []) {
  if (typeof row?.host !== "string" || row.host.trim() === "") continue;
  const key = row.host.trim().toLowerCase();
  observedByHost.set(key, {
    host: row.host.trim(),
    transfers7d: finite(row.transfers7d),
    income7dUsd: finite(row.income7dUsd),
    payers7d: finite(row.payers7d),
  });
}
for (const record of hostRecords.values()) {
  const observed = observedByHost.get(record.key);
  if (!observed) continue;
  if (record.primaryKey) addSeen(record.primaryKey, OBSERVATORY_DATE, "observatory capture");
}

/* ---------- reading one payee ---------- */

function pickPrice(record: HostRecord): PriceCandidate | null {
  if (record.priceCandidates.length === 0) return null;
  return [...record.priceCandidates].sort(
    (a, b) => b.score - a.score || Date.parse(b.asOf) - Date.parse(a.asOf) || a.source.localeCompare(b.source),
  )[0];
}

function earliestSeenFor(key: string): { date: string; source: string } {
  const hints = seenHints.get(key) ?? [];
  if (hints.length === 0) return { date: HOST_SWEEP_DATE, source: "host sweep" };
  const sorted = [...hints].sort((a, b) => a.date.localeCompare(b.date) || a.source.localeCompare(b.source));
  const earliestDate = sorted[0].date;
  const sources = [...new Set(sorted.filter((entry) => entry.date === earliestDate).map((entry) => entry.source))];
  return { date: earliestDate, source: sources.join(" / ") };
}

function coverageView(): PayeeCoverageView {
  return {
    line: payeeCoverageLine(),
    sentence: payeeCoverageSentence(),
    asOf: PAYEE_INCOME_COVERAGE.captureWindow,
    sweepWindow: PAYEE_INCOME_COVERAGE.sweepWindow,
    captureWindow: PAYEE_INCOME_COVERAGE.captureWindow,
    reprobeWindow: PAYEE_MAP_COVERAGE.reprobeWindow,
    addressable: PAYEE_MAP_COVERAGE.addressable,
    withPayee: PAYEE_MAP_COVERAGE.withPayee,
    reprobed: PAYEE_MAP_COVERAGE.reprobed,
    recoverable: PAYEE_MAP_COVERAGE.recoverable,
    payeeRecordsRaw: PAYEE_MAP_COVERAGE.payeeRecordsRaw,
    distinctHostSweepPayees: PAYEE_MAP_COVERAGE.distinctNonZeroPayees,
    mappedPayeePages: addressRecords.size,
    hostsCapture: PAYEE_INCOME_COVERAGE.hostsCapture,
    hostsMatched: PAYEE_INCOME_COVERAGE.hostsMatched,
    hostsUnmapped: PAYEE_INCOME_COVERAGE.hostsUnmapped,
    countableIncomeUsd: PAYEE_INCOME_COVERAGE.countableIncomeUsd,
    addressableIncomeUsd: PAYEE_INCOME_COVERAGE.addressableIncomeUsd,
    unaddressableIncomeUsd: PAYEE_INCOME_COVERAGE.unaddressableIncomeUsd,
  };
}

/**
 * Read one payee's page. Returns `null` for any address no committed capture maps (including the
 * zero address), so the route can answer 404 rather than invent a page.
 */
export function readPayeeProfile(addressRaw: string): PayeeProfile | null {
  const key = keyOf(addressRaw);
  if (key === null) return null;
  const entry = addressRecords.get(key);
  if (!entry) return null;

  const records = [...entry.hostKeys]
    .map((hostKey) => hostRecords.get(hostKey))
    .filter((record): record is HostRecord => Boolean(record))
    .sort((a, b) => a.hostDisplay.localeCompare(b.hostDisplay));

  const observations = new Map<string, number>();
  let hasSecondaryObservation = false;
  let hasPrimaryWithoutObservation = false;
  let latestProbeDate = PAYEE_SWEEP_DATE;

  const hosts: PayeeHostRow[] = records.map((record) => {
    if (record.priceCheckedAsOf > latestProbeDate) latestProbeDate = record.priceCheckedAsOf;
    if (record.statusCheckedAsOf > latestProbeDate) latestProbeDate = record.statusCheckedAsOf;
    const price = pickPrice(record);
    const observed = observedByHost.get(record.key) ?? null;
    const isPrimary = record.primaryKey === key;
    let transfers7d: number | null = null;
    let transfersText = "not measured";
    let transfersNote: string | null = null;
    if (isPrimary && observed) {
      transfers7d = observed.transfers7d;
      transfersText = formatCount(observed.transfers7d);
      const observationKey = `${observed.transfers7d}|${observed.income7dUsd}|${observed.payers7d}`;
      observations.set(observationKey, observed.transfers7d);
    } else if (!isPrimary && observed) {
      transfersText = "not attributed";
      transfersNote = "secondary accept on this host; a host's volume is attributed once to its primary payee";
      hasSecondaryObservation = true;
    } else if (isPrimary && !observed) {
      transfersText = "not measured";
      transfersNote = "this host is not in the 2026-12-06 observatory capture";
      hasPrimaryWithoutObservation = true;
    } else {
      transfersText = "not measured";
      transfersNote = "this host is not in the 2026-12-06 observatory capture";
    }
    return {
      host: record.hostDisplay,
      url: record.url,
      method: record.method,
      path: record.path,
      priceUsd: price ? price.value : null,
      priceText: price ? formatAdvertisedPrice(price.value) : "not quoted",
      priceAsOf: price ? price.asOf : record.priceCheckedAsOf,
      priceSource: price ? price.source : "sweeps",
      priceNote: price ? null : "no advertised price on the sweep rows for this host",
      transfers7d,
      transfersText,
      transfersAsOf: OBSERVATORY_DATE,
      transfersNote,
      status: record.status,
      statusAsOf: record.statusCheckedAsOf,
    };
  });

  const distinctTransfers = [...observations.values()];
  const transfersTotal = distinctTransfers.length > 0 ? distinctTransfers.reduce((sum, value) => sum + value, 0) : null;

  const priced = hosts.filter((host) => host.priceUsd !== null);
  const uniquePrices = [...new Set(priced.map((host) => host.priceUsd as number))].sort((a, b) => a - b);
  const advertisedPrice =
    uniquePrices.length === 0
      ? "not quoted"
      : uniquePrices.length === 1
        ? formatAdvertisedPrice(uniquePrices[0])
        : `${formatAdvertisedPrice(uniquePrices[0])}–${formatAdvertisedPrice(uniquePrices[uniquePrices.length - 1])}`;
  const priceAsOf = priced.length > 0 ? [...priced.map((host) => host.priceAsOf)].sort().slice(-1)[0] : latestProbeDate;
  const priceNote =
    uniquePrices.length === 0
      ? "no host listing mapped to this address carries a quoted price"
      : `${priced.length} priced host listing${priced.length === 1 ? "" : "s"}`;

  const transfersNote =
    transfersTotal !== null
      ? "sum of distinct host observations; identical observations across a payee's hosts count once (R143)"
      : records.length === 0
        ? "no swept host listing names this address"
        : hasSecondaryObservation
          ? "this address is a secondary accept on its host listings; a host's volume is attributed once to its primary payee"
          : hasPrimaryWithoutObservation
            ? "the 2026-12-06 observatory capture has no row for this payee's host"
            : "no host listing for this address carries an observatory row";

  const payerApp = payerByKey.get(key) ?? null;
  const topShare =
    payerApp && payerApp.status === "measured" && typeof payerApp.topPayerShare === "number" && Number.isFinite(payerApp.topPayerShare)
      ? payerApp.topPayerShare
      : null;
  const topPayerValue = topShare === null ? "not measured" : `${(topShare * 100).toFixed(1)}%`;
  const payerTransfers = payerApp?.transfers6h ?? null;
  const topPayerNote =
    topShare === null
      ? payerApp?.status === "measured"
        ? `the scan measured no paying wallet in the window on ${payerApp.host} — not a claim of zero customers`
        : "this address is not in the committed per-payer sample; not measured is not 0%"
      : `top payer's share of ${formatCount(payerTransfers as number)} transfers from ${formatCount(payerApp?.distinctPayers ?? 0)} payer addresses on ${payerApp?.host ?? "its host"}`;

  const earliest = earliestSeenFor(key);

  const figures: DatedFigure[] = [
    {
      id: "host-listings",
      label: "Host listings",
      value: formatCount(hosts.length),
      asOf: latestProbeDate,
      note: "host listings that name this address in our sweeps",
      source: "host sweep + payee sweep",
    },
    {
      id: "advertised-price",
      label: "Advertised price",
      value: advertisedPrice,
      asOf: priceAsOf,
      note: priceNote,
      source: "x402 challenge / provider listing sweeps",
    },
    {
      id: "transfers-7d",
      label: "7-day transfers",
      value: transfersTotal === null ? "not measured" : formatCount(transfersTotal),
      asOf: OBSERVATORY_DATE,
      window: "7-day window",
      note: transfersNote,
      source: "x402 Observatory providers capture 2026-12-06",
    },
    {
      id: "top-payer-share",
      label: "Top-1 payer share",
      value: topPayerValue,
      asOf: PAYER_DATE,
      window: `${PAYER_WINDOW_LABEL} on-chain sample ending ${utcStamp(PAYER_WINDOW_END)}`,
      note: topPayerNote,
      source: "per-payer concentration sample (#720)",
    },
    {
      id: "earliest-seen",
      label: "Earliest seen",
      value: earliest.date,
      asOf: HOST_SWEEP_DATE,
      note: `first observation in our records (${earliest.source}); checked through ${HOST_SWEEP_DATE}`,
      source: earliest.source,
    },
  ];
  /*
   * The AX1 payee note (#1724): the four observed Verdict price points beside the $0.02 list
   * price, and the Supply Run answer. Both are inferences from R658's scan, so each figure's
   * note carries its basis rather than a bare number.
   */
  if (isAx1Payee(key)) {
    figures.push(
      {
        id: "ax1-price-ladder",
        label: "AX1 Verdict prices",
        value: ax1PriceLadderValue(),
        asOf: AX1_PRICE_MEASURED_ON,
        window: "7-day Base USDC transfers to the AX1 payee",
        note: ax1PriceLadderNote(),
        source: "R658 payee scan + $AX1 Key ladder (console.ax1.vc/token)",
      },
      {
        id: "ax1-supply-run",
        label: "Supply Run outside the 449",
        value: ax1SupplyRunValue(),
        asOf: AX1_PRICE_MEASURED_ON,
        note: ax1SupplyRunNote(),
        source: "R658 Clash/AX1 payer overlap",
      },
    );
  }
  for (const figure of figures) assertPayeeFigure(figure);

  const earliestSeen = figures.find((figure) => figure.id === "earliest-seen") as DatedFigure;
  const isEvm = EVM_ADDRESS.test(entry.display);
  const displayAddress = isEvm ? entry.display.toLowerCase() : entry.display;
  const canonicalAddress = isEvm ? key : entry.display;

  return {
    address: canonicalAddress,
    displayAddress,
    isEvm,
    hostCount: hosts.length,
    hosts,
    figures,
    earliestSeen,
    coverage: coverageView(),
  };
}

/** Whether a committed capture maps this address to a page. */
export function hasPayee(address: string): boolean {
  const key = keyOf(address);
  return key !== null && addressRecords.has(key);
}

/** Every mapped address key, for population checks and the done-when test. */
export const MAPPED_PAYEE_ADDRESSES: readonly string[] = [...addressRecords.keys()].sort();

/** The number of payee pages this build can answer with 200. */
export const MAPPED_PAYEE_COUNT = MAPPED_PAYEE_ADDRESSES.length;

export function isEvmAddress(address: string): boolean {
  return EVM_ADDRESS.test(address);
}
