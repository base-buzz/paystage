/**
 * The period statement (#725): `GET /statement?period=YYYY-MM`.
 *
 * One month of **settled** payments, in integer cents, with the call count, the first and last
 * settlement, a CSV per buyer and per seller, and the rounding residual posted to a named account.
 *
 * ## Money is integer cents, and the residual is explicit
 *
 * `public.events.amount_usdc` is `numeric(18,6)`, so a settled payment can carry sub-cent precision
 * (1 micro-USDC = 1/10,000 of a cent). A statement that reports cents cannot show those fractions, so
 * each settled row is rounded **half-up to whole cents** and the aggregate is rounded once as well.
 * Those two roundings do not always agree:
 *
 *     rows_cents_sum  = Σ round(row_i)
 *     total_cents     = round(Σ row_i)
 *     residual_cents  = rows_cents_sum − total_cents      // integer, can be negative
 *
 * `residual_cents` is the rounding residual. It is not dropped and it is not folded into a party's
 * total: it is posted to `ROUNDING_ACCOUNT` (`rounding:period`) and repeated in every CSV footer, so
 * a reader can reconcile the party rows against the period total exactly:
 *
 *     rows_cents_sum === total_cents + residual_cents
 *
 * A float never touches an amount: every sum is `BigInt` micro-USDC, and cents are integer division.
 *
 * ## The counterparty is a business, or it is unknown
 *
 * The done-when is that the statement names a business counterparty rather than a bare `payTo`. The
 * repository already holds one payee → business mapping: the verified payee registry generated from
 * `docs/registry/services.json` and published as `VERIFIED_PAYEES` by `@paystage/preflight`. This file
 * reuses it instead of inventing names. A payee with exactly one service name is named; a payee with
 * several distinct service names is reported as **unknown** (`multiple_service_names_share_payee`)
 * rather than picking one; a payee with no record is **unknown** (`no_verified_payee_record`) and the
 * `pay_to` address is returned beside it. No name is ever derived from an address.
 *
 * Buyer rows have no mapping anywhere in the repository, so a buyer is a `payer` address with
 * `name_known: false` and `name_unknown_reason: "no_business_mapping_for_payer"`. That is a fact about
 * the data, not a formatting choice.
 *
 * ## Which rows are money
 *
 * Only `decision = "settled"` on Base mainnet (`eip155:8453`). The store filters too; this module
 * checks again so a differently-filtered store cannot quietly widen the statement. A settled row with
 * no usable amount is counted in `call_count` (a call happened) but contributes no cents, and the
 * count is exposed as `unpriced_settlements` instead of being priced as zero silently.
 */

/**
 * A business counterparty as the statement can prove it.
 *
 * `name_known` is not decoration: it is the difference between "the registry names this payee" and
 * "we have an address and nothing else". A renderer that prints `name` without checking this field
 * will print an empty cell where it should print "unknown".
 */
export interface StatementCounterparty {
  /** The payee address, lower-cased. `null` when the row did not record one. */
  pay_to: string | null;
  /** The registered business name, or `null` when it is not known. Never inferred. */
  name: string | null;
  name_known: boolean;
  /** Where a known name came from; `null` when unknown. */
  source: string | null;
  /** Why the name is unknown; `null` when it is known. */
  reason: string | null;
}

/** One party's line in the statement, and one row in that party's CSV. */
export interface StatementPartyRow {
  party: "buyer" | "seller";
  /** The address, lower-cased, or the explicit not-recorded bucket. */
  party_id: string;
  /** The business name when the mapping knows one; `null` otherwise. */
  party_name: string | null;
  name_known: boolean;
  name_source: string | null;
  name_unknown_reason: string | null;
  calls: number;
  total_cents: number;
  first_ts: string;
  last_ts: string;
  first_transaction_id: string | null;
  last_transaction_id: string | null;
}

export interface StatementSettlement {
  ts: string;
  transaction_id: string | null;
}

export interface StatementRounding {
  /** The named account the residual posts to. A constant, not a per-request string. */
  account: string;
  /** Σ per-row rounded cents minus the rounded period total. Integer, may be negative. */
  residual_cents: number;
  /** The sum of the per-party row totals; reconciles as `rows_cents_sum = total_cents + residual_cents`. */
  rows_cents_sum: number;
  total_cents: number;
  /** Why the residual exists, in the response so a CSV reader does not have to read the source. */
  basis: string;
}

/** How batch-settlement calls were settled: by cumulative voucher, separate from per-call txs. */
export interface StatementChannelRow {
  channel_id: string;
  calls: number;
  total_cents: number;
  settlement: "voucher";
  statement: string;
}

