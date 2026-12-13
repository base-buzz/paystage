/**
 * The amount half of a verdict — ceiling, settlement and the difference.
 *
 * An x402 `upto` payment authorises a maximum and lets the seller settle at or below it. The
 * decision record has to carry both numbers, because "approved" and "charged" are different
 * facts: a payer that only records the ceiling cannot tell a respected limit from a full charge,
 * and a payer that fills an unknown settlement with the ceiling is reporting the authorisation as
 * the charge. Both are the bug this module exists to prevent.
 *
 * Amounts stay decimal integer strings end to end. JSON numbers lose precision above 2^53 and a
 * float would turn `1000` atomic USDC into `0.001` at the wrong scale.
 */

/** The three amount fields a verdict carries. */
export interface SettlementAmounts {
  /** The maximum the payment was authorised to settle, in atomic units. `null` when unreadable. */
  ceilingAtomic?: string | null;
  /**
   * What the final response's `PAYMENT-RESPONSE` reported as settled, in atomic units.
   *
   * **`null` means unknown** — the header was absent, unreadable, or carried no amount. It is never
   * the ceiling and never `0`; an unknown charge is not a free payment.
   */
  settledAtomic?: string | null;
  /** `ceilingAtomic - settledAtomic` when both are known, else `null`. Negative means over the ceiling. */
  underAtomic?: string | null;
}

/** Read an atomic amount from a string or an integer number; `null` when it is not a base-unit integer. */
export function atomicAmount(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
  }
  return null;
}

/** The ceiling, the settled amount and their delta — each independently `null` when unknown. */
export function settlementFields(ceiling: unknown, settled: unknown): Required<SettlementAmounts> {
  const ceilingAtomic = atomicAmount(ceiling);
  const settledAtomic = atomicAmount(settled);
  const underAtomic =
    ceilingAtomic !== null && settledAtomic !== null
      ? (BigInt(ceilingAtomic) - BigInt(settledAtomic)).toString()
      : null;
  return { ceilingAtomic, settledAtomic, underAtomic };
}

/**
 * Attach the settlement to an already-reported verdict.
 *
 * Only the amount fields change: the decision and its reasons are facts from before the signature
 * and must not be rewritten by what the seller did afterwards.
 */
export function applySettlement<T extends SettlementAmounts>(record: T, settled: unknown): T {
  return { ...record, ...settlementFields(record.ceilingAtomic, settled) };
}

/**
 * Decode the settle receipt's `amount` from a base64 `PAYMENT-RESPONSE`.
 *
 * `null` when the header is absent, unparseable, or carries no amount. A receipt with
 * `success: true` and no `amount` still has an unknown charge; it is not zero.
 */
export function decodeSettlementAmount(header: string | null | undefined): string | null {
  if (!header) return null;
  try {
    const json =
      typeof atob === "function" ? atob(header) : Buffer.from(header, "base64").toString("utf8");
    const parsed = JSON.parse(json) as { amount?: unknown } | null;
    return atomicAmount(parsed?.amount);
  } catch {
    return null;
  }
}

function thousands(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * One line a paying client can print: both numbers and whether the settlement respected the cap.
 *
 * `settled: unknown` is deliberately blunt. When the header is missing there is no charge to
 * report, and inventing one (even the ceiling, even zero) would be the exact confusion the
 * ceiling/settled split exists to prevent.
 */
export function formatSettlementLine(verdict: SettlementAmounts): string {
  const ceiling = atomicAmount(verdict.ceilingAtomic);
  const settled = atomicAmount(verdict.settledAtomic);

  if (settled === null) {
    return ceiling === null
      ? "settled: unknown (ceiling unknown)"
      : `ceiling ${thousands(ceiling)} atomic, settled: unknown`;
  }
  if (ceiling === null) {
    return `ceiling unknown, settled ${thousands(settled)} atomic`;
  }

  const under = verdict.underAtomic ?? (BigInt(ceiling) - BigInt(settled)).toString();
  const relation =
    BigInt(under) > 0n
      ? `respected, ${thousands(under)} under`
      : BigInt(under) === 0n
        ? "respected, 0 under"
        : `over by ${thousands((-BigInt(under)).toString())}`;

  return `ceiling ${thousands(ceiling)} atomic, settled ${thousands(settled)} atomic — ${relation}`;
}
