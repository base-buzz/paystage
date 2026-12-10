/**
 * The one formatter behind every published price (#944).
 *
 * A dollar figure on its own does not say what was priced or where it settles. A reader who sees
 * `$0.0042` has to guess both the asset and the chain, and a guess is exactly what this project
 * refuses to publish. So the order is fixed here, once:
 *
 *     USDC on Base · $0.0042
 *
 * — the chain and asset come first, and the `$` figure comes last. Every surface that prints a
 * price calls this module instead of hand-ordering the pieces in its own JSX.
 *
 * Two rules make the order enforceable rather than a convention:
 *
 *  - a `$` figure with **no asset and no chain** throws {@link UnlabelledPriceError}. There is no
 *    "just the number" branch, so a new call site cannot quietly print a bare `$`.
 *  - a figure that genuinely has no chain/asset (a record aggregate, a quote whose row carried
 *    neither field) must say what it is, under the literal `aggregate:` label. That is an explicit
 *    exception a reader can see, not a silently unlabelled dollar figure.
 *
 * Amount formatting never revalues a price: `amountText` keeps the recorded decimal text,
 * `amountUsd` fixes the display digits, and `amountAtomic` converts integer atomic units to an exact
 * decimal string without floating point. Labels and order change here; the number does not.
 */

/** A price's asset and chain, both required. `USDC` alone or `Base` alone is not a label. */
export interface PriceLabel {
  asset: string;
  chain: string;
}

export interface FormatPriceInput {
  /**
   * The price in the asset's atomic units, as an integer string or bigint. Requires `decimals`.
   * This is the exact form: no float ever touches the value.
   */
  amountAtomic?: string | bigint | null;
  /** A dollar-denominated number, formatted with `digits` (default 2). */
  amountUsd?: number | null;
  /** Recorded decimal dollar text, e.g. `"0.0042"` or `"$0.0042"`. Kept verbatim apart from the `$`. */
  amountText?: string | null;
  /** Atomic-unit decimals. Required when `amountAtomic` is given. */
  decimals?: number;
  /** The asset the figure is denominated in. Required unless `aggregate` is given. */
  asset?: string | null;
  /** The chain the figure settles on. Required unless `aggregate` is given. */
  chain?: string | null;
  /**
   * What the figure is, for a price whose record carries no asset and no chain. The rendered prefix
   * is `aggregate: <aggregate>`. It is a visible exception, never a substitute for a guess.
   */
  aggregate?: string | null;
  /** Maximum decimal places for `amountUsd` (default 2). Ignored by `amountText`/`amountAtomic`. */
  digits?: number;
  /** Minimum decimal places for `amountUsd` (default: same as `digits`). */
  minDigits?: number;
  /** Group thousands in `amountUsd`, as the payee table does. Default false. */
  group?: boolean;
}

/** Thrown when a call site asks for a `$` figure without a label. */
export class UnlabelledPriceError extends Error {
  constructor(message = "formatPrice refuses a $ figure with no asset+chain label and no aggregate label") {
    super(message);
    this.name = "UnlabelledPriceError";
  }
}

const clean = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

/**
 * `4200` atomic USDC (6 decimals) → `"0.0042"`. Integer arithmetic only; the value is never rounded
 * and never passes through a float.
 */
export function atomicToDecimal(amountAtomic: string | bigint, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new RangeError(`decimals must be a non-negative integer, got ${decimals}`);
  }
  const raw = typeof amountAtomic === "bigint" ? amountAtomic : BigInt(amountAtomic);
  const negative = raw < 0n;
  const absolute = negative ? -raw : raw;
  const text = absolute.toString().padStart(decimals + 1, "0");
  const whole = text.slice(0, text.length - decimals);
  const fraction = decimals === 0 ? "" : text.slice(text.length - decimals).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** The label prefix: `USDC on Base`, or the explicit `aggregate: <what>` exception. */
export function priceLabelPrefix(input: Pick<FormatPriceInput, "asset" | "chain" | "aggregate">): string {
  const asset = clean(input.asset);
  const chain = clean(input.chain);
  if (asset && chain) return `${asset} on ${chain}`;
  const aggregate = clean(input.aggregate);
  if (aggregate) return `aggregate: ${aggregate}`;
  throw new UnlabelledPriceError();
}

function dollarText(input: FormatPriceInput): string {
  if (clean(input.amountText)) {
    const text = (input.amountText as string).trim().replace(/^\$/, "");
    if (!/^-?\d+(?:\.\d+)?$/.test(text)) throw new RangeError(`amountText is not a decimal amount: ${input.amountText}`);
    return text;
  }
  if (input.amountAtomic !== undefined && input.amountAtomic !== null) {
    if (input.decimals === undefined) throw new RangeError("amountAtomic requires decimals");
    return atomicToDecimal(input.amountAtomic, input.decimals);
  }
  if (input.amountUsd !== undefined && input.amountUsd !== null) {
    if (!Number.isFinite(input.amountUsd)) throw new RangeError("amountUsd must be a finite number");
    const maximum = input.digits ?? 2;
    const minimum = input.minDigits ?? maximum;
    if (!Number.isInteger(maximum) || maximum < 0) throw new RangeError("digits must be a non-negative integer");
    if (!Number.isInteger(minimum) || minimum < 0 || minimum > maximum) {
      throw new RangeError("minDigits must be a non-negative integer no larger than digits");
    }
    return input.amountUsd.toLocaleString("en-US", {
      minimumFractionDigits: minimum,
      maximumFractionDigits: maximum,
      useGrouping: input.group === true,
    });
  }
  throw new RangeError("formatPrice needs one of amountAtomic, amountUsd or amountText");
}

/**
 * `USDC on Base · $0.0042` — chain and asset first, dollar figure last.
 *
 * Throws {@link UnlabelledPriceError} when neither an asset+chain pair nor an aggregate label is
 * supplied, so an unlabelled price fails at its call site rather than rendering.
 */
export function formatPrice(input: FormatPriceInput): string {
  // Resolve the label first: an unlabelled price must refuse even when the amount is also missing.
  const label = priceLabelPrefix(input);
  return `${label} · $${dollarText(input)}`;
}

/** A recorded price string (`"$0.0042"`) with the shared label prefix, keeping the recorded digits. */
export function formatRecordedPrice(amountText: string, labels: Pick<FormatPriceInput, "asset" | "chain" | "aggregate">): string {
  return formatPrice({ ...labels, amountText });
}

/**
 * The guard used by the tests: returns a problem sentence when `text` prints a `$` before any label.
 *
 * A labelled price passes when a `$` is preceded by `asset on chain`; an aggregate passes when the
 * string starts with the explicit `aggregate:` prefix. Every `$` later in the same string is covered
 * by that one prefix — a price band is one line with one label.
 */
export function priceLabelProblem(text: string): string | null {
  const dollar = text.indexOf("$");
  if (dollar === -1) return null;
  const before = text.slice(0, dollar);
  if (/aggregate:\s*\S/.test(before)) return null;
  if (/\b\S[\w./()-]*\s+on\s+\S/.test(before)) return null;
  return `a $ figure appears before any asset/chain or aggregate label: ${text}`;
}