export interface StatementBody {
  schema: string;
  period: string;
  period_start: string;
  period_end: string;
  currency: string;
  network: string;
  total_cents: number;
  call_count: number;
  first_settlement: StatementSettlement | null;
  last_settlement: StatementSettlement | null;
  rounding: StatementRounding;
  /**
   * The single counterparty when the period has exactly one seller, so a statement can be read as
   * "we were paid by X". With several sellers this is `null` and `counterparties` carries each one.
   */
  counterparty: StatementCounterparty | null;
  counterparties: StatementCounterparty[];
  buyers: StatementPartyRow[];
  sellers: StatementPartyRow[];
  /** Settled rows with no usable `amount_usdc`: counted as calls, never priced as zero. */
  unpriced_settlements: number;
  /** Count of calls settled by cumulative voucher vs per-call transaction. */
  settlement_methods: { voucher: number; per_call_tx: number };
  /** Batch-settlement channels named in this period, each with its call count and voucher total. */
  channels: StatementChannelRow[];
  /** Human-readable sentence for batch rows; null when the period has no batch settlement. */
  settlement_note: string | null;
  as_of: string;
}

export const STATEMENT_SCHEMA = "paystage.period-statement.v1";
/** The named account the period's rounding residual posts to. */
export const ROUNDING_ACCOUNT = "rounding:period";
export const STATEMENT_CURRENCY = "USDC";
export const PRODUCTION_NETWORK = "eip155:8453";
/** `events.pay_to` / `events.payer` empty. Buckets, not parties. */
export const PAYER_NOT_RECORDED = "payer_not_recorded";
export const PAYEE_NOT_RECORDED = "payee_not_recorded";
/** The source string used whenever `VERIFIED_PAYEES` supplied a name. */
export const COUNTERPARTY_NAME_SOURCE = "verified payee registry (docs/registry/services.json)";

const MICRO_UNITS_PER_USDC = 1_000_000n;
const MICRO_UNITS_PER_CENT = 10_000n;
export const STATEMENT_PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_STATEMENT_ROWS = 100_000;

/** One settled decision read from `public.events`, with `amount_usdc` cast to text by PostgREST. */
export interface StatementEvent {
  id: string;
  ts: string;
  decision: string;
  amount_usdc: string | null;
  pay_to: string | null;
  payer: string | null;
  tx_hash: string | null;
  network: string | null;
  /** Batch-settlement channel id; absent on exact settlements and older rows. */
  channel_id?: string | null;
  /** `voucher` for batch-settlement rows; absent / other for per-call transactions. */
  settlement_kind?: string | null;
  settlement_statement?: string | null;
}

export const VOUCHER_SETTLEMENT_STATEMENT =
  "settled by a cumulative voucher against the channel, not a per-call transaction";
export const PERIOD_SETTLEMENT_NOTE =
  "batch-settlement calls are settled by a cumulative voucher against their channel, not a per-call transaction";

export type StatementPeriod =
  | { ok: true; period: string; start: string; end: string }
  | { ok: false; reason: string };

/**
 * Parse `YYYY-MM` into the half-open UTC month, expressed as inclusive ISO bounds.
 *
 * Explicit, because `new Date("2026-11")` is accepted by some runtimes and silently means the first
 * instant of the month — a statement that dropped four weeks is worse than a 400.
 */
export function parseStatementPeriod(value: unknown): StatementPeriod {
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, reason: "the period is required, in the form YYYY-MM" };
  }
  const text = value.trim();
  if (!STATEMENT_PERIOD_RE.test(text)) {
    return { ok: false, reason: "the period must be a calendar month, YYYY-MM (e.g. 2026-11)" };
  }
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const startMs = Date.UTC(year, month - 1, 1, 0, 0, 0, 0);
  const endMs = Date.UTC(year, month, 1, 0, 0, 0, 0) - 1;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { ok: false, reason: "the period is not a representable month" };
  }
  return {
    ok: true,
    period: text,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
  };
}

/**
 * A whole-USDC decimal string to integer micro-USDC, exactly.
 *
 * Throws on a shape this code will not price (negative, exponent, more than six decimals, a number
 * with no text form). Throwing is deliberate: a statement that silently rounds an unreadable amount
 * to zero is a wrong total with no marker.
 */
