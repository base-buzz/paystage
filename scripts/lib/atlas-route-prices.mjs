/**
 * The atlas reads a route's document price from `x-payment-info` and keeps the 402 challenge as the authority (#1326 / R428).
 *
 * R428 read 100 real `/openapi.json` docs from the unread-host sample: 78 carried `x-payment-info`, 96 carried some x402
 * mark, and 7,964 operations were marked. The canonical document shape is:
 *
 *   "x-payment-info": { "price": { "mode": "fixed", "currency": "USD", "amount": "0.002000" }, "protocols": [{ "x402": {} }] }
 *
 * and it carries **no asset and no network for the price**. So this module records two facts and never blurs them:
 *
 *   - `docPrice` is the USD amount the document declares, for discovery and sorting;
 *   - `challengePrice` is the amount in the 402 challenge, converted from atomic units by **that asset's decimals**,
 *     and it is the authority for pay/deny.
 *
 * `priceAgrees` is true only when both exist and are the same decimal value. A missing document price is not a
 * disagreement — the 11 of 34 R428 paths that answered 402 with no declared price still carry their challenge price.
 * A raw amount is never divided by 1e6 unless the asset really has six decimals: an 18-decimal token's atomic units
 * convert by 18, Solana USDC by 6 (the asset address says so) and SOL by 9. An asset whose decimals are unknown is
 * left unconverted rather than guessed.
 *
 * Pure and offline: the network half is `scripts/capture-atlas-route-prices.mjs`, which writes the committed fixture.
 */

/** The sentence every route-price surface repeats so a document quote can never be read as the authority. */
export const DOC_PRICE_AUTHORITY_NOTE =
  "The 402 challenge is the authority for pay/deny; the document price is for discovery and sorting only. The document has no asset or network for the price.";

/**
 * Asset → decimals for the assets present in the R428 capture and the common 18-decimal tokens.
 *
 * Lookup is by contract/mint address, lowercased, with a symbol fallback and an explicit `decimals` field on a
 * challenge accept. An unknown asset is **not** guessed as 6 or 18: its atomic amount stays unconverted.
 */
export const ASSET_DECIMALS = Object.freeze({
  // Base mainnet (eip155:8453)
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": Object.freeze({ decimals: 6, symbol: "USDC" }),
  "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca": Object.freeze({ decimals: 6, symbol: "USDC" }),
  "0x4200000000000000000000000000000000000006": Object.freeze({ decimals: 18, symbol: "WETH" }),
  "0x50c5725949a6f0c72e6c4a641f24049a917db0cb": Object.freeze({ decimals: 18, symbol: "DAI" }),
  // Ethereum mainnet
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": Object.freeze({ decimals: 6, symbol: "USDC" }),
  "0xdac17f958d2ee523a2206206994597c13d831ec7": Object.freeze({ decimals: 6, symbol: "USDT" }),
  "0x6b175474e89094c44da98b954eedeac495271d0f": Object.freeze({ decimals: 18, symbol: "DAI" }),
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2": Object.freeze({ decimals: 18, symbol: "WETH" }),
  // Solana
  "epjfwdd5aufqssqem2qn1xzybapc8g4weggkzwytdt1v": Object.freeze({ decimals: 6, symbol: "USDC" }),
  "es9vmfrzacermjfrf4h2fyd4kconky11mcce8benwnyb": Object.freeze({ decimals: 6, symbol: "USDT" }),
  "so11111111111111111111111111111111111111112": Object.freeze({ decimals: 9, symbol: "SOL" }),
});

/** Symbol → decimals, used only when the challenge names a symbol instead of an address. */
export const SYMBOL_DECIMALS = Object.freeze({
  USDC: 6,
  USDT: 6,
  SOL: 9,
  WSOL: 9,
  WETH: 18,
  DAI: 18,
});

/** Strip leading zeros on the integer part and trailing zeros on the fraction; `0.002000` → `0.002`, `1.0` → `1`. */
export function canonicalDecimal(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    value = value.toExponential && /e/i.test(String(value)) ? value.toFixed(18) : String(value);
  }
  if (typeof value !== "string") return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, "");
  const frac = (match[2] ?? "").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** Parse an integer atomic amount string (or safe integer number). Returns null on a negative/fractional/non-numeric value. */
