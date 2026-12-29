/**
 * **The settling address beside every facilitator on the board (#961).**
 *
 * The board lists facilitators — the services that verify and settle x402 payments — but a name on its
 * own is a claim about an operator with no address a reader can check. This module joins the committed
 * facilitator disclosure rows (#584) to the committed on-chain attribution capture (#673) and returns,
 * for every facilitator, either:
 *
 *  - **`observed`** — the committed capture recorded at least one USDC transfer whose transaction
 *    sender (`tx.from`, the EIP-3009 submitter) is that facilitator's mapped settler address, so
 *    the address(es) from the same committed map are shown;
 *  - **`unattributed`** — no settlement for that facilitator in the capture, so **no address is shown**.
 *    The published string is `unattributed — no settlement observed`, never a sourced address that the
 *    capture did not observe and never a guess.
 *
 * **Which address this is (#946, #1698).** A settlement carries three addresses: the buyer (`Transfer`
 * `from`), the `payTo` that receives the money, and — on Solana — the fee sponsor. The address shown
 * here is the **transaction sender** (`tx.from`, the EIP-3009 submitter): the facilitator's mapped
 * settler address that submitted the transfer. It is not the buyer's `Transfer.from`, not the
 * seller's `payTo` and not the fee sponsor. The page says so beside the column.
 *
 * **One wording, one place.** The labels and the no-settlement sentence are constants here, and every
 * surface that lists facilitators imports them. `settlingProblems` is the guard the test runs: it fails
 * on a missing label, an observed row with no address, an address that is not in the committed map, or
 * any address at all on an unattributed row.
 *
 * Pure: reads two committed JSON inputs, no network, no clock, no React.
 */
import ATTRIBUTION from "@/lib/facilitator-attribution.generated.json";
import DISCLOSURE from "@/lib/facilitator-disclosure.json";
import { SETTLER_ACTIVITY_BY_ADDRESS, settlerActivityCounts } from "@/lib/market-organic";

/**
 * **Who pays the fee, in one sentence (#1777).** A facilitator's per-settlement fee is the seller's
 * cost, deducted at the seller's facilitator account after the free tier; it is never added to the
 * route price the buyer pays. The CDP figure is quoted from its own docs (read 2026-12-26), and the
 * sentence names the payer because a buyer reading "0.001" would otherwise read it as a markup.
 */
export const CDP_FEE_PAYER_SENTENCE =
  "Coinbase CDP charges the seller, not the buyer: the first 1,000 onchain Facilitator transactions each month are free, then each additional onchain transaction costs $0.001 (docs.cdp.coinbase.com/x402/seller/facilitator.md, read 2026-12-26). It is deducted at the seller's CDP account and never added to the route price.";

/** The map's per-operator settler activity, so the board can name the live subset (#1777). */
export function settlerActivity() {
  return settlerActivityCounts();
}

/** `live`/`idle` for one settler address, or null when it was not measured (#1777). */
export function settlerActivityFor(address: string): "live" | "idle" | null {
  return SETTLER_ACTIVITY_BY_ADDRESS.get(address.trim().toLowerCase()) ?? null;
}

/** The only two labels a facilitator row may carry. A label outside this set is a defect. */
export const SETTLING_LABELS = {
  observed: "observed",
  unattributed: "unattributed",
} as const;

export type SettlingLabel = (typeof SETTLING_LABELS)[keyof typeof SETTLING_LABELS];

/**
 * The exact sentence an unattributed row prints in place of an address. It is a constant so a surface
 * cannot paraphrase it into "address unknown" (which sounds like we lost one) or into an address.
 */
export const NO_OBSERVED_SETTLEMENT = "unattributed — no settlement observed";

/**
 * What the address column is, in the reader's words. #946: a settlement has three addresses, and the
 * page must say which one it shows.
 */
export const SETTLING_ADDRESS_KIND =
  "the transaction sender (`tx.from`, the EIP-3009 submitter) the facilitator settles through — the facilitator's mapped settler address, not the buyer's USDC Transfer `from`, not the seller's payTo and not the fee sponsor";