export function decimalToMicro(value: unknown): bigint | null {
  if (value === null || value === undefined) return null;
  const text =
    typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (text === "") return null;
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text);
  if (match === null) {
    throw new Error(`amount is not a non-negative decimal with at most 6 places: ${text}`);
  }
  const whole = BigInt(match[1] ?? "0");
  const fraction = (match[2] ?? "").padEnd(6, "0");
  return whole * MICRO_UNITS_PER_USDC + BigInt(fraction === "" ? "0" : fraction);
}

/** Round half-up to whole cents. Amounts are non-negative by construction. */
export function roundHalfUpCents(micro: bigint): bigint {
  return (micro + MICRO_UNITS_PER_CENT / 2n) / MICRO_UNITS_PER_CENT;
}

/** A JSON number that is exact. Beyond this range the statement refuses rather than rounds. */
function safelyRepresentable(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error("the statement total exceeds the largest integer a JSON number can carry exactly");
  }
  return Number(value);
}

/** Lower-case an EVM address, or the explicit bucket when the row did not record one. */
function normaliseAddress(value: unknown, bucket: string): string {
  if (typeof value !== "string") return bucket;
  const text = value.trim().toLowerCase();
  return text === "" ? bucket : text;
}

function normaliseTx(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * The payee → distinct-service-name index built from `VERIFIED_PAYEES`.
 *
 * Built once per request (and cheaply) so the aggregation stays a pure function of its inputs. A
 * payee whose record lists more than one distinct service name is ambiguous, and stays ambiguous:
 * picking the first name would be the fabrication this row forbids.
 */
export type CounterpartyIndex = ReadonlyMap<string, readonly string[]>;

export function buildCounterpartyIndex(
  records: readonly { service: string; payee: string }[],
): CounterpartyIndex {
  const byPayee = new Map<string, Set<string>>();
  for (const record of records) {
    const payee = record.payee.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(payee)) continue;
    const service = record.service.trim();
    if (service === "") continue;
    const names = byPayee.get(payee) ?? new Set<string>();
    names.add(service);
    byPayee.set(payee, names);
  }
  const index = new Map<string, readonly string[]>();
  for (const [payee, names] of byPayee) index.set(payee, [...names].sort());
  return index;
}

/** The seller counterparty for one `pay_to`, using the registry and never a guessed name. */
export function sellerCounterparty(
  payTo: string | null | undefined,
  index: CounterpartyIndex,
): StatementCounterparty {
  const address =
    typeof payTo === "string" && payTo.trim() !== "" ? payTo.trim().toLowerCase() : null;
  if (address === null) {
    return {
      pay_to: null,
      name: null,
      name_known: false,
      source: null,
      reason: PAYEE_NOT_RECORDED,
    };
  }
  const names = index.get(address) ?? [];
  if (names.length === 1) {
    return {
      pay_to: address,
      name: names[0] ?? null,
      name_known: true,
      source: COUNTERPARTY_NAME_SOURCE,
      reason: null,
    };
  }
  if (names.length > 1) {
    return {
      pay_to: address,
      name: null,
      name_known: false,
      source: COUNTERPARTY_NAME_SOURCE,
      reason: `multiple_service_names_share_payee: ${names.join(", ")}`,
    };
  }
  return {
    pay_to: address,
    name: null,
    name_known: false,
    source: null,
    reason: "no_verified_payee_record",
  };
}

/** A buyer has no business mapping anywhere in the repository; say so rather than leave it blank. */
export function buyerCounterparty(payer: string | null): StatementCounterparty {
  return {
    pay_to: payer,
    name: null,
    name_known: false,
    source: null,
    reason: payer === null ? PAYER_NOT_RECORDED : "no_business_mapping_for_payer",
  };
}

interface PartyAccumulator {
  calls: number;
  totalCents: bigint;
  first: { ts: string; id: string; tx: string | null };
  last: { ts: string; id: string; tx: string | null };
}

function accumulate(
  map: Map<string, PartyAccumulator>,
  key: string,
  event: StatementEvent,
  cents: bigint,
): void {
  const current = map.get(key);
  if (current === undefined) {
    map.set(key, {
      calls: 1,
      totalCents: cents,
      first: { ts: event.ts, id: event.id, tx: normaliseTx(event.tx_hash) },
      last: { ts: event.ts, id: event.id, tx: normaliseTx(event.tx_hash) },
    });
    return;
  }
  current.calls += 1;
  current.totalCents += cents;
  // `ts` first, then id, so two rows at the same instant still have a stable first/last.
  if (
    event.ts < current.first.ts ||
    (event.ts === current.first.ts && event.id < current.first.id)
  ) {
    current.first = { ts: event.ts, id: event.id, tx: normaliseTx(event.tx_hash) };
  }
  if (
    event.ts > current.last.ts ||
    (event.ts === current.last.ts && event.id > current.last.id)
  ) {
    current.last = { ts: event.ts, id: event.id, tx: normaliseTx(event.tx_hash) };
  }
}