export function parseAtomicAmount(raw) {
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0) return null;
    return BigInt(raw);
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return BigInt(trimmed);
}

/** Resolve decimals from an explicit accept field, the asset-address registry, or a symbol. Never guesses. */
export function resolveAssetDecimals({ asset, symbol, network, decimals } = {}) {
  if (Number.isInteger(decimals) && decimals >= 0 && decimals <= 36) {
    return { decimals, symbol: typeof symbol === "string" ? symbol : null, source: "accept-decimals" };
  }
  const key = typeof asset === "string" ? asset.trim().toLowerCase() : "";
  if (key !== "" && Object.prototype.hasOwnProperty.call(ASSET_DECIMALS, key)) {
    return { ...ASSET_DECIMALS[key], asset: key, network: network ?? null, source: "asset-registry" };
  }
  const candidates = [symbol, asset]
    .filter((entry) => typeof entry === "string")
    .map((entry) => entry.trim().toUpperCase())
    .filter((entry) => entry !== "");
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(SYMBOL_DECIMALS, candidate)) {
      return { decimals: SYMBOL_DECIMALS[candidate], symbol: candidate, network: network ?? null, source: "symbol-registry" };
    }
  }
  return null;
}

/** Format an exact decimal string as a dollar label without rounding: `0.002000` → `$0.002`. */
export function formatUsdExact(value) {
  const canonical = canonicalDecimal(value);
  return canonical === null ? null : `$${canonical}`;
}

/**
 * Convert an atomic amount to USD using **the asset's own decimals**.
 *
 * Returns `{ usd, exact, decimals, symbol, error }`. `error` is `invalid-amount`, `unknown-asset-decimals` or an
 * invalid decimals range; in every error case `usd` and `exact` are null — there is no `/1e6` fallback.
 */
export function convertAtomicAmount(rawAmount, { asset, symbol, network, decimals } = {}) {
  const atomic = parseAtomicAmount(rawAmount);
  if (atomic === null) {
    return { usd: null, exact: null, decimals: null, symbol: null, error: "invalid-amount" };
  }
  const resolved = resolveAssetDecimals({ asset, symbol, network, decimals });
  if (!resolved) {
    return {
      usd: null,
      exact: null,
      decimals: null,
      symbol: typeof symbol === "string" ? symbol : typeof asset === "string" ? asset : null,
      error: "unknown-asset-decimals",
    };
  }
  const d = resolved.decimals;
  if (!Number.isInteger(d) || d < 0 || d > 36) {
    return { usd: null, exact: null, decimals: d, symbol: resolved.symbol ?? null, error: "invalid-decimals" };
  }
  const digits = atomic.toString();
  const padded = digits.padStart(d + 1, "0");
  const whole = d === 0 ? padded : padded.slice(0, padded.length - d);
  const frac = d === 0 ? "" : padded.slice(padded.length - d).replace(/0+$/, "");
  const exact = frac === "" ? whole : `${whole}.${frac}`;
  const usd = Number(exact);
  return {
    usd: Number.isFinite(usd) ? usd : null,
    exact,
    decimals: d,
    symbol: resolved.symbol ?? null,
    asset: resolved.asset ?? null,
    network: resolved.network ?? network ?? null,
    source: resolved.source,
    error: null,
  };
}

/**
 * Read the document price from one OpenAPI operation's `x-payment-info`.
 *
 * Only the canonical fixed USD/USDC shape (`price: { mode: "fixed", currency: "USD", amount: "0.002000" }`) counts as
 * a declared price. A bare string `price` (present in two R428 docs), a dynamic/uptiered price or a missing amount
 * leaves `docPrice` null — the mark is recorded but no number is invented from it.
 */