/** How `observed` is decided, with the capture and its window, so the label can be re-checked. */
export function observedDefinition(): string {
  const capture = attributionCapture();
  return (
    `observed means the committed capture ${capture.path} (read ${capture.readOn}, window ` +
    `${capture.from ?? "unrecorded"} to ${capture.to ?? "unrecorded"}) recorded at least one USDC transfer ` +
    `whose transaction sender (\`tx.from\`, the EIP-3009 submitter) is this facilitator's mapped settler ` +
    `address. It is not a count of HTTP calls, not a claim that every listed address carried a transfer, ` +
    `and not a census of the market.`
  );
}

/** The committed capture, named once so the copy and the test read the same fields. */
export function attributionCapture() {
  const file = ATTRIBUTION as unknown as {
    readOn: string;
    generatedAt: string;
    window?: { from?: string | null; to?: string | null; days?: number };
    rpc?: { partial?: boolean };
    facilitatorMap?: { path?: string; readOn?: string; entries?: SettlingEntry[] };
  };
  return {
    path: "apps/console/src/lib/facilitator-attribution.generated.json",
    readOn: file.readOn,
    generatedAt: file.generatedAt,
    from: file.window?.from ?? null,
    to: file.window?.to ?? null,
    days: file.window?.days ?? null,
    partial: file.rpc?.partial ?? null,
    mapPath: file.facilitatorMap?.path ?? null,
    mapReadOn: file.facilitatorMap?.readOn ?? null,
    entries: file.facilitatorMap?.entries ?? [],
  };
}

export interface SettlingEntry {
  operator: string;
  address: string;
  source: string;
  readOn: string;
  alsoCitedBy?: string;
}

interface ActivityRow {
  operator: string;
  transfers7d: number;
  usdc: number;
  atomic: string;
}

export interface SettlingEvidence {
  /** Settlements the capture recorded from this facilitator's mapped settler addresses. */
  transfers: number;
  usdc: number;
  /** The capture's own window and read date, so the claim is re-checkable. */
  capturedFrom: string | null;
  capturedTo: string | null;
  readOn: string;
  /** True when the capture named uncovered block ranges; the label still stands, with the gap visible. */
  partial: boolean;
}

export interface FacilitatorSettlingRow {
  facilitator: string;
  label: SettlingLabel;
  /** Only an observed row carries addresses; an unattributed row carries none, by construction. */
  addresses: SettlingEntry[];
  /** True when the committed map names any address for this facilitator, observed or not. */
  mapped: boolean;
  evidence: SettlingEvidence;
}

function normalize(address: string): string {
  return address.trim().toLowerCase();
}

function capture(): ReturnType<typeof attributionCapture> {
  return attributionCapture();
}

/** The disclosure table's display names that differ from the attribution map's operator labels. */
const OPERATOR_ALIASES: Record<string, string> = {
  "coinbase cdp": "coinbase",
  ultravioleta: "ultravioletadao",
};

function normalizeOperator(operator: string): string {
  const key = operator.trim().toLowerCase();
  return OPERATOR_ALIASES[key] ?? key;
}

function activityByOperator(): Map<string, ActivityRow> {
  const file = ATTRIBUTION as unknown as {
    split?: ActivityRow[];
    facilitatorActivity?: { perOperator?: ActivityRow[] };
  };
  const map = new Map<string, ActivityRow>();
  const rows = file.split ?? file.facilitatorActivity?.perOperator ?? [];
  for (const row of rows) {
    map.set(normalizeOperator(row.operator), row);
  }
  return map;
}

function activityFor(operator: string): ActivityRow | null {
  return activityByOperator().get(normalizeOperator(operator)) ?? null;
}

function entriesFor(operator: string): SettlingEntry[] {
  const wanted = normalizeOperator(operator);
  return capture().entries.filter((entry) => normalizeOperator(entry.operator) === wanted);
}

/**
 * Every facilitator the disclosure artefact lists, with its settling address and label.
 *
 * The population is the disclosure rows, not the attribution map: a facilitator with no map entry is a
 * visible `unattributed` row, not an absent one. Order follows the committed disclosure file so a
 * regenerated artefact reorders the page only when the source reorders it.
 */