function partyRows(
  party: "buyer" | "seller",
  map: Map<string, PartyAccumulator>,
  counterpartyOf: (key: string) => StatementCounterparty,
): StatementPartyRow[] {
  return [...map.entries()]
    .map(([key, acc]) => {
      const counterparty = counterpartyOf(key);
      return {
        party,
        party_id: key,
        party_name: counterparty.name,
        name_known: counterparty.name_known,
        name_source: counterparty.source,
        name_unknown_reason: counterparty.reason,
        calls: acc.calls,
        total_cents: safelyRepresentable(acc.totalCents),
        first_ts: acc.first.ts,
        last_ts: acc.last.ts,
        first_transaction_id: acc.first.tx,
        last_transaction_id: acc.last.tx,
      };
    })
    .sort((a, b) => b.total_cents - a.total_cents || a.party_id.localeCompare(b.party_id));
}

/**
 * Build the statement body from settled rows.
 *
 * Pure, so the arithmetic and the counterparty rules are testable without a database. The route
 * passes the rows its store returned and the registry index; nothing else.
 */
export function buildStatement(input: {
  period: string;
  events: readonly StatementEvent[];
  counterparties: CounterpartyIndex;
  asOf?: string;
}): StatementBody {
  const parsed = parseStatementPeriod(input.period);
  if (!parsed.ok) throw new Error(parsed.reason);

  const buyers = new Map<string, PartyAccumulator>();
  const sellers = new Map<string, PartyAccumulator>();
  const seen = new Set<string>();
  const sellerKeys: string[] = [];

  let exactMicro = 0n;
  let rowsCents = 0n;
  let callCount = 0;
  let unpriced = 0;
  let voucherCalls = 0;
  let perCallTx = 0;
  const channels = new Map<string, { calls: number; cents: bigint }>();

  for (const event of input.events) {
    // The store filters; this guards the pure function against a wider store or a hand-built fixture.
    if (event.decision !== "settled") continue;
    if (event.network !== PRODUCTION_NETWORK) continue;
    // A paged store could return the same id twice; the same decision is money once.
    if (seen.has(event.id)) continue;
    seen.add(event.id);

    callCount += 1;
    const isVoucher =
      event.settlement_kind === "voucher" ||
      (typeof event.channel_id === "string" && event.channel_id.trim() !== "");
    if (isVoucher) voucherCalls += 1;
    else perCallTx += 1;
    const micro = decimalToMicro(event.amount_usdc);
    if (micro === null) {
      unpriced += 1;
      continue;
    }
    exactMicro += micro;
    const cents = roundHalfUpCents(micro);
    rowsCents += cents;
    if (typeof event.channel_id === "string" && event.channel_id.trim() !== "") {
      const key = event.channel_id.trim().toLowerCase();
      const current = channels.get(key) ?? { calls: 0, cents: 0n };
      current.calls += 1;
      current.cents += cents;
      channels.set(key, current);
    }

    const buyerKey = normaliseAddress(event.payer, PAYER_NOT_RECORDED);
    const sellerKey = normaliseAddress(event.pay_to, PAYEE_NOT_RECORDED);
    accumulate(buyers, buyerKey, event, cents);
    accumulate(sellers, sellerKey, event, cents);
    if (!sellerKeys.includes(sellerKey)) sellerKeys.push(sellerKey);
  }

  const totalCents = roundHalfUpCents(exactMicro);
  const residualCents = rowsCents - totalCents;

  const buyerRows = partyRows("buyer", buyers, (key) =>
    buyerCounterparty(key === PAYER_NOT_RECORDED ? null : key),
  );
  const sellerRows = partyRows("seller", sellers, (key) =>
    sellerCounterparty(key === PAYEE_NOT_RECORDED ? null : key, input.counterparties),
  );

  const counterparties = [...sellerKeys]
    .sort()
    .map((key) => sellerCounterparty(key === PAYEE_NOT_RECORDED ? null : key, input.counterparties));

  const firstEvent = [...input.events]
    .filter((event) => event.decision === "settled" && event.network === PRODUCTION_NETWORK)
    .sort((a, b) => (a.ts === b.ts ? a.id.localeCompare(b.id) : a.ts.localeCompare(b.ts)));
  const first = firstEvent[0];
  const last = firstEvent.at(-1);

  return {
    schema: STATEMENT_SCHEMA,
    period: parsed.period,
    period_start: parsed.start,
    period_end: parsed.end,
    currency: STATEMENT_CURRENCY,
    network: PRODUCTION_NETWORK,
    total_cents: safelyRepresentable(totalCents),
    call_count: callCount,
    first_settlement:
      first === undefined ? null : { ts: first.ts, transaction_id: normaliseTx(first.tx_hash) },
    last_settlement:
      last === undefined ? null : { ts: last.ts, transaction_id: normaliseTx(last.tx_hash) },
    rounding: {
      account: ROUNDING_ACCOUNT,
      residual_cents: safelyRepresentable(residualCents),
      rows_cents_sum: safelyRepresentable(rowsCents),
      total_cents: safelyRepresentable(totalCents),
      basis:
        "amount_usdc is numeric(18,6), so a settled payment can carry sub-cent precision. Each row " +
        "is rounded half-up to whole cents and the period total is rounded once; the difference " +
        "between the sum of the rounded rows and the rounded total is the residual, posted to " +
        `${ROUNDING_ACCOUNT}. rows_cents_sum = total_cents + residual_cents.`,
    },
    counterparty: counterparties.length === 1 ? (counterparties[0] ?? null) : null,
    counterparties,
    buyers: buyerRows,
    sellers: sellerRows,
    unpriced_settlements: unpriced,
    settlement_methods: { voucher: voucherCalls, per_call_tx: perCallTx },
    channels: [...channels.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([channel_id, row]) => ({
        channel_id,
        calls: row.calls,
        total_cents: safelyRepresentable(row.cents),
        settlement: "voucher" as const,
        statement: `settled by a cumulative voucher against channel ${channel_id}, not a per-call transaction`,
      })),
    settlement_note: channels.size > 0 ? PERIOD_SETTLEMENT_NOTE : null,
    as_of: input.asOf ?? new Date().toISOString(),
  };
}