export function parseDocumentPrice(operation) {
  const info = operation?.["x-payment-info"];
  if (!info || typeof info !== "object" || Array.isArray(info)) return null;
  const price = info.price;
  if (!price || typeof price !== "object" || Array.isArray(price)) return null;
  const mode = typeof price.mode === "string" ? price.mode.toLowerCase() : null;
  if (mode !== null && mode !== "fixed") return null;
  const currency = typeof price.currency === "string" ? price.currency.toUpperCase() : "USD";
  if (currency !== "USD" && currency !== "USDC") return null;
  const raw = price.amount;
  const canonical = canonicalDecimal(raw);
  if (canonical === null) return null;
  const usd = Number(canonical);
  return {
    raw: String(raw),
    canonical,
    usd: Number.isFinite(usd) ? usd : null,
    currency,
    mode: mode ?? "fixed",
  };
}

/** Why a route has no document price, for an honest cell rather than a blank one. */
export function documentPriceNote(xPaymentInfo) {
  if (xPaymentInfo === null || xPaymentInfo === undefined) return "no x-payment-info in the operation";
  if (typeof xPaymentInfo !== "object" || Array.isArray(xPaymentInfo)) return "x-payment-info is not an object";
  const price = xPaymentInfo.price;
  if (price === undefined || price === null) return "x-payment-info carries no price";
  if (typeof price !== "object" || Array.isArray(price)) return "non-standard shape — no price.amount";
  if (typeof price.mode === "string" && price.mode.toLowerCase() !== "fixed") return `price mode is ${price.mode}, not fixed`;
  const currency = typeof price.currency === "string" ? price.currency.toUpperCase() : "USD";
  if (currency !== "USD" && currency !== "USDC") return `price currency is ${currency}, not USD`;
  return "x-payment-info price has no numeric amount";
}

/**
 * Read the challenge price from one probe result: the 402's `accepts[]` raw amounts converted by each asset's
 * decimals, choosing the cheapest converted accept. A non-402 answer has no challenge price.
 */
export function challengePriceOf(raw) {
  const status = Number.isInteger(raw?.status) ? raw.status : null;
  const accepts = Array.isArray(raw?.accepts) ? raw.accepts : [];
  const base = {
    usd: null,
    exact: null,
    text: null,
    raw: null,
    asset: null,
    symbol: null,
    network: null,
    decimals: null,
    source: null,
    accepts: accepts.length,
    error: null,
    tried: [],
  };
  if (status !== 402) {
    return { ...base, error: status === null ? "no-response" : `http-${status}` };
  }
  if (accepts.length === 0) return { ...base, error: "no-accepts" };
  let best = null;
  const tried = [];
  for (const accept of accepts) {
    const rawAmount = accept?.amount ?? accept?.maxAmountRequired ?? null;
    const decimals = accept?.decimals ?? accept?.extra?.decimals ?? null;
    const converted = convertAtomicAmount(rawAmount, {
      asset: accept?.asset,
      symbol: accept?.symbol,
      network: accept?.network,
      decimals,
    });
    tried.push({
      raw: rawAmount === null ? null : String(rawAmount),
      asset: accept?.asset ?? null,
      network: accept?.network ?? null,
      decimals: converted.decimals,
      error: converted.error,
    });
    if (converted.usd === null || converted.exact === null) continue;
    if (best === null || converted.usd < best.usd) {
      best = {
        usd: converted.usd,
        exact: converted.exact,
        text: formatUsdExact(converted.exact),
        raw: String(rawAmount),
        asset: accept?.asset ?? null,
        symbol: converted.symbol ?? accept?.symbol ?? null,
        network: accept?.network ?? null,
        decimals: converted.decimals,
        source: converted.source,
        accepts: accepts.length,
        error: null,
        tried: [],
      };
    }
  }
  if (best === null) return { ...base, error: "unconverted-amount", tried };
  return { ...best, tried };
}

/** True/false when both decimal values exist, null when either side is missing. Exact string comparison — no float rounding. */
export function pricesAgree(docPrice, challengeExact) {
  if (!docPrice || challengeExact === null || challengeExact === undefined) return null;
  const doc = canonicalDecimal(docPrice.canonical ?? docPrice.raw ?? docPrice);
  const challenge = canonicalDecimal(challengeExact);
  if (doc === null || challenge === null) return null;
  return doc === challenge;
}