export function facilitatorSettlingRows(
  disclosure: { rows?: Array<{ name: string }> } = DISCLOSURE as { rows: Array<{ name: string }> },
): FacilitatorSettlingRow[] {
  const captured = capture();
  const rows: FacilitatorSettlingRow[] = [];
  for (const disclosureRow of disclosure.rows ?? []) {
    const name = disclosureRow.name;
    const activity = activityFor(name);
    const addresses = entriesFor(name);
    const transfers = activity?.transfers7d ?? 0;
    const observed = transfers > 0 && addresses.length > 0;
    rows.push({
      facilitator: name,
      label: observed ? SETTLING_LABELS.observed : SETTLING_LABELS.unattributed,
      /* The address list is emptied on an unattributed row: the guard in `settlingProblems` and the
         rendered table both treat "address present" as the contradiction this row exists to catch. */
      addresses: observed ? addresses : [],
      mapped: addresses.length > 0,
      evidence: {
        transfers,
        usdc: activity?.usdc ?? 0,
        capturedFrom: captured.from,
        capturedTo: captured.to,
        readOn: captured.readOn,
        partial: captured.partial === true,
      },
    });
  }
  return rows;
}

/** The addresses a committed source names, lower-cased — the only addresses an observed row may print. */
export function committedSettlingAddresses(): Set<string> {
  return new Set(capture().entries.map((entry) => normalize(entry.address)));
}

/** Counts for the page and the test, derived from the same rows the page renders. */
export function settlingCounts(rows: readonly FacilitatorSettlingRow[]): { observed: number; unattributed: number; total: number } {
  let observed = 0;
  let unattributed = 0;
  for (const row of rows) {
    if (row.label === SETTLING_LABELS.observed) observed += 1;
    else if (row.label === SETTLING_LABELS.unattributed) unattributed += 1;
  }
  return { observed, unattributed, total: rows.length };
}

/**
 * The guard, as a pure function so the test can feed it a mutated fixture.
 *
 * Problems returned:
 *  - a row with no label, or a label outside `SETTLING_LABELS`;
 *  - an observed row with no address, an address outside the committed source artefact, or no
 *    observed transfers behind it;
 *  - an unattributed row carrying any address at all, or a capture that recorded transfers for it.
 */
export function settlingProblems(
  rows: readonly FacilitatorSettlingRow[],
  allowedAddresses: ReadonlySet<string> = committedSettlingAddresses(),
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const at = `rows[${index}] (${row.facilitator ?? "unnamed"})`;
    if (typeof row.facilitator !== "string" || row.facilitator.trim().length === 0) problems.push(`${at} has no facilitator name`);
    else if (seen.has(row.facilitator)) problems.push(`${at} repeats facilitator ${row.facilitator}`);
    else seen.add(row.facilitator);

    if (row.label !== SETTLING_LABELS.observed && row.label !== SETTLING_LABELS.unattributed) {
      problems.push(`${at} has no label from SETTLING_LABELS`);
      continue;
    }

    if (row.label === SETTLING_LABELS.observed) {
      if (!Array.isArray(row.addresses) || row.addresses.length === 0) {
        problems.push(`${at} is observed but names no settling address`);
        continue;
      }
      for (const entry of row.addresses) {
        const address = normalize(entry.address);
        if (!allowedAddresses.has(address)) {
          problems.push(`${at} prints ${entry.address}, which is absent from the committed source artefact`);
        }
        if (typeof entry.source !== "string" || entry.source.length === 0) {
          problems.push(`${at} prints ${entry.address} without a committed source`);
        }
        if (typeof entry.readOn !== "string" || entry.readOn.length === 0) {
          problems.push(`${at} prints ${entry.address} without a read date`);
        }
      }
      if (!(row.evidence.transfers > 0)) problems.push(`${at} is observed with no observed settlements behind it`);
    } else {
      if (Array.isArray(row.addresses) && row.addresses.length > 0) {
        problems.push(`${at} is unattributed but renders an address`);
      }
      if (row.evidence.transfers > 0) {
        problems.push(`${at} is unattributed although the committed capture recorded ${row.evidence.transfers} settlement(s)`);
      }
    }
  }
  return problems;
}