/** The exact column order for both CSVs. JSON uses the same names. */
export const STATEMENT_CSV_COLUMNS = [
  "party",
  "party_id",
  "party_name",
  "name_known",
  "calls",
  "total_cents",
  "first_ts",
  "last_ts",
] as const;

/** A CSV cell: quote when the value holds a comma, quote, newline or edge whitespace. */
export function statementCsvCell(value: string | number | boolean | null): string {
  const text = value === null ? "" : String(value);
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Render one party CSV **from the same body** the JSON response is built from.
 *
 * The footer is prefixed with `#` so a CSV parser can skip it as a comment, and it carries the
 * residual and its account: a CSV downloaded from the statement reconciles to the period total on
 * its own, without a second request that could disagree.
 */
export function buildStatementCsv(body: StatementBody, party: "buyer" | "seller"): string {
  const rows = party === "buyer" ? body.buyers : body.sellers;
  const lines: string[] = [STATEMENT_CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.party,
        row.party_id,
        row.party_name,
        row.name_known ? "true" : "false",
        row.calls,
        row.total_cents,
        row.first_ts,
        row.last_ts,
      ]
        .map(statementCsvCell)
        .join(","),
    );
  }
  lines.push(`# period,${statementCsvCell(body.period)}`);
  lines.push(`# party,${party}`);
  lines.push(`# call_count,${body.call_count}`);
  lines.push(`# total_cents,${body.total_cents}`);
  lines.push(`# rows_cents_sum,${body.rounding.rows_cents_sum}`);
  lines.push(`# rounding_residual_cents,${body.rounding.residual_cents}`);
  lines.push(`# rounding_account,${statementCsvCell(body.rounding.account)}`);
  lines.push(`# voucher_settlements,${body.settlement_methods.voucher}`);
  lines.push(`# per_call_tx_settlements,${body.settlement_methods.per_call_tx}`);
  for (const channel of body.channels) {
    lines.push(
      `# channel,${channel.channel_id},${channel.calls},${channel.total_cents},${channel.settlement},${statementCsvCell(channel.statement)}`,
    );
  }
  if (body.settlement_note !== null) {
    lines.push(`# settlement_note,${statementCsvCell(body.settlement_note)}`);
  }
  return `${lines.join("\n")}\n`;
}

/** True when a parsed CSV line is one of our comment/footer records rather than a party row. */
export function isStatementCsvFooter(line: string): boolean {
  return line.trimStart().startsWith("#");
}