/** One display/row note explaining the atomic conversion basis, e.g. `5000 atomic ÷ 10^6 = $0.005 (USDC, 6 decimals)`. */
export function conversionNote(challenge) {
  if (!challenge || challenge.raw === null) return null;
  if (challenge.usd === null) {
    return challenge.error === "unknown-asset-decimals"
      ? `raw ${challenge.raw} — asset decimals unknown; not converted`
      : `raw ${challenge.raw} — ${challenge.error ?? "not converted"}`;
  }
  return `${challenge.raw} atomic ÷ 10^${challenge.decimals} = ${challenge.text} (${challenge.symbol ?? "asset"})`;
}

/**
 * Derive one atlas route row from a raw captured probe:
 * `{ host, method, path, url, xPaymentInfo, status, accepts, challengeSource, challengeVersion, capturedOn }`.
 *
 * `docPrice` is the document quote; `challengePrice` is the 402 quote; `priceAgrees` is true/false only when both
 * numbers exist and is null otherwise. The agreement state names the missing side so a row is never silently blank.
 */
export function deriveRoutePriceRow(raw) {
  const doc = parseDocumentPrice({ "x-payment-info": raw?.xPaymentInfo });
  const challenge = challengePriceOf(raw);
  const status = Number.isInteger(raw?.status) ? raw.status : null;
  let priceAgrees = null;
  let agreement;
  if (doc !== null && challenge.usd !== null) {
    priceAgrees = pricesAgree(doc, challenge.exact);
    agreement = priceAgrees ? "agrees" : "disagrees";
  } else if (status === 402) {
    agreement = doc === null ? "no-document-price" : "unconverted-challenge";
  } else {
    agreement = "no-challenge";
  }
  const docPrice = doc === null ? null : doc.usd;
  const challengePrice = challenge.usd;
  return {
    host: String(raw?.host ?? ""),
    method: String(raw?.method ?? "").toUpperCase(),
    path: String(raw?.path ?? ""),
    url: String(raw?.url ?? ""),
    docPrice,
    docPriceText: doc === null ? null : formatUsdExact(doc.canonical),
    docPriceRaw: doc === null ? null : doc.raw,
    docCurrency: doc === null ? null : doc.currency,
    docMode: doc === null ? null : doc.mode,
    docPriceNote: doc === null ? documentPriceNote(raw?.xPaymentInfo) : null,
    challengeStatus: status,
    challengePrice,
    challengePriceText: challenge.usd === null ? null : challenge.text,
    challengePriceRaw: challenge.raw,
    challengeAsset: challenge.asset,
    challengeAssetSymbol: challenge.symbol,
    challengeNetwork: challenge.network,
    challengeDecimals: challenge.decimals,
    challengeSource: raw?.challengeSource ?? null,
    challengeVersion: raw?.challengeVersion ?? null,
    challengeAccepts: challenge.accepts,
    priceAgrees,
    agreement,
    conversionNote: conversionNote(challenge),
    capturedOn: String(raw?.capturedOn ?? ""),
  };
}

/** Disagreement rows, kept as an explicit list so a view can never drop them. */
export function disagreementRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => row?.priceAgrees === false || row?.agreement === "disagrees");
}

/** 402 rows with no declared document price that still carry a challenge price (R428's 11 of 34). */
export function challengeWithoutDocumentPriceRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter(
    (row) => row?.challengeStatus === 402 && row?.docPrice === null && row?.challengePrice !== null,
  );
}

/**
 * Display order: disagreements first (never hidden below an agreement), then agreements, then challenge-only rows,
 * then documented rows with no 402 challenge; each group ordered by host, path and method.
 */
export function sortRoutePriceRows(rows) {
  const rank = (row) => {
    if (row?.priceAgrees === false || row?.agreement === "disagrees") return 0;
    if (row?.agreement === "agrees") return 1;
    if (row?.agreement === "no-document-price") return 2;
    if (row?.agreement === "unconverted-challenge") return 3;
    return 4;
  };
  return [...(Array.isArray(rows) ? rows : [])].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      String(a.host).localeCompare(String(b.host)) ||
      String(a.path).localeCompare(String(b.path)) ||
      String(a.method).localeCompare(String(b.method)),
  );
}
