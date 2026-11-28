/**
 * Where the price sits in an x402 challenge, in one place (#466).
 *
 * The probe stores the raw `payment-required` challenge per resource, and `advertisedPriceAtomic` beside it. Before this
 * module, the only thing that read those two together was the ops probe itself: the console had a sentence saying the
 * price is read from `accepts[].amount`, but nothing in the repository implemented that read, so a challenge in a shape
 * the extractor did not know could only be discovered by noticing a wrong number on a page.
 *
 * The rules this module enforces:
 *
 *   - **Atomic amounts stay strings.** A price of `"20000"` is 20,000 atomic USDC units, and it is returned as the
 *     string `"20000"`, never as the number 20000 — JSON numbers lose trailing precision, and a unit conversion in
 *     floating point is how 0.1 + 0.2 becomes a published figure.
 *   - **A `$` display string is converted by decimal-string arithmetic**, not `parseFloat`, so `"$0.02"` is exactly
 *     `"20000"` and a value with more precision than USDC can represent is rejected rather than rounded.
 *   - **A price that matches no known shape is `unknown`.** It is never `0`, never the advertised row's number copied in,
 *     and never a number guessed from the currency label. The caller decides what to publish; this module refuses to
 *     turn an unreadable price into a read one.
 *   - **Absent is not unknown.** A challenge that simply carries no price key is `absent` (the seller advertised nothing
 *     to compare); a challenge that carries a price-ish key whose value cannot be parsed is `unknown`. The distinction
 *     matters because only `unknown` is a defect in the extractor.
 *
 * The shape map below is the whole contract. Add a shape only with a fixture under `scripts/fixtures/prices/` and a case
 * in `scripts/price-shape.test.mjs`; `scripts/derive-census.mjs` re-derives the observed counts from the probe rows.
 */

/** The shapes this extractor understands, in lookup order. `path` is how the price is addressed in the challenge JSON. */
export const PRICE_SHAPES = [
  {
    id: "accepts[0].amount",
    path: "accepts[0].amount",
    encoding: "atomic",
    description: "x402 v2: the first accept's amount, an integer string in atomic token units",
  },
  {
    id: "accepts[0].maxAmountRequired",
    path: "accepts[0].maxAmountRequired",
    encoding: "atomic",
    description: "x402 v1 / legacy: the first accept's maxAmountRequired, an integer string in atomic token units",
  },
  {
    id: "price (atomic)",
    path: "price",
    encoding: "atomic",
    description: "a top-level price that is already an integer atomic amount (string of digits, or an integer number)",
  },
  {
    id: "price ($ display)",
    path: "price",
    encoding: "usd-display",
    description: "a top-level display price such as \"$0.02\", converted by decimal-string arithmetic to atomic units",
  },
];

/** The two non-price outcomes; kept in the same namespace so a summary can count every row exactly once. */
export const PRICE_ABSENT = "absent";
export const PRICE_UNKNOWN = "unknown";

/** Integer atomic amount, or null. Rejects decimals: an `amount` of `"0.002"` is not 0.002 atomic units. */
function atomicOf(value) {
  if (typeof value === "bigint") return value >= 0n ? value.toString() : null;
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  return /^\d+$/.test(text) ? text : null;
}

/**
 * `"$0.02"` → `"20000"` by decimal-string arithmetic, or null.
 *
 * USDC has six decimals. More fractional digits than the token can represent is not rounded silently: rounding a price
 * up or down would publish a number the seller did not quote.
 */
function usdDisplayToAtomic(value) {
  if (typeof value !== "string") return null;
  const match = /^\$\s*(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (match === null) return null;
  const whole = match[1];
  const fraction = match[2] ?? "";
  if (fraction.length > 6 && /[1-9]/.test(fraction.slice(6))) return null;
  const padded = fraction.padEnd(6, "0").slice(0, 6);
  return (BigInt(whole) * 1_000_000n + BigInt(padded || "0")).toString();
}

/**
 * Read the price from a decoded challenge JSON object.
 *
 * Returns `{ shape, atomic }` where `atomic` is a string or null. `shape` is one of `PRICE_SHAPES[].id`, `absent`, or
 * `unknown`. The function never throws on a malformed payload: a probe row whose challenge is not an object is
 * `unknown`, because the extractor could not read it and "unreadable" is exactly the category the page must show.
 */
export function extractAtomicPrice(payload) {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    return { shape: PRICE_UNKNOWN, atomic: null };
  }

  const accepts = Array.isArray(payload.accepts) ? payload.accepts : [];
  const first = accepts[0];
  const hasAccept = first !== null && typeof first === "object" && !Array.isArray(first);
  let sawPriceKey = false;
  let sawUnreadablePrice = false;

  if (hasAccept) {
    for (const [key, encoding] of [
      ["amount", "atomic"],
      ["maxAmountRequired", "atomic"],
    ]) {
      if (!Object.prototype.hasOwnProperty.call(first, key)) continue;
      sawPriceKey = true;
      const atomic = encoding === "atomic" ? atomicOf(first[key]) : null;
      if (atomic !== null) {
        return { shape: key === "amount" ? PRICE_SHAPES[0].id : PRICE_SHAPES[1].id, atomic };
      }
      sawUnreadablePrice = true;
    }
  }

  if (Object.prototype.hasOwnProperty.call(payload, "price")) {
    sawPriceKey = true;
    const price = payload.price;
    const atomic = atomicOf(price);
    if (atomic !== null) return { shape: PRICE_SHAPES[2].id, atomic };
    const display = usdDisplayToAtomic(price);
    if (display !== null) return { shape: PRICE_SHAPES[3].id, atomic: display };
    sawUnreadablePrice = true;
  }

  if (!sawPriceKey) return { shape: PRICE_ABSENT, atomic: null };
  if (sawUnreadablePrice) return { shape: PRICE_UNKNOWN, atomic: null };
  return { shape: PRICE_UNKNOWN, atomic: null };
}
